use super::*;
use crate::publisher::automation::{AutomationBatch, AutomationCommand, AutomationState};

const BOT: &str = "source_metadata_bot_challenge";
const DENIED: &str = "source_metadata_access_denied";
const PRIVATE: &str = "source_metadata_source_unavailable";

fn prepare(f: &Fixture, request: &str) -> Result<AutomationBatch> {
    let reply = f.desktop.automation_command(AutomationCommand::Prepare {
        screen_sources: true,
        request: request.into(),
        scope: f.scope.clone(),
        pipeline_version: Some(3),
    })?;
    Ok(reply.automation.batch.unwrap())
}

fn no_side_effects(f: &Fixture) {
    assert!(!f.adapters.download_started.load(Ordering::SeqCst));
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        0
    );
    let state = f.desktop.snapshot().unwrap();
    assert!(state.jobs.is_empty());
    assert!(!state.automation.unwrap().preparing);
}

#[test]
fn manual_retry_before_header_preserves_task_and_does_not_probe_twice() {
    retry_before_header("source_metadata_connection_failed", "connection_failed");
}

#[test]
fn manual_download_login_recheck_after_expiry_does_not_probe_or_charge_twice() {
    retry_before_header("source_metadata_cookie_invalid", "cookie_invalid");
}

fn retry_before_header(code: &'static str, reason: &str) {
    let f = screening_fixture(1, 1);
    let job = f
        .desktop
        .automation_command(AutomationCommand::Manual {
            theater: Theater::Zh,
            request: new_id(),
            scope: f.scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: f.google.clone(),
            channel: "UC1234567890123456789012".into(),
            source_mode: None,
            material_mode: Some(MaterialMode::AiRegenerate),
        })
        .unwrap()
        .job_id
        .unwrap();
    *f.adapters.inline_failure.lock().unwrap() = Some(code);
    let download = || {
        f.desktop
            .run_job_scoped(&job, Action::Download, Some(&f.scope))
            .unwrap();
        wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
        f.store.get(&job).unwrap()
    };
    let interrupted = download();
    assert_eq!(interrupted.error_code, code, "{}", interrupted.message);
    assert!(interrupted.source_metadata.is_none() && interrupted.video_path.is_empty());
    let latest = f
        .desktop
        .execution(&f.desktop.lock().unwrap())
        .unwrap()
        .last_source_for("")
        .unwrap();
    assert_eq!((latest.stage, latest.reason), ("metadata", reason));
    if reason == "cookie_invalid" {
        assert!(interrupted.ai_requests.is_empty());
        f.desktop
            .with_download_login(&f.scope, true, |_| Ok(()))
            .unwrap();
    }
    let finished = download();
    assert_eq!(
        *f.adapters.source_login_scopes.lock().unwrap(),
        vec![Some(f.store.root().to_owned()); 2]
    );
    assert!(!finished.video_path.is_empty(), "{}", finished.message);
    assert_eq!(finished.source_metadata.unwrap().source_id, "AAAAAAAAAAA");
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 0);
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        0
    );
}

#[test]
fn expired_download_login_pauses_confirmed_batch_without_replacement_or_charge() {
    let f = screening_fixture(2, 1);
    *f.adapters.inline_failure.lock().unwrap() = Some("source_metadata_cookie_invalid");
    let batch = f
        .desktop
        .automation_command(AutomationCommand::Prepare {
            request: new_id(),
            scope: f.scope.clone(),
            pipeline_version: Some(3),
            screen_sources: false,
        })
        .unwrap()
        .automation
        .batch
        .unwrap();
    no_side_effects(&f);
    f.desktop.check_ai_channel(None).unwrap();
    f.desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id,
            revision: batch.revision,
            digest: batch.digest,
            rights: false,
            reviewed: false,
            baselines: vec![],
        })
        .unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let current = f.store.automation_batch().unwrap().unwrap();
    current.validate_pipeline().unwrap();
    assert_eq!(current.state, AutomationState::Paused);
    assert_eq!(current.members[0].resource.id, batch.members[0].resource.id);
    assert!(current.pipeline.unwrap().attempts.is_empty());
    assert_eq!(
        *f.adapters.source_login_scopes.lock().unwrap(),
        vec![Some(f.store.root().to_owned())]
    );
    assert!(!f.adapters.download_started.load(Ordering::SeqCst));
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        0
    );
    assert!(
        f.store
            .jobs()
            .unwrap()
            .iter()
            .all(|job| job.ai_requests.is_empty())
    );
}

#[test]
fn content_block_before_transfer_replaces_only_the_affected_source() {
    let f = screening_fixture(2, 1);
    *f.adapters.inline_failure.lock().unwrap() = Some("source_metadata_content_blocked");
    let batch = f
        .desktop
        .automation_command(AutomationCommand::Prepare {
            request: new_id(),
            scope: f.scope.clone(),
            pipeline_version: Some(3),
            screen_sources: false,
        })
        .unwrap()
        .automation
        .batch
        .unwrap();
    no_side_effects(&f);
    f.desktop.check_ai_channel(None).unwrap();
    f.desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id,
            revision: batch.revision,
            digest: batch.digest,
            rights: false,
            reviewed: false,
            baselines: vec![],
        })
        .unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let current = f.store.automation_batch().unwrap().unwrap();
    current.validate_pipeline().unwrap();
    let attempts = &current.pipeline.as_ref().unwrap().attempts;
    assert_eq!(attempts.len(), 1, "{}", current.message);
    assert_eq!(attempts[0].code, "source_metadata_content_blocked");
    assert_eq!(attempts[0].resource, batch.members[0].resource.id);
    assert_ne!(current.members[0].resource.id, batch.members[0].resource.id);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 0);
    assert!(f.adapters.download_started.load(Ordering::SeqCst));
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        1
    );
}

