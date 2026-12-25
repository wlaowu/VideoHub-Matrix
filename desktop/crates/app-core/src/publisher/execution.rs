use super::*;
use crate::diagnostic_events::{Event, emit, in_task};
use serde_json::json;
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

mod automation;
mod paid_task;
mod pipeline;
mod publication;
mod source_cover;
use super::ai::publication::material_cover::{CoverIntent, usable_cover};
mod source_cache;
mod source_metadata;

pub(super) fn youtube_stage_complete(
    store: &Workspace,
    job: &Job,
    step: Action,
    automatic: bool,
) -> Result<bool> {
    match step {
        Action::Download => {
            Ok(Path::new(&job.video_path).is_file() && !job.source_download_mismatch)
        }
        Action::Text => {
            if job.title.trim().is_empty()
                || job.description.trim().is_empty()
                || !rules::publish::text_approval_valid(job)?
            {
                return Ok(false);
            }
            if !automatic {
                return Ok(true);
            }
            let Some(binding) = &job.publication else {
                return Ok(false);
            };
            let draft = store.publication_draft(&binding.draft_id)?;
            Ok(draft.state == super::publication::PublicationState::Ready
                && draft
                    .cleanup
                    .as_ref()
                    .is_none_or(|report| !report.needs_review))
        }
        Action::Cover => Ok(usable_cover(&job.cover_path)),
        _ => Ok(false),
    }
}

struct SystemAwakeGuard;

#[cfg(windows)]
const ES_CONTINUOUS: u32 = 0x8000_0000;
#[cfg(windows)]
const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn SetThreadExecutionState(flags: u32) -> u32;
}

impl SystemAwakeGuard {
    fn acquire() -> Self {
        #[cfg(windows)]
        // SAFETY: This Win32 call accepts a plain bitmask and affects only this worker thread.
        unsafe {
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
        }
        Self
    }
}

#[cfg(windows)]
impl Drop for SystemAwakeGuard {
    fn drop(&mut self) {
        // SAFETY: The guard is scoped to the worker that acquired the per-thread state.
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    }
}

