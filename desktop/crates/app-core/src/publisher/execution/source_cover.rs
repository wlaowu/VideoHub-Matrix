use super::*;
use std::path::PathBuf;

pub(super) const COVER_MISSING: &str = "source_cover_missing";
pub(super) fn download_source_poster(
    media: &dyn MediaTools,
    source_id: &str,
    primary: Option<&str>,
    catalog: Option<&str>,
    folder: &Path,
    options: &DownloadOptions,
    stop: &AtomicBool,
) -> Result<PathBuf> {
    let matching = |value: &str| {
        let address = url::Url::parse(value).ok()?;
        let authority = value.split_once("://")?.1.split(['/', '?', '#']).next()?;
        if address.scheme() != "https"
            || authority.contains([':', '@'])
            || address.fragment().is_some()
            || !crate::publisher::youtube_thumbnail_host(address.host_str())
        {
            return None;
        }
        let mut segments = address.path_segments()?;
        if !matches!(segments.next(), Some("vi" | "vi_webp"))
            || segments.next()? != source_id
            || !crate::publisher::rules::valid_video_id(source_id)
            || segments.next()?.is_empty()
            || segments.next().is_some()
        {
            return None;
        }
        Some(address)
    };
    let catalog = catalog.and_then(matching);
    let primary = primary.and_then(matching).or_else(|| catalog.clone());
    let mut candidates = Vec::with_capacity(4);
    if let Some(address) = primary {
        let filename = address.path().rsplit('/').next().unwrap_or_default();
        let fallback: &[&str] = match filename {
            "hqdefault.jpg" | "hqdefault.webp"
                if address.path().starts_with("/vi_webp/")
                    || filename.ends_with(".webp")
                    || address.query().is_some() =>
            {
                &["hqdefault.jpg"]
            }
            "hqdefault.jpg" => &[],
            "sddefault.jpg" | "sddefault.webp" => &["hqdefault.jpg"],
            _ => &["sddefault.jpg", "hqdefault.jpg"],
        };
        let mut canonical = address.clone();
        canonical.set_query(None);
        candidates.push(address);
        for filename in fallback {
            canonical.set_path(&format!("/vi/{source_id}/{filename}"));
            if !candidates.contains(&canonical) {
                candidates.push(canonical.clone());
            }
        }
    }
    if let Some(catalog) = catalog.filter(|url| !candidates.contains(url)) {
        candidates.push(catalog);
    }
    let mut missing = Error::business(
        "source_material_missing",
        "原海报暂无可用版本，请补充原始参考图。",
    );
    for url in candidates {
        check_stop(stop)?;
        match media.download_cover(url.as_str(), folder, options, stop) {
            Err(error)
                if matches!(
                    error.code.as_str(),
                    "source_image_missing"
                        | "image_invalid"
                        | "image_size"
                        | "resource_image_size"
                        | "source_image_size"
                ) =>
            {
                missing = error
            }
            result => return result,
        }
    }
    Err(missing)
}

const COVER_HELP: &str = "原海报不可用。已保留任务和已完成的素材，请从原视频取帧或导入本地封面。";

pub(super) fn material_reference_path<'a>(
    original: Option<&'a Path>,
    job: Option<&'a Job>,
) -> Option<&'a Path> {
    original
        .into_iter()
        .chain(job.map(|j| Path::new(&j.reference_path)))
        .find(|p| p.metadata().is_ok_and(|m| m.is_file() && m.len() > 0))
}

impl Execution {
    pub(super) fn prepare_reused_cover(&self, job: &Job, stop: &AtomicBool) -> Result<Job> {
        check_stop(stop)?;
        if usable_cover(&job.cover_path) {
            return Ok(job.clone());
        }
        if let Some(binding) = &job.publication {
            let draft = self.store.publication_draft(&binding.draft_id)?;
            if draft.cover_path.as_deref().is_some_and(usable_cover) {
                return self.store.restore_draft_cover(job, &draft);
            }
        }
        if usable_cover(&job.source_cover_path) {
            return self
                .store
                .select_reused_cover(job, Path::new(&job.source_cover_path));
        }
        let primary = job
            .source_metadata
            .as_ref()
            .and_then(|source| source.thumbnail.as_deref());
        let alternate = job
            .resource
            .as_ref()
            .map(|source| source.thumbnail.as_str())
            .filter(|url| Some(*url) != primary);
        let folder = self.store.folder(&job.id)?;
        let options = DownloadOptions::from_settings(&self.store.settings()?);
        for url in primary
            .into_iter()
            .chain(alternate)
            .filter(|url| !url.trim().is_empty())
        {
            let staging = tempfile::tempdir_in(&folder)?;
            match self
                .media
                .download_cover(url, staging.path(), &options, stop)
            {
                Ok(path) => return self.save_source_cover(job, &path, &folder, "poster", stop),
                Err(error) if error.code == "cancelled" || error.diagnostic.is_some() => {
                    return Err(error);
                }
                Err(_) => check_stop(stop)?,
            }
        }
        self.capture_video_cover(job, false, stop)
    }

    pub(super) fn capture_video_cover(
        &self,
        job: &Job,
        replace: bool,
        stop: &AtomicBool,
    ) -> Result<Job> {
        check_stop(stop)?;
        if !replace && usable_cover(&job.cover_path) {
            return Ok(job.clone());
        }
        let video = Path::new(&job.video_path);
        if !video.is_file() {
            return Err(Error::business(COVER_MISSING, COVER_HELP));
        }
        let folder = self.store.folder(&job.id)?;
        let staging = tempfile::tempdir_in(&folder)?;
        let output = staging.path().join("frame.jpg");
        self.media
            .reference(
                video,
                &output,
                &DownloadOptions::from_settings(&self.store.settings()?),
                stop,
            )
            .map_err(|error| {
                if error.code == "cancelled" || error.diagnostic.is_some() {
                    error
                } else {
                    Error::business(COVER_MISSING, COVER_HELP)
                }
            })?;
        if replace {
            check_stop(stop)?;
            let path = folder.join(format!("video-frame-{}.jpg", new_id()));
            std::fs::rename(output, &path)?;
            self.store.register_generated_file(&job.id, &path, stop)?;
            check_stop(stop)?;
            return self.store.replace_final_cover(job, &path);
        }
        self.save_source_cover(job, &output, &folder, "video-frame", stop)
    }

