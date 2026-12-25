use super::*;
use crate::publisher::publication::PublicationDraft;

/// A command may settle exactly one original member's request. Its job and the
/// batch copy must checkpoint together, even when the network operation stops midway.
pub(in crate::publisher::store) struct BatchPaidDecision {
    batch: String,
    revision: u64,
    member: String,
    job: String,
}

impl BatchPaidDecision {
    fn validate<'a>(
        &self,
        batch: &'a mut AutomationBatch,
        job: &Job,
    ) -> Result<&'a mut AutomationMember> {
        let stale = || invalid("原批次状态或任务已变化，请刷新后核对。");
        if batch.revision != self.revision
            || batch.manual_retry.is_some()
            || !matches!(
                batch.state,
                AutomationState::Paused | AutomationState::Attention | AutomationState::Ended
            )
            || job.archived
            || job.state.busy()
        {
            return Err(stale());
        }
        let entry = batch
            .members
            .iter_mut()
            .find(|m| m.id == self.member && m.job_id.as_deref() == Some(&self.job))
            .ok_or_else(stale)?;
        if job
            .automation_member
            .as_ref()
            .is_some_and(|id| id != &entry.id)
            || matches!(
                entry.state,
                MemberState::Running | MemberState::Done | MemberState::Released
            )
            || job.channel_id != entry.target.channel_id
            || job.google_account_id != entry.target.account_id
        {
            return Err(stale());
        }
        if let Some(expected) = &entry.job_fingerprint
            && job_fingerprint(job)? != *expected
        {
            return Err(stale());
        }
        Ok(entry)
    }
}

impl Workspace {
    pub(in crate::publisher) fn with_batch_paid_decision<T>(
        &self,
        batch: &str,
        revision: u64,
        member: &str,
        job: &str,
        apply: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        self.require_batch_paid_job(batch, revision, member, job)?;
        let decision = BatchPaidDecision {
            batch: batch.into(),
            revision,
            member: member.into(),
            job: job.into(),
        };
        {
            let data = self.lock()?;
            let current = self.read_job(&data.connection, job)?;
            decision.validate(&mut read_batch(&data.connection, batch)?, &current)?;
            let mut active = self
                .batch_paid
                .lock()
                .map_err(|e| Error::internal("batch decision", e))?;
            if active.is_some() {
                return Err(invalid("正在核对原批次的另一项生成请求。"));
            }
            *active = Some(decision);
        }
        struct Reset<'a>(&'a Mutex<Option<BatchPaidDecision>>);
        impl Drop for Reset<'_> {
            fn drop(&mut self) {
                if let Ok(mut active) = self.0.lock() {
                    *active = None;
                }
            }
        }
        let _reset = Reset(&self.batch_paid);
        apply()
    }

    pub(in crate::publisher::store) fn checkpoint_batch_paid(
        &self,
        db: &Connection,
        job: &Job,
        draft: Option<&PublicationDraft>,
    ) -> Result<()> {
        let mut active = self
            .batch_paid
            .lock()
            .map_err(|e| Error::internal("batch decision", e))?;
        let Some(decision) = active.as_mut().filter(|d| d.job == job.id) else {
            return Ok(());
        };
        let before = self.read_job(db, &job.id)?;
        let mut batch = read_batch(db, &decision.batch)?;
        let entry = decision.validate(&mut batch, &before)?;
        let fingerprint = job_fingerprint(job)?;
        if entry.job_fingerprint.as_ref() == Some(&fingerprint) && draft.is_none() {
            return Ok(());
        }
        entry.job_fingerprint = Some(fingerprint);
        if let Some(draft) = draft {
            entry.publication = Some(draft.clone());
        }
        entry.state = MemberState::Attention;
        entry.message = "已更新原生成请求，请在本批核对素材后决定是否重试。".into();
        batch.revision += 1;
        write_batch(db, &batch)?;
        decision.revision = batch.revision;
        Ok(())
    }
}
