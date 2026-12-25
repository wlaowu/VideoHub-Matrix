use super::*;
use crate::publisher::RequestState;

impl Workspace {
    pub(in crate::publisher) fn clean_retired_cover_receipts(
        &self,
        timestamp: f64,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        const RETENTION_SECONDS: f64 = 7.0 * 24.0 * 60.0 * 60.0;
        let data = self.lock()?;
        let db = &data.connection;
        let mut query = db.prepare("SELECT request_key,body FROM retired_cover_receipts WHERE retired_at <= ?1 ORDER BY retired_at")?;
        let receipts = query
            .query_map([timestamp - RETENTION_SECONDS], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        if receipts.is_empty() {
            return Ok(());
        }
        let jobs = self.read_jobs(db)?;
        let mut drafts = db.prepare("SELECT body FROM publication_drafts")?;
        let drafts = drafts
            .query_map([], |r| r.get::<_, String>(0))?
            .map(|r| Ok(serde_json::from_str::<PublicationDraft>(&r?)?))
            .collect::<Result<Vec<_>>>()?;
        let same_file = super::super::deletion::same_file;
        let mut processed = 0;
        for (key, body) in receipts {
            if stop.load(std::sync::atomic::Ordering::SeqCst) {
                break;
            }
            let file: crate::publisher::CleanupFile = serde_json::from_str(&body)?;
            let referenced = jobs.iter().any(|job| {
                job.ai_requests.values().any(|r| r.key == key)
                    || [
                        &job.video_path,
                        &job.cover_path,
                        &job.reference_path,
                        &job.source_cover_path,
                    ]
                    .iter()
                    .any(|p| same_file(p, &file.path))
            }) || drafts.iter().any(|draft| {
                draft.cover_request.as_ref().is_some_and(|r| r.key == key)
                    || [
                        draft.cover_path.as_deref(),
                        draft.poster_reference.as_deref(),
                    ]
                    .into_iter()
                    .flatten()
                    .any(|p| same_file(p, &file.path))
            });
            if referenced {
                continue;
            }
            match super::super::process::remove_registered_file(&file, stop) {
                // A changed or moved file has lost its ownership proof. Do not try
                // to re-register it on a subsequent cleanup pass.
                Ok(()) => (),
                Err(error) if error.code == "cleanup_identity" => (),
                Err(_) => continue,
            }
            db.execute(
                "DELETE FROM retired_cover_receipts WHERE request_key=?1",
                [&key],
            )?;
            processed += 1;
            if processed == 32 {
                break;
            }
        }
        Ok(())
    }

    pub(in crate::publisher) fn job_cover_draft(
        &self,
        job: &Job,
    ) -> Result<Option<PublicationDraft>> {
        let data = self.lock()?;
        if let Some(binding) = &job.publication {
            let body: Option<String> = data
                .connection
                .query_row(
                    "SELECT body FROM publication_drafts WHERE id=?1",
                    [&binding.draft_id],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(body) = body {
                let draft: PublicationDraft = serde_json::from_str(&body)?;
                if draft.input.theater != job.theater {
                    return Err(invalid("文案剧场与任务不一致。"));
                }
                return Ok(Some(draft));
            }
        }
        let source = job
            .resource
            .as_ref()
            .map(|r| r.id.clone())
            .or_else(|| crate::publisher::video_id(&job.source_url).ok())
            .unwrap_or_else(|| job.id.clone());
        let mut query = data.connection.prepare("SELECT body FROM publication_drafts WHERE channel_id=?1 AND source_id=?2 ORDER BY rowid DESC")?;
        for row in query.query_map(params![job.channel_id, source], |r| r.get::<_, String>(0))? {
            let draft: PublicationDraft = serde_json::from_str(&row?)?;
            if draft.input.theater == job.theater
                && draft.cover_request.as_ref().is_some_and(|r| {
                    matches!(r.state, RequestState::Pending | RequestState::Received)
                })
                && draft_fingerprint(&draft.profile, &draft.input, Some(&job.id))?
                    == draft.fingerprint
            {
                return Ok(Some(draft));
            }
        }
        Ok(None)
    }

    pub(in crate::publisher) fn pending_paid_draft_cover(
        &self,
        job: &Job,
    ) -> Result<Option<PaidRequestInfo>> {
        let Some(draft) = self.job_cover_draft(job)? else {
            return Ok(None);
        };
        let Some(request) = draft
            .cover_request
            .filter(|r| matches!(r.state, RequestState::Pending | RequestState::Received))
        else {
            return Ok(None);
        };
        Ok(Some(PaidRequestInfo {
            image_fetch_state:
                crate::publisher::ai::publication::material_cover::draft_image_state(
                    self, &draft.id, &request,
                )?,
            ai_preset: request.ai_preset,
            target: PaidTarget::DraftCover,
            key: request.key,
            upstream_request_id: request.upstream_request_id,
        }))
    }

    fn check_cover_job(&self, data: &Data, expected: &Job) -> Result<Job> {
        let current = self.read_job(&data.connection, &expected.id)?;
        if current.archived
            || current.state == JobState::Done
            || !current.youtube_id.is_empty()
            || self
                .read_secret::<serde_json::Value>(data, &format!("upload_{}", current.id))?
                .is_some()
            || current.cover_path != expected.cover_path
            || current.video_path != expected.video_path
            || current.channel_id != expected.channel_id
            || current.google_account_id != expected.google_account_id
            || current.reference_path != expected.reference_path
            || current.material_mode != expected.material_mode
            || current.publication.as_ref().map(|b| &b.draft_id)
                != expected.publication.as_ref().map(|b| &b.draft_id)
            || current.state != expected.state
        {
            return Err(invalid("任务已锁定或素材已变化，请重新核对。"));
        }
        Ok(current)
    }

    pub(in crate::publisher) fn select_reused_cover(
        &self,
        expected: &Job,
        path: &Path,
    ) -> Result<Job> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut job = self.check_cover_job(&data, expected)?;
        job.cover_path = crate::publisher::compatibility::stored_path(path);
        if job.material_mode == Some(crate::publisher::MaterialMode::ReuseSource) {
            job.source_cover_path.clone_from(&job.cover_path);
        }
        if !job.state.busy() {
            job.reviewed = false;
            job.clear_source_poster_failure("封面已恢复，请预览并核对上传设置。");
        }
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job.id],
        )?;
        tx.commit()?;
        Ok(job)
    }

    pub(in crate::publisher) fn restore_draft_cover(
        &self,
        expected: &Job,
        draft: &PublicationDraft,
    ) -> Result<Job> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut job = self.check_cover_job(&data, expected)?;
        let current = read_draft(&tx, &draft.id)?;
        if job
            .publication
            .as_ref()
            .is_none_or(|b| b.draft_id != current.id)
            || current.revision != draft.revision
        {
            return Err(invalid("草稿已变化，请重新核对。"));
        }
        job.cover_path = current
            .cover_path
            .ok_or_else(|| invalid("封面尚未就绪。"))?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job.id],
        )?;
        tx.commit()?;
        Ok(job)
    }

    pub(in crate::publisher) fn replace_final_cover(
        &self,
        expected: &Job,
        path: &Path,
    ) -> Result<Job> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut job = self.check_cover_job(&data, expected)?;
        if job.state.busy() {
            return Err(invalid("请等待任务停止后替换发布封面。"));
        }
        let cover = crate::publisher::compatibility::stored_path(path);
        if !crate::publisher::ai::publication::material_cover::usable_cover(&cover) {
            return Err(invalid("封面文件不可用。"));
        }
        if let Some(binding) = &job.publication {
            let mut draft = read_draft(&tx, &binding.draft_id)?;
            if draft.revision != binding.revision
                || expected.publication.as_ref().map(|b| b.revision) != Some(binding.revision)
                || draft.cover_request.as_ref().is_some_and(|r| {
                    matches!(r.state, RequestState::Pending | RequestState::Received)
                })
            {
                return Err(invalid("请先核对草稿或未决的海报请求。"));
            }
            draft.cover_path = Some(cover.clone());
            draft.revision += 1;
            job.publication = Some(draft.binding());
            write_draft(&tx, &draft)?;
        }
        job.cover_path = cover;
        job.reviewed = false;
        job.clear_source_poster_failure("发布封面已替换，请核对。");
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job.id],
        )?;
        tx.commit()?;
        Ok(job)
    }

    pub(in crate::publisher) fn replace_remote_cover(
        &self,
        expected: &Job,
        path: &Path,
    ) -> Result<Job> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut job = self.read_job(&tx, &expected.id)?;
        let session = self
            .read_secret::<crate::publisher::UploadSession>(&data, &format!("upload_{}", job.id))?;
        let batch = super::super::automation::ownership::job_batch_owner(&tx, &job)?;
        if !job.can_import_remote_cover()
            || job.youtube_id != expected.youtube_id
            || job.cover_path != expected.cover_path
            || job.google_account_id != expected.google_account_id
            || job.channel_id != expected.channel_id
            || job.audience != expected.audience
            || job.visibility != expected.visibility
            || session.is_some_and(|saved| {
                saved
                    .google_account_id
                    .as_ref()
                    .is_some_and(|id| id != &job.google_account_id)
                    || saved
                        .channel_id
                        .as_ref()
                        .is_some_and(|id| id != &job.channel_id)
            })
            || batch.as_ref().is_some_and(|batch| {
                use crate::publisher::automation::AutomationState;
                batch.manual_retry.is_some()
                    || !matches!(
                        batch.state,
                        AutomationState::Paused
                            | AutomationState::Attention
                            | AutomationState::Ended
                    )
            })
        {
            return Err(invalid("上传状态已变化，请在原任务安全停止后补传封面。"));
        }
        let settings = self.read_settings(&tx)?;
        crate::publisher::automation::validate_bound_target(
            &settings,
            &job.google_account_id,
            &job.channel_id,
        )?;
        let cover = crate::publisher::compatibility::stored_path(path);
        if !crate::publisher::ai::publication::material_cover::usable_cover(&cover) {
            return Err(invalid("封面文件不可用。"));
        }
        let prior = crate::publisher::automation::job_fingerprint(&job)?;
        // The prior upload froze the publication. Change only the version of the
        // local thumbnail that the next remote finalization will send.
        job.cover_path = cover;
        if let Some(mut batch) = batch {
            use crate::publisher::automation::MemberState;
            let member = batch
                .members
                .iter_mut()
                .find(|member| {
                    member.job_id.as_deref() == Some(&job.id)
                        && member.target.account_id == job.google_account_id
                        && member.target.channel_id == job.channel_id
                        && member.target.audience == job.audience
                        && member.target.visibility == job.visibility
                        && !matches!(
                            member.state,
                            MemberState::Done | MemberState::Released | MemberState::Running
                        )
                        && member
                            .job_fingerprint
                            .as_ref()
                            .is_none_or(|fingerprint| fingerprint == &prior)
                })
                .ok_or_else(|| invalid("原批次的目标或发布资料已变化，请重新核对。"))?;
            if member.job_fingerprint.is_some() {
                member.job_fingerprint = Some(crate::publisher::automation::job_fingerprint(&job)?);
            }
            batch.revision += 1;
            super::super::automation::write_batch(&tx, &batch)?;
        }
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job.id],
        )?;
        tx.commit()?;
        Ok(job)
    }

    // Receipt metadata belongs to the sent key even if the job was paused while awaiting HTTP.
    // It does not replace media or advance the content revision of the bound draft.
    pub(in crate::publisher) fn record_cover_receipt(
        &self,
        id: &str,
        key: &str,
        edit: impl FnOnce(&mut PublicationDraft),
    ) -> Result<()> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut draft = read_draft(&tx, id)?;
        if !draft.cover_request.as_ref().is_some_and(|r| {
            r.key == key && matches!(r.state, RequestState::Pending | RequestState::Received)
        }) {
            return Err(invalid("原请求已处理，请刷新。"));
        }
        edit(&mut draft);
        write_draft(&tx, &draft)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn update_material_cover(
        &self,
        expected: &PublicationDraft,
        owner: Option<&Job>,
        installed: Option<&Path>,
        edit: impl FnOnce(&mut PublicationDraft) -> Result<()>,
    ) -> Result<PublicationDraft> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut draft = read_draft(&tx, &expected.id)?;
        if draft.revision != expected.revision
            || draft.cover_request.as_ref().map(|r| &r.key)
                != expected.cover_request.as_ref().map(|r| &r.key)
        {
            return Err(invalid("海报请求已变化，请刷新后核对。"));
        }
        edit(&mut draft)?;
        if let Some(previous) = &expected.cover_request
            && matches!(
                previous.state,
                RequestState::Complete | RequestState::Failed
            )
            && draft.cover_request.as_ref().is_some_and(|next| {
                next.key != previous.key && next.supersedes.as_deref() == Some(&previous.key)
            })
        {
            let root =
                PathBuf::from(self.read_settings(&tx)?.output_dir).join("publication-reference");
            let folder = root.join(&draft.id);
            if super::super::reject_reparse(&root).is_ok()
                && super::super::reject_reparse(&folder).is_ok()
                && let Ok(folder) = folder.canonicalize()
            {
                use super::super::process::{
                    GeneratedMedia, cleanup_record, digest, file_identity,
                };
                let path = folder.join(format!(
                    "cover-received-{}.bin",
                    crate::publisher::compatibility::digest(previous.key.as_bytes())
                ));
                if let Ok((size, modified)) = file_identity(&path)
                    && size <= 32 * 1024 * 1024
                    && let Ok(sha256) = digest(&path, &std::sync::atomic::AtomicBool::new(false))
                    && file_identity(&path).is_ok_and(|identity| identity == (size, modified))
                {
                    let file = cleanup_record(GeneratedMedia {
                        path,
                        folder,
                        size,
                        modified,
                        sha256,
                    });
                    tx.execute(
                        "INSERT OR IGNORE INTO retired_cover_receipts VALUES(?1,?2,?3)",
                        params![previous.key, now(), serde_json::to_string(&file)?],
                    )?;
                }
            }
        }
        draft.revision += 1;
        if let Some(path) = installed {
            draft.cover_path = Some(crate::publisher::compatibility::stored_path(path));
        }
        if let Some(owner) = owner {
            let mut job = self.check_cover_job(&data, owner)?;
            if job
                .publication
                .as_ref()
                .is_none_or(|b| b.draft_id != draft.id)
            {
                let owns = draft_fingerprint(&draft.profile, &draft.input, Some(&job.id))?
                    == draft.fingerprint;
                if !owns {
                    return Err(invalid("草稿不属于当前任务。"));
                }
                if let Some(other) = &job.publication {
                    let exists: bool = tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM publication_drafts WHERE id=?1)",
                        [&other.draft_id],
                        |r| r.get(0),
                    )?;
                    if exists {
                        return Err(invalid("任务已绑定另一份草稿。"));
                    }
                }
            }
            job.publication = Some(draft.binding());
            if let Some(path) = installed {
                job.cover_path = crate::publisher::compatibility::stored_path(path);
                job.reviewed = false;
            }
            self.checkpoint_batch_paid(&tx, &job, Some(&draft))?;
            tx.execute(
                "UPDATE jobs SET body=?1 WHERE id=?2",
                params![serde_json::to_string(&job)?, job.id],
            )?;
        }
        write_draft(&tx, &draft)?;
        tx.commit()?;
        Ok(draft)
    }
}
