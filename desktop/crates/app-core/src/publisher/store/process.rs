use super::*;
use crate::diagnostic_events::Event;
use crate::publisher::process::{
    CleanupState, CleanupStatus, ProcessDetails, TransferDirection, TransferMetrics,
};
use sha2::{Digest, Sha256};
use std::io::Read;
#[cfg(test)]
mod tests;

pub(super) const TABLE: &str = "CREATE TABLE IF NOT EXISTS job_process(id TEXT PRIMARY KEY NOT NULL REFERENCES jobs(id), body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS generated_media(job_id TEXT PRIMARY KEY NOT NULL REFERENCES jobs(id), body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS download_staging(job_id TEXT PRIMARY KEY NOT NULL REFERENCES jobs(id), source TEXT NOT NULL, folder TEXT NOT NULL);";

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct GeneratedMedia {
    pub(super) path: PathBuf,
    pub(super) folder: PathBuf,
    pub(super) size: u64,
    pub(super) modified: u128,
    pub(super) sha256: String,
}

pub(super) fn cleanup_record(media: GeneratedMedia) -> crate::publisher::CleanupFile {
    crate::publisher::CleanupFile {
        path: media.path.to_string_lossy().into_owned(),
        folder: media.folder.to_string_lossy().into_owned(),
        size: media.size,
        modified: media.modified.to_string(),
        sha256: media.sha256,
        state: "pending".into(),
        message: String::new(),
        attempts: 0,
    }
}

pub(super) fn remove_registered_file(
    file: &crate::publisher::CleanupFile,
    stop: &std::sync::atomic::AtomicBool,
) -> Result<()> {
    let media = GeneratedMedia {
        path: file.path.clone().into(),
        folder: file.folder.clone().into(),
        size: file.size,
        modified: file
            .modified
            .parse()
            .map_err(|e| Error::internal("cleanup identity", e))?,
        sha256: file.sha256.clone(),
    };
    owned_path(&media)?;
    if !media.path.try_exists()? {
        return Ok(());
    }
    if file_identity(&media.path)? != (media.size, media.modified)
        || digest(&media.path, stop)? != media.sha256
    {
        return Err(Error::business(
            "cleanup_identity",
            "文件内容或身份已变化，已保留。",
        ));
    }
    owned_path(&media)?;
    if file_identity(&media.path)? != (media.size, media.modified) {
        return Err(Error::business(
            "cleanup_identity",
            "文件在核验期间发生变化，已保留。",
        ));
    }
    fs::remove_file(&media.path)?;
    Ok(())
}

fn read(db: &Connection, id: &str) -> Result<ProcessDetails> {
    let body: Option<String> = db
        .query_row("SELECT body FROM job_process WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .optional()?;
    body.map(|body| serde_json::from_str(&body).map_err(Into::into))
        .transpose()
        .map(Option::unwrap_or_default)
}
fn write(db: &Connection, id: &str, details: &ProcessDetails) -> Result<()> {
    db.execute(
        "INSERT INTO job_process VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
        params![id, serde_json::to_string(details)?],
    )?;
    Ok(())
}

pub(super) fn observe(db: &Connection, before: &Job, job: &Job) -> Result<Vec<Event>> {
    let mut details = read(db, &job.id)?;
    let previous = details
        .steps
        .last()
        .map(|step| (step.stage, step.started_at, step.state));
    details.observe(before, job, now());
    let mut events = Vec::new();
    if let Some((stage, started, crate::publisher::process::StepState::Running)) = previous
        && let Some(step) = details
            .steps
            .iter()
            .rev()
            .take(2)
            .find(|step| step.stage == stage && step.started_at == started)
        && let Some(ended) = step.ended_at
    {
        let mut event = stage_event(job, step, "stage_end");
        event.elapsed_ms = Some(((ended - started) * 1000.0).max(0.0) as u64);
        events.push(event);
    }
    if let Some(step) = details.steps.last()
        && previous
            .is_none_or(|(stage, started, _)| stage != step.stage || started != step.started_at)
    {
        events.push(stage_event(job, step, "stage_start"));
        if let Some(ended) = step.ended_at {
            let mut event = stage_event(job, step, "stage_end");
            event.elapsed_ms = Some(((ended - step.started_at) * 1000.0).max(0.0) as u64);
            events.push(event);
        }
    }
    if before.state != JobState::Done
        && job.state == JobState::Done
        && job.cover_uploaded
        && !job.youtube_id.is_empty()
        && job.actual_visibility == Some(job.visibility)
        && job.stage == crate::publisher::Stage::Complete
    {
        let owned: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM generated_media WHERE job_id=?1)",
            [&job.id],
            |row| row.get(0),
        )?;
        details.cleanup = Some(CleanupStatus {
            attempts: 0,
            state: if owned {
                CleanupState::Scheduled
            } else {
                CleanupState::Retained
            },
            due_at: owned.then(|| now() + 24.0 * 60.0 * 60.0),
            message: if owned {
                "发布已核验，24 小时后清理本软件下载的视频，保留封面及所有记录。"
            } else {
                "缺少软件生成文件的归属记录，文件继续保留。"
            }
            .into(),
        });
    }
    write(db, &job.id, &details)?;
    Ok(events)
}

