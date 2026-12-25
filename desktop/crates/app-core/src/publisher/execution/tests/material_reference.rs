use super::*;
use crate::publisher::publication::{PaidTarget, PublicationCommand, PublicationState};

#[test]
fn only_a_saved_manual_approval_survives_first_source_read() {
    use crate::publisher::publication::{DescriptionState, PublicationInput, cleanup, job_content};
    let (_dir, store, _, _, _) = fixture();
    for (letter, paid, mismatch) in [('A', false, false), ('B', true, false), ('C', false, true)] {
        let id = letter.to_string().repeat(11);
        let mut job = store
            .add(Job {
                source_url: format!("https://www.youtube.com/watch?v={id}"),
                title: "用户保存的片名".into(),
                description: "手工发布说明".into(),
                hashtags: vec!["手工话题".into()],
                source_tags: vec!["手工关键词".into()],
                channel_id: "UC-one".into(),
                text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                material_mode: Some(MaterialMode::AiRegenerate),
                source_download_mismatch: mismatch,
                ..Default::default()
            })
            .unwrap();
        let profile = PublicationProfile {
            material_mode: job.material_mode,
            text_policy: job.text_policy,
            append_template: Some(false),
            ..Default::default()
        };
        let input: PublicationInput = serde_json::from_value(json!({
            "source_id":id,"title":"原剧名","facts":"原视频说明","channel_id":"UC-one","channel_name":"频道",
            "text_policy":"material_modes_v1","material_mode":"ai_regenerate"
        })).unwrap();
        let draft = store
            .prepare_publication_profile(input, profile, 1)
            .unwrap();
        let original_content = job_content(&job);
        let approved = store
            .mutate_publication(&draft.id, draft.revision, |draft| {
                draft.content = original_content.clone();
                draft.description_state = Some(DescriptionState::Manual);
                draft.state = PublicationState::Ready;
                draft.cleanup_reviewed = Some(cleanup::review_fingerprint(draft)?);
                Ok(())
            })
            .unwrap();
        job = store
            .update(&job.id, |job| {
                job.publication = Some(approved.binding());
                job.cleanup_approval = Some(cleanup::job_fingerprint(job)?);
                if paid {
                    job.ai_requests.insert(
                        "text".into(),
                        GenerationRequest {
                            key: "original-paid-request".into(),
                            state: RequestState::Complete,
                            ..Default::default()
                        },
                    );
                }
                Ok(())
            })
            .unwrap();
        let first = SourceMetadata {
            source_id: id,
            title: Some("新读取的原剧名".into()),
            fetched_at: 1.0,
            ..serde_json::from_value(json!({
                "source_id":"placeholder","fetched_at":0.0,"description":"原视频说明"
            }))
            .unwrap()
        };
        let stored = store.install_source_metadata(&job, first.clone()).unwrap();
        assert_eq!(job_content(&stored), original_content);
        assert_eq!(stored.source_metadata, Some(first));
        assert!(!stored.reviewed);
        assert_eq!(
            rules::publish::text_approval_valid(&stored).unwrap(),
            !paid && !mismatch
        );
        assert_eq!(stored.ai_requests.len(), usize::from(paid));
        if !paid && !mismatch {
            let rebound = store.publication_draft(&approved.id).unwrap();
            assert_eq!(rebound.input.source_metadata, stored.source_metadata);
            assert_eq!(rebound.content, original_content);
        }
    }
}

