use chrono::{Days, Local, NaiveDate, SecondsFormat, Utc};
use serde_json::{Value, json};
use std::{
    backtrace::Backtrace,
    fs::{self, File, OpenOptions},
    io::{self, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, Instant},
};
use uuid::Uuid;

pub(crate) use videobuddy_youtube_core::diagnostic_events::{Event, emit};
pub(crate) mod commands;
mod redaction;
mod support_bundle;
#[cfg(test)]
mod tests;

pub(crate) use redaction::remember as remember_secret;
pub(crate) use redaction::remember_fields as remember_secret_fields;

const FILE_LIMIT: u64 = 10_000_000;
const TOTAL_LIMIT: u64 = 100_000_000;
const RETENTION_DAYS: u64 = 14;
const PREFIX: &str = "runtime-";

static LOGGER: OnceLock<Diagnostics> = OnceLock::new();

pub(crate) struct Diagnostics {
    directory: PathBuf,
    session_id: Uuid,
    session: OnceLock<Value>,
}

struct LogFile {
    path: PathBuf,
    date: NaiveDate,
    index: u32,
    size: u64,
}

impl Diagnostics {
    fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            session_id: Uuid::new_v4(),
            session: OnceLock::new(),
        }
    }

    pub(crate) fn start(directory: PathBuf, version: &str, origin: Option<&str>) {
        let logger = LOGGER.get_or_init(|| Self::new(directory));
        videobuddy_youtube_core::diagnostic_events::set_sink(|event| {
            if let Some(logger) = LOGGER.get() {
                let _ = logger.write(event);
            }
        });
        std::panic::set_hook(Box::new(|info| {
            if let Some(logger) = LOGGER.get() {
                let mut event = Event::new("desktop_shell", "panic");
                event.failure(
                    "panic",
                    Some(format!("{info}\n{}", Backtrace::force_capture())),
                );
                // A worker may be appending an event. Wait briefly without risking a deadlock
                // if the panic happened inside the writer itself.
                for _ in 0..25 {
                    match logger.guard(false) {
                        Ok(_lock) => {
                            let _ = logger.append(event);
                            break;
                        }
                        Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(10));
                        }
                        Err(_) => break,
                    }
                }
            }
            std::process::exit(1);
        }));
        let mut header = Event::new("desktop_shell", "session_start");
        header.data = json!({
            "app_version": version,
            "build_channel": if cfg!(feature = "native-verification") {
                "native-verification"
            } else if cfg!(feature = "qa-installation") {
                "qa"
            } else if cfg!(debug_assertions) {
                "development"
            } else {
                "release"
            },
            "windows_version": windows_version(),
            "access_origin": origin.and_then(|value| url::Url::parse(value).ok())
                .filter(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
                .map(|url| url.origin().ascii_serialization())
        });
        let _ = logger.session.set(redaction::scrub(
            json!({ "session_id": logger.session_id.to_string(), "data": header.data }),
        ));
        let _ = logger.write(header);
    }

    pub(crate) fn get() -> Option<&'static Self> {
        LOGGER.get()
    }

    pub(crate) fn record(operation: &'static str, error: &dyn std::fmt::Display) {
        let mut event = Event::new("desktop_shell", operation);
        event.failure("operation_failed", Some(error.to_string()));
        emit(event);
    }

    fn guard(&self, wait: bool) -> io::Result<File> {
        self.ensure_directory()?;
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(false);
        let file = open_log_file(&mut options, &self.directory.join(".runtime.lock"))?;
        if wait {
            file.lock()?;
        } else {
            file.try_lock().map_err(io::Error::from)?;
        }
        Ok(file)
    }

    fn ensure_directory(&self) -> io::Result<()> {
        check_path(&self.directory)?;
        fs::create_dir_all(&self.directory)?;
        check_path(&self.directory)
    }

    fn files(&self, today: NaiveDate) -> io::Result<Vec<LogFile>> {
        let mut files = Vec::new();
        for entry in fs::read_dir(&self.directory)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some((date, index)) = name.to_str().and_then(file_identity) else {
                continue;
            };
            let path = entry.path();
            let metadata = fs::symlink_metadata(&path)?;
            if !metadata.is_file() || is_link(&metadata) {
                continue;
            }
            // A backward clock adjustment should not discard files written just before it.
            if date <= today - Days::new(RETENTION_DAYS) {
                fs::remove_file(path)?;
                continue;
            }
            files.push(LogFile {
                path,
                date,
                index,
                size: metadata.len(),
            });
        }
        files.sort_by_key(|f| (f.date, f.index));
        Ok(files)
    }

    fn write(&self, event: Event) -> io::Result<()> {
        let _lock = self.guard(true)?;
        self.append(event)
    }

    fn append(&self, event: Event) -> io::Result<()> {
        let now = Utc::now();
        let local = now.with_timezone(&Local);
        let correlation = event
            .correlation_id
            .map(|id| redaction::bound(&id, 128, false))
            .unwrap_or_else(|| self.session_id.to_string());
        let diagnostic = event.diagnostic.as_deref().map(|text| {
            let (limit, tail) = match event.name {
                "panic" => (32_768, false),
                "external_tool" => (4096, true),
                _ => (4096, false),
            };
            redaction::bound(text, limit, tail)
        });
        let mut bytes = serde_json::to_vec(&json!({
            "time_local": local.to_rfc3339_opts(SecondsFormat::Millis, false),
            "time_utc": now.to_rfc3339_opts(SecondsFormat::Millis, true),
            "level": if event.warning { "warn" } else if event.error_code.is_some() { "error" } else { "info" },
            "event": event.name,
            "module": event.module,
            "elapsed_ms": event.elapsed_ms,
            "error_code": event.error_code.map(|code| redaction::bound(&code, 128, false)),
            "diagnostic": diagnostic,
            "correlation_id": correlation,
            "session_id": self.session_id.to_string(),
            "data": redaction::scrub(event.data),
        }))?;
        bytes.push(b'\n');
        let size = bytes.len() as u64;
        if size > FILE_LIMIT {
            return Err(io::Error::other("log event exceeds file limit"));
        }
        let today = local.date_naive();
        let files = self.files(today)?;
        let latest = files.iter().rev().find(|file| file.date == today);
        let reuse = latest.filter(|file| file.size + size <= FILE_LIMIT);
        let mut total = files.iter().map(|file| file.size).sum::<u64>();
        for file in &files {
            if total + size <= TOTAL_LIMIT {
                break;
            }
            if reuse.is_some_and(|active| active.path == file.path) {
                continue;
            }
            fs::remove_file(&file.path)?;
            total -= file.size;
        }
        let index = match (reuse, latest) {
            (Some(file), _) => file.index,
            (None, Some(file)) => file
                .index
                .checked_add(1)
                .ok_or_else(|| io::Error::other("log index exhausted"))?,
            _ => 0,
        };
        let path = self
            .directory
            .join(format!("{PREFIX}{today}.{index:04}.jsonl"));
        let mut options = OpenOptions::new();
        options.write(true);
        if reuse.is_none() {
            options.create_new(true);
        }
        let mut file = open_log_file(&mut options, &path)?;
        let start = file.seek(SeekFrom::End(0))?;
        if let Err(error) = file.write_all(&bytes) {
            let _ = file.set_len(start);
            return Err(error);
        }
        if event.name == "panic" {
            file.sync_data()?;
        }
        Ok(())
    }
}

