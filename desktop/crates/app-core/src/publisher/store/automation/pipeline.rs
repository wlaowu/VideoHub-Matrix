use super::*;
pub(super) mod recovery;
use crate::publisher::publication::PublicationDraft;

fn has_ai_request(db: &Connection, job: &Job) -> Result<bool> {
    if !job.ai_requests.is_empty() || !job.platform_ai_requests.is_empty() {
        return Ok(true);
    }
    let Some(binding) = &job.publication else {
        return Ok(false);
    };
    let requested: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM publication_requests WHERE draft_id=?1)",
        [&binding.draft_id],
        |row| row.get(0),
    )?;
    if requested {
        return Ok(true);
    }
    Ok(
        super::super::publication::read_draft(db, &binding.draft_id)?
            .cover_request
            .is_some(),
    )
}

impl Workspace {
    pub(in crate::publisher) fn pipeline_has_ai(&self, job: &Job) -> Result<bool> {
        has_ai_request(&self.lock()?.connection, job)
    }

    pub(in crate::publisher) fn finish_pipeline_resource_failure(
        &self,
        batch_id: &str,
        member_id: &str,
        job_id: &str,
        message: &str,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, batch_id)?;
        if batch.state != AutomationState::Running {
            return Ok(());
        }
        let Some(member) = batch.members.iter_mut().find(|member| {
            member.id == member_id
                && member.job_id.as_deref() == Some(job_id)
                && member.state == MemberState::Attention
        }) else {
            return Ok(());
        };
        let mut job = self.read_job(&tx, job_id)?;
        if job.state != JobState::Error {
            return Ok(());
        }
        if has_ai_request(&tx, &job)? {
            return Ok(());
        }
        // Both screens report the same terminal decision after a crash or restart.
        job.message = message.into();
        member.message = message.into();
        if let Some(pipeline) = batch
            .pipeline
            .as_mut()
            .filter(|pipeline| pipeline.version == 3)
        {
            job.archived = true;
            member.state = MemberState::Released;
            pipeline.attempts.push(AutomationAttempt {
                slot: member.id.clone(),
                resource: member.resource.id.clone(),
                job: Some(job.id.clone()),
                code: job.error_code.clone(),
                message: message.into(),
            });
        }
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job_id],
        )?;
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn release_unstarted_pipeline_member(
        &self,
        batch_id: &str,
        member_id: &str,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, batch_id)?;
        if batch.state != AutomationState::Running
            || !batch
                .pipeline
                .as_ref()
                .is_some_and(|pipeline| pipeline.version == 3)
        {
            return Ok(());
        }
        let Some(member) = batch.members.iter_mut().find(|member| {
            member.id == member_id
                && member.state == MemberState::Pending
                && member.job_id.is_none()
        }) else {
            return Ok(());
        };
        member.state = MemberState::Released;
        member.message = "本频道来源检查预算已用完，本名额留待下批补足。".into();
        tx.execute(
            "DELETE FROM resource_claims WHERE batch_id=?1 AND member_id=?2 AND theater=?3 AND job_id IS NULL",
            params![batch_id, member_id, batch.theater.as_str()],
        )?;
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn pipeline_member(
        &self,
        job: &str,
    ) -> Result<Option<AutomationMember>> {
        Ok(self
            .automation_batch()?
            .filter(|batch| {
                batch
                    .pipeline
                    .as_ref()
                    .is_some_and(|pipeline| matches!(pipeline.version, 2 | 3))
                    && batch.state == AutomationState::Running
            })
            .and_then(|batch| {
                batch
                    .members
                    .into_iter()
                    .find(|member| member.job_id.as_deref() == Some(job))
            }))
    }

    /// Swap a failed source within the same confirmed slot. The old job and evidence survive.
    pub(in crate::publisher) fn replace_pipeline_member(
        &self,
        batch_id: &str,
        member_id: &str,
        candidate: &AutomationMember,
        draft: PublicationDraft,
        error: &Error,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let before = read_batch(&data.connection, batch_id)?;
        let old_id = before
            .members
            .iter()
            .find(|member| member.id == member_id)
            .and_then(|member| member.job_id.as_ref());
        let upload_locked = old_id
            .map(|id| self.read_secret::<serde_json::Value>(&data, &format!("upload_{id}")))
            .transpose()?
            .flatten()
            .is_some();
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut batch = read_batch(&tx, batch_id)?;
        self.validate_batch_binding(&tx, &batch)?;
        if batch.state != AutomationState::Running {
            return Err(invalid("本批已停止，替补未启用。"));
        }
        if upload_locked
            || batch
                .members
                .iter()
                .find(|m| m.id == member_id)
                .and_then(|m| m.job_id.as_ref())
                != old_id
        {
            return Err(invalid("原任务已变化或绑定上传记录，请先核对。"));
        }
        self.replace_in(&tx, &mut batch, member_id, candidate, draft, error)?;
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn skip_pipeline_source(
        &self,
        batch_id: &str,
        revision: u64,
        job_id: &str,
        candidate_id: Option<&str>,
        pinned: bool,
    ) -> Result<()> {
        let mut data = self.lock()?;
        if self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{job_id}"))?
            .is_some()
        {
            return Err(invalid("请先核对原任务上传结果。"));
        }
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut batch = read_batch(&tx, batch_id)?;
        self.validate_batch_binding(&tx, &batch)?;
        let changed = || invalid("批次或任务已变化，请刷新后重试。");
        if batch.revision != revision
            || batch.state != AutomationState::Paused
            || batch.manual_retry.is_some()
            || !batch
                .pipeline
                .as_ref()
                .is_some_and(|p| p.version == 3 && p.attempts.len() < 1000)
            || (!pinned
                && (!batch.challenge_skip_allowed() || recovery::has_record(&tx, batch_id)?))
        {
            return Err(changed());
        }
        let mut job = self.read_job(&tx, job_id)?;
        let member = batch
            .members
            .iter_mut()
            .find(|m| m.job_id.as_deref() == Some(job_id))
            .ok_or_else(changed)?;
        if !member.skippable_source(&job, pinned)? || has_ai_request(&tx, &job)? {
            return Err(invalid("此任务需要保留原片及处理记录，请在原任务上继续。"));
        }
        if pinned {
            recovery::allow_alternative(&tx, batch_id, member, &job)?;
        }
        let slot = member.id.clone();
        let pipeline = batch.pipeline.as_mut().ok_or_else(changed)?;
        let message = "已按你的选择跳过受限片源。";
        if let Some(key) = candidate_id {
            let candidate = pipeline
                .replacements
                .iter()
                .find(|c| c.id == key)
                .ok_or_else(changed)?
                .clone();
            let (previous, input) = member.replacement_input(&candidate)?;
            let draft = self.prepare_publication_in(
                &tx,
                input,
                previous.profile.clone(),
                previous.profile_revision,
                None,
            )?;
            let error = Error::business(
                if pinned {
                    "source_deferred"
                } else {
                    &job.error_code
                },
                message,
            );
            self.replace_in(&tx, &mut batch, &slot, &candidate, draft, &error)?;
            batch.message = "已跳过原片并补选，批次仍暂停。请核对清单后继续。".into();
        } else {
            job.archived = true;
            tx.execute(
                "UPDATE jobs SET body=?1 WHERE id=?2",
                params![serde_json::to_string(&job)?, job_id],
            )?;
            member.state = MemberState::Released;
            member.message = "已跳过原片，没有可用替补，本名额留空。".into();
            pipeline.attempts.push(AutomationAttempt {
                slot,
                resource: member.resource.id.clone(),
                job: Some(job.id),
                code: if pinned {
                    "source_deferred".into()
                } else {
                    job.error_code
                },
                message: member.message.clone(),
            });
            if batch
                .members
                .iter()
                .all(|m| matches!(m.state, MemberState::Done | MemberState::Released))
            {
                batch.state = AutomationState::Ended;
                batch.message = "已跳过原片，无可用替补。本批已结束，已完成的结果保留。".into();
            } else {
                batch.message = "已跳过原片，无可用替补，批次仍暂停。可继续处理剩余任务。".into();
            }
        }
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(())
    }

    fn replace_in(
        &self,
        tx: &Connection,
        batch: &mut AutomationBatch,
        member_id: &str,
        candidate: &AutomationMember,
        draft: PublicationDraft,
        error: &Error,
    ) -> Result<()> {
        if batch.replacement_budget_exhausted(member_id) {
            return Err(invalid("该名额已达到补选预算，保留缺额供下批处理。"));
        }
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM resource_claims WHERE theater=?1 AND source_id=?2)",
            params![batch.theater.as_str(), candidate.resource.id],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(Error::business(
                "resource_reserved",
                "该资源已由另一任务占用，继续核对本批替补。",
            ));
        }
        let pipeline = batch
            .pipeline
            .as_mut()
            .ok_or_else(|| invalid("旧批次请重新准备。"))?;
        if pipeline.version == 2
            && pipeline
                .attempts
                .iter()
                .filter(|attempt| attempt.slot == member_id)
                .count()
                >= 2
        {
            return Err(invalid("该名额已达到补选上限，保留缺额供下批处理。"));
        }
        let index = pipeline
            .replacements
            .iter()
            .position(|item| item.id == candidate.id)
            .ok_or_else(|| invalid("替补资源已变化。"))?;
        let member = batch
            .members
            .iter_mut()
            .find(|member| member.id == member_id)
            .ok_or_else(|| invalid("本批任务不存在。"))?;
        member.adopt_selection(candidate, pipeline.version)?;
        if let Some(id) = &member.job_id {
            let mut job = self.read_job(tx, id)?;
            if !job.youtube_id.is_empty() || has_ai_request(tx, &job)? {
                return Err(invalid("原上传结果尚待核对，请先恢复原任务。"));
            }
            job.archived = true;
            tx.execute(
                "UPDATE jobs SET body=?1 WHERE id=?2",
                params![serde_json::to_string(&job)?, id],
            )?;
        }
        tx.execute(
            "INSERT INTO resource_claims VALUES(?4,?1,?2,?3,NULL)",
            params![
                candidate.resource.id,
                batch.id,
                member_id,
                batch.theater.as_str()
            ],
        )?;
        pipeline.attempts.push(AutomationAttempt {
            slot: member_id.into(),
            resource: member.resource.id.clone(),
            job: member.job_id.clone(),
            code: error.code.clone(),
            message: error.message.clone(),
        });
        pipeline.replacements.remove(index);
        member.resource = candidate.resource.clone();
        member.reason = candidate.reason.clone();
        member.publication_genre = candidate.publication_genre.clone();
        member.publication = Some(draft);
        member.publication_confirmed = true;
        member.job_id = None;
        member.job_fingerprint = None;
        member.state = MemberState::Pending;
        member.message = "原资源无法处理，已在本名额中补选。".into();
        Ok(())
    }
}
