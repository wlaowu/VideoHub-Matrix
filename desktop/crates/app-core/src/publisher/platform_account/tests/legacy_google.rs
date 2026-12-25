use super::*;
use crate::publisher::google_applications::tests::TestStorage;
use crate::publisher::{
    GoogleAccount, GoogleClient, GooglePool, GoogleState, GoogleToken, Job, JobState,
    google_application_entropy,
};
use rusqlite::{Connection, params};
use std::sync::atomic::{AtomicBool, Ordering};

const CLIENT: &str = "legacy-test.apps.googleusercontent.com";
const ACCOUNT: &str = "11111111111111111111111111111111";

struct Destination {
    inner: TestStorage,
    fail: AtomicBool,
}
impl SecretStorage for Destination {
    fn read(&self) -> Result<Vec<u8>> {
        self.inner.read()
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        self.inner.write(value)
    }
    fn unseal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        self.inner.unseal(value, entropy)
    }
    fn seal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        if self.fail.load(Ordering::SeqCst) {
            return Err(Error::business("synthetic_disk_failure", "合成写入失败"));
        }
        self.inner.seal(value, entropy)
    }
}
fn source(path: &Path) -> (Arc<TestStorage>, String) {
    let vault = Arc::new(TestStorage::default());
    let store = Workspace::open(path, path, None, vault.clone(), false).unwrap();
    let fixed = GoogleClient {
        client_id: CLIENT.into(),
        client_secret: "synthetic-old-secret".into(),
    };
    store.set_secret("google_client", Some(&fixed)).unwrap();
    store
        .set_secret(&format!("google_account_client_{ACCOUNT}"), Some(&fixed))
        .unwrap();
    store
        .set_secret(
            &GooglePool::slot(ACCOUNT),
            Some(&GoogleToken {
                access_token: "synthetic-access".into(),
                refresh_token: "synthetic-refresh".into(),
                expires_at: 1.0,
                expires_in: 3600,
                scope: "https://www.googleapis.com/auth/youtube.force-ssl".into(),
                token_type: "Bearer".into(),
            }),
        )
        .unwrap();
    store
        .update_settings(|s| {
            s.selected_google_account = ACCOUNT.into();
            s.selected_channel = "UC-historical".into();
            s.google_accounts.push(GoogleAccount {
                id: ACCOUNT.into(),
                label: "原本地账号".into(),
                channels: vec![crate::publisher::Channel {
                    thumbnail_url: None,
                    id: "UC-historical".into(),
                    name: "原频道".into(),
                    account_id: ACCOUNT.into(),
                    account_label: "原本地账号".into(),
                }],
                state: GoogleState::Connected,
                updated_at: 12.5,
            });
            Ok(())
        })
        .unwrap();
    store
        .save_google_application(&GoogleClient {
            client_secret: "synthetic-new-library-secret".into(),
            ..fixed
        })
        .unwrap();
    let job = store
        .add(Job {
            state: JobState::Waiting,
            google_account_id: ACCOUNT.into(),
            channel_id: "UC-historical".into(),
            ..Default::default()
        })
        .unwrap();
    drop(store);
    let db = Connection::open(path.join("workspace.sqlite3")).unwrap();
    db.execute_batch("DROP TABLE google_account_applications; CREATE TABLE google_account_applications(account_id TEXT PRIMARY KEY,client_id TEXT NOT NULL REFERENCES google_applications(client_id));").unwrap();
    db.execute(
        "INSERT INTO google_account_applications VALUES(?1,?2)",
        params![ACCOUNT, CLIENT],
    )
    .unwrap();
    db.execute(
        "UPDATE google_applications SET label='旧应用原备注',created_at=10.25,updated_at=20.5",
        [],
    )
    .unwrap();
    (vault, job.id)
}
fn destination(account: &DesktopAccount, path: &Path) -> (Workspace, Arc<Destination>) {
    let storage = Arc::new(Destination {
        inner: TestStorage::default(),
        fail: AtomicBool::new(false),
    });
    (
        account.open_workspace(path, storage.clone()).unwrap(),
        storage,
    )
}

