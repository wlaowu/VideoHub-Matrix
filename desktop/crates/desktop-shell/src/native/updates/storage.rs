use super::{UpdateState, network, seconds};
use crate::{
    native::{publisher::PublisherState, secure::reject_link},
    single_instance,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;
use videobuddy_youtube_core::{
    publisher::{Error, Result},
    settings::SettingsStore,
    updates::{Release, backup},
};

#[cfg(test)]
mod migration;
#[cfg(test)]
pub(super) use migration::apply_pending;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Saved {
    pub release: Release,
    pub checked: u64,
    pub installing: bool,
}

pub(super) fn load(directory: &Path) -> Result<Option<Saved>> {
    let path = directory.join("state.json");
    reject_link(&path)?;
    let mut file = match fs::File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take(131_073)
        .read_to_end(&mut bytes)?;
    if bytes.len() > 131_072 {
        return Err(Error::business(
            "update_cache",
            "更新记录超过允许大小，请核对安装记录。",
        ));
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| Error::internal("update saved state", e))
}

pub(super) fn last_check(directory: &Path) -> Result<Option<u64>> {
    let file = directory.join("last-check.json");
    reject_link(&file)?;
    match fs::read(file) {
        Ok(bytes) if bytes.len() < 100 => Ok(Some(serde_json::from_slice(&bytes)?)),
        Ok(_) => Err(Error::business(
            "update_record",
            "更新检查记录无效，请手动重新检查。",
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub(super) fn write(path: &Path, value: &impl Serialize) -> Result<()> {
    reject_link(path)?;
    let parent = path
        .parent()
        .ok_or_else(|| Error::business("update_path", "更新记录位置无效。"))?;
    fs::create_dir_all(parent)?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    temporary.write_all(&serde_json::to_vec_pretty(value)?)?;
    temporary.as_file().sync_all()?;
    temporary
        .persist(path)
        .map_err(|e| Error::internal("update atomic write", e.error))?;
    Ok(())
}

pub(super) fn save(
    directory: &Path,
    release: &Release,
    checked: u64,
    installing: bool,
) -> Result<()> {
    write(
        &directory.join("state.json"),
        &Saved {
            release: release.clone(),
            checked,
            installing,
        },
    )
}

pub(super) fn clear_release(directory: &Path) -> Result<()> {
    let file = directory.join("state.json");
    reject_link(&file)?;
    match fs::remove_file(file) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn require_current(
    expected: &Release,
    latest: Option<serde_json::Value>,
    changed: impl FnOnce(Option<serde_json::Value>) -> Result<()>,
) -> Result<()> {
    if latest.as_ref() == Some(&serde_json::to_value(expected)?) {
        return Ok(());
    }
    let withdrawn = latest.is_none();
    changed(latest)?;
    Err(if withdrawn {
        Error::business("update_withdrawn", "该更新已撤回，请重新检查版本。")
    } else {
        Error::business("update_changed", "可用版本已经变化，请重新检查并下载。")
    })
}

pub(super) fn backup_and_recheck(
    application: &Path,
    expected: &Release,
    fetch: impl FnOnce() -> Result<Option<serde_json::Value>>,
    changed: impl FnOnce(Option<serde_json::Value>) -> Result<()>,
) -> Result<PathBuf> {
    let directory = application.join("backups");
    reject_link(&directory)?;
    fs::create_dir_all(&directory)?;
    let container = tempfile::Builder::new()
        .prefix("before-update-")
        .tempdir_in(&directory)?;
    let destination = container.path().join("data");
    backup::snapshot(application, &destination)?;
    require_current(expected, fetch()?, changed)?;
    let destination = container.keep().join("data");
    Ok(destination)
}

pub(super) fn available_space(directory: &Path, required: u64) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let path: Vec<u16> = directory.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut available = 0;
        let ok = unsafe {
            windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
                path.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        if available < required {
            return Err(Error::business(
                "update_space",
                "升级所需空间不足，请释放磁盘空间后重试。",
            ));
        }
    }
    Ok(())
}

pub(super) async fn install(
    app: &tauri::AppHandle,
    state: &UpdateState,
    permit: &videobuddy_youtube_core::updates::UpdatePermit,
) -> Result<()> {
    state.gate.validate(permit)?;
    if state.status()?.phase != "ready" {
        return Err(Error::business(
            "update_not_ready",
            "请先完整下载并验证更新。",
        ));
    }
    let release = state
        .inner
        .lock()
        .map_err(|e| Error::internal("install release", e))?
        .release
        .clone()
        .ok_or_else(|| Error::business("update_missing", "请重新检查更新。"))?;
    let configuration = state.config()?;
    let endpoint = configuration.endpoint.clone();
    let client = network::client(app, &endpoint).await?;
    let latest = network::metadata(&client, &endpoint).await?;
    require_current(&release, latest, |value| {
        state.apply_manifest(app, value, permit)
    })?;
    if !release
        .validate(
            configuration,
            env!("CARGO_PKG_VERSION"),
            videobuddy_youtube_core::publisher::Workspace::schema_version(),
        )
        .map_err(|m| Error::business("update_contract", m))?
    {
        return Err(Error::business(
            "update_version",
            "更新版本已失效，请重新检查。",
        ));
    }
    let artifact = release
        .artifact()
        .map_err(|m| Error::business("update_contract", m))?
        .clone();
    let file = state.directory.join(format!("{}.exe", artifact.sha256));
    reject_link(&file)?;
    if fs::metadata(&file)?.len() != artifact.size {
        return Err(Error::business(
            "update_size",
            "更新包大小已变化，请重新下载。",
        ));
    }
    let bytes = fs::read(&file)?;
    if bytes.len() as u64 != artifact.size
        || format!("{:x}", Sha256::digest(&bytes)) != artifact.sha256
    {
        return Err(Error::business(
            "update_checksum",
            "更新包内容已变化，请重新下载。",
        ));
    }
    let executable = std::env::current_exe()?;
    let installed = executable
        .parent()
        .ok_or_else(|| Error::business("update_install_path", "当前安装位置无法核对。"))?;
    let update = app
        .updater_builder()
        .installer_arg(format!("/D={}", installed.display()))
        // The plugin's default hook hides and clears Tauri resources before the fallible
        // ShellExecute call. Keep the prepared UI usable if Windows rejects that call.
        // All application writes are quiesced below. On success the plugin exits immediately
        // and Windows releases the process resources and product guards.
        .on_before_exit(|| {})
        .build()
        .and_then(|u| u.restore_update(serde_json::to_value(&release)?))
        .map_err(|e| Error::internal("install metadata", e))?
        .ok_or_else(|| Error::business("update_version", "更新版本已失效，请重新检查。"))?;
    update.verify(&bytes).map_err(super::signature_error)?;
    let application = state
        .directory
        .parent()
        .ok_or_else(|| Error::business("update_path", "用户数据位置无效。"))?
        .to_owned();
    available_space(
        &application,
        artifact
            .size
            .saturating_mul(3)
            .saturating_add(256 * 1024 * 1024),
    )?;
    state.mutate(|i| {
        i.status.phase = "preparing".into();
        i.status.message = "正在核对任务、备份数据并准备安全重启…".into();
    })?;
    let app = app.clone();
    let directory = state.directory.clone();
    let gate = state.gate();
    let permit = permit.clone();
    let cancellation = state
        .cancellation
        .lock()
        .map_err(|e| Error::internal("install cancellation", e))?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ai = single_instance::acquire_local_ai().map_err(|_| Error::business("update_local_ai_busy", "独立本机 AI 仍在运行，请正常停止后升级。"))?;
        let publisher = app.state::<PublisherState>();
        let desktop = publisher.0.as_ref().map_err(Clone::clone)?;
        let access = app.state::<Arc<crate::native::youtube_access::AccessState>>();
        let install = || {
            gate.validate(&permit)?;
            // The desktop is idle and its maintenance lock is held. Commit the
            // new gate here without recursively locking the desktop to pause it.
            let backup = backup_and_recheck(
                &application,
                &release,
                || tauri::async_runtime::block_on(network::metadata(&client, &endpoint)),
                |value| app.state::<UpdateState>().accept_manifest(value, &permit),
            )?;
            write(&directory.join("install-receipt.json"), &serde_json::json!({"schemaVersion":1,"from":env!("CARGO_PKG_VERSION"),"target":release.version,"sha256":artifact.sha256,"backup":backup,"installation":executable,"stage":"prepared","created":seconds()}))?;
            save(&directory, &release, seconds(), true)?;
            gate.validate(&permit)?;
            if cancellation.is_cancelled() { return Err(Error::business("update_cancelled", "更新安装已停止，可以重新尝试。")); }
            update.install(bytes).map_err(|cause| {
                let mut error = Error::business("update_install_launch", "安装程序未能启动，更新包已保留，可稍后重试。");
                error.diagnostic = Some(format!("run signed installer: {cause}"));
                error
            })
        };
        app.state::<SettingsStore>()
            .with_maintenance(|| desktop.with_maintenance(|| access.with_update_backup(install)))?
    }).await.map_err(|e| Error::internal("install coordinator", e))?
}
