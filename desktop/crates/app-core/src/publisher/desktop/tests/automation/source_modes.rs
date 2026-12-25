use super::*;

pub(super) fn metadata() -> SourceMetadata {
    SourceMetadata {
        identity: None,
        source_id: "AAAAAAAAAAA".into(),
        title: Some("原标题 #原话题".into()),
        description: Some("剧情介绍\n欢迎原频道 https://youtube.com/@original".into()),
        thumbnail: Some("https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg".into()),
        tags: Some(vec!["原关键词".into(), "two words".into()]),
        channel: Some("原频道".into()),
        channel_url: None,
        fetched_at: 1000.0,
    }
}
fn configured_mode(desktop: &PublisherDesktop, mode: SourceMode) {
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 1,
            profile: Some(PublicationProfile {
                resource_mode: mode,
                template: "自己的模板".into(),
                ..Default::default()
            }),
        })
        .unwrap();
}

#[test]
fn automatic_material_reuse_reads_metadata_and_reaches_the_confirmation_list() {
    let (_temp, desktop, pipeline, scope) = fixture();
    pipeline.raw_download.store(true, Ordering::SeqCst);
    pipeline.metadata_empty.store(true, Ordering::SeqCst);
    pipeline.poster_failure.store(true, Ordering::SeqCst);
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 1,
            profile: Some(PublicationProfile {
                material_mode: Some(crate::publisher::MaterialMode::ReuseSource),
                append_template: Some(false),
                ..Default::default()
            }),
        })
        .unwrap();
    let batch = prepare(&desktop, &scope);
    let draft = batch.members[0]
        .publication
        .as_ref()
        .expect("publication draft");
    assert!(draft.input.source_metadata.is_some(), "{}", draft.message);
    assert_eq!(
        draft.state,
        crate::publisher::publication::PublicationState::Ready,
        "{}",
        draft.message
    );
    assert_eq!(draft.content.title, "原标题 #原话题");
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    confirm(&desktop, &batch);
    wait(&desktop);
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(
        snapshot.jobs[0].job.state,
        JobState::Done,
        "{}",
        snapshot.jobs[0].job.message
    );
    assert_eq!(
        std::fs::read(&snapshot.jobs[0].job.cover_path).unwrap(),
        b"synthetic-frame"
    );
    let calls = pipeline.calls.lock().unwrap();
    let poster = calls.iter().position(|call| *call == "poster").unwrap();
    let frame = calls.iter().position(|call| *call == "frame").unwrap();
    let upload = calls.iter().position(|call| *call == "create").unwrap();
    assert!(poster < frame && frame < upload);
}

#[test]
fn automatic_material_preflight_failure_keeps_an_actionable_reason() {
    let (_temp, desktop, _pipeline, scope) = fixture();
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 1,
            profile: Some(PublicationProfile {
                material_mode: Some(crate::publisher::MaterialMode::ReuseSource),
                append_template: Some(false),
                ..Default::default()
            }),
        })
        .unwrap();
    let batch = prepare(&desktop, &scope);
    let member = &batch.members[0];
    assert_eq!(member.state, MemberState::Attention);
    assert!(
        !member.message.is_empty(),
        "an unconfigured AI dependency must explain its preflight rejection"
    );
    assert_eq!(
        member.publication.as_ref().unwrap().state,
        crate::publisher::publication::PublicationState::Attention
    );
}

#[test]
fn manual_original_materials_keep_the_source_use_the_template_and_pass_preflight() {
    let (temp, desktop, pipeline, scope) = fixture();
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 1,
            profile: Some(PublicationProfile {
                material_mode: Some(crate::publisher::MaterialMode::ReuseSource),
                append_template: Some(true),
                template: "目标频道模板".into(),
                ..Default::default()
            }),
        })
        .unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(crate::publisher::MaterialMode::ReuseSource),
            request: new_id(),
            scope: scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    let video = temp.path().join("original.mp4");
    let cover = temp.path().join("original.jpg");
    std::fs::write(&video, b"synthetic").unwrap();
    std::fs::write(&cover, b"synthetic").unwrap();
    store
        .update(&id, |job| {
            job.source_metadata = Some(metadata());
            job.video_path = video.display().to_string();
            job.cover_path = cover.display().to_string();
            job.audience = Audience::General;
            Ok(())
        })
        .unwrap();
    let blocked = desktop
        .publish_preflight(&id, &scope)
        .unwrap()
        .blocker
        .unwrap();
    assert_eq!(blocked.code, "text_approval_required");
    assert!(blocked.message.contains("直接采用原素材"));
    let reply = desktop
        .publication_command(PublicationCommand::UseOriginal { job: id.clone() })
        .unwrap();
    let job = reply.job.unwrap();
    assert_eq!(job.title, metadata().title.unwrap());
    assert_eq!(
        job.description,
        format!("{}\n\n目标频道模板", metadata().description.unwrap())
    );
    assert_eq!(job.cover_path, cover.display().to_string());
    assert!(job.cleanup_approval.is_some());
    assert!(!job.reviewed && !job.rights);
    assert!(pipeline.calls.lock().unwrap().is_empty());
    store
        .update(&id, |job| {
            job.reviewed = true;
            job.rights = true;
            Ok(())
        })
        .unwrap();
    assert!(desktop.publish_preflight(&id, &scope).unwrap().ready);
}

