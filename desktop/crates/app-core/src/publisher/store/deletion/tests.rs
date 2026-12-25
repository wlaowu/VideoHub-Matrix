use super::*;
use crate::publisher::google_applications::tests::TestStorage;
use crate::publisher::{Audience, Visibility, automation::AutomationChannel};

#[derive(Default)]
struct Vault {
    inner: TestStorage,
    fail: AtomicBool,
}
impl SecretStorage for Vault {
    fn read(&self) -> Result<Vec<u8>> {
        self.inner.read()
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        self.inner.write(value)
    }
    fn seal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        if self.fail.load(Ordering::SeqCst) {
            return Err(Error::business(
                "synthetic_failure",
                "synthetic encryption failure",
            ));
        }
        self.inner.seal(value, entropy)
    }
    fn unseal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        self.inner.unseal(value, entropy)
    }
}
fn channel() -> AutomationChannel {
    AutomationChannel {
        theater: Default::default(),
        selection_override: None,
        account_id: "original-account".into(),
        channel_id: "UC-original".into(),
        application_id: String::new(),
        account_label: String::new(),
        channel_name: String::new(),
        target: 10,
        genre: None,
        visibility: Visibility::Private,
        audience: Audience::General,
    }
}

#[test]
fn retained_upload_keeps_encrypted_evidence_source_claim_quota_and_restart() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(Vault::default());
    let store = Workspace::open(
        root.path(),
        &root.path().join("out"),
        None,
        vault.clone(),
        true,
    )
    .unwrap();
    let job = store
        .add(Job {
            title: "synthetic original title".into(),
            source_url: "https://www.youtube.com/watch?v=AAAAAAAAAAA".into(),
            google_account_id: "original-account".into(),
            channel_id: "UC-original".into(),
            state: JobState::Error,
            ..Job::default()
        })
        .unwrap();
    let upload = serde_json::json!({"creating": true, "url": "https://www.googleapis.com/upload/synthetic-secret-session", "channel_id": job.channel_id});
    store
        .update(&job.id, |job| {
            job.state = JobState::Running;
            job.stage = crate::publisher::Stage::Download;
            Ok(())
        })
        .unwrap();
    store
        .update(&job.id, |job| {
            job.state = JobState::Error;
            Ok(())
        })
        .unwrap();
    store
        .set_secret(&format!("upload_{}", job.id), Some(&upload))
        .unwrap();
    let ids = vec![job.id.clone()];
    let before = store.automation_daily(&[channel()]).unwrap();
    assert_eq!(before[0].unknown, 1);
    let preview = store.retained_upload_deletion_preview(&ids).unwrap();
    store
        .delete_jobs_retaining_upload(&ids, &preview.token)
        .unwrap();
    assert_eq!(
        serde_json::to_value(store.automation_daily(&[channel()]).unwrap()).unwrap(),
        serde_json::to_value(&before).unwrap()
    );
    assert_eq!(
        store
            .add(Job {
                source_url: job.source_url.clone(),
                ..Job::default()
            })
            .unwrap_err()
            .code,
        "source_deleted"
    );
    {
        let data = store.lock().unwrap();
        let encrypted: Vec<u8> = data
            .connection
            .query_row(
                "SELECT evidence FROM retained_uploads WHERE job_id=?1",
                [&job.id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!String::from_utf8_lossy(&encrypted).contains("synthetic-secret-session"));
        let evidence: serde_json::Value = serde_json::from_slice(
            &vault
                .unseal(
                    &encrypted,
                    format!("publisher-retained-upload-v1:{}", job.id).as_bytes(),
                )
                .unwrap(),
        )
        .unwrap();
        assert_eq!(evidence["job"]["id"], job.id);
        assert_eq!(evidence["job"]["google_account_id"], "original-account");
        assert_eq!(evidence["upload"], upload);
        assert!(evidence["process"].is_string());
    }
    drop(store);
    let reopened =
        Workspace::open(root.path(), &root.path().join("out"), None, vault, true).unwrap();
    assert!(reopened.jobs().unwrap().is_empty());
    assert_eq!(reopened.deleted_jobs().unwrap().len(), 1);
    assert_eq!(
        serde_json::to_value(reopened.automation_daily(&[channel()]).unwrap()).unwrap(),
        serde_json::to_value(before).unwrap()
    );
}

