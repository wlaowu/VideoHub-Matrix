use super::*;
use crate::publisher::MaterialMode;

fn automatic(desktop: &PublisherDesktop, scope: &str) -> AutomationBatch {
    automatic_version(desktop, scope, 2)
}

#[test]
fn new_batch_skips_manual_upload_checkpoint_and_charges_its_daily_slot() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport
        .catalog_lists_second_source
        .store(true, Ordering::SeqCst);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut config = store.automation_config().unwrap();
    let target = &config.channels[0];
    assert_eq!(target.target, 1);
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: target.theater,
            request: new_id(),
            scope: scope.clone(),
            resource: "BBBBBBBBBBB".into(),
            account: target.account_id.clone(),
            channel: target.channel_id.clone(),
            source_mode: None,
            material_mode: Some(MaterialMode::ReuseSource),
        })
        .unwrap()
        .job_id
        .unwrap();
    store
        .update(&id, |job| {
            job.state = JobState::Paused;
            job.stage = Stage::Uploading;
            Ok(())
        })
        .unwrap();
    let secret = format!("upload_{id}");
    let checkpoint = UploadSession {
        creating: true,
        google_account_id: Some(target.account_id.clone()),
        channel_id: Some(target.channel_id.clone()),
        ..Default::default()
    };
    store.set_secret(&secret, Some(&checkpoint)).unwrap();
    // Compare the persisted checkpoint on both sides of batch execution.
    let manual = store.get(&id).unwrap();
    assert!(store.upload_locked(&manual).unwrap());

    // A is available, but the manual checkpoint already consumes today's only slot.
    let full = store.automation_daily(&config.channels).unwrap().remove(0);
    assert_eq!((full.uploaded, full.unknown, full.remaining), (0, 1, 0));
    let no_slots = automatic_version(&desktop, &scope, 3);
    assert_eq!(no_slots.requested, 0);
    assert!(no_slots.members.is_empty());
    assert_eq!(store.jobs().unwrap().len(), 1);
    desktop
        .automation_command(AutomationCommand::CancelPreparation {
            request: no_slots.request_id,
        })
        .unwrap();

    // Change only the daily target. The same checkpoint and catalog are still present.
    config.channels[0].target = 2;
    desktop
        .automation_command(AutomationCommand::Save {
            config: config.clone(),
        })
        .unwrap();
    let daily = || store.automation_daily(&config.channels).unwrap().remove(0);
    let before = daily();
    assert_eq!((before.unknown, before.remaining), (1, 1));

    let batch = automatic_version(&desktop, &scope, 3);
    assert_eq!(batch.requested, 1);
    assert_eq!(batch.members.len(), 1);
    let member = &batch.members[0];
    assert_eq!(member.resource.id, "AAAAAAAAAAA");
    assert!(member.job_id.is_none());
    assert!(batch.pipeline.as_ref().unwrap().replacements.is_empty());
    let preview = daily();
    assert_eq!(
        (preview.unknown, preview.reserved, preview.remaining),
        (1, 1, 0)
    );
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(25);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline, "mock batch did not finish");
        std::thread::sleep(Duration::from_millis(10));
    }
    let finished = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        finished.state,
        AutomationState::Completed,
        "{}",
        finished.message
    );
    let published = &finished.members[0];
    assert_eq!(published.state, MemberState::Done);
    let automatic_job = store.get(published.job_id.as_deref().unwrap()).unwrap();
    assert_ne!(automatic_job.id, id);
    assert_eq!(
        automatic_job.automation_member.as_deref(),
        Some(member.id.as_str())
    );
    assert_eq!(store.jobs().unwrap().len(), 2);
    store.require_manual_job(&id).unwrap();
    assert_eq!(
        serde_json::to_value(store.get(&id).unwrap()).unwrap(),
        serde_json::to_value(manual).unwrap()
    );
    assert_eq!(
        store.secret::<Value>(&secret).unwrap().unwrap(),
        serde_json::to_value(checkpoint).unwrap()
    );
    let db = rusqlite::Connection::open_with_flags(
        store.root().join("workspace.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let claim: (String, String, String) = db
        .query_row(
            "SELECT job_id,batch_id,member_id FROM resource_claims WHERE theater=?1 AND source_id=?2",
            [member.target.theater.as_str(), "BBBBBBBBBBB"],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(claim, (id, String::new(), String::new()));
    let after = daily();
    assert_eq!((after.uploaded, after.unknown, after.remaining), (1, 1, 0));
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 1);
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 1);
}

fn health_outage_batch() -> (
    tempfile::TempDir,
    PublisherDesktop,
    Arc<Pipeline>,
    AutomationBatch,
) {
    source_batch(2)
}

fn source_batch(
    count: u16,
) -> (
    tempfile::TempDir,
    PublisherDesktop,
    Arc<Pipeline>,
    AutomationBatch,
) {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport
        .expected_upload_sources
        .lock()
        .unwrap()
        .extend(["AAAAAAAAAAA".into(), "BBBBBBBBBBB".into()]);
    let mut config = desktop.snapshot().unwrap().automation.unwrap().config;
    config.channels[0].target = count;
    desktop
        .automation_command(AutomationCommand::Save { config })
        .unwrap();
    let batch = automatic_version(&desktop, &scope, 3);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut extra = Vec::new();
    for letter in ('B'..='Z').take(usize::from(count - 1)) {
        let mut member = batch.members[0].clone();
        member.id = new_id();
        member.resource.id = letter.to_string().repeat(11);
        member.resource.url = format!("https://www.youtube.com/watch?v={}", member.resource.id);
        let previous = member.publication.as_ref().unwrap();
        let mut input = previous.input.clone();
        input.source_id = member.resource.id.clone();
        member.publication = Some(
            store
                .prepare_publication_profile(
                    input,
                    previous.profile.clone(),
                    previous.profile_revision,
                )
                .unwrap(),
        );
        // Fixture adds slots after reserve_automation. Keep the same durable claims as a real preview.
        rusqlite::Connection::open(store.root().join("workspace.sqlite3"))
            .unwrap()
            .execute(
                "INSERT INTO resource_claims VALUES(?1,?2,?3,?4,NULL)",
                rusqlite::params![
                    batch.theater.as_str(),
                    member.resource.id,
                    batch.id,
                    member.id
                ],
            )
            .unwrap();
        extra.push(member);
    }
    let batch = store
        .mutate_automation(&batch.id, |batch| {
            batch.members.extend(extra);
            batch.digest = crate::publisher::automation::digest(batch)?;
            Ok(())
        })
        .unwrap();
    (_temp, desktop, transport, batch)
}

#[test]
fn audit_cross_slot_denials_stop_before_fourth_even_without_replacements() {
    let (_temp, desktop, transport, batch) = source_batch(4);
    transport.source_failures.lock().unwrap().extend([
        "source_metadata_access_denied",
        "source_metadata_access_denied",
        "source_metadata_access_denied",
        "source_metadata_access_denied",
    ]);
    let current = run_audit_batch(&desktop, &batch);
    assert_eq!(
        current.state,
        AutomationState::Paused,
        "{}",
        current.message
    );
    assert_eq!(current.members[2].state, MemberState::Attention);
    assert_eq!(current.members[3].state, MemberState::Pending);
    assert!(current.members[3].job_id.is_none());
    assert_eq!(transport.metadata_times.lock().unwrap().len(), 3);
    assert!(!transport.calls.lock().unwrap().contains(&"download"));
}

