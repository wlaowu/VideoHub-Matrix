use super::*;
use std::collections::VecDeque;
mod import_license;
mod legacy_google;
mod legacy_v060;
mod publisher_billing;
mod recovery;
mod relocation;
mod resource_library;
mod v060_ai;
mod v060_records;
mod youtube_session;

#[derive(Default)]
struct MemorySecrets(Mutex<Vec<u8>>);
impl SecretStorage for MemorySecrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = value.to_vec();
        Ok(())
    }
}
#[derive(Default)]
struct Gateway {
    replies: Mutex<VecDeque<Result<AccountReply>>>,
    calls: Mutex<Vec<(String, Option<Value>)>>,
    connections: Mutex<Vec<(String, String)>>,
}
impl Gateway {
    fn reply(&self, data: Value) {
        self.replies.lock().unwrap().push_back(Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":data}),
        }));
    }
    fn unauthorized(&self) {
        self.replies.lock().unwrap().push_back(Ok(AccountReply {
            status: 401,
            body: json!({"code":"SESSION_EXPIRED"}),
        }));
    }
    fn network_failure(&self) {
        self.replies.lock().unwrap().push_back(Err(Error::business(
            "account_network",
            "无法连接管理平台。",
        )));
    }
}
impl AccountGateway for Gateway {
    fn request(
        &self,
        origin: &str,
        proxy: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        _: Option<&str>,
    ) -> Result<AccountReply> {
        self.connections
            .lock()
            .unwrap()
            .push((origin.into(), proxy.into()));
        self.calls
            .lock()
            .unwrap()
            .push((format!("{method} {path}"), body.cloned()));
        self.replies
            .lock()
            .unwrap()
            .pop_front()
            .expect("unexpected network request")
    }
}
fn snapshot(account: &str, can_start: bool) -> Value {
    json!({"productId":"publisher","account":{"id":account,"email":"person@example.test"},"session":{"id":"session-1","expiresAt":"2099-01-01T00:00:00Z"},"access":{"state":"active","expiresAt":"2099-01-01T00:00:00Z","operatorExempt":false,"canStart":can_start},"sessionToken":"a".repeat(64)})
}

#[test]
fn native_updates_require_live_authorization_and_gate_work_until_checked() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    let gate = Arc::new(crate::updates::UpdateGate::new(true));
    let account = account.with_update_gate(gate.clone());
    assert!(account.authorize_update().is_err());
    gateway.reply(snapshot("owner", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    assert_eq!(
        account.require_work().err().unwrap().code,
        "update_required"
    );
    gateway.reply(snapshot("owner", true));
    let permit = account.authorize_update().unwrap();
    gate.finish(&permit, false).unwrap();
    account.require_work().unwrap();
    gateway.reply(snapshot("owner", false));
    assert!(account.authorize_update().is_err());
    assert!(gate.validate(&permit).is_err());
    assert!(account.preflight_access(None).is_err());
}

#[test]
fn registration_input_alias_explains_duplicate_account_instead_of_platform_failure() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    gateway.replies.lock().unwrap().push_back(Ok(AccountReply {
        status: 409,
        body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","code":"INPUT_INVALID","error":"邮箱已注册，请登录或找回密码。"}),
    }));
    let error = account
        .register("person@example.test", "synthetic-password", "123456")
        .unwrap_err();
    assert_eq!(error.code, "ACCOUNT_EXISTS");
    assert_eq!(error.message, "邮箱已经注册，请直接登录。");
    assert_eq!(error.http_status, Some(409));
    assert!(!account.status().unwrap().has_saved_session);
    assert!(vault.0.lock().unwrap().is_empty());
}

#[test]
fn registration_validation_success_and_existing_error_codes_keep_their_meaning() {
    for (status, code, expected) in [
        (409, "ACCOUNT_EXISTS", "ACCOUNT_EXISTS"),
        (400, "INPUT_INVALID", "INPUT_INVALID"),
        (503, "SERVICE_UNAVAILABLE", "account_service_error"),
    ] {
        let root = tempfile::tempdir().unwrap();
        let (account, gateway, _) = fixture(root.path());
        gateway.replies.lock().unwrap().push_back(Ok(AccountReply {
            status,
            body: json!({"code":code}),
        }));
        let error = account
            .register("person@example.test", "synthetic-password", "123456")
            .unwrap_err();
        assert_eq!(error.code, expected);
        assert_eq!(error.http_status, Some(status));
    }
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    gateway.reply(json!({"ok":true,"email":"person@example.test"}));
    let result = account
        .register("person@example.test", "synthetic-password", "123456")
        .unwrap();
    assert_eq!(result["ok"], true);
    assert!(!account.status().unwrap().has_saved_session);
}