#[test]
fn ai_draft_switch_preserves_video_and_staged_copy_when_original_poster_is_unavailable() {
    use crate::publisher::MaterialMode;
    for import in [false, true] {
        let (temp, desktop, pipeline, scope) = fixture();
        pipeline.poster_failure.store(true, Ordering::SeqCst);
        pipeline.frame_failure.store(true, Ordering::SeqCst);
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let target = store.automation_config().unwrap().channels[0].clone();
        let id = desktop
            .automation_command(AutomationCommand::Manual {
                theater: Default::default(),
                material_mode: Some(MaterialMode::AiRegenerate),
                request: new_id(),
                scope: scope.clone(),
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id,
                channel: target.channel_id,
                source_mode: None,
            })
            .unwrap()
            .job_id
            .unwrap();
        let video = temp.path().join("retained.mp4");
        std::fs::write(&video, b"retained-video").unwrap();
        store
            .update(&id, |job| {
                job.source_metadata = Some(metadata());
                job.video_path = video.to_string_lossy().into();
                job.audience = Audience::General;
                job.error_code = "source_image_connection_failed".into();
                Ok(())
            })
            .unwrap();
        let job = desktop
            .publication_command(PublicationCommand::UseOriginal { job: id.clone() })
            .unwrap()
            .job
            .unwrap();
        assert_eq!(job.id, id);
        assert_eq!(job.material_mode, Some(MaterialMode::ReuseSource));
        assert_eq!(job.video_path, video.to_string_lossy());
        assert_eq!(job.title, metadata().title.unwrap());
        assert!(job.description.contains("剧情介绍"));
        assert!(job.cleanup_approval.is_some() && job.cover_path.is_empty());
        assert!(!desktop.publish_preflight(&id, &scope).unwrap().ready);
        pipeline.frame_failure.store(false, Ordering::SeqCst);
        let restored = if import {
            let image = temp.path().join("local.jpg");
            std::fs::write(&image, b"local-cover").unwrap();
            desktop
                .choose_image(&id, ImageKind::Cover, || Ok(Some(image)))
                .unwrap()
                .unwrap()
        } else {
            desktop
                .publication_command(PublicationCommand::UseVideoFrame { job: id.clone() })
                .unwrap()
                .job
                .unwrap()
        };
        assert_eq!(restored.description, job.description);
        assert_eq!(restored.video_path, job.video_path);
        let expected = if import {
            b"local-cover".as_slice()
        } else {
            b"synthetic-frame".as_slice()
        };
        assert_eq!(std::fs::read(&restored.cover_path).unwrap(), expected);
        assert!(!desktop.publish_preflight(&id, &scope).unwrap().ready);
        store
            .update(&id, |job| {
                job.rights = true;
                job.reviewed = true;
                Ok(())
            })
            .unwrap();
        assert!(desktop.publish_preflight(&id, &scope).unwrap().ready);
        let calls = pipeline.calls.lock().unwrap();
        assert_eq!(
            calls.as_slice(),
            if import {
                &["frame", "import"]
            } else {
                &["frame", "frame"]
            }
        );
        assert_eq!(std::fs::read(&video).unwrap(), b"retained-video");
    }
}

#[test]
fn ai_material_preparation_prefers_the_existing_original_to_a_supplemental_reference() {
    use crate::publisher::MaterialMode;
    let (temp, desktop, pipeline, scope) = fixture();
    pipeline.poster_failure.store(true, Ordering::SeqCst);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(MaterialMode::AiRegenerate),
            request: new_id(),
            scope,
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    let reference = temp.path().join("selected-reference.jpg");
    std::fs::write(&reference, b"selected-reference").unwrap();
    let local_poster = temp.path().join("original-poster.jpg");
    std::fs::write(&local_poster, b"original-poster").unwrap();
    store
        .update(&id, |job| {
            job.source_metadata = Some(metadata());
            job.cover_path = local_poster.to_string_lossy().into();
            Ok(())
        })
        .unwrap();
    let chosen = desktop
        .publication_command(PublicationCommand::UseCoverAsReference { job: id.clone() })
        .unwrap()
        .job
        .unwrap();
    assert_ne!(chosen.reference_path, chosen.cover_path);
    assert_eq!(chosen.cover_path, local_poster.to_string_lossy());
    assert_eq!(
        std::fs::read(&chosen.reference_path).unwrap(),
        b"original-poster"
    );
    let draft = store
        .prepare_job_publication(&chosen, store.publication_input(&chosen).unwrap())
        .unwrap();
    let saved = store
        .publication_reference_folder(&draft.id)
        .unwrap()
        .join("source-poster.jpg");
    std::fs::write(&saved, b"old-reference").unwrap();
    desktop
        .choose_image(&id, ImageKind::Reference, || Ok(Some(reference)))
        .unwrap()
        .unwrap();
    let error = desktop
        .publication_command(PublicationCommand::Apply {
            job: id.clone(),
            regenerate: false,
        })
        .err()
        .expect("the fixture has no configured AI service");
    assert_ne!(error.code, "source_image_connection_failed");
    assert_eq!(std::fs::read(&saved).unwrap(), b"old-reference");
    assert_eq!(std::fs::read(&local_poster).unwrap(), b"original-poster");
    let current = store.get(&id).unwrap();
    let draft = store.publication_draft(&draft.id).unwrap();
    let ready = store
        .mutate_publication(&draft.id, draft.revision, |draft| {
            draft.content.title = "合成生成标题".into();
            draft.content.body = "合成生成简介".into();
            draft.state = crate::publisher::publication::PublicationState::Ready;
            draft.cleanup = Some(crate::publisher::CleanupReport {
                version: Some(3),
                needs_review: false,
                findings: Vec::new(),
            });
            draft.poster_reference = Some(saved.to_string_lossy().into());
            Ok(())
        })
        .unwrap();
    let applied = store
        .apply_publication(
            &id,
            &ready,
            &crate::publisher::store::publication_guard(&current).unwrap(),
            false,
        )
        .unwrap();
    assert_eq!(applied.cover_path, current.cover_path);
    assert_eq!(applied.reference_path, current.reference_path);
    assert_eq!(
        pipeline.calls.lock().unwrap().as_slice(),
        &["import", "import"]
    );
}

#[test]
fn manual_ai_prepare_rechecks_the_selected_resource_before_public_source_access() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(MaterialMode::AiRegenerate),
            request: new_id(),
            scope: scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    pipeline.catalog_unpublished.store(true, Ordering::SeqCst);
    desktop
        .run_job_scoped(&id, Action::Prepare, Some(&scope))
        .unwrap();
    wait(&desktop);
    let stopped = store.get(&id).unwrap();
    assert_eq!(
        stopped.error_code, "resource_not_found",
        "{}",
        stopped.message
    );
    assert!(stopped.video_path.is_empty());
    assert!(!pipeline.metadata_started.load(Ordering::SeqCst));
    assert!(!pipeline.download_started.load(Ordering::SeqCst));
}

#[test]
fn manual_ai_uses_the_same_resource_poster_when_public_metadata_has_no_thumbnail() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(MaterialMode::AiRegenerate),
            request: new_id(),
            scope,
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    store
        .update(&id, |job| {
            let mut source = metadata();
            source.thumbnail = None;
            job.source_metadata = Some(source);
            Ok(())
        })
        .unwrap();
    let result = desktop.publication_command(PublicationCommand::Apply {
        job: id,
        regenerate: false,
    });
    assert!(result.is_err(), "fixture has no configured model service");
    assert_eq!(
        pipeline.calls.lock().unwrap().as_slice(),
        &["poster", "import"]
    );
}

