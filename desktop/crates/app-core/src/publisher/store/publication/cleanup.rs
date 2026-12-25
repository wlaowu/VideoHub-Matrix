use super::*;

pub(in crate::publisher::store) fn migrate(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS publication_legacy_profiles(scope TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS publication_conversions(job_id TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL) STRICT;")?;
    let rows = db
        .prepare("SELECT scope,revision,body FROM publication_profiles")?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, u32>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    for (scope, revision, body) in rows {
        let mut profile: Option<PublicationProfile> = serde_json::from_str(&body)?;
        if let Some(profile) = &mut profile {
            if profile.text_policy.is_some() {
                continue;
            }
            db.execute(
                "INSERT OR IGNORE INTO publication_legacy_profiles VALUES(?1,?2,?3)",
                params![scope, revision, body],
            )?;
            profile.text_policy = Some(ResourceTextPolicy::AiSourceCleanupV1);
            profile.append_template = Some(
                profile.resource_mode != crate::publisher::SourceMode::SourceOriginal
                    && !profile.template.trim().is_empty(),
            );
            if !profile.resource_mode.is_channel_rules() {
                profile.ai_title = false;
                profile.ai_intro = false;
                profile.ai_tags = false;
                profile.fixed_tags.clear();
            }
            db.execute(
                "UPDATE publication_profiles SET revision=revision+1,body=?1 WHERE scope=?2",
                params![serde_json::to_string(&Some(profile))?, scope],
            )?;
        }
    }
    Ok(())
}

impl Workspace {
    pub(in crate::publisher) fn confirm_cleanup_publish(
        &self,
        id: &str,
        fingerprint: &str,
        visibility: crate::publisher::Visibility,
        audience: crate::publisher::Audience,
        rights: bool,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let upload_locked = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{id}"))?
            .is_some();
        let tx = data.connection.transaction()?;
        let mut job = self.read_job(&tx, id)?;
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            let settings = self.read_settings(&tx)?;
            if settings.bound_theater()? != job.theater {
                return Err(invalid("任务剧场与绑定频道不一致。"));
            }
            if job.audience != audience {
                return Err(invalid(
                    "发布时不能更改任务受众。旧任务请先确认采用绑定频道的儿童内容设置。",
                ));
            }
        }
        if !rights
            || audience == crate::publisher::Audience::Unknown
            || job.text_policy.is_none()
            || job.archived
            || job.state.busy()
            || !job.youtube_id.is_empty()
            || upload_locked
            || job.cleanup_approval.as_deref() != Some(fingerprint)
            || crate::publisher::publication::cleanup::job_fingerprint(&job)? != fingerprint
        {
            return Err(invalid("发布内容、频道或状态已变化，请重新准备并确认。"));
        }
        let binding = job
            .publication
            .as_ref()
            .ok_or_else(|| invalid("本次文字尚未确认。"))?;
        let draft = read_draft(&tx, &binding.draft_id)?;
        if draft.revision != binding.revision || draft.state != PublicationState::Ready {
            return Err(invalid("文字确认已失效。"));
        }
        job.visibility = visibility;
        job.audience = audience;
        job.rights = true;
        job.reviewed = true;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, id],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn cleanup_keyword_plan(
        &self,
        id: &str,
    ) -> Result<crate::publisher::source_metadata::SourceKeywordPlan> {
        let job = self.get(id)?;
        let draft = self
            .cleanup_draft_for_job(id)?
            .ok_or_else(|| invalid("请先准备本条文字。"))?;
        let mut source = job
            .source_metadata
            .clone()
            .ok_or_else(|| invalid("原资料尚未读取。"))?;
        if job.text_policy.is_none() || draft.cleanup.is_none() {
            return Err(invalid("请先完成统一文字清理。"));
        }
        source.tags = Some(draft.content.keywords.clone());
        source.keyword_plan(
            &job.channel_id,
            &format!(
                "{}{}",
                publication_guard(&job)?,
                crate::publisher::publication::cleanup::review_fingerprint(&draft)?
            ),
        )
    }

    pub(in crate::publisher) fn adjust_cleanup_keywords(
        &self,
        id: &str,
        fingerprint: &str,
    ) -> Result<PublicationDraft> {
        let job = self.get(id)?;
        if job.state.busy()
            || job.reviewed
            || job.archived
            || !job.youtube_id.is_empty()
            || self.upload_locked(&job)?
        {
            return Err(invalid("任务已锁定，请先核对当前状态。"));
        }
        let plan = self.cleanup_keyword_plan(id)?;
        if plan.fingerprint != fingerprint {
            return Err(invalid("文字或任务已变化，请重新预览关键词整理。"));
        }
        let draft = self
            .cleanup_draft_for_job(id)?
            .ok_or_else(|| invalid("清理草稿不存在。"))?;
        self.mutate_publication(&draft.id, draft.revision, |current| {
            current.content.keywords = plan.kept;
            current.cleanup_reviewed = None;
            if let Some(report) = &mut current.cleanup {
                report.needs_review = true;
            }
            current.state = PublicationState::Attention;
            current.message = "关键词已整理，请检查本次文字后采用。".into();
            Ok(())
        })
    }

    pub(in crate::publisher) fn cleanup_draft_for_job(
        &self,
        id: &str,
    ) -> Result<Option<PublicationDraft>> {
        let job = self.get(id)?;
        if let Some(binding) = &job.publication {
            let draft = self.publication_draft(&binding.draft_id)?;
            return Ok((draft.profile.material_mode == job.material_mode).then_some(draft));
        }
        Ok(None)
    }

    pub(in crate::publisher) fn cleanup_cached_request(
        &self,
        fingerprint: &str,
        current: &PublicationDraft,
    ) -> Result<Option<PublicationRequest>> {
        let data = self.lock()?;
        let owner = self.read_jobs(&data.connection)?.into_iter().find(|job| {
            job.publication
                .as_ref()
                .is_some_and(|binding| binding.draft_id == current.id)
        });
        let mut query = data.connection.prepare("SELECT r.body,d.body FROM publication_requests r JOIN publication_drafts d ON d.id=r.draft_id ORDER BY r.rowid DESC")?;
        let bodies = query
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for (body, draft) in bodies {
            let request: PublicationRequest = serde_json::from_str(&body)?;
            let draft: PublicationDraft = serde_json::from_str(&draft)?;
            let same_task = super::draft_fingerprint(
                &draft.profile,
                &draft.input,
                owner.as_ref().map(|job| job.id.as_str()),
            )? == draft.fingerprint;
            if same_task
                && request.fingerprint == fingerprint
                && request.complete
                && request.cleanup_result.is_some()
            {
                return Ok(Some(request));
            }
        }
        Ok(None)
    }

    pub(in crate::publisher) fn conversion_preview(&self, id: &str) -> Result<String> {
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        let upload_locked = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{id}"))?
            .is_some();
        validate_conversion(&data.connection, &job, upload_locked)?;
        publication_guard(&job)
    }

    pub(in crate::publisher) fn convert_cleanup(&self, id: &str, fingerprint: &str) -> Result<Job> {
        if self.conversion_preview(id)? != fingerprint {
            return Err(invalid("任务已变化，请重新预览转换范围。"));
        }
        let mut data = self.lock()?;
        let upload_locked = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{id}"))?
            .is_some();
        let tx = data.connection.transaction()?;
        let mut job = self.read_job(&tx, id)?;
        validate_conversion(&tx, &job, upload_locked)?;
        if publication_guard(&job)? != fingerprint {
            return Err(invalid("任务已变化，请重新核对。"));
        }
        tx.execute(
            "INSERT INTO publication_conversions VALUES(?1,?2)",
            params![id, serde_json::to_string(&job)?],
        )?;
        job.text_policy = Some(ResourceTextPolicy::AiSourceCleanupV1);
        job.cleanup_approval = None;
        job.publication = None;
        job.original_publication = None;
        job.publication_required = true;
        job.reviewed = false;
        job.message = "已采用统一AI文字清理，原文案与素材已保留，请显式准备并检查。".into();
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, id],
        )?;
        tx.commit()?;
        Ok(job)
    }

    pub(in crate::publisher) fn review_cleanup(
        &self,
        job_id: &str,
        draft_id: &str,
        revision: u32,
        fingerprint: &str,
    ) -> Result<Job> {
        use crate::publisher::rules::publish::{require_settled_generation, text_approval_valid};

        let mut data = self.lock()?;
        let upload_locked = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{job_id}"))?
            .is_some();
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut job = self.read_job(&tx, job_id)?;
        let binding = job
            .publication
            .as_ref()
            .ok_or_else(|| invalid("请先准备本条文字。"))?;
        let mut draft = read_draft(&tx, draft_id)?;
        if binding.draft_id != draft_id
            || draft.revision != revision
            || draft.fingerprint != fingerprint
            || binding.channel_id != job.channel_id
            || draft.input.channel_id != job.channel_id
            || binding.profile_revision != draft.profile_revision
            || job.text_policy.is_none()
            || job.text_policy != draft.input.text_policy
            || job.material_mode != draft.profile.material_mode
            || draft.input.source_metadata != job.source_metadata
        {
            return Err(invalid("处理结果已变化，请重新检查。"));
        }
        if job.archived
            || job.state.busy()
            || job.state == JobState::Done
            || !job.youtube_id.is_empty()
            || upload_locked
        {
            return Err(invalid("任务已锁定，请先核对当前状态。"));
        }
        let request = read_request(&tx, draft_id)?;
        require_settled_generation(
            &job,
            Some(&draft),
            request.as_ref().is_some_and(|r| r.pending()),
        )?;
        let current_content = job_content(&job);
        let legacy_manual = draft.description_state.is_none()
            && draft.profile.material_mode.is_none()
            && draft.cleanup.is_none()
            && draft.state == PublicationState::Attention
            && (draft.message.is_empty() || draft.message == MANUAL_EDIT_NOTICE);
        let manual = draft.description_state == Some(DescriptionState::Manual) || legacy_manual;
        // A material-mode job may already have user-supplied text before the first AI call.
        let ungenerated_material = draft.profile.material_mode.is_some()
            && draft.cleanup.is_none()
            && draft.state == PublicationState::Pending
            && request.is_none();
        let review_fingerprint =
            crate::publisher::publication::cleanup::review_fingerprint(&draft)?;
        let reviewed_draft = draft.cleanup_reviewed.as_deref() == Some(review_fingerprint.as_str());
        let text_approved = text_approval_valid(&job)?;
        let current_result = if manual {
            // Older clients could persist precisely one reviewed draft revision
            // without updating its task. Check its receipt and content before repair.
            let interrupted = draft.state == PublicationState::Ready
                && reviewed_draft
                && !text_approved
                && binding.revision.checked_add(1) == Some(revision);
            draft.state != PublicationState::Pending
                && draft.content == current_content
                && (binding.revision == revision || interrupted)
        } else if ungenerated_material {
            binding.revision == revision
        } else {
            draft.cleanup.is_some() && draft.state != PublicationState::Pending
        };
        if !current_result {
            return Err(invalid(
                "尚无可核对的当前文字，请先准备素材或显式保存手工编辑。",
            ));
        }
        let needs_review = manual
            || draft
                .cleanup
                .as_ref()
                .is_some_and(|report| report.needs_review);
        if job.reviewed && text_approved && (!needs_review || reviewed_draft) {
            return Err(invalid("当前文字已确认，任务已完成最终核对。"));
        }
        if manual || ungenerated_material {
            draft.content = current_content;
            draft.description_state = Some(DescriptionState::Manual);
            if Path::new(&job.cover_path).is_file() {
                draft.cover_path = Some(job.cover_path.clone());
            }
        }
        validate_content(&draft.content)?;
        draft.cleanup_reviewed = Some(crate::publisher::publication::cleanup::review_fingerprint(
            &draft,
        )?);
        draft.state = PublicationState::Ready;
        draft.message.clear();
        draft.revision += 1;
        apply_content(&mut job, &draft)?;
        write_draft(&tx, &draft)?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job_id],
        )?;
        tx.commit()?;
        Ok(job)
    }
}