#[test]
fn duplicate_registration_alias_does_not_apply_to_verification_or_other_failures() {
    for status in [400, 409, 503] {
        let root = tempfile::tempdir().unwrap();
        let (account, gateway, _) = fixture(root.path());
        gateway.replies.lock().unwrap().push_back(Ok(AccountReply {
            status,
            body: json!({"code":"INPUT_INVALID"}),
        }));
        let error = account
            .verification("person@example.test", "register")
            .unwrap_err();
        assert_eq!(error.code, "INPUT_INVALID");
        assert_ne!(error.message, "邮箱已经注册，请直接登录。");
    }
}
fn fixture(root: &Path) -> (DesktopAccount, Arc<Gateway>, Arc<MemorySecrets>) {
    let gateway = Arc::new(Gateway::default());
    let vault = Arc::new(MemorySecrets::default());
    let account = DesktopAccount::open(root, vault.clone(), gateway.clone()).unwrap();
    (account, gateway, vault)
}

#[test]
fn built_in_connection_stays_private_and_profile_key_keeps_identity_boundaries() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    let signed_out = serde_json::to_value(account.status().unwrap()).unwrap();
    assert!(signed_out["profile_key"].is_null());
    assert!(signed_out.get("origin").is_none());
    assert!(signed_out.get("proxy").is_none());
    gateway.reply(snapshot("one", true));
    let status = account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    assert_eq!(
        gateway.connections.lock().unwrap()[0],
        (DEFAULT_ORIGIN.into(), String::new())
    );
    let key = status.profile_key.clone().unwrap();
    assert_eq!(key, account.profile_key().unwrap());
    let public = serde_json::to_value(status).unwrap();
    assert!(public.get("origin").is_none());
    assert!(public.get("proxy").is_none());
    assert!(!public.to_string().contains(DEFAULT_ORIGIN));
    drop(account);
    let reopened = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    assert!(reopened.status().unwrap().profile_key.is_none());
    gateway.reply(snapshot("one", true));
    assert_eq!(
        reopened.refresh().unwrap().profile_key.as_deref(),
        Some(key.as_str())
    );

    let another_root = tempfile::tempdir().unwrap();
    let (another, another_gateway, _) = fixture(another_root.path());
    another.configure("https://other.example.test", "").unwrap();
    another_gateway.reply(snapshot("one", true));
    assert_ne!(
        another
            .login("person@example.test", "synthetic-password")
            .unwrap()
            .profile_key
            .as_deref(),
        Some(key.as_str())
    );
}

#[test]
fn login_identity_uses_original_unicode_casefold_instead_of_lowercase() {
    for (input, reported, valid) in [
        (" Straße@example.test ", "STRASSE@example.test", true),
        ("Σςσ@example.test", "σσσ@example.test", true),
        ("İ@example.test", "i\u{307}@example.test", true),
        ("İ@example.test", "i@example.test", false),
    ] {
        let root = tempfile::tempdir().unwrap();
        let (account, gateway, vault) = fixture(root.path());
        account
            .configure("https://platform.example.test", "")
            .unwrap();
        let mut reply = snapshot("one", true);
        reply["account"]["email"] = json!(reported);
        gateway.reply(reply);
        assert_eq!(account.login(input, "synthetic").is_ok(), valid);
        assert_eq!(account.status().unwrap().logged_in, valid);
        assert_eq!(!vault.0.lock().unwrap().is_empty(), valid);
    }
}