/// Captures one workspace for its entire lifetime. A late worker can never acquire a new owner.
pub(super) struct Execution {
    store: Arc<Workspace>,
    pub(super) queue: TaskQueue,
    google: Arc<Google>,
    media: Arc<dyn MediaTools>,
    ai: Arc<AiPacking>,
    driver: Mutex<bool>,
    failure: Mutex<Option<Error>>,
    source_cache: Mutex<source_cache::SourceCache>,
    latest_source: Mutex<Option<(String, SourceObservation)>>,
    authority: Option<Arc<DesktopAccount>>,
    automation: automation::AutomationRuntime,
    publication_work: AtomicBool,
    publication_stop: AtomicBool,
}
impl Execution {
    pub(super) fn configure_while_idle<T>(&self, save: impl FnOnce() -> Result<T>) -> Result<T> {
        let _driver = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        if self.busy()? {
            return Err(Error::business(
                "workspace_busy",
                "正在执行任务，请先暂停并等待任务结束后修改设置。",
            ));
        }
        save()
    }
    pub(super) fn new(
        store: Arc<Workspace>,
        google: Arc<Google>,
        media: Arc<dyn MediaTools>,
        ai: Arc<AiPacking>,
    ) -> Self {
        Self {
            store,
            queue: TaskQueue::default(),
            google,
            media,
            ai,
            driver: Mutex::new(false),
            failure: Mutex::new(None),
            source_cache: Mutex::default(),
            latest_source: Mutex::new(None),
            authority: None,
            automation: automation::AutomationRuntime::default(),
            publication_work: AtomicBool::new(false),
            publication_stop: AtomicBool::new(false),
        }
    }
    pub(super) fn verify_studio_guard(&self, guard: &super::store::RecoveryGuard) -> Result<()> {
        if *self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?
        {
            return Err(Error::business(
                "job_busy",
                "请等待原批次调度安全停止后核对。",
            ));
        }
        self.store.verify_recovery(guard)
    }
    pub(super) fn failure(&self) -> Result<Option<Error>> {
        Ok(self
            .failure
            .lock()
            .map_err(|e| Error::internal("worker failure", e))?
            .clone())
    }
    pub(super) fn submit(self: &Arc<Self>, ids: Vec<String>, action: Submission) -> Result<usize> {
        for id in &ids {
            self.store.require_manual_job(id)?;
        }
        if matches!(
            action,
            Submission::Single(Action::Upload | Action::ResourcePublish)
                | Submission::Batch(BatchAction::Upload)
        ) {
            self.store.require_legacy_publish()?;
        }
        if let Some(account) = &self.authority {
            account.preflight_access(self.store.owner())?;
        }
        let running = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        if self.publication_work.load(Ordering::SeqCst) || self.automation_busy()? {
            return Err(Error::business(
                "automation_busy",
                "请先暂停自动批次，再手动执行任务。",
            ));
        }
        if let Some(error) = self.failure()? {
            return Err(error);
        }
        let count = match action {
            Submission::Single(action) => self.queue.submit(
                &self.store,
                ids.into_iter().map(|id| (id, action)).collect(),
            )?,
            Submission::Batch(action) => self.queue.batch(&self.store, ids, action)?,
        };
        drop(running);
        self.start_driver()?;
        Ok(count)
    }
    pub(super) fn confirm_task_publish(
        self: &Arc<Self>,
        jobs: &[TaskPublishGuard],
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<usize> {
        let mut running = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        if self.publication_work.load(Ordering::SeqCst) || self.automation_busy()? {
            return Err(Error::business(
                "automation_busy",
                "请先暂停自动批次，再手动执行任务。",
            ));
        }
        if let Some(error) = self.failure()? {
            return Err(error);
        }
        // Reserve a worker before committing. It must take this same driver lock to
        // dequeue anything, so a failed preview guard can never expose a partial batch.
        self.start_driver_locked(&mut running)?;
        self.queue
            .confirm_task_publish(&self.store, jobs, scope, check_scope)
    }
    pub(super) fn check_manual_admission(&self) -> Result<()> {
        if self.publication_work.load(Ordering::SeqCst) || self.automation_busy()? {
            return Err(Error::business(
                "automation_busy",
                "请先暂停自动批次或等待正在准备的文案操作完成。",
            ));
        }
        if let Some(error) = self.failure()? {
            return Err(error);
        }
        Ok(())
    }

    pub(super) fn publish_manual_tasks(
        self: &Arc<Self>,
        ids: &[String],
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<usize> {
        let mut running = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        self.check_manual_admission()?;
        self.start_driver_locked(&mut running)?;
        self.queue
            .publish_manual_tasks(&self.store, ids, scope, check_scope)
    }
    fn start_driver_locked(self: &Arc<Self>, running: &mut bool) -> Result<()> {
        if !*running {
            let this = self.clone();
            std::thread::Builder::new()
                .name("publisher-workspace-queue".into())
                .spawn(move || this.drive())
                .map_err(|e| Error::internal("start task worker", e))?;
            *running = true;
        }
        Ok(())
    }
    fn start_driver(self: &Arc<Self>) -> Result<()> {
        let mut running = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        if let Err(error) = self.start_driver_locked(&mut running) {
            drop(running);
            self.pause_automation()?;
            return Err(error);
        }
        Ok(())
    }
    fn drive(&self) {
        let _system_awake = SystemAwakeGuard::acquire();
        let result = self.drain();
        if let Err(mut error) = result {
            if error.code == "update_required" {
                match self.pause_automation() {
                    Ok(()) => {
                        if let Ok(mut running) = self.driver.lock() {
                            *running = false;
                        }
                        return;
                    }
                    Err(cause) => error = cause,
                }
            }
            // Keep a visible failure if persistence itself fails. Restart will recover busy records;
            // accepting more work here would lose the relationship with the durable checkpoints.
            if let Ok(mut failure) = self.failure.lock() {
                *failure = Some(error);
            }
            self.queue.cancellation().store(true, Ordering::SeqCst);
        }
    }
    fn drain(&self) -> Result<()> {
        let mut access = pipeline::AccessStreak::default();
        loop {
            let next = {
                let _running = self
                    .driver
                    .lock()
                    .map_err(|e| Error::internal("worker driver", e))?;

                self.queue.next()?
            };
            let Some((id, action)) = next else {
                if self.dispatch_automation()? {
                    continue;
                }
                let mut running = self
                    .driver
                    .lock()
                    .map_err(|e| Error::internal("worker driver", e))?;
                if self.queue.busy()?
                    || (self
                        .store
                        .automation_batch()?
                        .is_some_and(|b| b.state.executing())
                        && !self.queue.cancellation().load(Ordering::SeqCst))
                {
                    continue;
                }
                *running = false;
                return Ok(());
            };
            let stop = self.queue.cancellation();
            let started = Instant::now();
            // Keep the denominator for per-theater diagnostics, including manual tasks.
            let admitted = self.store.get(&id)?;
            let theater = admitted.theater.as_str();
            let automatic = admitted.automation_member.is_some();
            let recheck = admitted.pending_source_recheck();
            drop(admitted);
            let mut start = Event::new("publisher", "task_start");
            start.correlation_id = Some(id.clone());
            start.data = json!({ "task_id": id, "action": action });
            emit(start);
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                in_task(&id, || self.execute(&id, action, &stop))
            }))
            .unwrap_or_else(|_| {
                Err(Error::business(
                    "operation_failed",
                    "操作未完成，请检查网络、服务配置和本地文件后重试。",
                ))
            });
            let mut end = Event::new("publisher", "task_end");
            end.correlation_id = Some(id.clone());
            end.elapsed(started);
            end.data = json!({
                "task_id": id, "action": action, "theater": theater,
                "automatic": automatic, "source_recheck": recheck,
                "result": if result.is_ok() { "ok" } else { "failed" }
            });
            if let Err(error) = &result {
                end.failure(&error.code, None);
                end.warning = matches!(
                    error.code.as_str(),
                    "cancelled" | "update_required" | "automation_daily_limit"
                );
            }
            emit(end);
            let retry_after = result.as_ref().err().and_then(|error| error.retry_after);
            if let Err(error) = result {
                match self.resolve_source_block(&id, &error) {
                    Ok(true) => {
                        self.queue.finish(&id)?;
                        continue;
                    }
                    Ok(false) => self.record_failure(&id, error)?,
                    Err(failure) => {
                        self.record_failure(&id, error)?;
                        self.pause_automation()?;
                        self.finish_automation_job(&id)?;
                        self.queue.finish(&id)?;
                        let mut event = Event::new("publisher", "source_decision_failed");
                        event.correlation_id = Some(id.clone());
                        event.failure(&failure.code, None);
                        emit(event);
                        continue;
                    }
                }
            }
            self.finish_automation_job(&id)?;
            self.queue.finish(&id)?;
            if let Err(error) = self.handle_pipeline_failure(&id, retry_after, &mut access)
                && let Some(batch) = self.store.automation_batch()?
            {
                self.store.mutate_automation(&batch.id, |batch| {
                    batch.state = super::automation::AutomationState::Paused;
                    batch.message = error.message;
                    Ok(())
                })?;
            }
        }
    }
    fn record_failure(&self, id: &str, mut error: Error) -> Result<()> {
        self.protect_source_recheck(id, &mut error)?;
        let cancelled = matches!(error.code.as_str(), "cancelled" | "update_required");
        let paused = cancelled || error.code == "automation_daily_limit";
        let mut event = Event::new(
            "publisher",
            if paused {
                "task_paused"
            } else {
                "task_failure"
            },
        );
        event.correlation_id = Some(id.to_owned());
        event.warning = paused;
        event.data = json!({ "task_id": id });
        event.failure(&error.code, error.diagnostic);
        emit(event);
        let job = self.store.update(id, |j| {
            j.state = if paused {
                JobState::Paused
            } else {
                JobState::Error
            };
            j.message = error.message;
            if !cancelled {
                j.error_code = error.code.clone();
            }
            Ok(())
        })?;
        if !cancelled && matches!(job.stage, Stage::Text | Stage::Cover) {
            self.store.update_settings(|s| {
                s.ai_last_generation = Some(LastGeneration {
                    step: if job.stage == Stage::Text {
                        "text"
                    } else {
                        "cover"
                    }
                    .into(),
                    state: "error".into(),
                    code: error.code.clone(),
                    at: now(),
                });
                Ok(())
            })?;
        }
        use crate::publisher::automation::{FailureScope, failure_scope};
        let scope = failure_scope(&error.code);
        if error.code == "update_required" {
            self.pause_automation()?;
        } else if matches!(
            scope,
            FailureScope::ChannelAccess
                | FailureScope::UploadQuota
                | FailureScope::ThumbnailPermission
        ) {
            let account = (!self.is_youtube_workspace()
                && !job.google_account_id.is_empty()
                && !matches!(error.code.as_str(), "quotaExceeded" | "dailyLimitExceeded"))
            .then_some(job.google_account_id.as_str());
            if scope == FailureScope::ThumbnailPermission {
                self.queue.pause_pending(
                    &self.store,
                    |_, action| Ok(matches!(action, Action::Upload | Action::ResourcePublish)),
                    account,
                    "上传已暂停，请在 YouTube Studio 核对自定义缩略图权限后继续。",
                    "channel_upload_paused",
                )?;
            } else {
                self.queue.pause_uploads(&self.store, account)?;
            }
        } else if scope == FailureScope::Membership
            || matches!(error.code.as_str(), "disk_full" | "storage_unavailable")
        {
            self.queue.pause_pending(
                &self.store,
                |_, _| Ok(true),
                None,
                if scope == FailureScope::Membership {
                    "队列已暂停，请恢复会员授权后继续。"
                } else {
                    "队列已暂停，请检查保存目录和可用空间后继续。"
                },
                "shared_requirement_paused",
            )?;
        } else if matches!(
            scope,
            FailureScope::SourceChallenge | FailureScope::SourceOrigin
        ) || matches!(
            error.code.as_str(),
            "source_metadata_rate_limited"
                | "download_rate_limited"
                | "source_metadata_proxy_auth"
                | "download_proxy_auth"
                | "source_metadata_cookie_invalid"
                | "download_cookie_invalid"
                | "source_metadata_connection_failed"
                | "download_connection_failed"
                | "source_metadata_dns_failed"
                | "download_dns_failed"
                | "source_metadata_certificate_failed"
                | "download_certificate_failed"
        ) {
            self.pause_source_queue()?;
        }
        Ok(())
    }

    fn pause_source_queue(&self) -> Result<()> {
        self.queue.pause_pending(
            &self.store,
            |id, action| {
                if !matches!(
                    action,
                    Action::Download | Action::Prepare | Action::ResourcePublish
                ) {
                    return Ok(false);
                }
                if action == Action::Download {
                    return Ok(true);
                }
                let queued = self.store.get(id)?;
                if action == Action::ResourcePublish && self.store.upload_locked(&queued)? {
                    return Ok(false);
                }
                // An already admitted local preparation can finish without asking
                // YouTube for metadata, media or an original poster.
                let self_contained = match queued.material_mode {
                    Some(MaterialMode::AiRegenerate) => true,
                    Some(MaterialMode::ReuseSource) => {
                        usable_cover(&queued.cover_path) || usable_cover(&queued.source_cover_path)
                    }
                    None => false,
                };
                let local = self_contained && self.store.registered_source_video(&queued, None)?;
                Ok(!local)
            },
            None,
            "来源访问受阻，已暂停后续下载。请核对网络和来源访问条件后继续。",
            "source_access_paused",
        )?;
        Ok(())
    }
    fn execute(&self, id: &str, action: Action, stop: &AtomicBool) -> Result<()> {
        if let Some(account) = &self.authority {
            account.preflight_access(self.store.owner())?;
        }
        self.store.update(id, |j| {
            j.state = JobState::Running;
            j.message = if j.pending_source_recheck() {
                "正在重新检测原片访问…"
            } else {
                "正在处理"
            }
            .into();
            j.progress = 0.0;
            j.progress_known = false;
            j.action = Some(action);
            if !j.pending_source_recheck() {
                j.error_code.clear();
            }
            j.run_started_at = now();
            j.stage_started_at = now();
            j.stage_timeout = 0;
            Ok(())
        })?;
        let automatic = self.store.pipeline_member(id)?.is_some();
        let job = self.store.get(id)?;
        let youtube_ai_publish = action == Action::ResourcePublish
            && job.material_mode == Some(MaterialMode::AiRegenerate)
            && self
                .store
                .owner()
                .is_some_and(platform_account::valid_youtube_owner);
        let manual_direct = youtube_ai_publish && !automatic;
        let source_mode = job.source_mode.unwrap_or_default();
        let reuse_download_source = !automatic
            && job.automation_member.is_none()
            && action == Action::Download
            && job.stage == Stage::Download
            && !job.pending_source_recheck()
            && !Path::new(&job.video_path).is_file()
            && !job.source_download_mismatch
            && !job.reviewed
            && job.youtube_id.is_empty()
            && (job.text_policy.is_some() || !source_mode.is_channel_rules())
            && job
                .resource
                .as_ref()
                .zip(job.source_metadata.as_ref())
                .is_some_and(|(resource, source)| {
                    source.source_id == resource.id && source.validate(&job.source_url).is_ok()
                })
            && !self.store.upload_locked(&job)?;
        let original_publish =
            action == Action::ResourcePublish && self.store.get(id)?.original_publication.is_some();
        if original_publish {
            let job = self.store.get(id)?;
            job.original_publication
                .as_ref()
                .ok_or_else(|| Error::business("publish_validation", "本次发布确认已失效。"))?
                .validate(&job)?;
        }
        // A failure before the first header leaves the job at Download without
        // a snapshot. Reuse the fresh path only while all admission guards hold.
        let inline_source = matches!(
            action,
            Action::Download | Action::Prepare | Action::ResourcePublish
        ) && matches!(job.stage, Stage::None | Stage::Download)
            && job.material_mode == Some(MaterialMode::AiRegenerate)
            && job.text_policy.is_some()
            && job.source_metadata.is_none()
            && job.video_path.is_empty()
            && !job.pending_source_recheck()
            && !job.source_download_mismatch
            && !job.reviewed
            && job.youtube_id.is_empty()
            && job.resource.as_ref().is_some_and(|resource| {
                video_id(&job.source_url).is_ok_and(|id| id == resource.id)
            })
            && self
                .store
                .owner()
                .is_some_and(platform_account::valid_youtube_owner)
            && !self.store.upload_locked(&job)?
            && !self.store.pipeline_has_ai(&job)?;
        let mut source_check_started = None;
        if action == Action::ResourcePublish
            || (action == Action::Download && job.resource.is_some())
            || (action == Action::Prepare
                && (!source_mode.is_channel_rules()
                    || (job.resource.is_some() && job.material_mode.is_some())))
        {
            if automatic {
                source_check_started = self.prepare_pipeline_assets(id, inline_source, stop)?;
            } else {
                self.prepare_resource_assets(id, reuse_download_source || inline_source, stop)?;
            }
        } else if job.text_policy.is_some()
            && matches!(action, Action::Download | Action::Prepare)
            && !self.store.upload_locked(&job)?
        {
            self.ensure_source_metadata(id, false, stop)?;
        }
        let steps = if action == Action::ResourcePublish {
            if self.store.upload_locked(&self.store.get(id)?)? {
                vec![Action::Upload]
            } else if automatic || manual_direct {
                if self.store.get(id)?.material_mode == Some(MaterialMode::AiRegenerate) {
                    vec![
                        Action::Download,
                        Action::Text,
                        Action::Cover,
                        Action::Upload,
                    ]
                } else {
                    vec![Action::Download, Action::Text, Action::Upload]
                }
            } else if original_publish
                && (self.store.get(id)?.publication.is_none() || !self.store.get(id)?.reviewed)
            {
                vec![Action::Download, Action::Text, Action::Upload]
            } else {
                vec![Action::Download, Action::Upload]
            }
        } else if action == Action::Prepare
            && self.store.get(id)?.material_mode
                == Some(crate::publisher::MaterialMode::AiRegenerate)
        {
            vec![Action::Download, Action::Text, Action::Cover]
        } else if action == Action::Prepare
            && (job.material_mode == Some(MaterialMode::ReuseSource)
                || job.text_policy == Some(ResourceTextPolicy::MaterialModesV1)
                || !source_mode.is_channel_rules())
        {
            vec![Action::Download, Action::Text]
        } else if action == Action::Prepare {
            if super::ai::image::uses_reference(&self.store, AiRole::Image)? {
                vec![
                    Action::Download,
                    Action::Reference,
                    Action::Text,
                    Action::Cover,
                ]
            } else {
                vec![Action::Download, Action::Text, Action::Cover]
            }
        } else {
            vec![action]
        };
        for (index, step) in steps.iter().enumerate() {
            check_stop(stop)?;
            if let Some(account) = &self.authority {
                account.preflight_access(self.store.owner())?;
            }
            let mut job = self.store.get(id)?;
            if *step != Action::Download && job.pending_source_recheck() {
                // A cached file does not prove that a batch-wide source block has lifted.
                if automatic
                    && self
                        .store
                        .automation_batch()?
                        .as_ref()
                        .map(|b| self.store.source_access(b))
                        .transpose()?
                        .flatten()
                        .is_some_and(|s| s.pinned.as_deref() == Some(id))
                {
                    return Err(Error::business(
                        "source_recheck_failed",
                        "仅检测到本地成片，无法确认来源已恢复。请核对原片或结束本批。",
                    ));
                }
                job = self.store.update(id, |j| {
                    j.error_code.clear();
                    Ok(())
                })?;
            }
            if !automatic
                && *step == Action::Text
                && action != Action::Text
                && job.text_policy.is_some()
                && let Some(binding) = &job.publication
                && !rules::publish::text_approval_valid(&job)?
            {
                let draft = self.store.publication_draft(&binding.draft_id)?;
                if draft.description_state == Some(super::publication::DescriptionState::Manual)
                    && draft.content == super::publication::job_content(&job)
                {
                    return Err(Error::business(
                        "text_approval_required",
                        "请先核对已保存的发布文案，再继续处理。",
                    ));
                }
            }
            if youtube_ai_publish && youtube_stage_complete(&self.store, &job, *step, automatic)? {
                if *step == Action::Download {
                    self.media
                        .validate_local_video(Path::new(&job.video_path), stop)?;
                }
                continue;
            }
            // A catalog entry can be withdrawn during a long download or generation.
            // Never gate reconciliation of an already-dispatched upload on a new listing.
            if matches!(step, Action::Text | Action::Cover | Action::Upload)
                && let Some(source) = &job.resource
                && job.youtube_id.is_empty()
                && !self.store.upload_locked(&job)?
                && self.authority.is_some()
            {
                crate::publisher::automation::planning::current(
                    self.resource_authority()?,
                    &self.store,
                    &uuid::Uuid::new_v4().to_string(),
                    &self.resource_scope()?,
                    &source.id,
                    job.theater,
                )?;
                check_stop(stop)?;
            }
            let (stage, name, timeout) = match step {
                Action::Download => (Stage::Download, "下载视频", 0),
                Action::Reference => (Stage::Reference, "提取参考画面", 90),
                Action::Text => (
                    Stage::Text,
                    if job.text_policy.is_some() {
                        "识别清理发布文字"
                    } else if source_mode == SourceMode::SourceOriginal {
                        "应用原视频文案"
                    } else {
                        "生成标题和简介"
                    },
                    600,
                ),
                Action::Cover => (Stage::Cover, "生成封面", 600),
                Action::Upload => (job.stage, "上传视频", 0),
                Action::Prepare | Action::ResourcePublish => {
                    unreachable!("workflow expanded above")
                }
            };
            if *step != Action::Upload {
                self.store.update(id, |j| {
                    j.stage = stage;
                    j.stage_index = index + 1;
                    j.stage_count = steps.len();
                    j.stage_started_at = now();
                    j.stage_timeout = timeout;
                    j.progress = 0.0;
                    j.progress_known = false;
                    j.message = format!("正在{name}");
                    Ok(())
                })?;
            }
            match step {
                Action::Download if !Path::new(&job.video_path).is_file() => {
                    if job.source_url.is_empty() {
                        return Err(Error::business(
                            "local_video_missing",
                            "本地视频无法读取，请在任务详情重新选择视频。",
                        ));
                    }
                    let source = source_url(&job.source_url)?;
                    let staging = self.store.download_staging(id, &source)?;
                    let options = self.task_download_options()?;
                    // A confirmed batch can already have its screened snapshot. Compare the
                    // download header against it before accepting bytes or a transfer restart.
                    let mut snapshot = if inline_source {
                        job.source_metadata.clone()
                    } else {
                        None
                    };
                    // An unscreened batch and a manual task both use the live header.
                    // Compare any recent successful observation for identity only.
                    // An old challenge must never block a real download.
                    let visit = job
                        .resource
                        .as_ref()
                        .filter(|_| self.is_youtube_workspace())
                        .and_then(|resource| {
                            self.resource_scope().ok().map(|scope| {
                                self.source_visit(&scope, job.theater, &options.proxy, &resource.id)
                            })
                        });
                    let observed = visit
                        .as_ref()
                        .filter(|_| inline_source && snapshot.is_none())
                        .and_then(|v| v.lookup())
                        .and_then(|(_, result)| result.ok());
                    if let Some(v) = &visit {
                        v.invalidate();
                    }
                    let mut capture = |metadata: SourceMetadata| -> Result<()> {
                        check_stop(stop)?;
                        metadata.validate(&source)?;
                        if snapshot.is_none()
                            && observed
                                .as_ref()
                                .is_some_and(|previous| !metadata.matches_downloaded(previous))
                        {
                            return Err(Error::business(
                                "source_metadata_changed",
                                "下载时原片资料已变化，请重新核对。",
                            ));
                        }
                        if let Some(previous) = &snapshot {
                            // A bounded transfer restart must keep the first observed identity.
                            if !metadata.matches_downloaded(previous) {
                                return Err(Error::business(
                                    "source_metadata_changed",
                                    "下载时原片资料已变化，请重新核对。",
                                ));
                            }
                        } else {
                            snapshot = self
                                .store
                                .install_source_metadata(&job, metadata)?
                                .source_metadata;
                        }
                        // Even with a screened snapshot, a challenge can still arrive
                        // before the download header. Charge only after validation.
                        if let Some(start) = source_check_started.take() {
                            self.record_pipeline_check(id, start, None)?;
                        }
                        Ok(())
                    };
                    let download_started = Instant::now();
                    let result = self
                        .media
                        .download(
                            &source,
                            &staging,
                            &options,
                            stop,
                            if inline_source {
                                Some(&mut capture)
                            } else {
                                None
                            },
                            &mut |progress| {
                                check_stop(stop)?;
                                if let Some(metrics) = progress.metrics {
                                    self.store.transfer_metrics(id, metrics)?;
                                }
                                self.store.update(id, |j| {
                                    j.progress = progress.percent;
                                    j.progress_known = progress.known;
                                    j.message = progress.message;
                                    if progress.checkpoint
                                        && j.history
                                            .last()
                                            .is_none_or(|entry| entry.message != j.message)
                                    {
                                        j.history.push(HistoryEntry {
                                            at: now(),
                                            state: j.state,
                                            stage: j.stage,
                                            message: j.message.clone(),
                                        });
                                    }
                                    Ok(())
                                })?;
                                Ok(())
                            },
                        )
                        .map_err(|error| self.source_access_error(error, &options));
                    let error = result.as_ref().err();
                    let phase = if inline_source
                        && error.is_some_and(|e| e.code.starts_with("source_metadata_"))
                    {
                        "metadata"
                    } else {
                        "download"
                    };
                    self.observe_source(&options, phase, download_started, error);
                    if let Some(start) = source_check_started.take() {
                        self.record_pipeline_check(id, start, result.as_ref().err())?;
                    }
                    let downloaded = result?;
                    if inline_source {
                        job.source_metadata = snapshot;
                    }
                    self.store
                        .register_download_result(id, &staging, &downloaded, stop)?;
                    let metadata_matches =
                        if job.text_policy.is_none() && source_mode.is_channel_rules() {
                            true
                        } else {
                            match (&job.source_metadata, &downloaded.source_metadata) {
                                (Some(expected), Some(actual)) => {
                                    actual.validate(&job.source_url)?;
                                    let mut actual = actual.clone();
                                    if job.text_policy.is_none() {
                                        actual.identity = None;
                                    }
                                    expected.matches_downloaded(&actual)
                                }
                                _ => false,
                            }
                        };
                    self.store.update(id, |j| {
                        j.video_path = super::compatibility::stored_path(&downloaded.path);
                        if job.text_policy.is_some() || !source_mode.is_channel_rules() {
                            j.source_download_mismatch = !metadata_matches;
                        }
                        if j.resource.is_none() {
                            if !downloaded.title.is_empty() {
                                j.name = downloaded.title.clone();
                            }
                            j.source_title = downloaded.title;
                            j.facts = downloaded.description.chars().take(18000).collect();
                        }
                        j.resolution = format!(
                            "{} × {}",
                            downloaded
                                .width
                                .filter(|n| *n != 0)
                                .map(|n| n.to_string())
                                .unwrap_or("?".into()),
                            downloaded
                                .height
                                .filter(|n| *n != 0)
                                .map(|n| n.to_string())
                                .unwrap_or("?".into())
                        );
                        j.duration = downloaded
                            .duration
                            .filter(|seconds| seconds.is_finite() && *seconds > 0.0)
                            .or(j.duration);
                        Ok(())
                    })?;
                    if !metadata_matches {
                        return Err(Error::business(
                            "source_metadata_changed",
                            "下载结果的原资料与已准备内容不一致。视频已保留，请重新读取原资料并核对后继续。",
                        ));
                    }
                    self.media.validate_local_video(&downloaded.path, stop)?;
                    if let (Some(v), Some(actual)) = (visit, downloaded.source_metadata)
                        && actual.validate(&source).is_ok()
                        && !stop.load(Ordering::SeqCst)
                    {
                        v.record(&Ok(actual));
                    }
                    if automatic && downloaded.created_by_download {
                        self.store.source_download_verified(id)?;
                    }
                    let mut verified = Event::new("publisher", "source_video_verified");
                    verified.correlation_id = Some(id.to_owned());
                    verified.data = json!({
                        "task_id": id, "theater": job.theater.as_str(),
                        "automatic": automatic, "fresh": downloaded.created_by_download,
                        "source_recheck": job.pending_source_recheck()
                    });
                    emit(verified);
                    self.store.seed_publication(self.store.get(id)?, true)?;
                }
                Action::Reference
                    if action != Action::Prepare || !Path::new(&job.reference_path).is_file() =>
                {
                    if !Path::new(&job.video_path).is_file() {
                        return Err(Error::business("validation", "请先导入或下载视频。"));
                    }
                    let output = self.store.folder(id)?.join("reference.jpg");
                    self.media.reference(
                        Path::new(&job.video_path),
                        &output,
                        &DownloadOptions::from_settings(&self.store.settings()?),
                        stop,
                    )?;
                    self.store.register_generated_file(id, &output, stop)?;
                    self.store.update(id, |j| {
                        j.reference_path = super::compatibility::stored_path(&output);
                        Ok(())
                    })?;
                }
                Action::Text
                    if action != Action::Prepare
                        || (if job.publication_required {
                            job.publication.is_none()
                                || (job.text_policy.is_some() && job.cleanup_approval.is_none())
                        } else {
                            job.title.is_empty()
                                || job.description.is_empty()
                                || job.cover_prompt.is_empty()
                        }) =>
                {
                    self.store.update(id, |j| {
                        j.message = if job.text_policy.is_some() {
                            "正在识别清理原视频文字"
                        } else if source_mode == SourceMode::SourceOriginal {
                            "正在回填原视频发布资料"
                        } else {
                            "根据剧情依据生成文案"
                        }
                        .into();
                        Ok(())
                    })?;
                    if automatic {
                        self.media
                            .validate_local_video(Path::new(&job.video_path), stop)?;
                    }
                    if job.publication_required {
                        self.apply_job_publication(
                            id,
                            if job.material_mode.is_some() {
                                action == Action::Text
                            } else {
                                action != Action::Prepare && !original_publish
                            },
                            true,
                            stop,
                        )?;
                        if original_publish {
                            self.store.update(id, |job| {
                                job.original_publication
                                    .as_ref()
                                    .ok_or_else(|| {
                                        Error::business(
                                            "publish_validation",
                                            "发布确认已失效，请重新检查。",
                                        )
                                    })?
                                    .validate(job)?;
                                job.reviewed = true;
                                Ok(())
                            })?;
                        }
                    } else {
                        deadline(
                            stop,
                            Duration::from_secs(600),
                            ai_deadline_error(),
                            |stop| self.ai.generate_text(&self.store, id, stop),
                        )?;
                    }
                    if job.text_policy.is_some()
                        || source_mode.is_channel_rules()
                        || (source_mode == SourceMode::SourceWithChannel
                            && job
                                .source_metadata
                                .as_ref()
                                .and_then(|metadata| metadata.description.as_deref())
                                .is_some_and(|body| !body.trim().is_empty()))
                    {
                        self.generated("text")?;
                    }
                }
                Action::Cover
                    if youtube_ai_publish
                        || !matches!(action, Action::Prepare | Action::ResourcePublish)
                        || (action == Action::Prepare
                            && job.material_mode == Some(MaterialMode::AiRegenerate))
                        || !usable_cover(&job.cover_path) =>
                {
                    if job.material_mode == Some(MaterialMode::ReuseSource)
                        || (job.text_policy == Some(ResourceTextPolicy::MaterialModesV1)
                            && job.material_mode.is_none())
                    {
                        return Err(Error::business(
                            "cover_mode",
                            "沿用原素材不支持 AI 生成封面，请取帧或导入封面。",
                        ));
                    }
                    if job.material_mode == Some(MaterialMode::AiRegenerate) {
                        let redraw = action == Action::Cover;
                        deadline(
                            stop,
                            Duration::from_secs(600),
                            ai_deadline_error(),
                            |stop| {
                                self.run_job_material_cover(
                                    &job,
                                    if redraw {
                                        CoverIntent::Redraw
                                    } else {
                                        CoverIntent::Restore
                                    },
                                    stop,
                                )
                            },
                        )?;
                        continue;
                    }
                    if !job.ai_requests.contains_key("cover")
                        && job.publication_required
                        && job.cover_prompt.trim().is_empty()
                    {
                        // Validate the reference before paying for a new prompt. An existing
                        // cover request may only need to install its locally received image.
                        if super::ai::image::uses_reference(&self.store, AiRole::Image)? {
                            self.ai
                                .validate_cover_reference(&job, self.media.as_ref())?;
                        }
                        deadline(
                            stop,
                            Duration::from_secs(600),
                            ai_deadline_error(),
                            |stop| {
                                self.ai
                                    .generate_publication_cover_prompt(&self.store, id, stop)
                            },
                        )?;
                    }
                    self.store.update(id, |j| {
                        j.message = "正在生成封面（可能需要数分钟）".into();
                        Ok(())
                    })?;
                    deadline(
                        stop,
                        Duration::from_secs(600),
                        ai_deadline_error(),
                        |stop| {
                            self.ai
                                .generate_cover(&self.store, id, self.media.as_ref(), stop)
                        },
                    )?;
                    self.generated("cover")?;
                }
                Action::Upload => {
                    if action == Action::ResourcePublish
                        && job.material_mode == Some(MaterialMode::ReuseSource)
                        && !self.store.upload_locked(&job)?
                        && job.youtube_id.is_empty()
                    {
                        self.prepare_reused_cover(&job, stop)?;
                    }
                    if automatic {
                        self.freeze_pipeline_output(id)?;
                    }
                    if action == Action::ResourcePublish {
                        self.resource_authority()?;
                    }
                    if manual_direct && !self.store.upload_locked(&job)? {
                        self.store.update(id, |current| {
                            if !rules::publish::text_approval_valid(current)? {
                                return Err(Error::business(
                                    "text_approval_required",
                                    "请先核对 AI 成品文案。",
                                ));
                            }
                            current.rights = true;
                            current.reviewed = true;
                            validate_publish(current)
                        })?;
                    }
                    validate_publish(&self.store.get(id)?)?;
                    // A ready manual task bypasses Download. Validate the actual file
                    // before creating a session, never require it for a remote-only repair.
                    if action == Action::Upload
                        && !automatic
                        && self.is_youtube_workspace()
                        && job.youtube_id.is_empty()
                        && !self.store.upload_locked(&job)?
                    {
                        self.media
                            .validate_local_video(Path::new(&job.video_path), stop)?;
                    }
                    let mut retries = 0;
                    // Upload commits Done together with its verified checkpoint.
                    // A late pause must not demote the completed task.
                    return self
                        .upload_with_recovery(id, stop, &mut retries)
                        .map(|_| ());
                }
                _ => {}
            }
        }
        check_stop(stop)?;
        let job = self.store.get(id)?;
        if matches!(action, Action::Download | Action::Prepare)
            && job.material_mode == Some(MaterialMode::ReuseSource)
        {
            self.prepare_reused_cover(&job, stop)?;
        }
        self.store.update(id, |j| {
            // A standalone Download has no following Text step to clear the gate.
            if j.pending_source_recheck() {
                j.error_code.clear();
            }
            j.state = JobState::Ready;
            j.progress = 100.0;
            j.message = "本步骤完成，请预览检查".into();
            Ok(())
        })?;
        Ok(())
    }
    fn upload_with_recovery(&self, id: &str, stop: &AtomicBool, retries: &mut u32) -> Result<bool> {
        loop {
            match self
                .google
                .upload(id, stop)
                .map_err(pipeline::google_upload_error)
            {
                Ok(complete) => return Ok(complete),
                Err(error) => {
                    check_stop(stop)?;
                    if crate::publisher::automation::failure_scope(&error.code)
                        .pause_reason()
                        .is_some()
                        || self.store.get(id)?.stage != Stage::Uploading
                        || !(matches!(
                            error.code.as_str(),
                            "network_error" | "step_timeout" | "upload_stalled"
                        ) || error
                            .http_status
                            .is_some_and(|status| (500..600).contains(&status)))
                    {
                        return Err(error);
                    }
                    *retries = retries.saturating_add(1);
                    let delay = upload_recovery_delay(*retries, error.retry_after);
                    let mut event = Event::new("publisher", "task_retry");
                    event.warning = true;
                    event.correlation_id = Some(id.to_owned());
                    event.data = json!({ "task_id": id, "stage": Stage::Uploading, "attempt": *retries, "delay_ms": delay.as_millis() });
                    event.failure(&error.code, error.diagnostic.clone());
                    emit(event);
                    let mut metrics = self.store.process_details(id)?.transfer.unwrap_or_default();
                    metrics.direction = TransferDirection::Upload;
                    metrics.transfer_active = false;
                    metrics.retry = *retries;
                    metrics.retry_at = Some(now() + delay.as_secs_f64());
                    metrics.speed_bps = None;
                    metrics.average_bps = None;
                    metrics.eta_seconds = None;
                    self.store.transfer_metrics(id, metrics)?;
                    self.store.update(id, |job| {
                        job.message = format!(
                            "连接未完成，{} 秒后核对原上传断点（第 {} 次自动恢复）。",
                            delay.as_secs(),
                            retries
                        );
                        job.history.push(HistoryEntry {
                            at: now(),
                            state: job.state,
                            stage: job.stage,
                            message: job.message.clone(),
                        });
                        Ok(())
                    })?;
                    self.recovery_delay(stop, super::automation::RecoveryStage::Upload, delay)?;
                    // upload() checks account/channel/file identity and queries the saved URL
                    // before sending more bytes. It refuses unknown creation and expired URLs.
                }
            }
        }
    }
    fn generated(&self, step: &str) -> Result<()> {
        self.store.update_settings(|s| {
            s.ai_last_generation = Some(LastGeneration {
                step: step.into(),
                state: "success".into(),
                code: String::new(),
                at: now(),
            });
            Ok(())
        })?;
        Ok(())
    }
}
fn upload_recovery_delay(retries: u32, retry_after: Option<Duration>) -> Duration {
    Duration::from_secs(match retries {
        0 | 1 => 5,
        2 => 15,
        3 => 30,
        _ => 60,
    })
    .max(retry_after.unwrap_or_default())
}
pub(super) enum Submission {
    Single(Action),
    Batch(BatchAction),
}
fn check_stop(stop: &AtomicBool) -> Result<()> {
    if stop.load(Ordering::SeqCst) {
        Err(super::media::cancelled())
    } else {
        Ok(())
    }
}
pub(super) fn interruptible_wait(stop: &AtomicBool, duration: Duration) -> Result<()> {
    let started = Instant::now();
    loop {
        check_stop(stop)?;
        let remaining = duration.saturating_sub(started.elapsed());
        if remaining.is_zero() {
            return Ok(());
        }
        std::thread::sleep(remaining.min(Duration::from_millis(50)));
    }
}
fn ai_deadline_error() -> Error {
    Error::business(
        "ai_result_unknown",
        "AI 生成等待超时，结果未确认，系统不会自动重发。请先核对结算流水和请求编号。",
    )
}
pub(super) fn deadline<T>(
    stop: &AtomicBool,
    duration: Duration,
    timeout: Error,
    call: impl FnOnce(&AtomicBool) -> Result<T>,
) -> Result<T> {
    let local = AtomicBool::new(false);
    let expired = AtomicBool::new(false);
    let (done, receiver) = mpsc::channel::<()>();
    let result = std::thread::scope(|scope| {
        let local = &local;
        let expired = &expired;
        scope.spawn(move || {
            let end = Instant::now() + duration;
            loop {
                if stop.load(Ordering::SeqCst) {
                    local.store(true, Ordering::SeqCst);
                    break;
                }
                if Instant::now() >= end {
                    expired.store(true, Ordering::SeqCst);
                    local.store(true, Ordering::SeqCst);
                    break;
                }
                match receiver.recv_timeout(Duration::from_millis(25)) {
                    Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            }
        });
        let result = call(local);
        drop(done);
        result
    });
    // Preserve transport evidence when our deadline or a concurrent user pause dropped the wait.
    if result.as_ref().is_err_and(|error| {
        error.code == "ai_result_unknown"
            || error.paid_outcome.is_some()
            || error.upstream_request_id.is_some()
    }) {
        return result;
    }
    check_stop(stop)?;
    if expired.load(Ordering::SeqCst) {
        return Err(timeout);
    }
    result
}

#[cfg(test)]
mod tests;