#[test]
fn wider_catalog_ranks_distinct_sources_without_more_probes_or_slots() {
    use crate::publisher::automation::planning;
    for (reverse, expected) in [(true, 520), (false, 360)] {
        let f = catalog_fixture(524, 10, reverse);
        let mut counters = (0, 0);
        let (batch, _) = planning::prepare(
            f.desktop.account.as_ref(),
            &f.store,
            &new_id(),
            &f.scope,
            &AtomicBool::new(false),
            &mut |pages, count| {
                counters = (pages, count);
                Ok(())
            },
            planning::PlanOptions {
                config: f.store.load_automation_config(true).unwrap(),
                pipeline_version: Some(3),
                recent: Default::default(),
                expand_catalog: true,
            },
        )
        .unwrap();
        assert_eq!(
            counters.1, expected,
            "pages and distinct sources {counters:?}"
        );
        assert_eq!(counters.0, if reverse { 27 } else { 36 });
        assert_eq!(batch.members.len(), 10);
        let pipeline = batch.pipeline.as_ref().unwrap();
        assert_eq!(pipeline.replacements.len(), 90);
        let selected = batch
            .members
            .iter()
            .chain(&pipeline.replacements)
            .map(|m| &m.resource.id)
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(selected.len(), 100);
        assert!(pipeline.attempts.is_empty() && pipeline.check_seconds.is_empty());
        assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 0);
        no_side_effects(&f);
    }
}

#[test]
fn catalog_only_prepare_keeps_slots_without_contacting_origin() {
    let f = screening_fixture(8, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT; 8]);
    let request = new_id();
    let command = || {
        serde_json::from_value::<AutomationCommand>(serde_json::json!({
            "kind":"prepare", "request":request, "scope":f.scope, "pipeline_version":3
        }))
        .unwrap()
    };
    let batch = f
        .desktop
        .automation_command(command())
        .unwrap()
        .automation
        .batch
        .unwrap();
    assert_eq!(batch.state, AutomationState::Preview);
    assert_eq!(batch.members.len(), 2);
    assert!(batch.pipeline.as_ref().unwrap().attempts.is_empty());
    assert_eq!(
        f.desktop
            .automation_command(command())
            .unwrap()
            .automation
            .batch
            .unwrap()
            .id,
        batch.id
    );
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 0);
    assert!(f.adapters.screening_calls.lock().unwrap().is_empty());
    assert_eq!(f.store.resource_usage().unwrap().len(), 2);
    no_side_effects(&f);
}

#[test]
fn screening_challenges_and_single_items_are_replaced_before_preview() {
    let f = screening_fixture(8, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, PRIVATE, "", DENIED, ""]);
    let request = new_id();
    let batch = prepare(&f, &request).unwrap();
    assert_eq!(batch.state, AutomationState::Preview);
    assert_eq!(batch.members.len(), 2);
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 5);
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        5
    );
    assert_eq!(batch.members[0].resource.id, calls[2]);
    assert_eq!(batch.members[1].resource.id, calls[4]);
    assert!(
        batch
            .warnings
            .iter()
            .any(|s| s.contains("人机验证 1 条") && s.contains("拒绝访问 1 条"))
    );
    batch.validate_pipeline().unwrap();
    let stored = f.store.automation_batch().unwrap().unwrap();
    let pipe = stored.pipeline.unwrap();
    assert_eq!(pipe.replacements.len(), 3);
    assert!(
        pipe.replacements
            .iter()
            .all(|m| !calls.contains(&m.resource.id))
    );
    assert_eq!(prepare(&f, &request).unwrap().id, batch.id);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 5);
    assert_eq!(f.store.resource_usage().unwrap().len(), 2);
    no_side_effects(&f);
}

#[test]
fn screening_fills_ten_slots_after_ten_challenges_without_rechecking_skipped_sources() {
    let f = screening_fixture(20, 10);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT; 10]);
    let request = new_id();
    let batch = prepare(&f, &request).unwrap();
    assert_eq!(batch.state, AutomationState::Preview);
    assert_eq!(batch.members.len(), 10);
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 20);
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        20
    );
    for (i, m) in batch.members.iter().enumerate() {
        assert_eq!(m.resource.id, calls[10 + i]);
    }
    assert!(batch.warnings[0].contains("人机验证 10 条"));
    assert!(batch.message.contains("缺额0"));
    let pipeline = batch.pipeline.as_ref().unwrap();
    assert!(pipeline.replacements.is_empty());
    assert_eq!(prepare(&f, &request).unwrap().id, batch.id);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 20);
    assert_eq!(f.store.resource_usage().unwrap().len(), 10);
    batch.validate_pipeline().unwrap();
    no_side_effects(&f);
}

#[test]
fn screening_keeps_passes_on_both_sides_of_blocked_run_when_pool_runs_out() {
    let f = screening_fixture(8, 4);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend(["", BOT, DENIED, BOT, PRIVATE, "", DENIED, BOT]);
    let batch = prepare(&f, &new_id()).unwrap();
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 8);
    assert_eq!(batch.members.len(), 2);
    assert_eq!(batch.members[0].resource.id, calls[0]);
    assert_eq!(batch.members[1].resource.id, calls[5]);
    assert_eq!(batch.members[1].selection.as_ref().unwrap().phase, 1);
    assert!(batch.message.contains("缺额2"));
    assert!(batch.warnings[0].contains("跳过 6 条"));
    assert!(batch.warnings[0].contains("人机验证 3 条"));
    assert!(batch.warnings[0].contains("拒绝访问 2 条"));
    assert!(batch.pipeline.as_ref().unwrap().replacements.is_empty());
    assert_eq!(f.store.resource_usage().unwrap().len(), 2);
    batch.validate_pipeline().unwrap();
    no_side_effects(&f);
}

