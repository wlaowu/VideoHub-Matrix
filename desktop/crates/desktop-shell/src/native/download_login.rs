use super::secure::{self, DpapiVault};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use videobuddy_youtube_core::publisher::{
    DownloadOptions, Error, PublisherDesktop, Result, SecretStorage,
};

mod file;
pub(crate) use file::cleanup;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Action {
    Status,
    ChooseFirefox,
    ResetFirefox,
    OpenFirefox,
    UseFirefox,
    Import,
    Clear,
}

#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
enum Mode {
    Anonymous,
    Firefox,
    File,
}

#[derive(Serialize)]
pub(crate) struct Status {
    mode: Mode,
    available: bool,
    cancelled: bool,
    firefox_path: Option<PathBuf>,
    custom_path: bool,
    firefox_available: bool,
}

// The UI sees only the selected program and mode. The vault never enters a snapshot.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    login: Saved,
    firefox: Option<PathBuf>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Saved {
    Anonymous,
    Firefox,
    File(String),
}

pub(super) fn invalid() -> Error {
    Error::business(
        "download_cookie_invalid",
        "下载登录不可用。请在「应用设置」重新登录 Firefox、导入有效文件或切回匿名下载。",
    )
}

struct Login {
    vault: DpapiVault,
    profile: PathBuf,
}

impl Login {
    fn new(workspace: &Path) -> Result<Self> {
        let local = dirs::data_local_dir().ok_or_else(invalid)?;
        Ok(Self::at(workspace, &local))
    }

    fn at(workspace: &Path, local: &Path) -> Self {
        let key = format!(
            "{:x}",
            Sha256::digest(workspace.as_os_str().as_encoded_bytes())
        );
        Self {
            vault: DpapiVault::new(
                // A software rollback must not restore a cleared login from a workspace backup.
                local.join("VideoHub/DownloadLogins").join(&key),
                &format!("VideoHub.DownloadLogin.v1.{key}"),
            ),
            // Never select the user's regular Firefox profile or accept a path from JS.
            profile: local.join("VideoHub/DownloadProfiles").join(key),
        }
    }

    fn read(&self) -> Result<Config> {
        let bytes = self.vault.read().map_err(|_| invalid())?;
        if bytes.is_empty() {
            return Ok(Config {
                login: Saved::Anonymous,
                firefox: None,
            });
        }
        serde_json::from_slice(&bytes).map_err(|_| invalid())
    }

    fn profile_ready(&self) -> bool {
        use std::io::ErrorKind;
        let db = self.profile.join("cookies.sqlite");
        if secure::reject_link(&db).is_err() || !db.is_file() {
            return false;
        }
        // Firefox leaves an empty lock file on normal exit. Test the OS lock,
        // not the existence of that file. A live profile can still be changing.
        #[cfg(windows)]
        let _closed = {
            use std::os::windows::fs::OpenOptionsExt;
            let path = self.profile.join("parent.lock");
            if secure::reject_link(&path).is_err() {
                return false;
            }
            match fs::OpenOptions::new().read(true).share_mode(0).open(path) {
                Ok(file) => Some(file),
                Err(e) if e.kind() == ErrorKind::NotFound => None,
                Err(_) => return false,
            }
        };
        for sidecar in ["cookies.sqlite-wal", "cookies.sqlite-journal"] {
            match fs::symlink_metadata(self.profile.join(sidecar)) {
                Ok(m) if m.is_file() && m.len() == 0 => (),
                Err(e) if e.kind() == ErrorKind::NotFound => (),
                _ => return false,
            }
        }
        videobuddy_youtube_core::publisher::firefox_download_session_present(&self.profile)
    }

    fn status(&self, config: &Config, cancelled: bool) -> Status {
        let (mode, available) = match &config.login {
            Saved::Anonymous => (Mode::Anonymous, true),
            Saved::File(text) => (Mode::File, file::normalized(text).is_ok()),
            Saved::Firefox => (Mode::Firefox, self.profile_ready()),
        };
        let firefox_path = config.firefox.clone().or_else(detect_firefox);
        Status {
            mode,
            available,
            cancelled,
            custom_path: config.firefox.is_some(),
            firefox_available: firefox_path.as_deref().is_some_and(is_firefox),
            firefox_path,
        }
    }

