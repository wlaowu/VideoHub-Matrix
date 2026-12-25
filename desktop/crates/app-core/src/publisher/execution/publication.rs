use super::*;
use crate::publisher::publication::*;

impl Execution {
    pub(in crate::publisher) fn resolve_paid_draft_text(
        &self,
        job: &Job,
        key: &str,
        retry: bool,
    ) -> Result<()> {
        self.store.resolve_draft_text(&job.id, key, retry)?;
        if !retry {
            return Ok(());
        }
        let current = self.store.get(&job.id)?;
        let binding = current
            .publication
            .as_ref()
            .ok_or_else(|| invalid("任务草稿已变化。"))?;
        let draft = self.store.publication_draft(&binding.draft_id)?;
        let request = self
            .store
            .publication_request(&draft.id)?
            .filter(|r| r.pending() && r.retry_reserved && r.key == key)
            .ok_or_else(|| invalid("原请求已处理，请刷新。"))?;
        let guard = super::super::store::publication_guard(&current)?;
        let reference =
            self.generation_reference(&draft, Some(&current), &self.publication_stop)?;
        let generated = deadline(
            &self.publication_stop,
            Duration::from_secs(600),
            ai_deadline_error(),
            |stop| {
                self.ai.generate_publication_text(
                    &self.store,
                    &draft.id,
                    true,
                    reference.as_deref(),
                    stop,
                    Some(&request.key),
                )
            },
        )?;
        let sent = self
            .store
            .publication_request(&draft.id)?
            .filter(|r| r.supersedes.as_deref() == Some(key) && !r.pending())
            .ok_or_else(|| invalid("原请求已处理，请刷新。"))?;
        self.store
            .apply_draft_result(&current.id, &generated, &guard, false, Some(&sent.key))?;
        Ok(())
    }

