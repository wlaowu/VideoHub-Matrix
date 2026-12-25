use super::*;
use crate::publisher::{GoogleAccount, GoogleState, GoogleToken, SecretStorage, Workspace};
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

#[derive(Default)]
pub(crate) struct TestStorage {
    bytes: Mutex<Vec<u8>>,
    fail: AtomicBool,
    fail_write: AtomicBool,
}
impl SecretStorage for TestStorage {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.bytes.lock().unwrap().clone())
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        if self.fail_write.load(Ordering::SeqCst) {
            return Err(Error::business(
                "synthetic_write_failure",
                "合成安全存储失败",
            ));
        }
        *self.bytes.lock().unwrap() = value.to_vec();
        Ok(())
    }
    fn seal(&self, plaintext: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        if self.fail.load(Ordering::SeqCst) {
            return Err(Error::business("synthetic_failure", "合成加密失败"));
        }
        let mut nonce = [0; 12];
        getrandom::fill(&mut nonce).unwrap();
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &[7; 32]).unwrap());
        let mut bytes = plaintext.to_vec();
        key.seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(entropy),
            &mut bytes,
        )
        .unwrap();
        Ok([nonce.as_slice(), &bytes].concat())
    }
    fn unseal(&self, ciphertext: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        let invalid = || Error::business("synthetic_decryption", "合成域不匹配");
        let nonce: [u8; 12] = ciphertext
            .get(..12)
            .ok_or_else(invalid)?
            .try_into()
            .map_err(|_| invalid())?;
        let mut bytes = ciphertext[12..].to_vec();
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &[7; 32]).unwrap());
        key.open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(entropy),
            &mut bytes,
        )
        .map(|v| v.to_vec())
        .map_err(|_| invalid())
    }
}
fn owner(id: &str) -> Owner {
    Owner {
        origin: "https://accounts.example.invalid".into(),
        product_id: "publisher".into(),
        account_id: id.into(),
    }
}
fn client(secret: &str) -> GoogleClient {
    validate_google_client("synthetic.apps.googleusercontent.com", secret).unwrap()
}
fn workspace(root: &std::path::Path, storage: Arc<TestStorage>) -> Workspace {
    Workspace::open(root, &root.join("out"), Some(owner("one")), storage, false).unwrap()
}

#[test]
fn python_entropy_vectors_include_exact_spacing_unicode_and_unowned_identity() {
    use base64::Engine;
    let bytes = include_bytes!("../../../../../contracts/fixtures/google-crypto-vectors.json");
    let value: serde_json::Value = serde_json::from_slice(bytes).unwrap();
    for case in value["application_vectors"].as_array().unwrap() {
        let owner: Option<Owner> = serde_json::from_value(case["owner"].clone()).unwrap();
        let entropy =
            google_application_entropy(case["client_id"].as_str().unwrap(), owner.as_ref());
        assert_eq!(
            String::from_utf8(entropy.clone()).unwrap(),
            case["entropy_text"]
        );
        assert_eq!(
            base64::engine::general_purpose::STANDARD.encode(&entropy),
            case["entropy_base64"]
        );
    }
}

