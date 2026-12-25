mod config;
use config::configuration;
pub(crate) use config::{builder, enabled_for};
mod network;
mod restart;
mod verification;
use crate::diagnostics::CommandTrace;
pub(crate) use verification::verify as verify_artifact;
pub(super) mod storage;
pub(crate) use restart::finish_restart;

use super::publisher::PublisherState;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;
use videobuddy_youtube_core::{
    publisher::{Error, Result, Workspace},
    updates::{
        Release, ReleaseConfiguration, UpdateAdmission, UpdateDecision, UpdateGate, UpdatePermit,
        UpdateStatus,
    },
};

#[cfg(test)]
fn prepare_data(directory: &std::path::Path, identifier: &str) -> Result<()> {
    if identifier == super::installation::PRODUCT_ID {
        storage::apply_pending(directory)?;
    }
    Ok(())
}

struct Inner {
    status: UpdateStatus,
    release: Option<Release>,
}

impl Inner {
    // Only a click on the explicit full-download action can request a restart.
    // A background check must not arm a later, ordinary download.
    fn requested_full(&self, action: Action) -> Option<String> {
        if matches!(action, Action::Download)
            && self.status.phase == "failed"
            && self.status.error_code.as_deref() == Some("update_delta")
        {
            return Some(self.release.as_ref()?.artifact().ok()?.sha256.clone());
        }
        None
    }
}

pub(crate) struct UpdateState {
    gate: Arc<UpdateGate>,
    inner: Mutex<Inner>,
    operation: tokio::sync::Mutex<()>,
    cancellation: Mutex<Arc<network::Cancellation>>,
    directory: PathBuf,
    config: Option<ReleaseConfiguration>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Action {
    Status,
    Check,
    Automatic,
    Download,
    Cancel,
    Install,
}

impl UpdateState {
    pub(crate) fn new(directory: PathBuf, identifier: &str) -> Result<Self> {
        Self::open(directory, configuration(identifier)?)
    }

    fn open(directory: PathBuf, config: Option<ReleaseConfiguration>) -> Result<Self> {
        let enabled = config.is_some();
        let (saved, mut read_error) = match if enabled {
            storage::load(&directory)
        } else {
            Ok(None)
        } {
            Ok(saved) => (saved, None),
            Err(error) => (None, Some(error.message)),
        };
        let version = env!("CARGO_PKG_VERSION").to_string();
        let decision = match (&saved, &config) {
            (Some(saved), Some(config)) => {
                match saved
                    .release
                    .decision(config, &version, Workspace::schema_version())
                {
                    Ok(decision) => Some(decision),
                    Err(message) => {
                        read_error = Some(message.into());
                        None
                    }
                }
            }
            _ => None,
        };
        let updated = decision == Some(UpdateDecision::Latest)
            && saved
                .as_ref()
                .is_some_and(|s| s.installing && s.release.version == version);
        let available = matches!(
            decision,
            Some(UpdateDecision::Available | UpdateDecision::Required)
        );
        // An unreadable policy may contain a minimum version. A missing policy
        // (fresh install / withdrawal) and the check timestamp carry no such gate.
        let required = read_error.is_some() || decision == Some(UpdateDecision::Required);
        let release = saved
            .as_ref()
            .filter(|_| available)
            .map(|s| s.release.clone());
        let incompatible = incompatible_installer(release.as_ref());
        let error_code = if incompatible.is_some() {
            Some("update_incompatible".into())
        } else {
            read_error.as_ref().map(|_| "update_cache".into())
        };
        let last_checked = if enabled {
            match storage::last_check(&directory) {
                Ok(last) => last.or(saved.as_ref().map(|s| s.checked)),
                Err(error) => {
                    read_error = Some(error.message);
                    None
                }
            }
        } else {
            None
        };
        let state = Self {
            gate: Arc::new(if enabled {
                UpdateGate::youtube(required)
            } else {
                UpdateGate::new(false)
            }),
            inner: Mutex::new(Inner {
                status: UpdateStatus {
                    admission: if required {
                        UpdateAdmission::Required
                    } else if enabled {
                        UpdateAdmission::Allowed
                    } else {
                        UpdateAdmission::Development
                    },
                    error_code,
                    last_attempted: None,
                    phase: if !enabled {
                        "development"
                    } else if updated {
                        "updated"
                    } else if read_error.is_some() || incompatible.is_some() {
                        "failed"
                    } else if available {
                        "available"
                    } else {
                        "idle"
                    }
                    .into(),
                    current_version: version,
                    target_version: release.as_ref().map(|s| s.version.clone()),
                    notes: release
                        .as_ref()
                        .map(|s| s.notes.clone())
                        .unwrap_or_default(),
                    downloaded: 0,
                    total: None,
                    bytes_per_second: None,
                    remaining_seconds: None,
                    message: if let Some(message) = incompatible {
                        message.into()
                    } else if let Some(error) = read_error {
                        error
                    } else if updated {
                        "新版本已启动，可在工作台核对原任务与授权。".into()
                    } else if required {
                        "当前版本已低于最低支持版本，请更新后继续。".into()
                    } else if available {
                        "发现新版本，可选择下载更新。".into()
                    } else if enabled {
                        "可在这里检查软件更新。".into()
                    } else {
                        "开发构建通过源码更新，安装版支持在线升级。".into()
                    },
                    last_checked,
                },
                release: release.filter(|_| incompatible.is_none()),
            }),
            operation: tokio::sync::Mutex::new(()),
            cancellation: Mutex::new(Arc::default()),
            directory,
            config,
        };
        Ok(state)
    }

