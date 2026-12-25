use super::{CodexBackend, EncryptedImageCache, SubscriptionHttp, http::Server};
use crate::native::{
    open,
    secure::{DpapiVault, reject_link},
};
use std::{
    fs::{self, OpenOptions},
    path::Path,
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
};
use videobuddy_youtube_core::local_ai::{Error, ImageService, Provider, Result, SystemClock};

struct Options {
    port: u16,
    proxy: String,
    no_browser: bool,
    images: bool,
}
impl Options {
    fn parse(mut args: impl Iterator<Item = String>) -> Result<Self> {
        let path = crate::native::installation::local_ai_settings()?;
        let mut value = Self::from_file(&path)?;
        let invalid = || {
            Error::new(
                "invalid_options",
                "启动参数无效。支持 --port 1024..65535、--proxy 地址、--no-browser、--codex-images。",
                400,
            )
        };
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--port" => {
                    value.port = args
                        .next()
                        .ok_or_else(invalid)?
                        .parse()
                        .map_err(|_| invalid())?;
                    if value.port < 1024 {
                        return Err(invalid());
                    }
                }
                "--proxy" => value.proxy = args.next().ok_or_else(invalid)?,
                "--no-browser" => value.no_browser = true,
                "--codex-images" => value.images = true,
                _ => return Err(invalid()),
            }
        }
        Ok(value)
    }
    fn from_file(path: &Path) -> Result<Self> {
        use std::io::Read;
        let mut value = Self {
            port: 18765,
            proxy: String::new(),
            no_browser: false,
            images: false,
        };
        let mut bytes = Vec::new();
        match fs::File::open(path) {
            Ok(file) => {
                file.take(65537).read_to_end(&mut bytes)?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(value),
            Err(e) => return Err(e.into()),
        }
        let invalid = || {
            Error::new(
                "invalid_local_settings",
                "本机 AI 启动配置无效；请检查 local-ai-settings.json，原文件已保留。",
                400,
            )
        };
        if bytes.len() > 65536 {
            return Err(invalid());
        }
        let settings: serde_json::Value =
            serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes))
                .map_err(|_| invalid())?;
        let settings = settings.as_object().ok_or_else(invalid)?;
        if let Some(port) = settings.get("port") {
            value.port = port
                .as_u64()
                .filter(|p| (1024..=65535).contains(p))
                .ok_or_else(invalid)? as u16;
        }
        if let Some(proxy) = settings.get("proxy").filter(|v| !v.is_null()) {
            value.proxy = proxy.as_str().ok_or_else(invalid)?.into();
        }
        value.images = settings.get("codex_images").is_some_and(|v| v == true);
        Ok(value)
    }
}
static SHUTDOWN: OnceLock<Arc<AtomicBool>> = OnceLock::new();
unsafe extern "system" fn console_control(event: u32) -> i32 {
    if [0, 1, 2, 5, 6].contains(&event) {
        if let Some(stop) = SHUTDOWN.get() {
            stop.store(true, Ordering::SeqCst);
        }
        1
    } else {
        0
    }
}
struct ConsoleHandler;
impl ConsoleHandler {
    fn install(stop: Arc<AtomicBool>) -> Result<Self> {
        SHUTDOWN.set(stop).map_err(|_| Error::internal())?;
        if unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(Some(console_control), 1)
        } == 0
        {
            return Err(Error::internal());
        }
        Ok(Self)
    }
}
impl Drop for ConsoleHandler {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::Console::SetConsoleCtrlHandler(Some(console_control), 0)
        };
    }
}
pub(crate) fn run(args: impl Iterator<Item = String>) -> Result<()> {
    let options = Options::parse(args)?;
    let _instance = crate::single_instance::acquire_local_ai().map_err(|_| {
        Error::new(
            "already_running",
            "本机 AI 已在运行或安装程序正在处理，请稍后重试。",
            409,
        )
    })?;
    if !cfg!(debug_assertions) {
        unsafe {
            use windows_sys::Win32::System::Console::*;
            if GetConsoleWindow().is_null() && AttachConsole(ATTACH_PARENT_PROCESS) == 0 {
                AllocConsole();
            }
        }
    }
    let root = crate::native::installation::user_data()?.join("local-ai");
    reject_link(&root).map_err(|_| {
        Error::new(
            "local_storage_path",
            "本机 AI 数据目录不能使用重解析链接。",
            500,
        )
    })?;
    fs::create_dir_all(&root)?;
    let lock_path = root.join("instance.lock");
    reject_link(&lock_path).map_err(|_| Error::internal())?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)?;
    lock.try_lock().map_err(|_| {
        Error::new(
            "already_running",
            "本项目的独立本机 AI 已运行；请使用原控制页或停止该实例后重开。",
            409,
        )
    })?;
    let clock = Arc::new(SystemClock);
    let provider = Arc::new(Provider::new(
        Arc::new(DpapiVault::new(
            root.clone(),
            "VideoBuddy-YouTube.LocalAI.v1",
        )),
        Arc::new(SubscriptionHttp::new(&options.proxy)?),
        clock.clone(),
    )?);
    let images = options.images.then(|| {
        ImageService::new(
            provider.clone(),
            Arc::new(EncryptedImageCache::new(root.join("image-requests"))),
            Arc::new(CodexBackend),
        )
    });
    let assets = crate::native::installation::resources()?.join("dist-local-ai");
    if !assets.join("index.html").is_file() {
        return Err(Error::new(
            "control_assets_missing",
            "本机 AI 控制页缺失，请修复安装；开发环境请先构建控制页。",
            503,
        ));
    }
    let server = Arc::new(Server::bind(options.port, provider, images, clock, assets)?);
    let stop = Arc::new(AtomicBool::new(false));
    let _handler = ConsoleHandler::install(stop.clone())?;
    let mut event = crate::diagnostics::Event::new("local_ai", "service_started");
    event.data = serde_json::json!({ "origin": server.origin() });
    crate::diagnostics::emit(event);
    if !options.no_browser {
        open::open(std::ffi::OsStr::new(&server.launch_url()?)).map_err(|_| {
            Error::new(
                "control_open_failed",
                "无法打开本机控制页，请检查默认浏览器后重新启动。",
                500,
            )
        })?;
    }
    server.run(stop)?;
    crate::diagnostics::emit(crate::diagnostics::Event::new(
        "local_ai",
        "service_stopped",
    ));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn own_startup_settings_accept_bom_and_reject_corruption_without_replacing_file() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("settings.json");
        assert_eq!(Options::from_file(&path).unwrap().port, 18765);
        fs::write(
            &path,
            b"\xef\xbb\xbf{\"port\":19001,\"proxy\":null,\"codex_images\":true}",
        )
        .unwrap();
        let value = Options::from_file(&path).unwrap();
        assert_eq!(value.port, 19001);
        assert!(value.images);
        for invalid in [
            "broken",
            "{\"port\":null}",
            "{\"port\":true}",
            "{\"port\":80}",
            "{\"proxy\":8}",
        ] {
            fs::write(&path, invalid).unwrap();
            assert!(Options::from_file(&path).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), invalid);
        }
    }
}
