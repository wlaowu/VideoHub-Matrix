use super::*;
use crate::publisher::automation::invalid;
use crate::publisher::automation::{FailureScope, failure_scope};
use crate::publisher::publication::MaterialMode;

// Only Google calls interpret these generic HTTP authorization responses as channel failures.
// In particular, a 403 about an individual video must retain its item-specific reason.
pub(super) fn google_upload_error(mut error: Error) -> Error {
    let permission_denied = error.http_status == Some(401)
        || matches!(
            error.code.as_str(),
            "http_401"
                | "http_403"
                | "authError"
                | "invalid_client"
                | "unauthorized_client"
                | "invalid_token"
                | "access_denied"
                | "forbidden"
                | "insufficientPermissions"
                | "insufficient_scope"
                | "accessNotConfigured"
                | "channelForbidden"
                | "permissionDenied"
                | "insufficientAuthenticationScopes"
                | "unauthorized"
                | "UNAUTHENTICATED"
                | "PERMISSION_DENIED"
                | "youtubeSignupRequired"
        );
    if permission_denied && failure_scope(&error.code).pause_reason().is_none() {
        error.diagnostic.get_or_insert_with(|| error.code.clone());
        error.code = "google_permission".into();
        error.message = "Google 授权不可用，请在「发布频道」核对并重新授权。".into();
    }
    error
}

// Attempts only contains replaced/released sources, so it cannot distinguish a
// successful intervening job. Count actual outcomes for this uninterrupted run.
#[derive(Default)]
pub(super) struct AccessStreak {
    batch: String,
    channel: String,
    count: u8,
}

impl AccessStreak {
    pub(super) fn observe(&mut self, batch: &str, channel: &str, code: &str) -> bool {
        if !matches!(
            code,
            "source_metadata_bot_challenge"
                | "download_bot_challenge"
                | "source_metadata_access_denied"
                | "download_access_denied"
        ) {
            self.count = 0;
            return false;
        }
        if self.batch != batch || self.channel != channel {
            self.batch = batch.to_owned();
            self.channel = channel.to_owned();
            self.count = 0;
        }
        self.count = self.count.saturating_add(1);
        self.count >= 3
    }
}

impl Execution {
    pub(super) fn prepare_pipeline_assets(
        &self,
        id: &str,
        inline_source: bool,
        stop: &AtomicBool,
    ) -> Result<Option<Instant>> {
        if let Some(pipeline) = self
            .store
            .automation_batch()?
            .and_then(|batch| batch.pipeline)
            && let Some(&deadline) = pipeline.retry_not_before.get(id)
        {
            // The first two attempts also cover item-local failures. Only the
            // continuing shared-service wait can exceed that retry budget.
            let shared = pipeline.retries.get(id).is_some_and(|&count| count > 2);
            self.wait_pipeline_retry(deadline, stop, shared)?;
        }
        let start = Instant::now();
        let result = self.check_pipeline_assets(id, inline_source, stop);
        // A single extraction is still inspecting the candidate until the
        // metadata frame arrives. Never bill transfer time or a shared outage.
        if inline_source && result.is_ok() {
            return Ok(Some(start));
        }
        self.record_pipeline_check(id, start, result.as_ref().err())?;
        result.map(|()| None)
    }