#[test]
fn retained_upload_rechecks_checkpoint_and_busy_job_without_partial_deletion() {
    let root = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        root.path(),
        &root.path().join("out"),
        None,
        Arc::new(Vault::default()),
        false,
    )
    .unwrap();
    let first = store
        .add(Job {
            youtube_id: "ABCDEFGHIJK".into(),
            ..Job::default()
        })
        .unwrap();
    let second = store
        .add(Job {
            youtube_id: "BCDEFGHIJKL".into(),
            ..Job::default()
        })
        .unwrap();
    let ids = vec![first.id.clone(), second.id.clone()];
    let preview = store.retained_upload_deletion_preview(&ids).unwrap();
    store
        .set_secret(
            &format!("upload_{}", first.id),
            Some(&serde_json::json!({"offset": 123})),
        )
        .unwrap();
    assert_eq!(
        store
            .delete_jobs_retaining_upload(&ids, &preview.token)
            .unwrap_err()
            .code,
        "delete_changed"
    );
    for state in [JobState::Queued, JobState::Running, JobState::Waiting] {
        store
            .update(&second.id, |job| {
                job.state = state;
                Ok(())
            })
            .unwrap();
        assert_eq!(
            store
                .retained_upload_deletion_preview(&ids)
                .unwrap_err()
                .code,
            "delete_locked"
        );
        assert!(
            store
                .delete_jobs_retaining_upload(&ids, &preview.token)
                .is_err()
        );
        assert_eq!(store.jobs().unwrap().len(), 2);
    }
    assert!(store.deleted_jobs().unwrap().is_empty());
}

#[test]
fn retained_upload_encryption_or_transaction_failure_preserves_both_jobs_and_checkpoints() {
    for sql_failure in [false, true] {
        let root = tempfile::tempdir().unwrap();
        let vault = Arc::new(Vault::default());
        let store = Workspace::open(
            root.path(),
            &root.path().join("out"),
            None,
            vault.clone(),
            false,
        )
        .unwrap();
        let first = store
            .add(Job {
                youtube_id: "ABCDEFGHIJK".into(),
                ..Job::default()
            })
            .unwrap();
        let second = store
            .add(Job {
                youtube_id: "BCDEFGHIJKL".into(),
                ..Job::default()
            })
            .unwrap();
        let ids = vec![first.id.clone(), second.id.clone()];
        store
            .set_secret(
                &format!("upload_{}", first.id),
                Some(&serde_json::json!({"creating": true})),
            )
            .unwrap();
        let preview = store.retained_upload_deletion_preview(&ids).unwrap();
        if sql_failure {
            store.lock().unwrap().connection.execute_batch(&format!("CREATE TRIGGER fail_second BEFORE DELETE ON jobs WHEN OLD.id='{}' BEGIN SELECT RAISE(ABORT,'synthetic'); END", second.id)).unwrap();
        } else {
            vault.fail.store(true, Ordering::SeqCst);
        }
        assert!(
            store
                .delete_jobs_retaining_upload(&ids, &preview.token)
                .is_err()
        );
        assert_eq!(store.jobs().unwrap().len(), 2);
        assert!(store.deleted_jobs().unwrap().is_empty());
        assert_eq!(
            store
                .lock()
                .unwrap()
                .connection
                .query_row("SELECT count(*) FROM retained_uploads", [], |r| r
                    .get::<_, u32>(0))
                .unwrap(),
            0
        );
        assert!(
            store
                .secret::<serde_json::Value>(&format!("upload_{}", first.id))
                .unwrap()
                .is_some()
        );
        if sql_failure {
            store
                .lock()
                .unwrap()
                .connection
                .execute_batch("DROP TRIGGER fail_second")
                .unwrap();
        } else {
            vault.fail.store(false, Ordering::SeqCst);
        }
        assert_eq!(
            store
                .delete_jobs_retaining_upload(&ids, &preview.token)
                .unwrap()
                .deleted,
            2
        );
    }
}

#[test]
fn schema21_upgrades_additively_and_unknown_future_schema_remains_rejected() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(Vault::default());
    let store = Workspace::open(
        root.path(),
        &root.path().join("out"),
        None,
        vault.clone(),
        false,
    )
    .unwrap();
    let job = store.add(Job::default()).unwrap();
    crate::publisher::store::legacy_claims_fixture(&store.lock().unwrap().connection);
    store
        .lock()
        .unwrap()
        .connection
        .execute_batch("DROP TABLE retained_uploads; PRAGMA user_version=21")
        .unwrap();
    drop(store);
    let upgraded = Workspace::open(
        root.path(),
        &root.path().join("out"),
        None,
        vault.clone(),
        false,
    )
    .unwrap();
    assert_eq!(upgraded.get(&job.id).unwrap().id, job.id);
    assert!(root.path().read_dir().unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
    upgraded
        .lock()
        .unwrap()
        .connection
        .execute_batch("PRAGMA user_version=999")
        .unwrap();
    drop(upgraded);
    assert!(Workspace::open(root.path(), &root.path().join("out"), None, vault, false).is_err());
}
