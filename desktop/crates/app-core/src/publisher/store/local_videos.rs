use super::*;
use crate::publisher::{LocalImportRequest, LocalVideoCandidate, LocalVideoInbox, MediaTools};
use std::sync::atomic::{AtomicBool, Ordering};

pub(super) const TABLES: &str = "CREATE TABLE IF NOT EXISTS local_video_candidates(id TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL);";

pub(super) fn read_candidates(db: &Connection) -> Result<Vec<LocalVideoCandidate>> {
    let mut query = db.prepare("SELECT body FROM local_video_candidates ORDER BY rowid DESC")?;
    query
        .query_map([], |r| r.get::<_, String>(0))?
        .map(|r| Ok(serde_json::from_str(&r?)?))
        .collect()
}
pub(super) fn write_candidate(db: &Connection, candidate: &LocalVideoCandidate) -> Result<()> {
    db.execute("INSERT INTO local_video_candidates VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET body=excluded.body WHERE local_video_candidates.body<>excluded.body",params![candidate.id,serde_json::to_string(candidate)?])?;
    Ok(())
}

pub(in crate::publisher) fn plain_file(path: &Path) -> Result<fs::Metadata> {
    let metadata = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    let redirected = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let redirected = metadata.file_type().is_symlink();
    if !metadata.is_file() || redirected {
        return Err(Error::business(
            "local_video_boundary",
            "目录中的链接或非常规文件已跳过，请使用目录内的原视频。",
        ));
    }
    Ok(metadata)
}
fn identity(path: &Path) -> Result<(String, String)> {
    let meta = plain_file(path)?;
    Ok((
        meta.len().to_string(),
        meta.modified()?
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| Error::internal("video modification", e))?
            .as_nanos()
            .to_string(),
    ))
}
pub(in crate::publisher) fn separate_directories(input: &Path, output: &Path) -> Result<()> {
    // The settings path can point to a not-yet-created output root. Canonicalize
    // its existing ancestor without creating a folder as a validation side effect.
    let input = input.canonicalize()?;
    let mut existing = output;
    let mut tail = Vec::new();
    while !existing.exists() {
        tail.push(
            existing
                .file_name()
                .ok_or_else(|| Error::business("directory_invalid", "保存目录无效。"))?
                .to_os_string(),
        );
        existing = existing
            .parent()
            .ok_or_else(|| Error::business("directory_invalid", "保存目录无效。"))?;
    }
    let mut output = existing.canonicalize()?;
    for part in tail.iter().rev() {
        output.push(part);
    }
    if input.starts_with(&output) || output.starts_with(&input) {
        return Err(Error::business(
            "local_directory_overlap",
            "本地视频目录与下载生成目录需要分别设置，且不能互相包含。",
        ));
    }
    Ok(())
}

impl Workspace {
    pub(in crate::publisher) fn set_local_video_directory(&self, path: &Path) -> Result<()> {
        reject_reparse(path)?;
        let directory = path.canonicalize()?;
        let settings = self.settings()?;
        separate_directories(&directory, Path::new(&settings.output_dir))?;
        self.update_settings(|s| {
            s.local_video_dir = directory.to_string_lossy().into_owned();
            s.local_video_notice = "目录已连接，正在识别视频".into();
            Ok(())
        })?;
        Ok(())
    }

    pub(in crate::publisher) fn local_video_inbox(&self) -> Result<LocalVideoInbox> {
        let data = self.lock()?;
        let settings = self.read_settings(&data.connection)?;
        let candidates = read_candidates(&data.connection)?
            .into_iter()
            .filter(|c| c.directory == settings.local_video_dir)
            .collect();
        Ok(LocalVideoInbox {
            directory: settings.local_video_dir,
            message: settings.local_video_notice,
            candidates,
        })
    }

    pub(in crate::publisher) fn discover_local_videos(
        &self,
        media: &dyn MediaTools,
        stop: &AtomicBool,
    ) -> Result<()> {
        let settings = self.settings()?;
        if settings.local_video_dir.is_empty() {
            return Ok(());
        }
        let result = self.scan_local_directory(&settings.local_video_dir, media, stop);
        if stop.load(Ordering::SeqCst) {
            return Ok(());
        }
        let notice = if result.is_ok() {
            "目录已连接，新增视频确认后导入"
        } else {
            "目录暂时无法读取，文件和导入记录已保留，请检查连接后刷新。"
        };
        if self.settings()?.local_video_notice != notice {
            self.update_settings(|s| {
                if s.local_video_dir == settings.local_video_dir {
                    s.local_video_notice = notice.into();
                }
                Ok(())
            })?;
        }
        result
    }

