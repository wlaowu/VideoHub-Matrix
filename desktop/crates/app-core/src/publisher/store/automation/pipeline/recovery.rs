use super::*;
use serde::Deserialize;
use sha2::{Digest, Sha256};

// Schema 24 checks the exact table set. automation_settings reserves +1 for the
// channel config. Use a stable negative key per batch, never a mutable rowid.
// INSERT only on reserve, and verify the full id on read even on a hash collision.
fn access_key(batch: &str) -> i64 {
    let mut prefix = [0; 8];
    prefix.copy_from_slice(&Sha256::digest(batch.as_bytes())[..8]);
    i64::from_be_bytes(prefix) | i64::MIN
}

pub(super) fn has_record(db: &Connection, batch: &str) -> Result<bool> {
    Ok(AccessRecord::read(db, batch)?.is_some())
}

// Separate from the frozen batch: older clients must still be able to read it.
// A missing row identifies a legacy batch. Do not infer outcomes from attempt order.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AccessRecord {
    version: u8,
    batch: String,
    blocked: Vec<(String, String)>, // resource, job, in dispatch order
    pinned: Option<String>,
}

impl AccessRecord {
    fn empty(id: &str) -> Self {
        Self {
            version: 1,
            batch: id.to_owned(),
            blocked: vec![],
            pinned: None,
        }
    }

    fn read(db: &Connection, id: &str) -> Result<Option<Self>> {
        let body: Option<String> = db
            .query_row(
                "SELECT body FROM automation_settings WHERE id=?1",
                [access_key(id)],
                |row| row.get(0),
            )
            .optional()?;
        let Some(body) = body else { return Ok(None) };
        let record: Self = serde_json::from_str(&body)?;
        let mut resources = BTreeSet::new();
        let mut jobs = BTreeSet::new();
        if record.version != 1
            || record.batch != id
            || record.blocked.len() > 3
            || record.blocked.iter().any(|(source, job)| {
                source.is_empty()
                    || job.is_empty()
                    || !resources.insert(source)
                    || !jobs.insert(job)
            })
            || (record.blocked.len() == 3 && record.pinned.is_none())
            || record
                .pinned
                .as_ref()
                .is_some_and(|job| record.blocked.last().is_none_or(|item| item.1 != *job))
        {
            return Err(invalid("来源受阻记录异常，请保留批次并核对。"));
        }
        Ok(Some(record))
    }

    fn save(&self, db: &Connection, id: &str) -> Result<()> {
        if db.execute(
            "UPDATE automation_settings SET body=?2 WHERE id=?1",
            params![access_key(id), serde_json::to_string(self)?],
        )? != 1
        {
            return Err(invalid("来源受阻记录已变化，请重新核对。"));
        }
        Ok(())
    }
}

pub(in crate::publisher::store::automation) fn reserve(
    db: &Connection,
    batch: &AutomationBatch,
) -> Result<()> {
    if batch.pipeline.as_ref().is_some_and(|p| p.version == 3) {
        db.execute(
            "INSERT INTO automation_settings(id,body) VALUES(?1,?2)",
            params![
                access_key(&batch.id),
                serde_json::to_string(&AccessRecord::empty(&batch.id))?
            ],
        )?;
    }
    Ok(())
}

// The user changes a paused slot, not the network state. Keep the last two
// adverse observations so the next denial immediately pauses again. History
// retains every skipped source, including the one leaving this rolling window.
pub(super) fn allow_alternative(
    db: &Connection,
    batch_id: &str,
    member: &AutomationMember,
    job: &Job,
) -> Result<()> {
    let stale = || invalid("受阻片源已变化，请刷新后重新核对。");
    let mut record = AccessRecord::read(db, batch_id)?.ok_or_else(stale)?;
    let owns_claim: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM resource_claims WHERE batch_id=?1 AND member_id=?2
         AND job_id=?3 AND source_id=?4 AND theater=?5)",
        params![
            batch_id,
            member.id,
            job.id,
            member.resource.id,
            job.theater.as_str()
        ],
        |row| row.get(0),
    )?;
    if !owns_claim
        || record.pinned.as_ref() != Some(&job.id)
        || record.blocked.len() != 3
        || record
            .blocked
            .last()
            .is_none_or(|(source, id)| source != &member.resource.id || id != &job.id)
        || video_id(&job.source_url)? != member.resource.id
    {
        return Err(stale());
    }
    record.pinned = None;
    record.blocked.remove(0);
    record.save(db, batch_id)
}