    pub(in crate::publisher) fn publication_command(
        self: &Arc<Self>,
        command: PublicationCommand,
    ) -> Result<PublicationReply> {
        match &command {
            PublicationCommand::ResolvePaid { job, .. }
            | PublicationCommand::PublishCleaned { job, .. }
            | PublicationCommand::UseOriginal { job }
            | PublicationCommand::UseVideoFrame { job }
            | PublicationCommand::UseCoverAsReference { job }
            | PublicationCommand::ReviewCleanup { job, .. }
            | PublicationCommand::Convert { job, .. }
            | PublicationCommand::Apply { job, .. }
            | PublicationCommand::ApplyKeywords { job, .. } => {
                self.store.require_manual_job(job)?
            }
            _ => {}
        }
        let mut reply = PublicationReply {
            paid_requests: Vec::new(),
            source_poster_available: None,
            cover_recovery_available: None,
            keyword_adjustment: None,
            conversion_fingerprint: None,
            generation_receipt: None,
            cover_generation_receipt: None,
            settings: self.store.publication_settings()?,
            draft: None,
            job: None,
            description: None,
        };
        match command {
            PublicationCommand::Read => {}
            PublicationCommand::PaidStatus { job } => {
                let job = self.store.get(&job)?;
                reply.paid_requests = self.store.pending_paid_task(&job)?;
                reply
                    .paid_requests
                    .extend(self.store.pending_paid_draft_text(&job)?);
                reply
                    .paid_requests
                    .extend(self.store.pending_paid_draft_cover(&job)?);
                for request in &mut reply.paid_requests {
                    self.store
                        .fill_ai_header_receipt(&request.key, &mut request.upstream_request_id);
                }
                if job.material_mode == Some(MaterialMode::AiRegenerate) {
                    let offer_recovery = |request: &GenerationRequest| {
                        request.abandoned
                            || request.state == RequestState::Failed
                            || request.outcome == Some(PaidOutcome::ReceivedLocalRuleRejected)
                    };
                    let draft_recovery = self
                        .store
                        .job_cover_draft(&job)?
                        .and_then(|draft| draft.cover_request)
                        .is_some_and(|request| offer_recovery(&request));
                    reply.cover_recovery_available = Some(
                        !usable_cover(&job.cover_path)
                            && reply.paid_requests.is_empty()
                            && (draft_recovery
                                || job.ai_requests.get("cover").is_some_and(offer_recovery)),
                    );
                    let output = self.store.settings()?.output_dir;
                    let original = job
                        .publication
                        .as_ref()
                        .filter(|binding| {
                            binding.draft_id.len() == 32
                                && binding.draft_id.bytes().all(|b| b.is_ascii_hexdigit())
                        })
                        .map(|binding| {
                            Path::new(&output)
                                .join("publication-reference")
                                .join(&binding.draft_id)
                                .join("source-poster.jpg")
                        });
                    let online = job
                        .resource
                        .as_ref()
                        .map(|r| r.thumbnail.as_str())
                        .into_iter()
                        .chain(
                            job.source_metadata
                                .as_ref()
                                .and_then(|m| m.thumbnail.as_deref()),
                        )
                        .any(|value| {
                            url::Url::parse(value).is_ok_and(|url| {
                                url.scheme() == "https"
                                    && url.username().is_empty()
                                    && url.password().is_none()
                                    && url.port().is_none()
                                    && crate::publisher::youtube_thumbnail_host(url.host_str())
                            })
                        });
                    reply.source_poster_available = Some(
                        super::source_cover::material_reference_path(
                            original.as_deref(),
                            Some(&job),
                        )
                        .is_some()
                            || (self
                                .store
                                .owner()
                                .is_some_and(platform_account::valid_youtube_owner)
                                && (usable_cover(&job.source_cover_path)
                                    || (online && job.error_code != "source_material_missing"))),
                    );
                }
            }
            PublicationCommand::BatchResolvePaid {
                batch,
                revision,
                member,
                job,
                target,
                key,
                retry,
            } => {
                reply.job = Some(self.with_publication_work(|| {
                    self.store
                        .with_batch_paid_decision(&batch, revision, &member, &job, || {
                            self.resolve_job_request(&job, target, &key, retry)
                        })
                })?);
            }
            PublicationCommand::ResolvePaid {
                job,
                target,
                key,
                retry,
            } => {
                reply.job = Some(self.with_publication_work(|| {
                    self.resolve_job_request(&job, target, &key, retry)
                })?);
            }
            PublicationCommand::PublishCleaned {
                job,
                fingerprint,
                visibility,
                audience,
                rights,
            } => {
                self.resource_authority()?;
                self.with_publication_work(|| {
                    self.store.confirm_cleanup_publish(
                        &job,
                        &fingerprint,
                        visibility,
                        audience,
                        rights,
                    )
                })?;
                self.submit(
                    vec![job.clone()],
                    Submission::Single(Action::ResourcePublish),
                )?;
                reply.job = Some(self.store.get(&job)?);
            }
            PublicationCommand::Inspect { job } => {
                reply.draft = self.store.cleanup_draft_for_job(&job)?;
                if let Some(draft) = &reply.draft
                    && let Some(request) = self.store.publication_request(&draft.id)?
                    && let Some(record) = self.store.billing_request(&request.key)?
                {
                    reply.generation_receipt = record.receipt;
                }
                if let Some(request) = reply
                    .draft
                    .as_ref()
                    .and_then(|draft| draft.cover_request.as_ref())
                    && let Some(record) = self.store.billing_request(&request.key)?
                {
                    reply.cover_generation_receipt = record.receipt;
                }
            }
            PublicationCommand::UseOriginal { job } => {
                self.require_legacy_material_mode()?;
                reply.job = Some(self.with_publication_work(|| {
                    self.apply_original_materials(&job, &self.publication_stop)
                })?);
            }
            PublicationCommand::UseVideoFrame { job } => {
                self.require_legacy_material_mode()?;
                reply.job = Some(self.with_publication_work(|| {
                    let job = self.store.get(&job)?;
                    self.check_original_task_editable(&job)?;
                    self.capture_video_cover(&job, true, &self.publication_stop)
                })?);
            }
            PublicationCommand::UseCoverAsReference { job } => {
                reply.job = Some(self.with_publication_work(|| {
                    let job = self.store.get(&job)?;
                    self.check_original_task_editable(&job)?;
                    if job.material_mode != Some(MaterialMode::AiRegenerate)
                        || !Path::new(&job.cover_path).is_file()
                    {
                        return Err(invalid("请在 AI 重新生成模式下选择已就绪的发布封面。"));
                    }
                    let reference = self
                        .store
                        .folder(&job.id)?
                        .join(format!("reference-from-cover-{}.jpg", new_id()));
                    self.media.import_image(
                        Path::new(&job.cover_path),
                        &reference,
                        ImageKind::Reference,
                    )?;
                    self.store.register_generated_file(
                        &job.id,
                        &reference,
                        &self.publication_stop,
                    )?;
                    self.store.update(&job.id, |current| {
                        if current.material_mode != job.material_mode
                            || current.cover_path != job.cover_path
                            || current.reference_path != job.reference_path
                        {
                            return Err(invalid("任务素材已变化，请重新核对。"));
                        }
                        current.reference_path = compatibility::stored_path(&reference);
                        current.clear_source_poster_failure("参考图已就绪，可继续准备发布素材。");
                        Ok(())
                    })
                })?);
            }
            PublicationCommand::ReviewCleanup {
                job,
                draft,
                revision,
                fingerprint,
            } => {
                reply.job = Some(self.with_publication_work(|| {
                    self.store
                        .review_cleanup(&job, &draft, revision, &fingerprint)
                })?);
            }
            PublicationCommand::PreviewConversion { job } => {
                reply.conversion_fingerprint = Some(self.store.conversion_preview(&job)?);
            }
            PublicationCommand::Convert { job, fingerprint } => {
                reply.job =
                    Some(self.with_publication_work(|| {
                        self.store.convert_cleanup(&job, &fingerprint)
                    })?);
            }
            PublicationCommand::Cancel => {
                self.publication_stop.store(true, Ordering::SeqCst);
            }
            PublicationCommand::Save {
                scope,
                revision,
                profile,
            } => {
                let save = || {
                    self.store
                        .save_publication_profile(&scope, revision, profile)
                };
                if self
                    .store
                    .owner()
                    .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
                {
                    self.with_publication_work(|| {
                        if self.store.automation_batch()?.is_some_and(|batch| {
                            !matches!(
                                batch.state,
                                super::super::automation::AutomationState::Completed
                                    | super::super::automation::AutomationState::Ended
                            )
                        }) {
                            return Err(invalid("请先结束当前批次，再修改频道配置。"));
                        }
                        save()
                    })?;
                } else {
                    save()?;
                }
                reply.settings = self.store.publication_settings()?;
            }
            PublicationCommand::Preview { input, profile } => {
                let content = build(&input, &profile, None)?;
                reply.description = Some(render(&content));
                reply.draft = Some(PublicationDraft {
                    cover_badge: None,
                    overlay_text: None,
                    cover_path: None,
                    poster_reference: None,
                    cover_request: None,
                    cover_prompt: None,
                    description_state: None,
                    cleanup: None,
                    cleanup_reviewed: None,

                    id: String::new(),
                    revision: 0,
                    fingerprint: String::new(),
                    profile_revision: 0,
                    state: if profile.needs_ai(&input) {
                        PublicationState::Pending
                    } else {
                        PublicationState::Ready
                    },
                    profile,
                    input: *input,
                    content,
                    message: String::new(),
                });
            }
            PublicationCommand::Render { mut content } => {
                content.hashtags = normalize_tags(&content.hashtags)?;
                validate_content(&content)?;
                reply.description = Some(render(&content));
            }
            PublicationCommand::Apply { job, regenerate } => {
                let result = self.with_publication_work(|| {
                    self.apply_job_publication(&job, regenerate, false, &self.publication_stop)
                })?;
                reply.description = Some(render(&job_content(&result)));
                reply.job = Some(result);
            }
            PublicationCommand::PreviewKeywords { job } => {
                let job = self.store.get(&job)?;
                if job.text_policy.is_some() {
                    reply.keyword_adjustment = Some(self.store.cleanup_keyword_plan(&job.id)?);
                    return Ok(reply);
                }
                if job.source_mode.unwrap_or_default().is_channel_rules() || job.resource.is_none()
                {
                    return Err(invalid("关键词整理适用于已读取原资料的资源任务。"));
                }
                let source = job
                    .source_metadata
                    .as_ref()
                    .ok_or_else(|| invalid("请先读取原视频资料。"))?;
                reply.keyword_adjustment = Some(source.keyword_plan(
                    &job.channel_id,
                    &super::super::store::publication_guard(&job)?,
                )?);
            }
            PublicationCommand::ApplyKeywords {
                job,
                regenerate,
                fingerprint,
            } => {
                if self.store.get(&job)?.text_policy.is_some() {
                    reply.draft = Some(self.with_publication_work(|| {
                        self.store.adjust_cleanup_keywords(&job, &fingerprint)
                    })?);
                    return Ok(reply);
                }
                let result = self.with_publication_work(|| {
                    let current = self.store.get(&job)?;
                    if current.source_mode.unwrap_or_default().is_channel_rules()
                        || current.resource.is_none()
                    {
                        return Err(invalid("当前任务处理方式已变化，请重新核对。"));
                    }
                    let source = current
                        .source_metadata
                        .as_ref()
                        .ok_or_else(|| invalid("请先读取原视频资料。"))?;
                    let plan = source.keyword_plan(
                        &current.channel_id,
                        &super::super::store::publication_guard(&current)?,
                    )?;
                    if plan.fingerprint != fingerprint {
                        return Err(Error::business(
                            "source_keywords_changed",
                            "任务或原资料已变化，请关闭弹框并重新预览关键词整理结果。",
                        ));
                    }
                    self.apply_job_publication_approved(
                        &job,
                        regenerate,
                        false,
                        &self.publication_stop,
                        Some(plan.approval),
                    )
                })?;
                reply.description = Some(render(&job_content(&result)));
                reply.job = Some(result);
            }
            PublicationCommand::BatchCleanupReview {
                batch,
                revision,
                member,
                fingerprint,
            } => {
                self.resource_authority()?;
                reply.draft = Some(self.with_publication_work(|| {
                    let now = self.store.resource_time()?.unwrap_or(f64::MAX);
                    let current = self
                        .store
                        .automation_batch()?
                        .filter(|b| {
                            b.id == batch
                                && b.revision == revision
                                && b.state == super::super::automation::AutomationState::Preview
                                && b.expires_at > now
                        })
                        .ok_or_else(|| invalid("清单已变化或到期。"))?;
                    let previous = current
                        .members
                        .iter()
                        .find(|m| m.id == member && !m.publication_confirmed && m.job_id.is_none())
                        .and_then(|m| m.publication.as_ref())
                        .ok_or_else(|| invalid("本条文案不可修改。"))?;
                    if previous.fingerprint != fingerprint
                        || (previous.cleanup.is_none() && previous.profile.material_mode.is_none())
                    {
                        return Err(invalid("清理结果已变化，请重新核对。"));
                    }
                    if previous.profile.material_mode.is_some()
                        && (self
                            .store
                            .publication_request(&previous.id)?
                            .is_some_and(|request| request.pending())
                            || previous.cover_request.as_ref().is_some_and(|request| {
                                matches!(
                                    request.state,
                                    crate::publisher::RequestState::Pending
                                        | crate::publisher::RequestState::Received
                                )
                            }))
                    {
                        return Err(invalid("原请求尚未核对，请先沿原编号恢复。"));
                    }
                    let draft =
                        self.store
                            .mutate_publication(&previous.id, previous.revision, |d| {
                                validate_content(&d.content)?;
                                if d.cleanup.is_none() {
                                    d.description_state = Some(DescriptionState::Manual);
                                }
                                d.cleanup_reviewed = Some(
                                    super::super::publication::cleanup::review_fingerprint(d)?,
                                );
                                d.state = PublicationState::Ready;
                                d.message.clear();
                                Ok(())
                            })?;
                    self.store.mutate_automation(&batch, |b| {
                        if b.revision != revision {
                            return Err(invalid("批次已变化。"));
                        }
                        let m = b
                            .members
                            .iter_mut()
                            .find(|m| m.id == member)
                            .ok_or_else(|| invalid("成员不存在。"))?;
                        m.publication = Some(draft.clone());
                        m.state = super::super::automation::MemberState::Pending;
                        m.message.clear();
                        b.digest = super::super::automation::digest(b)?;
                        Ok(())
                    })?;
                    Ok(draft)
                })?);
            }
            PublicationCommand::BatchReview { batch, revision } => {
                self.resource_authority()?;
                self.with_publication_work(|| {
                    self.store.review_publication_batch(&batch, revision)
                })?;
            }
            PublicationCommand::BatchGenerate {
                batch,
                revision,
                member,
            } => {
                reply.draft = Some(self.with_publication_work(|| {
                    self.generate_batch_publication(
                        &batch,
                        revision,
                        &member,
                        true,
                        &self.publication_stop,
                    )
                })?);
            }
            PublicationCommand::BatchEvidence {
                batch,
                revision,
                member,
                facts,
            } => {
                let updated = self.with_publication_work(|| {
                    self.store
                        .edit_publication_evidence(&batch, revision, &member, facts)
                })?;
                reply.draft = updated
                    .members
                    .into_iter()
                    .find(|m| m.id == member)
                    .and_then(|m| m.publication);
            }
            PublicationCommand::BatchEdit {
                batch,
                revision,
                member,
                mut content,
            } => {
                content.hashtags = normalize_tags(&content.hashtags)?;
                validate_content(&content)?;
                let updated = self.with_publication_work(|| {
                    self.store
                        .edit_publication_member(&batch, revision, &member, content)
                })?;
                reply.draft = updated
                    .members
                    .into_iter()
                    .find(|m| m.id == member)
                    .and_then(|m| m.publication);
            }
        }
        Ok(reply)
    }
    fn resolve_job_request(
        &self,
        id: &str,
        target: PaidTarget,
        key: &str,
        retry: bool,
    ) -> Result<Job> {
        let job = self.store.get(id)?;
        self.check_original_task_editable(&job)?;
        match target {
            PaidTarget::DraftText => self.resolve_paid_draft_text(&job, key, retry)?,
            PaidTarget::DraftCover => self.resolve_paid_draft_cover(&job, key, retry)?,
            PaidTarget::TaskText | PaidTarget::TaskCover => {
                self.resolve_paid_task(&job, target, key, retry)?
            }
        }
        self.store.get(id)
    }

