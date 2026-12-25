use super::*;
use crate::publisher::google_applications::tests::TestStorage;
use crate::publisher::{GoogleClient, Job, WorkspaceSecrets};
use std::sync::atomic::{AtomicBool, Ordering};
struct Secrets;
struct FileSecrets(PathBuf);
impl SecretStorage for FileSecrets {
    fn read(&self) -> Result<Vec<u8>> {
        match fs::read(&self.0) {
            Ok(bytes) => Ok(bytes),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(error.into()),
        }
    }
    fn write(&self, bytes: &[u8]) -> Result<()> {
        fs::create_dir_all(self.0.parent().unwrap())?;
        fs::write(&self.0, bytes)?;
        Ok(())
    }
    fn seal(&self, bytes: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        TestStorage::default().seal(bytes, entropy)
    }
    fn unseal(&self, bytes: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        TestStorage::default().unseal(bytes, entropy)
    }
}
impl WorkspaceSecrets for Secrets {
    fn workspace(&self, path: &Path) -> Arc<dyn SecretStorage> {
        Arc::new(FileSecrets(path.join("secure/credentials.synthetic")))
    }
    fn legacy(&self) -> Arc<dyn SecretStorage> {
        panic!("platform relocation cannot claim another workspace")
    }
}

fn former(root: &Path, vault: Arc<dyn SecretStorage>) -> (DesktopAccount, Workspace) {
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root, vault, gateway.clone()).unwrap();
    account.configure(FORMER_ORIGIN, "").unwrap();
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let source = account.workspace_path().unwrap();
    let store = account
        .open_workspace(root, Secrets.workspace(&source))
        .unwrap();
    store
        .add(Job {
            name: "original-task".into(),
            ..Default::default()
        })
        .unwrap();
    (account, store)
}

#[test]
fn new_production_origin_does_not_replace_local_development_or_custom_origins() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root.path(), vault.clone(), gateway.clone()).unwrap();
    assert_eq!(
        account.lock().unwrap().preferences.origin,
        "https://videokit.live"
    );
    account.configure("https://127.0.0.1", "").unwrap();
    drop(account);
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    assert_eq!(
        account.lock().unwrap().preferences.origin,
        "https://127.0.0.1"
    );
    assert!(gateway.connections.lock().unwrap().is_empty());
}

#[test]
fn promoted_resource_profile_preserves_saved_identity_and_workspace_files() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root.path(), vault.clone(), gateway.clone()).unwrap();
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "synthetic").unwrap();
    let workspace = account.workspace_path().unwrap();
    fs::create_dir_all(&workspace).unwrap();
    fs::write(
        workspace.join("preserved.synthetic"),
        b"original task and checkpoint",
    )
    .unwrap();
    let installation = {
        let mut state = account.lock().unwrap();
        state.preferences.resource_profile = "staging".into();
        state.preferences.proxy = "http://127.0.0.1:7891".into();
        account.save_preferences(&state.preferences).unwrap();
        state.preferences.installation_id.clone()
    };
    let secret = vault.read().unwrap();
    drop(account);
    let reopened = DesktopAccount::open(root.path(), vault.clone(), gateway.clone()).unwrap();
    let state = reopened.lock().unwrap();
    assert_eq!(state.preferences.resource_profile, "production");
    assert_eq!(state.preferences.installation_id, installation);
    assert_eq!(state.preferences.proxy, "http://127.0.0.1:7891");
    assert_eq!(state.record.as_ref().unwrap().snapshot.account.id, "one");
    assert_eq!(state.verified_at, 0.0);
    assert_eq!(vault.read().unwrap(), secret);
    assert_eq!(
        fs::read(workspace.join("preserved.synthetic")).unwrap(),
        b"original task and checkpoint"
    );
    assert_eq!(gateway.connections.lock().unwrap().len(), 1);
    let saved: Preferences =
        serde_json::from_slice(&fs::read(root.path().join("account-preferences.json")).unwrap())
            .unwrap();
    assert_eq!(saved.resource_profile, "production");
}

