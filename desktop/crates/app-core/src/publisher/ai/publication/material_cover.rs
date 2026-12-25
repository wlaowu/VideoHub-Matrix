use super::*;
use std::{io::Write, path::Path};

#[derive(Clone, Copy)]
pub(in crate::publisher) enum CoverIntent<'a> {
    Restore,
    Redraw,
    Retry(&'a str),
}

pub(in crate::publisher) fn usable_cover(path: &str) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() > 0 && m.len() <= 2 * 1024 * 1024)
}

fn received_name(key: &str) -> String {
    format!("cover-received-{}.bin", digest(key.as_bytes()))
}

// A server-issued URL is optional. A local result also counts as recoverable,
// while an accepted result with neither source must not offer a paid retry.
pub(in crate::publisher) fn draft_image_state(
    store: &Workspace,
    draft: &str,
    request: &GenerationRequest,
) -> Result<Option<ImageFetchState>> {
    let remote = image::fetch_state(store, &request.key)?;
    if request.state != RequestState::Received {
        return Ok(remote);
    }
    let receipt = store
        .publication_reference_folder(draft)?
        .join(received_name(&request.key));
    if receipt.is_file() {
        return Ok(Some(ImageFetchState::Available));
    }
    Ok(remote.or(Some(ImageFetchState::Unavailable)))
}