#[test]
fn reopened_session_is_hidden_until_verified_and_workspace_is_per_identity() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    account
        .configure("https://platform.example.test", "")
        .unwrap();
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let key = account.profile_key().unwrap();
    let ws = account
        .open_workspace(
            &root.path().join("videos"),
            Arc::new(MemorySecrets::default()),
        )
        .unwrap();
    ws.add(super::super::Job {
        title: "only-one".into(),
        ..Default::default()
    })
    .unwrap();
    assert_eq!(
        ws.settings().unwrap().ai_base_url,
        "https://platform.example.test/ai/v1"
    );
    drop(ws);
    drop(account);
    let account = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    let status = account.status().unwrap();
    assert!(status.has_saved_session);
    assert!(!status.logged_in);
    assert!(status.account.is_none());
    assert!(
        account
            .open_workspace(root.path(), Arc::new(MemorySecrets::default()))
            .is_err()
    );
    gateway.reply(snapshot("one", true));
    account.refresh().unwrap();
    assert_eq!(account.profile_key().unwrap(), key);
    gateway.reply(json!({"productId":"publisher","loggedOut":true}));
    assert!(account.logout().unwrap().remote_revoked);
    gateway.reply(snapshot("two", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    assert_ne!(account.profile_key().unwrap(), key);
    assert!(
        account
            .open_workspace(
                &root.path().join("videos"),
                Arc::new(MemorySecrets::default())
            )
            .unwrap()
            .jobs()
            .unwrap()
            .is_empty()
    );
}
#[test]
fn permission_and_refresh_failures_preserve_original_semantics() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    gateway.reply(snapshot("one", false));
    account.login("person@example.test", "x").unwrap();
    assert_eq!(
        account.require_work().err().unwrap().code,
        "PRODUCT_ACCESS_REQUIRED"
    );
    gateway.network_failure();
    assert!(account.refresh().is_err());
    assert!(account.status().unwrap().has_saved_session);
    assert!(!account.status().unwrap().online);
    gateway.reply(snapshot("two", true));
    assert!(account.refresh().is_err());
    assert_eq!(account.status().unwrap().account.unwrap().id, "one");
    gateway.unauthorized();
    assert_eq!(account.refresh().err().unwrap().code, "SESSION_EXPIRED");
    assert!(!account.status().unwrap().has_saved_session);
    assert!(account.status().unwrap().account.is_none());
}
#[test]
fn malformed_login_and_protocol_are_not_saved() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    gateway.reply(snapshot("one", true));
    assert!(account.login("wrong@example.test", "x").is_err());
    assert!(vault.read().unwrap().is_empty());
    gateway.replies.lock().unwrap().push_back(Ok(AccountReply{status:200,body:json!({"protocolVersion":4,"productsVersion":1,"profile":"staging","data":snapshot("one",true)})}));
    assert!(account.login("person@example.test", "x").is_err());
    assert!(!account.status().unwrap().has_saved_session);
    assert!(account.verification("a@b", "unknown").is_err());
    assert_eq!(gateway.calls.lock().unwrap().len(), 2);
}
#[test]
fn expired_access_blocks_work_but_operator_exemption_matches_source() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    let mut data = snapshot("one", true);
    data["access"]["expiresAt"] = json!("2000-01-01T00:00:00Z");
    gateway.reply(data.clone());
    account.login("person@example.test", "x").unwrap();
    assert!(account.require_work().is_err());
    data["access"]["operatorExempt"] = json!(true);
    gateway.reply(data);
    account.refresh().unwrap();
    assert!(account.require_work().is_ok());
    gateway.network_failure();
    let result = account.logout().unwrap();
    assert!(result.local_cleared);
    assert!(!result.remote_revoked);
    assert!(!account.status().unwrap().has_saved_session);
}
#[test]
fn address_contract_accepts_only_secure_origin_or_loopback() {
    for value in [
        "https://example.test/",
        "http://127.0.0.1:8181",
        "http://[::1]:8181",
        "http://localhost",
    ] {
        assert!(account_origin(value).is_ok(), "{value}");
    }
    for value in [
        "http://example.test",
        "https://u:p@example.test",
        "https://example.test/login",
        "https://example.test?key=x",
        "file:///a",
    ] {
        assert!(account_origin(value).is_err(), "{value}");
    }
}