fn stage_event(
    job: &Job,
    step: &crate::publisher::process::ProcessStep,
    name: &'static str,
) -> Event {
    use crate::publisher::process::StepState;
    let mut event = Event::new("publisher", name);
    event.correlation_id = Some(job.id.clone());
    event.data = serde_json::json!({ "task_id": job.id, "stage": step.stage, "state": step.state });
    if name == "stage_end" {
        if step.state == StepState::Failed && !job.error_code.is_empty() {
            event.failure(&job.error_code, None);
        } else if step.state == StepState::Paused {
            event.warning = true;
            event.failure(
                if job.error_code.is_empty() {
                    "paused"
                } else {
                    &job.error_code
                },
                None,
            );
        }
    }
    event
}

pub(super) fn file_identity(path: &Path) -> Result<(u64, u128)> {
    let stat = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    let link = {
        use std::os::windows::fs::MetadataExt;
        stat.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let link = stat.file_type().is_symlink();
    if !stat.is_file() || link {
        return Err(Error::business(
            "cleanup_identity",
            "文件归属无法核实，已保留文件。",
        ));
    }
    let modified = stat
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| Error::internal("file identity", e))?
        .as_nanos();
    Ok((stat.len(), modified))
}
pub(super) fn digest(path: &Path, stop: &std::sync::atomic::AtomicBool) -> Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        if stop.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(crate::publisher::media::cancelled());
        }
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
fn owned_path(media: &GeneratedMedia) -> Result<()> {
    // Check every descendant immediately before accessing the file. The task folder itself
    // must still be the canonical directory recorded when this app created the download.
    let mut parent = media.path.parent();
    while let Some(path) = parent {
        reject_reparse(path).map_err(|error| {
            if error.code == "output_path_invalid" {
                Error::business("cleanup_identity", "文件目录归属发生变化，文件继续保留。")
            } else {
                error
            }
        })?;
        if path == media.folder {
            break;
        }
        if !path.starts_with(&media.folder) {
            return Err(Error::business(
                "cleanup_identity",
                "文件目录已经改变，文件继续保留。",
            ));
        }
        parent = path.parent();
    }
    if !media.path.starts_with(&media.folder)
        || media.path == media.folder
        || media.folder.canonicalize()? != media.folder
    {
        return Err(Error::business(
            "cleanup_identity",
            "文件目录已经改变，文件继续保留。",
        ));
    }
    Ok(())
}