    fn open(&self, path: Option<&Path>) -> Result<()> {
        let executable = path.filter(|path| is_firefox(path)).ok_or_else(|| {
            Error::business(
                "firefox_missing",
                "未找到 Firefox，请选择 firefox.exe 或导入 Cookie 文件。",
            )
        })?;
        secure::reject_link(&self.profile)?;
        fs::create_dir_all(&self.profile)?;
        secure::reject_link(&self.profile)?;
        // Login and password entry stay on the official site in a dedicated browser window.
        let mut child = Command::new(executable)
            .args(["-no-remote", "-profile"])
            .arg(&self.profile)
            .arg("https://www.youtube.com/")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| Error::business("firefox_open", "无法打开 Firefox，请检查安装后重试。"))?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }

    fn apply(&self, action: Action, selected: Option<Selection>) -> Result<Status> {
        // Always read first so a failed import or unreadable envelope cannot reset a previous choice.
        let mut config = self.read()?;
        match action {
            Action::Status => return Ok(self.status(&config, false)),
            Action::ChooseFirefox | Action::Import => match (action, selected) {
                (_, None) => return Ok(self.status(&config, true)),
                (Action::ChooseFirefox, Some(Selection::Firefox(path))) if is_firefox(&path) => {
                    config.firefox = Some(path);
                }
                (Action::Import, Some(Selection::Cookies(text))) => {
                    config.login = Saved::File(text)
                }
                _ => {
                    return Err(Error::business(
                        "firefox_invalid",
                        "请选择本机 Firefox 安装目录中的 firefox.exe。",
                    ));
                }
            },
            Action::ResetFirefox => config.firefox = None,
            Action::OpenFirefox => {
                let status = self.status(&config, false);
                self.open(status.firefox_path.as_deref())?;
                return Ok(status);
            }
            Action::UseFirefox => {
                if !self.profile_ready() {
                    return Err(Error::business(
                        "firefox_pending",
                        "未检测到可用的下载登录。请在专用 Firefox 窗口完成登录，完全关闭该窗口后再确认。",
                    ));
                }
                config.login = Saved::Firefox;
            }
            Action::Clear => config.login = Saved::Anonymous,
        }
        let status = self.status(&config, false);
        self.vault.write(&serde_json::to_vec(&config)?)?;
        Ok(status)
    }
}

enum Selection {
    Firefox(PathBuf),
    Cookies(String),
}

fn selected_file(action: Action, path: PathBuf) -> Result<Selection> {
    match action {
        Action::ChooseFirefox => Ok(Selection::Firefox(path)),
        Action::Import => file::import(&path).map(Selection::Cookies),
        _ => Err(invalid()),
    }
}

fn disk_path(path: &Path) -> bool {
    #[cfg(windows)]
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)))
    {
        return false;
    }
    path.is_absolute()
}

fn is_firefox(path: &Path) -> bool {
    disk_path(path)
        && path
            .file_name()
            .is_some_and(|v| v.eq_ignore_ascii_case("firefox.exe"))
        && secure::reject_link(path).is_ok()
        && path.is_file()
        && path.with_file_name("xul.dll").is_file()
        && path.with_file_name("application.ini").is_file()
}

fn detect_firefox() -> Option<PathBuf> {
    [
        "ProgramW6432",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "LOCALAPPDATA",
    ]
    .into_iter()
    .filter_map(std::env::var_os)
    .map(|base| PathBuf::from(base).join("Mozilla Firefox/firefox.exe"))
    .find(|path| is_firefox(path))
}

pub(crate) fn configure(
    publisher: &PublisherDesktop,
    scope: &str,
    action: Action,
    pick: impl FnOnce() -> Option<PathBuf>,
) -> Result<Status> {
    // Never hold the publisher or queue locks while a user is choosing a file.
    let dialog = matches!(action, Action::Import | Action::ChooseFirefox);
    let selected = if dialog {
        publisher.with_download_login(scope, false, |_| Ok(()))?;
        // A removable drive may stall. Do not block the publisher during the read.
        pick().map(|path| selected_file(action, path)).transpose()?
    } else {
        None
    };
    let change = action != Action::Status && (!dialog || selected.is_some());
    publisher.with_download_login(scope, change, |root| {
        Login::new(root)?.apply(action, selected)
    })
}

// Keep the file alive only while this invocation runs. yt-dlp writes back to its jar,
// so the original export must never be passed directly to the child.
pub(super) fn attach(
    options: &DownloadOptions,
    url: &str,
    arguments: &mut Vec<OsString>,
) -> Result<Option<tempfile::NamedTempFile>> {
    let Some(workspace) = &options.login_workspace else {
        return Ok(None);
    };
    if !url.starts_with("https://www.youtube.com/watch?v=")
        || videobuddy_youtube_core::publisher::source_url(url)
            .as_deref()
            .ok()
            != Some(url)
    {
        return Ok(None);
    }
    let login = Login::new(workspace).map_err(|_| invalid())?;
    login.attach(arguments).map_err(|_| invalid())
}

impl Login {
    fn attach(&self, arguments: &mut Vec<OsString>) -> Result<Option<tempfile::NamedTempFile>> {
        let jar = match self.read()?.login {
            Saved::Anonymous => return Ok(None),
            Saved::Firefox => {
                if !self.profile_ready() {
                    return Err(invalid());
                }
                let path = self.profile.to_str().ok_or_else(invalid)?;
                arguments.extend([
                    "--cookies-from-browser".into(),
                    format!("firefox:{path}").into(),
                ]);
                None
            }
            Saved::File(text) => {
                let jar = file::temporary(&text)?;
                arguments.extend(["--cookies".into(), jar.path().into()]);
                Some(jar)
            }
        };
        // The downloader can warn about an expired session and silently continue as a guest.
        arguments.retain(|arg| arg != "--no-warnings");
        Ok(jar)
    }
}