fn open_log_file(options: &mut OpenOptions, path: &Path) -> io::Result<File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || is_link(&metadata) {
        return Err(io::Error::other("diagnostics path is not a regular file"));
    }
    Ok(file)
}

fn file_identity(name: &str) -> Option<(NaiveDate, u32)> {
    let (date, index) = name
        .strip_prefix(PREFIX)?
        .strip_suffix(".jsonl")?
        .split_once('.')?;
    if date.len() != 10 || index.len() < 4 || !index.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some((
        NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?,
        index.parse().ok()?,
    ))
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    metadata.is_symlink()
}

fn check_path(path: &Path) -> io::Result<()> {
    for path in path.ancestors() {
        match fs::symlink_metadata(path) {
            Ok(metadata) if is_link(&metadata) => {
                return Err(io::Error::other("diagnostics path is a reparse point"));
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

#[cfg(windows)]
fn windows_version() -> Value {
    use windows_sys::Win32::System::Registry::{
        HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ, RegGetValueW,
    };
    let key: Vec<u16> = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion"
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let read = |name: &str, flags, buffer: &mut [u8]| {
        let name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let mut bytes = buffer.len() as u32;
        let status = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                key.as_ptr(),
                name.as_ptr(),
                flags,
                std::ptr::null_mut(),
                buffer.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        (status == 0).then_some(bytes as usize)
    };
    let number = |name: &str| {
        let mut buffer = [0; 4];
        read(name, RRF_RT_REG_DWORD, &mut buffer).map(|_| u32::from_le_bytes(buffer))
    };
    let text = |name: &str| {
        let mut buffer = [0; 128];
        let size = read(name, RRF_RT_REG_SZ, &mut buffer)?;
        let chars: Vec<_> = buffer[..size]
            .as_chunks::<2>()
            .0
            .iter()
            .copied()
            .map(u16::from_le_bytes)
            .take_while(|unit| *unit != 0)
            .collect();
        String::from_utf16(&chars).ok()
    };
    json!({
        "major": number("CurrentMajorVersionNumber"),
        "minor": number("CurrentMinorVersionNumber"),
        "build": text("CurrentBuildNumber"),
        "revision": number("UBR"),
        "display_version": text("DisplayVersion"),
    })
}

pub(crate) trait CommandFailure {
    fn code(&self) -> &str;
    fn diagnostic(&self) -> Option<&str> {
        None
    }
}

impl CommandFailure for videobuddy_youtube_core::publisher::Error {
    fn code(&self) -> &str {
        &self.code
    }

    fn diagnostic(&self) -> Option<&str> {
        self.diagnostic.as_deref()
    }
}

pub(crate) struct CommandTrace {
    command: &'static str,
    started: Instant,
    entered: bool,
    finished: bool,
}

// Tauri resolves this first argument before deserializing command inputs. Dropping it
// during deserialization records a rejection without retaining input or decoder text.
impl<'de, R: tauri::Runtime> tauri::ipc::CommandArg<'de, R> for CommandTrace {
    fn from_command(
        item: tauri::ipc::CommandItem<'de, R>,
    ) -> Result<Self, tauri::ipc::InvokeError> {
        if let tauri::ipc::InvokeBody::Json(payload) = item.message.payload() {
            remember_secret_fields(payload);
        }
        Ok(Self {
            command: item.name,
            started: Instant::now(),
            entered: false,
            finished: false,
        })
    }
}

impl CommandTrace {
    pub(crate) fn enter(mut self) -> Self {
        self.entered = true;
        self
    }

    pub(crate) fn ignore(mut self) {
        self.finished = true;
    }

    pub(crate) fn finish<T, E: CommandFailure>(mut self, result: &Result<T, E>) {
        self.finished = true;
        self.write(
            result
                .as_ref()
                .err()
                .map(|error| (error.code(), error.diagnostic())),
        );
    }

    pub(crate) fn failed(mut self, code: &str, diagnostic: Option<&str>) {
        self.finished = true;
        self.write(Some((code, diagnostic)));
    }

    fn write(&self, failure: Option<(&str, Option<&str>)>) {
        let mut event = Event::new("tauri", "command");
        event.elapsed(self.started);
        event.data =
            json!({ "command": self.command, "result": failure.map_or("ok", |(code, _)| code) });
        if let Some((code, diagnostic)) = failure {
            event.failure(code, diagnostic.map(str::to_owned));
        }
        emit(event);
    }
}

impl Drop for CommandTrace {
    fn drop(&mut self) {
        if !self.finished && self.command != "log_frontend_event" {
            let code = if self.entered {
                "command_interrupted"
            } else {
                "invalid_arguments"
            };
            self.write(Some((code, None)));
        }
    }
}

macro_rules! log_command {
    (async $trace:ident, $body:block) => {{
        let trace = $trace.enter();
        let result = (async { $body }).await;
        trace.finish(&result);
        result
    }};
    ($trace:ident, $body:block) => {{
        let trace = $trace.enter();
        let result = (|| $body)();
        trace.finish(&result);
        result
    }};
}

pub(crate) use log_command;