#[test]
fn cleanup_only_removes_expired_explicitly_retired_cover_receipts_without_references() {
    let (_dir, store, _, _, _) = fixture();
    let draft = store.prepare_publication_profile(
        serde_json::from_value(json!({"source_id":"ABCDEFGHIJK","title":"故事","facts":"任务事实","channel_id":"UC-one","channel_name":"频道"})).unwrap(),
        PublicationProfile { material_mode: Some(MaterialMode::AiRegenerate), ..Default::default() }, 1,
    ).unwrap();
    let old = "approved-old";
    let draft = store
        .update_material_cover(&draft, None, None, |draft| {
            draft.cover_request = Some(GenerationRequest {
                key: old.into(),
                state: RequestState::Complete,
                ..Default::default()
            });
            Ok(())
        })
        .unwrap();
    let folder = store.publication_reference_folder(&draft.id).unwrap();
    let previous = folder.join(format!(
        "cover-received-{}.bin",
        compatibility::digest(old.as_bytes())
    ));
    let orphan = folder.join("cover-received-no-retirement-record.bin");
    std::fs::write(&previous, b"recoverable source").unwrap();
    std::fs::write(&orphan, b"unknown, keep it").unwrap();
    let job = store
        .add(Job {
            reference_path: compatibility::stored_path(&previous),
            ..Default::default()
        })
        .unwrap();
    let next = store
        .update_material_cover(&draft, None, None, |draft| {
            draft.cover_request = Some(GenerationRequest {
                key: "current".into(),
                state: RequestState::Received,
                supersedes: Some(old.into()),
                ..Default::default()
            });
            Ok(())
        })
        .unwrap();
    let current = folder.join(format!(
        "cover-received-{}.bin",
        compatibility::digest(next.cover_request.unwrap().key.as_bytes())
    ));
    std::fs::write(&current, b"still recovers on reopen").unwrap();
    let stop = AtomicBool::new(false);
    store
        .clean_retired_cover_receipts(now() + 86400.0, &stop)
        .unwrap();
    assert!(previous.exists());
    let expired = now() + 8.0 * 86400.0;
    store.clean_retired_cover_receipts(expired, &stop).unwrap();
    assert!(previous.exists());
    store
        .update(&job.id, |job| {
            job.reference_path.clear();
            Ok(())
        })
        .unwrap();
    store.clean_retired_cover_receipts(expired, &stop).unwrap();
    assert!(!previous.exists());
    assert!(current.exists() && orphan.exists());
}

