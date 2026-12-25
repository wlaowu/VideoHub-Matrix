use super::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

/// Check only the presence of a current login marker in the dedicated download
/// profile. The native caller validates its own profile path and closed state.
/// A local marker cannot attest to the state of the server-side session.
pub fn firefox_download_session_present(profile: &Path) -> bool {
    use rusqlite::{Connection, OpenFlags};
    let Ok(mut uri) = url::Url::from_file_path(profile.join("cookies.sqlite")) else {
        return false;
    };
    // The browser must have checkpointed the main database first. Never create
    // sidecar files or repair an unknown database during a settings read.
    uri.set_query(Some("immutable=1"));
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY
        | OpenFlags::SQLITE_OPEN_URI
        | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let Ok(db) = Connection::open_with_flags(uri.as_str(), flags) else {
        return false;
    };
    if db.pragma_update(None, "trusted_schema", false).is_err()
        || !db.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type='table' AND name='moz_cookies')",
            [],
            |row| row.get::<_, bool>(0),
        ).unwrap_or(false)
    {
        return false;
    }
    // Firefox versions use either Unix seconds or milliseconds. No cookie
    // value, identity, or browsing history is selected or returned.
    let now = time::OffsetDateTime::now_utc();
    db.query_row(
        "SELECT EXISTS (SELECT 1 FROM moz_cookies
          WHERE host IN ('.youtube.com','www.youtube.com','.www.youtube.com')
            AND path='/' AND originAttributes=''
            AND name IN ('SAPISID','__Secure-1PAPISID','__Secure-3PAPISID')
            AND typeof(expiry)='integer'
            AND expiry > CASE WHEN expiry >= 100000000000 THEN ?2 ELSE ?1 END)",
        [
            now.unix_timestamp(),
            (now.unix_timestamp_nanos() / 1_000_000) as i64,
        ],
        |row| row.get::<_, bool>(0),
    )
    .unwrap_or(false)
}

#[derive(Clone)]
pub struct DownloadOptions {
    /// Native-only workspace identity, never a credential. Set only for an accepted task.
    pub login_workspace: Option<PathBuf>,
    pub proxy: String,
    pub ffmpeg_path: String,
    pub preflight_timeout: Option<std::time::Duration>,
    pub socket_timeout: u32,
    pub retries: u32,
    pub fragment_retries: u32,
    pub format: String,
    pub format_sort: String,
}
impl DownloadOptions {
    pub fn from_settings(settings: &super::ServiceSettings) -> Self {
        Self {
            login_workspace: None,
            proxy: settings.proxy.clone(),
            ffmpeg_path: settings.ffmpeg_path.clone(),
            preflight_timeout: None,
            socket_timeout: 25,
            retries: 2,
            fragment_retries: 2,
            format: "bv*+ba/b".into(),
            // Keep yt-dlp's extractor and language preferences ahead of codec and container.
            format_sort: "res:1080".into(),
        }
    }
}
pub struct DownloadedVideo {
    pub source_metadata: Option<super::SourceMetadata>,
    pub path: PathBuf,
    /// False for a final video already present before the downloader was launched.
    pub created_by_download: bool,
    pub title: String,
    pub description: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration: Option<f64>,
}
pub struct DownloadProgress {
    pub percent: f64,
    pub known: bool,
    pub message: String,
    /// A semantic phase/retry checkpoint, not a per-chunk progress update.
    pub checkpoint: bool,
    pub metrics: Option<super::TransferMetrics>,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageKind {
    Cover,
    Reference,
}

#[derive(Serialize)]
pub struct OriginalPreview {
    pub data: String,
    pub width: u32,
    pub height: u32,
}
impl ImageKind {
    pub fn file_stem(self) -> &'static str {
        match self {
            Self::Cover => "cover",
            Self::Reference => "reference",
        }
    }
}
/// One completed invocation in this workspace. No source identity or tool output.
#[derive(Clone, Serialize)]
pub struct SourceObservation {
    pub stage: &'static str,
    pub reason: &'static str,
    pub elapsed_ms: u64,
    pub at: f64,
}

#[derive(Serialize)]
pub struct SourceNetworkContext {
    #[serde(skip)]
    pub proxy: String,
    pub network_hint: &'static str,
    pub downloader_version: String,
    pub latest: Option<SourceObservation>,
}