#[test]
fn challenge_stops_on_first_source_and_rechecks_once_per_explicit_resume() {
    let (_temp, desktop, transport, batch) = source_batch(2);
    legacy_source_policy(&desktop, &batch);
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend(["source_metadata_bot_challenge"; 2]);
    let paused = run_audit_batch(&desktop, &batch);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let original = paused.members[0].job_id.clone().unwrap();
    assert_eq!(paused.state, AutomationState::Paused);
    assert!(paused.members[1].job_id.is_none());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    assert!(paused.message.contains("系统网络"), "{}", paused.message);
    assert!(paused.pipeline.as_ref().unwrap().check_seconds.is_empty());
    store.recover_automation(true).unwrap();
    store
        .update_settings(|s| {
            s.proxy = "http://127.0.0.1:7890".into();
            Ok(())
        })
        .unwrap();
    audit_resume_and_wait(&desktop, &batch);
    let again = store.automation_batch().unwrap().unwrap();
    assert_eq!(again.state, AutomationState::Paused);
    assert_eq!(again.members[0].job_id.as_ref(), Some(&original));
    assert!(again.members[1].job_id.is_none());
    assert!(
        again.message.contains("应用代理") && !again.message.contains("7890"),
        "{}",
        again.message
    );
    assert!(again.pipeline.as_ref().unwrap().attempts.is_empty());
    assert_eq!(
        *transport.source_checks.lock().unwrap(),
        [("AAAAAAAAAAA".into(), false), ("AAAAAAAAAAA".into(), true)]
    );
    assert!(store.get(&original).unwrap().ai_requests.is_empty());
    assert!(!transport.calls.lock().unwrap().contains(&"download"));
    audit_resume_and_wait(&desktop, &batch);
    let done = store.automation_batch().unwrap().unwrap();
    assert_eq!(done.state, AutomationState::Completed, "{}", done.message);
    assert_eq!(done.members[0].job_id.as_ref(), Some(&original));
    assert!(store.get(&original).unwrap().error_code.is_empty());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
}

#[test]
fn challenge_during_download_does_not_consume_a_replacement() {
    let (_temp, desktop, transport, batch) = source_batch(2);
    legacy_source_policy(&desktop, &batch);
    transport.download_challenge.store(true, Ordering::SeqCst);
    let paused = run_audit_batch(&desktop, &batch);
    assert_eq!(paused.state, AutomationState::Paused);
    assert!(paused.pipeline.unwrap().attempts.is_empty());
    assert!(paused.members[1].job_id.is_none());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
    // The last admitted candidate used up the inspection budget before its download.
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .mutate_automation(&batch.id, |current| {
            current
                .pipeline
                .as_mut()
                .unwrap()
                .check_seconds
                .insert("UC-one".into(), 600.0);
            Ok(())
        })
        .unwrap();
    audit_resume_and_wait(&desktop, &batch);
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(current.members[0].job_id, paused.members[0].job_id);
    assert_eq!(current.members[0].state, MemberState::Done);
    assert_eq!(current.members[1].state, MemberState::Released);
    assert!(current.members[1].job_id.is_none());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 2);
    assert!(current.pipeline.unwrap().attempts.is_empty());
}

#[test]
fn resume_checks_challenged_source_before_earlier_attention_items() {
    let (_temp, desktop, transport, batch) = source_batch(3);
    legacy_source_policy(&desktop, &batch);
    transport.source_failures.lock().unwrap().extend([
        "source_metadata_access_denied",
        "source_metadata_bot_challenge",
        "source_metadata_bot_challenge",
    ]);
    let paused = run_audit_batch(&desktop, &batch);
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 2);
    audit_resume_and_wait(&desktop, &batch);
    assert_eq!(
        *transport.source_checks.lock().unwrap(),
        [
            ("AAAAAAAAAAA".into(), false),
            ("BBBBBBBBBBB".into(), false),
            ("BBBBBBBBBBB".into(), false)
        ]
    );
}

#[test]
fn manual_pause_interrupts_challenge_recheck_without_trying_the_next_source() {
    let (_temp, desktop, transport, batch) = source_batch(2);
    legacy_source_policy(&desktop, &batch);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_bot_challenge");
    let paused = run_audit_batch(&desktop, &batch);
    transport.metadata_started.store(false, Ordering::SeqCst);
    transport.metadata_hold.store(true, Ordering::SeqCst);
    desktop
        .automation_command(AutomationCommand::Control {
            id: paused.id,
            revision: paused.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(18);
    while !transport.metadata_started.load(Ordering::SeqCst) {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
    desktop.pause().unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let current = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .batch
        .unwrap();
    assert_eq!(current.state, AutomationState::Paused);
    assert_eq!(current.members[0].job_id, paused.members[0].job_id);
    assert!(current.members[1].job_id.is_none());
    assert!(current.pipeline.unwrap().attempts.is_empty());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 2);
    assert!(!transport.calls.lock().unwrap().contains(&"download"));
    // Cancelling the in-flight check must not turn a later 403 into a new candidate.
    transport.metadata_hold.store(false, Ordering::SeqCst);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_access_denied");
    audit_resume_and_wait(&desktop, &batch);
    let resumed = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .batch
        .unwrap();
    assert_eq!(resumed.state, AutomationState::Paused);
    assert_eq!(resumed.members[0].job_id, paused.members[0].job_id);
    assert!(resumed.pipeline.unwrap().attempts.is_empty());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
}

#[test]
fn verification_opens_only_the_official_home_for_a_current_challenge() {
    let (_temp, desktop, transport, batch) = source_batch(2);
    legacy_source_policy(&desktop, &batch);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_bot_challenge");
    let paused = run_audit_batch(&desktop, &batch);
    let id = paused.members[0].job_id.as_deref().unwrap();
    let scope = desktop.snapshot().unwrap().account.session_scope.unwrap();
    assert!(desktop.source_verification_url(id, "old-session").is_err());
    assert!(desktop.source_verification_url("missing", &scope).is_err());
    assert_eq!(
        desktop.source_verification_url(id, &scope).unwrap(),
        "https://www.youtube.com/"
    );
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert_eq!(
        store.automation_batch().unwrap().unwrap().revision,
        paused.revision
    );
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    let slot = format!("upload_{id}");
    let checkpoint = serde_json::json!({"state": "unknown"});
    store.set_secret(&slot, Some(&checkpoint)).unwrap();
    assert!(desktop.source_verification_url(id, &scope).is_err());
    assert_eq!(store.secret::<Value>(&slot).unwrap(), Some(checkpoint));
    store.set_secret::<Value>(&slot, None).unwrap();
    store
        .update(id, |j| {
            j.error_code = "source_metadata_access_required".into();
            Ok(())
        })
        .unwrap();
    assert!(desktop.source_verification_url(id, &scope).is_err());
    store
        .update(id, |j| {
            j.error_code = "download_bot_challenge".into();
            j.state = JobState::Done;
            Ok(())
        })
        .unwrap();
    assert!(desktop.source_verification_url(id, &scope).is_err());
}

#[test]
fn failed_source_recheck_keeps_the_challenged_slot_without_retry_or_replacement() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.source_failures.lock().unwrap().extend([
        "source_metadata_bot_challenge",
        "source_metadata_access_denied",
        "source_metadata_connection_failed",
        "source_metadata_rate_limited",
        "source_metadata_timeout",
    ]);
    let batch = replacement_batch(
        &desktop,
        automatic_version(&desktop, &scope, 3),
        &['C', 'D', 'B'],
    );
    legacy_source_policy(&desktop, &batch);
    let paused = run_audit_batch(&desktop, &batch);
    let original = paused.members[0].job_id.as_deref().unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    for count in 2..=5 {
        audit_resume_and_wait(&desktop, &batch);
        let current = store.automation_batch().unwrap().unwrap();
        assert_eq!(current.state, AutomationState::Paused);
        assert_eq!(
            current.pipeline.as_ref().unwrap().check_seconds,
            paused.pipeline.as_ref().unwrap().check_seconds,
            "a rejected source recheck must not consume the channel inspection budget"
        );
        assert!(current.pipeline.unwrap().attempts.is_empty());
        assert_eq!(current.members[0].job_id.as_deref(), Some(original));
        assert_eq!(
            store.get(original).unwrap().error_code,
            "source_recheck_failed"
        );
        assert_eq!(transport.source_checks.lock().unwrap().len(), count);
        assert!(!transport.calls.lock().unwrap().contains(&"download"));
    }
}

fn run_audit_batch(desktop: &PublisherDesktop, batch: &AutomationBatch) -> AutomationBatch {
    confirm(desktop, batch);
    let end = Instant::now() + Duration::from_secs(35);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    desktop
        .lock()
        .unwrap()
        .workspace
        .clone()
        .unwrap()
        .automation_batch()
        .unwrap()
        .unwrap()
}

#[test]
fn audit_remote_pending_or_rejected_retains_video_and_releases_the_next_item() {
    for status in ["failed", "not_visible"] {
        let (_temp, desktop, transport, batch) = health_outage_batch();
        // Keep the first video invisible through all three follow-up reads.
        let reads = if status == "not_visible" { 4 } else { 1 };
        transport
            .processing_replies
            .lock()
            .unwrap()
            .extend(std::iter::repeat_n(status, reads));
        let current = run_audit_batch(&desktop, &batch);
        assert_eq!(
            current.state,
            AutomationState::Attention,
            "{status}: {}",
            current.message
        );
        assert_eq!(current.members[0].state, MemberState::Attention);
        assert_eq!(current.members[1].state, MemberState::Done);
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let first = store
            .get(current.members[0].job_id.as_ref().unwrap())
            .unwrap();
        assert_eq!(first.youtube_id, "REMOTE00001");
        assert!(!first.cover_uploaded && first.actual_visibility.is_none());
        let calls = transport.calls.lock().unwrap();
        assert_eq!(
            calls.iter().filter(|&&c| c == "processing").count(),
            reads + 1
        );
        for operation in ["create", "chunk"] {
            assert_eq!(calls.iter().filter(|&&c| c == operation).count(), 2);
        }
        for operation in ["thumbnail", "publish"] {
            assert_eq!(calls.iter().filter(|&&c| c == operation).count(), 1);
        }
    }
}

#[test]
fn audit_delayed_video_visibility_completes_both_members_without_reupload() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    transport
        .processing_replies
        .lock()
        .unwrap()
        .push_back("not_visible");
    let current = run_audit_batch(&desktop, &batch);
    assert_eq!(
        current.state,
        AutomationState::Completed,
        "{}",
        current.message
    );
    assert_eq!(current.members.len(), 2);
    assert!(
        current
            .members
            .iter()
            .all(|member| member.state == MemberState::Done)
    );
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|&&c| c == "processing").count(), 3);
    for operation in ["create", "chunk", "thumbnail", "publish"] {
        assert_eq!(
            calls.iter().filter(|&&c| c == operation).count(),
            2,
            "{operation}"
        );
    }
}