    pub(super) fn record_pipeline_check(
        &self,
        id: &str,
        start: Instant,
        error: Option<&Error>,
    ) -> Result<()> {
        if let Some(batch) = self.store.automation_batch()? {
            // Shared outages must not exhaust the budget for inspecting candidate sources.
            if batch
                .pipeline
                .as_ref()
                .is_some_and(|pipeline| pipeline.version == 3)
                && let Some(error) = error
                && (matches!(error.code.as_str(), "cancelled" | "update_required")
                    || (matches!(
                        error.code.as_str(),
                        "source_metadata_timeout"
                            | "source_metadata_access_denied"
                            | "source_metadata_proxy_auth"
                            | "download_proxy_auth"
                            | "download_access_denied"
                            | "source_metadata_connection_timeout"
                            | "download_connection_timeout"
                            | "source_metadata_rate_limited"
                            | "download_rate_limited"
                            | "source_image_rate_limited"
                    ) && self.store.source_access(&batch)?.is_some())
                    || failure_scope(&error.code) == FailureScope::TemporaryService
                    || failure_scope(&error.code).pause_reason().is_some()
                    || self.source_recheck_interrupted(id, error)?)
            {
                return Ok(());
            }
            let job = self.store.get(id)?;
            self.store.mutate_automation(&batch.id, |batch| {
                if let Some(pipeline) = batch.pipeline.as_mut() {
                    *pipeline
                        .check_seconds
                        .entry(job.channel_id.clone())
                        .or_default() += start.elapsed().as_secs_f64();
                }
                Ok(())
            })?;
        }
        Ok(())
    }
    fn wait_pipeline_retry(&self, deadline: f64, stop: &AtomicBool, shared: bool) -> Result<()> {
        loop {
            let remaining = deadline
                - self
                    .store
                    .resource_time()?
                    .ok_or_else(|| invalid("请先核对服务器时间。"))?;
            if remaining <= 0.0 {
                return Ok(());
            }
            let delay = Duration::try_from_secs_f64(remaining)
                .map_err(|_| invalid("重试时间无效，请重新核对批次。"))?;
            if shared {
                self.recovery_delay(
                    stop,
                    crate::publisher::automation::RecoveryStage::Service,
                    delay,
                )?;
            } else {
                interruptible_wait(stop, delay.min(Duration::from_secs(60)))?;
            }
        }
    }
    pub(super) fn pipeline_configuration_matches(
        &self,
        expected: &str,
        stop: &AtomicBool,
    ) -> Result<bool> {
        use crate::publisher::automation::pipeline_settings_match;
        if pipeline_settings_match(&self.store, expected)? {
            return Ok(true);
        }
        if !self
            .store
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
            || expected.starts_with("policy-v2:")
        {
            return Ok(false);
        }
        let settings = self.store.settings()?;
        if !settings.ai_base_url.is_empty() {
            return Ok(false);
        }
        // A previously warmed legacy fingerprint can be checked after re-establishing
        // its managed route. This is a probe, never a generation.
        let channels = settings.ai_channels.unwrap_or_default();
        if channels.text.preset == AiPreset::Platform {
            self.ai.ensure(&self.store, false, stop)?;
        } else if channels.image.preset == AiPreset::Platform {
            self.ai.ensure(&self.store, true, stop)?;
        }
        pipeline_settings_match(&self.store, expected)
    }

