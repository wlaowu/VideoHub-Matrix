use super::*;

#[test]
fn ended_retry_is_atomic_rejects_released_members_and_preserves_end_on_restart() {
    let directory = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let workspace = store(directory.path(), false, secrets.clone());
    let planned = batch(2, 10);
    workspace.reserve_automation(&planned).unwrap();
    workspace
        .mutate_automation(&planned.id, |batch| {
            batch.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let job = workspace
        .automation_job(&planned.id, &planned.members[0].id)
        .unwrap();
    workspace
        .update(&job.id, |job| {
            job.state = JobState::Error;
            Ok(())
        })
        .unwrap();
    workspace
        .mutate_automation(&planned.id, |batch| {
            batch.state = AutomationState::Paused;
            Ok(())
        })
        .unwrap();
    workspace.end_automation(&planned.id).unwrap();
    let ended = workspace.automation_batch().unwrap().unwrap();
    let ids: Vec<_> = ended
        .members
        .iter()
        .map(|member| member.id.clone())
        .collect();
    assert!(
        workspace
            .retry_automation_members(&ended.id, ended.revision, &ids, "scope")
            .is_err()
    );
    assert_eq!(
        workspace.automation_batch().unwrap().unwrap().revision,
        ended.revision
    );

    let mut other = batch(1, 10);
    other.members[0].resource = source(99);
    workspace.reserve_automation(&other).unwrap();
    assert!(
        workspace
            .retry_automation_members(&ended.id, ended.revision, &ids[..1], "scope")
            .is_err()
    );
    workspace.end_automation(&other.id).unwrap();
    let retried = workspace
        .retry_automation_members(&ended.id, ended.revision, &ids[..1], "scope")
        .unwrap();
    assert_eq!(
        retried.manual_retry.as_ref().unwrap().return_state,
        AutomationState::Ended
    );
    assert_eq!(retried.next_pending_member().unwrap().id, ids[0]);
    assert_eq!(retried.members[1].state, MemberState::Released);
    drop(workspace);
    let reopened = store(directory.path(), true, secrets);
    let database = rusqlite::Connection::open(directory.path().join("workspace.sqlite3")).unwrap();
    let body: String = database
        .query_row(
            "SELECT body FROM automation_batches WHERE id=?1",
            [&ended.id],
            |row| row.get(0),
        )
        .unwrap();
    let recovered: AutomationBatch = serde_json::from_str(&body).unwrap();
    assert_eq!(recovered.state, AutomationState::Ended);
    assert!(recovered.manual_retry.is_none());
    assert_eq!(recovered.members[0].state, MemberState::Attention);
    assert_eq!(recovered.members[1].state, MemberState::Released);
    drop(reopened);
}

#[test]
fn member_retry_command_has_an_explicit_batch_revision_and_selection() {
    let command =
        serde_json::json!({"kind":"retry","id":"original-batch","revision":3,"members":["one"]});
    assert!(serde_json::from_value::<AutomationCommand>(command).is_ok());
}

#[test]
fn paused_selection_keeps_other_pending_members_paused_and_survives_reopen() {
    let directory = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let workspace = store(directory.path(), false, secrets.clone());
    let mut planned = batch(3, 10);
    planned.state = AutomationState::Paused;
    planned.members[0].state = MemberState::Attention;
    planned.members[2].state = MemberState::Done;
    workspace.reserve_automation(&planned).unwrap();
    let id = planned.members[0].id.clone();
    let retried = workspace
        .retry_automation_members(
            &planned.id,
            planned.revision,
            std::slice::from_ref(&id),
            "same-owner-new-scope",
        )
        .unwrap();
    assert_eq!(retried.next_pending_member().unwrap().id, id);
    assert_eq!(retried.members[1].state, MemberState::Pending);
    assert_eq!(retried.members[2].state, MemberState::Done);
    assert_eq!(
        retried.manual_retry.as_ref().unwrap().return_state,
        AutomationState::Paused
    );
    drop(workspace);
    let reopened = store(directory.path(), true, secrets);
    let recovered = reopened.automation_batch().unwrap().unwrap();
    assert_eq!(recovered.state, AutomationState::Paused);
    assert!(recovered.manual_retry.is_none());
    assert_eq!(recovered.members[0].state, MemberState::Attention);
    assert_eq!(recovered.members[1].state, MemberState::Pending);
    assert_eq!(recovered.members[2].state, MemberState::Done);
}

#[test]
fn retry_selection_validation_is_atomic_and_running_batch_keeps_ordinary_order() {
    let directory = tempfile::tempdir().unwrap();
    let workspace = store(directory.path(), false, Arc::new(Secrets::default()));
    let mut planned = batch(3, 10);
    planned.state = AutomationState::Running;
    planned.members[0].state = MemberState::Attention;
    planned.members[2].state = MemberState::Done;
    workspace.reserve_automation(&planned).unwrap();
    let failed = planned.members[0].id.clone();
    let done = planned.members[2].id.clone();
    for ids in [
        vec![failed.clone(), done],
        vec![failed.clone(), failed.clone()],
        vec!["foreign-member".into()],
    ] {
        assert!(
            workspace
                .retry_automation_members(&planned.id, planned.revision, &ids, "scope")
                .is_err()
        );
        let unchanged = workspace.automation_batch().unwrap().unwrap();
        assert_eq!(unchanged.revision, planned.revision);
        assert_eq!(unchanged.members[0].state, MemberState::Attention);
        assert!(unchanged.manual_retry.is_none());
    }
    let retried = workspace
        .retry_automation_members(
            &planned.id,
            planned.revision,
            std::slice::from_ref(&failed),
            "scope",
        )
        .unwrap();
    assert_eq!(
        retried.next_pending_member().unwrap().id,
        retried.members[1].id
    );
    assert!(
        workspace
            .retry_automation_members(&planned.id, planned.revision, &[failed], "scope")
            .is_err()
    );
}

#[test]
fn retry_reuses_original_job_and_session_and_unknown_creation_stays_blocked() {
    let directory = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let workspace = store(directory.path(), false, secrets.clone());
    let planned = batch(1, 10);
    workspace.reserve_automation(&planned).unwrap();
    workspace
        .set_resource_clock(planned.created_at + 5.0)
        .unwrap();
    let confirmed = confirm(&workspace, &planned);
    workspace
        .mutate_automation(&planned.id, |batch| {
            batch.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let member = confirmed.members[0].id.clone();
    let job = workspace.automation_job(&planned.id, &member).unwrap();
    workspace
        .update(&job.id, |job| {
            job.state = crate::publisher::JobState::Error;
            Ok(())
        })
        .unwrap();
    let paused = workspace
        .mutate_automation(&planned.id, |batch| {
            batch.state = AutomationState::Paused;
            batch.members[0].state = MemberState::Attention;
            Ok(())
        })
        .unwrap();
    workspace
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&crate::publisher::UploadSession {
                creating: true,
                ..Default::default()
            }),
        )
        .unwrap();
    assert!(
        workspace
            .retry_automation_members(
                &paused.id,
                paused.revision,
                std::slice::from_ref(&member),
                "scope"
            )
            .is_err()
    );
    workspace
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&crate::publisher::UploadSession {
                url: "https://www.googleapis.com/upload/existing".into(),
                ..Default::default()
            }),
        )
        .unwrap();
    let before = secrets.read().unwrap();
    let retried = workspace
        .retry_automation_members(&paused.id, paused.revision, &[member], "scope")
        .unwrap();
    assert_eq!(retried.members[0].job_id.as_deref(), Some(job.id.as_str()));
    assert_eq!(workspace.jobs().unwrap().len(), 1);
    assert_eq!(secrets.read().unwrap(), before);
    assert_eq!(workspace.get(&job.id).unwrap().title, job.title);
}

