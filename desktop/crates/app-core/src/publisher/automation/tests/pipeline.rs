use super::*;
use crate::publisher::publication::{PublicationDraft, PublicationInput, PublicationProfile};

fn planned() -> AutomationBatch {
    let mut value = batch(1, 1);
    value.pipeline = Some(AutomationPipeline {
        version: 2,
        settings_fingerprint: "frozen".into(),
        attempts: Vec::new(),
        retries: BTreeMap::new(),
        retry_not_before: BTreeMap::new(),
        check_seconds: BTreeMap::new(),
        replacements: (1..=3)
            .map(|id| {
                let mut member = value.members[0].clone();
                member.id = new_id();
                member.resource = source(id);
                member
            })
            .collect(),
    });
    value.digest = digest(&value).unwrap();
    value
}

#[test]
fn continuous_budget_is_shared_by_channel_and_legacy_limit_remains_per_slot() {
    let mut value = planned();
    let slot = value.members[0].id.clone();
    value.pipeline.as_mut().unwrap().version = 3;
    value.pipeline.as_mut().unwrap().attempts = (0..98)
        .map(|id| AutomationAttempt {
            slot: slot.clone(),
            resource: format!("{id:011}"),
            job: Some(format!("job-{id}")),
            code: "source_metadata_region_restricted".into(),
            message: "合成地区限制".into(),
        })
        .collect();
    value.members[0].job_id = Some("current-job".into());
    assert!(!value.replacement_budget_exhausted(&slot));
    let mut second = value.members[0].clone();
    second.id = new_id();
    second.job_id = Some("second-job".into());
    value.members.push(second.clone());
    assert!(value.replacement_budget_exhausted(&slot));
    assert!(value.replacement_budget_exhausted(&second.id));
    value.members[1].target.channel_id = "other-channel".into();
    assert!(!value.replacement_budget_exhausted(&second.id));
    value
        .pipeline
        .as_mut()
        .unwrap()
        .check_seconds
        .insert("other-channel".into(), 600.0);
    assert!(value.replacement_budget_exhausted(&second.id));
    value.pipeline.as_mut().unwrap().version = 2;
    assert!(!value.replacement_budget_exhausted(&second.id));
    assert!(value.replacement_budget_exhausted(&slot));
}

#[test]
fn unused_slot_releases_its_claim_without_archiving_an_untried_source() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let mut value = planned();
    value.pipeline.as_mut().unwrap().version = 3;
    value.digest = digest(&value).unwrap();
    running(&ws, &value);
    assert_eq!(ws.resource_usage().unwrap().len(), 1);
    ws.release_unstarted_pipeline_member(&value.id, &value.members[0].id)
        .unwrap();
    assert!(ws.resource_usage().unwrap().is_empty());
    assert!(ws.jobs().unwrap().is_empty());
    assert_eq!(
        ws.automation_batch().unwrap().unwrap().members[0].state,
        MemberState::Released
    );
}

