use super::*;
use crate::publisher::automation::AutomationBatch;
use crate::publisher::{CleanupFile, DeletePreview, DeleteResult, DeletedJob};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};

pub(super) const TABLES: &str = "
CREATE TABLE IF NOT EXISTS deleted_jobs(id TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS retained_uploads(job_id TEXT PRIMARY KEY NOT NULL,google_account_id TEXT NOT NULL,channel_id TEXT NOT NULL,video_id TEXT NOT NULL,retained_at REAL NOT NULL,evidence BLOB NOT NULL,baseline_acknowledged INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS generated_files(job_id TEXT NOT NULL REFERENCES jobs(id),path TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(job_id,path));";

pub(super) fn is_deleted(db: &Connection, id: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM deleted_jobs WHERE id=?1)",
        [id],
        |r| r.get(0),
    )?)
}

fn preview(
    store: &Workspace,
    data: &Data,
    ids: &[String],
    retain_uploads: bool,
) -> Result<DeletePreview> {
    crate::publisher::local_workspace::validate_ids(ids)?;
    let secrets = store.secret_map(data)?;
    let jobs = ids
        .iter()
        .map(|id| store.read_job(&data.connection, id))
        .collect::<Result<Vec<_>>>()?;
    for job in &jobs {
        let in_batch = automation::ownership::lifecycle_locked(&data.connection, job)?;
        let upload_unresolved = secrets.contains_key(&format!("upload_{}", job.id))
            || (!job.youtube_id.is_empty() && job.state != JobState::Done);
        let reason = if job.state.busy() {
            Some("该任务正在排队或执行，请先暂停任务后重新核对。")
        } else if in_batch {
            Some("该任务仍属于未结束的自动批次，请先结束该批次后重新核对。")
        } else if upload_unresolved && !retain_uploads {
            Some("该任务保留了待核对的上传记录，请先核对原视频及上传结果，再删除任务。")
        } else if retain_uploads && !upload_unresolved {
            Some("该任务没有待核对上传，请重新打开普通删除确认。")
        } else {
            None
        };
        if let Some(reason) = reason {
            return Err(Error::business("delete_locked", reason));
        }
    }
    let mut files = Vec::new();
    for job in &jobs {
        files.extend(super::process::download_staging_files(
            &data.connection,
            job,
        )?);
        let mut query = data
            .connection
            .prepare("SELECT body FROM generated_files WHERE job_id=?1 ORDER BY path")?;
        for row in query.query_map([&job.id], |r| r.get::<_, String>(0))? {
            files.push(serde_json::from_str::<CleanupFile>(&row?)?);
        }
        let old: Option<String> = data
            .connection
            .query_row(
                "SELECT body FROM generated_media WHERE job_id=?1",
                [&job.id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(old) = old {
            let media: super::process::GeneratedMedia = serde_json::from_str(&old)?;
            if !files.iter().any(|f| Path::new(&f.path) == media.path) {
                files.push(super::process::cleanup_record(media));
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files.dedup_by(|a, b| a.path == b.path);
    // Every surviving reference, including a completed task, protects its files.
    let others = store.read_jobs(&data.connection)?;
    files.retain(|file| {
        !others.iter().filter(|j| !ids.contains(&j.id)).any(|j| {
            [
                &j.video_path,
                &j.cover_path,
                &j.reference_path,
                &j.source_cover_path,
            ]
            .iter()
            .any(|p| same_file(p, &file.path))
        })
    });
    // Bind consent to the exact upload checkpoint as well as the task. A late session
    // update must invalidate a local-only removal, even when the job body is unchanged.
    let uploads = jobs
        .iter()
        .map(|j| secrets.get(&format!("upload_{}", j.id)))
        .collect::<Vec<_>>();
    let token = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            &store.owner,
            retain_uploads,
            &jobs,
            &files,
            uploads
        ))?)
    );
    Ok(DeletePreview {
        ids: ids.to_vec(),
        names: jobs.iter().map(|j| j.title.clone()).collect(),
        files,
        token,
    })
}

pub(super) fn same_file(a: &str, b: &str) -> bool {
    !a.is_empty()
        && (Path::new(a) == Path::new(b)
            || Path::new(a)
                .canonicalize()
                .ok()
                .zip(Path::new(b).canonicalize().ok())
                .is_some_and(|(a, b)| a == b))
}

#[cfg(test)]
mod tests;

impl Workspace {
    pub(in crate::publisher) fn deletion_preview(&self, ids: &[String]) -> Result<DeletePreview> {
        let data = self.lock()?;
        preview(self, &data, ids, false)
    }

    pub(in crate::publisher) fn retained_upload_deletion_preview(
        &self,
        ids: &[String],
    ) -> Result<DeletePreview> {
        let data = self.lock()?;
        preview(self, &data, ids, true)
    }

    pub(in crate::publisher) fn delete_jobs_retaining_upload(
        &self,
        ids: &[String],
        token: &str,
    ) -> Result<DeleteResult> {
        // Keeping files is mandatory here: this stops local tracking, not remote upload
        // recovery. The evidence and original media must remain available for inspection.
        self.delete_checked(ids, token, false, true)
    }

    pub(in crate::publisher) fn delete_jobs(
        &self,
        ids: &[String],
        token: &str,
        cleanup: bool,
    ) -> Result<DeleteResult> {
        self.delete_checked(ids, token, cleanup, false)
    }

    fn delete_checked(
        &self,
        ids: &[String],
        token: &str,
        cleanup: bool,
        retain_uploads: bool,
    ) -> Result<DeleteResult> {
        crate::publisher::local_workspace::validate_ids(ids)?;
        let data = self.lock()?;
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let mut previous = Vec::new();
        for id in ids {
            let body: Option<String> = data
                .connection
                .query_row("SELECT body FROM deleted_jobs WHERE id=?1", [id], |r| {
                    r.get(0)
                })
                .optional()?;
            if let Some(body) = body {
                previous.push(serde_json::from_str::<DeletedJob>(&body)?);
            }
        }
        if previous.len() == ids.len() && previous.iter().all(|r| r.deletion_token == token) {
            return Ok(DeleteResult {
                deleted: ids.len(),
                records: previous,
            });
        }
        let checked = preview(self, &data, ids, retain_uploads)?;
        if checked.token != token {
            return Err(Error::business(
                "delete_changed",
                "任务或文件清单已变化，请重新打开删除确认。",
            ));
        }
        let mut records = Vec::new();
        for (id, name) in checked.ids.iter().zip(checked.names) {
            let job = self.read_job(&data.connection, id)?;
            records.push(DeletedJob {
                id: id.clone(),
                name,
                deleted_at: now(),
                deletion_token: token.into(),
                files: if cleanup {
                    checked
                        .files
                        .iter()
                        .filter(|f| Path::new(&f.folder) == Path::new(&job.work_dir))
                        .cloned()
                        .collect()
                } else {
                    Vec::new()
                },
            });
        }
        let candidates = super::local_videos::read_candidates(&data.connection)?;
        let deleted_video_paths = ids
            .iter()
            .map(|id| {
                self.read_job(&data.connection, id)
                    .map(|job| job.video_path)
            })
            .collect::<Result<Vec<_>>>()?;
        // preview refreshed the ownership index in this transaction.
        let mut batches_query = tx.prepare(
            "SELECT body FROM automation_batches WHERE id IN (
                SELECT i.batch_id FROM json_each(?1) jobs
                JOIN automation_job_index i ON i.job_id = jobs.value
            )",
        )?;
        let mut batches = batches_query
            .query_map([serde_json::to_string(ids)?], |r| r.get::<_, String>(0))?
            .map(|r| Ok(serde_json::from_str::<AutomationBatch>(&r?)?))
            .collect::<Result<Vec<_>>>()?;
        drop(batches_query);
        // Seal before any deletion. The encrypted evidence and tombstone are committed
        // in the same SQLite transaction, avoiding a vault/database crash window.
        let mut retained = Vec::new();
        if retain_uploads {
            let secrets = self.secret_map(&data)?;
            for id in ids {
                let job = self.read_job(&data.connection, id)?;
                let process: Option<String> = data
                    .connection
                    .query_row("SELECT body FROM job_process WHERE id=?1", [id], |r| {
                        r.get(0)
                    })
                    .optional()?;
                let evidence = serde_json::json!({
                    "version": 1,
                    "decision": "stop_local_tracking_keep_remote_unknown",
                    "job": job,
                    "upload": secrets.get(&format!("upload_{id}")),
                    "process": process,
                });
                let entropy = format!("publisher-retained-upload-v1:{id}");
                let encrypted = data
                    .secrets
                    .seal(&serde_json::to_vec(&evidence)?, entropy.as_bytes())?;
                // Verify the actual encrypted bytes before allowing the job to disappear.
                if data.secrets.unseal(&encrypted, entropy.as_bytes())?
                    != serde_json::to_vec(&evidence)?
                {
                    return Err(Error::business(
                        "upload_evidence_failed",
                        "上传记录未能安全保留，任务没有删除，请重试。",
                    ));
                }
                retained.push((job, encrypted));
            }
        }
        for (job, encrypted) in retained {
            tx.execute(
                "INSERT INTO retained_uploads(job_id,google_account_id,channel_id,video_id,retained_at,evidence) VALUES(?1,?2,?3,?4,?5,?6)",
                params![
                    job.id,
                    job.google_account_id,
                    job.channel_id,
                    job.youtube_id,
                    now(),
                    encrypted
                ],
            )?;
        }
        for record in &records {
            let job = self.read_job(&tx, &record.id)?;
            if !job.youtube_id.is_empty() {
                // A historical Done record may predate the upload ledger. Keep its
                // unknown daily slot instead of losing it when the task is removed.
                tx.execute(
                    "INSERT OR IGNORE INTO upload_ledger VALUES(?1,?2,?3,NULL,NULL)",
                    params![job.youtube_id, job.id, job.channel_id],
                )?;
            }
            tx.execute(
                "INSERT INTO deleted_jobs VALUES(?1,?2)",
                params![record.id, serde_json::to_string(record)?],
            )?;
            for table in [
                "job_process",
                "generated_media",
                "generated_files",
                "download_staging",
            ] {
                let column = if table == "job_process" {
                    "id"
                } else {
                    "job_id"
                };
                tx.execute(
                    &format!("DELETE FROM {table} WHERE {column}=?1"),
                    [&record.id],
                )?;
            }
            tx.execute("DELETE FROM jobs WHERE id=?1", [&record.id])?;
        }
        for mut candidate in candidates.into_iter().filter(|c| {
            c.job_id.as_ref().is_some_and(|id| ids.contains(id))
                || deleted_video_paths
                    .iter()
                    .any(|path| same_file(path, &c.path))
        }) {
            candidate.state = "deleted".into();
            candidate.message = "任务已删除，可显式重新导入".into();
            super::local_videos::write_candidate(&tx, &candidate)?;
        }
        for batch in &mut batches {
            let mut changed = false;
            for member in &mut batch.members {
                if member.job_id.as_ref().is_some_and(|id| ids.contains(id)) {
                    member.message = "任务已删除，原发布记录保留".into();
                    changed = true;
                }
            }
            if changed {
                tx.execute(
                    "UPDATE automation_batches SET body=?1 WHERE id=?2",
                    params![serde_json::to_string(batch)?, batch.id],
                )?;
            }
        }
        tx.commit()?;
        drop(data);
        for record in &records {
            self.retry_deleted_cleanup(&record.id)?;
        }
        Ok(DeleteResult {
            deleted: ids.len(),
            records: self
                .deleted_jobs()?
                .into_iter()
                .filter(|r| ids.contains(&r.id))
                .collect(),
        })
    }

    pub(in crate::publisher) fn deleted_jobs(&self) -> Result<Vec<DeletedJob>> {
        let data = self.lock()?;
        let mut query = data
            .connection
            .prepare("SELECT body FROM deleted_jobs ORDER BY rowid DESC")?;
        query
            .query_map([], |r| r.get::<_, String>(0))?
            .map(|r| Ok(serde_json::from_str(&r?)?))
            .collect()
    }

    pub(in crate::publisher) fn retry_deleted_cleanup(&self, id: &str) -> Result<DeletedJob> {
        self.clean_deleted_record(id, &AtomicBool::new(false))
    }

    fn clean_deleted_record(&self, id: &str, stop: &AtomicBool) -> Result<DeletedJob> {
        // Hold the writer lock through revalidation and deletion so imports/edits cannot
        // create a new reference between the reference check and removing a file.
        let data = self.lock()?;
        let body: String =
            data.connection
                .query_row("SELECT body FROM deleted_jobs WHERE id=?1", [id], |r| {
                    r.get(0)
                })?;
        let mut record: DeletedJob = serde_json::from_str(&body)?;
        let jobs = self.read_jobs(&data.connection)?;
        for index in 0..record.files.len() {
            if stop.load(Ordering::SeqCst) {
                break;
            }
            let file = &mut record.files[index];
            if file.state == "cleaned" {
                continue;
            }
            file.attempts += 1;
            let shared = jobs.iter().any(|j| {
                [
                    &j.video_path,
                    &j.cover_path,
                    &j.reference_path,
                    &j.source_cover_path,
                ]
                .iter()
                .any(|p| same_file(p, &file.path))
            });
            let result = if shared {
                Err(Error::business(
                    "cleanup_identity",
                    "其他任务正在引用该文件，已保留。",
                ))
            } else {
                super::process::remove_registered_file(file, stop)
            };
            match result {
                Ok(()) => {
                    file.state = "cleaned".into();
                    file.message = "已清理".into();
                }
                Err(error) => {
                    if error.code == "cancelled" {
                        file.attempts = file.attempts.saturating_sub(1);
                        break;
                    }
                    file.state = if error.code == "cleanup_identity" {
                        "retained"
                    } else {
                        "failed"
                    }
                    .into();
                    file.message = if error.code == "cleanup_identity" {
                        error.message
                    } else {
                        "文件暂时无法清理，已保留，可稍后重试。".into()
                    };
                }
            }
            data.connection.execute(
                "UPDATE deleted_jobs SET body=?1 WHERE id=?2",
                params![serde_json::to_string(&record)?, id],
            )?;
        }
        Ok(record)
    }

    pub(in crate::publisher) fn resume_deleted_cleanup(&self, stop: &AtomicBool) -> Result<()> {
        for record in self.deleted_jobs()? {
            if stop.load(Ordering::SeqCst) {
                break;
            }
            if record
                .files
                .iter()
                .any(|f| matches!(f.state.as_str(), "pending" | "failed") && f.attempts < 3)
            {
                self.clean_deleted_record(&record.id, stop)?;
            }
        }
        Ok(())
    }
}