#[test]
fn audit_source_throttle_exhaustion_keeps_next_member_pending() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    transport
        .expected_upload_sources
        .lock()
        .unwrap()
        .pop_front();
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend(["source_metadata_rate_limited"; 3]);
    let current = run_audit_batch(&desktop, &batch);
    assert_eq!(
        current.state,
        AutomationState::Paused,
        "{}",
        current.message
    );
    assert_eq!(current.members[0].state, MemberState::Attention);
    assert!(current.members[1].job_id.is_none());
    assert_eq!(transport.metadata_times.lock().unwrap().len(), 3);
    assert!(current.pipeline.unwrap().attempts.is_empty());
}

#[test]
fn own_thumbnail_variants_survive_download_and_thumbnail_permission_preserves_the_batch() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    transport
        .download_thumbnail_changed
        .store(true, Ordering::SeqCst);
    transport.thumbnail_forbidden.store(true, Ordering::SeqCst);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(25);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let paused = store.automation_batch().unwrap().unwrap();
    assert_eq!(paused.state, AutomationState::Paused, "{}", paused.message);
    assert!(paused.message.contains("手机号"));
    assert_eq!(paused.members[1].state, MemberState::Pending);
    assert!(paused.members[1].job_id.is_none());
    assert_eq!(store.jobs().unwrap().len(), 1);
    let job = store
        .get(paused.members[0].job_id.as_deref().unwrap())
        .unwrap();
    assert_eq!(job.error_code, "youtube_thumbnail_permission");
    assert_eq!(job.stage, Stage::Thumbnail);
    assert_eq!(job.youtube_id, "REMOTE00001");
    assert!(!job.source_download_mismatch);
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 1);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 1);
    assert_eq!(calls.iter().filter(|call| **call == "thumbnail").count(), 1);
}

#[test]
fn transient_ai_health_outage_retries_original_job_then_continues_next_member() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("ai_health_temporary");
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(25);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        current.state,
        AutomationState::Completed,
        "{}",
        current.message
    );
    assert!(
        current
            .members
            .iter()
            .all(|member| member.state == MemberState::Done)
    );
    assert_eq!(store.jobs().unwrap().len(), 2);
    let first = current.members[0].job_id.as_ref().unwrap();
    assert_eq!(
        current.pipeline.as_ref().unwrap().retries.get(first),
        Some(&1)
    );
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 2);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 2);
}

#[test]
fn continuous_batch_recovers_after_more_than_two_service_outages_without_user_resume() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend(["ai_health_temporary"; 5]);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(90);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(20));
    }
    let result = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        result.state,
        AutomationState::Completed,
        "{}",
        result.message
    );
    assert!(
        result
            .members
            .iter()
            .all(|member| member.state == MemberState::Done)
    );
    assert_eq!(store.jobs().unwrap().len(), 2);
    let first = result.members[0].job_id.as_ref().unwrap();
    assert_eq!(
        result.pipeline.as_ref().unwrap().retries.get(first),
        Some(&5)
    );
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 2);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 2);
}

#[test]
fn continuous_shared_outage_does_not_spend_source_inspection_budget() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("ai_health_temporary");
    transport.metadata_started.store(false, Ordering::SeqCst);
    transport.metadata_hold.store(true, Ordering::SeqCst);
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(16);
    while !transport.metadata_started.load(Ordering::SeqCst) {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(2));
    }
    std::thread::sleep(Duration::from_millis(100));
    transport.metadata_hold.store(false, Ordering::SeqCst);
    wait(|| {
        !store
            .automation_batch()
            .unwrap()
            .unwrap()
            .pipeline
            .unwrap()
            .retries
            .is_empty()
    });
    let observed = store.automation_batch().unwrap().unwrap();
    desktop.pause().unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    assert_eq!(
        observed
            .pipeline
            .unwrap()
            .check_seconds
            .get("UC-one")
            .copied()
            .unwrap_or_default(),
        0.0
    );
}

#[test]
fn continuous_dispatch_keeps_pending_member_when_google_check_temporarily_loses_network() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    transport
        .channels_network_failure
        .store(true, Ordering::SeqCst);
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(16);
    loop {
        let current = store.automation_batch().unwrap().unwrap();
        if current.members[0].state == MemberState::Attention
            || current.message.contains("等待发布连接恢复")
        {
            break;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(2));
    }
    let observed = store.automation_batch().unwrap().unwrap();
    wait(|| {
        desktop
            .snapshot()
            .unwrap()
            .automation
            .unwrap()
            .recovery_wait
            .is_some()
    });
    let waiting = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .recovery_wait
        .unwrap();
    assert_eq!(waiting.affected, 2);
    assert_eq!(
        waiting.stage,
        crate::publisher::automation::RecoveryStage::Channel
    );
    assert!((1..=30).contains(&waiting.seconds_left));
    desktop.pause().unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    assert!(
        desktop
            .snapshot()
            .unwrap()
            .automation
            .unwrap()
            .recovery_wait
            .is_none()
    );
    assert_eq!(observed.state, AutomationState::Running);
    assert_eq!(observed.members[0].state, MemberState::Pending);
    assert!(observed.blocked_accounts.is_empty());
    assert!(store.jobs().unwrap().is_empty());
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn legacy_health_outage_pauses_then_whole_batch_resume_renews_recovery_and_continues() {
    let (_temp, desktop, transport, mut batch) = health_outage_batch();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    batch = store
        .mutate_automation(&batch.id, |current| {
            current.pipeline.as_mut().unwrap().version = 2;
            current.digest = crate::publisher::automation::digest(current)?;
            Ok(())
        })
        .unwrap();
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend(["ai_health_temporary"; 3]);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(25);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let paused = store.automation_batch().unwrap().unwrap();
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(paused.members[0].state, MemberState::Attention);
    assert_eq!(paused.members[1].state, MemberState::Pending);
    assert!(paused.members[1].job_id.is_none());
    assert_eq!(store.jobs().unwrap().len(), 1);
    let original = paused.members[0].job_id.clone().unwrap();
    assert_eq!(
        paused.pipeline.as_ref().unwrap().retries.get(&original),
        Some(&2)
    );
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("ai_health_temporary");
    desktop
        .automation_command(AutomationCommand::Control {
            id: paused.id,
            revision: paused.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(25);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let result = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        result.state,
        AutomationState::Completed,
        "{}",
        result.message
    );
    assert!(
        result
            .members
            .iter()
            .all(|member| member.state == MemberState::Done)
    );
    assert_eq!(result.members[0].job_id.as_ref(), Some(&original));
    assert_eq!(
        result.pipeline.as_ref().unwrap().retries.get(&original),
        Some(&1)
    );
    assert!(result.manual_retry.is_none());
    assert_eq!(store.jobs().unwrap().len(), 2);
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 2);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 2);
}