fn validate_conversion(db: &Connection, job: &Job, upload_locked: bool) -> Result<()> {
    if job.resource.is_none()
        || job.text_policy.is_some()
        || job.state.busy()
        || job.archived
        || job.state == JobState::Done
        || !job.youtube_id.is_empty()
        || upload_locked
    {
        return Err(invalid("仅空闲且未绑定上传的历史资源任务可转换。"));
    }
    if let Some(draft) = super::paid_text::pending_owned_draft(db, job)? {
        super::ensure_replaceable_draft(db, &draft)?;
    }
    let source = job
        .resource
        .as_ref()
        .ok_or_else(|| invalid("缺少资源资料。"))?;
    let bodies = db.prepare("SELECT r.body FROM publication_requests r JOIN publication_drafts d ON d.id=r.draft_id WHERE d.source_id=?1 AND d.channel_id=?2 AND COALESCE(json_extract(d.body,'$.input.theater'),'zh')=?3")?
        .query_map(params![source.id,job.channel_id,job.theater.as_str()],|r| r.get::<_,String>(0))?
        .collect::<std::result::Result<Vec<_>,_>>()?;
    for body in bodies {
        if serde_json::from_str::<PublicationRequest>(&body)?.pending() {
            return Err(invalid("请先核对原AI未决请求，再转换处理规则。"));
        }
    }
    Ok(())
}
