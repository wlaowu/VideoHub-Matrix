use super::*;
use std::path::PathBuf;

impl Workspace {
    pub(in crate::publisher) fn pending_paid_task(
        &self,
        job: &Job,
    ) -> Result<Vec<PaidRequestInfo>> {
        let mut requests = Vec::new();
        for asset in [TaskAsset::Text, TaskAsset::CoverPrompt, TaskAsset::Cover] {
            if let Some(request) = asset.open(job)
                && !(request.state == RequestState::Failed
                    && (asset.has_material(job)
                        || request.can_continue()
                        || self.billing_failed(&request.key)?))
                && received_bytes(self, job, request)?.is_none()
            {
                requests.push(PaidRequestInfo {
                    image_fetch_state: if asset == TaskAsset::Cover {
                        // Local bytes were checked above. A received cover without
                        // a usable remote result can only be settled manually.
                        image::fetch_state(self, &request.key)?.or_else(|| {
                            (request.state == RequestState::Received)
                                .then_some(ImageFetchState::Unavailable)
                        })
                    } else {
                        None
                    },
                    ai_preset: request.ai_preset,
                    target: asset.target(),
                    key: request.key.clone(),
                    upstream_request_id: request.upstream_request_id.clone(),
                });
            }
        }
        Ok(requests)
    }

    pub(in crate::publisher) fn abandon_paid_task(
        &self,
        job: &Job,
        asset: TaskAsset,
        key: &str,
    ) -> Result<()> {
        let original = asset
            .open(job)
            .filter(|r| r.key == key)
            .ok_or_else(changed)?;
        if received_bytes(self, job, original)?.is_some() {
            return Err(changed());
        }
        self.update(&job.id, |job| {
            let request = current(job, asset.name(), key)?;
            if request.state != original.state {
                return Err(changed());
            }
            request.state = RequestState::Complete;
            request.abandoned = true;
            Ok(())
        })?;
        if asset == TaskAsset::Cover {
            image::discard_url(self, key);
        }
        Ok(())
    }
}

pub(super) fn current<'a>(
    job: &'a mut Job,
    name: &str,
    key: &str,
) -> Result<&'a mut GenerationRequest> {
    job.ai_requests
        .get_mut(name)
        .filter(|r| r.key == key && can_resolve(r.state))
        .ok_or_else(changed)
}

// Only the caller that inserts the new key is allowed to use it for a POST.
pub(super) fn reserve(
    store: &Workspace,
    job: &Job,
    name: &str,
    fingerprint: &str,
    version: u32,
    retry: Option<&str>,
    ai_preset: Option<AiPreset>,
) -> Result<String> {
    let key = new_id();
    let previous = job.ai_requests.get(name);
    let can_continue = if let Some(r) = previous {
        r.state == RequestState::Failed && (r.can_continue() || store.billing_failed(&r.key)?)
    } else {
        false
    };
    store.update(&job.id, |j| {
        if let Some(receipt) = j.platform_ai_requests.get(name) {
            unresolved_historical_request(receipt)?;
        }
        let existing = j.ai_requests.get(name);
        if j.material_mode != job.material_mode
            || j.text_policy != job.text_policy
            || j.youtube_id != job.youtube_id
        {
            return Err(changed());
        }
        if existing.map(|r| (&r.key, r.state)) != previous.map(|r| (&r.key, r.state)) {
            return Err(changed());
        }
        if retry.is_some()
            && retry
                != existing
                    .filter(|r| can_resolve(r.state))
                    .map(|r| r.key.as_str())
        {
            return Err(changed());
        }
        if existing.is_some_and(|r| can_resolve(r.state)) && retry.is_none() && !can_continue {
            return Err(pending(existing.and_then(|request| request.ai_preset)));
        }
        j.ai_requests.insert(
            name.into(),
            GenerationRequest {
                ai_preset,
                key: key.clone(),
                prompt_version: version,
                fingerprint: fingerprint.to_owned(),
                supersedes: previous.map(|r| r.key.clone()),
                ..Default::default()
            },
        );
        Ok(())
    })?;
    Ok(key)
}