#[test]
fn service_outage_during_selected_retry_releases_retry_lock_and_keeps_other_tasks_paused() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .confirm_automation(
            &batch.id,
            batch.revision,
            &batch.digest,
            true,
            true,
            &[DailyBaseline {
                channel_id: "UC-one".into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        )
        .unwrap();
    store
        .mutate_automation(&batch.id, |current| {
            current.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let job = store
        .automation_job(&batch.id, &batch.members[0].id)
        .unwrap();
    let failed = store
        .update(&job.id, |job| {
            job.state = JobState::Error;
            job.action = Some(Action::ResourcePublish);
            job.error_code = "ai_health_temporary".into();
            Ok(())
        })
        .unwrap();
    let paused = store
        .mutate_automation(&batch.id, |current| {
            current.state = AutomationState::Paused;
            current.members[0].state = MemberState::Attention;
            current.members[0].job_fingerprint =
                Some(crate::publisher::automation::job_fingerprint(&failed)?);
            Ok(())
        })
        .unwrap();
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend(["ai_health_temporary"; 3]);
    desktop
        .automation_command(AutomationCommand::Retry {
            id: paused.id,
            revision: paused.revision,
            members: vec![batch.members[0].id.clone()],
        })
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(12);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
    let paused = store.automation_batch().unwrap().unwrap();
    assert_eq!(paused.state, AutomationState::Paused);
    assert!(
        paused.manual_retry.is_none(),
        "a failed selection must not lock future retries"
    );
    assert!(paused.members[1].job_id.is_none());
    desktop
        .automation_command(AutomationCommand::Retry {
            id: paused.id,
            revision: paused.revision,
            members: vec![batch.members[0].id.clone()],
        })
        .unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let result = store.automation_batch().unwrap().unwrap();
    assert_eq!(result.state, AutomationState::Paused);
    assert_eq!(result.members[0].state, MemberState::Done);
    assert_eq!(result.members[0].job_id.as_ref(), Some(&job.id));
    assert_eq!(result.members[1].state, MemberState::Pending);
    assert!(result.members[1].job_id.is_none());
    assert!(result.manual_retry.is_none());
    assert_eq!(store.jobs().unwrap().len(), 1);
}

#[test]
fn user_pause_during_health_recovery_stops_before_following_tasks() {
    let (_temp, desktop, transport, batch) = health_outage_batch();
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("ai_health_temporary");
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let current = store.automation_batch().unwrap().unwrap();
        if !current.pipeline.unwrap().retries.is_empty() {
            break;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(2));
    }
    desktop.pause().unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let paused = store.automation_batch().unwrap().unwrap();
    assert_eq!(paused.state, AutomationState::Paused);
    assert!(paused.members[1].job_id.is_none());
    assert!(!transport.calls.lock().unwrap().contains(&"download"));
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn individual_publication_failure_keeps_member_and_finishes_scheduling() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("publication_validation");
    let batch = automatic_version(&desktop, &scope, 3);
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        current.state,
        AutomationState::Attention,
        "{}",
        current.message
    );
    assert_eq!(current.members[0].state, MemberState::Attention);
    assert_eq!(current.members[0].resource.id, batch.members[0].resource.id);
    assert!(current.pipeline.unwrap().attempts.is_empty());
}

#[test]
fn single_text_failure_and_exhausted_temporary_retries_do_not_block_following_job() {
    for (code, failures) in [
        ("publication_validation", 1),
        ("source_metadata_timeout", 3),
    ] {
        let (_temp, desktop, transport, scope) = fixture();
        reuse(&desktop);
        transport.metadata_empty.store(true, Ordering::SeqCst);
        transport.raw_download.store(true, Ordering::SeqCst);
        transport
            .source_failures
            .lock()
            .unwrap()
            .extend(std::iter::repeat_n(code, failures));
        *transport.expected_source.lock().unwrap() = Some("BBBBBBBBBBB".into());
        let mut config = desktop.snapshot().unwrap().automation.unwrap().config;
        config.channels[0].target = 2;
        desktop
            .automation_command(AutomationCommand::Save { config })
            .unwrap();
        let batch = automatic_version(&desktop, &scope, 3);
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let mut second = batch.members[0].clone();
        second.id = new_id();
        second.resource.id = "BBBBBBBBBBB".into();
        second.resource.url = "https://www.youtube.com/watch?v=BBBBBBBBBBB".into();
        let previous = second.publication.as_ref().unwrap();
        let mut input = previous.input.clone();
        input.source_id = second.resource.id.clone();
        second.publication = Some(
            store
                .prepare_publication_profile(
                    input,
                    previous.profile.clone(),
                    previous.profile_revision,
                )
                .unwrap(),
        );
        let batch = store
            .mutate_automation(&batch.id, |batch| {
                batch.members.push(second);
                batch.digest = crate::publisher::automation::digest(batch)?;
                Ok(())
            })
            .unwrap();
        // Historical batches continue after exhausted timeouts. New batches
        // retain the original on an outage (covered in source_recovery).
        if code == "source_metadata_timeout" {
            legacy_source_policy(&desktop, &batch);
        }
        confirm(&desktop, &batch);
        let end = Instant::now() + Duration::from_secs(30);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(10));
        }
        let current = store.automation_batch().unwrap().unwrap();
        assert_eq!(current.state, AutomationState::Attention);
        assert_eq!(current.members[0].state, MemberState::Attention);
        let first_job = current.members[0].job_id.as_ref().unwrap();
        let pipeline = current.pipeline.as_ref().unwrap();
        assert_eq!(
            pipeline.retries.get(first_job).copied().unwrap_or_default(),
            if failures == 3 { 2 } else { 0 }
        );
        assert!(pipeline.attempts.is_empty());
        assert_eq!(
            current.members[1].state,
            MemberState::Done,
            "{}",
            current.members[1].message
        );
        assert_eq!(
            transport
                .calls
                .lock()
                .unwrap()
                .iter()
                .filter(|call| **call == "create")
                .count(),
            1
        );
    }
}

fn automatic_version(desktop: &PublisherDesktop, scope: &str, version: u8) -> AutomationBatch {
    desktop
        .automation_command(AutomationCommand::Prepare {
            screen_sources: false,
            pipeline_version: Some(version),
            request: new_id(),
            scope: scope.into(),
        })
        .unwrap()
        .automation
        .batch
        .unwrap()
}

fn replacement_batch(
    desktop: &PublisherDesktop,
    batch: AutomationBatch,
    letters: &[char],
) -> AutomationBatch {
    let replacements = letters
        .iter()
        .map(|letter| {
            let mut member = batch.members[0].clone();
            member.id = new_id();
            member.resource.id = letter.to_string().repeat(11);
            member.resource.url = format!("https://www.youtube.com/watch?v={}", member.resource.id);
            member.publication = None;
            member
        })
        .collect();
    desktop
        .lock()
        .unwrap()
        .workspace
        .clone()
        .unwrap()
        .mutate_automation(&batch.id, |batch| {
            batch.pipeline.as_mut().unwrap().replacements = replacements;
            batch.digest = crate::publisher::automation::digest(batch)?;
            Ok(())
        })
        .unwrap()
}