#[test]
fn screening_exhausts_blocked_pool_once_without_claims_and_allows_new_preparation() {
    let f = screening_fixture(7, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, DENIED, BOT, BOT, BOT, DENIED, DENIED]);
    let err = prepare(&f, &new_id()).unwrap_err();
    assert!(
        err.message.contains("人机验证 4 条") && err.message.contains("拒绝访问 3 条"),
        "{}",
        err.message
    );
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 7);
    assert!(f.store.automation_batch().unwrap().is_none());
    assert!(f.store.resource_usage().unwrap().is_empty());
    no_side_effects(&f);
    let retry = prepare(&f, &new_id()).unwrap();
    assert_eq!(retry.members.len(), 2);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 9);
}

#[test]
fn screening_stops_at_shared_fault_even_after_challenges() {
    let f = screening_fixture(9, 2);
    let limited = "source_metadata_rate_limited";
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend(["", BOT, BOT, DENIED, limited, ""]);
    assert_eq!(prepare(&f, &new_id()).unwrap_err().code, limited);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 5);
    assert!(f.store.automation_batch().unwrap().is_none());
    assert!(f.store.resource_usage().unwrap().is_empty());
    no_side_effects(&f);
}

#[test]
fn screening_shared_fault_does_not_consume_reserves_or_create_drafts() {
    let f = screening_fixture(6, 2);
    for code in [
        "source_metadata_proxy_auth",
        "source_metadata_rate_limited",
        "source_metadata_connection_timeout",
        "source_metadata_cookie_invalid",
        "source_metadata_origin_required",
    ] {
        f.adapters.screening_results.lock().unwrap().push_back(code);
        let before = f.adapters.metadata_probes.load(Ordering::SeqCst);
        assert_eq!(prepare(&f, &new_id()).unwrap_err().code, code);
        assert_eq!(
            f.adapters.metadata_probes.load(Ordering::SeqCst),
            before + 1
        );
        assert!(f.store.resource_usage().unwrap().is_empty());
    }
    no_side_effects(&f);
}

#[test]
fn screening_no_reserves_keeps_only_verified_members_and_reports_shortfall() {
    let f = screening_fixture(2, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, ""]);
    let batch = prepare(&f, &new_id()).unwrap();
    assert_eq!(batch.requested, 2);
    assert_eq!(batch.members.len(), 1);
    assert_eq!(
        batch.members[0].resource.id,
        f.adapters.screening_calls.lock().unwrap()[1]
    );
    assert!(batch.message.contains("缺额1"));
    assert_eq!(batch.members[0].selection.as_ref().unwrap().phase, 0);
    no_side_effects(&f);
}

#[test]
fn screening_exhausted_pool_never_opens_empty_confirmation() {
    let f = screening_fixture(2, 1);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, PRIVATE]);
    let err = prepare(&f, &new_id()).unwrap_err();
    assert!(err.message.contains("人机验证"));
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 2);
    assert!(f.store.automation_batch().unwrap().is_none());
    no_side_effects(&f);
}

#[test]
fn screening_cancel_interrupts_probe_without_leaving_a_preview() {
    use crate::publisher::automation::PreparationStage;
    let f = screening_fixture(4, 2);
    let id = new_id();
    f.adapters.hold_screening.store(true, Ordering::SeqCst);
    std::thread::scope(|s| {
        let worker = s.spawn(|| prepare(&f, &id));
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while f.adapters.metadata_probes.load(Ordering::SeqCst) == 0
            && std::time::Instant::now() < end
        {
            std::thread::sleep(Duration::from_millis(4));
        }
        let progress = f
            .desktop
            .automation_command(AutomationCommand::PreparationProgress {
                request: id.clone(),
                scope: f.scope.clone(),
            });
        let busy = f
            .desktop
            .with_download_login(&f.scope, true, |_| -> Result<()> {
                panic!("login change must be rejected while preparing a batch")
            });
        let cancel = f
            .desktop
            .automation_command(AutomationCommand::CancelPreparation {
                request: id.clone(),
            });
        assert_eq!(busy.unwrap_err().code, "workspace_busy");
        assert_eq!(*f.adapters.source_login_scopes.lock().unwrap(), vec![None]);
        f.adapters.hold_screening.store(false, Ordering::SeqCst);
        cancel.unwrap();
        assert_eq!(worker.join().unwrap().unwrap_err().code, "cancelled");
        let p = progress.unwrap().preparation_progress.unwrap();
        assert_eq!(p.stage, PreparationStage::SourceCheck);
        assert_eq!(p.total, Some(2));
        assert_eq!(p.processed, 0);
        assert_eq!(p.screening.unwrap().skipped, 0);
    });
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 1);
    assert!(f.store.automation_batch().unwrap().is_none());
    assert!(f.store.resource_usage().unwrap().is_empty());
    no_side_effects(&f);
}