#[test]
fn legacy_claim_is_explicit_preserves_binding_and_locks_ownership() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    let legacy_secrets = Arc::new(MemorySecrets::default());
    let legacy = Workspace::open(
        root.path(),
        &root.path().join("legacy-output"),
        None,
        legacy_secrets.clone(),
        false,
    )
    .unwrap();
    legacy
        .set_secret(
            "google_token",
            Some(&json!({"refresh_token":"synthetic-old"})),
        )
        .unwrap();
    let old = legacy
        .add(crate::publisher::Job {
            state: crate::publisher::JobState::Waiting,
            youtube_id: "existing-video".into(),
            ..Default::default()
        })
        .unwrap();
    legacy
        .update_settings(|s| {
            s.google_status_sync = true;
            Ok(())
        })
        .unwrap();
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "x").unwrap();
    let target_secrets = Arc::new(MemorySecrets::default());
    let target = account
        .open_workspace(&root.path().join("videos"), target_secrets)
        .unwrap();
    assert!(
        account
            .claim_legacy(&target, false, legacy_secrets.as_ref(), root.path())
            .is_err()
    );
    assert!(target.secret::<Value>("google_token").unwrap().is_none());
    let result = account
        .claim_legacy(&target, true, legacy_secrets.as_ref(), root.path())
        .unwrap();
    assert_eq!(result.imported, 1);
    assert!(!result.already_claimed);
    let job = target.get(&old.id).unwrap();
    assert_eq!(job.youtube_id, "existing-video");
    assert_eq!(job.state, crate::publisher::JobState::Paused);
    assert_eq!(job.owner_id.as_deref(), Some("one"));
    assert!(!target.settings().unwrap().google_status_sync);
    assert_eq!(
        legacy.get(&old.id).unwrap().state,
        crate::publisher::JobState::Waiting
    );
    assert!(legacy.get(&old.id).unwrap().owner_id.is_none());
    assert!(
        account
            .claim_legacy(&target, true, legacy_secrets.as_ref(), root.path())
            .unwrap()
            .already_claimed
    );
    gateway.reply(json!({"productId":"publisher","loggedOut":true}));
    account.logout().unwrap();
    gateway.reply(snapshot("two", true));
    account.login("person@example.test", "x").unwrap();
    let other = account
        .open_workspace(root.path(), Arc::new(MemorySecrets::default()))
        .unwrap();
    assert!(!account.status().unwrap().legacy_available);
    assert!(
        account
            .claim_legacy(&other, true, legacy_secrets.as_ref(), root.path())
            .is_err()
    );
    assert!(other.jobs().unwrap().is_empty());
}

#[test]
fn claim_resumes_after_data_commit_and_rejects_changed_source() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    let legacy_secrets = Arc::new(MemorySecrets::default());
    let legacy = Workspace::open(
        root.path(),
        root.path(),
        None,
        legacy_secrets.clone(),
        false,
    )
    .unwrap();
    legacy.add(crate::publisher::Job::default()).unwrap();
    gateway.reply(snapshot("one", true));
    account.login("person@example.test", "x").unwrap();
    let target_secrets = Arc::new(MemorySecrets::default());
    let target = account.open_workspace(root.path(), target_secrets).unwrap();
    account
        .claim_legacy(&target, true, legacy_secrets.as_ref(), root.path())
        .unwrap();
    // Recreate the exact persisted checkpoint left by interruption after SQLite commit.
    let mut preferences = account.lock().unwrap().preferences.clone();
    preferences.legacy_claim.as_mut().unwrap().state = "pending".into();
    account.save_preferences(&preferences).unwrap();
    drop(account);
    let reopened = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    gateway.reply(snapshot("one", true));
    reopened.refresh().unwrap();
    assert!(
        reopened
            .claim_legacy(&target, true, legacy_secrets.as_ref(), root.path())
            .unwrap()
            .already_claimed
    );
    assert_eq!(target.jobs().unwrap().len(), 1);
    let mut state = reopened.lock().unwrap();
    state.preferences.legacy_claim.as_mut().unwrap().state = "pending".into();
    reopened.save_preferences(&state.preferences).unwrap();
    drop(state);
    legacy.add(crate::publisher::Job::default()).unwrap();
    assert_eq!(
        reopened
            .claim_legacy(&target, true, legacy_secrets.as_ref(), root.path())
            .err()
            .unwrap()
            .code,
        "legacy_changed"
    );
    assert_eq!(target.jobs().unwrap().len(), 1);
}