#[test]
fn continuous_selection_pauses_shared_challenges_and_invalid_cookie_configuration() {
    for (codes, expected_attempts) in [
        (vec!["source_metadata_bot_challenge"; 3], 0),
        (vec!["source_metadata_cookie_invalid"], 0),
        (vec!["source_metadata_origin_required"], 0),
        (vec!["source_metadata_access_denied"; 3], 2),
    ] {
        let (_temp, desktop, transport, scope) = fixture();
        reuse(&desktop);
        transport.source_failures.lock().unwrap().extend(codes);
        let batch = replacement_batch(
            &desktop,
            automatic_version(&desktop, &scope, 3),
            &['C', 'D', 'B'],
        );
        legacy_source_policy(&desktop, &batch);
        confirm(&desktop, &batch);
        let end = Instant::now() + Duration::from_secs(18);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(10));
        }
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let current = store.automation_batch().unwrap().unwrap();
        assert_eq!(
            current.state,
            AutomationState::Paused,
            "{}",
            current.message
        );
        assert_eq!(current.pipeline.unwrap().attempts.len(), expected_attempts);
        assert!(
            store
                .jobs()
                .unwrap()
                .iter()
                .all(|job| job.ai_requests.is_empty())
        );
        let calls = transport.calls.lock().unwrap();
        assert!(!calls.contains(&"download") && !calls.contains(&"create"));
    }
}

#[test]
fn continuous_selection_reports_real_shortfall_and_archives_unavailable_sources() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.region_failure.store(true, Ordering::SeqCst);
    let batch = replacement_batch(
        &desktop,
        automatic_version(&desktop, &scope, 3),
        &['C', 'D', 'B'],
    );
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(current.state, AutomationState::Ended, "{}", current.message);
    assert!(current.message.contains("完成0条，未补足1条"));
    assert_eq!(current.members[0].state, MemberState::Released);
    let attempts = &current.pipeline.as_ref().unwrap().attempts;
    assert_eq!(attempts.len(), 4);
    assert_eq!(
        attempts.last().unwrap().job.as_deref(),
        current.members[0].job_id.as_deref()
    );
    let jobs = store.jobs().unwrap();
    assert_eq!(jobs.len(), 4);
    for job in jobs {
        assert!(job.archived && job.ai_requests.is_empty());
        assert_eq!(
            store.original_batch(&job.id).unwrap().unwrap().id,
            current.id
        );
    }
    assert_eq!(store.resource_usage().unwrap().len(), 4);
}

#[test]
fn continuous_selection_can_use_mixed_policy_fallback_without_changing_the_slot_phase() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_region_restricted");
    *transport.expected_source.lock().unwrap() = Some("BBBBBBBBBBB".into());
    let batch = replacement_batch(&desktop, automatic_version(&desktop, &scope, 3), &['B']);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let original = batch.members[0].selection.as_ref().unwrap().clone();
    let batch = store
        .mutate_automation(&batch.id, |batch| {
            let candidate = &mut batch.pipeline.as_mut().unwrap().replacements[0];
            let selection = candidate.selection.as_mut().unwrap();
            let hot = candidate.lane != "hot";
            selection.phase = (0..100)
                .find(|phase| selection.policy.hot_at(u64::from(*phase)) == hot)
                .unwrap();
            candidate.lane = if hot { "hot" } else { "fresh" }.into();
            selection.source_lane = candidate.lane.clone();
            batch.digest = crate::publisher::automation::digest(batch)?;
            Ok(())
        })
        .unwrap();
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        current.state,
        AutomationState::Completed,
        "{}",
        current.message
    );
    let selection = current.members[0].selection.as_ref().unwrap();
    assert_eq!(selection.phase, original.phase);
    assert_eq!(selection.policy, original.policy);
    assert_ne!(selection.source_lane, original.source_lane);
}

#[test]
fn continuous_selection_skips_region_and_single_video_login_before_ai_until_a_source_works() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    transport.source_failures.lock().unwrap().extend([
        "source_metadata_region_restricted",
        "source_metadata_region_restricted",
        "source_metadata_region_restricted",
        "source_metadata_region_restricted",
        "source_metadata_access_required",
        "source_metadata_access_required",
        "source_metadata_access_required",
        "source_metadata_access_required",
    ]);
    *transport.expected_source.lock().unwrap() = Some("BBBBBBBBBBB".into());
    let batch = automatic_version(&desktop, &scope, 3);
    let replacements = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'B'].map(|letter| {
        let mut member = batch.members[0].clone();
        member.id = new_id();
        member.resource.id = letter.to_string().repeat(11);
        member.resource.url = format!("https://www.youtube.com/watch?v={}", member.resource.id);
        member.publication = None;
        member
    });
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let batch = store
        .mutate_automation(&batch.id, |batch| {
            batch.pipeline.as_mut().unwrap().replacements = replacements.into();
            batch.digest = crate::publisher::automation::digest(batch)?;
            Ok(())
        })
        .unwrap();
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        current.state,
        AutomationState::Completed,
        "{}",
        current.message
    );
    assert_eq!(current.pipeline.unwrap().attempts.len(), 8);
    let jobs = store.jobs().unwrap();
    assert_eq!(jobs.iter().filter(|job| job.archived).count(), 8);
    assert!(
        jobs.iter()
            .filter(|job| job.archived)
            .all(|job| job.ai_requests.is_empty())
    );
    assert_eq!(
        jobs.iter()
            .filter(|job| !job.archived && job.state == JobState::Done)
            .count(),
        1
    );
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "metadata").count(), 9);
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 1);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 1);
}

fn reuse(desktop: &PublisherDesktop) {
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 1,
            profile: Some(PublicationProfile {
                material_mode: Some(MaterialMode::ReuseSource),
                append_template: Some(false),
                ..Default::default()
            }),
        })
        .unwrap();
}

#[test]
fn denied_google_channel_check_pauses_without_creating_either_job() {
    for denial in [
        (401, ""),
        (403, "insufficientPermissions"),
        (403, "dailyLimitExceeded"),
        (403, "userRateLimitExceeded"),
    ] {
        let (_temp, desktop, transport, batch) = health_outage_batch();
        *transport.channels_denial.lock().unwrap() = Some(denial);
        confirm(&desktop, &batch);
        let end = Instant::now() + Duration::from_secs(18);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(10));
        }
        let snapshot = desktop.snapshot().unwrap();
        assert!(snapshot.jobs.is_empty());
        let batch = snapshot.automation.unwrap().batch.unwrap();
        assert_eq!(batch.state, AutomationState::Paused, "{}", batch.message);
        assert!(
            batch
                .members
                .iter()
                .all(|m| m.state == MemberState::Pending && m.job_id.is_none())
        );
        assert!(batch.blocked_accounts.is_empty());
        let calls = transport.calls.lock().unwrap();
        assert_eq!(
            calls
                .iter()
                .filter(|&&call| call == "denied_channels")
                .count(),
            1
        );
        assert!(!calls.contains(&"create"));
    }
}