#[test]
fn publication_requests_outside_job_records_protect_source_recovery_and_paid_results() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let mut value = planned();
    value.pipeline.as_mut().unwrap().version = 3;
    value.digest = digest(&value).unwrap();
    running(&ws, &value);
    let job = ws.automation_job(&value.id, &value.members[0].id).unwrap();
    let pending = draft(&ws, &value.members[0]);
    ws.save_publication_request(
        &pending.id,
        &crate::publisher::publication::PublicationRequest {
            cleanup_result: None,
            prompt_version: 8,
            key: "synthetic-request".into(),
            fingerprint: pending.fingerprint.clone(),
            payload: serde_json::json!({}),
            complete: false,
            response: None,
            ..Default::default()
        },
    )
    .unwrap();
    ws.update(&job.id, |job| {
        job.publication = Some(pending.binding());
        job.state = JobState::Error;
        job.error_code = "source_metadata_region_restricted".into();
        job.message = "合成地区限制".into();
        Ok(())
    })
    .unwrap();
    ws.mutate_automation(&value.id, |batch| {
        batch.members[0].state = MemberState::Attention;
        Ok(())
    })
    .unwrap();
    let job = ws.get(&job.id).unwrap();
    assert!(job.ai_requests.is_empty());
    assert!(ws.pipeline_has_ai(&job).unwrap());
    let before_job = serde_json::to_string(&job).unwrap();
    let before_batch = serde_json::to_string(&ws.automation_batch().unwrap()).unwrap();
    let candidate = &value.pipeline.as_ref().unwrap().replacements[0];
    assert!(
        ws.replace_pipeline_member(
            &value.id,
            &value.members[0].id,
            candidate,
            draft(&ws, candidate),
            &Error::business("source_unavailable", "合成阻塞")
        )
        .is_err()
    );
    ws.finish_pipeline_resource_failure(&value.id, &value.members[0].id, &job.id, "来源已跳过")
        .unwrap();
    assert_eq!(
        before_job,
        serde_json::to_string(&ws.get(&job.id).unwrap()).unwrap()
    );
    assert_eq!(
        before_batch,
        serde_json::to_string(&ws.automation_batch().unwrap()).unwrap()
    );
}

fn draft(ws: &Workspace, candidate: &AutomationMember) -> PublicationDraft {
    ws.prepare_publication_profile(
        PublicationInput {
            theater: Default::default(),
            automation_policy: Some(1),
            material_mode: None,
            text_policy: None,
            source_keywords_approval: None,
            source_mode: None,
            source_metadata: None,
            source_id: candidate.resource.id.clone(),
            title: candidate.resource.title.clone(),
            facts: candidate.resource.description.clone(),
            genre: None,
            channel_id: candidate.target.channel_id.clone(),
            channel_name: candidate.target.channel_name.clone(),
        },
        PublicationProfile {
            template: "自己的说明".into(),
            ..Default::default()
        },
        1,
    )
    .unwrap()
}

#[test]
fn replacement_keeps_slot_old_job_and_claim_and_stops_after_two_attempts() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let value = planned();
    running(&ws, &value);
    let old = ws.automation_job(&value.id, &value.members[0].id).unwrap();
    for candidate in &value.pipeline.as_ref().unwrap().replacements[..2] {
        ws.replace_pipeline_member(
            &value.id,
            &value.members[0].id,
            candidate,
            draft(&ws, candidate),
            &Error::business("source_metadata_region_restricted", "合成地区限制"),
        )
        .unwrap();
    }
    let current = ws.automation_batch().unwrap().unwrap();
    assert_eq!(current.members.len(), 1);
    assert_eq!(current.members[0].id, value.members[0].id);
    assert_eq!(current.pipeline.as_ref().unwrap().attempts.len(), 2);
    assert!(ws.get(&old.id).unwrap().archived);
    let candidate = &value.pipeline.as_ref().unwrap().replacements[2];
    assert!(
        ws.replace_pipeline_member(
            &value.id,
            &value.members[0].id,
            candidate,
            draft(&ws, candidate),
            &Error::business("source_unavailable", "不可用")
        )
        .is_err()
    );
    assert_eq!(
        ws.automation_batch()
            .unwrap()
            .unwrap()
            .pipeline
            .unwrap()
            .attempts
            .len(),
        2
    );
    assert!(
        ws.resource_usage()
            .unwrap()
            .iter()
            .any(|usage| usage.resource_id == old.resource.as_ref().unwrap().id)
    );
}

