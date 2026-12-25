use super::*;
#[cfg(windows)]
#[test]
fn output_child_rejects_real_junction_and_traversal_without_writing_outside() {
    use std::{os::windows::process::CommandExt, process::Command};
    let root = tempfile::tempdir().unwrap();
    let output = root.path().join("output");
    let outside = root.path().join("outside");
    std::fs::create_dir_all(&output).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    let link = output.join("task");
    let status=Command::new(std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .args(["-NoProfile","-NonInteractive","-Command","New-Item -ItemType Junction -Path $env:VP_TEST_LINK -Target $env:VP_TEST_TARGET -ErrorAction Stop | Out-Null"])
        .env("VP_TEST_LINK",&link).env("VP_TEST_TARGET",&outside).creation_flags(0x08000000).status().unwrap();
    assert!(status.success());
    assert!(create_output_child(&output, &["task", "escape"]).is_err());
    assert!(!outside.join("escape").exists());
    assert!(create_output_child(&output, &[".."]).is_err());
    assert!(create_output_child(&output, &["C:\\escape"]).is_err());
    assert!(
        create_output_child(&output, &["normal", "child"])
            .unwrap()
            .starts_with(output.canonicalize().unwrap())
    );
}
use crate::publisher::{Action, Stage, TaskQueue};

#[derive(Default)]
struct MemorySecrets(Mutex<Vec<u8>>);
impl SecretStorage for MemorySecrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, bytes: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = bytes.to_vec();
        Ok(())
    }
}
fn fixture(root: &Path, owner: Option<Owner>) -> Workspace {
    Workspace::open(
        root,
        &root.join("output"),
        owner,
        Arc::new(MemorySecrets::default()),
        true,
    )
    .unwrap()
}
fn owner(id: &str) -> Owner {
    Owner {
        origin: "https://example.test".into(),
        product_id: "publisher".into(),
        account_id: id.into(),
    }
}

#[test]
fn duplicate_import_is_workspace_wide_and_restart_pauses_without_losing_action() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), None);
    let first = ws
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            channel_id: "one".into(),
            ..Job::default()
        })
        .unwrap();
    let second = ws
        .add(Job {
            source_url: first.source_url.clone(),
            channel_id: "two".into(),
            ..Job::default()
        })
        .unwrap();
    assert_eq!(first.id, second.id);
    assert_eq!(second.channel_id, "one");
    ws.update(&first.id, |j| {
        j.state = JobState::Running;
        j.stage = Stage::Text;
        j.action = Some(Action::Prepare);
        Ok(())
    })
    .unwrap();
    drop(ws);
    let inspection = Workspace::open(
        temp.path(),
        &temp.path().join("output"),
        None,
        Arc::new(MemorySecrets::default()),
        false,
    )
    .unwrap();
    assert_eq!(inspection.get(&first.id).unwrap().state, JobState::Running);
    drop(inspection);
    let reopened = fixture(temp.path(), None);
    let job = reopened.get(&first.id).unwrap();
    assert_eq!(job.state, JobState::Paused);
    assert_eq!(job.action, Some(Action::Prepare));
    assert_eq!(job.stage, Stage::Text);
}

#[test]
fn account_owner_cannot_be_reassigned_or_implicit_claimed() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), Some(owner("a")));
    let job = ws.add(Job::default()).unwrap();
    assert!(
        ws.update(&job.id, |j| {
            j.owner_id = Some("b".into());
            Ok(())
        })
        .is_err()
    );
    drop(ws);
    assert!(
        Workspace::open(
            temp.path(),
            temp.path(),
            Some(owner("b")),
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
    let old = tempfile::tempdir().unwrap();
    fixture(old.path(), None).add(Job::default()).unwrap();
    assert!(
        Workspace::open(
            old.path(),
            old.path(),
            Some(owner("a")),
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
}

#[test]
fn source_history_is_channel_scoped_and_work_directory_is_pinned() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), None);
    ws.remember_source("one", "ABCDEFGHIJK", "ZYXWVUTSRQP")
        .unwrap();
    assert!(ws.published_sources("two").unwrap().is_empty());
    let job = ws.add(Job::default()).unwrap();
    let path = ws.folder(&job.id).unwrap();
    ws.update_settings(|s| {
        s.output_dir = temp.path().join("different").to_string_lossy().into_owned();
        Ok(())
    })
    .unwrap();
    assert_eq!(path, ws.folder(&job.id).unwrap());
    drop(ws);
    let reopened = fixture(temp.path(), None);
    assert_eq!(
        reopened
            .published_sources("one")
            .unwrap()
            .get("ABCDEFGHIJK")
            .map(String::as_str),
        Some("ZYXWVUTSRQP")
    );
    assert!(reopened.published_sources("two").unwrap().is_empty());
}