#[test]
fn channel_and_service_blockers_pause_before_dispatching_the_second_member() {
    for (code, at_upload) in [
        ("google_permission", true),
        ("uploadLimitExceeded", true),
        ("automation_daily_limit", true),
        ("license_inactive", false),
        ("youtube_membership", false),
        ("ai_health_failed", false),
    ] {
        let (_temp, desktop, transport, batch) = health_outage_batch();
        if at_upload {
            *transport.upload_failure.lock().unwrap() = Some(code);
        } else {
            transport.source_failures.lock().unwrap().push_back(code);
        }
        confirm(&desktop, &batch);
        let end = Instant::now() + Duration::from_secs(18);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < end, "batch did not pause on {code}");
            std::thread::sleep(Duration::from_millis(10));
        }
        let snapshot = desktop.snapshot().unwrap();
        let current = snapshot.automation.unwrap().batch.unwrap();
        assert_eq!(
            current.state,
            AutomationState::Paused,
            "{code}: {}",
            current.message
        );
        assert_eq!(current.members[0].state, MemberState::Attention);
        assert_eq!(current.members[1].state, MemberState::Pending);
        assert!(current.members[1].job_id.is_none());
        assert!(current.blocked_accounts.is_empty());
        assert!(current.message.contains("继续原批次"));
        assert_eq!(snapshot.jobs.len(), 1);
        assert_eq!(snapshot.jobs[0].job.error_code, code);
        let pipeline = current.pipeline.unwrap();
        assert!(pipeline.attempts.is_empty() && pipeline.retries.is_empty());
        if at_upload {
            assert!(Path::new(&snapshot.jobs[0].job.video_path).is_file());
        }
    }
}

#[test]
fn automatic_start_previews_rules_without_metadata_ai_or_download() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    let batch = automatic(&desktop, &scope);
    assert_eq!(batch.pipeline.as_ref().unwrap().version, 2);
    assert_eq!(batch.members[0].state, MemberState::Pending);
    assert!(
        transport
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|call| !["metadata", "poster", "download", "create"].contains(call))
    );
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
}

#[test]
fn automatic_downloads_before_preparing_and_publishes_without_member_confirmation() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    let batch = automatic(&desktop, &scope);
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let snapshot = desktop.snapshot().unwrap();
    let job = &snapshot.jobs[0].job;
    assert_eq!(
        job.state,
        JobState::Done,
        "{} / {}",
        job.error_code,
        job.message
    );
    assert!(job.reviewed && !job.cover_path.is_empty());
    let calls = transport.calls.lock().unwrap();
    assert!(
        calls.iter().position(|call| *call == "metadata").unwrap()
            < calls.iter().position(|call| *call == "download").unwrap()
    );
    assert!(
        calls.iter().position(|call| *call == "download").unwrap()
            < calls.iter().position(|call| *call == "create").unwrap()
    );
}

#[test]
fn source_blocker_is_discovered_before_download_and_before_ai() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.metadata_failure.store(true, Ordering::SeqCst);
    let batch = automatic(&desktop, &scope);
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let calls = transport.calls.lock().unwrap();
    assert!(calls.contains(&"metadata"));
    assert!(!calls.contains(&"download") && !calls.contains(&"create"));
    assert_eq!(
        desktop
            .snapshot()
            .unwrap()
            .automation
            .unwrap()
            .batch
            .unwrap()
            .state,
        AutomationState::Attention
    );
}

#[test]
fn blocked_candidate_is_replaced_before_ai_and_only_the_eligible_video_is_downloaded() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    let batch = automatic(&desktop, &scope);
    *transport.blocked_source.lock().unwrap() = Some(batch.members[0].resource.id.clone());
    *transport.expected_source.lock().unwrap() = Some("BBBBBBBBBBB".into());
    let mut replacement = batch.members[0].clone();
    replacement.id = new_id();
    replacement.resource.id = "BBBBBBBBBBB".into();
    replacement.resource.url = "https://www.youtube.com/watch?v=BBBBBBBBBBB".into();
    replacement.publication = None;
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let batch = store
        .mutate_automation(&batch.id, |batch| {
            batch.pipeline.as_mut().unwrap().replacements = vec![replacement];
            batch.digest = crate::publisher::automation::digest(batch)?;
            Ok(())
        })
        .unwrap();
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(
        current.state,
        AutomationState::Completed,
        "{}",
        current.members[0].message
    );
    assert_eq!(current.members[0].resource.id, "BBBBBBBBBBB");
    assert_eq!(
        current.pipeline.unwrap().attempts[0].code,
        "source_metadata_region_restricted"
    );
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 1);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 1);
    assert_eq!(
        store
            .jobs()
            .unwrap()
            .iter()
            .filter(|job| job.archived)
            .count(),
        1
    );
}

#[test]
fn disk_shortage_pauses_without_replacing_or_downloading_a_resource() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.storage_failure.store(true, Ordering::SeqCst);
    let batch = automatic(&desktop, &scope);
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let current = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .batch
        .unwrap();
    assert_eq!(current.state, AutomationState::Paused);
    assert!(current.pipeline.unwrap().attempts.is_empty());
    assert!(!transport.calls.lock().unwrap().contains(&"download"));
}

#[test]
fn temporary_failure_reuses_the_same_job_and_honors_retry_after() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    transport.temporary_failure.store(true, Ordering::SeqCst);
    let batch = automatic(&desktop, &scope);
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(20);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let snapshot = desktop.snapshot().unwrap();
    let current = snapshot.automation.unwrap().batch.unwrap();
    assert_eq!(
        current.state,
        AutomationState::Completed,
        "{}",
        current.message
    );
    assert!(current.pipeline.as_ref().unwrap().attempts.is_empty());
    assert_eq!(
        current
            .pipeline
            .unwrap()
            .retries
            .values()
            .copied()
            .collect::<Vec<_>>(),
        vec![1]
    );
    assert_eq!(snapshot.jobs.len(), 1);
    let times = transport.metadata_times.lock().unwrap();
    assert!(times[1].duration_since(times[0]) >= Duration::from_secs(3));
}

#[test]
fn polling_does_not_repeat_the_private_candidate_pool_or_remove_it_from_storage() {
    let (_temp, desktop, _transport, scope) = fixture();
    reuse(&desktop);
    let batch = automatic(&desktop, &scope);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .mutate_automation(&batch.id, |current| {
            current.pipeline.as_mut().unwrap().replacements = vec![current.members[0].clone()];
            Ok(())
        })
        .unwrap();
    assert!(
        desktop
            .snapshot()
            .unwrap()
            .automation
            .unwrap()
            .batch
            .unwrap()
            .pipeline
            .unwrap()
            .replacements
            .is_empty()
    );
    assert_eq!(
        store
            .automation_batch()
            .unwrap()
            .unwrap()
            .pipeline
            .unwrap()
            .replacements
            .len(),
        1
    );
}

#[test]
fn repeated_access_verification_pauses_after_three_candidates_without_ai_or_download() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.access_failure.store(true, Ordering::SeqCst);
    let batch = automatic(&desktop, &scope);
    let replacements = ['B', 'C', 'D'].map(|letter| {
        let mut member = batch.members[0].clone();
        member.id = new_id();
        member.resource.id = letter.to_string().repeat(11);
        member.resource.url = format!("https://www.youtube.com/watch?v={}", member.resource.id);
        member.publication = None;
        member
    });
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let batch = store
        .mutate_automation(&batch.id, |batch| {
            batch.pipeline.as_mut().unwrap().replacements = replacements.into();
            batch.digest = crate::publisher::automation::digest(batch)?;
            Ok(())
        })
        .unwrap();
    confirm(&desktop, &batch);
    let end = Instant::now() + Duration::from_secs(18);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(current.state, AutomationState::Paused);
    assert_eq!(current.pipeline.unwrap().attempts.len(), 2);
    assert!(current.message.contains("连续3条"));
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "metadata").count(), 3);
    assert!(!calls.contains(&"download") && !calls.contains(&"create"));
}