#[test]
fn recovered_original_cover_and_copy_do_not_show_an_old_ai_poster_failure() {
    use crate::publisher::MaterialMode;
    let (temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(MaterialMode::AiRegenerate),
            request: new_id(),
            scope: scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    let poster_error = "海报连接未完成，请检查网络与代理后继续原任务。";
    let previous_draft = store.get(&id).unwrap().publication;
    let set_old_failure = |job: &mut Job| {
        job.state = JobState::Error;
        job.error_code = "source_image_connection_failed".into();
        job.message = poster_error.into();
        job.action = Some(Action::Prepare);
        Ok(())
    };
    store
        .update(&id, |job| {
            job.source_metadata = Some(metadata());
            set_old_failure(job)
        })
        .unwrap();
    desktop
        .save_job(
            &id,
            JobEdit {
                material_mode: Some(MaterialMode::ReuseSource),
                ..Default::default()
            },
        )
        .unwrap();
    let input = temp.path().join("original-poster.jpg");
    std::fs::write(&input, b"original-poster").unwrap();
    desktop
        .choose_image(&id, ImageKind::Cover, || Ok(Some(input)))
        .unwrap()
        .unwrap();
    // Pre-existing 0.1.24 rows may already contain all of these fields at reopen.
    store
        .update(&id, |job| {
            job.publication = previous_draft.clone();
            set_old_failure(job)
        })
        .unwrap();
    let before = store.get(&id).unwrap();
    assert_eq!(before.material_mode, Some(MaterialMode::ReuseSource));
    assert!(before.cover_path.ends_with("cover-imported.jpg"));
    assert!(before.reference_path.is_empty() && before.source_cover_path.is_empty());
    assert!(before.cleanup_approval.is_none());
    let view = desktop
        .snapshot()
        .unwrap()
        .jobs
        .into_iter()
        .find(|view| view.job.id == id)
        .unwrap();
    assert!(view.cover_available);
    assert!(!view.text_approval_valid);
    assert_eq!(view.job.state, JobState::Draft, "{}", view.job.message);
    assert!(!view.job.message.contains(poster_error));
    assert!(view.job.action.is_none());
    assert!(
        desktop
            .publication_command(PublicationCommand::Inspect { job: id.clone() })
            .unwrap()
            .draft
            .is_none()
    );
    let restored = desktop
        .publication_command(PublicationCommand::UseOriginal { job: id.clone() })
        .unwrap()
        .job
        .unwrap();
    assert_eq!(restored.material_mode, Some(MaterialMode::ReuseSource));
    assert_eq!(restored.cover_path, before.cover_path);
    assert!(restored.cleanup_approval.is_some());
    assert!(restored.error_code.is_empty());
    assert!(!desktop.publish_preflight(&id, &scope).unwrap().ready);
    let removed = "Video unavailable. This video has been removed by the uploader";
    store
        .update(&id, |job| {
            job.state = JobState::Error;
            job.error_code = "download_source_unavailable".into();
            job.message = removed.into();
            job.action = Some(Action::Download);
            Ok(())
        })
        .unwrap();
    let adopted = desktop
        .publication_command(PublicationCommand::UseOriginal { job: id.clone() })
        .unwrap()
        .job
        .unwrap();
    assert_eq!(adopted.error_code, "download_source_unavailable");
    assert_eq!(adopted.message, removed);
    assert_eq!(adopted.action, Some(Action::Download));
    assert!(adopted.cleanup_approval.is_some());
    assert_eq!(pipeline.calls.lock().unwrap().as_slice(), &["import"]);
}
fn add(desktop: &PublisherDesktop, scope: &str, mode: Option<SourceMode>) -> String {
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: None,
            request: new_id(),
            scope: scope.into(),
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: mode,
        })
        .unwrap()
        .job_id
        .unwrap();
    // Legacy fixtures predate the unified policy. New-task behavior has its own test.
    store
        .update(&id, |job| {
            job.text_policy = None;
            job.cleanup_approval = None;
            Ok(())
        })
        .unwrap();
    id
}
fn wait(desktop: &PublisherDesktop) {
    let end = Instant::now() + Duration::from_secs(17);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn manual_resource_download_retry_checks_receipt_without_a_separate_source_read() {
    for (mode, failure) in [
        (SourceMode::ChannelRules, ""),
        (SourceMode::SourceOriginal, ""),
        (SourceMode::SourceWithChannel, ""),
        (SourceMode::ChannelRules, "source_metadata_changed"),
        (SourceMode::ChannelRules, "resource_not_found"),
        (SourceMode::ChannelRules, "download_access_required"),
    ] {
        let (_temp, desktop, pipeline, scope) = fixture();
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let target = store.automation_config().unwrap().channels[0].clone();
        let id = desktop
            .automation_command(AutomationCommand::Manual {
                theater: Default::default(),
                material_mode: mode
                    .is_channel_rules()
                    .then_some(MaterialMode::AiRegenerate),
                request: new_id(),
                scope: scope.clone(),
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id,
                channel: target.channel_id,
                source_mode: Some(mode),
            })
            .unwrap()
            .job_id
            .unwrap();
        pipeline.raw_download.store(true, Ordering::SeqCst);
        pipeline.hold_download.store(true, Ordering::SeqCst);
        desktop
            .run_job_scoped(&id, Action::Download, Some(&scope))
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !pipeline.download_started.load(Ordering::SeqCst) {
            assert!(
                Instant::now() < deadline,
                "{}",
                store.get(&id).unwrap().message
            );
            std::thread::sleep(Duration::from_millis(2));
        }
        desktop.pause().unwrap();
        wait(&desktop);
        let paused = store.get(&id).unwrap();
        assert_eq!(paused.stage, Stage::Download);
        let fingerprint = paused.source_metadata.unwrap().fingerprint().unwrap();
        assert!(paused.video_path.is_empty());

        pipeline.calls.lock().unwrap().clear();
        pipeline.hold_download.store(false, Ordering::SeqCst);
        pipeline.access_failure.store(true, Ordering::SeqCst);
        pipeline
            .download_metadata_changed
            .store(failure == "source_metadata_changed", Ordering::SeqCst);
        pipeline
            .catalog_unpublished
            .store(failure == "resource_not_found", Ordering::SeqCst);
        pipeline
            .download_access_failure
            .store(failure == "download_access_required", Ordering::SeqCst);
        desktop
            .run_job_scoped(&id, Action::Download, Some(&scope))
            .unwrap();
        wait(&desktop);

        let result = store.get(&id).unwrap();
        let calls = pipeline.calls.lock().unwrap();
        let probes = calls.iter().filter(|&&call| call == "metadata").count();
        let downloads = calls.iter().filter(|&&call| call == "download").count();
        println!("{mode:?} {failure:?}: metadata={probes}, download={downloads}");
        assert_eq!(probes, 0, "{} {calls:?}", result.message);
        assert_eq!(downloads, usize::from(failure != "resource_not_found"));
        assert_eq!(result.error_code, failure);
        assert_eq!(
            result.source_metadata.unwrap().fingerprint().unwrap(),
            fingerprint
        );
        assert!(!result.reviewed);
        assert!(result.youtube_id.is_empty());
        assert_eq!(
            result.source_download_mismatch,
            failure == "source_metadata_changed"
        );
        if failure.is_empty() {
            assert_eq!(result.state, JobState::Ready, "{}", result.message);
            assert!(Path::new(&result.video_path).is_file());
        }
    }
}
#[test]
fn inherited_original_manual_prepares_without_ai_and_source_change_keeps_saved_copy() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceOriginal);
    pipeline.raw_download.store(true, Ordering::SeqCst);
    let id = add(&desktop, &scope, None);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert_eq!(
        store.get(&id).unwrap().source_mode,
        Some(SourceMode::SourceOriginal)
    );
    assert!(pipeline.calls.lock().unwrap().is_empty());
    desktop.run_job(&id, Action::Prepare).unwrap();
    wait(&desktop);
    let prepared = store.get(&id).unwrap();
    assert_eq!(prepared.state, JobState::Ready, "{}", prepared.message);
    assert_eq!(prepared.title, "原标题 #原话题");
    assert_eq!(prepared.description, metadata().description.unwrap());
    assert_eq!(prepared.source_tags, vec!["原关键词", "two words"]);
    assert!(Path::new(&prepared.video_path).is_file());
    assert!(Path::new(&prepared.cover_path).is_file());
    pipeline.metadata_changed.store(true, Ordering::SeqCst);
    desktop.run_job(&id, Action::Download).unwrap();
    wait(&desktop);
    let failed = store.get(&id).unwrap();
    assert_eq!(failed.error_code, "source_metadata_changed");
    assert_eq!(failed.description, prepared.description);
    let refreshed = desktop
        .publication_command(PublicationCommand::Apply {
            job: id,
            regenerate: true,
        })
        .unwrap()
        .job
        .unwrap();
    assert_eq!(refreshed.description, "已变化的原简介");
    assert!(!refreshed.reviewed);
}
#[test]
fn manual_override_stays_frozen_when_channel_default_changes() {
    let (_temp, desktop, _pipeline, scope) = fixture();
    let id = add(&desktop, &scope, Some(SourceMode::SourceOriginal));
    configured_mode(&desktop, SourceMode::SourceWithChannel);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert_eq!(
        store.get(&id).unwrap().source_mode,
        Some(SourceMode::SourceOriginal)
    );
    assert!(store.get(&id).unwrap().publication.is_none());
}
#[test]
fn automatic_original_failure_is_retryable_before_confirmation_and_upload_uses_frozen_fields() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceOriginal);
    pipeline.raw_download.store(true, Ordering::SeqCst);
    pipeline.metadata_failure.store(true, Ordering::SeqCst);
    let batch = prepare(&desktop, &scope);
    let member = &batch.members[0];
    assert_eq!(member.state, MemberState::Attention);
    assert!(
        member
            .publication
            .as_ref()
            .unwrap()
            .input
            .source_metadata
            .is_none()
    );
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    pipeline.metadata_failure.store(false, Ordering::SeqCst);
    let draft = desktop
        .publication_command(PublicationCommand::BatchGenerate {
            batch: batch.id.clone(),
            revision: batch.revision,
            member: member.id.clone(),
        })
        .unwrap()
        .draft
        .unwrap();
    assert_eq!(
        draft.state,
        crate::publisher::publication::PublicationState::Ready
    );
    let batch = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .batch
        .unwrap();
    confirm(&desktop, &batch);
    wait(&desktop);
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(
        snapshot.jobs[0].job.state,
        JobState::Done,
        "{}",
        snapshot.jobs[0].job.message
    );
    assert_eq!(
        snapshot.jobs[0].job.description,
        metadata().description.unwrap()
    );
    assert_eq!(snapshot.automation.unwrap().daily[0].uploaded, 1);
}
#[test]
fn cancellation_interrupts_metadata_probe_without_waiting_for_planning_lock() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceOriginal);
    pipeline.metadata_hold.store(true, Ordering::SeqCst);
    let desktop = Arc::new(desktop);
    let other = desktop.clone();
    let request = new_id();
    let identity = request.clone();
    let owner_scope = scope.clone();
    let worker = std::thread::spawn(move || {
        other.automation_command(AutomationCommand::Prepare {
            screen_sources: false,
            pipeline_version: None,
            request: identity,
            scope,
        })
    });
    let end = Instant::now() + Duration::from_secs(3);
    while !pipeline.metadata_started.load(Ordering::SeqCst) {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(2));
    }
    let progress = desktop
        .automation_command(AutomationCommand::PreparationProgress {
            request: request.clone(),
            scope: owner_scope.clone(),
        })
        .unwrap()
        .preparation_progress
        .expect("active preparation");
    assert_eq!(progress.stage, PreparationStage::Metadata);
    assert_eq!(progress.processed, 0);
    assert_eq!(progress.total, Some(1));
    assert!(progress.resource.is_some());
    assert!(
        desktop
            .automation_command(AutomationCommand::PreparationProgress {
                request: new_id(),
                scope: owner_scope.clone(),
            })
            .unwrap()
            .preparation_progress
            .is_none()
    );
    assert!(
        desktop
            .automation_command(AutomationCommand::PreparationProgress {
                request: request.clone(),
                scope: "another-session".into(),
            })
            .is_err()
    );
    desktop
        .automation_command(AutomationCommand::CancelPreparation {
            request: request.clone(),
        })
        .unwrap();
    assert_eq!(worker.join().unwrap().err().unwrap().code, "cancelled");
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    assert!(
        desktop
            .automation_command(AutomationCommand::PreparationProgress {
                request,
                scope: owner_scope,
            })
            .unwrap()
            .preparation_progress
            .is_none()
    );
}

