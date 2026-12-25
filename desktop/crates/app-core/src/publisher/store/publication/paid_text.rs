use super::*;

fn stale() -> Error {
    Error::business("ai_request_changed", "生成请求已变化，请刷新任务后核对。")
}

fn write_request(db: &Connection, id: &str, request: &PublicationRequest) -> Result<()> {
    db.execute(
        "INSERT INTO publication_requests VALUES(?1,?2) ON CONFLICT(draft_id) DO UPDATE SET body=excluded.body",
        params![id, serde_json::to_string(request)?],
    )?;
    Ok(())
}

// Older workspaces can contain a failed task-scoped draft created before its job binding was saved.
pub(in crate::publisher::store) fn pending_owned_draft(
    db: &Connection,
    job: &Job,
) -> Result<Option<PublicationDraft>> {
    if let Some(binding) = &job.publication {
        let draft = read_draft(db, &binding.draft_id)?;
        if draft.input.theater != job.theater {
            return Err(stale());
        }
        return Ok(Some(draft));
    }
    let source = job
        .resource
        .as_ref()
        .map(|r| r.id.clone())
        .or_else(|| crate::publisher::video_id(&job.source_url).ok())
        .unwrap_or_else(|| job.id.clone());
    let mut rows=db.prepare("SELECT body FROM publication_drafts WHERE source_id=?1 AND channel_id=?2 ORDER BY rowid DESC")?;
    for body in rows.query_map(params![source, job.channel_id], |r| r.get::<_, String>(0))? {
        let draft: PublicationDraft = serde_json::from_str(&body?)?;
        if draft.input.theater == job.theater
            && draft_fingerprint(&draft.profile, &draft.input, Some(&job.id))? == draft.fingerprint
            && (read_request(db, &draft.id)?.is_some_and(|r| r.pending())
                || draft.cover_request.as_ref().is_some_and(|r| {
                    matches!(
                        r.state,
                        crate::publisher::RequestState::Pending
                            | crate::publisher::RequestState::Received
                    )
                }))
        {
            return Ok(Some(draft));
        }
    }
    Ok(None)
}

impl Workspace {
    pub(in crate::publisher) fn start_draft_text(
        &self,
        draft: &PublicationDraft,
        request: &mut PublicationRequest,
        previous_key: Option<&str>,
        retry_key: Option<&str>,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if read_draft(&tx, &draft.id)?.revision != draft.revision {
            return Err(stale());
        }
        let previous = read_request(&tx, &draft.id)?;
        if previous.as_ref().map(|r| r.key.as_str()) != previous_key {
            return Err(stale());
        }
        if let Some(old) = previous {
            if old.pending() {
                if retry_key != Some(&old.key) || request.key != old.key || !old.retry_reserved {
                    return Err(stale());
                }
                // The original ID stays visible until the frozen inputs, connection
                // and reference have passed preflight. Only this transaction rotates it.
                if request.fingerprint != old.fingerprint || request.payload != old.payload {
                    return Err(stale());
                }
                request.key = new_id();
                request.retry_reserved = false;
                request.complete = false;
                request.outcome = None;
                request.confirmed_failure = false;
            } else if retry_key.is_some() {
                return Err(stale());
            }
            if old.key != request.key {
                request.supersedes = Some(old.key.clone());
                request.prior_receipts = old.prior_receipts;
                request.prior_receipts.push(TextRequestReceipt {
                    key: old.key,
                    upstream_request_id: if retry_key.is_some() {
                        request
                            .upstream_request_id
                            .take()
                            .or(old.upstream_request_id)
                    } else {
                        old.upstream_request_id
                    },
                });
            }
        } else if retry_key.is_some() {
            return Err(stale());
        }
        if stop.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(crate::publisher::media::cancelled());
        }
        write_request(&tx, &draft.id, request)?;
        tx.commit()?;
        Ok(())
    }

    // A result or late header can update only the still-pending generation which sent it.
    pub(in crate::publisher) fn update_draft_text_receipt(
        &self,
        id: &str,
        request: &PublicationRequest,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !read_request(&tx, id)?
            .is_some_and(|r| r.pending() && r.key == request.key && !r.retry_reserved)
        {
            return Err(stale());
        }
        write_request(&tx, id, request)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn pending_paid_draft_text(
        &self,
        job: &Job,
    ) -> Result<Option<PaidRequestInfo>> {
        let data = self.lock()?;
        let current = self.read_job(&data.connection, &job.id)?;
        let Some(draft) = pending_owned_draft(&data.connection, &current)? else {
            return Ok(None);
        };
        Ok(read_request(&data.connection, &draft.id)?
            .filter(|r| r.pending())
            .map(|r| PaidRequestInfo {
                image_fetch_state: None,
                ai_preset: r.ai_preset,
                target: PaidTarget::DraftText,
                key: r.key,
                upstream_request_id: r.upstream_request_id,
            }))
    }

    pub(in crate::publisher) fn resolve_draft_text(
        &self,
        job_id: &str,
        key: &str,
        retry: bool,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let locked = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{job_id}"))?
            .is_some();
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut job = self.read_job(&tx, job_id)?;
        if locked
            || job.demo
            || job.archived
            || job.state.busy()
            || job.state == JobState::Done
            || !job.youtube_id.is_empty()
        {
            return Err(invalid("任务正在处理或已绑定上传，不能修改付费请求。"));
        }
        let mut draft = pending_owned_draft(&tx, &job)?.ok_or_else(stale)?;
        if job.channel_id != draft.input.channel_id
            || job.material_mode != draft.profile.material_mode
        {
            return Err(stale());
        }
        let mut request = read_request(&tx, &draft.id)?
            .filter(|r| r.pending() && r.key == key)
            .ok_or_else(stale)?;
        if retry {
            if draft.cover_request.as_ref().is_some_and(|cover| {
                matches!(
                    cover.state,
                    crate::publisher::RequestState::Pending
                        | crate::publisher::RequestState::Received
                )
            }) {
                return Err(invalid("请先处理未决海报，再重新生成文字。"));
            }
            // Reserve the manual decision, not a replacement request ID.
            request.retry_reserved = true;
            draft.state = PublicationState::Unknown;
            draft.message = "正在按人工决定重新生成文案".into();
        } else {
            request.complete = true;
            request.retry_reserved = false;
            request.abandoned = true;
            draft.content = job_content(&job);
            draft.description_state = Some(DescriptionState::Manual);
            draft.state = PublicationState::Attention;
            draft.message = MANUAL_EDIT_NOTICE.into();
        }
        draft.cleanup_reviewed = None;
        draft.revision += 1;
        job.reviewed = false;
        job.cleanup_approval = None;
        job.publication = Some(draft.binding());
        write_request(&tx, &draft.id, &request)?;
        write_draft(&tx, &draft)?;
        self.checkpoint_batch_paid(&tx, &job, Some(&draft))?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job_id],
        )?;
        tx.commit()?;
        Ok(())
    }
}
