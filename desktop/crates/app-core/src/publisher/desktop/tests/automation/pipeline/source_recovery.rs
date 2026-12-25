use super::*;

const BOT: &str = "source_metadata_bot_challenge";
const DENIED: &str = "source_metadata_access_denied";

#[test]
fn recovery_mixed_blocks_stop_at_third_and_only_probe_original_after_restart() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(&desktop, batch, &['C', 'D', 'E']);
    assert!(transport.source_checks.lock().unwrap().is_empty());
    transport.source_failures.lock().unwrap().extend([
        BOT,
        DENIED,
        BOT,
        BOT,
        "source_metadata_rate_limited",
        "source_metadata_timeout",
        DENIED,
    ]);
    let paused = run_audit_batch(&desktop, &batch);
    assert_eq!(paused.state, AutomationState::Paused, "{}", paused.message);
    assert_eq!(paused.pipeline.as_ref().unwrap().attempts.len(), 2);
    assert_eq!(paused.members[0].resource.id, "DDDDDDDDDDD");
    let original = paused.members[0].job_id.clone().unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert!(paused.message.contains("连续 3"), "{}", paused.message);
    assert!(skip_challenge(&desktop, &paused, &original, false).is_err());
    assert!(
        desktop
            .snapshot()
            .unwrap()
            .automation
            .unwrap()
            .source_skip
            .is_some_and(|s| s.job == original
                && matches!(s.mode, crate::publisher::automation::SkipMode::Replace))
    );
    {
        let reopened = Workspace::open(
            store.root(),
            &_temp.path().join("out"),
            store.owner().cloned(),
            Arc::new(Secrets::default()),
            true,
        )
        .unwrap();
        let saved = reopened.automation_batch().unwrap().unwrap();
        let evidence = reopened.source_access(&saved).unwrap().unwrap();
        assert_eq!(saved.state, AutomationState::Paused);
        assert_eq!(evidence.streak, 3);
        assert_eq!(evidence.pinned.as_ref(), Some(&original));
        assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
    }
    store.recover_automation(true).unwrap();
    for expected in 4..=7 {
        audit_resume_and_wait(&desktop, &batch);
        let current = store.automation_batch().unwrap().unwrap();
        assert_eq!(
            current.state,
            AutomationState::Paused,
            "{}",
            current.message
        );
        assert_eq!(current.members[0].job_id.as_ref(), Some(&original));
        assert_eq!(current.pipeline.unwrap().attempts.len(), 2);
        let calls = transport.source_checks.lock().unwrap();
        assert_eq!(calls.len(), expected);
        assert!(calls[2..].iter().all(|(id, _)| id == "DDDDDDDDDDD"));
    }
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
    *transport.expected_upload_sources.lock().unwrap() = ["DDDDDDDDDDD".into()].into();
    audit_resume_and_wait(&desktop, &batch);
    let done = store.automation_batch().unwrap().unwrap();
    assert_eq!(done.state, AutomationState::Completed, "{}", done.message);
    assert_eq!(done.members[0].job_id.as_ref(), Some(&original));
    assert_eq!(transport.source_checks.lock().unwrap().len(), 8);
}

#[test]
fn recovery_no_reserve_counts_unfilled_slots_and_stops_on_denial() {
    let (_temp, desktop, transport, batch) = source_batch(4);
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend([BOT, BOT, DENIED, BOT]);
    let paused = run_audit_batch(&desktop, &batch);
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
    assert!(
        paused.members[..2]
            .iter()
            .all(|m| m.state == MemberState::Released)
    );
    assert_eq!(paused.members[2].state, MemberState::Attention);
    assert!(paused.members[3].job_id.is_none());
    audit_resume_and_wait(&desktop, &batch);
    assert_eq!(
        transport.source_checks.lock().unwrap().last().unwrap().0,
        "CCCCCCCCCCC"
    );
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
}

#[test]
fn recovery_download_block_releases_one_slot_without_billing_or_upload() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    transport.download_challenge.store(true, Ordering::SeqCst);
    let result = run_audit_batch(&desktop, &batch);
    assert_eq!(result.state, AutomationState::Ended, "{}", result.message);
    assert_eq!(result.members[0].state, MemberState::Released);
    assert_eq!(
        result.pipeline.unwrap().attempts[0].code,
        "download_bot_challenge"
    );
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn recovery_real_download_resets_streak_and_allows_more_than_two_swaps() {
    let (_temp, desktop, transport, batch) = source_batch(3);
    let batch = replacement_batch(&desktop, batch, &['D', 'E', 'F']);
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend([BOT, "", DENIED, "", BOT, ""]);
    *transport.expected_upload_sources.lock().unwrap() = [
        "DDDDDDDDDDD".into(),
        "EEEEEEEEEEE".into(),
        "FFFFFFFFFFF".into(),
    ]
    .into();
    let result = run_audit_batch(&desktop, &batch);
    assert_eq!(
        result.state,
        AutomationState::Completed,
        "{}",
        result.message
    );
    assert_eq!(result.pipeline.unwrap().attempts.len(), 3);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 6);
    assert!(transport.expected_upload_sources.lock().unwrap().is_empty());
}