#[test]
fn resource_profile_promotion_is_exact_and_keeps_other_environments() {
    for (origin, profile) in [
        ("https://127.0.0.1", "staging"),
        ("https://other.example.test", "staging"),
        ("https://other.example.test", "production"),
        ("https://videokit.live:444", "staging"),
        (DEFAULT_ORIGIN, "future-profile"),
    ] {
        let root = tempfile::tempdir().unwrap();
        let preferences = Preferences {
            origin: origin.into(),
            resource_profile: profile.into(),
            ..Default::default()
        };
        fs::write(
            root.path().join("account-preferences.json"),
            serde_json::to_vec(&preferences).unwrap(),
        )
        .unwrap();
        let gateway = Arc::new(Gateway::default());
        let account = DesktopAccount::open(
            root.path(),
            Arc::new(TestStorage::default()),
            gateway.clone(),
        )
        .unwrap();
        let state = account.lock().unwrap();
        assert_eq!(state.preferences.origin, origin);
        assert_eq!(state.preferences.resource_profile, profile);
        assert!(gateway.connections.lock().unwrap().is_empty());
    }
}

#[test]
fn explicit_origin_change_selects_its_contract_without_copying_a_session() {
    let root = tempfile::tempdir().unwrap();
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(
        root.path(),
        Arc::new(TestStorage::default()),
        gateway.clone(),
    )
    .unwrap();
    assert_eq!(
        account.lock().unwrap().preferences.resource_profile,
        "production"
    );
    account.configure("https://127.0.0.1", "").unwrap();
    assert_eq!(
        account.lock().unwrap().preferences.resource_profile,
        "staging"
    );
    account.configure(DEFAULT_ORIGIN, "").unwrap();
    assert_eq!(
        account.lock().unwrap().preferences.resource_profile,
        "production"
    );
    assert!(account.lock().unwrap().record.is_none());
    assert!(gateway.connections.lock().unwrap().is_empty());
}

#[test]
fn maintenance_relocation_finishes_an_adopted_session_without_a_preexisting_workspace() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root.path(), vault.clone(), gateway.clone()).unwrap();
    account.configure(FORMER_ORIGIN, "").unwrap();
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    drop(account);
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    gateway.reply(snapshot("one", true));
    let result = account.relocate_platform(&Secrets).unwrap();
    assert_eq!(result.source_origin, FORMER_ORIGIN);
    assert_eq!(result.target_origin, DEFAULT_ORIGIN);
    assert_eq!(result.tasks, 0);
    assert!(account.status().unwrap().online);
}

#[test]
fn production_endpoint_change_requires_live_identity_before_copying_tasks_and_credentials() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let (account, store) = former(root.path(), vault.clone());
    store
        .save_google_application(&GoogleClient {
            client_id: "retained.apps.googleusercontent.com".into(),
            client_secret: "synthetic-secret".into(),
        })
        .unwrap();
    let source = store.root().to_path_buf();
    let before = fs::read(source.join("workspace.sqlite3")).unwrap();
    drop(store);
    drop(account);
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    assert_eq!(account.lock().unwrap().preferences.origin, DEFAULT_ORIGIN);
    assert!(gateway.connections.lock().unwrap().is_empty());
    assert!(!account.status().unwrap().logged_in);
    assert!(account.prepare_platform_workspace(&Secrets).is_err());
    assert_eq!(
        fs::read_dir(root.path().join("profiles")).unwrap().count(),
        1
    );
    gateway.reply(snapshot("one", true));
    account.refresh().unwrap();
    account.prepare_platform_workspace(&Secrets).unwrap();
    let target = account.workspace_path().unwrap();
    let migrated = account
        .open_workspace(root.path(), Secrets.workspace(&target))
        .unwrap();
    assert_eq!(migrated.jobs().unwrap().len(), 1);
    assert_eq!(
        migrated
            .google_application("retained.apps.googleusercontent.com")
            .unwrap()
            .client_secret,
        "synthetic-secret"
    );
    assert_eq!(fs::read(source.join("workspace.sqlite3")).unwrap(), before);
    migrated
        .add(Job {
            name: "after-migration".into(),
            ..Default::default()
        })
        .unwrap();
    account.prepare_platform_workspace(&Secrets).unwrap();
    assert_eq!(migrated.jobs().unwrap().len(), 2);
    assert!(
        gateway
            .connections
            .lock()
            .unwrap()
            .iter()
            .all(|(origin, _)| origin == DEFAULT_ORIGIN)
    );
}

