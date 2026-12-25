use super::*;
use crate::publisher::{
    Action, PublishTarget, Stage, TaskPublishGuard, TaskPublishPreview, UploadSession,
    ai::publication::material_cover::usable_cover,
    automation::validate_bound_target,
    compatibility::digest,
    publication::job_content,
    rules::publish::{project_confirmation, require_settled_generation, text_approval_valid},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::io::Read;

const COVER_LIMIT: u64 = 2 * 1024 * 1024;

fn changed() -> Error {
    Error::business(
        "publish_preview_changed",
        "成品、发布设置或任务状态已变化，请重新预览。",
    )
}

fn cover_bytes(job: &Job) -> Result<Option<Vec<u8>>> {
    if job.remote_publish_only() {
        return Ok(None);
    }
    let invalid = || {
        Error::business(
            "publish_cover_invalid",
            "发布封面不可用，请准备不超过 2 MB 的图片。",
        )
    };
    let file = fs::File::open(&job.cover_path).map_err(|_| invalid())?;
    let meta = file.metadata()?;
    if !meta.is_file() || !(1..=COVER_LIMIT).contains(&meta.len()) {
        return Err(invalid());
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(COVER_LIMIT + 1).read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() as u64 != meta.len() {
        return Err(invalid());
    }
    Ok(Some(bytes))
}

fn cover_data_url(bytes: &[u8]) -> String {
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        "image/jpeg"
    };
    format!("data:{mime};base64,{}", STANDARD.encode(bytes))
}

struct Candidate {
    approved: Job,
    guard: TaskPublishGuard,
    cover: Option<Vec<u8>>,
}

impl Workspace {
    pub(in crate::publisher) fn enqueue_manual_publish(
        &self,
        ids: &[String],
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<Vec<(String, Action)>> {
        let data = self.lock()?;
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let plan = self.plan_manual_publish(&data, &tx, ids, scope)?;
        check_scope()?;
        tx.commit()?;
        Ok(plan)
    }

    pub(in crate::publisher) fn enqueue_new_resource(
        &self,
        job: Job,
        genre: crate::publisher::resource_library::ResourceGenre,
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<(String, Action)> {
        let data = self.lock()?;
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let config = self.automation_config_in(&tx, false)?;
        if !config.channels.iter().any(|ch| {
            ch.channel_id == job.channel_id
                && ch.account_id == job.google_account_id
                && ch.visibility == job.visibility
                && ch.audience == job.audience
                && ch.theater == job.theater
        }) {
            return Err(changed());
        }
        let (job, created) = self.insert_job(&tx, job, None, false, Some(genre))?;
        if !created {
            return Err(Error::business(
                "resource_reserved",
                "该片源已关联任务，请刷新并查看原任务。",
            ));
        }
        let entry = self
            .plan_manual_publish(&data, &tx, std::slice::from_ref(&job.id), scope)?
            .pop()
            .ok_or_else(changed)?;
        check_scope()?;
        tx.commit()?;
        Ok(entry)
    }

    fn plan_manual_publish(
        &self,
        data: &Data,
        tx: &Connection,
        ids: &[String],
        scope: &str,
    ) -> Result<Vec<(String, Action)>> {
        let settings = self.read_settings(tx)?;
        let secrets = self.secret_map(data)?;
        let mut plan = Vec::with_capacity(ids.len());
        for id in ids {
            let mut job = self.read_job(tx, id)?;
            automation::ownership::require_manual(tx, &job)?;
            if job.archived
                || job.demo
                || job.state.busy()
                || job.stage == Stage::Complete
                || job.state == JobState::Done
            {
                return Err(Error::business(
                    "job_unavailable",
                    "该任务已归档、正在执行或无法再次发布。",
                ));
            }
            let draft = publication::pending_owned_draft(tx, &job)?;
            let text_pending = match &draft {
                Some(draft) => publication::read_request(tx, &draft.id)?
                    .is_some_and(|request| request.pending()),
                None => false,
            };
            require_settled_generation(&job, draft.as_ref(), text_pending)?;
            let checkpoint: Option<UploadSession> = secrets
                .get(&format!("upload_{id}"))
                .cloned()
                .map(serde_json::from_value)
                .transpose()?;
            let locked = checkpoint.is_some() || !job.youtube_id.is_empty();
            let legacy_source_title = job
                .resource
                .as_ref()
                .is_some_and(|source| job.title.trim() == source.title.trim());
            let ready = Path::new(&job.video_path).is_file()
                && usable_cover(&job.cover_path)
                && !job.title.trim().is_empty()
                && !job.description.trim().is_empty()
                && (!legacy_source_title || text_approval_valid(&job)?);
            let action = if locked || ready || job.resource.is_none() {
                job = self
                    .publish_candidate(data, &job, scope, checkpoint.as_ref())?
                    .approved;
                Action::Upload
            } else {
                validate_bound_target(&settings, &job.google_account_id, &job.channel_id)
                    .map_err(|error| Error::business("google_binding_invalid", error.message))?;
                if settings.bound_theater()? != job.theater {
                    return Err(Error::business(
                        "channel_theater_required",
                        "任务剧场与绑定频道不一致。",
                    ));
                }
                if job.audience == crate::publisher::Audience::Unknown {
                    return Err(Error::business(
                        "audience_required",
                        "请先明确采用当前发布频道的儿童内容设置。",
                    ));
                }
                if job.material_mode != Some(super::super::MaterialMode::AiRegenerate) {
                    job.material_mode = Some(super::super::MaterialMode::AiRegenerate);
                    job.text_policy = Some(super::super::ResourceTextPolicy::MaterialModesV1);
                    job.source_mode = None;
                    job.cleanup_approval = None;
                    job.original_publication = None;
                }
                job.publication_required = true;
                job.rights = true;
                job.reviewed = false;
                Action::ResourcePublish
            };
            Self::enqueue_job(tx, &mut job, action)?;
            plan.push((id.clone(), action));
        }
        Ok(plan)
    }

    pub(in crate::publisher) fn require_legacy_publish(&self) -> Result<()> {
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "publish_confirmation_required",
                "请先预览任务，再确认发布。",
            ));
        }
        Ok(())
    }

    fn publish_candidate(
        &self,
        data: &Data,
        job: &Job,
        scope: &str,
        checkpoint: Option<&UploadSession>,
    ) -> Result<Candidate> {
        automation::ownership::require_manual(&data.connection, job)?;
        if scope.is_empty() {
            return Err(Error::business(
                "session_changed",
                "登录状态已变化，请重新预览。",
            ));
        }
        if job.archived
            || job.demo
            || job.state.busy()
            || job.stage == Stage::Complete
            || job.state == JobState::Done
        {
            return Err(Error::business(
                "job_unavailable",
                "该任务已归档、正在执行或无法再次发布。",
            ));
        }
        let mut bound_theater = None;
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            let settings = self.read_settings(&data.connection)?;
            if checkpoint.is_none() && job.youtube_id.is_empty() {
                bound_theater = Some(settings.bound_theater()?);
                if bound_theater != Some(job.theater) {
                    return Err(Error::business(
                        "channel_theater_required",
                        "任务剧场与绑定频道不一致。",
                    ));
                }
            }
            validate_bound_target(&settings, &job.google_account_id, &job.channel_id)
                .map_err(|e| Error::business("google_binding_invalid", e.message))?;
        }
        let draft = job
            .publication
            .as_ref()
            .map(|binding| publication::read_draft(&data.connection, &binding.draft_id))
            .transpose()?;
        if let (Some(binding), Some(d)) = (&job.publication, &draft)
            && (binding.revision != d.revision
                || binding.channel_id != job.channel_id
                || d.input.channel_id != job.channel_id
                || d.input.theater != job.theater)
        {
            return Err(Error::business(
                "text_approval_required",
                "绑定的文案已变化，请重新核对当前文字。",
            ));
        }
        let text_pending = match &draft {
            Some(d) => {
                publication::read_request(&data.connection, &d.id)?.is_some_and(|r| r.pending())
            }
            None => false,
        };
        if let Some(saved) = checkpoint
            && (saved
                .google_account_id
                .as_ref()
                .is_some_and(|id| id != &job.google_account_id)
                || saved
                    .channel_id
                    .as_ref()
                    .is_some_and(|id| id != &job.channel_id)
                || (job.youtube_id.is_empty() && saved.url.is_empty()))
        {
            return Err(Error::business(
                "upload_recovery_required",
                "上传结果或原绑定需要先核对。",
            ));
        }
        let mut approved = job.clone();
        project_confirmation(
            &mut approved,
            draft.as_ref(),
            text_pending,
            checkpoint.is_some() || !job.youtube_id.is_empty(),
        )?;
        let cover = cover_bytes(job)?;
        let video_identity = if job.has_remote_video() {
            None
        } else {
            let (_, identity) = crate::publisher::google::upload::transfer_file_identity(
                Path::new(&job.video_path),
            )?;
            if checkpoint
                .and_then(|s| s.fingerprint.as_ref())
                .is_some_and(|saved| saved != &identity)
            {
                return Err(Error::business(
                    "upload_recovery_required",
                    "原上传会话的视频文件已变化，请先核对上传断点。",
                ));
            }
            Some(identity)
        };
        let guard = TaskPublishGuard {
            job_id: job.id.clone(),
            google_account_id: job.google_account_id.clone(),
            channel_id: job.channel_id.clone(),
            audience: job.audience,
            visibility: job.visibility,
            draft_id: draft.as_ref().map(|d| d.id.clone()),
            draft_revision: draft.as_ref().map(|d| d.revision),
            text_digest: digest(&serde_json::to_vec(
                &crate::publisher::google::upload::snippet(job),
            )?),
            cover_digest: digest(cover.as_deref().unwrap_or_default()),
            // The job carries a fresh persisted nonce after every accepted upload enqueue.
            state_digest: digest(&serde_json::to_vec(&(
                scope,
                bound_theater,
                job,
                checkpoint,
                video_identity,
            ))?),
        };
        Ok(Candidate {
            approved,
            guard,
            cover,
        })
    }

    pub(in crate::publisher) fn preview_task_publish(
        &self,
        id: &str,
        scope: &str,
    ) -> Result<TaskPublishPreview> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let job = self.read_job(&tx, id)?;
        let checkpoint = self.read_secret::<UploadSession>(&data, &format!("upload_{id}"))?;
        match self.publish_candidate(&data, &job, scope, checkpoint.as_ref()) {
            Ok(candidate) => Ok(TaskPublishPreview::Ready {
                ready: true,
                rendered_description: crate::publisher::publication::render(&job_content(&job)),
                job: Box::new(job),
                guard: candidate.guard,
                cover_data_url: candidate.cover.as_deref().map(cover_data_url),
            }),
            Err(error) => {
                let target = if checkpoint.is_some() || !job.youtube_id.is_empty() {
                    PublishTarget::Recovery
                } else {
                    match error.code.as_str() {
                        "google_binding_invalid"
                        | "channel_theater_required"
                        | "session_changed" => PublishTarget::Account,
                        "audience_required" | "job_unavailable" | "automation_job_readonly" => {
                            PublishTarget::Publish
                        }
                        _ => PublishTarget::Content,
                    }
                };
                TaskPublishPreview::blocked(error, target)
            }
        }
    }

    pub(in crate::publisher) fn confirm_task_publish(
        &self,
        guards: &[TaskPublishGuard],
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        let data = self.lock()?;
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let secrets = self.secret_map(&data)?;
        for expected in guards {
            let job = self.read_job(&tx, &expected.job_id)?;
            let checkpoint: Option<UploadSession> = secrets
                .get(&format!("upload_{}", job.id))
                .cloned()
                .map(serde_json::from_value)
                .transpose()?;
            let mut checked = self.publish_candidate(&data, &job, scope, checkpoint.as_ref())?;
            if checked.guard != *expected {
                return Err(changed());
            }
            Self::enqueue_job(&tx, &mut checked.approved, Action::Upload)?;
        }
        check_scope()?;
        tx.commit()?;
        Ok(())
    }
}
