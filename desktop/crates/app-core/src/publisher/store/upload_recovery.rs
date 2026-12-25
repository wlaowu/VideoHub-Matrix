use super::*;
use crate::publisher::{
    Stage, UploadSession,
    automation::{AutomationBatch, AutomationState, MemberState, UploadRecovery, job_fingerprint},
};
use rusqlite::{Transaction, TransactionBehavior};
use serde_json::Value;

type Secrets = BTreeMap<String, Value>;
const RESET_UNDO: &str = "videobuddy_upload_reset_undo_v1";

#[derive(Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ResetUndo {
    job_id: String,
    before_nonce: Option<String>,
    checkpoint: Value,
}

// SQLite owns the commit decision. The encrypted undo entry is durable before SQLite
// commits, so even a process exit between writes always resolves to one complete outcome.
pub(super) fn reconcile_secrets(db: &Connection, mut map: Secrets) -> Result<Secrets> {
    if let Some(value) = map.remove(RESET_UNDO) {
        let undo: ResetUndo = serde_json::from_value(value)?;
        let needs_undo: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM jobs WHERE id=?1 AND json_extract(body, '$.upload_reset_nonce') IS ?2)",
            params![undo.job_id,undo.before_nonce], |r| r.get(0),
        )?;
        if needs_undo {
            map.insert(format!("upload_{}", undo.job_id), undo.checkpoint);
        }
    }
    Ok(map)
}

pub(in crate::publisher) struct RecoveryGuard {
    pub job: Job,
    checkpoint: Option<Value>,
    // Include membership even on a historical job without its own member marker.
    batch: Option<(String, u64, String)>,
}
impl RecoveryGuard {
    pub(in crate::publisher) fn belongs_to_batch(&self) -> bool {
        self.batch.is_some()
    }
    pub fn session(&self) -> Result<Option<UploadSession>> {
        self.checkpoint
            .clone()
            .map(serde_json::from_value)
            .transpose()
            .map_err(Into::into)
    }
    fn matches(&self, other: &Self) -> Result<()> {
        if self.batch != other.batch
            || self.checkpoint != other.checkpoint
            || serde_json::to_value(&self.job)? != serde_json::to_value(&other.job)?
        {
            return Err(changed());
        }
        Ok(())
    }
}

fn changed() -> Error {
    Error::business(
        "recovery_changed",
        "任务、上传检查点或原批次已变化，请重新核对。",
    )
}

// A freshly appended f64 history timestamp can round on its first JSON read.
// Compare the publication and its identity, never diagnostic progress or clocks.
fn same_publish_attempt(before: &Job, expected: &Job) -> Result<bool> {
    Ok(before.id == expected.id
        && before.owner_id == expected.owner_id
        && before.product_id == expected.product_id
        && before.stage == expected.stage
        && before.state == expected.state
        && before.youtube_id == expected.youtube_id
        && before.publish_enqueue_nonce == expected.publish_enqueue_nonce
        && before.upload_reset_nonce == expected.upload_reset_nonce
        && before.source_url == expected.source_url
        && before.cover_uploaded == expected.cover_uploaded
        && before.automation_member == expected.automation_member
        && job_fingerprint(before)? == job_fingerprint(expected)?)
}

enum Decision<'a> {
    Bind(&'a str),
    Reset,
    ReleaseMissing,
}

