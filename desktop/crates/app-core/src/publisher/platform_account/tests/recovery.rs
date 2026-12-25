use super::super::recovery::{RecoveryConfirmation, RecoveryCredentials};
use super::*;

fn credentials(scope: Option<String>) -> RecoveryCredentials {
    RecoveryCredentials {
        email: "person@example.test".into(),
        password: "synthetic-secret".into(),
        session_scope: scope,
    }
}
fn confirmation(scope: Option<String>) -> RecoveryConfirmation {
    RecoveryConfirmation {
        credentials: credentials(scope),
        revision: "b".repeat(64),
        operation_id: new_id(),
        code: "123456".into(),
    }
}
fn reply(gateway: &Gateway, data: Value) {
    gateway.replies.lock().unwrap().push_back(Ok(AccountReply { status: 200,
        body: json!({"protocolVersion":5,"productsVersion":1,"recoveryVersion":1,"profile":"production","requestId":"synthetic-request","data":data}) }));
}
fn restored() -> Value {
    json!({"accountId":"owner","productId":"publisher","status":"restored","expiresAt":"2099-01-01T00:00:00Z"})
}

#[test]
fn prelogin_recovery_uses_native_installation_and_existing_login_without_saving_credentials() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    reply(
        &gateway,
        json!({"revision":"b".repeat(64),"expiresAt":"2099-01-01T00:00:00Z","delivery":"email","retryAfterSeconds":60}),
    );
    account.recovery_code(&credentials(None)).unwrap();
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls[0].0, "POST /products/publisher/license/recovery/code");
    let body = calls[0].1.as_ref().unwrap();
    assert_eq!(
        body["installationId"],
        account.lock().unwrap().preferences.installation_id
    );
    assert_eq!(body["appVersion"], CLIENT_COMPATIBILITY_VERSION);
    drop(calls);
    reply(&gateway, restored());
    gateway.reply(snapshot("owner", true));
    let result = account.recovery_confirm(&confirmation(None)).unwrap();
    assert!(result.logged_in);
    let secrets = String::from_utf8(vault.0.lock().unwrap().clone()).unwrap();
    let preferences = fs::read_to_string(root.path().join("account-preferences.json")).unwrap();
    for secret in ["synthetic-secret", "123456", &"b".repeat(64)] {
        assert!(!secrets.contains(secret));
        assert!(!preferences.contains(secret));
    }
}

#[test]
fn recovery_refuses_stale_scope_and_other_account_before_network() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    gateway.reply(snapshot("owner", false));
    let status = account.login("person@example.test", "synthetic").unwrap();
    assert_eq!(
        account
            .recovery_code(&credentials(None))
            .err()
            .unwrap()
            .code,
        "license_account_changed"
    );
    let mut other = credentials(status.session_scope);
    other.email = "other@example.test".into();
    assert_eq!(
        account.recovery_code(&other).err().unwrap().code,
        "license_account_changed"
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn recovery_checks_protocol_and_does_not_fake_login_after_partial_success() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    gateway.replies.lock().unwrap().push_back(Ok(AccountReply { status: 200,
        body: json!({"protocolVersion":5,"productsVersion":1,"recoveryVersion":2,"profile":"production","requestId":"r","data":restored()}) }));
    assert_eq!(
        account
            .recovery_confirm(&confirmation(None))
            .err()
            .unwrap()
            .code,
        "account_protocol_invalid"
    );
    reply(&gateway, restored());
    gateway.network_failure();
    let result = account.recovery_confirm(&confirmation(None)).unwrap();
    assert!(!result.logged_in);
    assert!(result.message.contains("授权已恢复"));
    assert!(!account.status().unwrap().logged_in);
    gateway.network_failure();
    assert_eq!(
        account
            .recovery_confirm(&confirmation(None))
            .err()
            .unwrap()
            .code,
        "license_recovery_unconfirmed"
    );
}

#[test]
fn status_requires_same_account_session_and_known_reason() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    gateway.reply(snapshot("owner", false));
    account.login("person@example.test", "synthetic").unwrap();
    for (owner, reason) in [("other", "device_mismatch"), ("owner", "new_future_reason")] {
        reply(
            &gateway,
            json!({"accountId":owner,"sessionId":"session-1","reason":reason,"expiresAt":"2099-01-01T00:00:00Z","recoveryAvailable":true}),
        );
        assert_eq!(
            account.license_status().err().unwrap().code,
            "account_protocol_invalid"
        );
    }
    reply(
        &gateway,
        json!({"accountId":"owner","sessionId":"session-1","reason":"device_mismatch","expiresAt":"2099-01-01T00:00:00Z","recoveryAvailable":true}),
    );
    assert!(account.license_status().unwrap().recovery_available);
}

#[test]
fn shared_contract_examples_cross_the_real_native_response_boundary() {
    let examples: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/license-recovery-v1.json"
    )))
    .unwrap();
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    reply(&gateway, examples["code"].clone());
    account.recovery_code(&credentials(None)).unwrap();
    reply(&gateway, examples["confirmed"].clone());
    gateway.reply(snapshot("owner", true));
    assert!(
        account
            .recovery_confirm(&confirmation(None))
            .unwrap()
            .logged_in
    );
    reply(&gateway, examples["status"].clone());
    assert!(account.license_status().unwrap().recovery_available);
}
