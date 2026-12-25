use std::{
    ffi::OsString,
    io::Read,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{Error, Result};

pub(crate) struct ProcessRequest {
    pub program: PathBuf,
    pub arguments: Vec<OsString>,
    pub directory: PathBuf,
    pub timeout: Option<Duration>,
}
pub(crate) fn run(
    request: ProcessRequest,
    stop: &AtomicBool,
    mut output: impl FnMut(&[u8]) -> Result<()>,
) -> Result<()> {
    run_streams(request, stop, |stream, bytes| match stream {
        OutputStream::Stdout => output(bytes),
        OutputStream::Stderr => Ok(()),
        OutputStream::Heartbeat => Ok(()),
    })
}

#[derive(Clone, Copy)]
pub(super) enum OutputStream {
    Stdout,
    Stderr,
    Heartbeat,
}

pub(super) fn run_streams(
    request: ProcessRequest,
    stop: &AtomicBool,
    output: impl FnMut(OutputStream, &[u8]) -> Result<()>,
) -> Result<()> {
    use crate::diagnostics::{Event, emit};
    let started = Instant::now();
    let mut event = Event::new("native_process", "external_tool");
    let program = request.program.to_string_lossy().into_owned();
    // Even a malformed cookie line can be echoed in a child warning. Classify it
    // in memory only and keep timing and exit codes for local diagnostics.
    let private = request
        .arguments
        .iter()
        .any(|arg| arg == "--cookies" || arg == "--cookies-from-browser");
    let mut timing = ProcessTiming::default();
    let timeout = request.timeout;
    let mut exit_code = None;
    let mut stderr = Vec::new();
    let mut truncated = false;
    let result = run_process(
        request,
        stop,
        output,
        &mut exit_code,
        &mut stderr,
        &mut truncated,
        &mut timing,
    );
    let stderr = if truncated {
        // Discard an incomplete leading line before redaction so a split token cannot leak.
        stderr
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(&[][..], |end| &stderr[end + 1..])
    } else {
        &stderr
    };
    event.elapsed(started);
    event.data = serde_json::json!({
        "command": program, "exit_code": exit_code,
        "timeout_ms": timeout.map(|t| t.as_millis() as u64),
        "spawn_ms": timing.spawn_ms,
        "first_stdout_ms": timing.first_stdout_ms,
        "first_stderr_ms": timing.first_stderr_ms,
        "cleanup_ms": timing.cleanup_ms,
    });
    if let Err(error) = &result {
        event.failure(&error.code, error.diagnostic.clone());
        event.warning = error.code == "cancelled";
    }
    if private {
        event.diagnostic = None;
    } else if !stderr.is_empty() {
        event.diagnostic = Some(String::from_utf8_lossy(stderr).into_owned());
    }
    emit(event);
    result
}

// Measure only the local process boundary. Tool output is not a network
// response timestamp. A missing stream remains unknown, never zero.
#[derive(Default)]
struct ProcessTiming {
    spawn_ms: Option<u64>,
    first_stdout_ms: Option<u64>,
    first_stderr_ms: Option<u64>,
    cleanup_ms: Option<u64>,
}

fn run_process(
    request: ProcessRequest,
    stop: &AtomicBool,
    mut output: impl FnMut(OutputStream, &[u8]) -> Result<()>,
    exit_code: &mut Option<i32>,
    stderr_tail: &mut Vec<u8>,
    truncated: &mut bool,
    timing: &mut ProcessTiming,
) -> Result<()> {
    if stop.load(Ordering::SeqCst) {
        return Err(cancelled());
    }
    let mut command = Command::new(&request.program);
    command
        .args(&request.arguments)
        .current_dir(&request.directory)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let spawning = Instant::now();
    let mut owned = OwnedProcess::spawn(command)?;
    timing.spawn_ms = Some(spawning.elapsed().as_millis() as u64);
    let stdout = owned
        .child
        .stdout
        .take()
        .ok_or_else(|| Error::internal("tool stdout", "pipe unavailable"))?;
    let stderr = owned
        .child
        .stderr
        .take()
        .ok_or_else(|| Error::internal("tool stderr", "pipe unavailable"))?;
    let (sender, receiver) = mpsc::sync_channel(16);
    let out_sender = sender.clone();
    let readers = [
        std::thread::spawn(move || read_pipe(stdout, true, out_sender)),
        std::thread::spawn(move || read_pipe(stderr, false, sender)),
    ];
    let started = Instant::now();
    let mut heartbeat = Instant::now();
    let mut size = 0usize;
    let mut stderr_size = 0usize;
    let mut exited = false;
    let result = (|| {
        loop {
            send_heartbeat(&mut heartbeat, &mut output)?;
            if stop.load(Ordering::SeqCst) {
                return Err(cancelled());
            }
            if request
                .timeout
                .is_some_and(|timeout| started.elapsed() > timeout)
            {
                return Err(Error::business(
                    "tool_timeout",
                    "本机处理超时，已有文件保留，可检查后重试。",
                ));
            }
            if !exited && owned.child.try_wait()?.is_some() {
                // Descendants can inherit stdout after the launcher exits. Closing our job
                // releases those pipes before joining the readers; no unrelated PID is touched.
                owned.stop();
                exited = true;
            }
            match receiver.recv_timeout(Duration::from_millis(50)) {
                Ok((stdout, bytes)) => {
                    let bytes = bytes.map_err(|e| Error::internal("tool output", e))?;
                    if stdout {
                        timing
                            .first_stdout_ms
                            .get_or_insert_with(|| started.elapsed().as_millis() as u64);
                        size += bytes.len();
                        if size > 32 * 1024 * 1024 {
                            return Err(Error::business(
                                "tool_output_limit",
                                "工具返回的数据过大，已停止本次处理。",
                            ));
                        }
                    } else {
                        timing
                            .first_stderr_ms
                            .get_or_insert_with(|| started.elapsed().as_millis() as u64);
                        stderr_size = stderr_size.saturating_add(bytes.len());
                        const WINDOW: usize = 24 * 1024;
                        let discard = (stderr_tail.len() + bytes.len()).saturating_sub(WINDOW);
                        if discard > 0 {
                            stderr_tail.drain(..discard);
                            *truncated = true;
                        }
                        stderr_tail.extend_from_slice(&bytes);
                        if stderr_size > 32 * 1024 * 1024 {
                            return Err(Error::business(
                                "tool_output_limit",
                                "工具返回的数据过大，已停止本次处理。",
                            ));
                        }
                    }
                    output(
                        if stdout {
                            OutputStream::Stdout
                        } else {
                            OutputStream::Stderr
                        },
                        &bytes,
                    )?;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        let status = wait_after_eof(&mut owned.child, stop, started, request.timeout, || {
            send_heartbeat(&mut heartbeat, &mut output)
        })?;
        *exit_code = status.code();
        if !status.success() {
            let mut error = Error::business(
                "tool_failed",
                "本机工具处理未完成，已有文件保留，请检查后重试。",
            );
            // The result keeps a concise diagnostic. The log writer handles the bounded stderr.
            error.diagnostic = Some(format!(
                "native tool exit code {:?}; stdout_bytes={size}; stderr_bytes={stderr_size}",
                status.code()
            ));
            return Err(error);
        }
        Ok(())
    })();
    let cleanup = Instant::now();
    owned.stop();
    if exit_code.is_none() {
        *exit_code = owned
            .child
            .try_wait()
            .ok()
            .flatten()
            .and_then(|status| status.code());
    }
    drop(receiver);
    for reader in readers {
        if reader.join().is_err() && result.is_ok() {
            return Err(Error::internal("tool output reader", "thread interrupted"));
        }
    }
    timing.cleanup_ms = Some(cleanup.elapsed().as_millis() as u64);
    result
}
type OutputSender = mpsc::SyncSender<(bool, std::io::Result<Vec<u8>>)>;
fn read_pipe(mut pipe: impl Read, stdout: bool, sender: OutputSender) {
    let mut buffer = [0; 8192];
    loop {
        match pipe.read(&mut buffer) {
            Ok(0) => return,
            Ok(size) => {
                if sender.send((stdout, Ok(buffer[..size].to_vec()))).is_err() {
                    return;
                }
            }
            Err(e) => {
                let _ = sender.send((stdout, Err(e)));
                return;
            }
        }
    }
}
fn send_heartbeat(
    last: &mut Instant,
    output: &mut impl FnMut(OutputStream, &[u8]) -> Result<()>,
) -> Result<()> {
    if last.elapsed() >= Duration::from_secs(1) {
        output(OutputStream::Heartbeat, &[])?;
        *last = Instant::now();
    }
    Ok(())
}

// The tool can close both pipes before it exits. Downloads have no wall-clock
// timeout, so continue checking storage and transfer progress while it is alive.
fn wait_after_eof(
    child: &mut Child,
    stop: &AtomicBool,
    started: Instant,
    timeout: Option<Duration>,
    mut tick: impl FnMut() -> Result<()>,
) -> Result<std::process::ExitStatus> {
    loop {
        if stop.load(Ordering::SeqCst) {
            return Err(cancelled());
        }
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        if timeout.is_some_and(|t| started.elapsed() > t) {
            return Err(Error::business(
                "tool_timeout",
                "本机处理超时，已有文件保留，可检查后重试。",
            ));
        }
        tick()?;
        std::thread::sleep(Duration::from_millis(30));
    }
}

fn cancelled() -> Error {
    Error::business("cancelled", "已暂停，已完成的结果和文件会保留。")
}

pub(super) struct OwnedProcess {
    pub(super) child: Child,
    #[cfg(windows)]
    job: windows_sys::Win32::Foundation::HANDLE,
}
impl OwnedProcess {
    pub(super) fn spawn(mut command: Command) -> Result<Self> {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000 | 0x00000004);
        }
        Self::attach(
            command
                .spawn()
                .map_err(|e| Error::internal("tool spawn", e))?,
        )
    }
    fn attach(mut child: Child) -> Result<Self> {
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            use windows_sys::Win32::{Foundation::CloseHandle, System::JobObjects::*};
            // The process is created suspended, so descendants cannot escape before job assignment.
            let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let assigned = !job.is_null()
                && unsafe {
                    SetInformationJobObject(
                        job,
                        JobObjectExtendedLimitInformation,
                        (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                        std::mem::size_of_val(&limits) as u32,
                    ) != 0
                        && AssignProcessToJobObject(job, child.as_raw_handle().cast()) != 0
                };
            if !assigned {
                let _ = child.kill();
                let _ = child.wait();
                if !job.is_null() {
                    unsafe {
                        CloseHandle(job);
                    }
                }
                return Err(Error::business(
                    "tool_ownership_failed",
                    "无法建立本机工具进程归属，本次处理未启动。",
                ));
            }
            let mut owned = Self { child, job };
            if let Err(error) = resume_owned_thread(owned.child.id()) {
                owned.stop();
                return Err(error);
            }
            Ok(owned)
        }
        #[cfg(not(windows))]
        {
            Ok(Self { child })
        }
    }
    pub(super) fn stop(&mut self) {
        #[cfg(windows)]
        {
            if !self.job.is_null() {
                unsafe {
                    windows_sys::Win32::Foundation::CloseHandle(self.job);
                }
                self.job = std::ptr::null_mut();
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Drop for OwnedProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(windows)]
fn resume_owned_thread(process_id: u32) -> Result<()> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::{
            Diagnostics::ToolHelp::*,
            Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME},
        },
    };
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(Error::internal(
            "tool thread snapshot",
            std::io::Error::last_os_error(),
        ));
    }
    let mut entry = THREADENTRY32 {
        dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
        ..Default::default()
    };
    let mut more = unsafe { Thread32First(snapshot, &mut entry) } != 0;
    let mut resumed = false;
    while more {
        if entry.th32OwnerProcessID == process_id {
            let thread = unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID) };
            if !thread.is_null() {
                resumed = unsafe {
                    let count = ResumeThread(thread);
                    CloseHandle(thread);
                    count != u32::MAX
                };
                break;
            }
        }
        more = unsafe { Thread32Next(snapshot, &mut entry) } != 0;
    }
    unsafe {
        CloseHandle(snapshot);
    }
    if resumed {
        Ok(())
    } else {
        Err(Error::business(
            "tool_resume_failed",
            "本机工具启动未完成，请重试。",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn screening_latency_process_metrics_distinguish_no_output_from_failure_output() {
        let mut timing = ProcessTiming::default();
        let result = run_process(
            request(
                "[Console]::Error.WriteLine('synthetic'); exit 1",
                Duration::from_secs(10),
            ),
            &AtomicBool::new(false),
            |_, _| Ok(()),
            &mut None,
            &mut Vec::new(),
            &mut false,
            &mut timing,
        );
        assert_eq!(result.unwrap_err().code, "tool_failed");
        assert!(timing.spawn_ms.is_some() && timing.cleanup_ms.is_some());
        assert!(timing.first_stderr_ms.is_some());
        assert_eq!(timing.first_stdout_ms, None);
    }

    #[test]
    fn migration_feedback_keeps_bounded_tool_exit_diagnostics() {
        let error = run(
            request(
                "[Console]::Error.WriteLine('ERROR: synthetic tool failure'); exit 7",
                Duration::from_secs(10),
            ),
            &AtomicBool::new(false),
            |_| Ok(()),
        )
        .unwrap_err();
        assert_eq!(error.code, "tool_failed");
        assert!(
            error
                .diagnostic
                .as_deref()
                .is_some_and(|detail| detail.contains('7'))
        );
    }
    fn request(script: &str, timeout: Duration) -> ProcessRequest {
        ProcessRequest {
            program: PathBuf::from(std::env::var_os("SystemRoot").unwrap())
                .join("System32/WindowsPowerShell/v1.0/powershell.exe"),
            arguments: ["-NoProfile", "-NonInteractive", "-Command", script]
                .into_iter()
                .map(OsString::from)
                .collect(),
            directory: std::env::temp_dir(),
            timeout: Some(timeout),
        }
    }
    #[test]
    fn owned_process_returns_output_and_timeout_stops_only_its_job() {
        let mut output = Vec::new();
        run(
            request(
                "[Console]::Write('synthetic-output')",
                Duration::from_secs(10),
            ),
            &AtomicBool::new(false),
            |b| {
                output.extend_from_slice(b);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(output, b"synthetic-output");
        let started = Instant::now();
        let error = run(
            request("Start-Sleep -Seconds 30", Duration::from_millis(300)),
            &AtomicBool::new(false),
            |_| Ok(()),
        )
        .unwrap_err();
        assert_eq!(error.code, "tool_timeout");
        assert!(started.elapsed() < Duration::from_secs(5));
    }
    #[test]
    fn watchdog_remains_active_when_tool_closes_both_pipes_before_exit() {
        let launch = request("Start-Sleep -Seconds 5", Duration::from_secs(10));
        let mut command = Command::new(launch.program);
        command
            .args(launch.arguments)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let mut owned = OwnedProcess::spawn(command).unwrap();
        // Exercise the post-EOF path directly, independent of inherited pipe handles.
        let error = wait_after_eof(
            &mut owned.child,
            &AtomicBool::new(false),
            Instant::now(),
            launch.timeout,
            || Err(Error::business("download_stalled", "synthetic stall")),
        )
        .unwrap_err();
        assert_eq!(error.code, "download_stalled");
    }
    #[test]
    fn launcher_exit_closes_owned_descendant_pipes_before_waiting_for_eof() {
        let started = Instant::now();
        run(request("$info = New-Object System.Diagnostics.ProcessStartInfo; $info.FileName = $env:ComSpec; $info.Arguments = '/d /c ping 127.0.0.1 -n 31'; $info.UseShellExecute = $false; $info.CreateNoWindow = $true; $process = [System.Diagnostics.Process]::Start($info); [Console]::Write('parent-finished')",Duration::from_secs(10)),&AtomicBool::new(false),|_|Ok(())).unwrap();
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