    fn mutate(&self, call: impl FnOnce(&mut Inner)) -> Result<UpdateStatus> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| Error::internal("update state", e))?;
        call(&mut inner);
        let mut status = inner.status.clone();
        drop(inner);
        status.admission = self.gate.admission()?;
        Ok(status)
    }
    pub(crate) fn gate(&self) -> Arc<UpdateGate> {
        self.gate.clone()
    }
    fn status(&self) -> Result<UpdateStatus> {
        self.mutate(|_| {})
    }

    fn config(&self) -> Result<&ReleaseConfiguration> {
        self.config
            .as_ref()
            .ok_or_else(|| Error::business("update_disabled", "此版本未启用在线更新。"))
    }

    // Only a validated response (including an explicit 204 withdrawal) can lift a requirement.
    fn accept_manifest(
        &self,
        value: Option<serde_json::Value>,
        permit: &UpdatePermit,
    ) -> Result<()> {
        let now = seconds();
        let release = value
            .map(serde_json::from_value::<Release>)
            .transpose()
            .map_err(|_| Error::business("update_contract", "更新清单格式无效。"))?;
        let decision = match &release {
            None => UpdateDecision::Latest,
            Some(release) => release
                .decision(
                    self.config()?,
                    env!("CARGO_PKG_VERSION"),
                    Workspace::schema_version(),
                )
                .map_err(|message| Error::business("update_contract", message))?,
        };
        let required = decision == UpdateDecision::Required;
        let release = release.filter(|_| decision != UpdateDecision::Latest);
        let incompatible = incompatible_installer(release.as_ref());
        // Enforce a new minimum immediately. Never relax a gate until the policy
        // that will be loaded on the next launch has been replaced or cleared.
        self.gate.validate(permit)?;
        if required {
            self.gate.finish(permit, true)?;
        }
        if let Some(release) = &release {
            storage::save(&self.directory, release, now, false)?;
        } else {
            storage::clear_release(&self.directory)?;
        }
        if !required {
            self.gate.finish(permit, false)?;
        }
        self.mutate(|i| {
            i.status.last_checked = Some(now);
            i.status.error_code = incompatible.map(|_| "update_incompatible".into());
            i.status.phase = if incompatible.is_some() {
                "failed"
            } else if release.is_some() {
                "available"
            } else {
                "latest"
            }
            .into();
            i.status.target_version = release.as_ref().map(|r| r.version.clone());
            i.status.notes = release
                .as_ref()
                .map(|r| r.notes.clone())
                .unwrap_or_default();
            i.status.downloaded = 0;
            i.status.total = None;
            i.status.bytes_per_second = None;
            i.status.remaining_seconds = None;
            i.status.message = incompatible
                .unwrap_or(match decision {
                    UpdateDecision::Required => "当前版本已低于最低支持版本，请更新后继续。",
                    UpdateDecision::Available => "发现新版本，可选择下载更新。",
                    UpdateDecision::Latest => "当前已是最新版本。",
                })
                .into();
            i.release = release.as_ref().filter(|_| incompatible.is_none()).cloned();
        })?;
        storage::write(&self.directory.join("last-check.json"), &now)
    }

    async fn check(&self, app: &tauri::AppHandle, permit: &UpdatePermit) -> Result<()> {
        self.gate.checking(permit)?;
        let mut ready = None;
        self.mutate(|i| {
            if i.status.phase == "ready" {
                ready.clone_from(&i.release);
            } else {
                i.status.phase = "checking".into();
                i.status.message = "正在检查新版本…".into();
            }
        })?;
        let endpoint = &self.config()?.endpoint;
        let client = network::client(app, endpoint).await?;
        let value = network::metadata(&client, endpoint).await?;
        if let Some(ready) = ready
            && value.as_ref() == Some(&serde_json::to_value(ready)?)
        {
            let now = seconds();
            self.mutate(|i| i.status.last_checked = Some(now))?;
            return storage::write(&self.directory.join("last-check.json"), &now);
        }
        self.apply_manifest(app, value, permit)
    }

    fn apply_manifest(
        &self,
        app: &tauri::AppHandle,
        value: Option<serde_json::Value>,
        permit: &UpdatePermit,
    ) -> Result<()> {
        let result = self.accept_manifest(value, permit);
        if self.gate.admission()? == UpdateAdmission::Required {
            app.state::<PublisherState>()
                .0
                .as_ref()
                .map_err(Clone::clone)?
                .prepare_required_update()?;
        }
        result
    }

    async fn download(
        &self,
        app: &tauri::AppHandle,
        permit: &UpdatePermit,
        requested_full: Option<&str>,
    ) -> Result<()> {
        self.gate.validate(permit)?;
        let release = self
            .inner
            .lock()
            .map_err(|e| Error::internal("update release", e))?
            .release
            .clone()
            .ok_or_else(|| Error::business("update_missing", "请先检查新版本。"))?;
        if !release
            .validate(
                self.config()?,
                env!("CARGO_PKG_VERSION"),
                Workspace::schema_version(),
            )
            .map_err(|m| Error::business("update_contract", m))?
        {
            return Err(Error::business("update_version", "更新版本已失效。"));
        }
        let artifact = release
            .artifact()
            .map_err(|m| Error::business("update_contract", m))?;
        let update = app
            .updater_builder()
            .build()
            .and_then(|u| u.restore_update(serde_json::to_value(&release)?))
            .map_err(|e| Error::internal("restore update", e))?
            .ok_or_else(|| Error::business("update_version", "该版本已不适用于当前程序。"))?;
        let complete = self.directory.join(format!("{}.exe", artifact.sha256));
        super::secure::reject_link(&complete)?;
        if std::fs::metadata(&complete).is_ok_and(|m| m.len() == artifact.size) {
            let bytes = std::fs::read(&complete)?;
            if bytes.len() as u64 == artifact.size
                && format!("{:x}", Sha256::digest(&bytes)) == artifact.sha256
                && update.verify(&bytes).is_ok()
            {
                self.ready(artifact.size)?;
                return Ok(());
            }
            std::fs::remove_file(&complete)?;
        }
        if complete.exists() {
            std::fs::remove_file(&complete)?;
        }
        std::fs::create_dir_all(&self.directory)?;
        storage::available_space(&self.directory, artifact.size.saturating_mul(2))?;
        let temporary = self.directory.join(format!("{}.part", artifact.sha256));
        super::secure::reject_link(&temporary)?;
        let resumed = std::fs::metadata(&temporary).map_or(0, |m| m.len());
        if resumed > artifact.size {
            std::fs::remove_file(&temporary)?;
        }
        let cancellation = self
            .cancellation
            .lock()
            .map_err(|e| Error::internal("update cancellation", e))?
            .clone();
        self.mutate(|i| {
            i.status.phase = "downloading".into();
            i.status.downloaded = 0;
            i.status.total = None;
            i.status.message = "正在核对本机可复用的更新文件…".into();
        })?;
        let client = tokio::select! {
            biased;
            () = cancellation.wait() => return Err(Error::business("update_cancelled", "下载已取消，可稍后重新下载。")),
            result = network::client(app, &artifact.url) => result?,
        };
        self.gate.validate(permit)?;
        let fallback = || {
            Err(Error::business(
                "update_delta",
                format!(
                    "下载未完成，可改用完整包（{:.1} MiB）。",
                    artifact.size as f64 / 1048576.0
                ),
            ))
        };
        let source = if requested_full == Some(artifact.sha256.as_str()) {
            network::Transfer::restart(artifact)
        } else if resumed == artifact.size
            || self.config()?.identifier != videobuddy_youtube_core::updates::YOUTUBE_IDENTIFIER
        {
            network::Transfer::full(&artifact.url, artifact.size)
        } else {
            match network::Transfer::select(&client, artifact, &self.directory, &cancellation).await
            {
                Ok(source) => source,
                Err(error) if error.code == "update_delta" => return fallback(),
                Err(error) => return Err(error),
            }
        };
        self.gate.validate(permit)?;
        let total = source.total();
        let baseline =
            std::sync::atomic::AtomicU64::new(source.transferred(resumed.min(artifact.size)));
        let message = "下载完成后，可选择重启安装。";
        self.mutate(|i| {
            i.status.total = Some(total);
            i.status.message = message.into();
        })?;
        let started = Instant::now();
        let download = network::download(
            &client,
            &source,
            &temporary,
            &cancellation,
            |count| {
                if self.gate.validate(permit).is_err() {
                    cancellation.cancel();
                    return;
                }
                let offset = baseline.fetch_min(count, std::sync::atomic::Ordering::Relaxed);
                let speed =
                    count.saturating_sub(offset) as f64 / started.elapsed().as_secs_f64().max(0.1);
                let _ = self.mutate(|i| {
                    i.status.downloaded = count;
                    if i.status.message != message {
                        i.status.message = message.into();
                    }
                    i.status.bytes_per_second = Some(speed);
                    i.status.remaining_seconds =
                        (speed > 0.0).then(|| ((total - count) as f64 / speed).ceil() as u64);
                });
            },
            || {
                let _ = self.mutate(|i| {
                    i.status.message = "更新下载已有60秒没有新数据，正在等待网络恢复…".into();
                });
            },
        )
        .await;
        if source.is_delta()
            && download.as_ref().is_err_and(|e| {
                matches!(
                    e.code.as_str(),
                    "update_download" | "update_size" | "update_delta"
                )
            })
        {
            return fallback();
        }
        download?;
        if cancellation.is_cancelled() {
            return Err(Error::business(
                "update_cancelled",
                "下载已取消，可稍后重新下载。",
            ));
        }
        self.gate.validate(permit)?;
        self.mutate(|i| {
            i.status.phase = "verifying".into();
            i.status.message = "正在核对更新签名及完整性…".into();
        })?;
        let bytes = std::fs::read(&temporary)?;
        if bytes.len() as u64 != artifact.size
            || format!("{:x}", Sha256::digest(&bytes)) != artifact.sha256
        {
            std::fs::remove_file(&temporary)?;
            if source.is_delta() {
                return fallback();
            }
            return Err(Error::business(
                "update_checksum",
                "更新包完整性检查失败，请重新下载。",
            ));
        }
        update.verify(&bytes).map_err(signature_error)?;
        self.gate.validate(permit)?;
        if cancellation.is_cancelled() {
            return Err(Error::business(
                "update_cancelled",
                "下载已取消，可稍后重新下载。",
            ));
        }
        std::fs::rename(&temporary, &complete)?;
        self.ready(total)?;
        Ok(())
    }

    fn ready(&self, size: u64) -> Result<()> {
        self.mutate(|i| {
            i.status.phase = "ready".into();
            i.status.downloaded = size;
            i.status.total = Some(size);
            i.status.bytes_per_second = None;
            i.status.remaining_seconds = Some(0);
            i.status.message = "更新已就绪，点击重启升级后安装。".into();
        })?;
        Ok(())
    }
}