impl Workspace {
    pub(in crate::publisher) fn download_staging(&self, id: &str, source: &str) -> Result<PathBuf> {
        let root = self.folder(id)?.canonicalize()?;
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        if !job.state.busy() || crate::publisher::source_url(&job.source_url)? != source {
            return Err(crate::publisher::media::cancelled());
        }
        let existing: Option<(String, String)> = data
            .connection
            .query_row(
                "SELECT source,folder FROM download_staging WHERE job_id=?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        if let Some((previous_source, folder)) = existing
            && previous_source == source
        {
            let path = checked_download_staging(&root, &folder)?;
            if path.is_dir() {
                return Ok(path);
            }
        }
        // Claim a new empty directory before ever allowing the tool to write there.
        // A retry reuses only this task and source's claim, never older loose videos.
        let path = root.join(format!("download-{}", crate::publisher::new_id()));
        fs::create_dir(&path)?;
        data.connection.execute(
            "INSERT INTO download_staging VALUES(?1,?2,?3) ON CONFLICT(job_id) DO UPDATE SET source=excluded.source,folder=excluded.folder",
            params![id, source, path.to_string_lossy()],
        )?;
        Ok(path)
    }

    pub(in crate::publisher) fn register_generated_file(
        &self,
        id: &str,
        path: &Path,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        let folder = self.folder(id)?.canonicalize()?;
        let mut media = GeneratedMedia {
            path: path.canonicalize()?,
            folder,
            size: 0,
            modified: 0,
            sha256: String::new(),
        };
        owned_path(&media)?;
        (media.size, media.modified) = file_identity(path)?;
        media.sha256 = digest(path, stop)?;
        if file_identity(path)? != (media.size, media.modified) {
            return Err(Error::business(
                "cleanup_identity",
                "文件在登记期间发生变化，已保留。",
            ));
        }
        let file = cleanup_record(media);
        let data = self.lock()?;
        self.read_job(&data.connection, id)?;
        data.connection.execute("INSERT INTO generated_files VALUES(?1,?2,?3) ON CONFLICT(job_id,path) DO UPDATE SET body=excluded.body",
            params![id,file.path,serde_json::to_string(&file)?])?;
        Ok(())
    }

    // Only the worker hashes video bytes. Admission can check the durable claim
    // cheaply, but it is never sufficient on its own to reuse the snapshot.
    pub(in crate::publisher) fn registered_source_video(
        &self,
        job: &Job,
        stop: Option<&std::sync::atomic::AtomicBool>,
    ) -> Result<bool> {
        let Some((resource, source)) = job.resource.as_ref().zip(job.source_metadata.as_ref())
        else {
            return Ok(false);
        };
        let path = Path::new(&job.video_path);
        if job.source_download_mismatch
            || job.pending_source_recheck()
            || !path.is_file()
            || resource.id != source.source_id
            || resource.theater != job.theater
            || source.validate(&job.source_url).is_err()
        {
            return Ok(false);
        }
        let record: Option<(String, String)> = self
            .lock()?
            .connection
            .query_row(
                "SELECT m.body, s.folder FROM generated_media m
             JOIN download_staging s ON m.job_id=s.job_id
             WHERE m.job_id=?1 AND s.source=?2",
                params![job.id, crate::publisher::source_url(&job.source_url)?],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((body, folder)) = record else {
            return Ok(false);
        };
        let media: GeneratedMedia = serde_json::from_str(&body)?;
        if stop.is_none() {
            // Never turn another queued task's file problem into a driver failure.
            return Ok(file_identity(path)
                .is_ok_and(|identity| identity == (media.size, media.modified))
                && path.canonicalize().is_ok_and(|p| p == media.path));
        }
        let changed = || {
            Error::business(
                "local_video_changed",
                "已下载的视频或目录已变化，请核对原任务的本地文件。",
            )
        };
        if media.path.parent() != Some(Path::new(&folder))
            || path.canonicalize()? != media.path
            || Path::new(&job.work_dir).canonicalize()? != media.folder
        {
            return Err(changed());
        }
        owned_path(&media)?;
        let identity = (media.size, media.modified);
        if file_identity(path)? != identity {
            return Err(changed());
        }
        if let Some(stop) = stop
            && (digest(path, stop)? != media.sha256 || file_identity(path)? != identity)
        {
            return Err(changed());
        }
        Ok(true)
    }

    pub(in crate::publisher) fn register_download_result(
        &self,
        id: &str,
        staging: &Path,
        downloaded: &crate::publisher::DownloadedVideo,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        let path = &downloaded.path;
        let owned = path.file_stem().is_some_and(|stem| stem == "video")
            && path
                .parent()
                .and_then(|parent| parent.canonicalize().ok())
                .as_deref()
                == Some(staging)
            && path.canonicalize()?.parent() == Some(staging)
            && !path.symlink_metadata()?.is_symlink();
        if owned {
            // The same durable claim covers after_move's file even when a prior
            // invocation failed before it could return the final result frame.
            self.register_generated_video(id, path, stop)?;
        }
        Ok(())
    }
    pub(in crate::publisher) fn support_task_history(&self) -> Result<Vec<serde_json::Value>> {
        use serde_json::json;
        let data = self.lock()?;
        let db = &data.connection;
        let mut query = db.prepare("SELECT id FROM jobs ORDER BY rowid DESC LIMIT 50")?;
        let ids = query.query_map([], |row| row.get::<_, String>(0))?;
        ids.map(|id| {
            let job = self.read_job(db, &id?)?;
            let details = read(db, &job.id)?;
            let steps = details.steps.into_iter().map(|step| json!({
                "stage": step.stage,
                "state": step.state,
                "started_at": step.started_at,
                "ended_at": step.ended_at,
                "elapsed_ms": step.ended_at.map(|end| ((end - step.started_at) * 1000.0).max(0.0) as u64),
                "retry": step.transfer.map(|transfer| transfer.retry),
            })).collect::<Vec<_>>();
            // Older workspaces can have durable state transitions without timed steps.
            let transitions = job.history.iter().map(|entry| json!({
                "stage": entry.stage,
                "state": entry.state,
                "at": entry.at,
            })).collect::<Vec<_>>();
            Ok(json!({
                "task_id": job.id,
                "stage": job.stage,
                "state": job.state,
                "error_code": job.error_code,
                "steps": steps,
                "transitions": transitions,
            }))
        }).collect()
    }

    pub(in crate::publisher) fn process_details(&self, id: &str) -> Result<ProcessDetails> {
        read(&self.lock()?.connection, id)
    }
    pub(in crate::publisher) fn transfer_metrics(
        &self,
        id: &str,
        metrics: TransferMetrics,
    ) -> Result<()> {
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        if matches!(
            job.state,
            JobState::Paused | JobState::Error | JobState::Done
        ) {
            return Err(crate::publisher::media::cancelled());
        }
        let mut details = read(&data.connection, id)?;
        if let Some(step) = details.steps.last_mut()
            && ((step.stage == crate::publisher::Stage::Download
                && metrics.direction == TransferDirection::Download)
                || (step.stage == crate::publisher::Stage::Uploading
                    && metrics.direction == TransferDirection::Upload))
        {
            step.transfer = Some(metrics.clone());
        }
        details.transfer = Some(metrics);
        write(&data.connection, id, &details)
    }
    pub(in crate::publisher) fn register_generated_video(
        &self,
        id: &str,
        path: &Path,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        let folder = self.folder(id)?.canonicalize()?;
        let media = GeneratedMedia {
            path: path.canonicalize()?,
            folder,
            size: 0,
            modified: 0,
            sha256: String::new(),
        };
        owned_path(&media)?;
        let (size, modified) = file_identity(path)?;
        let sha256 = digest(path, stop)?;
        if file_identity(path)? != (size, modified) {
            return Err(Error::business(
                "cleanup_identity",
                "视频核验期间发生变化，请检查本地文件。",
            ));
        }
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        if !matches!(job.state, JobState::Running | JobState::Waiting) {
            return Err(crate::publisher::media::cancelled());
        }
        let record = GeneratedMedia {
            size,
            modified,
            sha256,
            ..media
        };
        data.connection.execute("INSERT INTO generated_media VALUES(?1,?2) ON CONFLICT(job_id) DO UPDATE SET body=excluded.body", params![id, serde_json::to_string(&record)?])?;
        Ok(())
    }
    pub(in crate::publisher) fn clean_due_media(
        &self,
        timestamp: f64,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<()> {
        for job in self.jobs()? {
            if stop.load(std::sync::atomic::Ordering::SeqCst) {
                break;
            }
            let details = self.process_details(&job.id)?;
            if job.state != JobState::Done
                || !details.cleanup.as_ref().is_some_and(|c| {
                    c.state == CleanupState::Scheduled
                        && c.due_at.is_some_and(|due| due <= timestamp)
                })
            {
                continue;
            }
            let result = self.clean_one(&job.id, stop);
            if stop.load(std::sync::atomic::Ordering::SeqCst) {
                break;
            }
            let data = self.lock()?;
            if super::deletion::is_deleted(&data.connection, &job.id)? {
                continue;
            }
            if self.read_job(&data.connection, &job.id)?.state != JobState::Done {
                continue;
            }
            let mut details = read(&data.connection, &job.id)?;
            let Some(cleanup) = details.cleanup.as_mut() else {
                continue;
            };
            match result {
                Ok(true) => {
                    cleanup.state = CleanupState::Cleaned;
                    cleanup.message =
                        "本软件下载的视频已清理，封面、文案及任务发布记录已保留。".into();
                }
                Ok(false) => continue,
                Err(error) => {
                    cleanup.attempts += 1;
                    cleanup.state = if error.code == "cleanup_identity" || cleanup.attempts >= 3 {
                        CleanupState::Retained
                    } else {
                        CleanupState::Scheduled
                    };
                    cleanup.message = if error.code == "cleanup_identity" {
                        error.message
                    } else if cleanup.attempts >= 3 {
                        "文件多次无法清理，文件继续保留，可打开任务文件夹检查。".into()
                    } else {
                        "文件暂时无法清理，已保留文件，稍后自动重试。".into()
                    };
                }
            }
            write(&data.connection, &job.id, &details)?;
        }
        Ok(())
    }
    fn clean_one(&self, id: &str, stop: &std::sync::atomic::AtomicBool) -> Result<bool> {
        let body: String = self.lock()?.connection.query_row(
            "SELECT body FROM generated_media WHERE job_id=?1",
            [id],
            |row| row.get(0),
        )?;
        let media: GeneratedMedia = serde_json::from_str(&body)?;
        owned_path(&media)?;
        if Path::new(&self.get(id)?.work_dir).canonicalize()? != media.folder {
            return Err(Error::business(
                "cleanup_identity",
                "任务目录与文件归属记录不一致，文件继续保留。",
            ));
        }
        // A prior interrupted cleanup may have deleted this single file already.
        if !media.path.try_exists()? {
            return Ok(true);
        }
        if file_identity(&media.path)? != (media.size, media.modified)
            || digest(&media.path, stop)? != media.sha256
        {
            return Err(Error::business(
                "cleanup_identity",
                "视频文件已改变，自动清理已跳过并保留文件。",
            ));
        }
        let data = self.lock()?;
        let job = self.read_job(&data.connection, id)?;
        let mut query = data
            .connection
            .prepare("SELECT body FROM jobs WHERE id<>?1")?;
        let others = query
            .query_map([id], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for body in others {
            let other: Job = serde_json::from_str(&body)?;
            if other.state != JobState::Done
                && !other.video_path.is_empty()
                && Path::new(&other.video_path).canonicalize().ok().as_ref() == Some(&media.path)
            {
                return Err(Error::business(
                    "cleanup_identity",
                    "其他任务仍在使用该视频，文件继续保留。",
                ));
            }
        }
        if job.state != JobState::Done
            || !job.cover_uploaded
            || job.actual_visibility != Some(job.visibility)
            || job.youtube_id.is_empty()
            || !read(&data.connection, id)?
                .cleanup
                .is_some_and(|c| c.state == CleanupState::Scheduled)
        {
            return Ok(false);
        }
        if Path::new(&job.video_path).canonicalize()? != media.path {
            return Err(Error::business(
                "cleanup_identity",
                "任务当前视频已经更换，原文件和当前文件均保留。",
            ));
        }
        if Path::new(&job.work_dir).canonicalize()? != media.folder {
            return Err(Error::business(
                "cleanup_identity",
                "任务目录已改变，文件继续保留。",
            ));
        }
        owned_path(&media)?;
        if file_identity(&media.path)? != (media.size, media.modified) {
            return Err(Error::business(
                "cleanup_identity",
                "文件已改变，文件继续保留。",
            ));
        }
        if stop.load(std::sync::atomic::Ordering::SeqCst) {
            return Ok(false);
        }
        fs::remove_file(&media.path)?;
        Ok(true)
    }
}

fn checked_download_staging(root: &Path, stored: &str) -> Result<PathBuf> {
    let path = PathBuf::from(stored);
    let valid_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("download-"))
        .is_some_and(|id| id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit()));
    if !valid_name || path.parent() != Some(root) || super::reject_reparse(&path).is_err() {
        return Err(Error::business(
            "download_path_invalid",
            "下载暂存区已变化，请检查任务保存目录。",
        ));
    }
    Ok(path)
}

pub(super) fn download_staging_files(
    db: &Connection,
    job: &Job,
) -> Result<Vec<crate::publisher::CleanupFile>> {
    let folder: Option<String> = db
        .query_row(
            "SELECT folder FROM download_staging WHERE job_id=?1",
            [&job.id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(folder) = folder else {
        return Ok(Vec::new());
    };
    let root = match Path::new(&job.work_dir).canonicalize() {
        Ok(root) => root,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let staging = checked_download_staging(&root, &folder)?;
    if !staging.is_dir() {
        return Ok(Vec::new());
    }
    let stop = std::sync::atomic::AtomicBool::new(false);
    let mut files = Vec::new();
    for entry in fs::read_dir(&staging)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !name.starts_with("video.")
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".-_".contains(&byte))
            || !(name.ends_with(".ytdl") || name.split('.').any(|part| part == "part"))
            || !entry.file_type()?.is_file()
        {
            continue;
        }
        let path = entry.path();
        let (size, modified) = file_identity(&path)?;
        let file = GeneratedMedia {
            path,
            folder: root.clone(),
            size,
            modified,
            sha256: String::new(),
        };
        owned_path(&file)?;
        let sha256 = digest(&file.path, &stop)?;
        if file_identity(&file.path)? != (size, modified) {
            return Err(Error::business(
                "cleanup_identity",
                "下载分片已变化，请重新核对。",
            ));
        }
        files.push(cleanup_record(GeneratedMedia { sha256, ..file }));
    }
    Ok(files)
}