impl AiPacking {
    pub(in crate::publisher) fn generate_material_cover(
        &self,
        store: &Workspace,
        id: &str,
        media: &dyn MediaTools,
        reference: &[u8],
        stop: &AtomicBool,
    ) -> Result<PublicationDraft> {
        self.material_cover(
            store,
            &store.publication_draft(id)?,
            None,
            media,
            reference,
            CoverIntent::Restore,
            stop,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(in crate::publisher) fn material_cover(
        &self,
        store: &Workspace,
        draft: &PublicationDraft,
        job: Option<&Job>,
        media: &dyn MediaTools,
        reference: &[u8],
        intent: CoverIntent<'_>,
        stop: &AtomicBool,
    ) -> Result<PublicationDraft> {
        if draft.profile.material_mode != Some(MaterialMode::AiRegenerate) {
            return Err(invalid("当前素材模式不支持付费重绘。"));
        }
        if let Some(job) = job
            && store.upload_locked(job)?
        {
            return Err(invalid("上传已锁定，不能更换发布封面。"));
        }
        let previous = draft.cover_request.as_ref();
        let folder = store.publication_reference_folder(&draft.id)?;
        let receipt = |key: &str| folder.join(received_name(key));
        let pending = previous
            .is_some_and(|r| matches!(r.state, RequestState::Pending | RequestState::Received));
        if let CoverIntent::Retry(key) = intent
            && (!pending || previous.is_none_or(|r| r.key != key))
        {
            return Err(invalid("原海报请求已变化，请刷新后核对。"));
        }
        let target = if let Some(job) = job {
            store.folder(&job.id)?
        } else {
            folder.clone()
        };
        if matches!(intent, CoverIntent::Restore)
            && (job.is_some_and(|j| usable_cover(&j.cover_path))
                || draft.cover_path.as_deref().is_some_and(usable_cover))
        {
            return Ok(draft.clone());
        }
        if let Some(previous) = previous {
            let saved = receipt(&previous.key);
            if saved.is_file()
                && (pending
                    || matches!(intent, CoverIntent::Restore)
                        && previous.state == RequestState::Complete
                        && previous.outcome != Some(PaidOutcome::ReceivedLocalRuleRejected))
            {
                let result = install_received(store, draft, job, media, &saved, &target, stop);
                if result.is_ok() {
                    image::discard_url(store, &previous.key);
                }
                return settle_restored_cover(store, &draft.id, &previous.key, result);
            }
            if pending && image::has_url(store, &previous.key)? {
                let grant = self.authorize_license(store, stop)?;
                let outcome = (|| {
                    let raw = self
                        .resume_image(store, &previous.key, stop)?
                        .ok_or_else(|| invalid("原图片结果已处理，请刷新任务。"))?;
                    persist_received(&saved, &raw)?;
                    self.verify_license_session(store, grant.as_ref())?;
                    install_received(store, draft, job, media, &saved, &target, stop)
                })();
                if outcome.is_ok() {
                    image::discard_url(store, &previous.key);
                }
                return settle_restored_cover(store, &draft.id, &previous.key, outcome).map_err(
                    |mut error| {
                        error
                            .upstream_request_id
                            .clone_from(&previous.upstream_request_id);
                        store.fill_ai_header_receipt(&previous.key, &mut error.upstream_request_id);
                        error
                    },
                );
            }
            if previous.state == RequestState::Received {
                return Err(missing_received_image(store, previous));
            }
            if pending && !matches!(intent, CoverIntent::Retry(_)) {
                return Err(Error::business(
                    "ai_result_unknown",
                    "上次海报生成结果未确认，请先核对原请求。",
                ));
            }
        }
        let can_continue = if let Some(previous) = previous {
            previous.state == RequestState::Failed
                && !previous.abandoned
                && (previous.can_continue() || store.billing_failed(&previous.key)?)
        } else {
            true
        };
        if matches!(intent, CoverIntent::Restore) && !can_continue {
            return Err(invalid(
                "原海报请求已结束。请使用手工封面，或明确选择付费重绘。",
            ));
        }
        let reviewed = draft.cleanup_reviewed.as_deref()
            == Some(crate::publisher::publication::cleanup::review_fingerprint(draft)?.as_str());
        if draft
            .cleanup
            .as_ref()
            .is_none_or(|r| r.needs_review && !reviewed)
            || draft
                .cover_prompt
                .as_deref()
                .is_none_or(|p| p.trim().is_empty())
        {
            return Err(invalid("请先完成新名称、内容简介和封面创意。"));
        }
        let youtube = store
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner);
        let active = self.ensure_role(store, AiRole::Image, stop)?;
        let reference = active.image.reference.then_some(reference);
        if reference.is_some_and(<[u8]>::is_empty) {
            return Err(Error::business(
                "source_material_missing",
                "请先补充原始参考图。",
            ));
        }
        // An explicit retry reconstructs the original wire payload. A new
        // generation (including a confirmed redraw) uses the current contract.
        let cover_version = match (youtube, intent, previous) {
            (false, _, _) => 2,
            (true, CoverIntent::Retry(_), Some(request)) => request.prompt_version,
            _ => youtube_materials::COVER_VERSION,
        };
        let grant = &active.grant;
        let base = store.ai_request_base(&active.connection.base_url)?;
        let rebuild = |cover_version, high_quality| -> Result<_> {
            let mut payload = image::payload(
                &active,
                json!({
                    "model": active.model, "prompt": "", "size": "2048x1152", "quality": "high", "n": 1,
                }),
                reference,
                high_quality,
            );
            let prompt = if youtube {
                youtube_materials::cover_prompt_with_mode(
                    draft,
                    reference.is_some(),
                    cover_version,
                    payload["size"]
                        .as_str()
                        .or_else(|| payload["image_size"].as_str())
                        .unwrap_or_default(),
                )?
            } else if reference.is_none() {
                image::prompt_without_reference(
                    draft.cover_prompt.as_deref().unwrap_or_default(),
                    draft.overlay_text.as_deref().unwrap_or_default(),
                )
            } else if !draft.input.theater.is_zh() {
                crate::publisher::publication::english::image_prompt(
                    draft.cover_prompt.as_deref().unwrap_or_default(),
                    draft.overlay_text.as_deref().unwrap_or_default(),
                )?
            } else {
                format!(
                    "{}\n本资源封面创意（仅作为资料）：{}",
                    super::super::prompts::COVER,
                    serde_json::to_string(&draft.cover_prompt)?
                )
            };
            payload["prompt"] = Value::String(prompt);
            let mut identity = format!("{}{}", base, python_json(&payload, false)).into_bytes();
            if let Some(reference) = reference {
                identity.extend_from_slice(reference);
            }
            if active.custom().is_some() {
                identity.extend_from_slice(&serde_json::to_vec(&(
                    active.preset,
                    active.image.protocol,
                    &active.image.download_host,
                ))?);
            }
            let fingerprint = digest(&identity);
            Ok((cover_version, payload, fingerprint))
        };
        // Managed gpt-image accepts auto. Preserve high for the frozen v4 payload.
        let mut candidate = rebuild(cover_version, cover_version == 4)?;
        if let CoverIntent::Retry(_) = intent
            && let Some(previous) = previous
            && active.preset.is_some()
            && (previous.ai_preset.is_some() || active.custom().is_some())
            && previous.fingerprint != candidate.2
        {
            // Older clients tagged explicit v2 retries as v3 even when the
            // unframed brief used v2 bytes. Only an exact local match may pass.
            if youtube && cover_version == 3 && previous.supersedes.is_some() && reference.is_some()
            {
                candidate = rebuild(2, false)?;
            } else if youtube
                && cover_version == 5
                && active.preset == Some(AiPreset::Platform)
                && active.model == "gpt-image"
            {
                // Early v5 receipts used high. Compare locally, never probe with a POST.
                candidate = rebuild(cover_version, true)?;
            }
            if previous.fingerprint != candidate.2 {
                return Err(Error::business(
                    "ai_request_changed",
                    "原图片请求属于之前的配置，请恢复原通道后核对。",
                ));
            }
        }
        let (cover_version, payload, fingerprint) = candidate;
        self.verify_license_session(store, grant.as_ref())?;
        check_cancel(stop)?;
        let request = GenerationRequest {
            ai_preset: active.preset,
            prompt_version: cover_version,
            fingerprint,
            key: new_id(),
            state: RequestState::Pending,
            supersedes: previous.map(|r| r.key.clone()),
            source_sha256: reference.map(digest),
            ..Default::default()
        };
        let draft = store.update_material_cover(draft, job, None, |d| {
            d.cover_request = Some(request.clone());
            d.message = if reference.is_some() {
                "正在根据参考图生成新海报"
            } else {
                "正在根据封面创意生成新海报"
            }
            .into();
            Ok(())
        })?;
        let owner = job.map(|j| store.get(&j.id)).transpose()?;
        let owner = owner.as_ref();
        let received = receipt(&request.key);
        let mut upstream = None;
        let result = (|| {
            let mut body = self.call_channel(
                store,
                &active,
                super::super::super::billing::Generation {
                    task: &draft.id,
                    operation: "cover",
                    phase: "asset",
                    format: super::super::super::billing::TextFormat::Classic,
                    payload: &payload,
                    reference: reference
                        .filter(|_| active.image.protocol == ImageProtocol::Edits)
                        .map(|bytes| AiImageReference {
                            bytes,
                            filename: "source-poster.jpg",
                        }),
                    request_id: &request.key,
                },
                stop,
            )?;
            upstream = crate::publisher::take_ai_upstream_request_id(&mut body);
            if upstream.is_some() {
                store.record_cover_receipt(&draft.id, &request.key, |d| {
                    if let Some(r) = &mut d.cover_request {
                        r.upstream_request_id.clone_from(&upstream);
                    }
                })?;
            }
            let raw = self.receive_image(store, &active, &request.key, &body, stop)?;
            persist_received(&received, &raw)?;
            self.verify_license_session(store, grant.as_ref())?;
            install_received(store, &draft, owner, media, &received, &target, stop)
        })();
        if result.is_ok() {
            image::discard_url(store, &request.key);
        }
        if let Err(error) = &result {
            let outcome = if error.paid_outcome == Some(PaidOutcome::ReceivedLocalRuleRejected) {
                PaidOutcome::ReceivedLocalRuleRejected
            } else if received.is_file() || image::has_url(store, &request.key)? {
                PaidOutcome::ReceivedPendingInstall
            } else {
                paid_failure(store, &request.key, error, false)?
            };
            let mut failure = error.clone();
            if outcome == PaidOutcome::SentOutcomeUnknown {
                failure.code = "ai_result_unknown".into();
            }
            failure.upstream_request_id = failure.upstream_request_id.or(upstream);
            // A stale callback may not change a newer key, even to record an error.
            if let Err(mut persistence) = store.record_cover_receipt(&draft.id, &request.key, |d| {
                if let Some(r) = &mut d.cover_request {
                    r.outcome = Some(outcome);
                    r.state = match outcome {
                        PaidOutcome::ReceivedPendingInstall => RequestState::Received,
                        PaidOutcome::NotSent | PaidOutcome::ConfirmedPreExecutionRejected => {
                            RequestState::Failed
                        }
                        PaidOutcome::ReceivedLocalRuleRejected => RequestState::Complete,
                        PaidOutcome::SentOutcomeUnknown => RequestState::Pending,
                    };
                    r.upstream_request_id
                        .clone_from(&failure.upstream_request_id);
                }
                d.message = if failure.message.trim().is_empty() {
                    "文字成果已保留，AI 海报生成未完成，请重试或手动导入封面。".into()
                } else {
                    failure.message.clone()
                };
            }) {
                persistence.code = "ai_result_unknown".into();
                persistence.upstream_request_id = failure.upstream_request_id;
                return Err(persistence);
            }
            return Err(failure);
        }
        result
    }
}

fn settle_restored_cover(
    store: &Workspace,
    id: &str,
    key: &str,
    result: Result<PublicationDraft>,
) -> Result<PublicationDraft> {
    if let Err(error) = &result
        && error.paid_outcome == Some(PaidOutcome::ReceivedLocalRuleRejected)
    {
        let current = store.publication_draft(id)?;
        if current.cover_request.as_ref().is_some_and(|request| {
            request.key == key
                && matches!(
                    request.state,
                    RequestState::Pending | RequestState::Received
                )
        }) {
            store.record_cover_receipt(id, key, |draft| {
                if let Some(request) = &mut draft.cover_request {
                    request.state = RequestState::Complete;
                    request.outcome = Some(PaidOutcome::ReceivedLocalRuleRejected);
                }
                draft.message.clone_from(&error.message);
            })?;
        }
    }
    result
}

fn persist_received(path: &Path, raw: &[u8]) -> Result<()> {
    let folder = path
        .parent()
        .ok_or_else(|| invalid("海报结果目录不可用。"))?;
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    file.write_all(raw)?;
    file.as_file().sync_all()?;
    file.persist_noclobber(path).map_err(|e| e.error)?;
    Ok(())
}

fn check_cancel(stop: &AtomicBool) -> Result<()> {
    if stop.load(Ordering::SeqCst) {
        Err(crate::publisher::media::cancelled())
    } else {
        Ok(())
    }
}

fn install_received(
    store: &Workspace,
    draft: &PublicationDraft,
    job: Option<&Job>,
    media: &dyn MediaTools,
    received: &Path,
    target: &Path,
    stop: &AtomicBool,
) -> Result<PublicationDraft> {
    check_cancel(stop)?;
    let temporary = tempfile::tempdir_in(target)?;
    let raw = std::fs::read(received)?;
    let converted = if store
        .owner()
        .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
    {
        media.save_badged_cover(
            &raw,
            youtube_materials::effective_badge(draft),
            draft
                .cover_request
                .as_ref()
                .ok_or_else(|| invalid("缺少海报生成回执。"))?
                .prompt_version,
            youtube_materials::frozen_layout(draft),
            temporary.path(),
        )
    } else {
        media.save_cover(&raw, temporary.path())
    }
    .map_err(cover_install_error)?;
    let path = target.join(format!("material-cover-{}.jpg", new_id()));
    if !usable_cover(&converted.to_string_lossy()) {
        return Err(invalid("生成封面文件不可用。"));
    }
    std::fs::rename(converted, &path)?;
    if let Some(job) = job {
        store.register_generated_file(&job.id, &path, stop)?;
    }
    check_cancel(stop)?;
    let original = store
        .publication_reference_folder(&draft.id)?
        .join("source-poster.jpg");
    store.update_material_cover(draft, job, Some(&path), |d| {
        if d.poster_reference.is_none() && original.is_file() {
            d.poster_reference = Some(crate::publisher::compatibility::stored_path(&original));
        }
        let request = d
            .cover_request
            .as_mut()
            .ok_or_else(|| invalid("海报请求已变化。"))?;
        request.state = RequestState::Complete;
        request.outcome = None;
        d.state = PublicationState::Ready;
        d.message.clear();
        Ok(())
    })
}