#[test]
fn signed_thumbnail_retries_canonical_sizes_only_after_not_found() {
    let folder = tempfile::tempdir().unwrap();
    let options = DownloadOptions::from_settings(&Default::default());
    let stop = AtomicBool::new(false);
    let base = "https://i9.ytimg.com/vi/dQw4w9WgXcQ";
    let sd = format!("{base}/sddefault.jpg");
    let hq = format!("{base}/hqdefault.jpg");
    let signed = |name| format!("https://i9.ytimg.com/vi_webp/dQw4w9WgXcQ/{name}?sqp=abc&rs=def");

    for (original, fallbacks) in [
        (signed("maxresdefault.webp"), vec![&sd, &hq]),
        (signed("sddefault.webp"), vec![&hq]),
        (signed("hqdefault.webp"), vec![&hq]),
        (format!("{sd}?sqp=abc&rs=def"), vec![&hq]),
        (
            format!("{base}/maxresdefault.jpg?sqp=abc&rs=def"),
            vec![&sd, &hq],
        ),
        (format!("{base}/hq720.jpg"), vec![&sd, &hq]),
        (format!("{base}/maxres2.jpg"), vec![&sd, &hq]),
        (format!("{base}/oar2.jpg"), vec![&sd, &hq]),
    ] {
        let media = Media::default();
        let mut replies = media.poster_replies.lock().unwrap();
        replies.extend(fallbacks.iter().map(|_| Some("source_image_missing")));
        replies.push_back(None);
        drop(replies);
        let poster = super::super::source_cover::download_source_poster(
            &media,
            "dQw4w9WgXcQ",
            Some(&original),
            None,
            folder.path(),
            &options,
            &stop,
        )
        .unwrap();
        assert_eq!(std::fs::read(poster).unwrap(), b"downloaded poster");
        assert_eq!(
            media.poster_urls.lock().unwrap().iter().collect::<Vec<_>>(),
            std::iter::once(&original)
                .chain(fallbacks)
                .collect::<Vec<_>>()
        );
    }

    for code in [
        "source_image_rate_limited",
        "source_image_access_denied",
        "source_image_timeout",
    ] {
        let media = Media::default();
        media.poster_replies.lock().unwrap().push_back(Some(code));
        let original = signed("maxresdefault.webp");
        assert_eq!(
            super::super::source_cover::download_source_poster(
                &media,
                "dQw4w9WgXcQ",
                Some(&original),
                None,
                folder.path(),
                &options,
                &stop
            )
            .unwrap_err()
            .code,
            code
        );
        assert_eq!(media.poster_urls.lock().unwrap().as_slice(), &[original]);
    }

    let original = format!("{base}/hq720.jpg");
    let catalog = "https://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg";
    let catalog_only = Media::default();
    catalog_only
        .poster_replies
        .lock()
        .unwrap()
        .extend([Some("source_image_missing"), None]);
    super::super::source_cover::download_source_poster(
        &catalog_only,
        "dQw4w9WgXcQ",
        None,
        Some(&original),
        folder.path(),
        &options,
        &stop,
    )
    .unwrap();
    assert_eq!(
        catalog_only
            .poster_urls
            .lock()
            .unwrap()
            .iter()
            .collect::<Vec<_>>(),
        [&original, &sd]
    );
    for (last_url, succeeds) in [
        (catalog, true),
        (hq.as_str(), false),
        ("https://i.ytimg.com/vi/ABCDEFGHIJK/hqdefault.jpg", false),
    ] {
        let media = Media::default();
        media.poster_replies.lock().unwrap().extend([
            Some("source_image_missing"),
            Some("image_invalid"),
            Some("source_image_missing"),
            None,
        ]);
        let result = super::super::source_cover::download_source_poster(
            &media,
            "dQw4w9WgXcQ",
            Some(&original),
            Some(last_url),
            folder.path(),
            &options,
            &stop,
        );
        assert_eq!(result.is_ok(), succeeds);
        let mut expected = vec![original.as_str(), sd.as_str(), hq.as_str()];
        if succeeds {
            expected.push(catalog);
        }
        assert_eq!(*media.poster_urls.lock().unwrap(), expected);
    }
}

#[derive(Default)]
struct PosterGateway {
    sent: Mutex<Vec<Vec<u8>>>,
    cancel_after_response: AtomicBool,
    reject_before_execution: AtomicBool,
}

impl AiGateway for PosterGateway {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(
            json!({"data":[{"id":"test-text","capabilities":["text"]},{"id":"test-image","capabilities":["image"]}]}),
        )
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        Ok(json!({"features":{"referenceImages":true}}))
    }
    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        panic!("redrawing a cover must not generate text")
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        reference: Option<AiImageReference<'_>>,
        _: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        self.sent
            .lock()
            .unwrap()
            .push(reference.unwrap().bytes.to_vec());
        if self.reject_before_execution.load(Ordering::SeqCst) {
            return Err(crate::publisher::generation_http_failure(
                404,
                &json!({"error":{"code":"model_not_found"}}),
            ));
        }
        stop.store(
            self.cancel_after_response.load(Ordering::SeqCst),
            Ordering::SeqCst,
        );
        Ok(json!({"data":[{"b64_json":"Zg=="}]}))
    }
}