impl Workspace {
    fn read_recovery(
        &self,
        data: &Data,
        id: &str,
    ) -> Result<(RecoveryGuard, Option<AutomationBatch>)> {
        let job = self.read_job(&data.connection, id)?;
        if job.archived || job.state.busy() || job.state == JobState::Done {
            return Err(changed());
        }
        let batch = automation::ownership::job_batch_owner(&data.connection, &job)?;
        let stamp = if let Some(b) = &batch {
            if !matches!(
                b.state,
                AutomationState::Paused | AutomationState::Attention | AutomationState::Ended
            ) || b.manual_retry.is_some()
                || data.connection.query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM automation_batches b, json_each(b.body,'$.members') m
                        JOIN jobs j ON j.id = m.value ->> 'job_id'
                        WHERE b.id=?1 AND j.body ->> 'state' IN ('queued','running','waiting')
                    )",
                    [&b.id],
                    |r| r.get::<_, bool>(0),
                )?
            {
                return Err(Error::business(
                    "recovery_batch_active",
                    "请在原批次安全暂停或结束后，再核对上传结果。",
                ));
            }
            let m = b
                .members
                .iter()
                .find(|m| {
                    m.job_id.as_deref() == Some(id)
                        && job
                            .automation_member
                            .as_ref()
                            .is_none_or(|member| member == &m.id)
                })
                .ok_or_else(changed)?;
            if matches!(m.state, MemberState::Done | MemberState::Released)
                || b.theater != job.theater
                || m.target.channel_id != job.channel_id
                || m.target.account_id != job.google_account_id
            {
                return Err(changed());
            }
            Some((b.id.clone(), b.revision, m.id.clone()))
        } else if job.automation_member.is_some() {
            return Err(changed());
        } else {
            None
        };
        let checkpoint = self.read_secret::<Value>(data, &format!("upload_{id}"))?;
        if job.youtube_id.is_empty() && checkpoint.is_none() {
            return Err(Error::business(
                "recovery_checkpoint_missing",
                "只有存在未确认上传记录的任务才能使用恢复核对。",
            ));
        }
        Ok((
            RecoveryGuard {
                job,
                checkpoint,
                batch: stamp,
            },
            batch,
        ))
    }
    pub(in crate::publisher) fn recovery_guard(&self, id: &str) -> Result<RecoveryGuard> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let (guard, _) = self.read_recovery(&data, id)?;
        tx.commit()?;
        Ok(guard)
    }
    pub(in crate::publisher) fn verify_recovery(&self, expected: &RecoveryGuard) -> Result<()> {
        expected.matches(&self.recovery_guard(&expected.job.id)?)
    }
    pub(in crate::publisher) fn bind_uploaded_video(
        &self,
        expected: &RecoveryGuard,
        video: &str,
    ) -> Result<()> {
        self.commit_recovery(expected, Decision::Bind(video))
    }
    pub(in crate::publisher) fn reset_empty_upload(&self, expected: &RecoveryGuard) -> Result<()> {
        self.commit_recovery(expected, Decision::Reset)
    }
    pub(in crate::publisher) fn release_missing_upload(
        &self,
        expected: &RecoveryGuard,
    ) -> Result<()> {
        self.commit_recovery(expected, Decision::ReleaseMissing)
    }

    fn commit_recovery(&self, expected: &RecoveryGuard, decision: Decision<'_>) -> Result<()> {
        let data = self.lock()?;
        let tx = Transaction::new_unchecked(&data.connection, TransactionBehavior::Immediate)?;
        let (current, batch) = self.read_recovery(&data, &expected.job.id)?;
        expected.matches(&current)?;
        let before = current.job;
        let mut job = before.clone();
        if let Some((_, _, member_id)) = &current.batch {
            job.automation_member = Some(member_id.clone());
        }
        let disposition = match decision {
            Decision::Bind(video) => {
                if !job.youtube_id.is_empty()
                    || current.checkpoint.is_none()
                    || !crate::publisher::rules::valid_video_id(video)
                {
                    return Err(changed());
                }
                if self
                    .read_jobs(&tx)?
                    .iter()
                    .any(|other| other.id != job.id && other.youtube_id == video)
                    || ledger_conflict(&tx, &job, video)?
                {
                    return Err(Error::business(
                        "recovery_video_taken",
                        "该 YouTube 视频已绑定另一个任务。",
                    ));
                }
                job.youtube_id = video.into();
                job.cover_uploaded = false;
                job.actual_visibility = None;
                job.stage = Stage::Uploaded;
                job.state = JobState::Paused;
                job.error_code.clear();
                job.message = "已核对并绑定已上传视频，继续时只补做该视频的剩余发布步骤。".into();
                UploadRecovery::BoundVideo
            }
            Decision::Reset | Decision::ReleaseMissing => {
                if matches!(decision, Decision::ReleaseMissing) {
                    if job.youtube_id.is_empty() || ledger_conflict(&tx, &job, &job.youtube_id)? {
                        return Err(changed());
                    }
                    tx.execute(
                        "INSERT OR IGNORE INTO upload_ledger VALUES(?1,?2,?3,NULL,NULL)",
                        params![job.youtube_id, job.id, job.channel_id],
                    )?;
                    job.message = format!(
                        "已解除原视频 {} 的本机上传关联。素材和上传记录保留。",
                        job.youtube_id
                    );
                } else {
                    if !job.youtube_id.is_empty() || current.checkpoint.is_none() {
                        return Err(changed());
                    }
                    job.message = "已按 Studio 核对结果解除旧上传会话。".into();
                }
                job.message.push_str(if batch.is_some() {
                    "需在原批次重新确认后方可重新上传。"
                } else {
                    "请重新审核后上传。"
                });
                job.youtube_id.clear();
                job.stage = Stage::None;
                job.state = JobState::Draft;
                job.reviewed = false;
                job.progress = 0.0;
                job.progress_known = false;
                job.cover_uploaded = false;
                job.actual_visibility = None;
                job.error_code.clear();
                job.action = None;
                job.run_started_at = 0.0;
                job.stage_started_at = 0.0;
                job.stage_timeout = 0;
                job.stage_index = 0;
                job.stage_count = 0;
                job.upload_reset_nonce = Some(new_id());
                UploadRecovery::RequiresApproval
            }
        };
        job.history.push(HistoryEntry {
            at: now(),
            state: job.state,
            stage: job.stage,
            message: job.message.clone(),
        });
        if job.history.len() > 80 {
            job.history.drain(..job.history.len() - 80);
        }
        // Materialize the logical vault before changing the previous SQL decision marker.
        let removal =
            if disposition == UploadRecovery::RequiresApproval && current.checkpoint.is_some() {
                Some(stage_removal(self.secret_map(&data)?, &before)?)
            } else {
                None
            };
        process::observe(&tx, &before, &job)?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job.id],
        )?;
        if let Some(mut b) = batch {
            let member = b
                .members
                .iter_mut()
                .find(|m| m.job_id.as_deref() == Some(&job.id))
                .ok_or_else(changed)?;
            // Binding an existing video never grants approval to edited material.
            if disposition == UploadRecovery::BoundVideo
                && let Some(frozen) = &member.job_fingerprint
                && *frozen != job_fingerprint(&before)?
            {
                return Err(changed());
            }
            member.state = MemberState::Attention;
            member.upload_recovery = Some(disposition);
            member.job_fingerprint = Some(job_fingerprint(&job)?);
            member.message.clone_from(&job.message);
            b.revision += 1;
            automation::write_batch(&tx, &b)?;
        }
        commit_with_removal(&data, tx, removal)
    }

    // Older releases saved Complete before source bookkeeping and Done. Only
    // recover a fully verified record. Batch members reconcile on their own dispatch.
    pub(super) fn recover_completed_upload(&self, job: &Job) -> Result<bool> {
        if job.stage != Stage::Complete
            || job.state == JobState::Done
            || !job.remote_publish_only()
            || job.actual_visibility != Some(job.visibility)
            || job.archived
            || job.demo
            || job.channel_id.is_empty()
            || job.automation_member.is_some()
            || automation::ownership::job_batch_owner(&self.lock()?.connection, job)?.is_some()
        {
            return Ok(false);
        }
        if let Err(error) = self.finish_verified_upload(job) {
            // A temporarily unavailable vault must not lock out the entire workspace.
            // Keep Complete and the original checkpoint for the next local recovery.
            self.update(&job.id, |current| {
                if serde_json::to_value(&*current)? != serde_json::to_value(job)? {
                    return Err(changed());
                }
                current.state = JobState::Error;
                current.error_code = error.code;
                current.message =
                    "发布已核验，本地收尾未完成。请检查本机存储后重新打开工作区，无需重新发布。"
                        .into();
                Ok(())
            })?;
        }
        Ok(true)
    }

    // Compare and consume under the vault lock, before any subsequent PUT.
    pub(in crate::publisher) fn change_publish_rejection(
        &self,
        expected: &Job,
        previous: Option<&str>,
        next: Option<String>,
    ) -> Result<()> {
        let data = self.lock()?;
        let tx = Transaction::new_unchecked(&data.connection, TransactionBehavior::Immediate)?;
        let job = self.read_job(&tx, &expected.id)?;
        if job.stage != Stage::Publishing
            || !job.remote_publish_only()
            || !same_publish_attempt(&job, expected)?
        {
            return Err(changed());
        }
        let mut secrets = self.secret_map(&data)?;
        let slot = format!("upload_{}", job.id);
        let mut session: UploadSession = secrets
            .remove(&slot)
            .map(serde_json::from_value)
            .transpose()?
            .unwrap_or_default();
        if session.rejected_publish_baseline.as_deref() != previous {
            return Err(changed());
        }
        session.rejected_publish_baseline = next;
        secrets.insert(slot, serde_json::to_value(session)?);
        data.secrets.write(&serde_json::to_vec(&secrets)?)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn finish_verified_upload(&self, expected: &Job) -> Result<()> {
        let data = self.lock()?;
        let tx = Transaction::new_unchecked(&data.connection, TransactionBehavior::Immediate)?;
        let before = self.read_job(&tx, &expected.id)?;
        if !before.remote_publish_only()
            || before.channel_id.is_empty()
            || !matches!(before.stage, Stage::Publishing | Stage::Complete)
            || (before.stage == Stage::Complete
                && before.actual_visibility != Some(before.visibility))
            || !same_publish_attempt(&before, expected)?
        {
            return Err(changed());
        }
        if before.state == JobState::Done {
            return Ok(());
        }
        let secrets = self.secret_map(&data)?;
        let removal = if let Some(value) = secrets.get(&format!("upload_{}", before.id)) {
            let session: UploadSession = serde_json::from_value(value.clone())?;
            if session
                .channel_id
                .as_ref()
                .is_some_and(|c| c != &before.channel_id)
                || session.google_account_id.as_ref().is_some_and(|a| {
                    !before.google_account_id.is_empty() && a != &before.google_account_id
                })
            {
                return Err(changed());
            }
            Some(stage_removal(secrets, &before)?)
        } else {
            None
        };
        if let Ok(source) = crate::publisher::video_id(&before.source_url) {
            // A historical repair must not replace a more recent association.
            let statement = if before.stage == Stage::Complete {
                "INSERT OR IGNORE INTO published_sources VALUES(?1,?2,?3)"
            } else {
                "INSERT OR REPLACE INTO published_sources VALUES(?1,?2,?3)"
            };
            tx.execute(
                statement,
                params![before.channel_id, source, before.youtube_id],
            )?;
        }
        let (_, events) = self.update_job_tx(&tx, &before.id, |j| {
            j.actual_visibility = Some(j.visibility);
            j.stage = Stage::Complete;
            j.state = JobState::Done;
            j.progress = 100.0;
            j.error_code.clear();
            j.message = "视频和封面已上传，发布设置已确认".into();
            if removal.is_some() {
                j.upload_reset_nonce = Some(new_id());
            }
            Ok(())
        })?;
        commit_with_removal(&data, tx, removal)?;
        drop(data);
        for event in events {
            crate::diagnostic_events::emit(event);
        }
        Ok(())
    }
}