pub trait MediaTools: Send + Sync {
    fn downloader_version(&self) -> &str {
        "unknown"
    }
    /// Configuration only. No address, credentials or inferred egress identity.
    fn inherited_network_hint(&self) -> &'static str {
        "沿用系统网络，实际出口未确认。"
    }
    fn check_storage(&self, _folder: &Path, _minimum: u64) -> Result<()> {
        Ok(())
    }
    fn source_metadata(
        &self,
        _url: &str,
        _options: &DownloadOptions,
        _stop: &AtomicBool,
    ) -> Result<super::SourceMetadata> {
        Err(Error::business(
            "source_metadata_unsupported",
            "当前后台暂不支持原视频资料读取，请安全重启后重试。",
        ))
    }
    fn validate_local_video(&self, path: &Path, _stop: &AtomicBool) -> Result<()> {
        if !path.is_file() || std::fs::metadata(path)?.len() == 0 {
            return Err(Error::business(
                "video_not_ready",
                "视频尚未就绪，请等待复制完成后重试。",
            ));
        }
        std::fs::File::open(path)?;
        Ok(())
    }
    fn download_cover(
        &self,
        _url: &str,
        _folder: &Path,
        _options: &DownloadOptions,
        _stop: &AtomicBool,
    ) -> Result<PathBuf> {
        Err(Error::business(
            "resource_image_unavailable",
            "当前图片读取能力未就绪，请更新后台。",
        ))
    }
    fn scan(&self, url: &str, options: &DownloadOptions, stop: &AtomicBool) -> Result<Value>;
    /// When requested, report the validated source snapshot from the same extraction
    /// before returning the final file. A rejected snapshot aborts the transfer.
    fn download(
        &self,
        url: &str,
        folder: &Path,
        options: &DownloadOptions,
        stop: &AtomicBool,
        on_source: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
        progress: &mut dyn FnMut(DownloadProgress) -> Result<()>,
    ) -> Result<DownloadedVideo>;
    fn reference(
        &self,
        video: &Path,
        output: &Path,
        options: &DownloadOptions,
        stop: &AtomicBool,
    ) -> Result<()>;
    fn import_image(&self, input: &Path, output: &Path, kind: ImageKind) -> Result<()>;
    fn preview(&self, input: &Path) -> Result<String>;
    fn preview_original(&self, _input: &Path) -> Result<OriginalPreview> {
        Err(Error::business(
            "image_preview_unavailable",
            "当前后台无法读取原尺寸图片。",
        ))
    }
    fn ai_reference(&self, input: &Path) -> Result<Vec<u8>>;
    fn save_cover(&self, raw: &[u8], folder: &Path) -> Result<PathBuf>;
    fn save_badged_cover(
        &self,
        raw: &[u8],
        _badge: Option<super::CoverBadge>,
        _cover_version: u32,
        _layout: &str,
        folder: &Path,
    ) -> Result<PathBuf> {
        self.save_cover(raw, folder)
    }
    fn save_branding(
        &self,
        raw: &[u8],
        folder: &Path,
        asset: super::BrandingImage,
    ) -> Result<PathBuf>;
}
pub(super) fn cancelled() -> Error {
    Error::business("cancelled", "已暂停，可稍后继续")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_login_marker_check_is_read_only_and_preserves_special_paths() {
        let temp = tempfile::tempdir().unwrap();
        let profile = temp.path().join("独立 #1 %23 & +");
        std::fs::create_dir(&profile).unwrap();
        assert!(!firefox_download_session_present(&profile));
        assert_eq!(std::fs::read_dir(&profile).unwrap().count(), 0);
        let db = profile.join("cookies.sqlite");
        let conn = rusqlite::Connection::open(&db).unwrap();
        // Only metadata is provided. The check must never select a cookie value.
        conn.execute_batch(
            "CREATE TABLE moz_cookies (name TEXT, host TEXT, path TEXT, originAttributes TEXT, expiry INTEGER);
             INSERT INTO moz_cookies VALUES ('SAPISID', '.youtube.com', '/', '', 1700000000000);
             INSERT INTO moz_cookies VALUES ('SAPISID', '.youtube.com.example.invalid', '/', '', 4102444800000);
             INSERT INTO moz_cookies VALUES ('SAPISID', '.youtube.com', '/short', '', 4102444800000);"
        ).unwrap();
        assert!(!firefox_download_session_present(&profile));
        conn.execute_batch(
            "INSERT INTO moz_cookies VALUES ('__Secure-3PAPISID','www.youtube.com','/','',4102444800000);"
        ).unwrap();
        drop(conn);
        let before = std::fs::read(&db).unwrap();
        assert!(firefox_download_session_present(&profile));
        assert_eq!(std::fs::read(&db).unwrap(), before);
        assert_eq!(std::fs::read_dir(profile).unwrap().count(), 1);
    }
}