#[test]
fn unknown_upload_prevents_replacement_and_leaves_original_record_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let value = planned();
    running(&ws, &value);
    let job = ws.automation_job(&value.id, &value.members[0].id).unwrap();
    ws.set_secret(
        &format!("upload_{}", job.id),
        Some(&serde_json::json!({"pending":true})),
    )
    .unwrap();
    let candidate = &value.pipeline.as_ref().unwrap().replacements[0];
    let before = serde_json::to_string(&ws.automation_batch().unwrap()).unwrap();
    assert!(
        ws.replace_pipeline_member(
            &value.id,
            &value.members[0].id,
            candidate,
            draft(&ws, candidate),
            &Error::business("source_unavailable", "不可用")
        )
        .is_err()
    );
    assert_eq!(
        before,
        serde_json::to_string(&ws.automation_batch().unwrap()).unwrap()
    );
    assert!(!ws.get(&job.id).unwrap().archived);
}

#[test]
fn failure_notice_is_atomic_survives_reopen_and_ignores_late_paused_results() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let value = planned();
    running(&ws, &value);
    let member = &value.members[0];
    let job = ws.automation_job(&value.id, &member.id).unwrap();
    ws.update(&job.id, |job| {
        job.state = JobState::Error;
        job.error_code = "source_metadata_region_restricted".into();
        job.message = "合成地区限制".into();
        Ok(())
    })
    .unwrap();
    ws.mutate_automation(&value.id, |batch| {
        batch.members[0].state = MemberState::Attention;
        batch.members[0].message = "合成地区限制".into();
        Ok(())
    })
    .unwrap();
    let before_job = serde_json::to_string(&ws.get(&job.id).unwrap()).unwrap();
    let before_batch = serde_json::to_string(&ws.automation_batch().unwrap()).unwrap();
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER fail_notice BEFORE UPDATE ON automation_batches BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;").unwrap();
    assert!(
        ws.finish_pipeline_resource_failure(&value.id, &member.id, &job.id, "补选次数已用完")
            .is_err()
    );
    assert_eq!(
        before_job,
        serde_json::to_string(&ws.get(&job.id).unwrap()).unwrap()
    );
    assert_eq!(
        before_batch,
        serde_json::to_string(&ws.automation_batch().unwrap()).unwrap()
    );
    db.execute_batch("DROP TRIGGER fail_notice").unwrap();
    drop(db);
    ws.finish_pipeline_resource_failure(&value.id, &member.id, &job.id, "补选次数已用完")
        .unwrap();
    drop(ws);
    let ws = store(dir.path(), false, secrets);
    assert_eq!(ws.get(&job.id).unwrap().message, "补选次数已用完");
    assert_eq!(
        ws.automation_batch().unwrap().unwrap().members[0].message,
        "补选次数已用完"
    );
    ws.mutate_automation(&value.id, |batch| {
        batch.state = AutomationState::Paused;
        Ok(())
    })
    .unwrap();
    let paused = serde_json::to_string(&ws.automation_batch().unwrap()).unwrap();
    ws.finish_pipeline_resource_failure(&value.id, &member.id, &job.id, "迟到结果")
        .unwrap();
    assert_eq!(ws.get(&job.id).unwrap().message, "补选次数已用完");
    assert_eq!(
        paused,
        serde_json::to_string(&ws.automation_batch().unwrap()).unwrap()
    );
}

#[test]
fn schema18_upgrade_backs_up_and_preserves_old_batch_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let value = batch(1, 1);
    ws.reserve_automation(&value).unwrap();
    drop(ws);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    let before: String = db
        .query_row("SELECT body FROM automation_batches", [], |row| row.get(0))
        .unwrap();
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent;").unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.pragma_update(None, "user_version", 18).unwrap();
    drop(db);
    let ws = store(dir.path(), false, secrets);
    drop(ws);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        crate::publisher::Workspace::schema_version()
    );
    assert_eq!(
        before,
        db.query_row("SELECT body FROM automation_batches", [], |row| row
            .get::<_, String>(0))
            .unwrap()
    );
    assert!(std::fs::read_dir(dir.path()).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
}