#[test]
fn download_mismatch_keeps_video_and_requires_explicit_review_across_retries() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceOriginal);
    pipeline.raw_download.store(true, Ordering::SeqCst);
    pipeline
        .download_metadata_changed
        .store(true, Ordering::SeqCst);
    let id = add(&desktop, &scope, None);
    desktop.run_job(&id, Action::Prepare).unwrap();
    wait(&desktop);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let failed = store.get(&id).unwrap();
    assert!(failed.source_download_mismatch);
    assert!(Path::new(&failed.video_path).is_file());
    assert_eq!(failed.error_code, "source_metadata_changed");
    desktop.run_job(&id, Action::Prepare).unwrap();
    wait(&desktop);
    assert!(store.get(&id).unwrap().source_download_mismatch);
    desktop
        .publication_command(PublicationCommand::Apply {
            job: id.clone(),
            regenerate: true,
        })
        .unwrap();
    assert!(!store.get(&id).unwrap().source_download_mismatch);
    assert_eq!(
        pipeline
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| **call == "download")
            .count(),
        1
    );
}

#[test]
fn profile_changed_during_probe_does_not_mix_frozen_mode_and_template_version() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceOriginal);
    pipeline.metadata_hold.store(true, Ordering::SeqCst);
    let desktop = Arc::new(desktop);
    let other = desktop.clone();
    let worker = std::thread::spawn(move || prepare(&other, &scope));
    let end = Instant::now() + Duration::from_secs(3);
    while !pipeline.metadata_started.load(Ordering::SeqCst) {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(2));
    }
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 2,
            profile: Some(PublicationProfile {
                resource_mode: SourceMode::SourceWithChannel,
                template: "更新的模板".into(),
                ..Default::default()
            }),
        })
        .unwrap();
    pipeline.metadata_hold.store(false, Ordering::SeqCst);
    let batch = worker.join().unwrap();
    let draft = batch.members[0].publication.as_ref().unwrap();
    assert_eq!(draft.profile.resource_mode, SourceMode::SourceOriginal);
    assert_eq!(draft.profile_revision, 2);
    assert_eq!(draft.content.body, metadata().description.unwrap());
}