fn incompatible_installer(release: Option<&Release>) -> Option<&'static str> {
    release?.check_schema(Workspace::schema_version()).err()
}

fn seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn failure_phase(action: Action, code: &str) -> &'static str {
    if code == "update_cancelled" {
        "cancelled"
    } else if matches!(action, Action::Install)
        && matches!(
            code,
            "update_install_launch"
                | "workspace_busy"
                | "update_authorization_busy"
                | "update_background_busy"
                | "update_local_ai_busy"
        )
    {
        "ready"
    } else {
        "failed"
    }
}

// Keep checking when the WebView is suspended. IPC and the timer share one
// monotonic six-hour interval and the same operation lock.
pub(crate) fn start_automatic(app: &tauri::AppHandle) {
    if app.state::<UpdateState>().config.is_none() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let state = app.state::<UpdateState>();
            if let Err(error) = state.perform(&app, Action::Automatic).await {
                crate::diagnostics::Diagnostics::record("update_automatic", &error.code);
            }
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
}

#[tauri::command]
pub(crate) async fn publisher_update(
    trace: CommandTrace,
    app: tauri::AppHandle,
    action: Action,
) -> Result<UpdateStatus> {
    let trace = trace.enter();
    let state = app.state::<UpdateState>();
    let result = state.perform(&app, action).await;
    if let Ok(status) = &result
        && let Some(code) = &status.error_code
    {
        trace.failed(code, None);
    } else {
        trace.finish(&result);
    }
    result
}