#[test]
fn standalone_cover_downloads_a_missing_original_for_the_same_resource() {
    let (_dir, store, media, _, base) = fixture();
    let gateway = Arc::new(PosterGateway::default());
    let execution = Execution::new(
        store.clone(),
        base.google.clone(),
        media.clone(),
        Arc::new(AiPacking::new(gateway.clone())),
    );
    store
        .update_settings(|settings| {
            settings.text_model = "test-text".into();
            settings.image_model = "test-image".into();
            Ok(())
        })
        .unwrap();
    let source = "dQw4w9WgXcQ";
    let url = "https://i9.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    let seed = store.prepare_publication_profile(
        serde_json::from_value(json!({"source_id":source, "title":"素材", "facts":"", "channel_id":"UC-one", "channel_name":"频道"})).unwrap(),
        PublicationProfile { material_mode: Some(MaterialMode::AiRegenerate), ..Default::default() },
        1,
    ).unwrap();
    let draft = store
        .mutate_publication(&seed.id, seed.revision, |draft| {
            draft.cover_prompt = Some("test poster".into());
            draft.cleanup = Some(CleanupReport {
                version: Some(3),
                needs_review: false,
                findings: vec![],
            });
            draft.state = PublicationState::Ready;
            Ok(())
        })
        .unwrap();
    let job = store.add(Job {
        title: "新素材".into(),
        channel_id: "UC-one".into(),
        material_mode: Some(MaterialMode::AiRegenerate),
        publication: Some(draft.binding()),
        resource: Some(serde_json::from_value(json!({
            "theater":"zh", "id":source, "url":format!("https://www.youtube.com/watch?v={source}"),
            "title":"素材", "description":"", "thumbnail":url, "published_at":"", "fetched_at":""
        })).unwrap()),
        ..Default::default()
    }).unwrap();
    media.poster_replies.lock().unwrap().push_back(None);
    execution
        .run_job_material_cover(&job, CoverIntent::Redraw, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(media.poster_urls.lock().unwrap().as_slice(), &[url]);
    assert_eq!(
        gateway.sent.lock().unwrap().as_slice(),
        &[b"downloaded poster".to_vec()]
    );
    assert_eq!(
        std::fs::read(
            store
                .publication_reference_folder(&draft.id)
                .unwrap()
                .join("source-poster.jpg")
        )
        .unwrap(),
        b"downloaded poster"
    );
    assert_eq!(
        std::fs::read(store.get(&job.id).unwrap().cover_path).unwrap(),
        b"f"
    );
}