    fn check_pipeline_assets(
        &self,
        id: &str,
        inline_source: bool,
        stop: &AtomicBool,
    ) -> Result<()> {
        let member = self
            .store
            .pipeline_member(id)?
            .ok_or_else(|| invalid("自动任务身份已变化。"))?;
        let batch = self
            .store
            .automation_batch()?
            .ok_or_else(|| invalid("本批不存在。"))?;
        let pipeline = batch
            .pipeline
            .as_ref()
            .ok_or_else(|| invalid("本批流程不受支持。"))?;
        let job = self.store.get(id)?;
        if self.store.upload_locked(&job)? || !job.youtube_id.is_empty() {
            return Ok(());
        }
        // A challenged v3 job was already admitted. The limit still applies to
        // new candidates and replacements, even after this explicit retry succeeds.
        if !(pipeline.version == 3 && job.pending_source_recheck())
            && pipeline
                .check_seconds
                .get(&member.target.channel_id)
                .copied()
                .unwrap_or_default()
                >= 600.0
        {
            return Err(Error::business(
                if pipeline.version == 3 {
                    "automation_source_budget"
                } else {
                    "automation_check_budget"
                },
                "本频道已达到10分钟候选检查预算，已有素材保留。",
            ));
        }
        if !self.pipeline_configuration_matches(&pipeline.settings_fingerprint, stop)? {
            return Err(Error::business(
                "automation_settings_changed",
                "连接或模型配置已变化，请恢复本批配置后继续。",
            ));
        }
        let profile = &member
            .publication
            .as_ref()
            .ok_or_else(|| invalid("本批文案配置缺失。"))?
            .profile;
        self.media
            .check_storage(&self.store.folder(id)?, 512 * 1024 * 1024)?;
        // Do not contact the public origin for an entry withdrawn since preview.
        let catalog_thumbnail = {
            let request = new_id();
            crate::publisher::automation::planning::current(
                self.resource_authority()?,
                &self.store,
                &request,
                &batch.scope,
                &member.resource.id,
                batch.theater,
            )?
            .thumbnail
        };
        check_stop(stop)?;
        let job = if self.store.registered_source_video(&job, Some(stop))? {
            job
        } else if let Some(source) = self.take_screened_source(&batch, &member, &job)? {
            self.store.install_source_metadata(&job, source)?
        } else if inline_source {
            job
        } else {
            self.ensure_source_metadata(id, false, stop)?
        };
        let mut input = member
            .publication
            .as_ref()
            .ok_or_else(|| invalid("文案配置缺失。"))?
            .input
            .clone();
        input.source_metadata = job.source_metadata.clone();
        let accepted_cover = self
            .store
            .pending_paid_draft_cover(&job)?
            .is_some_and(|request| request.image_fetch_state.is_some());
        if profile.needs_ai(&input) && !accepted_cover {
            self.ai.ensure(&self.store, false, stop)?;
            if profile.material_mode == Some(MaterialMode::AiRegenerate) {
                self.ai.ensure(&self.store, true, stop)?;
            }
        }
        if accepted_cover || job.material_mode == Some(MaterialMode::ReuseSource) {
            return Ok(());
        }
        let image_reference =
            crate::publisher::ai::image::uses_reference(&self.store, AiRole::Image)?;
        if !image_reference
            && !crate::publisher::ai::image::uses_reference(&self.store, AiRole::Text)?
        {
            return Ok(());
        }
        if Path::new(&job.reference_path).is_file() {
            match self.media.ai_reference(Path::new(&job.reference_path)) {
                Ok(_) => return Ok(()),
                Err(error) if error.code == "cancelled" || image_reference => return Err(error),
                Err(_) => {}
            }
        }
        let primary = if inline_source && job.source_metadata.is_none() {
            catalog_thumbnail.as_deref()
        } else {
            job.source_metadata
                .as_ref()
                .and_then(|source| source.thumbnail.as_deref())
        };
        let result = (|| {
            let path = super::source_cover::download_source_poster(
                self.media.as_ref(),
                &member.resource.id,
                primary,
                Some(&member.resource.thumbnail),
                &self.store.folder(id)?,
                &DownloadOptions::from_settings(&self.store.settings()?),
                stop,
            )?;
            self.media.ai_reference(&path)?;
            self.store.register_generated_file(id, &path, stop)?;
            self.store.update(id, |job| {
                job.reference_path = compatibility::stored_path(&path);
                job.source_cover_path = job.reference_path.clone();
                if job.material_mode != Some(MaterialMode::AiRegenerate) {
                    job.cover_path = job.reference_path.clone();
                }
                Ok(())
            })?;
            Ok(())
        })();
        match result {
            Err(error)
                if !image_reference
                    && matches!(
                        &error,
                        Error {
                            diagnostic: None,
                            ..
                        }
                    )
                    && error.code != "cancelled" =>
            {
                check_stop(stop)
            }
            result => result,
        }
    }