#[test]
fn recovery_expired_login_during_recheck_keeps_the_original_until_explicit_resume() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(&desktop, batch, &['C', 'D', 'E']);
    transport.source_failures.lock().unwrap().extend([
        BOT,
        DENIED,
        BOT,
        "source_metadata_cookie_invalid",
    ]);
    let previous = run_audit_batch(&desktop, &batch);
    let id = previous.members[0].job_id.clone().unwrap();
    let original = previous.members[0].resource.id.clone();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    audit_resume_and_wait(&desktop, &batch);
    let paused = store.automation_batch().unwrap().unwrap();
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(paused.members[0].job_id.as_ref(), Some(&id));
    assert_eq!(
        store
            .source_access(&paused)
            .unwrap()
            .unwrap()
            .pinned
            .as_ref(),
        Some(&id)
    );
    assert_eq!(paused.pipeline.unwrap().attempts.len(), 2);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
    *transport.expected_upload_sources.lock().unwrap() = [original.clone()].into();
    audit_resume_and_wait(&desktop, &batch);
    let done = store.automation_batch().unwrap().unwrap();
    assert_eq!(done.state, AutomationState::Completed, "{}", done.message);
    assert_eq!(done.members[0].job_id.as_ref(), Some(&id));
    let checks = transport.source_checks.lock().unwrap();
    assert_eq!(checks.len(), 5);
    assert!(checks[2..].iter().all(|(source, _)| source == &original));
}

#[test]
fn recovery_recheck_unavailable_keeps_original_and_never_dispatches_fourth() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(&desktop, batch, &['C', 'D', 'E']);
    transport.source_failures.lock().unwrap().extend([
        BOT,
        BOT,
        BOT,
        "source_metadata_region_restricted",
    ]);
    let current = run_audit_batch(&desktop, &batch);
    let id = current.members[0].job_id.clone().unwrap();
    audit_resume_and_wait(&desktop, &batch);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let paused = store.automation_batch().unwrap().unwrap();
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(paused.members[0].job_id.as_ref(), Some(&id));
    assert!(!store.get(&id).unwrap().archived);
    assert_eq!(paused.pipeline.unwrap().attempts.len(), 2);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
    // A changed error must not make both manual recovery paths disappear.
    let view = desktop.snapshot().unwrap().automation.unwrap();
    assert_eq!(
        view.source_skip.as_ref().map(|s| s.job.as_str()),
        Some(id.as_str())
    );
    assert_eq!(store.get(&id).unwrap().error_code, "source_recheck_failed");
}

#[test]
fn recovery_rollback_preserves_claim_and_streak_if_checkpoint_cannot_be_saved() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(&desktop, batch, &['C']);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER reject_checkpoint BEFORE UPDATE ON automation_settings WHEN OLD.id<0 BEGIN SELECT RAISE(ABORT,'synthetic'); END;").unwrap();
    transport.source_failures.lock().unwrap().push_back(BOT);
    let current = run_audit_batch(&desktop, &batch);
    assert_eq!(current.state, AutomationState::Paused);
    assert_eq!(store.source_access(&current).unwrap().unwrap().streak, 0);
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM resource_claims WHERE source_id='CCCCCCCCCCC'",
            [],
            |row| row.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
    let job = store
        .get(current.members[0].job_id.as_ref().unwrap())
        .unwrap();
    assert!(!job.archived);
    assert_eq!(job.error_code, BOT);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    assert!(current.pipeline.unwrap().attempts.is_empty());
}