fn stage_removal(mut secrets: Secrets, before: &Job) -> Result<Vec<u8>> {
    let checkpoint = secrets
        .remove(&format!("upload_{}", before.id))
        .ok_or_else(changed)?;
    secrets.insert(
        RESET_UNDO.into(),
        serde_json::to_value(ResetUndo {
            job_id: before.id.clone(),
            before_nonce: before.upload_reset_nonce.clone(),
            checkpoint,
        })?,
    );
    Ok(serde_json::to_vec(&secrets)?)
}

fn commit_with_removal(data: &Data, tx: Transaction<'_>, removal: Option<Vec<u8>>) -> Result<()> {
    if let Some(staged) = &removal {
        data.secrets.write(staged)?;
    }
    tx.commit()?;
    if removal.is_some() {
        // This is only compaction. A concurrent checkpoint may already have replaced this
        // undo entry; acquire the writer lock again and compact only the *current* vault.
        let _ = compact_undo(data);
    }
    Ok(())
}

fn compact_undo(data: &Data) -> Result<()> {
    let tx = Transaction::new_unchecked(&data.connection, TransactionBehavior::Immediate)?;
    let current: Secrets = serde_json::from_slice(&data.secrets.read()?)?;
    if current.contains_key(RESET_UNDO) {
        data.secrets
            .write(&serde_json::to_vec(&reconcile_secrets(&tx, current)?)?)?;
    }
    tx.commit()?;
    Ok(())
}

