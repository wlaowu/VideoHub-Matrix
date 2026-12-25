use super::*;

fn readonly() -> Error {
    Error::business(
        "automation_job_readonly",
        "该任务属于自动批次，请到资源库的原批次处理。",
    )
}

// Index the durable member and replacement history once per open. Only the changed batch
// is indexed by subsequent writes; unrelated manual jobs never require a JSON history scan.
pub(in crate::publisher::store) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch("
        CREATE TEMP TABLE automation_job_index(
            job_id TEXT NOT NULL, batch_id TEXT NOT NULL, PRIMARY KEY(job_id,batch_id)
        ) WITHOUT ROWID;
        CREATE INDEX temp.automation_job_index_batch ON automation_job_index(batch_id);
        CREATE TEMP VIEW automation_job_links AS
            SELECT b.id AS batch_id, m.value ->> 'job_id' AS job_id
            FROM main.automation_batches b, json_each(b.body,'$.members') m
            WHERE m.value ->> 'job_id' IS NOT NULL
            -- The final released job is both a member and an attempt. Index its ownership once.
            UNION
            SELECT b.id, a.value ->> 'job'
            FROM main.automation_batches b, json_each(b.body,'$.pipeline.attempts') a
            WHERE a.value ->> 'job' IS NOT NULL;
        CREATE TEMP TRIGGER automation_job_insert AFTER INSERT ON main.automation_batches BEGIN
            INSERT OR IGNORE INTO automation_job_index SELECT job_id,batch_id
                FROM automation_job_links WHERE batch_id=NEW.id;
        END;
        CREATE TEMP TRIGGER automation_job_update AFTER UPDATE ON main.automation_batches BEGIN
            DELETE FROM automation_job_index WHERE batch_id=OLD.id;
            INSERT OR IGNORE INTO automation_job_index SELECT job_id,batch_id
                FROM automation_job_links WHERE batch_id=NEW.id;
        END;
        CREATE TEMP TRIGGER automation_job_delete AFTER DELETE ON main.automation_batches BEGIN
            DELETE FROM automation_job_index WHERE batch_id=OLD.id;
        END;
        CREATE TEMP TABLE automation_job_index_version AS SELECT data_version FROM pragma_data_version;
        INSERT OR IGNORE INTO automation_job_index SELECT job_id,batch_id FROM automation_job_links;
    ")?;
    Ok(())
}

fn refresh_job_index(db: &Connection) -> Result<()> {
    let changed: bool = db.query_row(
        "SELECT v.data_version != p.data_version FROM automation_job_index_version v, pragma_data_version p",
        [], |r| r.get(0),
    )?;
    if changed {
        db.execute_batch("
            DELETE FROM automation_job_index;
            INSERT OR IGNORE INTO automation_job_index SELECT job_id,batch_id FROM automation_job_links;
            UPDATE automation_job_index_version SET data_version=(SELECT data_version FROM pragma_data_version);
        ")?;
    }
    Ok(())
}

pub(in crate::publisher) fn job_batch_owner(
    db: &Connection,
    job: &Job,
) -> Result<Option<AutomationBatch>> {
    // TEMP triggers observe this connection. Rebuild on a foreign connection's commit,
    // using the same read snapshot for the version, the membership and the returned batch.
    let snapshot = db
        .is_autocommit()
        .then(|| db.unchecked_transaction())
        .transpose()?;
    refresh_job_index(db)?;
    let body: Option<String> = db
        .query_row(
            "SELECT b.body FROM automation_job_index i JOIN automation_batches b ON b.id=i.batch_id
         WHERE i.job_id=?1
         ORDER BY (json_extract(b.body,'$.state') IN ('ended','completed')
                   AND json_extract(b.body,'$.manual_retry') IS NULL), b.rowid DESC LIMIT 1",
            [&job.id],
            |r| r.get(0),
        )
        .optional()?;
    let batch = body.map(|s| serde_json::from_str(&s)).transpose()?;
    if let Some(tx) = snapshot {
        tx.commit()?;
    }
    if batch.is_none() && job.automation_member.is_some() {
        return Err(readonly());
    }
    Ok(batch)
}

pub(in crate::publisher::store) fn require_manual(db: &Connection, job: &Job) -> Result<()> {
    if job.automation_member.is_some() || job_batch_owner(db, job)?.is_some() {
        return Err(readonly());
    }
    Ok(())
}

pub(in crate::publisher::store) fn lifecycle_locked(db: &Connection, job: &Job) -> Result<bool> {
    Ok(match job_batch_owner(db, job)? {
        Some(batch) => {
            batch.manual_retry.is_some()
                || !matches!(
                    batch.state,
                    AutomationState::Ended | AutomationState::Completed
                )
        }
        None => false,
    })
}

impl Workspace {
    pub(in crate::publisher) fn original_batch(&self, id: &str) -> Result<Option<AutomationBatch>> {
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        job_batch_owner(&data.connection, &job)
    }

    /// Older adopted jobs and replaced attempts can lack the marker on the job itself.
    pub(in crate::publisher) fn batch_owned_job_ids(
        &self,
    ) -> Result<std::collections::HashSet<String>> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        refresh_job_index(&tx)?;
        let ids = tx
            .prepare("SELECT id FROM jobs WHERE id IN (SELECT job_id FROM automation_job_index)")?
            .query_map([], |row| row.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        tx.commit()?;
        Ok(ids)
    }

    pub(in crate::publisher) fn require_manual_job(&self, id: &str) -> Result<()> {
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        require_manual(&data.connection, &job)
    }

    /// Call inside the original batch operation's execution exclusion, before resolving its key.
    pub(in crate::publisher) fn require_batch_paid_job(
        &self,
        batch_id: &str,
        revision: u64,
        member_id: &str,
        job_id: &str,
    ) -> Result<Job> {
        let data = self.lock()?;
        let job = self.read_job(&data.connection, job_id)?;
        let batch = crate::publisher::store::job_batch_owner(&data.connection, &job)?
            .ok_or_else(readonly)?;
        if batch.id != batch_id
            || batch.revision != revision
            || !matches!(
                batch.state,
                AutomationState::Paused | AutomationState::Attention | AutomationState::Ended
            )
            || batch.manual_retry.is_some()
            || job
                .automation_member
                .as_deref()
                .is_some_and(|id| id != member_id)
            || !batch.members.iter().any(|m| {
                m.id == member_id
                    && m.job_id.as_deref() == Some(job_id)
                    && m.target.channel_id == job.channel_id
                    && m.target.account_id == job.google_account_id
                    && !matches!(
                        m.state,
                        MemberState::Running | MemberState::Done | MemberState::Released
                    )
            })
            || job.archived
            || job.demo
            || job.state.busy()
            || job.state == JobState::Done
            || !job.youtube_id.is_empty()
            || self
                .read_secret::<serde_json::Value>(&data, &format!("upload_{job_id}"))?
                .is_some()
        {
            return Err(Error::business(
                "automation_member_changed",
                "请刷新原批次，在任务安全停止后核对仍未决的请求。",
            ));
        }
        Ok(job)
    }
}