#[test]
fn expired_mirrored_session_can_relogin_without_losing_the_original_workspace() {
    for identity in ["one", "another-account"] {
        let root = tempfile::tempdir().unwrap();
        let vault = Arc::new(TestStorage::default());
        let (account, store) = former(root.path(), vault.clone());
        let source = store.root().to_path_buf();
        drop(store);
        drop(account);
        let gateway = Arc::new(Gateway::default());
        let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
        gateway.unauthorized();
        assert!(account.refresh().is_err());
        assert!(source.join("workspace.sqlite3").exists());
        gateway.reply(snapshot(identity, true));
        account
            .login("person@example.test", "synthetic-password")
            .unwrap();
        account.prepare_platform_workspace(&Secrets).unwrap();
        let target = account.workspace_path().unwrap();
        let migrated = account
            .open_workspace(root.path(), Secrets.workspace(&target))
            .unwrap();
        assert_eq!(
            migrated.jobs().unwrap().len(),
            usize::from(identity == "one")
        );
        assert!(
            gateway
                .connections
                .lock()
                .unwrap()
                .iter()
                .all(|(origin, _)| origin == DEFAULT_ORIGIN)
        );
    }
}

#[test]
fn production_relocation_does_not_merge_an_independent_destination() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let (account, store) = former(root.path(), vault.clone());
    drop(store);
    drop(account);
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    gateway.reply(snapshot("one", true));
    account.refresh().unwrap();
    let target = account.workspace_path().unwrap();
    let independent = account
        .open_workspace(root.path(), Secrets.workspace(&target))
        .unwrap();
    independent
        .add(Job {
            name: "independent".into(),
            ..Default::default()
        })
        .unwrap();
    let before = fs::read(target.join("workspace.sqlite3")).unwrap();
    assert_eq!(
        account
            .prepare_platform_workspace(&Secrets)
            .err()
            .unwrap()
            .code,
        "platform_relocation_workspace"
    );
    assert_eq!(fs::read(target.join("workspace.sqlite3")).unwrap(), before);
}

#[test]
fn chained_production_relocation_preserves_the_original_paid_request_identity() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let (account, gateway, store) = local(root.path(), vault.clone());
    store
        .update_settings(|settings| {
            settings.ai_base_url = "https://127.0.0.1/ai/v1".into();
            Ok(())
        })
        .unwrap();
    let original = account.lock().unwrap().record.clone().unwrap();
    let from = Owner {
        origin: "https://127.0.0.1".into(),
        product_id: PRODUCT.into(),
        account_id: "one".into(),
    };
    let middle = Owner {
        origin: FORMER_ORIGIN.into(),
        ..from.clone()
    };
    let historical = SessionRecord {
        origin: FORMER_ORIGIN.into(),
        relocation: Some(
            serde_json::from_value(json!({
                "from_origin": from.origin,
                "from_profile": DesktopAccount::profile(&original),
            }))
            .unwrap(),
        ),
        ..original
    };
    let middle_path = account
        .root
        .join("profiles")
        .join(DesktopAccount::profile(&historical));
    super::super::super::store::relocation::copy_profile(
        store.root(),
        &middle_path,
        &from,
        &middle,
        &Secrets,
    )
    .unwrap();
    account.save_session(Some(historical)).unwrap();
    let mut preferences = account.lock().unwrap().preferences.clone();
    preferences.origin = FORMER_ORIGIN.into();
    account.save_preferences(&preferences).unwrap();
    drop(store);
    drop(account);
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    gateway.reply(snapshot("one", true));
    account.refresh().unwrap();
    account.prepare_platform_workspace(&Secrets).unwrap();
    let path = account.workspace_path().unwrap();
    let result = account
        .open_workspace(root.path(), Secrets.workspace(&path))
        .unwrap();
    assert_eq!(
        result.settings().unwrap().ai_base_url,
        format!("{DEFAULT_ORIGIN}/ai/v1")
    );
    assert_eq!(
        result
            .ai_request_base(&format!("{DEFAULT_ORIGIN}/ai/v1"))
            .unwrap(),
        "https://127.0.0.1/ai/v1"
    );
}