#[test]
fn configuration_accepts_only_complete_installed_credentials_with_bounded_bytes() {
    let valid = br#"{"installed":{"client_id":"synthetic.apps.googleusercontent.com","client_secret":"synthetic-secret","token_uri":"https://untrusted.invalid/token"}}"#;
    assert!(parse_client(valid).is_ok());
    assert!(parse_client(&[&[0xef, 0xbb, 0xbf], valid.as_slice()].concat()).is_ok());
    for bad in [br#"{"web":{}}"#.as_slice(), br#"{"access_token":"x"}"#, br#"{"installed":{"client_id":"synthetic.apps.googleusercontent.com","client_secret":"***masked***"}}"#] { assert!(parse_client(bad).is_err()); }
    assert_eq!(
        parse_client(&vec![b' '; 32769]).unwrap_err().code,
        "google_configuration_large"
    );
    for (id, secret) in [
        (".apps.googleusercontent.com", "synthetic-secret"),
        ("x/y.apps.googleusercontent.com", "synthetic-secret"),
        ("x.apps.googleusercontent.com", "short"),
        ("x.apps.googleusercontent.com", "secret\nnewline"),
    ] {
        assert!(validate_google_client(id, secret).is_err());
    }
}

#[test]
fn library_is_ciphertext_only_and_selection_survives_reopen() {
    let root = tempfile::tempdir().unwrap();
    let storage = Arc::new(TestStorage::default());
    let store = workspace(root.path(), storage.clone());
    store
        .save_google_application(&client("synthetic-secret-new"))
        .unwrap();
    let dto = serde_json::to_string(&store.google_applications().unwrap()).unwrap();
    assert!(!dto.contains("secret"));
    let db = rusqlite::Connection::open(root.path().join("workspace.sqlite3")).unwrap();
    let (kind, encrypted): (String, Vec<u8>) = db
        .query_row(
            "SELECT typeof(encrypted_secret),encrypted_secret FROM google_applications",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(kind, "blob");
    assert!(!encrypted.windows(20).any(|v| v == b"synthetic-secret-new"));
    drop(store);
    let reopened = workspace(root.path(), storage.clone());
    assert_eq!(
        reopened.settings().unwrap().selected_google_application,
        client("synthetic-secret-new").client_id
    );
    assert_eq!(
        reopened
            .google_application(&client("synthetic-secret-new").client_id)
            .unwrap()
            .client_secret,
        "synthetic-secret-new"
    );
    assert!(
        storage
            .unseal(
                &encrypted,
                &google_application_entropy(
                    &client("synthetic-secret-new").client_id,
                    Some(&owner("other"))
                )
            )
            .is_err()
    );
    assert!(
        Workspace::open(
            root.path(),
            root.path(),
            Some(owner("other")),
            storage,
            false
        )
        .is_err()
    );
}

#[test]
fn updating_application_keeps_old_fixed_credentials_tokens_and_channel_binding() {
    let root = tempfile::tempdir().unwrap();
    let storage = Arc::new(TestStorage::default());
    let store = workspace(root.path(), storage);
    store
        .set_secret("google_client", Some(&client("synthetic-secret-old")))
        .unwrap();
    store.set_secret("google_token_existing",Some(&serde_json::json!({"access_token":"preserved-token","refresh_token":"preserved-refresh"}))).unwrap();
    store
        .update_settings(|s| {
            s.google_accounts.push(GoogleAccount {
                id: "existing".into(),
                label: "原账号".into(),
                channels: vec![],
                state: GoogleState::Connected,
                updated_at: 1.0,
            });
            s.selected_google_account = "existing".into();
            Ok(())
        })
        .unwrap();
    store
        .save_google_application(&client("synthetic-secret-new"))
        .unwrap();
    assert_eq!(
        store
            .google_account_client("existing")
            .unwrap()
            .unwrap()
            .client_secret,
        "synthetic-secret-old"
    );
    assert_eq!(
        store
            .google_application(&client("synthetic-secret-new").client_id)
            .unwrap()
            .client_secret,
        "synthetic-secret-new"
    );
    assert_eq!(
        store
            .secret::<GoogleToken>("google_token_existing")
            .unwrap()
            .unwrap()
            .access_token,
        "preserved-token"
    );
    assert_eq!(
        store.settings().unwrap().selected_google_account,
        "existing"
    );
    store.migrate_google_applications().unwrap();
    assert_eq!(
        store
            .google_application(&client("synthetic-secret-new").client_id)
            .unwrap()
            .client_secret,
        "synthetic-secret-new"
    );
}

#[test]
fn encryption_and_sql_failures_leave_previous_application_and_choice() {
    let root = tempfile::tempdir().unwrap();
    let storage = Arc::new(TestStorage::default());
    let store = workspace(root.path(), storage.clone());
    store
        .save_google_application(&client("synthetic-secret-old"))
        .unwrap();
    storage.fail.store(true, Ordering::SeqCst);
    assert!(
        store
            .save_google_application(&client("synthetic-secret-new"))
            .is_err()
    );
    storage.fail.store(false, Ordering::SeqCst);
    let db = rusqlite::Connection::open(root.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER synthetic_failure BEFORE UPDATE ON settings BEGIN SELECT RAISE(FAIL,'synthetic'); END; CREATE TRIGGER synthetic_insert_failure BEFORE INSERT ON settings BEGIN SELECT RAISE(FAIL,'synthetic'); END;").unwrap();
    assert!(
        store
            .save_google_application(&client("synthetic-secret-new"))
            .is_err()
    );
    assert_eq!(
        store
            .google_application(&client("synthetic-secret-new").client_id)
            .unwrap()
            .client_secret,
        "synthetic-secret-old"
    );
    assert!(
        store
            .select_google_application("missing.apps.googleusercontent.com")
            .is_err()
    );
}

fn synthetic_token(access: &str) -> GoogleToken {
    GoogleToken {
        access_token: access.into(),
        refresh_token: "synthetic-refresh".into(),
        expires_at: super::super::now() + 3600.0,
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/youtube.force-ssl".into(),
        token_type: "Bearer".into(),
    }
}
fn synthetic_channels() -> Vec<super::super::Channel> {
    vec![super::super::Channel {
        id: "UC-same".into(),
        name: "同一频道".into(),
        ..Default::default()
    }]
}

#[test]
fn same_channel_with_other_application_is_a_distinct_identity_and_fixed_versions_survive() {
    use super::super::GooglePool;
    let root = tempfile::tempdir().unwrap();
    let store = workspace(root.path(), Arc::new(TestStorage::default()));
    let first = client("first-secret");
    store.save_google_application(&first).unwrap();
    let account = GooglePool::new(&store)
        .register_with_client(
            &synthetic_token("first-token"),
            synthetic_channels(),
            "",
            &first,
        )
        .unwrap();
    let second =
        validate_google_client("other.apps.googleusercontent.com", "other-secret").unwrap();
    store.save_google_application(&second).unwrap();
    let other = GooglePool::new(&store)
        .register_with_client(
            &synthetic_token("other-token"),
            synthetic_channels(),
            "",
            &second,
        )
        .unwrap();
    assert_ne!(account, other);
    assert_eq!(store.settings().unwrap().google_accounts.len(), 2);
    assert_eq!(
        store
            .google_account_client(&account)
            .unwrap()
            .unwrap()
            .client_id,
        first.client_id
    );
    assert_eq!(
        store
            .google_account_token(&account)
            .unwrap()
            .unwrap()
            .access_token,
        "first-token"
    );
    store
        .save_google_application(&client("rotated-secret"))
        .unwrap();
    assert_eq!(
        store
            .google_account_client(&account)
            .unwrap()
            .unwrap()
            .client_secret,
        "first-secret"
    );
    assert_eq!(
        store
            .google_account_client(&other)
            .unwrap()
            .unwrap()
            .client_secret,
        "other-secret"
    );
}

#[test]
fn immutable_credential_generation_survives_failed_publication_and_reopen_without_applying_orphan()
{
    use super::super::GooglePool;
    let root = tempfile::tempdir().unwrap();
    let storage = Arc::new(TestStorage::default());
    let store = workspace(root.path(), storage.clone());
    let config = client("first-secret");
    store.save_google_application(&config).unwrap();
    let account = GooglePool::new(&store)
        .register_with_client(
            &synthetic_token("first-token"),
            synthetic_channels(),
            "",
            &config,
        )
        .unwrap();
    storage.fail_write.store(true, Ordering::SeqCst);
    assert!(
        GooglePool::new(&store)
            .register_with_client(
                &synthetic_token("failed-write"),
                synthetic_channels(),
                &account,
                &config
            )
            .is_err()
    );
    storage.fail_write.store(false, Ordering::SeqCst);
    let db = rusqlite::Connection::open(root.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TABLE synthetic_commit_failure(id TEXT PRIMARY KEY,parent TEXT REFERENCES google_applications(client_id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER synthetic_late_commit AFTER INSERT ON settings BEGIN INSERT INTO synthetic_commit_failure VALUES('pending','missing'); END;").unwrap();
    assert!(
        GooglePool::new(&store)
            .register_with_client(
                &synthetic_token("orphan-token"),
                synthetic_channels(),
                &account,
                &config
            )
            .is_err()
    );
    assert_eq!(
        store
            .google_account_token(&account)
            .unwrap()
            .unwrap()
            .access_token,
        "first-token"
    );
    let secrets: serde_json::Value = serde_json::from_slice(&storage.read().unwrap()).unwrap();
    assert!(
        secrets
            .as_object()
            .unwrap()
            .values()
            .any(|v| v["token"]["access_token"] == "orphan-token")
    );
    db.execute_batch("DROP TRIGGER synthetic_late_commit; DROP TABLE synthetic_commit_failure;")
        .unwrap();
    drop(store);
    let reopened = workspace(root.path(), storage);
    assert_eq!(
        reopened
            .google_account_token(&account)
            .unwrap()
            .unwrap()
            .access_token,
        "first-token"
    );
    assert_eq!(reopened.settings().unwrap().google_accounts.len(), 1);
}

#[test]
fn removal_intent_survives_failed_secret_write_and_restart_completes_only_that_account() {
    use super::super::GooglePool;
    let root = tempfile::tempdir().unwrap();
    let storage = Arc::new(TestStorage::default());
    let store = workspace(root.path(), storage.clone());
    let config = client("first-secret");
    store.save_google_application(&config).unwrap();
    let account = GooglePool::new(&store)
        .register_with_client(
            &synthetic_token("first-token"),
            synthetic_channels(),
            "",
            &config,
        )
        .unwrap();
    GooglePool::new(&store)
        .register_with_client(
            &synthetic_token("second-generation"),
            synthetic_channels(),
            &account,
            &config,
        )
        .unwrap();
    storage.fail_write.store(true, Ordering::SeqCst);
    assert!(GooglePool::new(&store).remove(&account).is_err());
    let settings = store.settings().unwrap();
    assert_eq!(settings.google_accounts[0].state, GoogleState::Disconnected);
    assert_eq!(
        settings.google_removals.as_slice(),
        std::slice::from_ref(&account)
    );
    assert!(store.google_account_client(&account).is_err());
    storage.fail_write.store(false, Ordering::SeqCst);
    drop(store);
    let reopened = Workspace::open(
        root.path(),
        root.path(),
        Some(owner("one")),
        storage.clone(),
        true,
    )
    .unwrap();
    assert!(reopened.settings().unwrap().google_accounts.is_empty());
    assert!(reopened.settings().unwrap().google_removals.is_empty());
    let secrets: serde_json::Value = serde_json::from_slice(&storage.read().unwrap()).unwrap();
    assert!(!secrets.to_string().contains("second-generation"));
    assert!(!secrets.to_string().contains("first-token"));
    assert_eq!(reopened.google_applications().unwrap().len(), 1);
}
