use super::{Device, DpapiVault, Event, Identity, RemoteError, SecretStorage, emit, local_error};
use crate::native::{
    installation::{DEVELOPMENT_ID, PRODUCT_ID},
    secure::reject_link,
};
use ring::rand::{SecureRandom, SystemRandom};
use std::{fs, path::Path};
use videobuddy_youtube_core::updates::backup;

// Keep only the signing seed outside the installed application's data tree.
// DPAPI additionally scopes decryption to this Windows user, product and origin.
pub(super) fn reserve(app: &Path, origin: &str) -> DpapiVault {
    let id = app.file_name().and_then(|v| v.to_str()).unwrap_or_default();
    let root = match id {
        PRODUCT_ID | DEVELOPMENT_ID => app.with_file_name(format!("{id}.device")),
        _ => app.join("device-reserve"),
    };
    DpapiVault::new(
        root.join(origin),
        &format!("VideoHub.DeviceRecovery.v1/{id}/{origin}"),
    )
}

impl Device {
    pub(super) fn protect_seed(&mut self, seed: &[u8; 32]) {
        // Never replace unreadable data or block a valid primary login on
        // a reserve failure. Recheck on the next login or process restart.
        self.protected = true;
        let saved = match self.reserve_seed() {
            Ok(Some(bytes)) if &bytes == seed => true,
            Ok(_) => self.reserve.write(seed).is_ok(),
            Err(_) => false,
        };
        if !saved {
            let mut event = Event::new("youtube_access", "device_reserve_unavailable");
            event.warning = true;
            emit(event);
        }
    }

    pub(super) fn read(&self) -> Result<Option<Identity>, RemoteError> {
        read_identity(&self.vault)
    }

    // Called under the device mutex after fresh authentication and revision check.
    pub(super) fn commit_login(&self, session: &str, confirmed: bool) -> Result<(), RemoteError> {
        let mut identity = match self.read() {
            Ok(Some(existing)) if !confirmed => existing,
            Ok(Some(_)) => return Err(super::session_changed()),
            Err(e) if confirmed && e.recovery => {
                let seed = self.login_seed(true)?;
                isolate(&self.vault, || self.read())?;
                Identity {
                    seed,
                    account_session: None,
                }
            }
            Err(e) => return Err(e),
            Ok(None) => Identity {
                seed: self.login_seed(confirmed)?,
                account_session: None,
            },
        };
        identity.account_session = Some(session.to_owned());
        self.save(&identity)
    }

    fn reserve_seed(&self) -> Result<Option<[u8; 32]>, RemoteError> {
        read_bytes(&self.reserve)?
            .map(|b| b.try_into().map_err(|_| damaged()))
            .transpose()
    }

    pub(super) fn login_seed(&self, confirmed: bool) -> Result<[u8; 32], RemoteError> {
        let broken = match self.reserve_seed() {
            Ok(Some(seed)) => {
                emit(Event::new("youtube_access", "device_reserve_restored"));
                return Ok(seed);
            }
            Ok(None) => false,
            Err(e) if e.recovery && confirmed => true,
            Err(e) => return Err(e),
        };
        let candidate = match self.upgrade_seed() {
            Ok(seed) => seed,
            Err(e) if confirmed && e.recovery => None,
            Err(e) => return Err(e),
        };
        if broken {
            isolate(&self.reserve, || self.reserve_seed())?;
        }
        if let Some(seed) = candidate {
            emit(Event::new("youtube_access", "device_snapshot_restored"));
            return Ok(seed);
        }
        let mut seed = [0; 32];
        SystemRandom::new()
            .fill(&mut seed)
            .map_err(|_| local_error("无法生成本机设备密钥。"))?;
        emit(Event::new("youtube_access", "device_identity_created"));
        Ok(seed)
    }