#[test]
fn region_blocked_slots_report_replacement_exhaustion_in_both_job_and_batch() {
    for available in [0, 1, 3] {
        let (_temp, desktop, transport, scope) = fixture();
        reuse(&desktop);
        transport.region_failure.store(true, Ordering::SeqCst);
        let batch = automatic(&desktop, &scope);
        let replacements = ['B', 'C', 'D'].into_iter().take(available).map(|letter| {
            let mut member = batch.members[0].clone();
            member.id = new_id();
            member.resource.id = letter.to_string().repeat(11);
            member.resource.url = format!("https://www.youtube.com/watch?v={}", member.resource.id);
            member.publication = None;
            member
        });
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let batch = store
            .mutate_automation(&batch.id, |batch| {
                batch.pipeline.as_mut().unwrap().replacements = replacements.collect();
                batch.digest = crate::publisher::automation::digest(batch)?;
                Ok(())
            })
            .unwrap();
        confirm(&desktop, &batch);
        let end = Instant::now() + Duration::from_secs(18);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(10));
        }
        let current = store.automation_batch().unwrap().unwrap();
        let pipeline = current.pipeline.as_ref().unwrap();
        let member = &current.members[0];
        let job = store.get(member.job_id.as_ref().unwrap()).unwrap();
        let expected = if available >= 2 {
            "已自动补选2次（共检查3条），均无法处理。本名额补选次数已用完，保留缺额供下批处理。"
        } else {
            "本批没有符合原选取范围的可用替补，保留缺额供下批处理。"
        };
        assert_eq!(current.state, AutomationState::Attention);
        assert_eq!(member.state, MemberState::Attention);
        assert!(job.message.starts_with(expected), "{}", job.message);
        assert_eq!(member.message, job.message);
        assert_eq!(job.error_code, "source_metadata_region_restricted");
        assert_eq!(pipeline.attempts.len(), available.min(2));
        assert_eq!(pipeline.replacements.len(), available.saturating_sub(2));
        assert_eq!(
            store
                .jobs()
                .unwrap()
                .iter()
                .filter(|job| job.archived)
                .count(),
            available.min(2)
        );
        let calls = transport.calls.lock().unwrap();
        assert_eq!(
            calls.iter().filter(|call| **call == "metadata").count(),
            available.min(2) + 1
        );
        assert!(!calls.contains(&"download") && !calls.contains(&"create"));
        assert!(job.ai_requests.is_empty());
    }
}

