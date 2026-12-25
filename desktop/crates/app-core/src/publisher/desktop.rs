use super::execution::{Execution, Submission};
use super::*;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};
mod catalog_probe;
pub use catalog_probe::CatalogProbe;
#[cfg(test)]
mod tests;

pub trait WorkspaceSecrets: Send + Sync {
    fn workspace(&self, path: &Path) -> Arc<dyn SecretStorage>;
    fn legacy(&self) -> Arc<dyn SecretStorage>;
    fn legacy_at(&self, _path: &Path) -> Arc<dyn SecretStorage> {
        self.legacy()
    }
}
#[derive(Serialize)]
pub struct JobView {
    #[serde(flatten)]
    pub job: Job,
    pub upload_locked: bool,
    pub batch_owned: bool,
    pub process: ProcessDetails,
    pub video_available: bool,
    pub cover_available: bool,
    pub text_approval_valid: bool,
}
#[derive(Serialize)]
pub struct PublisherSnapshot {
    pub workspace_features: [&'static str; 30],
    pub account: AccountStatus,
    pub workspace_ready: bool,
    pub direct_branding: bool,
    pub background_work: BackgroundWork,
    pub automation: Option<AutomationSnapshot>,
    pub jobs: Vec<JobView>,
    pub settings: Option<ServiceSettings>,
    pub active: Option<String>,
    pub has_api_key: bool,
    pub has_google_client: bool,
    pub google_applications: Vec<GoogleApplication>,
    pub google_setup: Option<GoogleSetupStatus>,
    pub google_authorization: Option<AuthorizationStatus>,
    pub execution_error: Option<Error>,
    pub background_error: Option<Error>,
}
struct Context {
    workspace: Option<Arc<Workspace>>,
    branding: Option<Arc<super::branding::Branding>>,
    google: Option<Arc<Google>>,
    execution: Option<Arc<Execution>>,
    reporter: Option<Arc<super::status::StatusReporter>>,
    monitors: Option<super::monitors::Monitors>,
}
fn branding_busy() -> Error {
    Error::business("branding_busy", "请等待频道素材生成结束，或先停止等待。")
}

fn require_channel_branding(store: &Workspace) -> Result<()> {
    if store
        .owner()
        .is_some_and(super::platform_account::valid_youtube_owner)
    {
        return Err(Error::business(
            "channel_branding_retired",
            "频道形象请在 YouTube Studio 中维护。",
        ));
    }
    Ok(())
}

pub struct PublisherDesktop {
    account: Arc<DesktopAccount>,
    secrets: Arc<dyn WorkspaceSecrets>,
    output: PathBuf,
    context: Mutex<Context>,
    media: Arc<dyn MediaTools>,
    ai: Arc<AiPacking>,
    google_gateway: Arc<dyn GoogleGateway>,
    status_gateway: Arc<dyn StatusGateway>,
}
impl PublisherDesktop {
    pub fn new(
        account: DesktopAccount,
        secrets: Arc<dyn WorkspaceSecrets>,
        output: PathBuf,
        media: Arc<dyn MediaTools>,
        ai: Arc<dyn AiGateway>,
        google_gateway: Arc<dyn GoogleGateway>,
        status_gateway: Arc<dyn StatusGateway>,
    ) -> Self {
        let account = Arc::new(account);
        let ai = Arc::new(AiPacking::new(ai).with_account(account.clone()));
        Self {
            account,
            secrets,
            output,
            context: Mutex::new(Context {
                workspace: None,
                branding: None,
                google: None,
                execution: None,
                reporter: None,
                monitors: None,
            }),
            media,
            ai,
            google_gateway,
            status_gateway,
        }
    }
    fn lock(&self) -> Result<MutexGuard<'_, Context>> {
        self.context
            .lock()
            .map_err(|e| Error::internal("desktop context", e))
    }
    fn idle(&self, context: &Context) -> Result<()> {
        if context
            .execution
            .as_ref()
            .map(|e| e.busy())
            .transpose()?
            .unwrap_or(false)
            || context
                .branding
                .as_ref()
                .map(|b| b.active())
                .transpose()?
                .unwrap_or(false)
        {
            return Err(Error::business(
                "workspace_busy",
                "请先暂停并等待当前任务结束，再退出或切换账号。",
            ));
        }
        Ok(())
    }
    pub fn with_maintenance<T>(&self, operation: impl FnOnce() -> Result<T>) -> Result<T> {
        let context = self.lock()?;
        self.idle(&context)?;
        if let Some(google) = &context.google
            && (google.authorization_status()?.waiting
                || matches!(
                    google.setup_status()?.state,
                    GoogleSetupState::Waiting | GoogleSetupState::Received
                ))
        {
            return Err(Error::business(
                "update_authorization_busy",
                "Google 授权正在处理，请完成或取消后升级。",
            ));
        }
        if let Some(monitors) = &context.monitors {
            monitors.quiesce()?;
        }
        let result = operation();
        if let Some(monitors) = &context.monitors {
            monitors.resume();
        }
        result
    }
    fn activate(&self, context: &mut Context) -> Result<()> {
        self.idle(context)?;
        context.monitors = None;
        if let Some(google) = &context.google {
            google.cancel_authorization()?;
            google.cancel_setup()?;
        }
        self.account
            .prepare_platform_workspace(self.secrets.as_ref())?;
        let path = self.account.workspace_path()?;
        let store = self
            .account
            .open_workspace(&self.output, self.secrets.workspace(&path))?;
        GooglePool::new(&store).migrate()?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            store.update_services(Some(None), |settings, _| {
                settings.ai_base_url.clear();
                settings.ai_health = None;
                Ok(())
            })?;
        }
        store.update_settings(|s| {
            if s.google_notice.starts_with("等待你在 Google 页面授权")
                || s.google_notice.starts_with("已收到 Google 返回")
            {
                s.google_notice = "上次授权已中断，可以重新添加账号；已有授权不受影响。".into();
            }
            if let Some(draft) = &mut s.channel_branding
                && draft.state == "running"
            {
                draft.state = "paused".into();
                draft.message = "上次生成已中断，素材和请求编号保留，可检查后继续。".into();
            }
            Ok(())
        })?;
        let store = Arc::new(store);
        let google = Arc::new(
            Google::new(store.clone(), self.google_gateway.clone())
                .with_authority(self.account.clone()),
        );
        google.migrate_applications()?;
        let execution = Arc::new(
            Execution::new(
                store.clone(),
                google.clone(),
                self.media.clone(),
                self.ai.clone(),
            )
            .with_resource_authority(self.account.clone()),
        );
        let branding = Arc::new(super::branding::Branding::new(
            store.clone(),
            self.ai.clone(),
            self.media.clone(),
        ));
        let reporter = Arc::new(super::status::StatusReporter::new(
            store.clone(),
            self.status_gateway.clone(),
        ));
        context.reporter = Some(reporter.clone());
        let monitors = super::monitors::Monitors::start(
            store.clone(),
            self.ai.clone(),
            execution.clone(),
            reporter,
            self.media.clone(),
            self.account.update_gate.clone(),
        )?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            monitors.watch_membership(
                self.account.clone(),
                execution.clone(),
                branding.clone(),
                google.clone(),
            )?;
        }
        context.monitors = Some(monitors);
        context.execution = Some(execution);
        context.google = Some(google);
        context.branding = Some(branding);
        context.workspace = Some(store);
        Ok(())
    }
    fn workspace<'a>(&self, context: &'a Context, work: bool) -> Result<&'a Arc<Workspace>> {
        if work {
            self.account.require_work()?;
        }
        Self::owned_workspace(context, &self.account.owner()?)
    }
    fn owned_workspace<'a>(context: &'a Context, owner: &Owner) -> Result<&'a Arc<Workspace>> {
        let workspace = context
            .workspace
            .as_ref()
            .filter(|s| s.owner() == Some(owner))
            .ok_or_else(|| {
                Error::business(
                    "workspace_not_ready",
                    "当前账号工作区尚未就绪，请在「我的账号」刷新状态。",
                )
            })?;
        Ok(workspace)
    }
    pub fn open_local_ai(&self) -> Result<String> {
        let context = self.lock()?;
        self.workspace(&context, false)?;
        Err(Error::business(
            "personal_ai_not_shared",
            "软件账号模式请连接自己的 AI 服务；本机个人订阅授权不能在不同软件账号间共用。",
        ))
    }
    pub fn support_diagnostics(
        &self,
    ) -> Result<Option<(serde_json::Value, Vec<serde_json::Value>)>> {
        let context = self.lock()?;
        let store = match self.workspace(&context, false) {
            Ok(store) => store,
            Err(error)
                if matches!(
                    error.code.as_str(),
                    "workspace_not_ready"
                        | "account_login_required"
                        | "publisher_account_required"
                        | "SESSION_EXPIRED"
                ) =>
            {
                return Ok(None);
            }
            Err(error) => return Err(error),
        };
        let settings = store.settings()?;
        let summary = serde_json::json!({
            "local_video_directory_configured": !settings.local_video_dir.is_empty(),
            "output_directory_configured": !settings.output_dir.is_empty(),
            "proxy_configured": !settings.proxy.is_empty(),
            "text_provider": settings.text_provider,
            "google_accounts": settings.google_accounts.len(),
            "google_status_sync": settings.google_status_sync,
            "custom_ffmpeg_configured": !settings.ffmpeg_path.is_empty(),
        });
        Ok(Some((summary, store.support_task_history()?)))
    }

    pub fn snapshot(&self) -> Result<PublisherSnapshot> {
        let c = self.lock()?;
        self.account.refresh_youtube_if_due()?;
        // Cancellation and close protection remain available after identity data is hidden.
        let background_work = BackgroundWork {
            tasks: c
                .execution
                .as_ref()
                .map(|execution| {
                    Ok::<_, Error>(execution.busy()? && execution.failure()?.is_none())
                })
                .transpose()?
                .unwrap_or(false),
            branding: c
                .branding
                .as_ref()
                .map(|branding| branding.active())
                .transpose()?
                .unwrap_or(false),
        };
        let mut account = self.account.status()?;
        let ready = account.logged_in
            && c.workspace
                .as_ref()
                .is_some_and(|s| self.account.owner().is_ok_and(|o| s.owner() == Some(&o)));
        if !ready {
            if let Some(google) = &c.google
                && let Err(error) = google.invalidate_authorization()
            {
                account.message = error.message;
            }
            if let Some(google) = &c.google
                && let Err(error) = google.cancel_setup()
            {
                account.message = error.message;
            }
            if account.logged_in {
                account.message = "已登录，工作区尚未就绪，请刷新账号状态后重试。".into();
            }
            return Ok(PublisherSnapshot {
                workspace_features: [
                    "local_workspace_v1",
                    "missing_uploaded_reset_v1",
                    "retained_upload_deletion_v1",
                    "task_recovery_v1",
                    "publish_preflight_v1",
                    "automation_retry_v1",
                    "automation_ended_retry_v1",
                    "process_details_v2",
                    "resource_automation_v1",
                    "automation_selection_policy_v1",
                    "automation_pipeline_v2",
                    "automation_pipeline_v3",
                    "automation_preparation_progress_v1",
                    "publication_copy_v1",
                    "source_metadata_v1",
                    "source_cleanup_v2",
                    "source_cleanup_v3",
                    "publisher_material_modes_v1",
                    "publication_title_prefix_v1",
                    "source_keywords_adjustment_v1",
                    "original_publication_v1",
                    "resource_summary_v2",
                    "catalog_probe_v1",
                    "archive_jobs",
                    "branding_drafts",
                    "channel_profile_v1",
                    "channel_branding_target_v1",
                    "google_onboarding_v060",
                    "account_services_v060",
                    "publisher_billing_center_v1",
                ],
                account,
                automation: None,
                workspace_ready: false,
                direct_branding: false,
                background_work,
                jobs: Vec::new(),
                settings: None,
                active: None,
                has_api_key: false,
                has_google_client: false,
                google_applications: Vec::new(),
                google_setup: None,
                google_authorization: None,
                execution_error: None,
                background_error: None,
            });
        }
        let store = self.workspace(&c, false)?;
        let setup_idle = !self.execution(&c)?.busy()? && !self.branding(&c)?.active()?;
        self.google(&c)?.poll_setup(setup_idle)?;
        let batch_owned = store.batch_owned_job_ids()?;
        let jobs = store
            .jobs()?
            .into_iter()
            .map(|mut job| {
                let cover_available = std::fs::metadata(&job.cover_path)
                    .is_ok_and(|file| file.is_file() && file.len() > 0);
                let upload_locked = store.upload_locked(&job)?;
                if !upload_locked
                    && cover_available
                    && job.material_mode == Some(super::MaterialMode::ReuseSource)
                {
                    job.clear_source_poster_failure("发布封面已就绪，请核对文案和发布设置。");
                }
                Ok(JobView {
                    batch_owned: batch_owned.contains(&job.id),
                    video_available: std::fs::metadata(&job.video_path)
                        .is_ok_and(|file| file.is_file() && file.len() > 0),
                    cover_available,
                    text_approval_valid: rules::publish::text_approval_valid(&job)?,
                    upload_locked,
                    process: store.process_details(&job.id)?,
                    job,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let mut settings = store.settings()?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            settings.ai_channel_status = Some(super::ai::channel_status(store)?);
        }
        let has_api_key = if let Some(status) = &settings.ai_channel_status {
            status.text.has_key
        } else {
            store
                .secret::<String>("openai_key")?
                .is_some_and(|key| !key.is_empty())
        };
        Ok(PublisherSnapshot {
            direct_branding: super::branding::direct_branding(store.owner(), &settings.ai_base_url),
            workspace_features: [
                "local_workspace_v1",
                "missing_uploaded_reset_v1",
                "retained_upload_deletion_v1",
                "task_recovery_v1",
                "publish_preflight_v1",
                "automation_retry_v1",
                "automation_ended_retry_v1",
                "process_details_v2",
                "resource_automation_v1",
                "automation_selection_policy_v1",
                "automation_pipeline_v2",
                "automation_pipeline_v3",
                "automation_preparation_progress_v1",
                "publication_copy_v1",
                "source_metadata_v1",
                "source_cleanup_v2",
                "source_cleanup_v3",
                "publisher_material_modes_v1",
                "publication_title_prefix_v1",
                "source_keywords_adjustment_v1",
                "original_publication_v1",
                "resource_summary_v2",
                "catalog_probe_v1",
                "archive_jobs",
                "branding_drafts",
                "channel_profile_v1",
                "channel_branding_target_v1",
                "google_onboarding_v060",
                "account_services_v060",
                "publisher_billing_center_v1",
            ],
            account,
            automation: Some(self.execution(&c)?.automation_snapshot()?),
            workspace_ready: true,
            background_work,
            jobs,
            settings: Some(settings),
            active: self.execution(&c)?.queue.active()?,
            has_api_key,
            has_google_client: self.google(&c)?.client_config()?.is_some(),
            google_applications: store.google_applications()?,
            google_setup: Some(self.google(&c)?.setup_status()?),
            google_authorization: Some(self.google(&c)?.authorization_status()?),
            execution_error: self
                .execution(&c)?
                .failure()?
                .or(self.branding(&c)?.failure()?),
            background_error: c
                .monitors
                .as_ref()
                .map(|m| m.failure())
                .transpose()?
                .flatten(),
        })
    }
    pub fn platform_status(&self) -> Result<AccountStatus> {
        self.account.status()
    }
    pub fn authorize_update(&self) -> Result<crate::updates::UpdatePermit> {
        self.account.authorize_update()
    }
    /// Local snapshot only. A network probe must revalidate scope and proxy after I/O.
    /// The native adapter never accepts a workspace path from the webview.
    /// File dialogs run outside this guard and must re-enter it after selection.
    pub fn with_download_login<T>(
        &self,
        session_scope: &str,
        change: bool,
        operation: impl FnOnce(&Path) -> Result<T>,
    ) -> Result<T> {
        let c = self.lock()?;
        let store = self.publish_workspace(&c, session_scope)?;
        let execution = self.execution(&c)?;
        if !execution.is_youtube_workspace() {
            return Err(Error::business(
                "workspace_not_ready",
                "请先进入 YouTube 工作区。",
            ));
        }
        if !change {
            return operation(store.root());
        }
        self.idle(&c)?;
        execution.configure_while_idle(|| {
            let saved = operation(store.root())?;
            execution.clear_source_cache();
            execution.clear_source_observation();
            Ok(saved)
        })
    }

    pub fn source_network_context(&self, session_scope: &str) -> Result<SourceNetworkContext> {
        let c = self.lock()?;
        let store = self.publish_workspace(&c, session_scope)?;
        if !store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "workspace_not_ready",
                "请先进入 YouTube 工作区。",
            ));
        }
        let proxy = store.settings()?.proxy;
        super::services::validate_proxy(&proxy)?;
        Ok(SourceNetworkContext {
            latest: self.execution(&c)?.last_source_for(&proxy),
            network_hint: if proxy.is_empty() {
                self.media.inherited_network_hint()
            } else {
                "应用代理"
            },
            proxy,
            downloader_version: self.media.downloader_version().to_owned(),
        })
    }

    /// Updates are available before login. Never open a profile or reuse a previous
    /// member's settings just to resolve an update URL.
    pub fn update_proxy(&self) -> Result<Option<String>> {
        let Some(store) = self.lock()?.workspace.clone() else {
            return Ok(None);
        };
        let Ok(owner) = self.account.owner() else {
            return Ok(None);
        };
        if store.owner() != Some(&owner) {
            return Ok(None);
        }
        let proxy = store.settings()?.proxy;
        Ok((!proxy.is_empty()).then_some(proxy))
    }
    pub fn update_admission(&self) -> Result<crate::updates::UpdateAdmission> {
        self.account.status()?;
        self.account.update_gate.admission()
    }
    pub fn prepare_required_update(&self) -> Result<()> {
        if matches!(
            self.account.update_gate.admission()?,
            crate::updates::UpdateAdmission::Required | crate::updates::UpdateAdmission::Failed
        ) {
            self.pause()?;
            self.cancel_branding()?;
        }
        Ok(())
    }
    pub fn platform_configure(&self, origin: &str, proxy: &str) -> Result<AccountStatus> {
        let _c = self.lock()?;
        self.account.configure(origin, proxy)
    }
    pub fn platform_verification(&self, email: &str, purpose: &str) -> Result<serde_json::Value> {
        let _c = self.lock()?;
        self.account.verification(email, purpose)
    }
    pub fn platform_register(
        &self,
        email: &str,
        password: &str,
        code: &str,
    ) -> Result<serde_json::Value> {
        let _c = self.lock()?;
        self.account.register(email, password, code)
    }
    pub fn platform_reset(
        &self,
        email: &str,
        password: &str,
        code: &str,
    ) -> Result<serde_json::Value> {
        let _c = self.lock()?;
        self.account.reset_password(email, password, code)
    }
    pub fn platform_login(&self, email: &str, password: &str) -> Result<AccountStatus> {
        let mut c = self.lock()?;
        self.idle(&c)?;
        self.account.login(email, password)?;
        self.activate(&mut c)?;
        self.account.status()
    }
    pub fn youtube_workspace_login(&self) -> Result<AccountStatus> {
        let mut context = self.lock()?;
        self.idle(&context)?;
        self.account.enter_youtube()?;
        if context.workspace.as_ref().is_none_or(|store| {
            self.account
                .owner()
                .is_ok_and(|owner| store.owner() != Some(&owner))
        }) {
            self.activate(&mut context)?;
        }
        self.account.status()
    }
    pub fn platform_refresh(&self) -> Result<AccountStatus> {
        let mut c = self.lock()?;
        if !self.account.status()?.logged_in {
            self.idle(&c)?;
        }
        let status = self.account.refresh()?;
        if !status.logged_in {
            c.monitors = None;
        }
        if status.logged_in
            && c.workspace
                .as_ref()
                .is_none_or(|s| self.account.owner().is_ok_and(|o| s.owner() != Some(&o)))
        {
            self.activate(&mut c)?;
        }
        Ok(status)
    }
    pub fn platform_import_license(
        &self,
        content: &str,
        session_scope: &str,
    ) -> Result<AccountStatus> {
        let c = self.lock()?;
        self.idle(&c)?;
        self.account.import_license(content, session_scope)
    }
    pub fn platform_license_status(&self) -> Result<super::LicenseStatus> {
        self.account.license_status()
    }
    pub fn platform_recovery_code(
        &self,
        input: super::RecoveryCredentials,
    ) -> Result<super::RecoveryCode> {
        let c = self.lock()?;
        self.idle(&c)?;
        self.account.recovery_code(&input)
    }
    pub fn platform_recovery_confirm(
        &self,
        input: super::RecoveryConfirmation,
    ) -> Result<super::RecoveryResult> {
        let mut c = self.lock()?;
        self.idle(&c)?;
        if self.account.status()?.workspace_provider == Some("youtube") {
            return Err(Error::business(
                "account_error",
                "请先退出 YouTube 工作台，再恢复旧软件授权。",
            ));
        }
        let result = self.account.recovery_confirm(&input)?;
        if result.logged_in {
            self.activate(&mut c)?;
        }
        Ok(result)
    }
    pub fn platform_logout(&self) -> Result<LogoutResult> {
        let mut c = self.lock()?;
        self.idle(&c)?;
        if let Some(google) = &c.google {
            google.cancel_authorization()?;
        }
        let result = self.account.logout()?;
        c.workspace = None;
        c.google = None;
        c.execution = None;
        c.branding = None;
        c.monitors = None;
        c.reporter = None;
        Ok(result)
    }
    pub fn claim_legacy(&self, confirmed: bool) -> Result<ClaimResult> {
        let mut c = self.lock()?;
        self.idle(&c)?;
        let store = self.workspace(&c, false)?;
        let result = self.account.claim_legacy(
            store,
            confirmed,
            self.secrets.legacy().as_ref(),
            &self.output,
        )?;
        self.activate(&mut c)?;
        Ok(result)
    }
    pub fn claim_legacy_from(
        &self,
        confirmed: bool,
        pick: impl FnOnce() -> Result<Option<PathBuf>>,
    ) -> Result<Option<ClaimResult>> {
        let mut c = self.lock()?;
        self.configuration_idle(&c)?;
        let store = self.workspace(&c, false)?;
        if !confirmed {
            return Err(Error::business(
                "legacy_confirmation_required",
                "请本人确认历史工作区及当前账号归属。",
            ));
        }
        let Some(source) = pick()? else {
            return Ok(None);
        };
        if let Some(google) = &c.google {
            google.cancel_setup()?;
        }
        let result = self.account.claim_legacy_from(
            store,
            true,
            self.secrets.legacy_at(&source).as_ref(),
            &self.output,
            &source,
        )?;
        self.activate(&mut c)?;
        Ok(Some(result))
    }
    pub fn save_job(&self, id: &str, edit: JobEdit) -> Result<Job> {
        let c = self.lock()?;
        if self.execution(&c)?.queue.contains(id)? {
            return Err(Error::business(
                "job_busy",
                "任务仍在安全停止中，请稍候再编辑。",
            ));
        }
        let youtube = self.account.status()?.workspace_provider == Some("youtube");
        self.workspace(&c, youtube)?.edit(id, edit)
    }
    pub fn save_services(&self, fields: ServiceEdit, key: &str) -> Result<ServiceSettings> {
        self.save_ai_services(fields, key, AiChannelKeys::default())
    }

    pub fn save_ai_services(
        &self,
        fields: ServiceEdit,
        key: &str,
        channel_keys: AiChannelKeys,
    ) -> Result<ServiceSettings> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        let store = self.workspace(&c, false)?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
            && (!key.is_empty()
                || fields.ai_base_url.is_some()
                || fields.text_provider.is_some()
                || fields.text_model.is_some()
                || fields.image_model.is_some())
        {
            return Err(Error::business(
                "youtube_models_managed",
                "模型服务由会员授权自动配置。",
            ));
        }
        let theater = fields.channel_theater.is_some();
        let reset_sources = theater || fields.proxy.is_some();
        let save = || {
            ServiceConfiguration::new(store, &self.ai).save_with_channel_keys(
                fields,
                key,
                channel_keys,
            )
        };
        let saved = if theater {
            self.execution(&c)?.configure_while_idle(save)?
        } else {
            save()?
        };
        if reset_sources && let Ok(execution) = self.execution(&c) {
            execution.clear_source_cache();
        }
        Ok(saved)
    }
    pub fn import_ai_connection(&self, text: &str) -> Result<ImportedModels> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        let store = self.workspace(&c, false)?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "youtube_models_managed",
                "模型服务由会员授权自动配置。",
            ));
        }
        ServiceConfiguration::new(store, &self.ai)
            .import(text, &std::sync::atomic::AtomicBool::new(false))
    }
    pub fn publication_command(&self, command: PublicationCommand) -> Result<PublicationReply> {
        let execution = {
            let c = self.lock()?;
            let publishing = matches!(&command, PublicationCommand::PublishCleaned { .. });
            let store = self.workspace(&c, publishing)?;
            if publishing {
                store.require_legacy_publish()?;
            }
            if matches!(&command, PublicationCommand::Save { .. })
                && store
                    .owner()
                    .is_some_and(super::platform_account::valid_youtube_owner)
            {
                self.configuration_idle(&c)?;
            }
            self.execution(&c)?.clone()
        };
        execution.publication_command(command)
    }
    pub fn automation_command(&self, command: AutomationCommand) -> Result<AutomationReply> {
        let execution = {
            let c = self.lock()?;
            let store = self.workspace(&c, false)?;
            if matches!(&command, AutomationCommand::SaveStrategy { .. }) {
                self.configuration_idle(&c)?;
                return self.execution(&c)?.automation_command(command);
            }
            if matches!(&command, AutomationCommand::PublishOriginal { .. }) {
                store.require_legacy_publish()?;
            }
            self.execution(&c)?.clone()
        };
        if let AutomationCommand::DirectPublish(input) = command {
            if !execution.is_youtube_workspace() || uuid::Uuid::parse_str(&input.request).is_err() {
                return Err(Error::business(
                    "resource_input",
                    "当前资源请求无效，请刷新后重试。",
                ));
            }
            // Resolve the resource outside the desktop lock, then revalidate the
            // same workspace and session at the actual publishing boundary.
            let (draft, genre, server_time) =
                execution.prepare_manual_resource(&input, None, None)?;
            let c = self.lock()?;
            self.publish_workspace(&c, &input.scope)?;
            if !Arc::ptr_eq(self.execution(&c)?, &execution) {
                return Err(Error::business(
                    "session_changed",
                    "工作区已变化，请刷新后重试。",
                ));
            }
            if self.branding(&c)?.active()? {
                return Err(branding_busy());
            }
            let id = self.account.with_resource_source(&input.scope, || {
                execution.publish_new_resource(draft, genre, &input.scope, server_time, || {
                    self.account.update_gate.require()
                })
            })?;
            return Ok(AutomationReply {
                automation: execution.automation_snapshot()?,
                job_id: Some(id),
                preparation_progress: None,
                publication_settings: None,
            });
        }
        execution.automation_command(command)
    }
    pub fn check_catalog_theater(&self, scope: Option<&str>, theater: Theater) -> Result<String> {
        let c = self.lock()?;
        let owner = self
            .account
            .status()?
            .session_scope
            .ok_or_else(|| Error::business("resource_session", "请先登录。"))?;
        if scope.is_some_and(|s| s != owner) {
            return Err(Error::business("resource_scope", "资源会话已变化。"));
        }
        self.workspace(&c, false)?
            .settings()?
            .preview_theater(theater)?;
        Ok(owner)
    }
    pub fn resource_query(
        &self,
        request: &str,
        scope: &str,
        query: ResourceQuery,
        version: &str,
    ) -> Result<ResourceResult> {
        {
            let c = self.lock()?;
            self.workspace(&c, false)?;
        }
        self.check_catalog_theater(Some(scope), Theater::Zh)?;
        let result = self
            .account
            .resource_query(request, scope, query, version)?;
        self.check_catalog_theater(Some(scope), Theater::Zh)?;
        Ok(result)
    }
    pub fn resource_cached_query(
        &self,
        request: &str,
        scope: &str,
        query: ResourceQuery,
        options: ResourceCacheOptions,
        version: &str,
    ) -> Result<ResourceResult> {
        {
            let c = self.lock()?;
            self.workspace(&c, false)?;
        }
        self.check_catalog_theater(Some(scope), options.theater)?;
        let theater = options.theater;
        let result = self
            .account
            .resource_cached_query(request, scope, query, options, version)?;
        self.check_catalog_theater(Some(scope), theater)?;
        Ok(result)
    }
    pub fn resource_open_source(
        &self,
        request: &str,
        scope: &str,
        query: ResourceQuery,
        version: &str,
        open: impl FnOnce(&str) -> Result<()>,
    ) -> Result<()> {
        {
            let c = self.lock()?;
            self.workspace(&c, false)?;
        }
        self.check_catalog_theater(Some(scope), Theater::Zh)?;
        self.account
            .resource_open_source(request, scope, query, version, open)
    }
    pub fn resource_cancel(&self, request: &str) -> Result<()> {
        self.account.resource_cancel(request)
    }
    pub fn publisher_billing(&self, command: PublisherBillingCommand) -> Result<serde_json::Value> {
        let store = {
            let c = self.lock()?;
            if matches!(command, PublisherBillingCommand::Confirm { .. }) {
                self.idle(&c)?;
            }
            match command {
                PublisherBillingCommand::View
                | PublisherBillingCommand::Tariff
                | PublisherBillingCommand::Confirm { .. }
                | PublisherBillingCommand::Create { .. }
                | PublisherBillingCommand::Pay { .. } => Some(self.workspace(&c, false)?.clone()),
                PublisherBillingCommand::Consent => {
                    let owner = self.account.owner()?;
                    c.workspace
                        .as_ref()
                        .filter(|s| s.owner() == Some(&owner))
                        .cloned()
                }
                _ => None,
            }
        };
        self.account.billing_command(store.as_deref(), command)
    }
    pub fn open_publisher_payment(
        &self,
        id: String,
        open: impl FnOnce(&str) -> Result<()>,
    ) -> Result<()> {
        let session = self.account.billing_session(None)?;
        let value = self.publisher_billing(PublisherBillingCommand::Pay { id })?;
        self.account.validate_billing_session(&session)?;
        let url = value["data"]["url"]
            .as_str()
            .ok_or_else(|| Error::business("publisher_billing_protocol", "支付链接无效。"))?;
        open(url)
    }
    pub fn platform_billing(
        &self,
        kind: BillingKind,
        cursor: Option<serde_json::Value>,
    ) -> Result<AccountRecords> {
        self.account.billing(kind, cursor)
    }
    pub fn platform_commerce(
        &self,
        kind: CommerceKind,
        cursor: Option<serde_json::Value>,
    ) -> Result<AccountRecords> {
        self.account.commerce(kind, cursor)
    }
    pub fn clear_api_key(&self) -> Result<()> {
        let c = self.lock()?;
        self.idle(&c)?;
        let store = self.workspace(&c, false)?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "youtube_models_managed",
                "模型服务由会员授权自动配置。",
            ));
        }
        ServiceConfiguration::new(store, &self.ai).clear_key()
    }
    pub fn check_ai_service(&self) -> Result<AiHealth> {
        self.check_ai_channel(None)
    }

    pub fn check_ai_channel(&self, role: Option<AiRole>) -> Result<AiHealth> {
        let store = {
            let c = self.lock()?;
            self.idle(&c)?;
            self.workspace(&c, false)?.clone()
        };
        let stop = std::sync::atomic::AtomicBool::new(false);
        let result = if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            self.ai.youtube_health(&store, role, &stop)
        } else {
            self.ai.health(&store, true, &stop)
        };
        let c = self.lock()?;
        if !Arc::ptr_eq(self.workspace(&c, false)?, &store) {
            return Err(Error::business(
                "workspace_owner_mismatch",
                "会员已切换，请重新检测连接。",
            ));
        }
        result
    }
    pub fn list_ai_models(&self, role: AiRole) -> Result<Vec<String>> {
        let store = {
            let c = self.lock()?;
            self.idle(&c)?;
            self.workspace(&c, false)?.clone()
        };
        let result =
            self.ai
                .list_custom_models(&store, role, &std::sync::atomic::AtomicBool::new(false))?;
        let c = self.lock()?;
        if !Arc::ptr_eq(self.workspace(&c, false)?, &store) {
            return Err(Error::business(
                "workspace_owner_mismatch",
                "会员已切换，请重新读取模型。",
            ));
        }
        Ok(result)
    }
    pub fn check_services(&self) -> Result<ConnectionReport> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        let google = self.google(&c)?;
        super::diagnostics::check(
            self.workspace(&c, false)?,
            &self.ai,
            || {
                if google.client_config()?.is_none() {
                    return Err(Error::business(
                        "google_not_configured",
                        "发行方尚未配置 Google 应用。",
                    ));
                }
                google.refresh_channels()
            },
            &std::sync::atomic::AtomicBool::new(false),
        )
    }
    pub fn sync_google_status(&self, enabled: Option<bool>) -> Result<String> {
        let c = self.lock()?;
        self.workspace(&c, false)?;
        let reporter = c.reporter.as_ref().ok_or_else(|| {
            Error::business(
                "workspace_not_ready",
                "当前工作区尚未就绪，请刷新账号状态。",
            )
        })?;
        let stop = std::sync::atomic::AtomicBool::new(false);
        match enabled {
            Some(value) => reporter.set_enabled(value, &stop),
            None => reporter.sync(&stop),
        }
    }
    fn google<'a>(&self, c: &'a Context) -> Result<&'a Arc<Google>> {
        if c.workspace
            .as_ref()
            .and_then(|store| store.owner())
            .is_some_and(super::platform_account::valid_youtube_owner)
            && self.account.owner().is_err()
        {
            self.account.refresh()?;
        }
        self.workspace(c, false)?;
        c.google.as_ref().ok_or_else(|| {
            Error::business(
                "workspace_not_ready",
                "当前账号工作区尚未就绪，请刷新账号状态。",
            )
        })
    }
    fn configuration_idle(&self, c: &Context) -> Result<()> {
        self.idle(c)?;
        if self.google(c)?.authorization_status()?.waiting {
            return Err(Error::business(
                "google_authorizing",
                "请等待当前任务或授权结束后修改服务设置。",
            ));
        }
        Ok(())
    }
    pub fn configure_google(&self, pick: impl FnOnce() -> Result<Option<Vec<u8>>>) -> Result<bool> {
        let google = {
            let c = self.lock()?;
            self.configuration_idle(&c)?;
            self.google(&c)?.clone()
        };
        let Some(bytes) = pick()? else {
            return Ok(false);
        };
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        if !Arc::ptr_eq(self.google(&c)?, &google) {
            return Err(Error::business(
                "workspace_owner_mismatch",
                "软件账号已变化，请在当前工作区重新导入配置。",
            ));
        }
        google.configure(&bytes)?;
        google.cancel_setup()?;
        Ok(true)
    }
    pub fn connect_google(&self, account: &str, application: &str) -> Result<AuthorizationStatus> {
        let c = self.lock()?;
        self.idle(&c)?;
        if matches!(
            self.google(&c)?.setup_status()?.state,
            GoogleSetupState::Waiting | GoogleSetupState::Received
        ) {
            self.google(&c)?.cancel_setup()?;
        }
        self.google(&c)?.connect(account, application)
    }
    pub fn save_google_client(&self, id: &str, secret: &str) -> Result<()> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        self.google(&c)?.save_client(id, secret)?;
        self.google(&c)?.cancel_setup()?;
        Ok(())
    }
    pub fn select_google_application(&self, id: &str) -> Result<()> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        self.workspace(&c, false)?.select_google_application(id)?;
        self.google(&c)?.cancel_setup()?;
        Ok(())
    }
    pub fn start_google_setup(&self, project: &str) -> Result<GoogleSetupStatus> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        self.google(&c)?.start_setup(project)
    }
    pub fn cancel_google_setup(&self, request: Option<&str>) -> Result<GoogleSetupStatus> {
        let c = self.lock()?;
        match request {
            Some(id) => self.google(&c)?.cancel_setup_for(id),
            None => self.google(&c)?.cancel_setup(),
        }
    }
    pub fn open_google_step(&self, step: &str, project: &str) -> Result<()> {
        let c = self.lock()?;
        self.google(&c)?.open_step(step, project)
    }
    pub fn open_google_guide(&self) -> Result<()> {
        let c = self.lock()?;
        self.google(&c)?.open_help()
    }
    pub fn reopen_google(&self) -> Result<()> {
        let c = self.lock()?;
        self.google(&c)?.reopen_authorization()
    }
    pub fn cancel_google(&self, attempt: Option<&str>) -> Result<bool> {
        let c = self.lock()?;
        match attempt {
            Some(id) => self.google(&c)?.cancel_authorization_for(id),
            None => self.google(&c)?.cancel_authorization(),
        }
    }
    pub fn refresh_channels(&self) -> Result<Vec<Channel>> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        self.google(&c)?.refresh_channels()
    }
    pub fn select_channel(&self, channel: &str, account: &str) -> Result<()> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        let store = self.workspace(&c, false)?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "resource_target_locked",
                "发布频道由授权绑定确定。",
            ));
        }
        GooglePool::new(store).select(channel, account)
    }
    pub fn rename_google(&self, account: &str, label: &str) -> Result<()> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        GooglePool::new(self.workspace(&c, false)?).rename(account, label)
    }
    pub fn remove_google(&self, account: &str) -> Result<()> {
        let c = self.lock()?;
        self.configuration_idle(&c)?;
        GooglePool::new(self.workspace(&c, false)?).remove(account)
    }
    pub fn disconnect_google(&self, account: Option<&str>, revoke: bool) -> Result<String> {
        let c = self.lock()?;
        self.idle(&c)?;
        self.google(&c)?.disconnect(account, revoke)
    }
    pub fn inspect_recovery(&self, id: &str, value: &str) -> Result<RecoveryInspection> {
        self.with_studio_recovery(id, |google| google.inspect_recovery(id, value))
    }
    pub fn bind_recovery(&self, id: &str, ticket: &str) -> Result<String> {
        self.with_studio_recovery(id, |google| google.bind_recovery(id, ticket))
    }
    pub fn reset_upload(&self, id: &str, title: &str, absent: bool) -> Result<String> {
        self.with_studio_recovery(id, |google| google.reset_upload(id, title, absent))
    }
    fn with_studio_recovery<T>(
        &self,
        id: &str,
        operation: impl FnOnce(&Google) -> Result<T>,
    ) -> Result<T> {
        let c = self.lock()?;
        self.idle_job(&c, id)?;
        let store = self.workspace(&c, false)?;
        let google = self.google(&c)?.clone();
        let guard = store.recovery_guard(id)?;
        if guard.belongs_to_batch() {
            let execution = self.execution(&c)?.clone();
            // Keep other UI reads responsive during the Google query. The execution gate
            // excludes a local retry or resume; Google revalidates its durable checkpoint.
            execution.with_publication_work(|| {
                drop(c);
                execution.verify_studio_guard(&guard)?;
                operation(&google)
            })
        } else {
            operation(&google)
        }
    }
    fn idle_job(&self, c: &Context, id: &str) -> Result<()> {
        if self.execution(c)?.queue.contains(id)? {
            return Err(Error::business(
                "job_busy",
                "请先暂停并等待当前步骤结束，再核对上传记录。",
            ));
        }
        Ok(())
    }
    /// Browser-only, fixed destination. Never disclose a protected source URL or
    /// alter the Google authorization flow for the publishing account.
    pub fn source_verification_url(&self, id: &str, scope: &str) -> Result<&'static str> {
        use super::automation::{FailureScope, failure_scope};
        let c = self.lock()?;
        let store = self.publish_workspace(&c, scope)?;
        let job = store.get(id)?;
        if job.state != JobState::Error
            || job.demo
            || job.archived
            || failure_scope(&job.error_code) != FailureScope::SourceChallenge
            || store.upload_locked(&job)?
        {
            return Err(Error::business(
                "source_verification_unavailable",
                "原任务状态已变化，请刷新后查看。",
            ));
        }
        Ok("https://www.youtube.com/")
    }

    pub fn youtube_url(&self, id: Option<&str>, cancel_attempt: Option<&str>) -> Result<String> {
        let c = self.lock()?;
        if let Some(id) = id {
            let job = self.workspace(&c, false)?.get(id)?;
            if !super::rules::valid_video_id(&job.youtube_id) {
                return Err(Error::business(
                    "youtube_record_missing",
                    "此任务尚无 YouTube 视频记录。",
                ));
            }
            Ok(format!(
                "https://studio.youtube.com/video/{}/edit",
                job.youtube_id
            ))
        } else {
            self.workspace(&c, false)?;
            if let Some(attempt) = cancel_attempt {
                self.google(&c)?.cancel_authorization_for(attempt)?;
            }
            Ok("https://www.youtube.com/create_channel".into())
        }
    }
    pub fn channel_branding_url(&self, channel_id: Option<&str>) -> Result<String> {
        let c = self.lock()?;
        let store = self.workspace(&c, false)?;
        let settings = store.settings()?;
        let channel = channel_id.unwrap_or(&settings.selected_channel);
        if channel_id.is_some() && !settings.channels.iter().any(|c| c.id == channel) {
            return Err(Error::business(
                "channel_unavailable",
                "该频道当前未连接，请重新选择已授权频道。",
            ));
        }
        if channel.len() != 24
            || !channel.starts_with("UC")
            || !channel
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
        {
            return Err(Error::business(
                "channel_unavailable",
                "请先选择已授权频道，或先创建频道。",
            ));
        }
        let page = if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            ""
        } else {
            "/editing/profile"
        };
        Ok(format!(
            "https://studio.youtube.com/channel/{channel}{page}"
        ))
    }
    pub fn choose_image(
        &self,
        id: &str,
        kind: ImageKind,
        pick: impl FnOnce() -> Result<Option<PathBuf>>,
    ) -> Result<Option<Job>> {
        let c = self.lock()?;
        let store = self.workspace(&c, false)?;
        let job = store.get(id)?;
        let remote_cover = matches!(kind, ImageKind::Cover) && job.can_import_remote_cover();
        if !remote_cover {
            store.require_manual_job(id)?;
        }
        if !remote_cover && (job.state.busy() || store.upload_locked(&job)?) {
            return Err(Error::business(
                "job_locked",
                "任务正在处理或已绑定上传会话，暂时不能修改素材或发布目标。",
            ));
        }
        let Some(input) = pick()? else {
            return Ok(None);
        };
        let folder = store.folder(id)?;
        let output = folder.join(format!("{}-imported.jpg", kind.file_stem()));
        let output = if output.is_file() {
            folder.join(format!("{}-imported-{}.jpg", kind.file_stem(), new_id()))
        } else {
            output
        };
        self.media.import_image(&input, &output, kind)?;
        store.register_generated_file(id, &output, &std::sync::atomic::AtomicBool::new(false))?;
        if remote_cover {
            return store.replace_remote_cover(&job, &output).map(Some);
        }
        if matches!(kind, ImageKind::Cover) {
            return store.replace_final_cover(&job, &output).map(Some);
        }
        store
            .update(id, |j| {
                j.reference_path = super::compatibility::stored_path(&output);
                if j.material_mode == Some(super::MaterialMode::AiRegenerate) {
                    j.clear_source_poster_failure("参考图已就绪，可继续准备发布素材。");
                }
                j.reviewed = false;
                Ok(())
            })
            .map(Some)
    }
    pub fn preview(&self, id: &str, kind: ImageKind) -> Result<Option<String>> {
        self.preview_path(id, kind)?
            .map(|path| self.media.preview(&path))
            .transpose()
    }
    pub fn preview_original(
        &self,
        id: &str,
        kind: ImageKind,
    ) -> Result<Option<super::OriginalPreview>> {
        self.preview_path(id, kind)?
            .map(|path| self.media.preview_original(&path))
            .transpose()
    }
    fn preview_path(&self, id: &str, kind: ImageKind) -> Result<Option<PathBuf>> {
        let c = self.lock()?;
        let job = self.workspace(&c, false)?.get(id)?;
        let path = match kind {
            ImageKind::Cover => job.cover_path,
            ImageKind::Reference if job.reference_path.is_empty() => job.source_cover_path,
            ImageKind::Reference => job.reference_path,
        };
        if path.is_empty() || !Path::new(&path).is_file() {
            Ok(None)
        } else {
            Ok(Some(PathBuf::from(path)))
        }
    }
    fn legacy_source_workspace<'a>(&self, c: &'a Context) -> Result<&'a Workspace> {
        let store = self.workspace(c, true)?;
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            store.settings()?.bound_theater()?;
            return Err(Error::business(
                "resource_library_required",
                "请从资源库加入任务工作台。",
            ));
        }
        Ok(store)
    }
    pub fn add_link(&self, url: &str) -> Result<Job> {
        let c = self.lock()?;
        MaterialCatalog::new(self.legacy_source_workspace(&c)?).add_link(url)
    }
    pub fn scan_channel(&self, url: &str, minimum: u64, limit: usize) -> Result<Vec<Job>> {
        let c = self.lock()?;
        let store = self.legacy_source_workspace(&c)?;
        if minimum > 1_000_000_000 || !(1..=50).contains(&limit) {
            return Err(Error::business("scan_limit", "播放数或数量超出允许范围。"));
        }
        let settings = store.settings()?;
        if settings.selected_channel.is_empty() {
            return Err(Error::business(
                "channel_missing",
                "请先连接并选择目标频道，才能排除已经上传的视频。",
            ));
        }
        let stop = std::sync::atomic::AtomicBool::new(false);
        let remote = self.google(&c)?.inventory(
            &settings.selected_channel,
            &settings.selected_google_account,
            &stop,
        )?;
        let catalog = MaterialCatalog::new(store);
        let excluded = catalog.exclusions(&settings.selected_channel, &remote)?;
        let info = self.media.scan(
            &channel_scan_url(url)?,
            &DownloadOptions::from_settings(&settings),
            &stop,
        )?;
        catalog.add_scanned(
            select_sources(&info, minimum, limit, &excluded)?,
            &settings.selected_channel,
            &settings.selected_google_account,
        )
    }
    fn execution<'a>(&self, c: &'a Context) -> Result<&'a Arc<Execution>> {
        self.workspace(c, false)?;
        c.execution.as_ref().ok_or_else(|| {
            Error::business(
                "workspace_not_ready",
                "当前账号工作区尚未就绪，请刷新账号状态。",
            )
        })
    }
    fn check_publish_scope(&self, session_scope: &str) -> Result<()> {
        if self.account.status()?.session_scope.as_deref() != Some(session_scope)
            || session_scope.is_empty()
        {
            return Err(Error::business(
                "session_changed",
                "登录状态已变化，请重新检查当前任务。",
            ));
        }
        Ok(())
    }
    fn publish_workspace<'a>(&self, c: &'a Context, session_scope: &str) -> Result<&'a Workspace> {
        self.check_publish_scope(session_scope)?;
        let store = self.workspace(c, false)?;
        self.account.preflight_access(store.owner())?;
        Ok(store)
    }
    pub fn preview_task_publish(
        &self,
        id: &str,
        session_scope: &str,
    ) -> Result<TaskPublishPreview> {
        let c = self.lock()?;
        let store = match self.publish_workspace(&c, session_scope) {
            Ok(store) => store,
            Err(error) => return TaskPublishPreview::blocked(error, PublishTarget::Account),
        };
        if self.branding(&c)?.active()? {
            return TaskPublishPreview::blocked(branding_busy(), PublishTarget::Publish);
        }
        let preview = self
            .execution(&c)?
            .queue
            .preview_task_publish(store, id, session_scope)?;
        if let Err(error) = self.check_publish_scope(session_scope) {
            return TaskPublishPreview::blocked(error, PublishTarget::Account);
        }
        Ok(preview)
    }
    pub fn confirm_task_publish(
        &self,
        jobs: &[TaskPublishGuard],
        session_scope: &str,
    ) -> Result<usize> {
        let c = self.lock()?;
        self.publish_workspace(&c, session_scope)?;
        if self.branding(&c)?.active()? {
            return Err(branding_busy());
        }
        let execution = self.execution(&c)?;
        // Hold the verified session through the queue/SQLite commit. The transaction's
        // callback must not reacquire the account lock while holding the workspace lock.
        self.account.with_resource_source(session_scope, || {
            execution
                .confirm_task_publish(jobs, session_scope, || self.account.update_gate.require())
        })
    }
    pub fn publish_manual_tasks(&self, ids: Vec<String>, session_scope: &str) -> Result<usize> {
        let c = self.lock()?;
        let store = self.publish_workspace(&c, session_scope)?;
        if !store
            .owner()
            .is_some_and(platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "workspace_not_supported",
                "当前工作区不支持一键处理并发布。",
            ));
        }
        if self.branding(&c)?.active()? {
            return Err(branding_busy());
        }
        let execution = self.execution(&c)?;
        self.account.with_resource_source(session_scope, || {
            execution
                .publish_manual_tasks(&ids, session_scope, || self.account.update_gate.require())
        })
    }
    pub fn publish_preflight(&self, id: &str, session_scope: &str) -> Result<PublishPreflight> {
        let context = self.lock()?;
        self.check_publish_scope(session_scope)?;
        let store = self.workspace(&context, false)?;
        if let Err(error) = self.account.preflight_access(store.owner()) {
            return PublishPreflight::blocked(error, PublishTarget::Account);
        }
        let job = store.get(id)?;
        let unavailable = if job.archived {
            Some(("job_archived", "请先恢复归档任务，再继续执行。"))
        } else if job.demo {
            Some((
                "demo_readonly",
                "演示任务不能调用外部服务，请选择真实素材。",
            ))
        } else if job.stage == Stage::Complete {
            Some((
                "already_published",
                "该视频已完成发布，请在 YouTube Studio 修改，避免意外重复发布。",
            ))
        } else if job.state.busy() || self.branding(&context)?.active()? {
            Some(("job_busy", "当前操作尚未结束，请等待安全停止后重试。"))
        } else {
            None
        };
        if let Some((code, message)) = unavailable {
            return PublishPreflight::blocked(
                Error::business(code, message),
                PublishTarget::Publish,
            );
        }
        // This uses the exact validator used at queue admission and immediately before upload.
        // Existing video IDs and upload sessions keep their original recovery checkpoints.
        let mut result = rules::publish::preflight(&job)?;
        if let Some(blocker) = &mut result.blocker
            && store.upload_locked(&job)?
        {
            blocker.target = PublishTarget::Recovery;
        }
        Ok(result)
    }
    pub fn run_job(&self, id: &str, action: Action) -> Result<usize> {
        self.run_job_scoped(id, action, None)
    }
    pub fn run_job_scoped(
        &self,
        id: &str,
        action: Action,
        session_scope: Option<&str>,
    ) -> Result<usize> {
        let c = self.lock()?;
        if let Some(scope) = session_scope
            && self.account.status()?.session_scope.as_deref() != Some(scope)
        {
            return Err(Error::business(
                "session_changed",
                "登录状态已变化，请重新检查当前任务。",
            ));
        }
        self.workspace(&c, true)?;
        if self.branding(&c)?.active()? {
            return Err(branding_busy());
        }
        self.execution(&c)?
            .submit(vec![id.into()], Submission::Single(action))
    }
    pub fn save_branding_draft(&self, name: &str, style: &str) -> Result<()> {
        let c = self.lock()?;
        require_channel_branding(self.workspace(&c, false)?)?;
        self.idle(&c)?;
        self.branding(&c)?.save_draft(name, style)
    }
    pub fn channel_profile(
        &self,
        command: ChannelProfileCommand,
    ) -> Result<Option<ChannelProfileDraft>> {
        let c = self.lock()?;
        let store = self.workspace(&c, false)?;
        if !matches!(
            &command,
            ChannelProfileCommand::Read { .. } | ChannelProfileCommand::Cancel
        ) {
            require_channel_branding(store)?;
        }
        let branding = self.branding(&c)?.clone();
        match command {
            ChannelProfileCommand::Read { scope } => branding.read_text(&scope).map(Some),
            ChannelProfileCommand::Cancel => {
                branding.cancel();
                Ok(None)
            }
            ChannelProfileCommand::Save {
                scope,
                revision,
                brief,
                name,
                description,
            } => {
                self.idle(&c)?;
                branding
                    .save_text(&scope, revision, brief, name, description)
                    .map(Some)
            }
            ChannelProfileCommand::UseManual {
                scope,
                revision,
                request_id,
            } => {
                self.idle(&c)?;
                branding
                    .use_manual_text(&scope, revision, &request_id)
                    .map(Some)
            }
            ChannelProfileCommand::RetryUnknown {
                scope,
                revision,
                request_id,
            } => {
                self.workspace(&c, true)?;
                self.idle(&c)?;
                let record = branding.begin_text(&scope, revision)?;
                drop(c);
                branding
                    .generate_text(
                        record,
                        super::channel_profile::TextAttempt::RetryUnknown(&request_id),
                    )
                    .map(Some)
            }
            ChannelProfileCommand::Generate {
                scope,
                revision,
                regenerate,
            } => {
                self.workspace(&c, true)?;
                self.idle(&c)?;
                let record = branding.begin_text(&scope, revision)?;
                drop(c);
                let attempt = if regenerate {
                    super::channel_profile::TextAttempt::Regenerate
                } else {
                    super::channel_profile::TextAttempt::Generate
                };
                branding.generate_text(record, attempt).map(Some)
            }
        }
    }
    pub fn archive_jobs(&self, ids: Vec<String>, archived: bool) -> Result<usize> {
        if ids.is_empty() || ids.len() > 50 {
            return Err(Error::business(
                "invalid_batch",
                "每批请选择 1 至 50 个不同任务。",
            ));
        }
        let c = self.lock()?;
        let store = self.workspace(&c, false)?;
        for id in &ids {
            self.idle_job(&c, id)?;
        }
        store.archive_jobs(&ids, archived)
    }
    pub fn run_batch(&self, ids: Vec<String>, action: BatchAction) -> Result<usize> {
        let c = self.lock()?;
        self.workspace(&c, true)?;
        if self.branding(&c)?.active()? {
            return Err(branding_busy());
        }
        self.execution(&c)?.submit(ids, Submission::Batch(action))
    }
    pub fn add_demo(&self) -> Result<Job> {
        let c = self.lock()?;
        MaterialCatalog::new(self.workspace(&c, true)?).add_demo()
    }
    pub fn import_videos(&self, pick: impl FnOnce() -> Result<Vec<PathBuf>>) -> Result<Vec<Job>> {
        let c = self.lock()?;
        let store = self.legacy_source_workspace(&c)?;
        let paths = pick()?;
        for path in &paths {
            self.media
                .validate_local_video(path, &std::sync::atomic::AtomicBool::new(false))?;
        }
        MaterialCatalog::new(store).import_videos(&paths)
    }
    pub fn choose_local_video_directory(
        &self,
        pick: impl FnOnce() -> Result<Option<PathBuf>>,
    ) -> Result<Option<LocalVideoInbox>> {
        let c = self.lock()?;
        let store = self.legacy_source_workspace(&c)?;
        let Some(path) = pick()? else {
            return Ok(None);
        };
        store.set_local_video_directory(&path)?;
        store.discover_local_videos(
            self.media.as_ref(),
            &std::sync::atomic::AtomicBool::new(false),
        )?;
        store.local_video_inbox().map(Some)
    }
    pub fn local_video_inbox(&self, refresh: bool) -> Result<LocalVideoInbox> {
        let c = self.lock()?;
        let store = self.workspace(&c, false)?;
        if refresh {
            store.discover_local_videos(
                self.media.as_ref(),
                &std::sync::atomic::AtomicBool::new(false),
            )?;
        }
        store.local_video_inbox()
    }
    pub fn import_local_candidates(&self, request: LocalImportRequest) -> Result<Vec<Job>> {
        let c = self.lock()?;
        self.legacy_source_workspace(&c)?
            .import_local_candidates(&request, self.media.as_ref())
    }
    pub fn ignore_local_videos(&self, ids: Vec<String>) -> Result<()> {
        let c = self.lock()?;
        self.workspace(&c, false)?.ignore_local_videos(&ids)
    }
    pub fn deletion_preview(&self, ids: Vec<String>) -> Result<DeletePreview> {
        let c = self.lock()?;
        for id in &ids {
            self.idle_job(&c, id)?;
        }
        self.workspace(&c, false)?.deletion_preview(&ids)
    }
    pub fn retained_upload_deletion_preview(&self, ids: Vec<String>) -> Result<DeletePreview> {
        let c = self.lock()?;
        for id in &ids {
            self.idle_job(&c, id)?;
        }
        self.workspace(&c, false)?
            .retained_upload_deletion_preview(&ids)
    }
    pub fn delete_jobs_retaining_upload(
        &self,
        ids: Vec<String>,
        token: String,
    ) -> Result<DeleteResult> {
        let c = self.lock()?;
        for id in &ids {
            if self.workspace(&c, false)?.get(id).is_ok() {
                self.idle_job(&c, id)?;
            }
        }
        self.workspace(&c, false)?
            .delete_jobs_retaining_upload(&ids, &token)
    }
    pub fn delete_jobs(
        &self,
        ids: Vec<String>,
        token: String,
        cleanup: bool,
    ) -> Result<DeleteResult> {
        let c = self.lock()?;
        for id in &ids {
            if self.workspace(&c, false)?.get(id).is_ok() {
                self.idle_job(&c, id)?;
            }
        }
        self.workspace(&c, false)?
            .delete_jobs(&ids, &token, cleanup)
    }
    pub fn deleted_jobs(&self) -> Result<Vec<DeletedJob>> {
        let c = self.lock()?;
        self.workspace(&c, false)?.deleted_jobs()
    }
    pub fn retry_deleted_cleanup(&self, id: &str) -> Result<DeletedJob> {
        let c = self.lock()?;
        self.workspace(&c, false)?.retry_deleted_cleanup(id)
    }
    pub fn reselect_video(
        &self,
        id: &str,
        pick: impl FnOnce() -> Result<Option<PathBuf>>,
    ) -> Result<Option<Job>> {
        let c = self.lock()?;
        self.idle_job(&c, id)?;
        let store = self.legacy_source_workspace(&c)?;
        store.require_manual_job(id)?;
        let job = store.get(id)?;
        if !job.source_url.is_empty()
            || job.resource.is_some()
            || job.demo
            || job.archived
            || store.upload_locked(&job)?
        {
            return Err(Error::business(
                "job_locked",
                "当前任务不能更换本地视频，请核对任务及上传状态。",
            ));
        }
        let Some(path) = pick()? else {
            return Ok(None);
        };
        let path = path.canonicalize()?;
        self.media
            .validate_local_video(&path, &std::sync::atomic::AtomicBool::new(false))?;
        let replacement = super::materials::local_video_job(&path, &store.settings()?)?;
        if store
            .jobs()?
            .iter()
            .any(|j| j.id != id && j.video_path == replacement.video_path)
        {
            return Err(Error::business(
                "video_duplicate",
                "该视频已有任务，请打开原任务处理。",
            ));
        }
        store
            .update(id, |j| {
                j.video_path = replacement.video_path;
                j.reviewed = false;
                j.message = "本地视频已重新选择，请核对内容和发布设置".into();
                Ok(())
            })
            .map(Some)
    }
    pub fn choose_output(&self, pick: impl FnOnce() -> Result<Option<PathBuf>>) -> Result<String> {
        let c = self.lock()?;
        self.idle(&c)?;
        let store = self.workspace(&c, false)?;
        if let Some(path) = pick()? {
            let path = path.canonicalize()?;
            let input = store.settings()?.local_video_dir;
            if !input.is_empty() {
                super::store::local_videos::separate_directories(Path::new(&input), &path)?;
            }
            store.update_settings(|s| {
                s.output_dir = super::compatibility::stored_path(&path);
                Ok(())
            })?;
        }
        Ok(store.settings()?.output_dir)
    }
    pub fn open_folder_path(&self, id: Option<&str>) -> Result<PathBuf> {
        let c = self.lock()?;
        MaterialCatalog::new(self.workspace(&c, false)?).folder(id)
    }
    pub fn export_job(&self, id: &str) -> Result<PathBuf> {
        let c = self.lock()?;
        MaterialCatalog::new(self.workspace(&c, false)?).export(id)
    }
    pub fn pause(&self) -> Result<()> {
        let c = self.lock()?;
        if c.workspace.is_some()
            && let Some(execution) = &c.execution
        {
            execution.pause_tasks()?;
        }
        Ok(())
    }
    fn branding<'a>(&self, c: &'a Context) -> Result<&'a Arc<super::branding::Branding>> {
        self.workspace(c, false)?;
        c.branding.as_ref().ok_or_else(|| {
            Error::business(
                "workspace_not_ready",
                "当前账号工作区尚未就绪，请刷新账号状态。",
            )
        })
    }
    pub fn generate_branding(&self, name: &str, style: &str, asset: BrandingAction) -> Result<()> {
        self.generate_branding_with_decision(name, style, asset, None)
    }
    pub fn generate_branding_with_decision(
        &self,
        name: &str,
        style: &str,
        asset: BrandingAction,
        decision: Option<BrandingDecision>,
    ) -> Result<()> {
        let c = self.lock()?;
        require_channel_branding(self.workspace(&c, false)?)?;
        self.workspace(&c, true)?;
        if self.execution(&c)?.busy()? {
            return Err(Error::business(
                "workspace_busy",
                "请等待视频任务结束后生成频道素材。",
            ));
        }
        let branding = self.branding(&c)?;
        match decision {
            None => branding.start(name, style, asset),
            Some(decision) => branding.start_with_decision(name, style, asset, Some(decision)),
        }
    }
    pub fn cancel_branding(&self) -> Result<()> {
        let c = self.lock()?;
        if let Some(branding) = &c.branding {
            branding.cancel();
        }
        Ok(())
    }
    pub fn preview_branding(&self, asset: BrandingImage) -> Result<Option<String>> {
        let c = self.lock()?;
        self.branding(&c)?.preview(asset)
    }
    pub fn branding_folder(&self) -> Result<PathBuf> {
        let c = self.lock()?;
        self.branding(&c)?.folder()
    }
}