#[test]
fn recovery_bad_checkpoint_is_not_reset_or_downgraded() {
    let (_temp, desktop, _, batch) = source_batch(1);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    for body in [
        "bad",
        r#"{"version":1,"batch":"different","blocked":[],"pinned":null}"#,
        &serde_json::json!({"version":2,"batch":batch.id,"blocked":[],"pinned":null}).to_string(),
        &serde_json::json!({"version":1,"batch":batch.id,"blocked":[["a","1"],["a","2"]],"pinned":null}).to_string(),
    ] {
        db.execute("UPDATE automation_settings SET body=?1 WHERE id<0", [body])
            .unwrap();
        assert!(store.source_access(&batch).is_err());
        assert_eq!(
            db.query_row("SELECT body FROM automation_settings WHERE id<0", [], |row| {
                row.get::<_, String>(0)
            })
            .unwrap(),
            body
        );
    }
}

#[test]
fn recovery_existing_video_does_not_reset_streak_or_authorize_next_source() {
    let (_temp, desktop, transport, batch) = source_batch(4);
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend([BOT, "", DENIED, BOT]);
    transport.reuse_existing_video.store(true, Ordering::SeqCst);
    *transport.expected_upload_sources.lock().unwrap() = ["BBBBBBBBBBB".into()].into();
    let result = run_audit_batch(&desktop, &batch);
    assert_eq!(result.state, AutomationState::Paused, "{}", result.message);
    assert_eq!(result.members[1].state, MemberState::Done);
    assert_eq!(result.members[3].state, MemberState::Attention);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
    let access = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .source_access
        .unwrap();
    assert_eq!(access.streak, 3);
    assert_eq!(access.pinned, result.members[3].job_id);
}

#[test]
fn recovery_outage_is_bounded_and_never_uses_a_replacement() {
    for code in ["source_metadata_dns_failed", "source_metadata_timeout"] {
        let (_temp, desktop, transport, batch) = source_batch(2);
        let batch = replacement_batch(&desktop, batch, &['C']);
        transport.source_failures.lock().unwrap().extend([code; 3]);
        let result = run_audit_batch(&desktop, &batch);
        assert_eq!(result.state, AutomationState::Paused, "{}", result.message);
        assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
        assert!(result.members[1].job_id.is_none());
        let pipeline = result.pipeline.unwrap();
        assert!(pipeline.attempts.is_empty());
        assert!(pipeline.check_seconds.is_empty());
        assert!(
            transport
                .calls
                .lock()
                .unwrap()
                .iter()
                .all(|s| !matches!(*s, "download" | "create"))
        );
    }
}

fn defer_source(
    desktop: &PublisherDesktop,
    batch: &AutomationBatch,
    job: &str,
    release: bool,
) -> crate::publisher::Result<()> {
    let command = serde_json::from_value(json!({
        "kind":"defer_source","scope":batch.scope,"id":batch.id,"revision":batch.revision,
        "job":job,"release":release
    }))
    .unwrap();
    desktop.automation_command(command).map(|_| ())
}

#[test]
fn recovery_defer_requires_current_pin_and_leaves_one_explicit_probe_after_restart() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(&desktop, batch, &['B', 'C', 'D', 'E']);
    transport
        .source_failures
        .lock()
        .unwrap()
        .extend([BOT, BOT, BOT, DENIED]);
    let paused = run_audit_batch(&desktop, &batch);
    let original = paused.members[0].job_id.as_deref().unwrap();
    let view = desktop.snapshot().unwrap().automation.unwrap();
    assert_eq!(
        view.source_skip.as_ref().map(|s| s.job.as_str()),
        Some(original)
    );
    assert!(defer_source(&desktop, &paused, "invalid", false).is_err());
    assert!(defer_source(&desktop, &paused, original, true).is_err());
    defer_source(&desktop, &paused, original, false).unwrap();
    assert!(defer_source(&desktop, &paused, original, false).is_err());
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store.recover_automation(true).unwrap();
    let updated = store.automation_batch().unwrap().unwrap();
    assert_eq!(updated.state, AutomationState::Paused);
    assert_eq!(updated.members[0].resource.id, "DDDDDDDDDDD");
    assert!(updated.members[0].job_id.is_none());
    assert!(store.get(original).unwrap().archived);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
    assert!(
        store
            .source_access(&updated)
            .unwrap()
            .unwrap()
            .pinned
            .is_none()
    );
    audit_resume_and_wait(&desktop, &updated);
    let stopped = store.automation_batch().unwrap().unwrap();
    assert_eq!(stopped.state, AutomationState::Paused);
    assert_eq!(stopped.members[0].resource.id, "DDDDDDDDDDD");
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
    assert_eq!(
        store.source_access(&stopped).unwrap().unwrap().pinned,
        stopped.members[0].job_id
    );
    assert!(!transport.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn recovery_defer_no_backup_preserves_other_slots_and_success_clears_block() {
    let (_temp, desktop, transport, batch) = source_batch(4);
    transport.source_failures.lock().unwrap().extend([BOT; 3]);
    let paused = run_audit_batch(&desktop, &batch);
    let id = paused.members[2].job_id.as_deref().unwrap();
    let view = desktop.snapshot().unwrap().automation.unwrap();
    assert_eq!(view.source_skip.as_ref().map(|s| s.job.as_str()), Some(id));
    assert!(defer_source(&desktop, &paused, id, false).is_err());
    defer_source(&desktop, &paused, id, true).unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let updated = store.automation_batch().unwrap().unwrap();
    assert_eq!(updated.members[2].state, MemberState::Released);
    assert_eq!(updated.state, AutomationState::Paused);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
    *transport.expected_upload_sources.lock().unwrap() = ["DDDDDDDDDDD".into()].into();
    audit_resume_and_wait(&desktop, &updated);
    let done = store.automation_batch().unwrap().unwrap();
    assert_eq!(done.members[3].state, MemberState::Done);
    assert_eq!(store.source_access(&done).unwrap().unwrap().streak, 0);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 4);
}