#[test]
fn relocation_preserves_original_workspace_and_confirms_the_same_remote_account() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    account.configure("https://127.0.0.1", "").unwrap();
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let secrets = Secrets;
    let source = account.workspace_path().unwrap();
    let store = account
        .open_workspace(root.path(), secrets.workspace(&source))
        .unwrap();
    let job = store
        .add(Job {
            name: "retained-task".into(),
            ..Default::default()
        })
        .unwrap();
    let bytes = fs::read(source.join("workspace.sqlite3")).unwrap();
    gateway.reply(snapshot("one", true));
    let migrated = account.relocate_platform(&secrets).unwrap();
    assert_eq!(migrated.target_origin, DEFAULT_ORIGIN);
    assert_eq!(migrated.tasks, 1);
    assert_ne!(account.workspace_path().unwrap(), source);
    assert_eq!(fs::read(source.join("workspace.sqlite3")).unwrap(), bytes);
    assert_eq!(store.get(&job.id).unwrap().name, "retained-task");
}

#[derive(Default)]
struct FallibleVault {
    inner: TestStorage,
    fail: AtomicBool,
}
impl SecretStorage for FallibleVault {
    fn read(&self) -> Result<Vec<u8>> {
        self.inner.read()
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        if self.fail.load(Ordering::SeqCst) {
            return Err(Error::business(
                "synthetic_write_failure",
                "synthetic vault failure",
            ));
        }
        self.inner.write(value)
    }
    fn seal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        self.inner.seal(value, entropy)
    }
    fn unseal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        self.inner.unseal(value, entropy)
    }
}

fn local(root: &Path, vault: Arc<dyn SecretStorage>) -> (DesktopAccount, Arc<Gateway>, Workspace) {
    let gateway = Arc::new(Gateway::default());
    let account = DesktopAccount::open(root, vault, gateway.clone()).unwrap();
    account.configure("https://127.0.0.1", "").unwrap();
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let source = account.workspace_path().unwrap();
    let store = account
        .open_workspace(root, Secrets.workspace(&source))
        .unwrap();
    (account, gateway, store)
}

#[test]
fn relocation_rejects_other_identity_expired_session_and_offline_without_changing_preferences() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let (account, gateway, store) = local(root.path(), vault.clone());
    let preferences = fs::read(root.path().join("account-preferences.json")).unwrap();
    let original = vault.read().unwrap();
    let profile = store.root().to_path_buf();
    let mut other_session = snapshot("one", true);
    other_session["session"]["id"] = json!("different-session");
    let mut expired = snapshot("one", true);
    expired["session"]["expiresAt"] = json!("2000-01-01T00:00:00Z");
    for reply in [snapshot("another", true), other_session, expired] {
        gateway.reply(reply);
        assert_eq!(
            account.relocate_platform(&Secrets).err().unwrap().code,
            "platform_relocation_identity"
        );
    }
    gateway.network_failure();
    assert_eq!(
        account.relocate_platform(&Secrets).err().unwrap().code,
        "account_network"
    );
    assert_eq!(vault.read().unwrap(), original);
    assert_eq!(
        fs::read(root.path().join("account-preferences.json")).unwrap(),
        preferences
    );
    assert_eq!(account.workspace_path().unwrap(), profile);
    assert_eq!(
        fs::read_dir(root.path().join("profiles")).unwrap().count(),
        1
    );
}