impl UpdateState {
    async fn perform(&self, app: &tauri::AppHandle, action: Action) -> Result<UpdateStatus> {
        if self.config.is_none() || matches!(action, Action::Status) {
            return self.status();
        }
        if matches!(action, Action::Cancel) {
            self.cancellation
                .lock()
                .map_err(|e| Error::internal("cancel update", e))?
                .cancel();
            return self.status();
        }
        let Ok(_operation) = self.operation.try_lock() else {
            return self.status();
        };
        if matches!(action, Action::Automatic) && !self.gate.check_due()? {
            return self.status();
        }
        let cancellation = Arc::new(network::Cancellation::default());
        *self
            .cancellation
            .lock()
            .map_err(|e| Error::internal("update cancellation", e))? = cancellation.clone();
        let mut requested_full = None;
        self.mutate(|i| {
            requested_full = i.requested_full(action);
            i.status.error_code = None;
            i.status.last_attempted = Some(seconds());
        })?;
        let permit = self.gate.installation_permit()?;
        let result = if matches!(action, Action::Install) {
            // Do not drop the maintenance worker while it holds the backup/installer locks.
            storage::install(app, self, &permit).await
        } else {
            self.check_and_download(
                app,
                action,
                &permit,
                &cancellation,
                requested_full.as_deref(),
            )
            .await
        };
        match result {
            Ok(()) => self.status(),
            Err(error) => {
                self.gate.fail(&permit)?;
                self.failure(action, error)
            }
        }
    }

