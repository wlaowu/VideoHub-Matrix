use super::*;

const FILE: &str = r#"{"format":"videobuddy-license","payload":"synthetic-redeemable-content","signature":"synthetic"}"#;

fn activation(gateway: &Gateway, owner: &str, version: u8, repeated: bool) {
    gateway.replies.lock().unwrap().push_back(Ok(AccountReply {
        status: 200,
        body: json!({"protocolVersion":5,"productsVersion":1,"licenseVersion":version,"profile":"staging",
            "data":{"snapshot":snapshot(owner,true),"license":{"id":"synthetic-license","product":"videobuddy-publisher","deviceLimit":1,"alreadyActivated":repeated}}}),
    }));
}

#[test]
fn license_import_uses_current_session_and_persists_only_verified_entitlement() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    gateway.reply(snapshot("owner", false));
    let status = account.login("person@example.test", "synthetic").unwrap();
    let scope = status.session_scope.unwrap();
    activation(&gateway, "owner", 1, false);
    let result = account.import_license(FILE, &scope).unwrap();
    assert!(result.access.unwrap().can_start);
    assert_eq!(result.message, "授权文件已激活，发布权限已更新。");
    assert_eq!(
        gateway.calls.lock().unwrap().last().unwrap().0,
        "POST /products/publisher/license/activate"
    );
    assert!(
        !String::from_utf8(vault.0.lock().unwrap().clone())
            .unwrap()
            .contains("synthetic-redeemable-content")
    );
    activation(&gateway, "owner", 1, true);
    assert!(
        account
            .import_license(FILE, &scope)
            .unwrap()
            .message
            .contains("不会延长")
    );
    drop(account);
    let reopened = DesktopAccount::open(root.path(), vault, gateway.clone()).unwrap();
    gateway.reply(snapshot("owner", true));
    assert!(reopened.refresh().unwrap().access.unwrap().can_start);
}

#[test]
fn license_import_rejects_invalid_file_and_stale_session_before_network() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(root.path());
    gateway.reply(snapshot("owner", false));
    let scope = account
        .login("person@example.test", "synthetic")
        .unwrap()
        .session_scope
        .unwrap();
    for input in [String::new(), "{}".into(), "x".repeat(16385)] {
        assert_eq!(
            account.import_license(&input, &scope).err().unwrap().code,
            "LICENSE_FILE_INVALID"
        );
    }
    assert_eq!(
        account
            .import_license(FILE, "older-login")
            .err()
            .unwrap()
            .code,
        "license_account_changed"
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn license_import_keeps_original_session_on_unknown_and_rejects_wrong_owner_or_version() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, vault) = fixture(root.path());
    gateway.reply(snapshot("owner", false));
    let scope = account
        .login("person@example.test", "synthetic")
        .unwrap()
        .session_scope
        .unwrap();
    let original = vault.0.lock().unwrap().clone();
    gateway.network_failure();
    assert_eq!(
        account.import_license(FILE, &scope).err().unwrap().code,
        "license_import_unconfirmed"
    );
    for (owner, version) in [("another-owner", 1), ("owner", 2)] {
        activation(&gateway, owner, version, false);
        assert_eq!(
            account.import_license(FILE, &scope).err().unwrap().code,
            "account_protocol_invalid"
        );
        assert_eq!(*vault.0.lock().unwrap(), original);
    }
    for (status, code) in [
        (404, "ROUTE_NOT_FOUND"),
        (409, "LICENSE_BOUND_TO_OTHER_ACCOUNT"),
        (403, "LICENSE_REVOKED"),
        (503, "PRODUCT_LICENSE_UNAVAILABLE"),
    ] {
        gateway.replies.lock().unwrap().push_back(Ok(AccountReply {
            status,
            body: json!({"code":code}),
        }));
        let error = account.import_license(FILE, &scope).err().unwrap();
        assert_eq!(
            error.code,
            if status == 404 {
                "PRODUCT_LICENSE_UNAVAILABLE"
            } else {
                code
            }
        );
        assert!(!error.message.contains("synthetic-redeemable-content"));
        assert_eq!(*vault.0.lock().unwrap(), original);
    }
    assert!(account.status().unwrap().logged_in);
    assert!(!account.status().unwrap().access.unwrap().can_start);
}