#[test]
fn redraw_uses_only_original_or_supplied_reference_and_abandoned_receipt_never_replays() {
    let (dir, store, media, _, base) = fixture();
    let gateway = Arc::new(PosterGateway::default());
    let execution = Arc::new(Execution::new(
        store.clone(),
        base.google.clone(),
        media,
        Arc::new(AiPacking::new(gateway.clone())),
    ));
    store
        .update_settings(|s| {
            s.text_model = "test-text".into();
            s.image_model = "test-image".into();
            Ok(())
        })
        .unwrap();
    let seed = store.prepare_publication_profile(
        serde_json::from_value(json!({"source_id":"mock", "title":"素材", "facts":"", "channel_id":"UC-one", "channel_name":"频道"})).unwrap(),
        PublicationProfile {material_mode:Some(MaterialMode::AiRegenerate),append_template:Some(false), ..Default::default()}, 1,
    ).unwrap();
    let draft = store
        .mutate_publication(&seed.id, seed.revision, |d| {
            d.cover_prompt = Some("test poster".into());
            d.cleanup = Some(CleanupReport {
                version: Some(3),
                needs_review: false,
                findings: vec![],
            });
            d.state = PublicationState::Ready;
            Ok(())
        })
        .unwrap();
    let original = store
        .publication_reference_folder(&draft.id)
        .unwrap()
        .join("source-poster.jpg");
    let supplied = dir.path().join("supplied.jpg");
    let stale = dir.path().join("automatic-frame.jpg");
    std::fs::write(&stale, b"wrong image").unwrap();
    let job = store
        .add(Job {
            title: "素材".into(),
            channel_id: "UC-one".into(),
            material_mode: Some(MaterialMode::AiRegenerate),
            publication: Some(draft.binding()),
            source_cover_path: stale.to_string_lossy().into(),
            ..Default::default()
        })
        .unwrap();
    let stop = AtomicBool::new(false);
    let redraw = || {
        execution.run_job_material_cover(&store.get(&job.id).unwrap(), CoverIntent::Redraw, &stop)
    };
    let available = || {
        execution
            .publication_command(PublicationCommand::PaidStatus {
                job: job.id.clone(),
            })
            .unwrap()
            .source_poster_available
            .unwrap()
    };

    assert!(!available());
    assert_eq!(redraw().unwrap_err().code, "source_material_missing");
    assert!(gateway.sent.lock().unwrap().is_empty());
    std::fs::write(&supplied, b"supplied").unwrap();
    store
        .update(&job.id, |j| {
            j.reference_path = supplied.to_string_lossy().into();
            Ok(())
        })
        .unwrap();
    assert!(available());
    gateway
        .reject_before_execution
        .store(true, Ordering::SeqCst);
    assert_eq!(redraw().unwrap_err().code, "model_not_found");
    let rejected = store.publication_draft(&draft.id).unwrap();
    assert_eq!(rejected.state, PublicationState::Ready);
    let old_request = rejected.cover_request.unwrap();
    let current = store.get(&job.id).unwrap();
    assert!(store.pending_paid_draft_cover(&current).unwrap().is_none());
    gateway
        .reject_before_execution
        .store(false, Ordering::SeqCst);
    execution
        .run_job_material_cover(&current, CoverIntent::Restore, &stop)
        .unwrap();
    let recovered = store
        .publication_draft(&draft.id)
        .unwrap()
        .cover_request
        .unwrap();
    assert_eq!(
        recovered.supersedes.as_deref(),
        Some(old_request.key.as_str())
    );
    let first = store.get(&job.id).unwrap().cover_path;
    assert_eq!(std::fs::read(&first).unwrap(), b"f");
    assert_eq!(
        gateway.sent.lock().unwrap().as_slice(),
        &[b"supplied".to_vec(), b"supplied".to_vec()]
    );

    std::fs::write(&original, b"original").unwrap();
    gateway.cancel_after_response.store(true, Ordering::SeqCst);
    assert_eq!(redraw().unwrap_err().code, "cancelled");
    stop.store(false, Ordering::SeqCst);
    let received = store
        .publication_draft(&draft.id)
        .unwrap()
        .cover_request
        .unwrap();
    assert_eq!(received.state, RequestState::Received);
    let receipt = original.parent().unwrap().join(format!(
        "cover-received-{}.bin",
        compatibility::digest(received.key.as_bytes())
    ));
    assert_eq!(std::fs::read(&receipt).unwrap(), b"f");
    let resolve = |retry| {
        execution.publication_command(PublicationCommand::ResolvePaid {
            job: job.id.clone(),
            target: PaidTarget::DraftCover,
            key: received.key.clone(),
            retry,
        })
    };
    resolve(false).unwrap();
    assert!(resolve(true).is_err());
    let restore = || {
        execution.run_job_material_cover(&store.get(&job.id).unwrap(), CoverIntent::Restore, &stop)
    };
    restore().unwrap();
    assert_eq!(store.get(&job.id).unwrap().cover_path, first);
    std::fs::remove_file(&first).unwrap();
    std::fs::remove_file(&original).unwrap();
    std::fs::remove_file(&supplied).unwrap();
    assert!(!available());
    assert!(restore().unwrap_err().message.contains("原海报请求已结束"));
    assert!(!Path::new(&first).exists());
    let final_draft = store.publication_draft(&draft.id).unwrap();
    assert_eq!(final_draft.cover_path.as_ref(), Some(&first));
    let final_request = final_draft.cover_request.unwrap();
    assert!(final_request.abandoned);
    assert_eq!(final_request.key, received.key);
    assert_eq!(
        gateway.sent.lock().unwrap().as_slice(),
        &[
            b"supplied".to_vec(),
            b"supplied".to_vec(),
            b"original".to_vec()
        ]
    );
}