    async fn check_and_download(
        &self,
        app: &tauri::AppHandle,
        action: Action,
        permit: &UpdatePermit,
        cancellation: &network::Cancellation,
        requested_full: Option<&str>,
    ) -> Result<()> {
        tokio::select! {
            biased;
            () = cancellation.wait() => return Err(Error::business("update_cancelled", "更新检查已停止。")),
            result = self.check(app, permit) => result?,
        }
        if matches!(action, Action::Download) && self.status()?.phase == "available" {
            self.download(app, permit, requested_full).await?;
        }
        Ok(())
    }

    fn failure(&self, action: Action, error: Error) -> Result<UpdateStatus> {
        let mut event = crate::diagnostics::Event::new("updates", "update_failed");
        event.failure(&error.code, error.diagnostic.clone());
        crate::diagnostics::emit(event);
        self.mutate(|i| {
            if matches!(action, Action::Automatic) && i.status.phase == "ready" {
                return;
            }
            if !matches!(error.code.as_str(), "update_changed" | "update_withdrawn") {
                i.status.phase = failure_phase(action, &error.code).into();
            }
            i.status.error_code = Some(error.code);
            i.status.message = error.message;
        })
    }
}

fn signature_error(cause: impl std::fmt::Display) -> Error {
    let mut error = Error::business("update_signature", "更新包签名验证失败，请重新检查并下载。");
    error.diagnostic = Some(format!("update signature: {cause}"));
    error
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signature_failures_have_a_stable_safe_reason() {
        let error = signature_error("synthetic verification detail");
        assert_eq!(error.code, "update_signature");
        assert!(!error.message.contains("synthetic"));
        assert!(
            error
                .diagnostic
                .unwrap()
                .contains("synthetic verification detail")
        );
    }

    #[test]
    fn public_update_contract_rejects_development_import() {
        assert!(serde_json::from_str::<Action>(r#""import_development""#).is_err());
    }

    #[test]
    fn update_status_has_no_development_import_capability() {
        let temporary = tempfile::tempdir().unwrap();
        let state = UpdateState::new(
            temporary.path().join("updates"),
            super::super::installation::PRODUCT_ID,
        )
        .unwrap();
        let status = serde_json::to_value(state.status().unwrap()).unwrap();
        assert!(status.get("migration_available").is_none());
    }

    #[test]
    fn formal_startup_preserves_existing_data_without_an_import_record() {
        let temporary = tempfile::tempdir().unwrap();
        let publisher = temporary.path().join("publisher");
        std::fs::create_dir(&publisher).unwrap();
        std::fs::write(publisher.join("existing.json"), "formal-user-data").unwrap();
        prepare_data(temporary.path(), super::super::installation::PRODUCT_ID).unwrap();
        assert_eq!(
            std::fs::read_to_string(publisher.join("existing.json")).unwrap(),
            "formal-user-data"
        );
        assert_eq!(std::fs::read_dir(temporary.path()).unwrap().count(), 1);
    }

    #[test]
    fn occupied_install_retains_verified_package_and_requires_an_explicit_retry() {
        for code in [
            "update_install_launch",
            "workspace_busy",
            "update_authorization_busy",
            "update_background_busy",
            "update_local_ai_busy",
        ] {
            assert_eq!(failure_phase(Action::Install, code), "ready");
        }
        assert_eq!(
            failure_phase(Action::Download, "update_cancelled"),
            "cancelled"
        );
        assert_eq!(failure_phase(Action::Install, "update_checksum"), "failed");
        assert_eq!(failure_phase(Action::Check, "update_network"), "failed");
    }
}

#[cfg(test)]
mod youtube_tests {
    use super::*;
    use videobuddy_youtube_core::updates::YOUTUBE_IDENTIFIER;

    fn fixture() -> (ReleaseConfiguration, serde_json::Value) {
        let config = ReleaseConfiguration {
            schema_version: 1,
            identifier: YOUTUBE_IDENTIFIER.into(),
            product: "videohub".into(),
            endpoint: "https://hub.example.test/api/desktop/v1/updates/latest".into(),
            pubkey: "synthetic".into(),
        };
        let digest = "a".repeat(64);
        let release = serde_json::json!({
            "product": "videohub", "identifier": YOUTUBE_IDENTIFIER,
            "version": "99.0.0", "minimum_version": "99.0.0",
            "notes": "fixture", "pub_date": "2026-12-15T00:00:00Z",
            "schema_min": 0, "schema_max": 9999,
            "platforms": {"windows-x86_64": {
                "url": format!("https://hub.example.test/downloads/desktop/99.0.0/{digest}.exe"),
                "sha256": digest, "signature": "Zml4dHVyZQ==", "size": 4
            }}
        });
        (config, release)
    }

    #[test]
    fn full_retry_only_applies_to_the_failed_download_before_a_fresh_check() {
        let temp = tempfile::tempdir().unwrap();
        let (config, manifest) = fixture();
        let state = UpdateState::open(temp.path().into(), Some(config)).unwrap();
        let permit = state.gate.installation_permit().unwrap();
        state
            .accept_manifest(Some(manifest.clone()), &permit)
            .unwrap();
        state
            .failure(
                Action::Download,
                Error::business("update_delta", "fallback"),
            )
            .unwrap();
        {
            let inner = state.inner.lock().unwrap();
            assert_eq!(inner.requested_full(Action::Download), Some("a".repeat(64)));
            assert_eq!(inner.requested_full(Action::Check), None);
            assert_eq!(inner.requested_full(Action::Automatic), None);
        }
        state.accept_manifest(Some(manifest), &permit).unwrap();
        assert_eq!(
            state.inner.lock().unwrap().requested_full(Action::Download),
            None
        );
    }

    #[test]
    fn signed_out_checks_restore_a_requirement_until_valid_withdrawal() {
        let temp = tempfile::tempdir().unwrap();
        let (config, mut release) = fixture();
        let open = || UpdateState::open(temp.path().into(), Some(config.clone())).unwrap();
        let state = open();
        let permit = state.gate.installation_permit().unwrap();
        assert_eq!(state.status().unwrap().admission, UpdateAdmission::Allowed);
        state
            .accept_manifest(Some(release.clone()), &permit)
            .unwrap();
        assert_eq!(state.status().unwrap().admission, UpdateAdmission::Required);
        drop(state);
        let state = open();
        let permit = state.gate.installation_permit().unwrap();
        state.gate.checking(&permit).unwrap();
        assert_eq!(state.status().unwrap().admission, UpdateAdmission::Required);
        release.as_object_mut().unwrap().remove("minimum_version");
        assert!(state.accept_manifest(Some(release), &permit).is_err());
        state.gate.fail(&permit).unwrap();
        assert_eq!(state.status().unwrap().admission, UpdateAdmission::Required);
        state.accept_manifest(None, &permit).unwrap();
        assert_eq!(state.status().unwrap().phase, "latest");
        assert_eq!(open().status().unwrap().admission, UpdateAdmission::Allowed);
    }

    #[test]
    fn a_failed_policy_write_cannot_lift_a_requirement() {
        let temp = tempfile::tempdir().unwrap();
        let (config, mut release) = fixture();
        let state = UpdateState::open(temp.path().into(), Some(config)).unwrap();
        let permit = state.gate.installation_permit().unwrap();
        // A directory at the policy path makes replacement and removal fail on Windows.
        std::fs::create_dir(temp.path().join("state.json")).unwrap();
        assert!(
            state
                .accept_manifest(Some(release.clone()), &permit)
                .is_err()
        );
        assert!(state.gate.require().is_err());
        assert!(state.accept_manifest(None, &permit).is_err());
        assert!(state.gate.require().is_err());
        release["minimum_version"] = "0.0.0".into();
        assert!(state.accept_manifest(Some(release), &permit).is_err());
        assert!(state.gate.require().is_err());
        std::fs::remove_dir(temp.path().join("state.json")).unwrap();
        state.accept_manifest(None, &permit).unwrap();
        state.gate.require().unwrap();
    }

    #[test]
    fn unreadable_or_invalid_policy_blocks_until_a_valid_check() {
        let temp = tempfile::tempdir().unwrap();
        let (config, mut release) = fixture();
        let open = || UpdateState::open(temp.path().into(), Some(config.clone())).unwrap();
        let file = temp.path().join("state.json");
        open().gate.require().unwrap();
        for bytes in [b"{".to_vec(), vec![0; 131_073]] {
            std::fs::write(&file, bytes).unwrap();
            let state = open();
            let permit = state.gate.installation_permit().unwrap();
            state.gate.checking(&permit).unwrap();
            state.gate.fail(&permit).unwrap();
            assert_eq!(state.status().unwrap().phase, "failed");
            assert_eq!(state.gate.require().unwrap_err().code, "update_required");
            assert!(
                state
                    .accept_manifest(Some(serde_json::Value::Null), &permit)
                    .is_err()
            );
            assert!(state.gate.require().is_err());
            state.accept_manifest(None, &permit).unwrap();
            open().gate.require().unwrap();
        }
        release["minimum_version"] = "0.0.0".into();
        let mut invalid = release.clone();
        invalid["platforms"]["windows-x86_64"]["sha256"] = "invalid".into();
        storage::save(
            temp.path(),
            &serde_json::from_value(invalid).unwrap(),
            1,
            false,
        )
        .unwrap();
        let state = open();
        assert!(state.gate.require().is_err());
        let permit = state.gate.installation_permit().unwrap();
        state.accept_manifest(Some(release), &permit).unwrap();
        open().gate.require().unwrap();
        std::fs::write(temp.path().join("last-check.json"), "{").unwrap();
        open().gate.require().unwrap();
    }

    #[test]
    fn incompatible_requirement_persists_until_a_valid_rollback() {
        let temp = tempfile::tempdir().unwrap();
        let (config, mut release) = fixture();
        let open = || UpdateState::open(temp.path().into(), Some(config.clone())).unwrap();
        let state = open();
        let permit = state.gate.installation_permit().unwrap();
        release["schema_max"] = 1.into();
        state
            .accept_manifest(Some(release.clone()), &permit)
            .unwrap();
        for state in [state, open()] {
            assert_eq!(state.status().unwrap().admission, UpdateAdmission::Required);
            assert_eq!(state.status().unwrap().phase, "failed");
            assert!(state.gate.require().is_err());
            assert!(state.inner.lock().unwrap().release.is_none());
        }
        let state = open();
        let permit = state.gate.installation_permit().unwrap();
        release["minimum_version"] = "0.0.0".into();
        release["version"] = "1.0.0".into();
        assert!(
            state
                .accept_manifest(Some(release.clone()), &permit)
                .is_err()
        );
        assert!(open().gate.require().is_err());
        release["platforms"]["windows-x86_64"]["url"] = format!(
            "https://hub.example.test/downloads/desktop/1.0.0/{}.exe",
            "a".repeat(64)
        )
        .into();
        state.accept_manifest(Some(release), &permit).unwrap();
        assert_eq!(state.status().unwrap().phase, "latest");
        open().gate.require().unwrap();
    }

    #[test]
    fn after_backup_only_an_identical_live_manifest_allows_installation() {
        let (config, manifest) = fixture();
        let expected: Release = serde_json::from_value(manifest.clone()).unwrap();
        let mut changed = manifest.clone();
        changed["minimum_version"] = "0.0.0".into();
        for (response, code, required) in [
            (Ok(None), "update_withdrawn", false),
            (Ok(Some(changed)), "update_changed", false),
            (Ok(Some(serde_json::Value::Null)), "update_contract", true),
            (
                Err(Error::business("update_timeout", "timeout")),
                "update_timeout",
                true,
            ),
            (Ok(Some(manifest.clone())), "", true),
        ] {
            let temp = tempfile::tempdir().unwrap();
            let state =
                UpdateState::open(temp.path().join("updates"), Some(config.clone())).unwrap();
            let permit = state.gate.installation_permit().unwrap();
            state
                .accept_manifest(Some(manifest.clone()), &permit)
                .unwrap();
            let result = storage::backup_and_recheck(
                temp.path(),
                &expected,
                || {
                    let dir = std::fs::read_dir(temp.path().join("backups"))
                        .unwrap()
                        .next()
                        .unwrap()
                        .unwrap()
                        .path();
                    assert!(dir.join("data/backup-manifest.json").is_file());
                    response
                },
                |value| state.accept_manifest(value, &permit),
            );
            if code.is_empty() {
                assert!(result.unwrap().join("backup-manifest.json").is_file());
            } else {
                assert_eq!(result.unwrap_err().code, code);
            }
            assert_eq!(state.gate.require().is_err(), required);
        }
    }

    #[test]
    fn optional_manifest_only_advertises_an_update() {
        let temp = tempfile::tempdir().unwrap();
        let (config, mut release) = fixture();
        let state = UpdateState::open(temp.path().into(), Some(config)).unwrap();
        let permit = state.gate.installation_permit().unwrap();
        release["minimum_version"] = env!("CARGO_PKG_VERSION").into();
        state.accept_manifest(Some(release), &permit).unwrap();
        let status = state.status().unwrap();
        assert_eq!(status.admission, UpdateAdmission::Allowed);
        assert_eq!(status.phase, "available");
        assert_eq!(status.downloaded, 0);
        assert_eq!(status.target_version.as_deref(), Some("99.0.0"));
        assert!(!state.gate.check_due().unwrap());
    }
}