fn ledger_conflict(db: &Connection, job: &Job, video: &str) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM upload_ledger WHERE video_id=?1 AND (job_id!=?2 OR channel_id!=?3) UNION ALL SELECT 1 FROM retained_uploads WHERE video_id=?1 AND job_id!=?2)",params![video,job.id,job.channel_id],|r|r.get(0))?)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[derive(Default)]
    struct Vault {
        bytes: Mutex<Vec<u8>>,
        fail: AtomicBool,
        fail_compaction: AtomicBool,
    }
    impl SecretStorage for Vault {
        fn read(&self) -> Result<Vec<u8>> {
            Ok(self.bytes.lock().unwrap().clone())
        }
        fn write(&self, value: &[u8]) -> Result<()> {
            let compaction = self.fail_compaction.load(Ordering::SeqCst)
                && serde_json::from_slice::<Secrets>(&self.bytes.lock().unwrap())
                    .is_ok_and(|s| s.contains_key(RESET_UNDO));
            if self.fail.load(Ordering::SeqCst) || compaction {
                return Err(Error::business(
                    "synthetic_vault_failure",
                    "synthetic write failure",
                ));
            }
            *self.bytes.lock().unwrap() = value.to_vec();
            Ok(())
        }
    }

    #[test]
    fn upload_repair_reopens_verified_manual_job_and_finishes_local_cleanup_once() {
        let temp = tempfile::tempdir().unwrap();
        let vault = Arc::new(Vault::default());
        let open = || {
            Workspace::open(
                temp.path(),
                &temp.path().join("output"),
                None,
                vault.clone(),
                true,
            )
            .unwrap()
        };
        let store = open();
        let job = store
            .add(Job {
                stage: Stage::Complete,
                state: JobState::Error,
                youtube_id: "ABCDEFGHIJK".into(),
                channel_id: "UC-one".into(),
                cover_uploaded: true,
                source_url: "https://youtu.be/ZYXWVUTSRQP".into(),
                error_code: "storage".into(),
                ..Default::default()
            })
            .unwrap();
        store
            .update(&job.id, |j| {
                j.actual_visibility = Some(j.visibility);
                Ok(())
            })
            .unwrap();
        let slot = format!("upload_{}", job.id);
        store
            .set_secret(&slot, Some(&UploadSession::default()))
            .unwrap();
        drop(store);
        vault.fail.store(true, Ordering::SeqCst);
        let pending = open();
        assert_eq!(pending.get(&job.id).unwrap().state, JobState::Error);
        assert!(pending.secret::<Value>(&slot).unwrap().is_some());
        assert!(pending.process_details(&job.id).unwrap().cleanup.is_none());
        drop(pending);
        vault.fail.store(false, Ordering::SeqCst);
        let store = open();
        let done = store.get(&job.id).unwrap();
        assert_eq!(done.state, JobState::Done);
        assert!(done.error_code.is_empty());
        assert_eq!(
            store.published_sources("UC-one").unwrap()["ZYXWVUTSRQP"],
            "ABCDEFGHIJK"
        );
        assert!(store.secret::<Value>(&slot).unwrap().is_none());
        assert!(store.process_details(&job.id).unwrap().cleanup.is_some());
        drop(store);
        assert_eq!(
            open().get(&job.id).unwrap().history.len(),
            done.history.len()
        );
    }

    #[test]
    fn upload_repair_failed_vault_commit_retains_publishing_and_source_until_retry() {
        let temp = tempfile::tempdir().unwrap();
        let vault = Arc::new(Vault::default());
        let store = Workspace::open(
            temp.path(),
            &temp.path().join("output"),
            None,
            vault.clone(),
            false,
        )
        .unwrap();
        let job = store
            .add(Job {
                stage: Stage::Publishing,
                state: JobState::Running,
                youtube_id: "ABCDEFGHIJK".into(),
                channel_id: "UC-one".into(),
                source_url: "https://youtu.be/ZYXWVUTSRQP".into(),
                cover_uploaded: true,
                ..Default::default()
            })
            .unwrap();
        let slot = format!("upload_{}", job.id);
        store
            .set_secret(&slot, Some(&UploadSession::default()))
            .unwrap();
        vault.fail.store(true, Ordering::SeqCst);
        assert_eq!(
            store.finish_verified_upload(&job).unwrap_err().code,
            "synthetic_vault_failure"
        );
        let unchanged = store.get(&job.id).unwrap();
        assert_eq!(unchanged.stage, Stage::Publishing);
        assert!(unchanged.actual_visibility.is_none());
        assert!(store.secret::<Value>(&slot).unwrap().is_some());
        assert!(store.published_sources("UC-one").unwrap().is_empty());
        assert!(store.process_details(&job.id).unwrap().cleanup.is_none());
        vault.fail.store(false, Ordering::SeqCst);
        store.finish_verified_upload(&unchanged).unwrap();
        assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
        assert!(store.secret::<Value>(&slot).unwrap().is_none());
        assert_eq!(
            store.published_sources("UC-one").unwrap()["ZYXWVUTSRQP"],
            "ABCDEFGHIJK"
        );
    }

    #[test]
    fn reset_storage_failure_retains_job_secret_and_ledger_then_can_retry() {
        for sql_failure in [false, true] {
            let temp = tempfile::tempdir().unwrap();
            let vault = Arc::new(Vault::default());
            let store = Workspace::open(
                temp.path(),
                &temp.path().join("output"),
                None,
                vault.clone(),
                false,
            )
            .unwrap();
            let job = store
                .add(Job {
                    title: "合成恢复验收".into(),
                    youtube_id: "ABCDEFGHIJK".into(),
                    state: JobState::Error,
                    stage: super::super::super::Stage::Uploaded,
                    channel_id: "UC-one".into(),
                    ..Job::default()
                })
                .unwrap();
            store
                .set_secret(
                    &format!("upload_{}", job.id),
                    Some(&serde_json::json!({"url":"https://www.googleapis.com/upload/synthetic"})),
                )
                .unwrap();
            let job = store.get(&job.id).unwrap();
            let db = Connection::open(temp.path().join("workspace.sqlite3")).unwrap();
            let original: String = db
                .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))
                .unwrap();
            let secret = vault.read().unwrap();
            if sql_failure {
                db.execute_batch("CREATE TRIGGER reject_reset BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT,'synthetic storage failure'); END").unwrap();
            } else {
                vault.fail.store(true, Ordering::SeqCst);
            }
            assert!(
                store
                    .release_missing_upload(&store.recovery_guard(&job.id).unwrap())
                    .is_err()
            );
            assert_eq!(vault.read().unwrap(), secret);
            assert_eq!(
                db.query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r
                    .get::<_, String>(0))
                    .unwrap(),
                original
            );
            assert_eq!(
                db.query_row("SELECT count(*) FROM upload_ledger", [], |r| r
                    .get::<_, u32>(0))
                    .unwrap(),
                0
            );
            vault.fail.store(false, Ordering::SeqCst);
            if sql_failure {
                db.execute_batch("DROP TRIGGER reject_reset").unwrap();
            }
            store
                .release_missing_upload(&store.recovery_guard(&job.id).unwrap())
                .unwrap();
            assert!(store.get(&job.id).unwrap().youtube_id.is_empty());
            assert!(
                store
                    .secret::<serde_json::Value>(&format!("upload_{}", job.id))
                    .unwrap()
                    .is_none()
            );
            assert_eq!(
                db.query_row(
                    "SELECT count(*) FROM upload_ledger WHERE day IS NULL",
                    [],
                    |r| r.get::<_, u32>(0)
                )
                .unwrap(),
                1
            );
        }
    }
    #[test]
    fn staged_vault_recovers_both_sides_of_sql_commit_and_keeps_other_secrets() {
        for commit in [false, true] {
            let temp = tempfile::tempdir().unwrap();
            let output = temp.path().join("output");
            let vault = Arc::new(Vault::default());
            let store = Workspace::open(temp.path(), &output, None, vault.clone(), false).unwrap();
            let job = store
                .add(Job {
                    reviewed: true,
                    state: JobState::Error,
                    ..Job::default()
                })
                .unwrap();
            let checkpoint = serde_json::json!({"creating":true});
            let slot = format!("upload_{}", job.id);
            store.set_secret(&slot, Some(&checkpoint)).unwrap();
            store.set_secret("unrelated", Some(&"keep")).unwrap();
            let db = Connection::open(temp.path().join("workspace.sqlite3")).unwrap();
            if !commit {
                // Failure is deferred until COMMIT, after the vault staged its undo.
                db.execute_batch("CREATE TABLE test_parent(id INTEGER PRIMARY KEY);
                    CREATE TABLE test_child(ref_id INTEGER REFERENCES test_parent(id) DEFERRABLE INITIALLY DEFERRED);
                    CREATE TRIGGER test_commit AFTER UPDATE ON jobs BEGIN INSERT INTO test_child VALUES(1); END;").unwrap();
            } else {
                vault.fail_compaction.store(true, Ordering::SeqCst);
            }
            let guard = store.recovery_guard(&job.id).unwrap();
            assert_eq!(store.reset_empty_upload(&guard).is_ok(), commit);
            let physical: Secrets = serde_json::from_slice(&vault.read().unwrap()).unwrap();
            assert!(physical.contains_key(RESET_UNDO));
            assert!(!physical.contains_key(&slot));
            drop(store);
            if !commit {
                db.execute_batch(
                    "DROP TRIGGER test_commit; DROP TABLE test_child; DROP TABLE test_parent;",
                )
                .unwrap();
            }
            drop(db);
            vault.fail_compaction.store(false, Ordering::SeqCst);
            let reopened =
                Workspace::open(temp.path(), &output, None, vault.clone(), true).unwrap();
            assert_eq!(reopened.get(&job.id).unwrap().reviewed, !commit);
            assert_eq!(
                reopened.secret::<Value>(&slot).unwrap(),
                (!commit).then_some(checkpoint)
            );
            assert_eq!(
                reopened.secret::<String>("unrelated").unwrap().as_deref(),
                Some("keep")
            );
            let next = serde_json::json!({"url":"https://www.googleapis.com/upload/new"});
            reopened.set_secret(&slot, Some(&next)).unwrap();
            assert_eq!(reopened.secret::<Value>(&slot).unwrap(), Some(next));
            assert!(
                !serde_json::from_slice::<Secrets>(&vault.read().unwrap())
                    .unwrap()
                    .contains_key(RESET_UNDO)
            );
        }
    }
}