    fn save_source_cover(
        &self,
        job: &Job,
        temporary: &Path,
        folder: &Path,
        origin: &str,
        stop: &AtomicBool,
    ) -> Result<Job> {
        check_stop(stop)?;
        let path = folder.join(format!("source-{origin}-{}.jpg", new_id()));
        std::fs::rename(temporary, &path)?;
        self.store.register_generated_file(&job.id, &path, stop)?;
        check_stop(stop)?;
        self.store.select_reused_cover(job, &path)
    }

    pub(super) fn run_job_material_cover(
        &self,
        job: &Job,
        intent: CoverIntent<'_>,
        stop: &AtomicBool,
    ) -> Result<()> {
        if self.store.upload_locked(job)? {
            return Err(Error::business(
                "upload_locked",
                "上传已锁定，不能更换发布封面。",
            ));
        }
        if matches!(intent, CoverIntent::Restore) && usable_cover(&job.cover_path) {
            return Ok(());
        }
        let draft = self.store.job_cover_draft(job)?.ok_or_else(|| {
            Error::business("publication_validation", "请先准备本任务的文字素材。")
        })?;
        if matches!(intent, CoverIntent::Restore)
            && draft.cover_path.as_deref().is_some_and(usable_cover)
        {
            return self.install_material_cover(&job.id, &draft, stop);
        }
        let folder = self.store.publication_reference_folder(&draft.id)?;
        // Local recovery and rejection of an unresolved key do not require the old reference.
        let local = draft.cover_request.as_ref().is_some_and(|r| {
            folder
                .join(format!(
                    "cover-received-{}.bin",
                    compatibility::digest(r.key.as_bytes())
                ))
                .is_file()
                && (matches!(r.state, RequestState::Pending | RequestState::Received)
                    || (r.state == RequestState::Complete
                        && r.outcome != Some(PaidOutcome::ReceivedLocalRuleRejected)
                        && matches!(intent, CoverIntent::Restore)))
        });
        let blocked = draft
            .cover_request
            .as_ref()
            .is_some_and(|r| matches!(r.state, RequestState::Pending | RequestState::Received))
            && !matches!(intent, CoverIntent::Retry(_));
        // Only an uncharged failure can resume by generating from the original reference.
        let restoring_record = if let Some(request) = draft.cover_request.as_ref() {
            matches!(intent, CoverIntent::Restore)
                && (request.abandoned
                    || request.state != RequestState::Failed
                    || !(request.can_continue() || self.store.billing_failed(&request.key)?))
        } else {
            false
        };
        let accepted = draft
            .cover_request
            .as_ref()
            .map(|request| crate::publisher::ai::image::has_url(&self.store, &request.key))
            .transpose()?
            .unwrap_or(false);
        let reference = if restoring_record
            || local
            || blocked
            || accepted
            || !crate::publisher::ai::image::uses_reference(&self.store, AiRole::Image)?
        {
            Vec::new()
        } else {
            self.publication_reference(&draft, Some(job), stop)?
                .unwrap_or_default()
        };
        self.ai.material_cover(
            &self.store,
            &draft,
            Some(job),
            self.media.as_ref(),
            &reference,
            intent,
            stop,
        )?;
        Ok(())
    }

    pub(in crate::publisher) fn resolve_paid_draft_cover(
        &self,
        job: &Job,
        key: &str,
        retry: bool,
    ) -> Result<()> {
        self.check_original_task_editable(job)?;
        let draft = self
            .store
            .job_cover_draft(job)?
            .ok_or_else(|| Error::business("paid_request_changed", "未找到任务的原海报请求。"))?;
        if !draft.cover_request.as_ref().is_some_and(|r| {
            r.key == key && matches!(r.state, RequestState::Pending | RequestState::Received)
        }) {
            return Err(Error::business(
                "paid_request_changed",
                "原海报请求已变化。",
            ));
        }
        if retry {
            return self.run_job_material_cover(
                job,
                CoverIntent::Retry(key),
                &self.publication_stop,
            );
        }
        let text_pending = self
            .store
            .publication_request(&draft.id)?
            .is_some_and(|r| !r.complete);
        self.store
            .update_material_cover(&draft, Some(job), None, |d| {
                let request = d
                    .cover_request
                    .as_mut()
                    .ok_or_else(|| Error::business("paid_request_changed", "原请求不存在。"))?;
                request.state = RequestState::Failed;
                request.abandoned = true;
                let reviewed = d.cleanup_reviewed.as_deref()
                    == Some(
                        crate::publisher::publication::cleanup::review_fingerprint(d)?.as_str(),
                    );
                if !text_pending {
                    d.state = if d
                        .cleanup
                        .as_ref()
                        .is_some_and(|r| !r.needs_review || reviewed)
                    {
                        crate::publisher::publication::PublicationState::Ready
                    } else {
                        crate::publisher::publication::PublicationState::Attention
                    };
                }
                d.message = "已放弃采用该次海报，请使用手工素材继续。".into();
                Ok(())
            })?;
        crate::publisher::ai::image::discard_url(&self.store, key);
        Ok(())
    }
}