#[test]
fn reuse_restores_only_the_missing_job_path_from_the_selected_draft() {
    let (dir, store, media, ai, execution) = fixture();
    let selected = dir.path().join("approved.jpg");
    let original = dir.path().join("source.jpg");
    let video = dir.path().join("video.mp4");
    std::fs::write(&selected, b"approved artwork").unwrap();
    std::fs::write(&original, b"older source artwork").unwrap();
    std::fs::write(&video, b"local video").unwrap();

    let seed = store.prepare_publication_profile(
        serde_json::from_value(json!({"source_id":"mock","title":"素材","facts":"","channel_id":"UC-one","channel_name":"频道"})).unwrap(),
        PublicationProfile {material_mode: Some(MaterialMode::ReuseSource), append_template: Some(false), ..Default::default()},
        1,
    ).unwrap();
    let draft = store
        .mutate_publication(&seed.id, seed.revision, |d| {
            d.cover_path = Some(compatibility::stored_path(&selected));
            d.poster_reference = Some(compatibility::stored_path(&original));
            d.state = PublicationState::Ready;
            Ok(())
        })
        .unwrap();
    let created = store.add(Job {
        material_mode: Some(MaterialMode::ReuseSource),
        text_policy: Some(ResourceTextPolicy::MaterialModesV1),
        channel_id: draft.input.channel_id.clone(),
        title: "素材".into(),
        source_metadata: Some(serde_json::from_value(json!({
            "source_id":"mock","fetched_at":1.0,"thumbnail":"https://example.test/poster.jpg"
        })).unwrap()),
        publication: Some(draft.binding()),
        source_cover_path: compatibility::stored_path(&original),
        video_path: compatibility::stored_path(&video),
        ..Default::default()
    }).unwrap();
    let partial = store
        .update(&created.id, |j| {
            j.reviewed = true;
            j.cleanup_approval = Some(crate::publisher::publication::cleanup::job_fingerprint(j)?);
            Ok(())
        })
        .unwrap();
    assert!(partial.cover_path.is_empty() && partial.work_dir.is_empty());
    let stop = AtomicBool::new(false);
    let restored = execution.prepare_reused_cover(&partial, &stop).unwrap();
    let mut expected = partial;
    expected.cover_path = compatibility::stored_path(&selected);
    let expected = serde_json::to_value(&expected).unwrap();
    assert_eq!(serde_json::to_value(&restored).unwrap(), expected);
    let repeated = execution.prepare_reused_cover(&restored, &stop).unwrap();
    assert_eq!(serde_json::to_value(&repeated).unwrap(), expected);
    assert_eq!(
        serde_json::to_value(store.get(&created.id).unwrap()).unwrap(),
        expected
    );
    assert_eq!(
        serde_json::to_value(store.publication_draft(&draft.id).unwrap()).unwrap(),
        serde_json::to_value(&draft).unwrap()
    );
    assert_eq!(std::fs::read(selected).unwrap(), b"approved artwork");
    // Both cover download and frame extraction would first allocate a job work directory.
    assert!(restored.work_dir.is_empty());
    assert_eq!(media.references.load(Ordering::SeqCst), 0);
    assert!(ai.calls.lock().unwrap().is_empty());
}

#[test]
fn reuse_skips_empty_or_oversized_source_covers() {
    let (dir, store, _, _, execution) = fixture();
    let source = dir.path().join("source.jpg");
    let job = store
        .add(Job {
            material_mode: Some(MaterialMode::ReuseSource),
            source_cover_path: compatibility::stored_path(&source),
            reviewed: true,
            ..Default::default()
        })
        .unwrap();
    for len in [0, 2 * 1024 * 1024 + 1] {
        std::fs::File::create(&source)
            .unwrap()
            .set_len(len)
            .unwrap();
        let error = execution
            .prepare_reused_cover(&job, &AtomicBool::new(false))
            .unwrap_err();
        assert_eq!(error.code, source_cover::COVER_MISSING);
        let persisted = store.get(&job.id).unwrap();
        assert!(persisted.cover_path.is_empty() && persisted.reviewed);
    }
}