    pub(super) fn freeze_pipeline_output(&self, id: &str) -> Result<()> {
        let job = self.store.get(id)?;
        if self.store.upload_locked(&job)? || !job.youtube_id.is_empty() {
            return Ok(());
        }
        let binding = job
            .publication
            .as_ref()
            .ok_or_else(|| invalid("自动文案尚未就绪。"))?;
        let draft = self.store.publication_draft(&binding.draft_id)?;
        if draft.state != crate::publisher::publication::PublicationState::Ready
            || draft
                .cleanup
                .as_ref()
                .is_some_and(|report| report.needs_review)
        {
            return Err(Error::business(
                "automation_text_incomplete",
                "AI尚未返回有效的最终文案，请恢复本任务。",
            ));
        }
        self.media
            .validate_local_video(Path::new(&job.video_path), &self.queue.cancellation())?;
        self.media.ai_reference(Path::new(&job.cover_path))?;
        self.store.update(id, |job| {
            job.reviewed = true;
            Ok(())
        })?;
        let fingerprint = crate::publisher::automation::job_fingerprint(&self.store.get(id)?)?;
        if let Some(batch) = self.store.automation_batch()? {
            self.store.mutate_automation(&batch.id, |batch| {
                if let Some(member) = batch
                    .members
                    .iter_mut()
                    .find(|member| member.job_id.as_deref() == Some(id))
                {
                    member.publication = Some(draft.clone());
                    member.publication_confirmed = true;
                    member.job_fingerprint = Some(fingerprint.clone());
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    pub(super) fn handle_pipeline_failure(
        &self,
        id: &str,
        retry_after: Option<Duration>,
        access: &mut AccessStreak,
    ) -> Result<()> {
        let Some(member) = self.store.pipeline_member(id)? else {
            return Ok(());
        };
        let job = self.store.get(id)?;
        if job.state == JobState::Done || self.queue.cancellation().load(Ordering::SeqCst) {
            *access = AccessStreak::default();
            return Ok(());
        }
        let Some(batch) = self.store.automation_batch()? else {
            return Ok(());
        };
        let error = Error::business(&job.error_code, &job.message);
        let invalid_output = matches!(
            error.code.as_str(),
            "automation_ai_decision_incomplete" | "automation_ai_result_invalid"
        ) || (job.stage == Stage::Cover
            && matches!(
                error.code.as_str(),
                "image_invalid" | "image_size" | "resource_image_size"
            ));
        let scope = if invalid_output {
            FailureScope::Temporary
        } else if error.code == "tool_output_limit" && job.stage != Stage::Download {
            FailureScope::Item
        } else {
            failure_scope(&error.code)
        };
        let continuous = batch
            .pipeline
            .as_ref()
            .is_some_and(|pipeline| pipeline.version == 3);
        let new_batch = continuous
            && batch.manual_retry.is_none()
            && member.lane != "resume"
            && self.store.source_access(&batch)?.is_some();
        let repeated_access = if new_batch {
            false
        } else if continuous {
            access.observe(&batch.id, &member.target.channel_id, &error.code)
        } else {
            let challenge = |code: &str| {
                matches!(
                    code,
                    "source_metadata_access_required"
                        | "download_access_required"
                        | "source_metadata_bot_challenge"
                        | "download_bot_challenge"
                )
            };
            challenge(&error.code)
                && batch.pipeline.as_ref().is_some_and(|pipeline| {
                    pipeline
                        .attempts
                        .iter()
                        .rev()
                        .take(2)
                        .filter(|attempt| challenge(&attempt.code) && attempt.slot == member.id)
                        .count()
                        == 2
                })
        };
        if repeated_access {
            self.store.mutate_automation(&batch.id, |batch| {
                batch.pause_for_blocker(
                    "连续3条来源均要求验证或拒绝访问。",
                    "请核对来源访问条件与网络出口",
                );
                Ok(())
            })?;
            return Ok(());
        }
        if matches!(
            scope,
            FailureScope::Temporary | FailureScope::TemporaryService
        ) {
            let retries = batch
                .pipeline
                .as_ref()
                .and_then(|pipeline| pipeline.retries.get(id))
                .copied()
                .unwrap_or_default();
            let source_outage = new_batch
                && matches!(
                    error.code.as_str(),
                    "source_metadata_dns_failed"
                        | "download_dns_failed"
                        | "source_metadata_connection_failed"
                        | "download_connection_failed"
                        | "source_metadata_connection_timeout"
                        | "download_connection_timeout"
                        | "source_metadata_timeout"
                        | "source_image_connection_failed"
                );
            if source_outage && retries >= 2 {
                self.store.mutate_automation(&batch.id, |batch| {
                    batch.pause_for_blocker(
                        "来源网络连续连接失败，已保留当前任务。",
                        "请检查网络和代理",
                    );
                    Ok(())
                })?;
                return Ok(());
            }
            // Continuous batches keep waiting for shared service recovery. Explicit selected
            // retries retain their bounded run and return to the user's paused/ended state.
            let keep_waiting = continuous
                && !source_outage
                && batch.manual_retry.is_none()
                && scope == FailureScope::TemporaryService;
            if retries < 2 || keep_waiting {
                let wait = retry_after.unwrap_or_default().max(Duration::from_secs(
                    (2u64.pow(u32::from(retries).min(5) + 1)).min(60),
                ));
                let deadline = self
                    .store
                    .resource_time()?
                    .ok_or_else(|| invalid("请先核对服务器时间。"))?
                    + wait.as_secs_f64();
                self.store.mutate_automation(&batch.id, |batch| {
                    if let Some(pipeline) = batch.pipeline.as_mut() {
                        pipeline
                            .retries
                            .insert(id.into(), retries.saturating_add(1));
                        pipeline.retry_not_before.insert(id.into(), deadline);
                    }
                    if let Some(member) = batch
                        .members
                        .iter_mut()
                        .find(|member| member.job_id.as_deref() == Some(id))
                    {
                        member.state = crate::publisher::automation::MemberState::Pending;
                        member.message = if scope == FailureScope::TemporaryService {
                            "服务连接暂时中断，等待后在原任务上重新检测；恢复后继续本批。"
                        } else {
                            "临时读取失败，正在原任务上重试。"
                        }
                        .into();
                    }
                    if scope == FailureScope::TemporaryService {
                        batch.message = "正在等待服务恢复，保留原任务与后续清单。".into();
                    }
                    Ok(())
                })?;
                let mut event = Event::new("publisher", "task_retry");
                event.warning = true;
                event.correlation_id = Some(id.to_owned());
                event.data = json!({ "task_id": id, "batch_id": batch.id, "attempt": retries.saturating_add(1), "delay_ms": wait.as_millis() });
                event.failure(&error.code, None);
                emit(event);
                return Ok(());
            }
        }
        if continuous
            && matches!(
                error.code.as_str(),
                "download_rate_limited"
                    | "source_metadata_rate_limited"
                    | "source_image_rate_limited"
            )
        {
            self.store.mutate_automation(&batch.id, |batch| {
                batch.pause_for_blocker(
                    "来源服务持续限流，已保留当前任务。",
                    "请等待访问频率限制解除",
                );
                Ok(())
            })?;
            return Ok(());
        }
        if matches!(scope, FailureScope::Item | FailureScope::Temporary) {
            return Ok(());
        }
        // The upload finalizer records channel-wide blockers before dispatching another member.
        if scope == FailureScope::Upload || scope.pause_reason().is_some() {
            return Ok(());
        }
        if scope == FailureScope::Resource {
            if self.store.upload_locked(&job)?
                || !job.youtube_id.is_empty()
                || self.store.pipeline_has_ai(&job)?
            {
                return Ok(());
            }
            let replacements = batch
                .pipeline
                .as_ref()
                .map(|pipeline| {
                    pipeline
                        .attempts
                        .iter()
                        .filter(|attempt| attempt.slot == member.id)
                        .count()
                })
                .unwrap_or_default();
            let exhausted = batch.replacement_budget_exhausted(&member.id);
            for candidate in self.pipeline_candidates(&batch, &member)? {
                let (previous, input) = member.replacement_input(candidate)?;
                let draft = self.store.prepare_publication_profile(
                    input,
                    previous.profile.clone(),
                    previous.profile_revision,
                )?;
                match self
                    .store
                    .replace_pipeline_member(&batch.id, &member.id, candidate, draft, &error)
                {
                    Ok(()) => return Ok(()),
                    Err(conflict) if conflict.code == "resource_reserved" => continue,
                    Err(other) => return Err(other),
                }
            }
            let reason = if continuous && exhausted {
                "本频道来源检查预算已用完，保留缺额供下批处理。"
            } else if !continuous && replacements >= 2 {
                "已自动补选2次（共检查3条），均无法处理。本名额补选次数已用完，保留缺额供下批处理。"
            } else {
                "本批没有符合原选取范围的可用替补，保留缺额供下批处理。"
            };
            self.store.finish_pipeline_resource_failure(
                &batch.id,
                &member.id,
                id,
                &format!("{reason} {}", error.message),
            )?;
        } else {
            self.store.mutate_automation(&batch.id, |batch| {
                batch.state = crate::publisher::automation::AutomationState::Paused;
                batch.pause_manual_retry();
                batch.message = if scope == FailureScope::TemporaryService {
                    if batch.state == crate::publisher::automation::AutomationState::Ended {
                        format!("服务连接重试后仍未恢复，本批保持结束。连接恢复后可重新选择原失败任务重试。{}", error.message)
                    } else {
                        format!("服务连接重试后仍未恢复，本批已暂停。连接恢复后点击“继续原批次”，将接续所有剩余任务。{}", error.message)
                    }
                } else {
                    error.message.clone()
                };
                Ok(())
            })?;
        }
        Ok(())
    }
}