fn start_original(
    desktop: &PublisherDesktop,
    scope: &str,
    request: &str,
) -> Result<AutomationReply> {
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config()?.channels[0].clone();
    if !store.jobs()?.iter().any(|j| {
        j.original_publication
            .as_ref()
            .is_some_and(|a| a.request == request)
    }) {
        // Reconstruct a persisted v1 task. The v1 command can only resume this historical identity.
        let source = crate::publisher::automation::ResourceSnapshot {
            theater: Default::default(),
            id: "AAAAAAAAAAA".into(),
            url: "https://www.youtube.com/watch?v=AAAAAAAAAAA".into(),
            title: "历史视频".into(),
            description: "历史介绍".into(),
            thumbnail: "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg".into(),
            published_at: String::new(),
            fetched_at: String::new(),
        };
        let mut job = Job {
            source_mode: Some(SourceMode::SourceOriginal),
            name: source.title.clone(),
            title: source.title.clone(),
            source_title: source.title.clone(),
            source_url: source.url.clone(),
            resource: Some(source),
            google_account_id: target.account_id.clone(),
            channel_id: target.channel_id.clone(),
            visibility: Visibility::Private,
            audience: Audience::General,
            rights: true,
            publication_required: true,
            ..Job::default()
        };
        job.original_publication = Some(OriginalPublication::approve(&job, request.into())?);
        store.add(job)?;
    }
    desktop.automation_command(AutomationCommand::PublishOriginal {
        request: request.into(),
        scope: scope.into(),
        resource: "AAAAAAAAAAA".into(),
        account: target.account_id,
        channel: target.channel_id,
        visibility: Visibility::Private,
        audience: Audience::General,
        rights: true,
        reviewed: true,
    })
}

#[test]
fn original_resource_confirmation_runs_prepare_and_upload_without_detail_or_duplicate_upload() {
    let (_temp, desktop, pipeline, scope) = fixture();
    pipeline.raw_download.store(true, Ordering::SeqCst);
    let request = new_id();
    let id = start_original(&desktop, &scope, &request)
        .unwrap()
        .job_id
        .unwrap();
    wait(&desktop);
    let snapshot = desktop.snapshot().unwrap();
    let job = &snapshot.jobs[0].job;
    assert_eq!(job.id, id);
    assert_eq!(job.state, JobState::Done, "{}", job.message);
    assert_eq!(job.description, metadata().description.unwrap());
    assert!(job.reviewed && job.rights);
    assert_eq!(
        start_original(&desktop, &scope, &request)
            .unwrap()
            .job_id
            .unwrap(),
        id
    );
    assert_eq!(
        pipeline
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| **call == "create")
            .count(),
        1
    );
}

#[test]
fn original_resource_failure_keeps_approval_and_resumes_on_the_same_queue() {
    let (_temp, desktop, pipeline, scope) = fixture();
    pipeline.raw_download.store(true, Ordering::SeqCst);
    pipeline.metadata_failure.store(true, Ordering::SeqCst);
    let id = start_original(&desktop, &scope, &new_id())
        .unwrap()
        .job_id
        .unwrap();
    wait(&desktop);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert_eq!(store.get(&id).unwrap().state, JobState::Error);
    assert!(store.get(&id).unwrap().original_publication.is_some());
    pipeline.metadata_failure.store(false, Ordering::SeqCst);
    desktop
        .run_batch(vec![id.clone()], BatchAction::Resume)
        .unwrap();
    wait(&desktop);
    assert_eq!(store.get(&id).unwrap().state, JobState::Done);
    assert_eq!(
        pipeline
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| **call == "create")
            .count(),
        1
    );
}