    fn upgrade_seed(&self) -> Result<Option<[u8; 32]>, RemoteError> {
        let backups = self.app.join("backups");
        reject_link(&backups).map_err(unavailable)?;
        if !backups.try_exists().map_err(unavailable)? {
            return Ok(None);
        }
        let target = format!("youtube-access/{}/credentials.dpapi", self.origin_id);
        let mut found = None;
        let mut invalid = false;
        let mut conflict = false;
        for item in fs::read_dir(backups).map_err(unavailable)? {
            let item = item.map_err(unavailable)?;
            if !item
                .file_name()
                .to_string_lossy()
                .starts_with("before-update-")
            {
                continue;
            }
            let root = item.path().join("data");
            match snapshot_seed(&root, &target) {
                Ok(Some(seed)) => {
                    conflict |= found.is_some_and(|prior| prior != seed);
                    found = Some(seed);
                }
                Ok(None) => (),
                Err(e) if e.recovery => {
                    invalid = true;
                    let mut event = Event::new("youtube_access", "device_snapshot_invalid");
                    event.warning = true;
                    emit(event);
                }
                Err(e) => return Err(e),
            }
        }
        if conflict || (invalid && found.is_none()) {
            return Err(damaged());
        }
        Ok(found)
    }
}

fn snapshot_seed(root: &Path, target: &str) -> Result<Option<[u8; 32]>, RemoteError> {
    let file = root.join(target);
    reject_link(&file).map_err(unavailable)?;
    if !file.try_exists().map_err(unavailable)? {
        return Ok(None);
    }
    let manifest = root.join("backup-manifest.json");
    reject_link(&manifest).map_err(unavailable)?;
    if !manifest.try_exists().map_err(unavailable)? {
        return Err(damaged());
    }
    let record = backup::manifest(root)
        .map_err(|e| match e.code.as_str() {
            "backup_format" | "backup_path" => damaged(),
            _ => unavailable(e),
        })?
        .into_iter()
        .find(|r| r.path == target && r.bytes <= 16384)
        .ok_or_else(damaged)?;
    // Verify and decrypt the same immutable snapshot.
    use std::os::windows::fs::OpenOptionsExt;
    let _guard = fs::OpenOptions::new()
        .read(true)
        .share_mode(windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ)
        .open(&file)
        .map_err(unavailable)?;
    backup::verify_file(&file, &record).map_err(|e| {
        if e.code == "backup_changed" {
            damaged()
        } else {
            unavailable(e)
        }
    })?;
    let directory = file.parent().ok_or_else(damaged)?;
    let vault = DpapiVault::new(directory.to_owned(), "VideoBuddy-YouTube.Product.Device.v1");
    read_identity(&vault)?
        .map(|identity| Some(identity.seed))
        .ok_or_else(damaged)
}

fn unavailable<T>(_: T) -> RemoteError {
    local_error("暂时无法安全读取本机凭据，请检查权限与文件占用后重试。")
}
fn damaged() -> RemoteError {
    RemoteError {
        recovery: true,
        ..local_error("无法核验本机凭据，请重试或恢复本机授权。")
    }
}

fn read_bytes(vault: &DpapiVault) -> Result<Option<Vec<u8>>, RemoteError> {
    let file = vault.path();
    reject_link(&file).map_err(unavailable)?;
    if !file.try_exists().map_err(unavailable)? {
        return Ok(None);
    }
    let bytes = vault.read().map_err(|e| {
        if e.code == "secure_unreadable" {
            damaged()
        } else {
            unavailable(e)
        }
    })?;
    if bytes.is_empty() {
        return Err(damaged());
    }
    Ok(Some(bytes))
}
fn read_identity(vault: &DpapiVault) -> Result<Option<Identity>, RemoteError> {
    let Some(bytes) = read_bytes(vault)? else {
        return Ok(None);
    };
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| damaged())?;
    if value.as_object().is_some_and(|v| {
        v.keys()
            .any(|k| !matches!(k.as_str(), "seed" | "account_session"))
    }) {
        return Err(local_error("凭据版本不兼容，请更新客户端后重试。"));
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| damaged())
}

fn isolate<T>(
    vault: &DpapiVault,
    recheck: impl FnOnce() -> Result<T, RemoteError>,
) -> Result<(), RemoteError> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ};
    let file = vault.path();
    reject_link(&file).map_err(unavailable)?;
    // Do not move a healthy, replaced or write-locked file. Keep the exact DPAPI bytes.
    let guard = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
        .open(&file)
        .map_err(unavailable)?;
    if !recheck().is_err_and(|e| e.recovery) {
        return Err(super::session_changed());
    }
    let archived = file.with_file_name(format!(
        "credentials.dpapi.corrupt-{}",
        uuid::Uuid::new_v4()
    ));
    if archived.try_exists().map_err(unavailable)? {
        return Err(unavailable(()));
    }
    fs::rename(file, archived).map_err(unavailable)?;
    drop(guard);
    emit(Event::new("youtube_access", "device_credential_preserved"));
    Ok(())
}