#[test]
fn login_changes_require_current_session_and_invalidate_anonymous_observations() {
    let f = screening_fixture(1, 1);
    let probe = || {
        f.desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &new_id(),
                "AAAAAAAAAAA",
                false,
                |_, _| "ok",
            )
            .unwrap()
            .cached
    };
    assert!(!probe());
    assert!(probe());
    assert!(
        f.desktop
            .with_download_login("stale", true, |_| -> Result<()> { panic!("stale") })
            .is_err()
    );
    f.desktop
        .with_download_login(&f.scope, false, |root| {
            assert_eq!(root, f.store.root());
            Ok(())
        })
        .unwrap();
    assert!(probe());
    f.desktop
        .with_download_login(&f.scope, true, |_| Ok(()))
        .unwrap();
    assert!(!probe());
    assert_eq!(
        *f.adapters.source_login_scopes.lock().unwrap(),
        vec![None, None]
    );
    f.desktop.source_network_context(&f.scope).unwrap();
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 2);
}

#[test]
fn catalog_only_confirm_checks_known_identity_but_not_a_cached_challenge() {
    for drift in [true, false] {
        let f = screening_fixture(1, 1);
        f.adapters
            .change_after_screening
            .store(drift, Ordering::SeqCst);
        if !drift {
            f.adapters.screening_results.lock().unwrap().push_back(BOT);
        }
        let probe = f
            .desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &new_id(),
                "AAAAAAAAAAA",
                false,
                |_, _| "ok",
            )
            .unwrap();
        assert_eq!(
            probe.source,
            Some(if drift { "ok" } else { "bot_challenge" })
        );
        let batch = f
            .desktop
            .automation_command(AutomationCommand::Prepare {
                request: new_id(),
                scope: f.scope.clone(),
                pipeline_version: Some(3),
                screen_sources: false,
            })
            .unwrap()
            .automation
            .batch
            .unwrap();
        assert_eq!(batch.members.len(), 1);
        f.desktop.check_ai_channel(None).unwrap();
        f.desktop
            .automation_command(AutomationCommand::Confirm {
                id: batch.id,
                revision: batch.revision,
                digest: batch.digest,
                rights: false,
                reviewed: false,
                baselines: vec![],
            })
            .unwrap();
        wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
        assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 1);
        assert_eq!(f.adapters.download_started.load(Ordering::SeqCst), !drift);
        // Catalog probe stays anonymous. Only the confirmed job receives a scope.
        assert_eq!(
            *f.adapters.source_login_scopes.lock().unwrap(),
            vec![None, Some(f.store.root().to_owned())]
        );
        if drift {
            assert_eq!(
                f.adapters.managed_generation_posts.load(Ordering::SeqCst),
                0
            );
            let current = f.store.automation_batch().unwrap().unwrap();
            assert_eq!(
                current.pipeline.unwrap().attempts[0].code,
                "source_metadata_changed"
            );
        }
    }
}

#[test]
fn screening_header_drift_stops_before_transfer_or_billing() {
    let f = screening_fixture(1, 1);
    f.adapters
        .change_after_screening
        .store(true, Ordering::SeqCst);
    let batch = prepare(&f, &new_id()).unwrap();
    assert!(
        !serde_json::to_string(&batch)
            .unwrap()
            .contains("筛选时的标题")
    );
    f.desktop.check_ai_channel(None).unwrap();
    f.desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id,
            revision: batch.revision,
            digest: batch.digest,
            rights: false,
            reviewed: false,
            baselines: vec![],
        })
        .unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 1);
    assert!(!f.adapters.download_started.load(Ordering::SeqCst));
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        0
    );
    let current = f.store.automation_batch().unwrap().unwrap();
    let pipe = current.pipeline.unwrap();
    assert_eq!(pipe.attempts[0].code, "source_metadata_changed");
}

#[test]
fn screening_rounds_continue_with_distinct_candidates_and_keep_early_passes() {
    let f = screening_fixture(180, 4);
    let mut results = vec![PRIVATE; 106];
    for index in [0, 49, 102, 105] {
        results[index] = "";
    }
    f.adapters.screening_results.lock().unwrap().extend(results);
    let batch = prepare(&f, &new_id()).unwrap();
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 106);
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        106
    );
    assert_eq!(batch.members.len(), 4);
    for (m, index) in batch.members.iter().zip([0, 49, 102, 105]) {
        assert_eq!(m.resource.id, calls[index]);
    }
    assert!(batch.message.contains("第 3 轮"));
    let stored = f.store.automation_batch().unwrap().unwrap();
    stored.validate_pipeline().unwrap();
    let pool = stored.pipeline.unwrap().replacements;
    assert!(!pool.is_empty());
    assert!(pool.iter().all(|m| !calls.contains(&m.resource.id)));
    assert_eq!(f.store.resource_usage().unwrap().len(), 4);
    no_side_effects(&f);
}

#[test]
fn screening_rounds_widespread_restriction_stops_without_trying_every_video() {
    let f = screening_fixture(160, 10);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, DENIED].repeat(80));
    let err = prepare(&f, &new_id()).unwrap_err();
    assert!(
        err.message.contains("连续 100 条")
            && err.message.contains("人机验证 50 条")
            && err.message.contains("拒绝访问 50 条"),
        "{}",
        err.message
    );
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 100);
    assert!(f.store.automation_batch().unwrap().is_none());
    assert!(f.store.resource_usage().unwrap().is_empty());
    no_side_effects(&f);
}