    pub(in crate::publisher) fn with_publication_work<T>(
        &self,
        call: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        {
            let _driver = self
                .driver
                .lock()
                .map_err(|e| Error::internal("publication driver", e))?;
            if self.busy()? || self.publication_work.swap(true, Ordering::SeqCst) {
                return Err(invalid("请先等待当前处理安全停止。"));
            }
            self.publication_stop.store(false, Ordering::SeqCst);
        }
        let _work = PublicationWork(&self.publication_work);
        call()
    }
    pub(super) fn with_publication_for_manual(
        &self,
        id: &str,
        genre: &super::super::resource_library::ResourceGenre,
    ) -> Result<Job> {
        self.with_publication_work(|| {
            let job = self.store.get(id)?;
            let mut input = self.store.publication_input(&job)?;
            input.genre = Some(genre.clone());
            // Adding a manual task only stages the source and effective configuration.
            // Applying even rule-only content is an explicit editor operation.
            if job.material_mode.is_some() {
                self.store.prepare_job_publication(&job, input)?;
            } else {
                self.store.prepare_publication(input)?;
            }
            check_stop(&self.publication_stop)?;
            self.store.get(id)
        })
    }
    pub(super) fn check_original_task_editable(&self, job: &Job) -> Result<()> {
        if job.demo
            || job.archived
            || job.state.busy()
            || job.state == JobState::Done
            || !job.youtube_id.is_empty()
            || self.store.upload_locked(job)?
        {
            return Err(invalid("任务正在处理或已绑定上传，暂时不能修改素材。"));
        }
        Ok(())
    }
    fn require_legacy_material_mode(&self) -> Result<()> {
        if self
            .store
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            return Err(invalid(
                "当前工作区仅使用资源库与 AI 素材，请在任务中生成或导入封面。",
            ));
        }
        Ok(())
    }

    fn apply_original_materials(&self, id: &str, stop: &AtomicBool) -> Result<Job> {
        let job = self.store.get(id)?;
        self.check_original_task_editable(&job)?;
        if job.reviewed || job.material_mode.is_none() {
            return Err(invalid("请先取消人工检查并确认本任务支持沿用原素材。"));
        }
        let job = if job.source_metadata.is_none() {
            self.ensure_source_metadata(id, false, stop)?
        } else {
            job
        };
        let job = if job.material_mode == Some(MaterialMode::AiRegenerate) {
            if self.store.pipeline_member(id)?.is_some() {
                return Err(invalid("批次任务沿用确认时的素材模式，请先在原批次恢复。"));
            }
            // Use the same edit guard as the editor, including unresolved paid requests.
            self.store.edit(
                id,
                JobEdit {
                    material_mode: Some(MaterialMode::ReuseSource),
                    ..JobEdit::default()
                },
            )?
        } else {
            job
        };
        let guard = super::super::store::publication_guard(&job)?;
        let input = self.store.publication_input(&job)?;
        let draft = self.store.prepare_job_publication(&job, input)?;
        let content =
            crate::publisher::publication::materials::compose(&draft.input, &draft.profile, None)?;
        validate_content(&content)?;
        check_stop(stop)?;
        let draft = self
            .store
            .mutate_publication(&draft.id, draft.revision, |current| {
                current.content = content;
                current.state = PublicationState::Ready;
                current.description_state = Some(DescriptionState::Manual);
                current.cleanup = None;
                current.cleanup_reviewed = Some(cleanup::review_fingerprint(current)?);
                current.message = "已保留原简介并套用频道模板，请核对后上传。".into();
                Ok(())
            })?;
        let job = self.store.apply_publication(id, &draft, &guard, false)?;
        let cover_ready = match self.capture_video_cover(&job, false, stop) {
            Ok(_) => true,
            Err(error) if error.code == super::source_cover::COVER_MISSING => false,
            Err(error) => return Err(error),
        };
        self.store.update(id, |job| {
            let message = if cover_ready {
                "已采用原文案，请核对文案和封面后上传。"
            } else {
                "已采用原文案。请下载视频后从视频取帧，或导入本地封面，再核对上传。"
            };
            job.clear_source_poster_failure(message);
            if job.state != JobState::Error {
                job.message = message.into();
            }
            Ok(())
        })
    }
    pub(super) fn apply_job_publication(
        &self,
        id: &str,
        regenerate: bool,
        worker: bool,
        stop: &AtomicBool,
    ) -> Result<Job> {
        self.apply_job_publication_approved(id, regenerate, worker, stop, None)
    }
    fn apply_job_publication_approved(
        &self,
        id: &str,
        regenerate: bool,
        worker: bool,
        stop: &AtomicBool,
        approval: Option<String>,
    ) -> Result<Job> {
        let job = self.store.get(id)?;
        let job = if job.text_policy.is_some()
            || !job.source_mode.unwrap_or_default().is_channel_rules()
        {
            if job.reviewed && self.store.pipeline_member(id)?.is_none() {
                return Err(invalid("请先取消人工检查并保存，再更新原资料。"));
            }
            let reread_manual_source = regenerate
                && job.source_download_mismatch
                && self
                    .store
                    .owner()
                    .is_some_and(platform_account::valid_youtube_owner);
            if reread_manual_source
                && (!self.store.pending_paid_task(&job)?.is_empty()
                    || self.store.pending_paid_draft_text(&job)?.is_some()
                    || self.store.pending_paid_draft_cover(&job)?.is_some())
            {
                return Err(Error::business(
                    "ai_request_pending",
                    "请先核对原生成请求，再重新读取原资料。",
                ));
            }
            if approval.is_none()
                && (reread_manual_source
                    || (regenerate && job.material_mode.is_none())
                    || job.source_metadata.is_none())
            {
                self.ensure_source_metadata(id, regenerate, stop)?
            } else {
                job
            }
        } else {
            job
        };
        let guard = super::super::store::publication_guard(&job)?;
        let mut input = self.store.publication_input(&job)?;
        if let Some(approval) = approval {
            input.source_keywords_approval = Some(approval);
        }
        let draft = self.store.prepare_job_publication(&job, input)?;
        if !draft.profile.resource_mode.is_channel_rules() {
            build(&draft.input, &draft.profile, None)?;
        }
        let reference = self.generation_reference(&draft, Some(&job), stop)?;
        let mut draft = if draft.profile.needs_ai(&draft.input) {
            deadline(
                stop,
                Duration::from_secs(600),
                ai_deadline_error(),
                |stop| {
                    self.ai.generate_publication_with_reference(
                        &self.store,
                        &draft.id,
                        regenerate,
                        reference.as_deref(),
                        stop,
                    )
                },
            )?
        } else {
            draft
        };
        if worker
            && job.action == Some(Action::Text)
            && job.material_mode == Some(crate::publisher::MaterialMode::AiRegenerate)
            && Path::new(&job.cover_path).is_file()
        {
            draft = self
                .store
                .mutate_publication(&draft.id, draft.revision, |current| {
                    current.cover_path = Some(job.cover_path.clone());
                    Ok(())
                })?;
        }
        check_stop(stop)?;
        let job = self.store.apply_publication(id, &draft, &guard, worker)?;
        if job.material_mode == Some(crate::publisher::MaterialMode::AiRegenerate) {
            let path = self
                .store
                .publication_reference_folder(&draft.id)?
                .join("source-poster.jpg");
            self.store.update(id, |job| {
                if path.is_file() && job.source_cover_path.is_empty() {
                    job.source_cover_path = compatibility::stored_path(&path);
                }
                Ok(())
            })?;
            if !worker {
                let current = self.store.get(id)?;
                if !usable_cover(&current.cover_path) {
                    self.ai.material_cover(
                        &self.store,
                        &draft,
                        Some(&current),
                        self.media.as_ref(),
                        reference.as_deref().unwrap_or_default(),
                        CoverIntent::Restore,
                        stop,
                    )?;
                }
            }
        }
        if worker && draft.input.text_policy.is_some() && draft.state != PublicationState::Ready {
            return Err(invalid(
                "文字处理已返回，存在需要人工核对的内容，请检查后继续。",
            ));
        }
        self.store.get(id)
    }
    pub(super) fn generate_batch_publication(
        &self,
        id: &str,
        revision: u64,
        member_id: &str,
        regenerate: bool,
        stop: &AtomicBool,
    ) -> Result<PublicationDraft> {
        let batch = self
            .store
            .automation_batch()?
            .filter(|b| b.id == id)
            .ok_or_else(|| invalid("当前清单不存在。"))?;
        if batch.revision != revision
            || batch.state != super::super::automation::AutomationState::Preview
            || batch.expires_at <= self.store.resource_time()?.unwrap_or(f64::MAX)
        {
            return Err(invalid("清单已变化或到期，请重新准备。"));
        }
        let member = batch
            .members
            .iter()
            .find(|m| m.id == member_id)
            .ok_or_else(|| invalid("清单成员不存在。"))?;
        if member.publication_confirmed || member.job_id.is_some() {
            return Err(invalid("本条文案已确认，请保留原发布资料。"));
        }
        let previous = member
            .publication
            .as_ref()
            .ok_or_else(|| invalid("请先配置该频道发布文案并重新准备。"))?;
        let mut draft = previous.clone();
        let result = (|| {
            if (previous.profile.text_policy.is_some()
                || !previous.profile.resource_mode.is_channel_rules())
                && (previous.input.source_metadata.is_none()
                    || (regenerate && previous.profile.material_mode.is_none()))
            {
                let metadata = self.read_preview_metadata(&member.resource.url, stop)?;
                let mut input = previous.input.clone();
                if input
                    .source_metadata
                    .as_ref()
                    .map(|source| source.fingerprint())
                    .transpose()?
                    != Some(metadata.fingerprint()?)
                {
                    input.source_metadata = Some(metadata);
                }
                draft = self.store.prepare_publication_profile(
                    input,
                    previous.profile.clone(),
                    previous.profile_revision,
                )?;
            }
            let raw_validation = if draft.profile.resource_mode.is_channel_rules() {
                Ok(())
            } else {
                build(&draft.input, &draft.profile, None).map(|_| ())
            };
            let reference = self.generation_reference(&draft, None, stop)?;
            // A failed or interrupted image step must keep the already-paid text result.
            let regenerate = regenerate
                && !(draft.profile.material_mode.is_some()
                    && draft.cleanup.is_some()
                    && draft.cover_request.is_some()
                    && draft
                        .cover_path
                        .as_deref()
                        .is_none_or(|path| !Path::new(path).is_file()));
            let result = if let Err(error) = raw_validation {
                Err(error)
            } else if draft.profile.needs_ai(&draft.input) {
                deadline(
                    stop,
                    Duration::from_secs(600),
                    ai_deadline_error(),
                    |stop| {
                        self.ai.generate_publication_with_reference(
                            &self.store,
                            &draft.id,
                            regenerate,
                            reference.as_deref(),
                            stop,
                        )
                    },
                )
            } else if draft.state == PublicationState::Ready {
                Ok(draft.clone())
            } else {
                Err(invalid(&draft.message))
            };
            result.and_then(|draft| {
                if draft.profile.material_mode == Some(MaterialMode::AiRegenerate) {
                    self.ai.generate_material_cover(
                        &self.store,
                        &draft.id,
                        self.media.as_ref(),
                        reference.as_deref().unwrap_or_default(),
                        stop,
                    )
                } else {
                    Ok(draft)
                }
            })
        })();
        let mut latest = self.store.publication_draft(&draft.id)?;
        if let Err(error) = &result
            && error.code != "cancelled"
            && latest.state != PublicationState::Unknown
        {
            // Preflight errors can happen before AI persists a request or a failure state.
            // Keep accepted/unknown requests and paid results intact for their original retry.
            latest = self
                .store
                .mutate_publication(&latest.id, latest.revision, |current| {
                    current.state = PublicationState::Attention;
                    current.message = error.message.clone();
                    Ok(())
                })?;
        }
        let at = self.store.resource_time()?.unwrap_or(f64::MAX);
        self.store.mutate_automation(id, |current| {
            if current.state != super::super::automation::AutomationState::Preview
                || current.expires_at <= at
            {
                return Err(invalid("清单已到期，生成记录已保留，请重新准备。"));
            }
            let member = current
                .members
                .iter_mut()
                .find(|m| m.id == member_id)
                .ok_or_else(|| invalid("清单成员已变化。"))?;
            if member
                .publication
                .as_ref()
                .is_none_or(|p| p.id != previous.id || p.revision != previous.revision)
            {
                return Err(invalid("文案已被编辑，请重新核对生成记录。"));
            }
            member.publication = Some(latest.clone());
            member.state = if latest.state == PublicationState::Ready {
                super::super::automation::MemberState::Pending
            } else {
                super::super::automation::MemberState::Attention
            };
            member.message = latest.message.clone();
            current.digest = super::super::automation::digest(current)?;
            Ok(())
        })?;
        result.map(|_| latest)
    }

    fn generation_reference(
        &self,
        draft: &PublicationDraft,
        job: Option<&Job>,
        stop: &AtomicBool,
    ) -> Result<Option<Vec<u8>>> {
        use crate::publisher::ai::image;
        if draft.profile.material_mode != Some(MaterialMode::AiRegenerate) {
            return Ok(None);
        }
        if image::uses_reference(&self.store, AiRole::Image)? {
            // An already accepted cover can be resumed without recovering the source poster.
            if let Some(request) = &draft.cover_request
                && draft.cleanup.is_some()
                && image::has_url(&self.store, &request.key)?
            {
                return Ok(None);
            }
            return self.publication_reference(draft, job, stop);
        }
        if !image::uses_reference(&self.store, AiRole::Text)? {
            return Ok(None);
        }
        match self.publication_reference(draft, job, stop) {
            Ok(reference) => Ok(reference),
            Err(error) if error.code == "cancelled" => Err(error),
            Err(_) => {
                check_stop(stop)?;
                Ok(None)
            }
        }
    }

    pub(super) fn publication_reference(
        &self,
        draft: &PublicationDraft,
        job: Option<&Job>,
        stop: &AtomicBool,
    ) -> Result<Option<Vec<u8>>> {
        if draft.profile.material_mode != Some(crate::publisher::MaterialMode::AiRegenerate) {
            return Ok(None);
        }
        let folder = self.store.publication_reference_folder(&draft.id)?;
        let path = folder.join("source-poster.jpg");
        if let Some(reference) = super::source_cover::material_reference_path(Some(&path), job) {
            return self.media.ai_reference(reference).map(Some);
        }
        if let Some(job) = job.filter(|job| usable_cover(&job.source_cover_path))
            && self
                .store
                .owner()
                .is_some_and(platform_account::valid_youtube_owner)
        {
            return self
                .media
                .ai_reference(Path::new(&job.source_cover_path))
                .map(Some);
        }
        let primary = draft
            .input
            .source_metadata
            .as_ref()
            .filter(|source| source.source_id == draft.input.source_id)
            .and_then(|source| source.thumbnail.as_deref());
        let catalog = job
            .and_then(|job| job.resource.as_ref())
            .filter(|r| r.id == draft.input.source_id)
            .map(|r| r.thumbnail.as_str());
        // Older drafts may already use cover.jpg in this directory as their final artwork.
        let staging = tempfile::tempdir_in(&folder)?;
        let downloaded = super::source_cover::download_source_poster(
            self.media.as_ref(),
            &draft.input.source_id,
            primary,
            catalog,
            staging.path(),
            &DownloadOptions::from_settings(&self.store.settings()?),
            stop,
        )?;
        let converted = tempfile::Builder::new()
            .suffix(".jpg")
            .tempfile_in(staging.path())?
            .into_temp_path();
        self.media
            .import_image(&downloaded, &converted, ImageKind::Reference)?;
        check_stop(stop)?;
        if let Err(e) = converted.persist_noclobber(&path) {
            if e.error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(e.error.into());
            }
            if !path.metadata().is_ok_and(|m| m.is_file() && m.len() > 0) {
                return Err(Error::business(
                    "source_material_missing",
                    "原海报不可用，请补充原始参考图。",
                ));
            }
        }
        self.media.ai_reference(&path).map(Some)
    }
    pub(super) fn install_material_cover(
        &self,
        id: &str,
        draft: &PublicationDraft,
        stop: &AtomicBool,
    ) -> Result<()> {
        let Some(source) = &draft.cover_path else {
            return Ok(());
        };
        let job = self.store.get(id)?;
        if usable_cover(&job.cover_path) || !usable_cover(source) {
            return Ok(());
        }
        check_stop(stop)?;
        self.store.restore_draft_cover(&job, draft)?;
        Ok(())
    }
}

struct PublicationWork<'a>(&'a AtomicBool);
impl Drop for PublicationWork<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