#[test]
fn relocation_preserves_google_secrets_pending_ai_identity_assets_and_schema20_source() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, store) = local(root.path(), Arc::new(TestStorage::default()));
    let client = GoogleClient {
        client_id: "retained.apps.googleusercontent.com".into(),
        client_secret: "synthetic-secret".into(),
    };
    store.save_google_application(&client).unwrap();
    store
        .set_secret(
            "google_credentials_synthetic",
            Some(&json!({"refresh_token":"synthetic-refresh", "session":"checkpoint"})),
        )
        .unwrap();
    store
        .set_secret("ai_key", Some(&"synthetic-ai-key"))
        .unwrap();
    store
        .update_settings(|settings| {
            settings.ai_base_url = "https://127.0.0.1/ai/v1".into();
            settings.text_model = "synthetic-vision".into();
            Ok(())
        })
        .unwrap();
    let job = store
        .add(Job {
            name: "retained-upload".into(),
            ..Default::default()
        })
        .unwrap();
    fs::create_dir(store.root().join("assets")).unwrap();
    fs::write(store.root().join("assets/poster.jpg"), b"synthetic-asset").unwrap();
    let source = store.root().to_path_buf();
    let db = rusqlite::Connection::open(source.join("workspace.sqlite3")).unwrap();
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads")
        .unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.pragma_update(None, "user_version", 20).unwrap();
    db.execute(
        "INSERT INTO upload_ledger VALUES('retained-video',?1,'real-channel','2026-11-07',1)",
        [&job.id],
    )
    .unwrap();
    drop(db);
    let before = fs::read(source.join("workspace.sqlite3")).unwrap();
    gateway.reply(snapshot("one", true));
    account.relocate_platform(&Secrets).unwrap();
    let target = account.workspace_path().unwrap();
    let migrated = account
        .open_workspace(root.path(), Secrets.workspace(&target))
        .unwrap();
    assert_eq!(
        migrated
            .google_application(&client.client_id)
            .unwrap()
            .client_secret,
        client.client_secret
    );
    assert_eq!(
        migrated.secret::<String>("ai_key").unwrap().unwrap(),
        "synthetic-ai-key"
    );
    assert_eq!(
        migrated
            .secret::<Value>("google_credentials_synthetic")
            .unwrap(),
        store
            .secret::<Value>("google_credentials_synthetic")
            .unwrap()
    );
    assert_eq!(
        migrated.settings().unwrap().ai_base_url,
        format!("{DEFAULT_ORIGIN}/ai/v1")
    );
    assert_eq!(
        migrated
            .ai_request_base(&format!("{DEFAULT_ORIGIN}/ai/v1"))
            .unwrap(),
        "https://127.0.0.1/ai/v1"
    );
    assert_eq!(
        migrated
            .ai_request_base("https://external.example.test/v1")
            .unwrap(),
        "https://external.example.test/v1"
    );
    assert_eq!(
        fs::read(target.join("assets/poster.jpg")).unwrap(),
        b"synthetic-asset"
    );
    assert_eq!(migrated.get(&job.id).unwrap().name, "retained-upload");
    let db = rusqlite::Connection::open(target.join("workspace.sqlite3")).unwrap();
    assert_eq!(
        db.query_row(
            "SELECT job_id FROM upload_ledger WHERE video_id='retained-video'",
            [],
            |row| row.get::<_, String>(0)
        )
        .unwrap(),
        job.id
    );
    assert_eq!(
        db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        crate::publisher::Workspace::schema_version()
    );
    assert_eq!(fs::read(source.join("workspace.sqlite3")).unwrap(), before);
}

#[test]
fn relocation_retries_same_copy_after_session_commit_failure_and_is_idempotent() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(FallibleVault::default());
    let (account, gateway, store) = local(root.path(), vault.clone());
    let original = account.workspace_path().unwrap();
    vault.fail.store(true, Ordering::SeqCst);
    gateway.reply(snapshot("one", true));
    assert_eq!(
        account.relocate_platform(&Secrets).err().unwrap().code,
        "synthetic_write_failure"
    );
    assert_eq!(account.workspace_path().unwrap(), original);
    assert_eq!(
        fs::read_dir(root.path().join("profiles")).unwrap().count(),
        2
    );
    vault.fail.store(false, Ordering::SeqCst);
    gateway.reply(snapshot("one", true));
    assert!(
        !account
            .relocate_platform(&Secrets)
            .unwrap()
            .already_relocated
    );
    assert!(
        account
            .relocate_platform(&Secrets)
            .unwrap()
            .already_relocated
    );
    assert_eq!(store.root(), original);
}

#[test]
fn relocation_recovers_preferences_after_session_commit_and_keeps_old_backup_encrypted() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestStorage::default());
    let (account, gateway, _) = local(root.path(), vault.clone());
    let path = root.path().join("account-preferences.json");
    let old = fs::read(&path).unwrap();
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    gateway.reply(snapshot("one", true));
    assert!(account.relocate_platform(&Secrets).is_err());
    fs::remove_dir(&path).unwrap();
    fs::write(&path, old).unwrap();
    let reopened = DesktopAccount::open(root.path(), vault.clone(), gateway).unwrap();
    assert!(
        reopened
            .relocate_platform(&Secrets)
            .unwrap()
            .already_relocated
    );
    let preferences: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    assert_eq!(preferences["origin"], DEFAULT_ORIGIN);
    let backup = fs::read_dir(root.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.extension()
                .is_some_and(|extension| extension == "dpapi")
        })
        .unwrap();
    let bytes = fs::read(backup).unwrap();
    assert!(serde_json::from_slice::<Value>(&bytes).is_err());
    let old: AccountSecrets = serde_json::from_slice(
        &vault
            .unseal(&bytes, b"VideoPublisherDesktop.PlatformRelocationBackup.v1")
            .unwrap(),
    )
    .unwrap();
    assert_eq!(old.session.unwrap().origin, "https://127.0.0.1");
}