#[test]
fn automatic_driver_continues_without_page_snapshots_or_resource_readers() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.raw_download.store(true, Ordering::SeqCst);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    transport.hold_download.store(true, Ordering::SeqCst);
    let batch = automatic_version(&desktop, &scope, 3);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(18);
    while !transport.download_started.load(Ordering::SeqCst) {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
    // Navigation discards only its own catalogue request. No snapshot heartbeat
    // is allowed to drive, cancel or advance the durable media queue.
    desktop.resource_cancel(&new_id()).unwrap();
    for _ in 0..3 {
        assert!(desktop.account.status().unwrap().logged_in);
        assert_eq!(
            store.automation_batch().unwrap().unwrap().state,
            AutomationState::Running
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    transport.hold_download.store(false, Ordering::SeqCst);
    while store.automation_batch().unwrap().unwrap().state == AutomationState::Running {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(
        snapshot.automation.unwrap().batch.unwrap().state,
        AutomationState::Completed
    );
    assert_eq!(snapshot.jobs[0].job.state, JobState::Done);
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "download").count(), 1);
    assert_eq!(calls.iter().filter(|call| **call == "create").count(), 1);
    assert!(calls.contains(&"thumbnail") && calls.contains(&"visibility"));
}

#[test]
fn only_original_batch_retry_resumes_the_paused_pipeline_after_repeated_disconnects() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport.metadata_empty.store(true, Ordering::SeqCst);
    transport.raw_download.store(true, Ordering::SeqCst);
    let batch = automatic_version(&desktop, &scope, 3);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .confirm_automation(
            &batch.id,
            batch.revision,
            &batch.digest,
            true,
            true,
            &[DailyBaseline {
                channel_id: "UC-one".into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        )
        .unwrap();
    store
        .mutate_automation(&batch.id, |batch| {
            batch.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let job = store
        .automation_job(&batch.id, &batch.members[0].id)
        .unwrap();
    let partial = store.folder(&job.id).unwrap().join("video.part");
    std::fs::write(&partial, b"partial").unwrap();
    for _ in 0..4 {
        let failed = store
            .update(&job.id, |job| {
                job.state = JobState::Error;
                job.stage = Stage::Download;
                job.action = Some(Action::ResourcePublish);
                job.reviewed = false;
                job.error_code = "download_failed".into();
                Ok(())
            })
            .unwrap();
        let paused = store
            .mutate_automation(&batch.id, |batch| {
                batch.state = AutomationState::Paused;
                batch.manual_retry = None;
                batch.members[0].state = MemberState::Attention;
                batch.members[0].job_fingerprint =
                    Some(crate::publisher::automation::job_fingerprint(&failed)?);
                if let Some(pipeline) = batch.pipeline.as_mut() {
                    pipeline.retries.insert(job.id.clone(), 2);
                    pipeline.retries.insert("unselected".into(), 2);
                }
                Ok(())
            })
            .unwrap();
        transport.download_started.store(false, Ordering::SeqCst);
        transport.hold_download.store(true, Ordering::SeqCst);
        assert_eq!(
            desktop
                .run_job(&job.id, Action::ResourcePublish)
                .unwrap_err()
                .code,
            "automation_job_readonly"
        );
        desktop
            .automation_command(AutomationCommand::Retry {
                id: paused.id,
                revision: paused.revision,
                members: vec![batch.members[0].id.clone()],
            })
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while !transport.download_started.load(Ordering::SeqCst) {
            let snapshot = desktop.snapshot().unwrap();
            assert!(
                snapshot.background_work.tasks && Instant::now() < deadline,
                "{} / {}",
                store.get(&job.id).unwrap().message,
                snapshot.automation.unwrap().batch.unwrap().message
            );
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(std::fs::read(&partial).unwrap(), b"partial");
        assert!(
            !store
                .automation_batch()
                .unwrap()
                .unwrap()
                .pipeline
                .unwrap()
                .retries
                .contains_key(&job.id)
        );
        assert_eq!(
            store
                .automation_batch()
                .unwrap()
                .unwrap()
                .manual_retry
                .as_ref()
                .unwrap()
                .members,
            vec![batch.members[0].id.clone()]
        );
        assert_eq!(
            store
                .automation_batch()
                .unwrap()
                .unwrap()
                .pipeline
                .unwrap()
                .retries
                .get("unselected"),
            Some(&2)
        );
        desktop.pause().unwrap();
        wait(|| !desktop.snapshot().unwrap().background_work.tasks);
        assert!(desktop.snapshot().unwrap().execution_error.is_none());
    }
    assert_eq!(store.jobs().unwrap().len(), 1);
}

// Emulate a repetitive catalog with an unsupported growth board. Each video
// appears in both remaining feeds. Only page 21 and later has usable posters.
struct DeepCatalog {
    base: Catalog,
    calls: Mutex<Vec<(String, usize)>>,
    empty: bool,
}

impl AccountGateway for DeepCatalog {
    fn request(
        &self,
        o: &str,
        p: &str,
        m: &str,
        path: &str,
        b: Option<&Value>,
        t: Option<&str>,
    ) -> Result<AccountReply> {
        self.base.request(o, p, m, path, b, t)
    }

    fn resource_get(
        &self,
        r: ResourceHttpRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<ResourceHttpReply> {
        let path = r.path.to_owned();
        let mut reply = self.base.resource_get(r, stop)?;
        if !reply.body["data"]["items"].is_array() || path.contains("videoId=") {
            return Ok(reply);
        }
        let (_, query) = path.split_once('?').unwrap();
        let params: BTreeMap<_, _> = url::form_urlencoded::parse(query.as_bytes())
            .into_owned()
            .collect();
        let page = params["page"].parse::<usize>().unwrap();
        self.calls
            .lock()
            .unwrap()
            .push((params["sort"].clone(), page));
        let expires = json!("2026-11-03T00:05:00.000Z");
        let items = (0..20)
            .map(|index| {
                let id = format!("H{:010}", page * 20 + index);
                let mut item = reply.body["data"]["items"][0].clone();
                item["id"] = json!(id);
                item["url"] = json!(format!("https://www.youtube.com/watch?v={id}"));
                item["thumbnail"] = if self.empty || page <= 20 {
                    Value::Null
                } else {
                    json!(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"))
                };
                item["publishedAt"] = json!("2020-01-01T00:00:00.000Z");
                item["firstIngestedAt"] = json!("2020-01-02T00:00:00.000Z");
                item["catalogPublishedAt"] = json!("2020-01-03T00:00:00.000Z");
                item["expiresAt"] = expires.clone();
                item
            })
            .collect();
        reply.body["data"]["page"] = json!(page);
        reply.body["data"]["total"] = json!(2000);
        reply.body["data"]["items"] = Value::Array(items);
        reply.body["validUntil"] = expires;
        Ok(reply)
    }
}

#[test]
fn deep_scan_interleaves_lists_deduplicates_reserves_and_stops_on_shortage() {
    for empty in [false, true] {
        let gateway = Arc::new(DeepCatalog {
            base: Catalog(Accounts(Mutex::new("one".into())), None),
            calls: Mutex::new(vec![]),
            empty,
        });
        let (_temp, desktop, _, scope) = audit_fixture_with_catalog(gateway.clone());
        reuse(&desktop);
        let batch = automatic_version(&desktop, &scope, 3);
        let calls = gateway.calls.lock().unwrap();
        let pages = if empty { 36 } else { 25 };
        assert_eq!(calls.len(), pages * 2);
        for (i, pair) in calls.as_chunks::<2>().0.iter().enumerate() {
            assert_eq!(
                pair,
                &[("newest".to_string(), i + 1), ("views".to_string(), i + 1)]
            );
        }
        assert_eq!(
            batch.warnings.iter().any(|text| text.contains("仍未凑齐")),
            empty
        );
        if empty {
            assert!(batch.members.is_empty());
        } else {
            assert_eq!(batch.members.len(), 1);
            assert!(batch.pipeline.as_ref().unwrap().replacements.is_empty());
            let ws = desktop.lock().unwrap().workspace.clone().unwrap();
            let saved = ws.automation_batch().unwrap().unwrap();
            assert_eq!(saved.id, batch.id);
            let all = saved
                .members
                .iter()
                .chain(&saved.pipeline.as_ref().unwrap().replacements)
                .map(|member| &member.resource.id)
                .collect::<std::collections::BTreeSet<_>>();
            assert_eq!(all.len(), 100);
            assert!(batch.members[0].reason.contains("历史剧"));
        }
    }
}

fn skip_challenge(
    desktop: &PublisherDesktop,
    batch: &AutomationBatch,
    job: &str,
    release: bool,
) -> crate::publisher::Result<()> {
    let command = serde_json::from_value(json!({
        "kind":"skip_challenged", "scope":batch.scope, "id": batch.id, "revision":batch.revision, "job":job, "release":release
    })).unwrap();
    desktop.automation_command(command).map(|_| ())
}

#[test]
fn source_resilience_skip_preserves_slot_stops_before_fourth_and_never_dispatches_itself() {
    let (_temp, desktop, transport, scope) = fixture();
    reuse(&desktop);
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend(["source_metadata_bot_challenge"; 4]);
    let batch = replacement_batch(
        &desktop,
        automatic_version(&desktop, &scope, 3),
        &['C', 'D', 'B'],
    );
    legacy_source_policy(&desktop, &batch);
    let mut paused = run_audit_batch(&desktop, &batch);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    for (i, letter) in ["C", "D"].into_iter().enumerate() {
        let id = paused.members[0].job_id.clone().unwrap();
        assert!(skip_challenge(&desktop, &paused, "stale", false).is_err());
        assert!(skip_challenge(&desktop, &paused, &id, true).is_err());
        skip_challenge(&desktop, &paused, &id, false).unwrap();
        assert!(skip_challenge(&desktop, &paused, &id, false).is_err());
        let swapped = store.automation_batch().unwrap().unwrap();
        assert_eq!(swapped.state, AutomationState::Paused);
        assert_eq!(swapped.members[0].id, batch.members[0].id);
        assert_eq!(swapped.members[0].resource.id, letter.repeat(11));
        assert!(swapped.members[0].job_id.is_none());
        assert!(store.get(&id).unwrap().archived);
        assert_eq!(swapped.pipeline.unwrap().attempts.len(), i + 1);
        assert_eq!(transport.source_checks.lock().unwrap().len(), i + 1);
        store.recover_automation(true).unwrap();
        audit_resume_and_wait(&desktop, &batch);
        paused = store.automation_batch().unwrap().unwrap();
    }
    let id = paused.members[0].job_id.clone().unwrap();
    assert!(skip_challenge(&desktop, &paused, &id, false).is_err());
    assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
    assert!(!store.get(&id).unwrap().archived);
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
    assert!(!transport.calls.lock().unwrap().contains(&"download"));
}

#[test]
fn source_resilience_no_replacement_requires_explicit_shortfall_and_preserves_history() {
    let (_temp, desktop, transport, batch) = source_batch(2);
    legacy_source_policy(&desktop, &batch);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_bot_challenge");
    let paused = run_audit_batch(&desktop, &batch);
    let id = paused.members[0].job_id.clone().unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert!(skip_challenge(&desktop, &paused, &id, false).is_err());
    skip_challenge(&desktop, &paused, &id, true).unwrap();
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(current.state, AutomationState::Paused);
    assert_eq!(current.members[0].state, MemberState::Released);
    assert!(current.members[1].job_id.is_none());
    assert!(
        store
            .resource_usage_with_history(true)
            .unwrap()
            .iter()
            .any(|u| u.job_id.as_deref() == Some(&id))
    );
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    transport
        .expected_upload_sources
        .lock()
        .unwrap()
        .pop_front();
    audit_resume_and_wait(&desktop, &batch);
    let ended = store.automation_batch().unwrap().unwrap();
    assert_eq!(ended.state, AutomationState::Ended, "{}", ended.message);
    assert_eq!(ended.members[1].state, MemberState::Done);
    assert_eq!(
        *transport.source_checks.lock().unwrap(),
        [
            ("AAAAAAAAAAA".to_string(), false),
            ("BBBBBBBBBBB".to_string(), false)
        ]
    );
    let calls = transport.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|c| **c == "create").count(), 1);
}

#[test]
fn source_resilience_rejects_stale_session_revision_undecided_ai_and_upload() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    legacy_source_policy(&desktop, &batch);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_bot_challenge");
    let paused = run_audit_batch(&desktop, &batch);
    let id = paused.members[0].job_id.clone().unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut stale = paused.clone();
    stale.scope = "another".into();
    assert!(skip_challenge(&desktop, &stale, &id, true).is_err());
    stale = paused.clone();
    stale.revision -= 1;
    assert!(skip_challenge(&desktop, &stale, &id, true).is_err());
    let key = format!("upload_{id}");
    store
        .set_secret(&key, Some(&json!({"creating":true})))
        .unwrap();
    assert!(skip_challenge(&desktop, &paused, &id, true).is_err());
    store.set_secret::<Value>(&key, None).unwrap();
    let receipt =
        crate::publisher::ai::generation_key(&store, &id, "text", "synthetic", 2).unwrap();
    assert!(skip_challenge(&desktop, &paused, &id, true).is_err());
    let original = store.get(&id).unwrap();
    assert!(!original.archived);
    assert_eq!(original.ai_requests["text"].key, receipt);
    assert_eq!(
        store.automation_batch().unwrap().unwrap().revision,
        paused.revision
    );
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    assert!(
        transport
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|call| !matches!(*call, "download" | "create"))
    );
}

#[test]
fn source_resilience_withdrawn_after_preview_never_contacts_origin() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    transport.catalog_unpublished.store(true, Ordering::SeqCst);
    let result = run_audit_batch(&desktop, &batch);
    assert!(transport.source_checks.lock().unwrap().is_empty());
    assert!(
        transport
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|c| !matches!(*c, "download" | "create"))
    );
    assert_eq!(result.state, AutomationState::Ended, "{}", result.message);
    assert_eq!(
        result.pipeline.unwrap().attempts[0].code,
        "resource_not_found"
    );
}

mod source_recovery;