#[test]
fn original_resource_settings_changes_invalidate_the_saved_approval() {
    let (_temp, desktop, pipeline, scope) = fixture();
    pipeline.metadata_failure.store(true, Ordering::SeqCst);
    let id = start_original(&desktop, &scope, &new_id())
        .unwrap()
        .job_id
        .unwrap();
    wait(&desktop);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let edited = store
        .edit(
            &id,
            JobEdit {
                visibility: Some(Visibility::Public),
                reviewed: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(edited.original_publication.is_none());
    assert!(desktop.run_batch(vec![id], BatchAction::Resume).is_err());
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn original_resource_without_publication_confirmation_creates_no_task() {
    let (_temp, desktop, _pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    assert!(
        desktop
            .automation_command(AutomationCommand::PublishOriginal {
                request: new_id(),
                scope,
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id,
                channel: target.channel_id,
                visibility: Visibility::Public,
                audience: Audience::Unknown,
                rights: true,
                reviewed: false
            })
            .is_err()
    );
    assert!(store.jobs().unwrap().is_empty());
}

#[test]
fn oversized_original_keywords_preview_then_confirm_preserves_raw_source_without_ai() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let id = add(&desktop, &scope, Some(SourceMode::SourceOriginal));
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut raw = metadata();
    raw.tags = Some(vec![
        "保留剧情".into(),
        "oversized".repeat(100),
        "保留剧情".into(),
        "invalid\nkeyword".into(),
        "最后短词".into(),
    ]);
    store
        .update(&id, |j| {
            j.source_metadata = Some(raw.clone());
            Ok(())
        })
        .unwrap();
    let before = serde_json::to_value(store.get(&id).unwrap()).unwrap();
    let failure = desktop
        .publication_command(PublicationCommand::Apply {
            job: id.clone(),
            regenerate: false,
        })
        .err()
        .unwrap();
    assert_eq!(failure.code, "source_tags_limit");
    let command = serde_json::from_value(json!({"kind":"preview_keywords","job":id})).unwrap();
    let preview = serde_json::to_value(desktop.publication_command(command).unwrap()).unwrap();
    let plan = &preview["keyword_adjustment"];
    assert_eq!(plan["kept"], json!(["保留剧情", "最后短词"]));
    assert_eq!(plan["removed"].as_array().unwrap().len(), 3);
    assert_eq!(
        serde_json::to_value(store.get(&id).unwrap()).unwrap(),
        before
    );
    assert!(pipeline.calls.lock().unwrap().is_empty());
    let command = serde_json::from_value(json!({
        "kind":"apply_keywords","job":id,"regenerate":false,"fingerprint":plan["fingerprint"]
    }))
    .unwrap();
    let applied = desktop.publication_command(command).unwrap().job.unwrap();
    assert_eq!(applied.source_metadata.as_ref(), Some(&raw));
    assert_eq!(applied.title, raw.title.unwrap());
    assert_eq!(applied.description, raw.description.unwrap());
    assert_eq!(applied.source_tags, vec!["保留剧情", "最后短词"]);
    super::super::super::super::source_metadata::validate_keywords(
        &applied.source_tags,
        &applied.source_url,
    )
    .unwrap();
    assert!(pipeline.calls.lock().unwrap().is_empty());
    let input = store.publication_input(&applied).unwrap();
    assert!(input.source_keywords_approval.is_some());
    let reread = store.prepare_publication(input).unwrap();
    assert_eq!(
        reread.state,
        crate::publisher::publication::PublicationState::Ready
    );
    assert_eq!(reread.content.keywords, applied.source_tags);
    assert_eq!(reread.input.source_metadata, applied.source_metadata);
}

#[test]
fn keyword_confirmation_rejects_changed_job_source_channel_or_mode() {
    for change in 0..4 {
        let (_temp, desktop, pipeline, scope) = fixture();
        let id = add(&desktop, &scope, Some(SourceMode::SourceOriginal));
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let mut raw = metadata();
        raw.tags = Some(vec!["x".repeat(900)]);
        store
            .update(&id, |j| {
                j.source_metadata = Some(raw);
                Ok(())
            })
            .unwrap();
        let command = serde_json::from_value(json!({"kind":"preview_keywords","job":id})).unwrap();
        let preview = serde_json::to_value(desktop.publication_command(command).unwrap()).unwrap();
        store
            .update(&id, |j| {
                match change {
                    0 => j.title.push_str("changed"),
                    1 => j.source_metadata.as_mut().unwrap().description = Some("changed".into()),
                    2 => j.channel_id = "other-channel".into(),
                    _ => j.source_mode = Some(SourceMode::ChannelRules),
                }
                Ok(())
            })
            .unwrap();
        let before = serde_json::to_value(store.get(&id).unwrap()).unwrap();
        let command=serde_json::from_value(json!({"kind":"apply_keywords","job":id,"regenerate":false,"fingerprint":preview["keyword_adjustment"]["fingerprint"]})).unwrap();
        assert!(desktop.publication_command(command).is_err());
        assert_eq!(
            serde_json::to_value(store.get(&id).unwrap()).unwrap(),
            before
        );
        assert!(pipeline.calls.lock().unwrap().is_empty());
    }
}

#[test]
fn confirmed_keyword_cleanup_does_not_reread_or_generate_for_known_empty_hybrid_body() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceWithChannel);
    let id = add(&desktop, &scope, Some(SourceMode::SourceWithChannel));
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut raw = metadata();
    raw.tags = Some(vec!["x".repeat(900), "剧情".into()]);
    raw.description = Some(String::new());
    store
        .update(&id, |j| {
            j.source_metadata = Some(raw.clone());
            Ok(())
        })
        .unwrap();
    let command = serde_json::from_value(json!({"kind":"preview_keywords","job":id})).unwrap();
    let preview = serde_json::to_value(desktop.publication_command(command).unwrap()).unwrap();
    let command=serde_json::from_value(json!({"kind":"apply_keywords","job":id,"regenerate":true,"fingerprint":preview["keyword_adjustment"]["fingerprint"]})).unwrap();
    let applied = desktop.publication_command(command).unwrap().job.unwrap();
    assert_eq!(applied.description, "自己的模板");
    assert_eq!(applied.source_metadata, Some(raw));
    assert_eq!(applied.source_tags, vec!["剧情"]);
    assert!(pipeline.calls.lock().unwrap().is_empty());
}

#[test]
fn new_manual_resource_task_uses_unified_policy_without_calling_ai() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let reply = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: None,
            request: new_id(),
            scope,
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap();
    let job = store.get(&reply.job_id.unwrap()).unwrap();
    assert_eq!(job.text_policy, Some(ResourceTextPolicy::AiSourceCleanupV1));
    assert!(job.cleanup_approval.is_none());
    assert!(pipeline.calls.lock().unwrap().is_empty());
}