impl Workspace {
    pub(in crate::publisher) fn source_access(
        &self,
        batch: &AutomationBatch,
    ) -> Result<Option<SourceAccess>> {
        let Some(pipeline) = batch.pipeline.as_ref().filter(|p| p.version == 3) else {
            return Ok(None);
        };
        let Some(record) = AccessRecord::read(&self.lock()?.connection, &batch.id)? else {
            return Ok(None);
        };
        let released = batch
            .members
            .iter()
            .filter(|m| m.state == MemberState::Released)
            .filter_map(|m| m.job_id.as_ref())
            .collect::<BTreeSet<_>>();
        let replacements = pipeline
            .attempts
            .iter()
            .filter(|a| {
                a.code != "source_deferred" && a.job.as_ref().is_none_or(|j| !released.contains(j))
            })
            .count();
        Ok(Some(SourceAccess {
            streak: record.blocked.len(),
            pinned: record.pinned,
            replacements,
        }))
    }

    // Called only after a fresh transfer, registration, source comparison and media validation.
    pub(in crate::publisher) fn source_download_verified(&self, id: &str) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let Some(batch_id) = tx
            .query_row(
                "SELECT batch_id FROM resource_claims WHERE job_id=?1",
                [id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        else {
            return Ok(());
        };
        let Some(record) = AccessRecord::read(&tx, &batch_id)? else {
            return Ok(());
        };
        if record.blocked.is_empty() {
            return Ok(());
        }
        let batch = read_batch(&tx, &batch_id)?;
        let job = self.read_job(&tx, id)?;
        if batch.manual_retry.is_some() || batch.state != AutomationState::Running {
            return Ok(());
        }
        if record.pinned.as_deref().is_some_and(|pin| pin != id)
            || !batch.members.iter().any(|m| {
                m.state == MemberState::Running
                    && m.job_id.as_deref() == Some(id)
                    && job
                        .resource
                        .as_ref()
                        .is_some_and(|r| r.id == m.resource.id && r.theater == batch.theater)
            })
            || job.source_download_mismatch
            || !std::path::Path::new(&job.video_path).is_file()
        {
            return Err(invalid("新下载的来源与当前批次不一致，请核对原片。"));
        }
        AccessRecord::empty(&batch_id).save(&tx, &batch_id)?;
        tx.commit()?;
        Ok(())
    }

    // Called under account → driver → workspace. No network operations in this transaction.
    pub(in crate::publisher) fn settle_source_block(
        &self,
        expected: &AutomationBatch,
        id: &str,
        error: &Error,
        candidates: &[&AutomationMember],
    ) -> Result<(usize, &'static str)> {
        let stale = || invalid("批次或原任务已变化，保留原片等待核对。");
        let mut data = self.lock()?;
        let upload = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{id}"))?
            .is_some();
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut batch = read_batch(&tx, &expected.id)?;
        self.validate_batch_binding(&tx, &batch)?;
        if batch.revision != expected.revision
            || batch.scope != expected.scope
            || batch.state != AutomationState::Running
            || batch.manual_retry.is_some()
        {
            return Err(stale());
        }
        let mut record = AccessRecord::read(&tx, &batch.id)?.ok_or_else(stale)?;
        let index = batch
            .members
            .iter()
            .position(|m| m.job_id.as_deref() == Some(id) && m.state == MemberState::Running)
            .ok_or_else(stale)?;
        let member = &batch.members[index];
        let slot = member.id.clone();
        let source = member.resource.id.clone();
        let job = self.read_job(&tx, id)?;
        let owns_claim: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM resource_claims WHERE batch_id=?1 AND member_id=?2
             AND job_id=?3 AND source_id=?4 AND theater=?5)",
            params![batch.id, slot, id, source, batch.theater.as_str()],
            |row| row.get(0),
        )?;
        if !owns_claim
            || job.state != JobState::Running
            || job.automation_member.as_deref() != Some(&slot)
            || !job
                .resource
                .as_ref()
                .is_some_and(|r| r.id == source && r.theater == batch.theater)
            || job.theater != batch.theater
            || video_id(&job.source_url)? != source
            || job.channel_id != member.target.channel_id
            || job.google_account_id != member.target.account_id
            || job.archived
            || record.pinned.as_deref().is_some_and(|pin| pin != id)
        {
            return Err(stale());
        }
        let recheck = record.pinned.is_some() || job.pending_source_recheck();
        if record.blocked.iter().any(|(s, j)| s == &source || j == id) {
            if record.blocked.last() != Some(&(source.clone(), id.to_owned())) {
                return Err(stale());
            }
        } else {
            if record.blocked.len() >= 3 {
                return Err(stale());
            }
            record.blocked.push((source.clone(), id.to_owned()));
        }
        let count = record.blocked.len();
        let pipeline = batch
            .pipeline
            .as_ref()
            .filter(|p| p.version == 3)
            .ok_or_else(stale)?;
        let protected = upload
            || !job.youtube_id.is_empty()
            || member.upload_recovery.is_some()
            || has_ai_request(&tx, &job)?
            || job.reviewed
            || !job.video_path.is_empty()
            || job.source_download_mismatch
            || !job.cover_path.is_empty()
            || pipeline.attempts.len() >= 1000;
        let pause = recheck || count >= 3 || protected;
        let (job, events) = self.update_job_tx(&tx, id, |j| {
            j.state = JobState::Error;
            j.error_code = if pause
                && !matches!(
                    error.code.as_str(),
                    "source_metadata_bot_challenge" | "download_bot_challenge"
                ) {
                "source_recheck_failed".into()
            } else {
                error.code.clone()
            };
            j.message = error.message.clone();
            Ok(())
        })?;
        let member = &mut batch.members[index];
        member.state = MemberState::Attention;
        member.message = job.message.clone();
        member.job_fingerprint = Some(job_fingerprint(&job)?);
        let decision = if pause {
            record.pinned = Some(id.into());
            batch.state = AutomationState::Paused;
            batch.message = if count >= 3 {
                "连续 3 条片源访问受限，已暂停。当前片源和已完成任务已保留。".into()
            } else {
                "当前片源需要核对，已暂停并保留原任务。".into()
            };
            if recheck { "recheck_blocked" } else { "paused" }
        } else {
            let exhausted = batch.replacement_budget_exhausted(&slot);
            let mut replaced = false;
            for candidate in candidates.iter().copied().filter(|_| !exhausted) {
                if candidate.resource.theater != batch.theater
                    || batch
                        .members
                        .iter()
                        .any(|m| m.resource.id == candidate.resource.id)
                    || batch.pipeline.as_ref().is_some_and(|p| {
                        p.attempts
                            .iter()
                            .any(|a| a.resource == candidate.resource.id)
                    })
                {
                    continue;
                }
                let (previous, input) = batch.members[index].replacement_input(candidate)?;
                let draft = self.prepare_publication_in(
                    &tx,
                    input,
                    previous.profile.clone(),
                    previous.profile_revision,
                    None,
                )?;
                let reason = Error::business(&error.code, "来源访问受限，已自动补选。");
                match self.replace_in(&tx, &mut batch, &slot, candidate, draft, &reason) {
                    Ok(()) => {
                        replaced = true;
                        break;
                    }
                    Err(conflict) if conflict.code == "resource_reserved" => continue,
                    Err(other) => return Err(other),
                }
            }
            if replaced {
                batch.message = format!("已跳过 {count} 条受限片源，正在补选。");
                "replaced"
            } else {
                let reason = if exhausted {
                    "本频道来源检查预算已用完，保留 1 个缺额。"
                } else {
                    "符合规则的备选已用完，保留 1 个缺额。"
                };
                self.update_job_tx(&tx, id, |j| {
                    j.archived = true;
                    j.message = reason.into();
                    Ok(())
                })?;
                let member = &mut batch.members[index];
                member.state = MemberState::Released;
                member.message = reason.into();
                batch
                    .pipeline
                    .as_mut()
                    .ok_or_else(stale)?
                    .attempts
                    .push(AutomationAttempt {
                        slot,
                        resource: source,
                        job: Some(id.into()),
                        code: error.code.clone(),
                        message: reason.into(),
                    });
                batch.message = reason.into();
                if exhausted {
                    "budget_exhausted"
                } else {
                    "no_candidate"
                }
            }
        };
        record.save(&tx, &batch.id)?;
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        drop(data);
        for event in events {
            crate::diagnostic_events::emit(event);
        }
        Ok((count, decision))
    }
}