    fn scan_local_directory(
        &self,
        directory: &str,
        media: &dyn MediaTools,
        stop: &AtomicBool,
    ) -> Result<()> {
        let root = Path::new(directory);
        reject_reparse(root)?;
        if root.canonicalize()? != root {
            return Err(Error::business(
                "local_video_boundary",
                "目录位置发生变化，请重新选择目录。",
            ));
        }
        let previous = self.local_video_inbox()?.candidates;
        let decisions: BTreeMap<_, _> = previous
            .iter()
            .map(|c| (c.id.clone(), (c.state.clone(), c.job_id.clone())))
            .collect();
        let jobs = self.jobs()?;
        let mut found = Vec::new();
        let mut entries = fs::read_dir(root)?.collect::<std::io::Result<Vec<_>>>()?;
        entries.sort_by(|a, b| {
            let last = |path: PathBuf| {
                previous
                    .iter()
                    .find(|c| Path::new(&c.path) == path)
                    .map_or(0.0, |c| c.checked_at)
            };
            last(a.path()).total_cmp(&last(b.path()))
        });
        let mut probed = false;
        for entry in entries {
            if stop.load(Ordering::SeqCst) {
                return Ok(());
            }
            let path = entry.path();
            if !crate::publisher::materials::video_extension(&path) || plain_file(&path).is_err() {
                continue;
            }
            let (size, modified) = identity(&path)?;
            let canonical = path.canonicalize()?;
            if canonical.parent() != Some(root) {
                continue;
            }
            let path = canonical.to_string_lossy().into_owned();
            let mut candidate = previous
                .iter()
                .find(|c| c.path == path)
                .cloned()
                .unwrap_or_else(|| LocalVideoCandidate {
                    id: new_id(),
                    directory: directory.into(),
                    path: path.clone(),
                    name: canonical
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    size: size.clone(),
                    modified: modified.clone(),
                    state: "new".into(),
                    ready: false,
                    message: "等待文件稳定".into(),
                    job_id: None,
                    observed_at: now(),
                    checked_at: 0.0,
                });
            if candidate.size != size || candidate.modified != modified {
                if matches!(candidate.state.as_str(), "ignored" | "deleted") {
                    candidate.state = "new".into();
                    candidate.job_id = None;
                }
                candidate.size = size;
                candidate.modified = modified;
                candidate.ready = false;
                candidate.observed_at = now();
                candidate.message = "文件正在变化，等待复制完成".into();
            }
            let stored_path = crate::publisher::compatibility::stored_path(&canonical);
            if let Some(job) = jobs.iter().find(|j| j.video_path == stored_path) {
                candidate.state = "imported".into();
                candidate.job_id = Some(job.id.clone());
                candidate.message = "已有任务".into();
            } else if candidate.state == "missing" {
                candidate.state = "new".into();
                candidate.job_id = None;
            }
            if !candidate.ready && !probed && now() - candidate.observed_at >= 2.0 {
                probed = true;
                candidate.checked_at = now();
                match media.validate_local_video(&canonical, stop) {
                    Ok(())
                        if identity(&canonical)?
                            == (candidate.size.clone(), candidate.modified.clone()) =>
                    {
                        candidate.ready = true;
                        if candidate.state == "new" {
                            candidate.message = "可导入".into();
                        }
                    }
                    Ok(()) => candidate.message = "文件正在变化，等待复制完成".into(),
                    Err(_) => {
                        candidate.message = "视频待就绪，请等待复制完成或检查文件后刷新".into()
                    }
                }
            }
            found.push(candidate);
        }
        let missing: Vec<_> = previous
            .into_iter()
            .filter(|c| !found.iter().any(|f| f.id == c.id))
            .collect();
        for mut candidate in missing {
            candidate.ready = false;
            candidate.message = "原文件暂时不可用".into();
            if candidate.state == "new" {
                candidate.state = "missing".into();
            }
            found.push(candidate);
        }
        let mut data = self.lock()?;
        if self.read_settings(&data.connection)?.local_video_dir != directory {
            return Ok(());
        }
        let tx = data.connection.transaction()?;
        let current = read_candidates(&tx)?;
        for mut candidate in found {
            // Preserve a concurrent import/ignore/delete decision made during the filesystem scan.
            if let Some(current) = current.iter().find(|c| {
                c.id == candidate.id
                    || (c.directory == candidate.directory && c.path == candidate.path)
            }) {
                let changed = decisions.get(&current.id).is_none_or(|before| {
                    before != &(current.state.clone(), current.job_id.clone())
                });
                candidate.id = current.id.clone();
                if changed
                    && current.size == candidate.size
                    && current.modified == candidate.modified
                    && matches!(current.state.as_str(), "imported" | "ignored" | "deleted")
                {
                    candidate.state = current.state.clone();
                    candidate.job_id = current.job_id.clone();
                    candidate.message = current.message.clone();
                }
            }
            write_candidate(&tx, &candidate)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn ignore_local_videos(&self, ids: &[String]) -> Result<()> {
        crate::publisher::local_workspace::validate_ids(ids)?;
        let mut data = self.lock()?;
        let directory = self.read_settings(&data.connection)?.local_video_dir;
        let candidates = read_candidates(&data.connection)?;
        let mut selected = Vec::new();
        for id in ids {
            let mut candidate = candidates
                .iter()
                .find(|c| c.id == *id && c.directory == directory)
                .cloned()
                .ok_or_else(|| {
                    Error::business("candidate_missing", "候选列表已变化，请刷新后重试。")
                })?;
            if candidate.state == "imported" {
                return Err(Error::business(
                    "candidate_imported",
                    "已有任务的视频请在工作台管理。",
                ));
            }
            candidate.state = "ignored".into();
            candidate.message = "已忽略，可显式重新导入".into();
            selected.push(candidate);
        }
        let tx = data.connection.transaction()?;
        for c in selected {
            write_candidate(&tx, &c)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn import_local_candidates(
        &self,
        request: &LocalImportRequest,
        media: &dyn MediaTools,
    ) -> Result<Vec<Job>> {
        crate::publisher::local_workspace::validate_ids(&request.ids)?;
        let inbox = self.local_video_inbox()?;
        let mut settings = self.settings()?;
        settings.selected_google_account = if request.channel_id.is_empty() {
            String::new()
        } else {
            crate::publisher::rules::resolve_account(&settings, &request.channel_id, "")?
        };
        settings.selected_channel = request.channel_id.clone();
        let mut prepared = Vec::new();
        for id in &request.ids {
            let candidate = inbox
                .candidates
                .iter()
                .find(|c| c.id == *id)
                .ok_or_else(|| {
                    Error::business("candidate_missing", "候选列表已变化，请刷新后重试。")
                })?;
            let path = Path::new(&candidate.path);
            if candidate.state == "imported"
                && let Some(id) = &candidate.job_id
            {
                prepared.push((candidate.clone(), self.get(id)?));
                continue;
            }
            if !candidate.ready
                || (!request.reimport && matches!(candidate.state.as_str(), "ignored" | "deleted"))
            {
                return Err(Error::business(
                    "video_not_ready",
                    "请选择已就绪的视频，历史条目请使用重新导入。",
                ));
            }
            reject_reparse(Path::new(&inbox.directory))?;
            if path.canonicalize()?.parent() != Some(Path::new(&inbox.directory))
                || identity(path)? != (candidate.size.clone(), candidate.modified.clone())
            {
                return Err(Error::business(
                    "candidate_changed",
                    "视频位置或内容已变化，请刷新后重新选择。",
                ));
            }
            media.validate_local_video(path, &AtomicBool::new(false))?;
            if identity(path)? != (candidate.size.clone(), candidate.modified.clone()) {
                return Err(Error::business(
                    "candidate_changed",
                    "视频仍在变化，请等待复制完成。",
                ));
            }
            prepared.push((
                candidate.clone(),
                crate::publisher::materials::local_video_job(path, &settings)?,
            ));
        }
        let mut jobs = Vec::new();
        for (mut candidate, job) in prepared {
            let job = if job.id.is_empty() {
                self.add_local_video(job, Some(&inbox.directory))?
            } else {
                job
            };
            candidate.job_id = Some(job.id.clone());
            candidate.state = "imported".into();
            candidate.message = "已有任务".into();
            write_candidate(&self.lock()?.connection, &candidate)?;
            jobs.push(job);
        }
        Ok(jobs)
    }
}