#[test]
fn uploaded_or_uncertain_jobs_reject_edits() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), None);
    let job = ws.add(Job::default()).unwrap();
    ws.set_secret(
        &format!("upload_{}", job.id),
        Some(&super::super::UploadSession {
            creating: true,
            ..Default::default()
        }),
    )
    .unwrap();
    assert!(
        ws.edit(
            &job.id,
            JobEdit {
                title: Some("replacement".into()),
                ..Default::default()
            }
        )
        .is_err()
    );
    assert!(ws.get(&job.id).unwrap().title.is_empty());
}

#[test]
fn corrupt_or_future_records_are_preserved() {
    let temp = tempfile::tempdir().unwrap();
    drop(fixture(temp.path(), None));
    let db = Connection::open(temp.path().join("workspace.sqlite3")).unwrap();
    db.execute("INSERT INTO settings VALUES(1,'{broken')", [])
        .unwrap();
    assert!(
        Workspace::open(
            temp.path(),
            temp.path(),
            None,
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
    assert_eq!(
        db.query_row("SELECT body FROM settings", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "{broken"
    );
    db.execute_batch("PRAGMA user_version=99").unwrap();
    assert!(
        Workspace::open(
            temp.path(),
            temp.path(),
            None,
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
}

#[test]
fn unknown_schema_and_corrupt_legacy_do_not_gain_tables_or_ownership() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("workspace.sqlite3");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(
        "CREATE TABLE foreign_record(value TEXT); INSERT INTO foreign_record VALUES('keep')",
    )
    .unwrap();
    assert!(
        Workspace::open(
            temp.path(),
            temp.path(),
            Some(owner("one")),
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM sqlite_schema WHERE type='table'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE foreign_record; CREATE TABLE jobs(id TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE settings(id INTEGER PRIMARY KEY,body TEXT NOT NULL); INSERT INTO settings VALUES(1,'{broken')").unwrap();
    assert!(
        Workspace::open(
            temp.path(),
            temp.path(),
            Some(owner("one")),
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM sqlite_schema WHERE type='table'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        2
    );
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    db.execute("DELETE FROM settings", []).unwrap();
    drop(fixture(temp.path(), Some(owner("one"))));
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        SCHEMA_VERSION as i64
    );
}

#[test]
fn archive_is_atomic_durable_and_preserves_files_identity_and_duplicate_sources() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), Some(owner("one")));
    let first = ws
        .add(Job {
            video_path: "retained.mp4".into(),
            ..Job::default()
        })
        .unwrap();
    let second = ws
        .add(Job {
            state: JobState::Running,
            ..Job::default()
        })
        .unwrap();
    assert!(
        ws.archive_jobs(&[first.id.clone(), second.id.clone()], true)
            .is_err()
    );
    assert!(!ws.get(&first.id).unwrap().archived);
    assert!(
        ws.archive_jobs(&[first.id.clone(), "missing".into()], true)
            .is_err()
    );
    assert!(!ws.get(&first.id).unwrap().archived);
    ws.archive_jobs(std::slice::from_ref(&first.id), true)
        .unwrap();
    let original = ws
        .add(Job {
            video_path: "retained.mp4".into(),
            ..Job::default()
        })
        .unwrap();
    assert_eq!(original.id, first.id);
    assert!(original.archived);
    assert!(
        TaskQueue::default()
            .submit(&ws, vec![(first.id.clone(), Action::Text)])
            .is_err()
    );
    drop(ws);
    let ws = fixture(temp.path(), Some(owner("one")));
    assert!(ws.get(&first.id).unwrap().archived);
    ws.archive_jobs(std::slice::from_ref(&first.id), false)
        .unwrap();
    assert!(!ws.get(&first.id).unwrap().archived);
    assert_eq!(ws.get(&first.id).unwrap().video_path, "retained.mp4");
    assert_eq!(ws.get(&first.id).unwrap().owner_id.as_deref(), Some("one"));
}

#[test]
fn schema_one_upgrades_without_rewriting_old_jobs_and_bad_records_roll_back() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), None);
    let first = ws.add(Job::default()).unwrap();
    drop(ws);
    let db = Connection::open(temp.path().join("workspace.sqlite3")).unwrap();
    let mut old = serde_json::to_value(&first).unwrap();
    old.as_object_mut().unwrap().remove("archived");
    let old = serde_json::to_string(&old).unwrap();
    db.execute("UPDATE jobs SET body=?1", [&old]).unwrap();
    // Recreate an actual schema-1 database rather than only relabeling the current schema.
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE publication_requests; DROP TABLE publication_drafts; DROP TABLE publication_profiles; DROP TABLE job_process; DROP TABLE generated_media; DROP TABLE automation_settings; DROP TABLE automation_batches; DROP TABLE IF EXISTS download_staging; DROP TABLE IF EXISTS retired_cover_receipts; DROP TABLE resource_claims; DROP TABLE upload_ledger; DROP TABLE automation_baselines; DROP TABLE automation_cursors; DROP TABLE google_account_applications; DROP TABLE google_applications; PRAGMA user_version=1").unwrap();
    let ws = fixture(temp.path(), None);
    assert!(!ws.get(&first.id).unwrap().archived);
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        SCHEMA_VERSION
    );
    assert_eq!(
        db.query_row("SELECT body FROM jobs", [], |r| r.get::<_, String>(0))
            .unwrap(),
        old
    );
    drop(ws);
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE publication_requests; DROP TABLE publication_drafts; DROP TABLE publication_profiles; DROP TABLE job_process; DROP TABLE generated_media; DROP TABLE automation_settings; DROP TABLE automation_batches; DROP TABLE IF EXISTS download_staging; DROP TABLE IF EXISTS retired_cover_receipts; DROP TABLE resource_claims; DROP TABLE upload_ledger; DROP TABLE automation_baselines; DROP TABLE automation_cursors; DROP TABLE google_account_applications; DROP TABLE google_applications; PRAGMA user_version=1; UPDATE jobs SET body='{broken'")
        .unwrap();
    assert!(
        Workspace::open(
            temp.path(),
            temp.path(),
            None,
            Arc::new(MemorySecrets::default()),
            true
        )
        .is_err()
    );
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        1
    );
}

