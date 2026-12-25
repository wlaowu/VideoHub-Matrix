use super::super::{process::OwnedProcess, secure::DpapiVault};
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::local_ai::{
    CodexClient, CodexTransport, Error, ImageBackend, ImageCache, ImageSession, LocalVault, Result,
};
fn failure(message: &str) -> Error {
    Error::new("codex_error", message, 502)
}
pub(crate) struct EncryptedImageCache {
    root: PathBuf,
}
impl EncryptedImageCache {
    pub(crate) fn new(root: PathBuf) -> Self {
        Self { root }
    }
    fn vault(&self, key: &str) -> Result<DpapiVault> {
        if key.len() != 64
            || !key
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(Error::internal());
        }
        Ok(DpapiVault::new(
            self.root.join(key),
            "VideoBuddy-YouTube.LocalAI.ImageCache.v1",
        ))
    }
}
impl ImageCache for EncryptedImageCache {
    fn read(&self, key: &str) -> Result<Option<Value>> {
        LocalVault::read(&self.vault(key)?)
    }
    fn write(&self, key: &str, value: &Value) -> Result<()> {
        LocalVault::write(&self.vault(key)?, value)
    }
}
pub(crate) struct CodexBackend;
impl ImageBackend for CodexBackend {
    fn open<'a>(
        &self,
        reference: Option<&[u8]>,
        stop: &'a AtomicBool,
    ) -> Result<Box<dyn ImageSession + 'a>> {
        let launcher = super::codex_tool::launcher()?;
        let node = crate::native::installation::node()
            .map_err(|_| failure("官方 Codex 所需运行依赖缺失或校验失败，请修复安装。"))?;
        let folder = tempfile::Builder::new()
            .prefix("video-publisher-image-")
            .tempdir()?;
        let cwd = folder.path().canonicalize()?;
        let reference = reference
            .map(|bytes| {
                let path = cwd.join("reference.jpg");
                std::fs::write(&path, bytes)?;
                Ok::<_, Error>(path.to_string_lossy().into_owned())
            })
            .transpose()?;
        let mut command = Command::new(node);
        command
            .arg(launcher)
            .args([
                "app-server",
                "--stdio",
                "--disable",
                "shell_tool",
                "--disable",
                "view_image",
                "--enable",
                "image_generation",
                "--disable",
                "apps",
                "--disable",
                "hooks",
                "--disable",
                "multi_agent",
                "-c",
                "model_provider=\"openai\"",
                "-c",
                "web_search=\"disabled\"",
            ])
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for name in [
            "OPENAI_API_KEY",
            "CODEX_API_KEY",
            "CODEX_ACCESS_TOKEN",
            "NODE_OPTIONS",
            "NODE_PATH",
        ] {
            command.env_remove(name);
        }
        let transport = Transport::spawn(command, cwd.clone(), stop)?;
        let client = CodexClient::new(
            transport,
            cwd.to_string_lossy().into_owned(),
            reference,
            Duration::from_secs(600),
        )?;
        Ok(Box::new(Session {
            client,
            folder: Some(folder),
        }))
    }
    fn verify(&self, bytes: &[u8], maximum_pixels: Option<u64>) -> Result<(u32, u32)> {
        let (width, height) = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|_| Error::internal())?
            .into_dimensions()
            .map_err(|_| Error::internal())?;
        if u64::from(width) * u64::from(height) > maximum_pixels.unwrap_or(178_956_970) {
            return Err(Error::internal());
        }
        image::load_from_memory(bytes).map_err(|_| Error::internal())?;
        Ok((width, height))
    }
}
struct Session<'a> {
    client: CodexClient<Transport<'a>>,
    folder: Option<tempfile::TempDir>,
}
impl ImageSession for Session<'_> {
    fn models(&mut self) -> Result<Vec<String>> {
        self.client.models()
    }
    fn image(&mut self, model: &str, prompt: &str) -> Result<Vec<u8>> {
        self.client.image(model, prompt)
    }
    fn close(&mut self) -> Result<()> {
        self.client.close()?;
        if let Some(folder) = self.folder.take() {
            folder.close()?;
        }
        Ok(())
    }
}
type WriteRequest = (Vec<u8>, mpsc::SyncSender<std::io::Result<()>>);
struct Transport<'a> {
    owned: OwnedProcess,
    reader: Option<mpsc::Receiver<Result<Value>>>,
    writer: Option<mpsc::SyncSender<WriteRequest>>,
    read_thread: Option<JoinHandle<()>>,
    write_thread: Option<JoinHandle<()>>,
    cwd: PathBuf,
    stop: &'a AtomicBool,
    closed: bool,
}
impl<'a> Transport<'a> {
    fn spawn(command: Command, cwd: PathBuf, stop: &'a AtomicBool) -> Result<Self> {
        let mut owned = OwnedProcess::spawn(command)
            .map_err(|_| failure("订阅服务进程启动失败，未开始生图。"))?;
        let stdout = owned.child.stdout.take().ok_or_else(Error::internal)?;
        let mut stdin = owned.child.stdin.take().ok_or_else(Error::internal)?;
        let (event_tx, event_rx) = mpsc::sync_channel(2);
        let read_thread = std::thread::Builder::new()
            .name("publisher-codex-output".into())
            .spawn(move || read_events(stdout, event_tx))?;
        let (write_tx, write_rx) = mpsc::sync_channel::<WriteRequest>(1);
        let write_thread = std::thread::Builder::new()
            .name("publisher-codex-input".into())
            .spawn(move || {
                while let Ok((bytes, done)) = write_rx.recv() {
                    let result = stdin.write_all(&bytes).and_then(|_| stdin.flush());
                    let failed = result.is_err();
                    let _delivery = done.send(result);
                    if failed {
                        break;
                    }
                }
            })?;
        Ok(Self {
            owned,
            reader: Some(event_rx),
            writer: Some(write_tx),
            read_thread: Some(read_thread),
            write_thread: Some(write_thread),
            cwd,
            stop,
            closed: false,
        })
    }
    fn check(&self, deadline: Instant) -> Result<()> {
        if self.stop.load(Ordering::SeqCst) {
            return Err(failure("订阅服务已停止；不会自动再次生成。"));
        }
        if Instant::now() > deadline {
            return Err(failure("订阅服务等待超时；不会自动再次生成。"));
        }
        Ok(())
    }
}
impl CodexTransport for Transport<'_> {
    fn send(&mut self, value: &Value) -> Result<()> {
        let mut bytes = serde_json::to_vec(value)?;
        bytes.push(b'\n');
        let (done, result) = mpsc::sync_channel(1);
        self.writer
            .as_ref()
            .ok_or_else(Error::internal)?
            .send((bytes, done))
            .map_err(|_| failure("订阅服务已中断；不会自动再次生成。"))?;
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            self.check(deadline)?;
            match result.recv_timeout(Duration::from_millis(50)) {
                Ok(Ok(())) => return Ok(()),
                Ok(Err(_)) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(failure("订阅服务已中断；不会自动再次生成。"));
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }
    fn receive(&mut self, deadline: Instant) -> Result<Value> {
        loop {
            self.check(deadline)?;
            if self.owned.child.try_wait()?.is_some() {
                self.owned.stop();
            }
            match self
                .reader
                .as_ref()
                .ok_or_else(Error::internal)?
                .recv_timeout(Duration::from_millis(50))
            {
                Ok(item) => return item,
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(failure("订阅服务已中断；不会自动再次生成。"));
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }
    fn saved_image(&self, value: &str) -> Result<Vec<u8>> {
        let candidate = Path::new(value)
            .canonicalize()
            .map_err(|_| failure("生成图片保存位置或大小无效。"))?;
        let generated = std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .map(|p| p.join(".codex/generated_images").canonicalize())
            .transpose()
            .ok()
            .flatten();
        if !(candidate.starts_with(&self.cwd)
            || generated
                .as_ref()
                .is_some_and(|root| candidate.starts_with(root)))
        {
            return Err(failure("生成图片保存位置或大小无效。"));
        }
        let file = std::fs::File::open(candidate)?;
        if !file.metadata()?.is_file() || file.metadata()?.len() > 32 * 1024 * 1024 {
            return Err(failure("生成图片保存位置或大小无效。"));
        }
        let mut bytes = Vec::new();
        file.take(32 * 1024 * 1024 + 1).read_to_end(&mut bytes)?;
        if bytes.len() > 32 * 1024 * 1024 {
            return Err(failure("生成图片超过大小限制。"));
        }
        Ok(bytes)
    }
    fn close(&mut self) -> Result<()> {
        if self.closed {
            return Ok(());
        }
        self.closed = true;
        // Drop the writer first to send EOF to the official launcher before waiting.
        self.writer = None;
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut result = Ok(());
        while Instant::now() < deadline && !self.stop.load(Ordering::SeqCst) {
            match self.owned.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(e) => {
                    result = Err(e.into());
                    break;
                }
            }
        }
        self.owned.stop();
        self.reader = None;
        for thread in [self.write_thread.take(), self.read_thread.take()]
            .into_iter()
            .flatten()
        {
            if thread.join().is_err() {
                result = Err(Error::internal());
            }
        }
        result
    }
}
impl Drop for Transport<'_> {
    fn drop(&mut self) {
        let _cleanup = self.close();
        self.owned.stop();
    }
}
fn read_events(pipe: impl Read, sender: mpsc::SyncSender<Result<Value>>) {
    let mut reader = BufReader::new(pipe);
    loop {
        let mut line = Vec::new();
        let result = (|| {
            loop {
                let available = reader.fill_buf()?;
                if available.is_empty() {
                    return Ok(false);
                }
                let take = available
                    .iter()
                    .position(|b| *b == b'\n')
                    .map_or(available.len(), |n| n + 1);
                if line.len() + take > 48 * 1024 * 1024 {
                    return Err(failure("订阅服务响应超出限制。"));
                }
                line.extend_from_slice(&available[..take]);
                reader.consume(take);
                if line.last() == Some(&b'\n') {
                    return Ok(true);
                }
            }
        })();
        match result {
            Ok(false) => return,
            Err(error) => {
                let _delivery = sender.send(Err(error));
                return;
            }
            Ok(true) => {
                if std::str::from_utf8(&line).is_err() {
                    return;
                }
                if let Ok(value) = serde_json::from_slice(&line)
                    && sender.send(Ok(value)).is_err()
                {
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn pinned_official_launcher_handshake_uses_empty_home_and_rejects_missing_subscription() {
        let launcher = super::super::codex_tool::launcher().unwrap();
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().canonicalize().unwrap();
        let stop = AtomicBool::new(false);
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .map(|p| p.join("node.exe"))
            .find(|p| p.is_file())
            .unwrap();
        let mut command = Command::new(node);
        command
            .arg(launcher)
            .args([
                "app-server",
                "--stdio",
                "--disable",
                "shell_tool",
                "--disable",
                "view_image",
                "--enable",
                "image_generation",
                "--disable",
                "apps",
                "--disable",
                "hooks",
                "--disable",
                "multi_agent",
                "-c",
                "model_provider=\"openai\"",
                "-c",
                "web_search=\"disabled\"",
            ])
            .env("CODEX_HOME", &cwd)
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            .env_remove("CODEX_ACCESS_TOKEN")
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let transport = Transport::spawn(command, cwd.clone(), &stop).unwrap();
        let result = CodexClient::new(
            transport,
            cwd.to_string_lossy().into_owned(),
            None,
            Duration::from_secs(20),
        );
        let error = match result {
            Ok(mut client) => {
                client.close().unwrap();
                panic!("isolated home must not inherit subscription")
            }
            Err(error) => error,
        };
        assert!(
            error.message.contains("只允许已授权的 ChatGPT 订阅"),
            "{error}"
        );
        assert!(!cwd.join("auth.json").exists());
    }
    #[test]
    fn real_owned_stdio_eof_and_saved_image_boundaries_and_encrypted_cache() {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().join("work");
        std::fs::create_dir(&cwd).unwrap();
        let cwd = cwd.canonicalize().unwrap();
        let stop = AtomicBool::new(false);
        let mut command = Command::new(
            PathBuf::from(std::env::var_os("SystemRoot").unwrap())
                .join("System32/WindowsPowerShell/v1.0/powershell.exe"),
        );
        command.args(["-NoProfile","-NonInteractive","-Command","$line = [Console]::ReadLine(); [Console]::WriteLine('not-json'); [Console]::WriteLine($line); while ($null -ne [Console]::ReadLine()) {}"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).current_dir(&cwd);
        let mut transport = Transport::spawn(command, cwd.clone(), &stop).unwrap();
        transport
            .send(&json!({"id":1,"result":{"synthetic":true}}))
            .unwrap();
        assert_eq!(
            transport
                .receive(Instant::now() + Duration::from_secs(10))
                .unwrap()["result"]["synthetic"],
            true
        );
        let allowed = cwd.join("output.png");
        let foreign = root.path().join("foreign.png");
        std::fs::write(&allowed, b"synthetic").unwrap();
        std::fs::write(&foreign, b"private").unwrap();
        assert_eq!(
            transport.saved_image(allowed.to_str().unwrap()).unwrap(),
            b"synthetic"
        );
        assert!(transport.saved_image(foreign.to_str().unwrap()).is_err());
        let started = Instant::now();
        transport.close().unwrap();
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(transport.owned.child.try_wait().unwrap().is_some());
        let cache = EncryptedImageCache::new(root.path().join("cache"));
        let key = "a".repeat(64);
        let value = json!({"state":"started","fingerprint":"synthetic","at":100});
        cache.write(&key, &value).unwrap();
        assert_eq!(
            EncryptedImageCache::new(root.path().join("cache"))
                .read(&key)
                .unwrap(),
            Some(value)
        );
        assert!(cache.read("../foreign").is_err());
        let disk = std::fs::read(
            root.path()
                .join("cache")
                .join(&key)
                .join("credentials.dpapi"),
        )
        .unwrap();
        assert!(!disk.windows(9).any(|b| b == b"synthetic"));
    }
    #[test]
    fn invalid_utf8_and_eof_unblock_without_waiting_for_generation_deadline() {
        let (send, receive) = mpsc::sync_channel(2);
        read_events(&b"ignored\n{\"id\":1}\n\xff\n"[..], send);
        assert_eq!(receive.recv().unwrap().unwrap()["id"], 1);
        assert!(receive.recv().is_err());
    }
}