#[test]
fn network_proxy_can_be_repaired_while_the_original_models_remain_frozen() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let original = pipeline_settings(&ws).unwrap();
    ws.update_settings(|settings| {
        settings.proxy = "http://127.0.0.1:7890".into();
        Ok(())
    })
    .unwrap();
    assert_eq!(original, pipeline_settings(&ws).unwrap());
    ws.update_settings(|settings| {
        settings.text_model = "different-model".into();
        Ok(())
    })
    .unwrap();
    assert_ne!(original, pipeline_settings(&ws).unwrap());
}

#[test]
fn replacement_refreshes_duration_evidence_without_spending_a_second_selection_slot() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let mut value = planned();
    let evidence = SelectionEvidence {
        version: 1,
        policy: SelectionPolicy {
            hot_percent: 60,
            min_duration_seconds: Some(1800),
            max_duration_seconds: Some(7200),
        },
        inherited: true,
        catalog_published_at: None,
        first_ingested_at: None,
        phase: 0,
        duration_seconds: Some(2000),
        source_lane: "hot".into(),
    };
    value.algorithm = 2;
    value.selection_config = Some(AutomationConfig {
        selection_defaults: Some(evidence.policy.clone()),
        channels: vec![value.members[0].target.clone()],
    });
    value.members[0].selection = Some(evidence.clone());
    for candidate in &mut value.pipeline.as_mut().unwrap().replacements {
        candidate.selection = Some(SelectionEvidence {
            phase: 19,
            duration_seconds: Some(3600),
            ..evidence.clone()
        });
    }
    value.digest = digest(&value).unwrap();
    running(&ws, &value);
    ws.automation_job(&value.id, &value.members[0].id).unwrap();
    let before = ws.selection_cursor("channel-0", 60).unwrap();
    let candidate = &value.pipeline.as_ref().unwrap().replacements[0];
    ws.replace_pipeline_member(
        &value.id,
        &value.members[0].id,
        candidate,
        draft(&ws, candidate),
        &Error::business("source_unavailable", "合成来源不可用"),
    )
    .unwrap();
    ws.automation_job(&value.id, &value.members[0].id).unwrap();
    let current = ws.automation_batch().unwrap().unwrap();
    let actual = current.members[0].selection.as_ref().unwrap();
    assert_eq!(actual.phase, 0);
    assert_eq!(actual.duration_seconds, Some(3600));
    assert_eq!(before, ws.selection_cursor("channel-0", 60).unwrap());
}

#[test]
fn replacement_rechecks_claim_inside_transaction_and_keeps_the_slot_after_conflict() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let value = planned();
    running(&ws, &value);
    let member = &value.members[0];
    let job = ws.automation_job(&value.id, &member.id).unwrap();
    let candidates = &value.pipeline.as_ref().unwrap().replacements;
    let db = rusqlite::Connection::open(ws.root().join("workspace.sqlite3")).unwrap();
    db.execute(
        "INSERT INTO resource_claims VALUES (?1,?2,'old-batch','old-slot',NULL)",
        rusqlite::params![value.theater.as_str(), candidates[0].resource.id],
    )
    .unwrap();
    let previous = ws.automation_batch().unwrap().unwrap();
    let unavailable = Error::business("download_region_restricted", "合成地区限制");
    let collision = ws
        .replace_pipeline_member(
            &value.id,
            &member.id,
            &candidates[0],
            draft(&ws, &candidates[0]),
            &unavailable,
        )
        .unwrap_err();
    assert_eq!(collision.code, "resource_reserved");
    assert_eq!(
        ws.automation_batch().unwrap().unwrap().revision,
        previous.revision
    );
    assert!(!ws.get(&job.id).unwrap().archived);
    ws.replace_pipeline_member(
        &value.id,
        &member.id,
        &candidates[1],
        draft(&ws, &candidates[1]),
        &unavailable,
    )
    .unwrap();
    let batch = ws.automation_batch().unwrap().unwrap();
    assert_eq!(batch.members[0].resource.id, candidates[1].resource.id);
    assert_eq!(batch.pipeline.unwrap().attempts.len(), 1);
    assert!(ws.get(&job.id).unwrap().archived);
}