#[test]
fn legacy_direct_publication_cannot_create_a_new_unprocessed_task() {
    let (_temp, desktop, _pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    assert!(
        desktop
            .automation_command(AutomationCommand::PublishOriginal {
                request: new_id(),
                scope,
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id,
                channel: target.channel_id,
                visibility: Visibility::Private,
                audience: Audience::General,
                rights: true,
                reviewed: true
            })
            .is_err()
    );
    assert!(store.jobs().unwrap().is_empty());
}

#[test]
fn unified_resource_publication_uses_confirmed_text_and_preserves_download_checkpoints() {
    let (_temp, desktop, pipeline, scope) = fixture();
    configured_mode(&desktop, SourceMode::SourceOriginal);
    pipeline.raw_download.store(true, Ordering::SeqCst);
    pipeline.cleaned_publication.store(true, Ordering::SeqCst);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: None,
            request: new_id(),
            scope,
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    store
        .update(&id, |job| {
            job.source_metadata = Some(metadata());
            Ok(())
        })
        .unwrap();
    let original = store.get(&id).unwrap();
    let draft = store
        .prepare_publication(store.publication_input(&original).unwrap())
        .unwrap();
    let draft = store
        .mutate_publication(&draft.id, draft.revision, |d| {
            d.content.title = "已清理的剧情标题".into();
            d.content.body = "仅保留视频剧情资料".into();
            d.content.keywords = vec!["原关键词".into()];
            d.cleanup = Some(crate::publisher::CleanupReport {
                version: None,
                needs_review: false,
                findings: vec![],
            });
            d.state = crate::publisher::publication::PublicationState::Ready;
            Ok(())
        })
        .unwrap();
    let job = store
        .apply_publication(
            &id,
            &draft,
            &crate::publisher::store::publication_guard(&original).unwrap(),
            false,
        )
        .unwrap();
    assert!(
        desktop
            .publication_command(PublicationCommand::PublishCleaned {
                job: id.clone(),
                fingerprint: "stale".into(),
                visibility: Visibility::Private,
                audience: Audience::General,
                rights: true,
            })
            .is_err()
    );
    desktop
        .publication_command(PublicationCommand::PublishCleaned {
            job: id.clone(),
            fingerprint: job.cleanup_approval.unwrap(),
            visibility: Visibility::Private,
            audience: Audience::General,
            rights: true,
        })
        .unwrap();
    wait(&desktop);
    let published = store.get(&id).unwrap();
    assert_eq!(published.state, JobState::Done, "{}", published.message);
    assert_eq!(published.title, "已清理的剧情标题");
    assert_eq!(published.description, "仅保留视频剧情资料");
    assert_eq!(published.source_tags, vec!["原关键词"]);
    assert_eq!(published.source_metadata, Some(metadata()));
    assert!(Path::new(&published.video_path).is_file());
    assert!(Path::new(&published.cover_path).is_file());
    assert!(pipeline.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn both_material_modes_publish_frozen_results_without_regenerating_after_confirmation() {
    use crate::publisher::{MaterialMode, ResourceTextPolicy};
    for mode in [MaterialMode::ReuseSource, MaterialMode::AiRegenerate] {
        let (_temp, desktop, pipeline, scope) = fixture();
        pipeline.raw_download.store(true, Ordering::SeqCst);
        pipeline.cleaned_publication.store(true, Ordering::SeqCst);
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        desktop
            .publication_command(PublicationCommand::Save {
                scope: String::new(),
                revision: store
                    .publication_settings()
                    .unwrap()
                    .profiles
                    .iter()
                    .find(|record| record.scope.is_empty())
                    .map_or(0, |record| record.revision),
                profile: Some(PublicationProfile {
                    material_mode: Some(mode),
                    append_template: Some(false),
                    ..Default::default()
                }),
            })
            .unwrap();
        let target = store.automation_config().unwrap().channels[0].clone();
        let id = desktop
            .automation_command(AutomationCommand::Manual {
                theater: Default::default(),
                request: new_id(),
                scope,
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id,
                channel: target.channel_id,
                source_mode: None,
                material_mode: Some(mode),
            })
            .unwrap()
            .job_id
            .unwrap();
        store
            .update(&id, |job| {
                job.source_metadata = Some(metadata());
                Ok(())
            })
            .unwrap();
        let original = store.get(&id).unwrap();
        let draft = store
            .prepare_job_publication(&original, store.publication_input(&original).unwrap())
            .unwrap();
        let cover = store.folder(&id).unwrap().join("material-cover.jpg");
        if mode == MaterialMode::AiRegenerate {
            std::fs::write(&cover, b"synthetic-cover").unwrap();
        }
        let draft = store
            .mutate_publication(&draft.id, draft.revision, |d| {
                d.content.title = "已清理的剧情标题".into();
                d.content.body = "仅保留视频剧情资料".into();
                d.content.keywords = vec!["原关键词".into()];
                d.cleanup = Some(crate::publisher::CleanupReport {
                    version: Some(3),
                    needs_review: false,
                    findings: vec![],
                });
                d.state = crate::publisher::publication::PublicationState::Ready;
                if mode == MaterialMode::AiRegenerate {
                    d.cover_path = Some(cover.to_string_lossy().into());
                }
                Ok(())
            })
            .unwrap();
        let ready = store
            .apply_publication(
                &id,
                &draft,
                &crate::publisher::store::publication_guard(&original).unwrap(),
                false,
            )
            .unwrap();
        assert_eq!(ready.text_policy, Some(ResourceTextPolicy::MaterialModesV1));
        desktop
            .publication_command(PublicationCommand::PublishCleaned {
                job: id.clone(),
                fingerprint: ready.cleanup_approval.unwrap(),
                visibility: Visibility::Private,
                audience: Audience::General,
                rights: true,
            })
            .unwrap();
        wait(&desktop);
        let published = store.get(&id).unwrap();
        assert_eq!(published.state, JobState::Done, "{}", published.message);
        assert_eq!(published.title, "已清理的剧情标题");
        assert_eq!(published.description, "仅保留视频剧情资料");
        assert_eq!(
            pipeline
                .calls
                .lock()
                .unwrap()
                .iter()
                .filter(|call| **call == "create")
                .count(),
            1
        );
        assert!(Path::new(&published.video_path).is_file());
        assert!(Path::new(&published.cover_path).is_file());
    }
}

#[test]
fn manual_video_frame_supports_local_and_ai_tasks_without_replacing_the_source_poster() {
    for mode in [
        None,
        Some(MaterialMode::ReuseSource),
        Some(MaterialMode::AiRegenerate),
    ] {
        let (temp, desktop, pipeline, scope) = fixture();
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let target = store.automation_config().unwrap().channels[0].clone();
        let video = temp.path().join("frame-input.mp4");
        let original = temp.path().join("source-poster.jpg");
        std::fs::write(&video, b"local-video").unwrap();
        std::fs::write(&original, b"original-poster").unwrap();
        let job = store
            .add(Job {
                channel_id: target.channel_id,
                google_account_id: target.account_id,
                audience: Audience::General,
                title: "原文案".into(),
                description: "原简介".into(),
                video_path: video.to_string_lossy().into(),
                cover_path: original.to_string_lossy().into(),
                source_cover_path: if mode.is_some() {
                    original.to_string_lossy().into()
                } else {
                    String::new()
                },
                material_mode: mode,
                reviewed: true,
                ..Job::default()
            })
            .unwrap();
        if mode.is_some() {
            let input = store.publication_input(&job).unwrap();
            let seed = store
                .prepare_publication_profile(
                    input,
                    PublicationProfile {
                        template: "测试".into(),
                        ..Default::default()
                    },
                    1,
                )
                .unwrap();
            let draft = store
                .mutate_publication(&seed.id, seed.revision, |d| {
                    d.input.text_policy = Some(ResourceTextPolicy::MaterialModesV1);
                    d.content = crate::publisher::publication::job_content(&job);
                    d.state = crate::publisher::publication::PublicationState::Ready;
                    d.cover_path = Some(job.cover_path.clone());
                    d.poster_reference = Some(job.source_cover_path.clone());
                    Ok(())
                })
                .unwrap();
            store
                .update(&job.id, |j| {
                    j.publication = Some(draft.binding());
                    j.text_policy = draft.input.text_policy;
                    j.cleanup_approval =
                        Some(crate::publisher::publication::cleanup::job_fingerprint(j)?);
                    Ok(())
                })
                .unwrap();
        }
        let guard = || match desktop.preview_task_publish(&job.id, &scope).unwrap() {
            crate::publisher::TaskPublishPreview::Ready { guard, .. } => guard,
            crate::publisher::TaskPublishPreview::Blocked { blocker, .. } => {
                panic!("unexpected blocker: {}", blocker.code)
            }
        };
        let before = guard();
        if mode == Some(MaterialMode::ReuseSource) {
            assert_eq!(
                desktop.run_job(&job.id, Action::Cover).unwrap_err().code,
                "cover_mode"
            );
            assert!(pipeline.calls.lock().unwrap().is_empty());
        }
        let capture = || {
            desktop
                .publication_command(PublicationCommand::UseVideoFrame {
                    job: job.id.clone(),
                })
                .unwrap()
                .job
                .unwrap()
        };
        let saved = capture();
        assert_eq!(
            std::fs::read(&saved.cover_path).unwrap(),
            b"synthetic-frame"
        );
        assert_eq!(saved.source_cover_path, job.source_cover_path);
        assert_eq!(saved.video_path, job.video_path);
        assert_eq!(saved.description, job.description);
        assert!(!saved.reviewed);
        assert_ne!(saved.cover_path, job.cover_path);
        assert!(crate::publisher::rules::publish::text_approval_valid(&saved).unwrap());
        let after = guard();
        assert_ne!(before.cover_digest, after.cover_digest);
        assert!(desktop.confirm_task_publish(&[before], &scope).is_err());
        if let Some(binding) = &saved.publication {
            let draft = store.publication_draft(&binding.draft_id).unwrap();
            assert_eq!(draft.cover_path.as_ref(), Some(&saved.cover_path));
            assert_eq!(
                draft.poster_reference.as_ref(),
                Some(&saved.source_cover_path)
            );
        }
        assert_ne!(capture().cover_path, saved.cover_path);
        assert_eq!(std::fs::read(&original).unwrap(), b"original-poster");
        assert_eq!(
            pipeline.calls.lock().unwrap().as_slice(),
            &["frame", "frame"]
        );
    }
}

#[test]
fn abandoned_legacy_cover_can_be_resolved_by_its_task_fingerprint_without_a_binding() {
    use crate::publisher::publication::PaidTarget;
    let (_temp, desktop, pipeline, _) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let job = store
        .add(Job {
            title: "素材".into(),
            source_url: "https://youtu.be/AAAAAAAAAAA".into(),
            channel_id: target.channel_id,
            google_account_id: target.account_id,
            source_metadata: Some(metadata()),
            material_mode: Some(MaterialMode::AiRegenerate),
            text_policy: Some(ResourceTextPolicy::MaterialModesV1),
            ..Job::default()
        })
        .unwrap();
    let draft = store
        .prepare_job_publication(&job, store.publication_input(&job).unwrap())
        .unwrap();
    store
        .update(&job.id, |j| {
            j.publication = None;
            Ok(())
        })
        .unwrap();
    let key = "interrupted-cover";
    store
        .mutate_publication(&draft.id, draft.revision, |d| {
            d.cover_request = Some(crate::publisher::GenerationRequest {
                key: key.into(),
                state: crate::publisher::RequestState::Pending,
                upstream_request_id: Some("header-from-server".into()),
                ..Default::default()
            });
            d.state = crate::publisher::publication::PublicationState::Generating;
            Ok(())
        })
        .unwrap();
    let resolve = |k: &str| {
        desktop.publication_command(PublicationCommand::ResolvePaid {
            job: job.id.clone(),
            target: PaidTarget::DraftCover,
            key: k.into(),
            retry: false,
        })
    };
    let pending = desktop
        .publication_command(PublicationCommand::PaidStatus {
            job: job.id.clone(),
        })
        .unwrap()
        .paid_requests;
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].key, key);
    assert_eq!(
        pending[0].upstream_request_id.as_deref(),
        Some("header-from-server")
    );
    assert!(resolve("different-key").is_err());
    resolve(key).unwrap();
    assert!(resolve(key).is_err());
    let job = store.get(&job.id).unwrap();
    let draft = store
        .publication_draft(&job.publication.as_ref().unwrap().draft_id)
        .unwrap();
    let request = draft.cover_request.as_ref().unwrap();
    assert!(request.abandoned);
    assert_eq!(request.state, crate::publisher::RequestState::Failed);
    crate::publisher::rules::publish::require_settled_generation(&job, Some(&draft), false)
        .unwrap();
    assert!(pipeline.calls.lock().unwrap().is_empty());
}

#[test]
fn source_resilience_manual_download_reads_once_then_uses_registered_video() {
    let (_temp, desktop, media, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(MaterialMode::ReuseSource),
            request: new_id(),
            scope: scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: Some(SourceMode::SourceOriginal),
        })
        .unwrap()
        .job_id
        .unwrap();
    media.raw_download.store(true, Ordering::SeqCst);
    media
        .source_failures
        .lock()
        .unwrap()
        .extend(["source_metadata_bot_challenge", "source_metadata_timeout"]);
    for (index, expected) in ["source_metadata_bot_challenge", "source_recheck_failed"]
        .into_iter()
        .enumerate()
    {
        desktop
            .run_job_scoped(&id, Action::Download, Some(&scope))
            .unwrap();
        wait(&desktop);
        let failed = store.get(&id).unwrap();
        assert_eq!(failed.error_code, expected);
        assert!(failed.video_path.is_empty());
        assert_eq!(media.source_checks.lock().unwrap().len(), index + 1);
        assert!(!media.calls.lock().unwrap().contains(&"download"));
    }
    media.source_checks.lock().unwrap().clear();
    desktop
        .run_job_scoped(&id, Action::Download, Some(&scope))
        .unwrap();
    wait(&desktop);
    let job = store.get(&id).unwrap();
    assert!(
        job.error_code.is_empty(),
        "a successful download must clear the challenge"
    );
    assert!(Path::new(&job.video_path).is_file(), "{}", job.message);
    assert_eq!(media.source_checks.lock().unwrap().len(), 1);
    desktop
        .publication_command(PublicationCommand::UseOriginal { job: id.clone() })
        .unwrap();
    media
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_bot_challenge");
    desktop
        .run_job_scoped(&id, Action::Prepare, Some(&scope))
        .unwrap();
    wait(&desktop);
    assert_eq!(media.source_checks.lock().unwrap().len(), 1);
    assert_eq!(
        media
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|&&s| s == "download")
            .count(),
        1
    );
    assert!(
        store.get(&id).unwrap().error_code.is_empty(),
        "{}",
        store.get(&id).unwrap().message
    );
}

#[test]
fn withdrawn_source_blocks_paid_preparation_even_with_a_local_download() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            material_mode: Some(MaterialMode::AiRegenerate),
            request: new_id(),
            scope: scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: target.account_id,
            channel: target.channel_id,
            source_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    pipeline.raw_download.store(true, Ordering::SeqCst);
    desktop
        .run_job_scoped(&id, Action::Download, Some(&scope))
        .unwrap();
    wait(&desktop);
    let downloaded = store.get(&id).unwrap();
    assert!(
        std::path::Path::new(&downloaded.video_path).is_file(),
        "{}",
        downloaded.message
    );
    pipeline.catalog_unpublished.store(true, Ordering::SeqCst);
    pipeline.calls.lock().unwrap().clear();
    desktop
        .run_job_scoped(&id, Action::Prepare, Some(&scope))
        .unwrap();
    wait(&desktop);
    let stopped = store.get(&id).unwrap();
    assert_eq!(
        stopped.error_code, "resource_not_found",
        "{}",
        stopped.message
    );
    assert_eq!(stopped.video_path, downloaded.video_path);
    assert!(stopped.ai_requests.is_empty());
    assert!(
        pipeline
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|op| !matches!(*op, "create" | "download" | "text" | "cover"))
    );
}