#[test]
fn external_legacy_library_rebinds_owner_preserves_versions_ids_and_original_files() {
    let root = tempfile::tempdir().unwrap();
    let old = root.path().join("old");
    let (vault, job) = source(&old);
    let original = fs::read(old.join("workspace.sqlite3")).unwrap();
    let (account, gateway, _) = fixture(&root.path().join("new"));
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "x").unwrap();
    let (target, _) = destination(&account, root.path());
    account
        .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
        .unwrap();
    assert_eq!(target.get(&job).unwrap().state, JobState::Paused);
    assert_eq!(target.get(&job).unwrap().google_account_id, ACCOUNT);
    assert_eq!(target.get(&job).unwrap().channel_id, "UC-historical");
    target.migrate_google_applications().unwrap();
    assert_eq!(
        target.google_application(CLIENT).unwrap().client_secret,
        "synthetic-new-library-secret"
    );
    assert_eq!(
        target
            .google_account_client(ACCOUNT)
            .unwrap()
            .unwrap()
            .client_secret,
        "synthetic-old-secret"
    );
    assert_eq!(
        target
            .google_account_token(ACCOUNT)
            .unwrap()
            .unwrap()
            .refresh_token,
        "synthetic-refresh"
    );
    assert_eq!(
        target.google_applications().unwrap()[0].label,
        "旧应用原备注"
    );
    assert_eq!(target.google_applications().unwrap()[0].updated_at, 20.5);
    assert_eq!(
        target.settings().unwrap().selected_google_application,
        CLIENT
    );
    assert_eq!(target.settings().unwrap().selected_google_account, ACCOUNT);
    assert_eq!(target.settings().unwrap().selected_channel, "UC-historical");
    let db = Connection::open(target.root().join("workspace.sqlite3")).unwrap();
    let encrypted: Vec<u8> = db
        .query_row(
            "SELECT encrypted_secret FROM google_applications",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(
        vault
            .unseal(&encrypted, &google_application_entropy(CLIENT, None))
            .is_err()
    );
    assert_eq!(fs::read(old.join("workspace.sqlite3")).unwrap(), original);
    assert!(fs::read_dir(target.root()).unwrap().flatten().any(|e| {
        e.file_name()
            .to_string_lossy()
            .starts_with("legacy-backup-")
    }));
    assert!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .unwrap()
            .already_claimed
    );
}

#[test]
fn failed_reencryption_retains_reservation_rolls_back_sql_and_allows_same_owner_restart() {
    let root = tempfile::tempdir().unwrap();
    let old = root.path().join("old");
    let (vault, job) = source(&old);
    let (account, gateway, login_vault) = fixture(&root.path().join("new"));
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "x").unwrap();
    let (target, storage) = destination(&account, root.path());
    storage.fail.store(true, Ordering::SeqCst);
    assert!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .is_err()
    );
    assert!(target.jobs().unwrap().is_empty());
    assert!(target.google_applications().unwrap().is_empty());
    assert_eq!(
        account
            .lock()
            .unwrap()
            .preferences
            .legacy_claim
            .as_ref()
            .unwrap()
            .state,
        "pending"
    );
    drop(account);
    let reopened =
        DesktopAccount::open(&root.path().join("new"), login_vault, gateway.clone()).unwrap();
    gateway.reply(snapshot("one", true));
    reopened.refresh().unwrap();
    storage.fail.store(false, Ordering::SeqCst);
    reopened
        .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
        .unwrap();
    assert_eq!(target.get(&job).unwrap().id, job);
    assert_eq!(target.jobs().unwrap().len(), 1);
}

#[test]
fn pending_claim_fingerprint_includes_application_ciphertext_and_bindings() {
    let root = tempfile::tempdir().unwrap();
    let old = root.path().join("old");
    let (vault, _) = source(&old);
    let (account, gateway, _) = fixture(&root.path().join("new"));
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "x").unwrap();
    let (target, storage) = destination(&account, root.path());
    storage.fail.store(true, Ordering::SeqCst);
    assert!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .is_err()
    );
    let db = Connection::open(old.join("workspace.sqlite3")).unwrap();
    let original_cipher: Vec<u8> = db
        .query_row(
            "SELECT encrypted_secret FROM google_applications",
            [],
            |r| r.get(0),
        )
        .unwrap();
    db.execute(
        "UPDATE google_applications SET encrypted_secret=?1",
        [vec![1u8; 40]],
    )
    .unwrap();
    assert_eq!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .err()
            .unwrap()
            .code,
        "legacy_changed"
    );
    db.execute(
        "UPDATE google_applications SET encrypted_secret=?1",
        [original_cipher],
    )
    .unwrap();
    db.execute("DELETE FROM google_account_applications", [])
        .unwrap();
    assert_eq!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .err()
            .unwrap()
            .code,
        "legacy_changed"
    );
    assert!(target.jobs().unwrap().is_empty());
}

#[test]
fn foreign_source_owner_and_wrong_crypto_domain_never_publish_credentials() {
    let root = tempfile::tempdir().unwrap();
    let old = root.path().join("old");
    let (vault, _) = source(&old);
    let (account, gateway, _) = fixture(&root.path().join("new"));
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "x").unwrap();
    let (target, _) = destination(&account, root.path());
    let db = Connection::open(old.join("workspace.sqlite3")).unwrap();
    let mut foreign = account.owner().unwrap();
    foreign.account_id = "other".into();
    db.execute(
        "INSERT INTO workspace_owner VALUES(1,?1)",
        [serde_json::to_string(&foreign).unwrap()],
    )
    .unwrap();
    assert_eq!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .err()
            .unwrap()
            .code,
        "legacy_owner_mismatch"
    );
    db.execute("DELETE FROM workspace_owner", []).unwrap();
    let encrypted = vault
        .seal(
            b"synthetic-other",
            &google_application_entropy(CLIENT, Some(&foreign)),
        )
        .unwrap();
    db.execute(
        "UPDATE google_applications SET encrypted_secret=?1",
        [encrypted],
    )
    .unwrap();
    assert!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .is_err()
    );
    assert!(target.secret::<Value>("google_client").unwrap().is_none());
    assert!(account.lock().unwrap().preferences.legacy_claim.is_none());
}