#[test]
fn schema9_upgrade_backs_up_before_retry_format_and_keeps_original_batch_bytes() {
    let directory = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let workspace = store(directory.path(), false, secrets.clone());
    let planned = batch(1, 10);
    workspace.reserve_automation(&planned).unwrap();
    let path = directory.path().join("workspace.sqlite3");
    drop(workspace);
    let database = rusqlite::Connection::open(&path).unwrap();
    let original: String = database
        .query_row("SELECT body FROM automation_batches", [], |row| row.get(0))
        .unwrap();
    assert!(!original.contains("manual_retry"));
    crate::publisher::store::legacy_claims_fixture(&database);
    database.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=9").unwrap();
    drop(database);
    let reopened = store(directory.path(), false, secrets);
    let database = rusqlite::Connection::open(&path).unwrap();
    let current: String = database
        .query_row("SELECT body FROM automation_batches", [], |row| row.get(0))
        .unwrap();
    assert_eq!(original, current);
    assert_eq!(
        database
            .query_row("PRAGMA user_version", [], |row| row.get::<_, u32>(0))
            .unwrap(),
        crate::publisher::Workspace::schema_version()
    );
    assert!(std::fs::read_dir(directory.path()).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
    assert!(
        reopened
            .automation_batch()
            .unwrap()
            .unwrap()
            .manual_retry
            .is_none()
    );
}

#[test]
fn unknown_cover_with_only_a_settled_text_receipt_stays_in_the_original_batch() {
    let dir = tempfile::tempdir().unwrap();
    let workspace = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(1, 10);
    running(&workspace, &plan);
    let member = &plan.members[0];
    let job = workspace.automation_job(&plan.id, &member.id).unwrap();
    let job = workspace
        .update(&job.id, |j| {
            j.state = JobState::Error;
            j.stage = Stage::Cover;
            j.error_code = "ai_result_unknown".into();
            j.ai_requests.insert(
                "text".into(),
                GenerationRequest {
                    key: new_id(),
                    state: RequestState::Complete,
                    ..Default::default()
                },
            );
            Ok(())
        })
        .unwrap();
    for explicit in [false, true] {
        let error = workspace
            .automation_member_blocker(member, &job, explicit)
            .unwrap()
            .unwrap();
        assert_eq!(error.code, "ai_request_pending");
    }
}