#[test]
fn screening_rounds_real_distribution_keeps_four_and_replaces_failed_transfer() {
    let f = screening_fixture(160, 10);
    let mut results = vec![BOT; 100];
    for index in [19, 31, 63, 68] {
        results[index] = "";
    }
    results[1] = PRIVATE;
    results[2] = "source_metadata_region_restricted";
    results[3] = "source_metadata_region_restricted";
    f.adapters.screening_results.lock().unwrap().extend(results);
    let batch = prepare(&f, &new_id()).unwrap();
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 106);
    assert_eq!(batch.members.len(), 10);
    for (m, index) in batch
        .members
        .iter()
        .zip([19, 31, 63, 68, 100, 101, 102, 103, 104, 105])
    {
        assert_eq!(m.resource.id, calls[index]);
    }
    assert!(batch.message.contains("人机验证 93 条"));
    assert!(batch.warnings.iter().any(|s| s.contains("90%")));
    assert!(!batch.warnings.iter().any(|s| s.contains("已停止预检")));
    let stored = f.store.automation_batch().unwrap().unwrap();
    let pool = stored.pipeline.unwrap().replacements;
    assert!(!pool.is_empty());
    assert!(pool.iter().all(|m| !calls.contains(&m.resource.id)));
    no_side_effects(&f);
    f.adapters
        .challenge_first_transfer
        .store(true, Ordering::SeqCst);
    f.desktop.check_ai_channel(None).unwrap();
    f.desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id,
            revision: batch.revision,
            digest: batch.digest,
            rights: false,
            reviewed: false,
            baselines: vec![],
        })
        .unwrap();
    // Wait for all ten synthetic text decisions, without building workspace
    // snapshots in a tight loop while the worker is saving the replacement.
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    let current = loop {
        let saved = f.store.automation_batch().unwrap().unwrap();
        if saved.state != AutomationState::Running {
            break saved;
        }
        assert!(std::time::Instant::now() < deadline, "{}", saved.message);
        std::thread::sleep(Duration::from_millis(40));
    };
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    assert_eq!(
        current.state,
        AutomationState::Attention,
        "{}",
        current.message
    );
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        10
    );
    current.validate_pipeline().unwrap();
    let attempts = &current.pipeline.as_ref().unwrap().attempts;
    assert_eq!(attempts.len(), 1);
    assert_eq!(attempts[0].code, "download_bot_challenge");
    assert_eq!(attempts[0].resource, batch.members[0].resource.id);
    assert!(
        pool.iter()
            .any(|m| m.resource.id == current.members[0].resource.id)
    );
    assert!(current.members[0].job_id.is_some());
    assert_eq!(current.members[1].resource.id, batch.members[1].resource.id);
}

#[test]
fn screening_rounds_does_not_drop_last_untested_source_on_protective_stop() {
    let f = screening_fixture(103, 10);
    let mut results = vec![BOT; 102];
    results[..2].fill("");
    f.adapters.screening_results.lock().unwrap().extend(results);
    let preview = prepare(&f, &new_id()).unwrap();
    assert_eq!(preview.members.len(), 2);
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 102);
    assert!(preview.warnings.iter().any(|s| s.contains("连续 100 条")));
    let stored = f.store.automation_batch().unwrap().unwrap();
    stored.validate_pipeline().unwrap();
    let pool = stored.pipeline.unwrap().replacements;
    assert_eq!(pool.len(), 1);
    assert!(!calls.contains(&pool[0].resource.id));
    assert!(!preview.members.iter().any(|m| m.id == pool[0].id));
    no_side_effects(&f);
}

#[test]
fn screening_rounds_access_recovers_and_ordinary_failures_do_not_count_as_shared() {
    let f = screening_fixture(240, 3);
    let mut results = vec![PRIVATE; 207];
    results[..45].fill(BOT);
    results[50..94].fill(DENIED);
    results[100..145].fill(BOT);
    for index in [46, 202, 206] {
        results[index] = "";
    }
    f.adapters.screening_results.lock().unwrap().extend(results);
    let batch = prepare(&f, &new_id()).unwrap();
    assert_eq!(batch.members.len(), 3);
    assert_eq!(batch.requested, 3);
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 207);
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        207
    );
    let stored = f.store.automation_batch().unwrap().unwrap();
    let pool = stored.pipeline.unwrap().replacements;
    assert_eq!(pool.len(), 33);
    assert!(pool.iter().all(|m| !calls.contains(&m.resource.id)));
    no_side_effects(&f);
}

#[test]
fn screening_rounds_four_percent_can_fill_ten_slots_across_five_rounds() {
    let f = screening_fixture(270, 10);
    let mut results = vec![BOT; 250];
    for i in (24..250).step_by(25) {
        results[i] = "";
    }
    f.adapters.screening_results.lock().unwrap().extend(results);
    let batch = prepare(&f, &new_id()).unwrap();
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 250);
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        250
    );
    assert_eq!(batch.members.len(), 10);
    assert!(batch.message.contains("第 5 轮"));
    for (member, i) in batch.members.iter().zip((24..250).step_by(25)) {
        assert_eq!(member.resource.id, calls[i]);
    }
    let saved = f.store.automation_batch().unwrap().unwrap();
    let pipeline = saved.pipeline.as_ref().unwrap();
    assert_eq!(pipeline.replacements.len(), 20);
    assert!(pipeline.check_seconds.is_empty());
    assert!(
        pipeline
            .replacements
            .iter()
            .all(|m| !calls.contains(&m.resource.id))
    );
    no_side_effects(&f);
}

#[test]
fn screening_rounds_reset_streak_on_item_failure_and_success_at_99() {
    let f = screening_fixture(320, 2);
    let mut results = vec![DENIED; 300];
    results[99] = PRIVATE;
    results[199] = "";
    results[299] = "";
    f.adapters.screening_results.lock().unwrap().extend(results);
    let preview = prepare(&f, &new_id()).unwrap();
    assert_eq!(preview.members.len(), 2);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 300);
    assert!(preview.message.contains("拒绝访问 297 条"));
    no_side_effects(&f);
}