#[test]
fn relocation_rejects_corrupt_future_and_foreign_workspaces_without_switching() {
    for fault in ["corrupt", "future", "foreign"] {
        let root = tempfile::tempdir().unwrap();
        let (account, gateway, store) = local(root.path(), Arc::new(TestStorage::default()));
        store
            .add(Job {
                name: "unchanged".into(),
                ..Default::default()
            })
            .unwrap();
        let source = store.root().to_path_buf();
        let db = rusqlite::Connection::open(source.join("workspace.sqlite3")).unwrap();
        match fault {
            "corrupt" => {
                db.execute("UPDATE jobs SET body='broken-json'", [])
                    .unwrap();
            }
            "future" => {
                db.pragma_update(None, "user_version", 999).unwrap();
            }
            _ => {
                db.execute("UPDATE workspace_owner SET body='{}'", [])
                    .unwrap();
            }
        }
        drop(db);
        let before = fs::read(source.join("workspace.sqlite3")).unwrap();
        gateway.reply(snapshot("one", true));
        assert!(account.relocate_platform(&Secrets).is_err(), "{fault}");
        assert_eq!(account.workspace_path().unwrap(), source);
        assert_eq!(fs::read(source.join("workspace.sqlite3")).unwrap(), before);
        assert_eq!(
            fs::read_dir(root.path().join("profiles")).unwrap().count(),
            1
        );
    }
}

#[test]
fn relocation_never_overwrites_a_changed_uncommitted_target() {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(FallibleVault::default());
    let (account, gateway, store) = local(root.path(), vault.clone());
    vault.fail.store(true, Ordering::SeqCst);
    gateway.reply(snapshot("one", true));
    assert!(account.relocate_platform(&Secrets).is_err());
    let target = fs::read_dir(root.path().join("profiles"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.join("platform-relocation.json").exists())
        .unwrap();
    fs::write(target.join("later-file"), b"preserve-target-change").unwrap();
    vault.fail.store(false, Ordering::SeqCst);
    gateway.reply(snapshot("one", true));
    assert_eq!(
        account.relocate_platform(&Secrets).err().unwrap().code,
        "platform_relocation_workspace"
    );
    assert_eq!(
        fs::read(target.join("later-file")).unwrap(),
        b"preserve-target-change"
    );
    assert_eq!(account.workspace_path().unwrap(), store.root());
}

#[test]
fn relocation_rejects_invalid_google_ciphertext_and_preserves_external_ai_address() {
    for corrupt in [true, false] {
        let root = tempfile::tempdir().unwrap();
        let (account, gateway, store) = local(root.path(), Arc::new(TestStorage::default()));
        store
            .update_settings(|settings| {
                settings.ai_base_url = "https://external.example.test/v1".into();
                Ok(())
            })
            .unwrap();
        store
            .save_google_application(&GoogleClient {
                client_id: "retained.apps.googleusercontent.com".into(),
                client_secret: "synthetic-secret".into(),
            })
            .unwrap();
        if corrupt {
            let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
            db.execute("UPDATE google_applications SET encrypted_secret=x'00'", [])
                .unwrap();
        }
        gateway.reply(snapshot("one", true));
        let result = account.relocate_platform(&Secrets);
        if corrupt {
            assert_eq!(result.err().unwrap().code, "synthetic_decryption");
            assert_eq!(account.workspace_path().unwrap(), store.root());
            assert_eq!(
                fs::read_dir(root.path().join("profiles")).unwrap().count(),
                1
            );
        } else {
            result.unwrap();
            let path = account.workspace_path().unwrap();
            let migrated = account
                .open_workspace(root.path(), Secrets.workspace(&path))
                .unwrap();
            assert_eq!(
                migrated.settings().unwrap().ai_base_url,
                "https://external.example.test/v1"
            );
            assert_eq!(
                migrated
                    .ai_request_base("https://external.example.test/v1")
                    .unwrap(),
                "https://external.example.test/v1"
            );
        }
    }
}