#[test]
fn recovery_ten_unavailable_sources_consume_only_one_slot_and_one_upload() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(
        &desktop,
        batch,
        &['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'],
    );
    transport.source_failures.lock().unwrap().extend(
        [
            "source_metadata_source_unavailable",
            "source_metadata_region_restricted",
            "source_metadata_access_required",
            "source_metadata_format_unavailable",
            "source_metadata_source_unavailable",
        ]
        .into_iter()
        .cycle()
        .take(10),
    );
    *transport.expected_upload_sources.lock().unwrap() = ["KKKKKKKKKKK".into()].into();
    let done = run_audit_batch(&desktop, &batch);
    assert_eq!(done.state, AutomationState::Completed, "{}", done.message);
    assert_eq!(done.members.len(), 1);
    assert_eq!(done.pipeline.as_ref().unwrap().attempts.len(), 10);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 11);
    assert_eq!(
        transport
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|x| **x == "create")
            .count(),
        1
    );
    assert_eq!(
        transport
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|x| **x == "download")
            .count(),
        1
    );
}

#[test]
fn recovery_defer_refuses_unconfirmed_upload_and_ai_and_rolls_back_on_failure() {
    let (_temp, desktop, transport, batch) = source_batch(1);
    let batch = replacement_batch(&desktop, batch, &['B', 'C', 'D']);
    transport.source_failures.lock().unwrap().extend([BOT; 3]);
    let paused = run_audit_batch(&desktop, &batch);
    let id = paused.members[0].job_id.as_deref().unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER reject_swap BEFORE INSERT ON resource_claims BEGIN SELECT RAISE(ABORT,'synthetic'); END;").unwrap();
    assert!(defer_source(&desktop, &paused, id, false).is_err());
    db.execute_batch("DROP TRIGGER reject_swap").unwrap();
    let key = format!("upload_{id}");
    store
        .set_secret(&key, Some(&json!({"creating":true})))
        .unwrap();
    assert!(defer_source(&desktop, &paused, id, false).is_err());
    store.set_secret::<Value>(&key, None).unwrap();
    let receipt = crate::publisher::ai::generation_key(&store, id, "text", "synthetic", 2).unwrap();
    assert!(defer_source(&desktop, &paused, id, false).is_err());
    assert_eq!(store.get(id).unwrap().ai_requests["text"].key, receipt);
    assert!(!store.get(id).unwrap().archived);
    assert_eq!(
        store
            .source_access(&paused)
            .unwrap()
            .unwrap()
            .pinned
            .as_deref(),
        Some(id)
    );
    assert_eq!(
        store.automation_batch().unwrap().unwrap().revision,
        paused.revision
    );
    assert_eq!(transport.source_checks.lock().unwrap().len(), 3);
}

#[test]
fn recovery_proxy_auth_stops_first_source_without_replacement_or_check_budget() {
    let (_temp, desktop, transport, batch) = source_batch(2);
    let batch = replacement_batch(&desktop, batch, &['C']);
    transport
        .source_failures
        .lock()
        .unwrap()
        .push_back("source_metadata_proxy_auth");
    let paused = run_audit_batch(&desktop, &batch);
    let pipe = paused.pipeline.unwrap();
    assert!(pipe.attempts.is_empty());
    assert!(pipe.check_seconds.is_empty());
    assert_eq!(paused.state, AutomationState::Paused);
    assert_eq!(transport.source_checks.lock().unwrap().len(), 1);
    assert!(paused.members[1].job_id.is_none());
}