#[test]
fn screening_rounds_preview_time_starts_when_the_list_is_ready() {
    let f = screening_fixture(2, 1);
    f.adapters.hold_screening.store(true, Ordering::SeqCst);
    let (now, preview) = std::thread::scope(|s| {
        let worker = s.spawn(|| prepare(&f, &new_id()));
        let end = std::time::Instant::now() + Duration::from_secs(10);
        while f.adapters.metadata_probes.load(Ordering::SeqCst) == 0
            && std::time::Instant::now() < end
        {
            std::thread::sleep(Duration::from_millis(5));
        }
        let now = f.store.resource_time().unwrap().unwrap() + 1799.0;
        f.store.set_resource_clock(now).unwrap();
        f.adapters.hold_screening.store(false, Ordering::SeqCst);
        (now, worker.join().unwrap().unwrap())
    });
    assert!(preview.created_at < now - 1790.0);
    assert!((now + 1799.0..now + 1810.0).contains(&preview.expires_at));
    assert_eq!(
        preview.expires_at,
        f.store.automation_batch().unwrap().unwrap().expires_at
    );
    no_side_effects(&f);
}

const PROBE_TIMEOUT: &str = "source_metadata_timeout";

#[test]
fn screening_latency_timeout_keeps_passes_and_does_not_invent_a_bot() {
    let f = screening_fixture(12, 3);
    f.adapters.screening_results.lock().unwrap().extend([
        "",
        BOT,
        PROBE_TIMEOUT,
        PROBE_TIMEOUT,
        "",
        DENIED,
        "",
    ]);
    let batch = prepare(&f, &new_id()).unwrap();
    let calls = f.adapters.screening_calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 7);
    assert_eq!(
        *f.adapters.probe_limits.lock().unwrap(),
        [15, 15, 15, 15, 15, 15, 15].map(|n| Some(Duration::from_secs(n)))
    );
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        7
    );
    assert_eq!(
        batch
            .members
            .iter()
            .map(|m| &m.resource.id)
            .collect::<Vec<_>>(),
        [&calls[0], &calls[4], &calls[6]]
    );
    assert!(batch.message.contains("人机验证 1 条"));
    assert!(batch.message.contains("拒绝访问 1 条"));
    assert!(batch.message.contains("超时 2 条"));
    assert_eq!(f.store.resource_usage().unwrap().len(), 3);
    assert!(batch.pipeline.as_ref().unwrap().replacements.is_empty());
    assert_eq!(
        f.store
            .automation_batch()
            .unwrap()
            .unwrap()
            .pipeline
            .unwrap()
            .replacements
            .len(),
        5
    );
    batch.validate_pipeline().unwrap();
    no_side_effects(&f);
}

#[test]
fn screening_latency_silent_network_preserves_partial_and_untried_without_fake_blocks() {
    let f = screening_fixture(20, 4);
    let mut outcomes = vec![""];
    outcomes.extend([PROBE_TIMEOUT; 19]);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend(outcomes);
    let batch = prepare(&f, &new_id()).unwrap();
    assert_eq!(batch.members.len(), 1);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 6);
    assert_eq!(
        *f.adapters.probe_limits.lock().unwrap(),
        [15, 15, 15, 15, 15, 60].map(|n| Some(Duration::from_secs(n)))
    );
    assert!(batch.message.contains("超时 5 条"));
    assert!(batch.message.contains("人机验证 0 条"));
    assert!(batch.warnings.iter().any(|s| s.contains("未收到有效响应")));
    let calls = f.adapters.screening_calls.lock().unwrap();
    assert!(batch.pipeline.as_ref().unwrap().replacements.is_empty());
    let stored = f.store.automation_batch().unwrap().unwrap();
    let reserves = &stored.pipeline.as_ref().unwrap().replacements;
    assert_eq!(reserves.len(), 14);
    assert!(reserves.iter().all(|m| !calls.contains(&m.resource.id)));
    batch.validate_pipeline().unwrap();
    no_side_effects(&f);
}

#[test]
fn screening_latency_all_silent_creates_no_preview_and_next_request_can_recover() {
    let f = screening_fixture(18, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([PROBE_TIMEOUT; 5]);
    let error = prepare(&f, &new_id()).unwrap_err();
    assert!(
        error.message.contains("未收到有效响应"),
        "{}",
        error.message
    );
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 5);
    assert!(f.store.resource_usage().unwrap().is_empty());
    assert!(f.store.automation_batch().unwrap().is_none());
    no_side_effects(&f);
    assert_eq!(prepare(&f, &new_id()).unwrap().members.len(), 2);
}

#[test]
fn screening_latency_prefers_untried_from_next_page_over_recent_blocks() {
    let f = screening_fixture(110, 10);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, DENIED].repeat(50));
    let error = prepare(&f, &new_id()).unwrap_err();
    assert!(error.message.contains("连续 100 条"));
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 100);
    let batch = prepare(&f, &new_id()).unwrap();
    let calls = f.adapters.screening_calls.lock().unwrap();
    assert_eq!(calls.len(), 110);
    assert_eq!(
        calls
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len(),
        110
    );
    assert_eq!(batch.members.len(), 10);
    assert_eq!(f.store.resource_usage().unwrap().len(), 10);
    batch.validate_pipeline().unwrap();
    no_side_effects(&f);
}