pub(super) fn received_bytes(
    store: &Workspace,
    job: &Job,
    request: &GenerationRequest,
) -> Result<Option<Vec<u8>>> {
    if !matches!(
        request.state,
        RequestState::Pending | RequestState::Received | RequestState::Complete
    ) || request.abandoned
    {
        return Ok(None);
    }
    let Some(hash) = &request.source_sha256 else {
        return Ok(None);
    };
    if job.work_dir.is_empty() {
        return Ok(None);
    }
    let file = result_folder(store, &job.id, &request.key)?.join("received.bin");
    // The native adapter accepts at most 48 MiB. Never allocate for an externally
    // replaced, oversized file when querying status or recovering a result.
    let metadata = match std::fs::symlink_metadata(&file) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    if !metadata.is_file() || metadata.len() > 48 * 1024 * 1024 {
        return Ok(None);
    }
    match std::fs::read(file) {
        Ok(bytes) => Ok((digest(&bytes) == *hash).then_some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn result_folder(store: &Workspace, id: &str, key: &str) -> Result<PathBuf> {
    store::create_output_child(&store.folder(id)?, &["ai-results", &digest(key.as_bytes())])
}

enum InstalledResult {
    EnglishText(crate::publisher::publication::english::Copy),
    EnglishCover(crate::publisher::publication::english::Cover),
    Text([String; 3]),
    CoverPrompt(String),
    Cover(String),
}

impl TaskAsset {
    pub(super) fn install(
        self,
        store: &Workspace,
        job: &Job,
        media: Option<&dyn MediaTools>,
        bytes: &[u8],
        stop: &AtomicBool,
        verify: impl Fn() -> Result<()>,
    ) -> Result<()> {
        if stop.load(Ordering::SeqCst) {
            return Err(media::cancelled());
        }
        verify()?;
        let request = job.ai_requests.get(self.name()).ok_or_else(changed)?;
        let folder = result_folder(store, &job.id, &request.key)?;
        store.register_generated_file(&job.id, &folder.join("received.bin"), stop)?;
        let result = match self {
            TaskAsset::Cover => {
                let temporary = tempfile::tempdir_in(&folder)?;
                let path = media
                    .ok_or_else(changed)?
                    .save_cover(bytes, temporary.path())
                    .map_err(cover_install_error)?;
                let output = folder.join(format!("cover-{}.jpg", new_id()));
                std::fs::rename(path, &output)?;
                store.register_generated_file(&job.id, &output, stop)?;
                InstalledResult::Cover(compatibility::stored_path(&output))
            }
            TaskAsset::Text if !job.theater.is_zh() => {
                InstalledResult::EnglishText(serde_json::from_slice(bytes)?)
            }
            TaskAsset::CoverPrompt if !job.theater.is_zh() => {
                InstalledResult::EnglishCover(serde_json::from_slice(bytes)?)
            }
            TaskAsset::CoverPrompt => InstalledResult::CoverPrompt(
                std::str::from_utf8(bytes)
                    .map_err(|_| pending(request.ai_preset))?
                    .to_owned(),
            ),
            TaskAsset::Text => InstalledResult::Text(serde_json::from_slice(bytes)?),
        };
        verify()?;
        if stop.load(Ordering::SeqCst) {
            return Err(media::cancelled());
        }
        store.update(&job.id, |j| {
            if !j.youtube_id.is_empty() {
                return Err(changed());
            }
            let r = j
                .ai_requests
                .get_mut(self.name())
                .filter(|r| {
                    r.key == request.key
                        && !r.abandoned
                        && r.state == request.state
                        && r.fingerprint == request.fingerprint
                        && r.source_sha256 == request.source_sha256
                        && matches!(
                            r.state,
                            RequestState::Pending | RequestState::Received | RequestState::Complete
                        )
                })
                .ok_or_else(changed)?;
            r.state = RequestState::Complete;
            r.outcome = None;
            match result {
                InstalledResult::EnglishText(copy) => {
                    copy.validate()?;
                    j.title = copy.title;
                    j.description = copy.description;
                    j.hashtags = copy.hashtags;
                    j.source_tags = copy.keywords;
                    j.cover_prompt = copy.cover_prompt;
                    j.overlay_text = Some(copy.overlay_text);
                }
                InstalledResult::EnglishCover(cover) => {
                    cover.validate()?;
                    j.cover_prompt = cover.cover_prompt;
                    j.overlay_text = Some(cover.overlay_text);
                }
                InstalledResult::Cover(path) => j.cover_path = path,
                InstalledResult::CoverPrompt(prompt) => j.cover_prompt = prompt,
                InstalledResult::Text([title, description, prompt]) => {
                    j.title = title;
                    j.description = description;
                    j.cover_prompt = prompt;
                }
            }
            j.reviewed = false;
            Ok(())
        })?;
        Ok(())
    }
}