#[test]
fn uncertain_uploads_cannot_archive_but_completed_publications_keep_the_ledger() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), None);
    let job = ws
        .add(Job {
            youtube_id: "ABCDEFGHIJK".into(),
            ..Job::default()
        })
        .unwrap();
    assert!(
        ws.archive_jobs(std::slice::from_ref(&job.id), true)
            .is_err()
    );
    ws.update(&job.id, |job| {
        job.state = JobState::Done;
        Ok(())
    })
    .unwrap();
    ws.remember_source("channel", "LMNOPQRSTUV", "ABCDEFGHIJK")
        .unwrap();
    ws.archive_jobs(std::slice::from_ref(&job.id), true)
        .unwrap();
    assert_eq!(
        ws.published_sources("channel").unwrap()["LMNOPQRSTUV"],
        "ABCDEFGHIJK"
    );
    assert_eq!(ws.get(&job.id).unwrap().youtube_id, "ABCDEFGHIJK");
}

#[test]
fn archive_database_failure_rolls_back_every_member() {
    let temp = tempfile::tempdir().unwrap();
    let ws = fixture(temp.path(), None);
    let first = ws.add(Job::default()).unwrap();
    let second = ws.add(Job::default()).unwrap();
    let db = Connection::open(temp.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch(&format!(
        "CREATE TRIGGER fail_second BEFORE UPDATE ON jobs WHEN NEW.id='{}' BEGIN SELECT RAISE(ABORT,'synthetic disk failure'); END;", second.id
    )).unwrap();
    assert!(
        ws.archive_jobs(&[first.id.clone(), second.id.clone()], true)
            .is_err()
    );
    assert!(!ws.get(&first.id).unwrap().archived);
    assert!(!ws.get(&second.id).unwrap().archived);
}

#[test]
fn schema22_claims_migrate_with_reservations_and_independent_theater_jobs() {
    let temp = tempfile::tempdir().unwrap();
    let store = fixture(temp.path(), None);
    let source = "ABCDEFGHIJK";
    let url = format!("https://youtu.be/{source}");
    let chinese = store
        .add(Job {
            source_url: url.clone(),
            ..Default::default()
        })
        .unwrap();
    drop(store);
    let db = Connection::open(temp.path().join("workspace.sqlite3")).unwrap();
    super::legacy_claims_fixture(&db);
    db.execute(
        "INSERT INTO resource_claims VALUES('reserved','batch','member',NULL)",
        [],
    )
    .unwrap();
    db.pragma_update(None, "user_version", 22).unwrap();
    drop(db);
    let store = fixture(temp.path(), None);
    let english = store
        .add(Job {
            theater: crate::publisher::Theater::En,
            source_url: url.clone(),
            ..Default::default()
        })
        .unwrap();
    assert_ne!(chinese.id, english.id);
    assert_eq!(
        store
            .add(Job {
                source_url: url.clone(),
                ..Default::default()
            })
            .unwrap()
            .id,
        chinese.id
    );
    drop(store);
    let store = fixture(temp.path(), None);
    assert_eq!(
        store
            .add(Job {
                theater: crate::publisher::Theater::En,
                source_url: url,
                ..Default::default()
            })
            .unwrap()
            .id,
        english.id
    );
    let usage = store.resource_usage().unwrap();
    assert_eq!(usage.iter().filter(|u| u.resource_id == source).count(), 2);
    assert!(
        usage
            .iter()
            .any(|u| u.resource_id == "reserved" && u.theater.is_zh() && u.job_id.is_none())
    );
}

#[test]
fn strategy_commit_keeps_legacy_unfinished_theater_guard() {
    use crate::publisher::{Channel, GoogleAccount, GoogleState, automation::AutomationConfig};
    let temp = tempfile::tempdir().unwrap();
    let store = fixture(temp.path(), None);
    let channel = Channel {
        id: "UC1234567890123456789012".into(),
        account_id: "account".into(),
        ..Default::default()
    };
    store
        .update_settings(|settings| {
            settings.selected_channel = channel.id.clone();
            settings.selected_google_account = channel.account_id.clone();
            settings.channels = vec![channel.clone()];
            settings.google_accounts = vec![GoogleAccount {
                id: channel.account_id.clone(),
                label: "test".into(),
                channels: vec![channel.clone()],
                state: GoogleState::Connected,
                updated_at: now(),
            }];
            Ok(())
        })
        .unwrap();
    store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            channel_id: channel.id.clone(),
            ..Default::default()
        })
        .unwrap();
    let config: AutomationConfig = serde_json::from_value(serde_json::json!({"channels":[{
        "theater":"en", "account_id":channel.account_id, "channel_id":channel.id,
        "target":5,"visibility":"private","audience":"general"
    }]}))
    .unwrap();
    let original = store.automation_config().unwrap();
    let error = store
        .save_channel_strategy(&original, &config, 0, Default::default(), || Ok(()))
        .unwrap_err();
    assert_eq!(error.code, "workspace_busy");
    assert!(store.settings().unwrap().channel_theater.is_none());
    assert_eq!(store.automation_config().unwrap(), original);
}