#[test]
fn screening_latency_only_the_last_real_candidate_gets_the_full_fallback() {
    let f = screening_fixture(3, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([PROBE_TIMEOUT, PROBE_TIMEOUT, ""]);
    let batch = prepare(&f, &new_id()).unwrap();
    assert_eq!(
        *f.adapters.probe_limits.lock().unwrap(),
        [15, 15, 60].map(|n| Some(Duration::from_secs(n)))
    );
    assert_eq!(batch.members.len(), 1);
    assert_eq!(batch.members[0].selection.as_ref().unwrap().phase, 0);
    assert_eq!(
        batch.members[0].resource.id,
        f.adapters.screening_calls.lock().unwrap()[2]
    );
    no_side_effects(&f);
}

#[test]
fn screening_latency_network_error_after_local_timeouts_still_stops_immediately() {
    let f = screening_fixture(18, 2);
    f.adapters.screening_results.lock().unwrap().extend([
        PROBE_TIMEOUT,
        PROBE_TIMEOUT,
        "source_metadata_connection_timeout",
        "",
    ]);
    let error = prepare(&f, &new_id()).unwrap_err();
    assert_eq!(error.code, "source_metadata_connection_timeout");
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 3);
    assert!(f.store.resource_usage().unwrap().is_empty());
    assert!(f.store.automation_batch().unwrap().is_none());
    no_side_effects(&f);
}

#[test]
fn source_network_report_is_read_only_and_isolated_by_session_and_proxy() {
    let f = screening_fixture(3, 1);
    let current = || f.desktop.source_network_context(&f.scope).unwrap();
    assert!(f.desktop.source_network_context("wrong-session").is_err());
    assert!(current().latest.is_none());
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT; 3]);
    assert!(prepare(&f, &new_id()).is_err());
    let sample = current().latest.unwrap();
    assert_eq!(sample.stage, "preflight");
    assert_eq!(sample.reason, "bot_challenge");
    assert!(sample.at > 0.0);
    let json = serde_json::to_string(&current()).unwrap();
    assert!(!json.contains(&f.scope));
    for id in f.adapters.screening_calls.lock().unwrap().iter() {
        assert!(!json.contains(id));
    }
    f.store
        .update_settings(|s| {
            s.proxy = "http://127.0.0.1:8118".into();
            Ok(())
        })
        .unwrap();
    let context = current();
    assert!(context.latest.is_none());
    assert_eq!(context.proxy, "http://127.0.0.1:8118");
    assert!(
        !serde_json::to_string(&context)
            .unwrap()
            .contains("127.0.0.1")
    );
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 3);
    assert!(f.store.resource_usage().unwrap().is_empty());
    no_side_effects(&f);
}

#[test]
fn source_network_report_distinguishes_local_timeout_from_human_verification() {
    let f = screening_fixture(2, 1);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend([BOT, PROBE_TIMEOUT]);
    assert!(prepare(&f, &new_id()).is_err());
    assert_eq!(
        f.desktop
            .source_network_context(&f.scope)
            .unwrap()
            .latest
            .unwrap()
            .reason,
        "timeout"
    );
    no_side_effects(&f);
}

#[test]
fn catalog_probe_checks_one_visible_source_without_touching_real_work() {
    let f = screening_fixture(3, 1);
    let probe = |site| {
        f.desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &new_id(),
                "T0000000001",
                true,
                |_, _| site,
            )
            .unwrap()
    };
    let offline = probe("connection");
    assert_eq!(offline.youtube, "connection");
    assert_eq!(offline.source, None);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 0);
    f.adapters.screening_results.lock().unwrap().extend([
        BOT,
        "source_metadata_connection_timeout",
        "",
        DENIED,
    ]);
    for expected in ["bot_challenge", "connection_timeout", "ok", "access_denied"] {
        let reply = probe("ok");
        assert_eq!(reply.source, Some(expected));
        assert_eq!(reply.youtube, "ok");
        assert!(
            !serde_json::to_string(&reply)
                .unwrap()
                .contains("T0000000001")
        );
    }
    assert_eq!(
        *f.adapters.screening_calls.lock().unwrap(),
        vec!["T0000000001"; 4]
    );
    assert_eq!(
        *f.adapters.probe_limits.lock().unwrap(),
        vec![Some(Duration::from_secs(15)); 4]
    );
    assert!(
        f.desktop
            .source_network_context(&f.scope)
            .unwrap()
            .latest
            .is_none()
    );
    assert!(f.store.resource_usage().unwrap().is_empty());
    assert!(f.store.automation_batch().unwrap().is_none());
    no_side_effects(&f);
}

#[test]
fn catalog_probe_rejects_stale_invisible_cancelled_and_changed_proxy() {
    let f = screening_fixture(2, 1);
    let request = new_id();
    for (scope, id, expected) in [
        ("stale", "T0000000001", "resource_scope"),
        (&*f.scope, "T0000000099", "resource_not_found"),
        (&*f.scope, "https://example.test/", "resource_input"),
    ] {
        let error = f
            .desktop
            .probe_catalog_source(scope, Theater::Zh, &request, id, false, |_, _| {
                panic!("unverified source")
            })
            .err()
            .unwrap();
        assert_eq!(error.code, expected);
    }
    f.desktop.resource_cancel(&request).unwrap();
    assert!(
        f.desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &request,
                "T0000000001",
                false,
                |_, _| panic!("cancelled")
            )
            .is_err()
    );
    let result = f.desktop.probe_catalog_source(
        &f.scope,
        Theater::Zh,
        &new_id(),
        "T0000000001",
        false,
        |_, _| {
            f.store
                .update_settings(|s| {
                    s.proxy = "http://127.0.0.1:8081".into();
                    Ok(())
                })
                .unwrap();
            "ok"
        },
    );
    assert!(result.is_err());
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 0);
    no_side_effects(&f);
}

#[test]
fn catalog_probe_navigation_cancels_running_metadata() {
    let f = screening_fixture(2, 1);
    let id = new_id();
    f.adapters.hold_screening.store(true, Ordering::SeqCst);
    std::thread::scope(|s| {
        let worker = s.spawn(|| {
            f.desktop.probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &id,
                "T0000000001",
                false,
                |_, _| "ok",
            )
        });
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while f.adapters.metadata_probes.load(Ordering::SeqCst) == 0
            && std::time::Instant::now() < end
        {
            std::thread::sleep(Duration::from_millis(4));
        }
        let cancel = f.desktop.resource_cancel(&id);
        while !worker.is_finished() && std::time::Instant::now() < end {
            std::thread::sleep(Duration::from_millis(4));
        }
        let stopped = worker.is_finished();
        f.adapters.hold_screening.store(false, Ordering::SeqCst);
        cancel.unwrap();
        assert_eq!(
            worker.join().unwrap().err().unwrap().code,
            "resource_cancelled"
        );
        assert!(stopped);
    });
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 1);
    no_side_effects(&f);
}

#[test]
fn source_reuse_page_and_preparation() {
    let f = screening_fixture(2, 2);
    let probe = |site| {
        f.desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &new_id(),
                "T0000000001",
                false,
                |_, _| site,
            )
            .unwrap()
    };
    assert_eq!(probe("ok").source, Some("ok"));
    assert_eq!(probe("ok").source, Some("ok"));
    let batch = prepare(&f, &new_id()).unwrap();
    assert_eq!(batch.members.len(), 2);
    assert!(batch.message.contains("复用近期检测 1 条"));
    assert!(probe("ok").cached);
    assert_eq!(probe("connection").source, None);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 2);
    no_side_effects(&f);
}

#[test]
fn source_reuse_challenge_but_never_timeout() {
    let f = screening_fixture(2, 2);
    f.adapters
        .screening_results
        .lock()
        .unwrap()
        .extend(["source_metadata_connection_timeout", BOT]);
    let probe = || {
        f.desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &new_id(),
                "T0000000001",
                false,
                |_, _| "ok",
            )
            .unwrap()
    };
    assert_eq!(probe().source, Some("connection_timeout"));
    assert_eq!(probe().source, Some("bot_challenge"));
    assert_eq!(probe().source, Some("bot_challenge"));
    let batch = prepare(&f, &new_id()).unwrap();
    assert_eq!(batch.members.len(), 1);
    assert_ne!(batch.members[0].resource.id, "T0000000001");
    assert!(batch.message.contains("上次人机验证 1 条"));
    assert!(batch.message.contains("人机验证 0 条"));
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 3);
    no_side_effects(&f);
}

#[test]
fn source_reuse_manual_compares_live_header_and_never_blocks_retry_on_old_challenge() {
    for drift in [true, false] {
        let f = screening_fixture(1, 1);
        f.adapters
            .change_after_screening
            .store(drift, Ordering::SeqCst);
        if !drift {
            f.adapters.screening_results.lock().unwrap().push_back(BOT);
        }
        let probe = || {
            f.desktop
                .probe_catalog_source(
                    &f.scope,
                    Theater::Zh,
                    &new_id(),
                    "AAAAAAAAAAA",
                    false,
                    |_, _| "ok",
                )
                .unwrap()
        };
        assert_eq!(
            probe().source,
            Some(if drift { "ok" } else { "bot_challenge" })
        );
        let target = f.store.automation_config().unwrap().channels[0].clone();
        let id = f
            .desktop
            .automation_command(AutomationCommand::Manual {
                theater: Theater::Zh,
                material_mode: None,
                request: new_id(),
                scope: f.scope.clone(),
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id,
                channel: target.channel_id,
                source_mode: None,
            })
            .unwrap()
            .job_id
            .unwrap();
        f.desktop
            .run_job_scoped(&id, Action::Download, Some(&f.scope))
            .unwrap();
        wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
        let job = f.store.get(&id).unwrap();
        assert_eq!(
            job.error_code,
            if drift { "source_metadata_changed" } else { "" },
            "{}",
            job.message
        );
        assert_eq!(f.adapters.download_started.load(Ordering::SeqCst), !drift);
        assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 1);
        assert_eq!(
            f.adapters.managed_generation_posts.load(Ordering::SeqCst),
            0
        );
        let next = probe();
        assert_eq!(next.cached, !drift);
        assert_eq!(next.source, Some("ok"));
    }
}

#[test]
fn source_reuse_refresh_replaces_old_challenge_and_failure_removes_success() {
    let f = screening_fixture(1, 1);
    let probe = |refresh| {
        f.desktop
            .probe_catalog_source(
                &f.scope,
                Theater::Zh,
                &new_id(),
                "AAAAAAAAAAA",
                refresh,
                |_, _| "ok",
            )
            .unwrap()
    };
    f.adapters.screening_results.lock().unwrap().extend([
        BOT,
        "",
        "source_metadata_dns_failed",
        "",
    ]);
    assert_eq!(probe(false).source, Some("bot_challenge"));
    assert!(probe(false).cached);
    assert_eq!(probe(true).source, Some("ok"));
    assert!(probe(false).cached);
    assert_eq!(probe(true).source, Some("dns_failed"));
    assert!(!probe(false).cached);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 4);
}
