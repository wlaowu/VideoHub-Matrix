use super::*;
use serde_json::{Value, json};
use videobuddy_youtube_core::publisher::{
    AccountGateway, AccountReply, GoogleAccount, GoogleClient, GoogleState, Job, Workspace,
};

pub(super) struct LocalAccount;
impl AccountGateway for LocalAccount {
    fn request(
        &self,
        _: &str,
        _: &str,
        _: &str,
        _: &str,
        _: Option<&Value>,
        _: Option<&str>,
    ) -> Result<AccountReply> {
        Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":{
                "productId":"publisher","account":{"id":"synthetic-owner","email":"test@example.test"},
                "session":{"id":"synthetic-session","expiresAt":"2099-01-01T00:00:00Z"},
                "access":{"state":"active","expiresAt":null,"operatorExempt":false,"canStart":true},"sessionToken":"a".repeat(64)
            }}),
        })
    }
}
#[test]
fn v060_native_claim_keeps_received_cache_receipt_and_failed_predecessor_with_dpapi_reopen() {
    use sha2::Digest;
    use videobuddy_youtube_core::publisher::{
        BrandingDraft, GenerationRequest, RequestState, TextProvider,
    };
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("旧版缓存");
    let target_root = root.path().join("new-v060");
    let account = DesktopAccount::open(
        &target_root,
        Arc::new(DpapiVault::new(
            target_root.join("account"),
            "synthetic-v060-account",
        )),
        Arc::new(LocalAccount),
    )
    .unwrap();
    account
        .login("test@example.test", "synthetic-password")
        .unwrap();
    let old_vault = Arc::new(DpapiVault::new(
        source.join("secure"),
        "VideoPublisher.PersonalLocalAI.v1",
    ));
    let old_output = source.join("output");
    let old = Workspace::open(
        &source,
        &old_output,
        Some(account.owner().unwrap()),
        old_vault.clone(),
        false,
    )
    .unwrap();
    old.set_secret("openai_key", Some(&"synthetic-old-key"))
        .unwrap();
    let job = old.add(Job::default()).unwrap();
    let key = "a".repeat(32);
    let receipt:videobuddy_youtube_core::publisher::PlatformAiReceipt=serde_json::from_value(json!({"requestId":key,"taskId":job.id,"operation":"title","state":"succeeded","chargedCredits":0,"mode":"trial","usage":{"totalTokens":null}})).unwrap();
    old.update(&job.id, |j| {
        j.ai_requests.insert(
            "text".into(),
            GenerationRequest {
                key: key.clone(),
                fingerprint: "prior-input".into(),
                state: RequestState::Failed,
                supersedes: Some("b".repeat(32)),
                ..Default::default()
            },
        );
        j.platform_ai_requests.insert("text".into(), receipt);
        Ok(())
    })
    .unwrap();
    let id = "c".repeat(32);
    let folder = old_output.join("频道素材").join(&id);
    std::fs::create_dir_all(&folder).unwrap();
    let raw = b"original-synthetic-cache";
    let cache = folder.join(format!("avatar-{key}.source"));
    std::fs::write(&cache, raw).unwrap();
    old.update_settings(|s| {
        s.text_provider = TextProvider::Platform;
        s.channel_branding = Some(BrandingDraft {
            id: id.clone(),
            name: "旧频道".into(),
            style: "旧风格".into(),
            output_dir: old_output.to_string_lossy().into(),
            requests: std::collections::BTreeMap::from([(
                "avatar".into(),
                GenerationRequest {
                    key: key.clone(),
                    fingerprint: "original-input".into(),
                    state: RequestState::Received,
                    source_sha256: Some(format!("{:x}", sha2::Sha256::digest(raw))),
                    ..Default::default()
                },
            )]),
            ..Default::default()
        });
        Ok(())
    })
    .unwrap();
    drop(old);
    let db_before = std::fs::read(source.join("workspace.sqlite3")).unwrap();
    let factory = VaultFactory {
        root: target_root.clone(),
        youtube: false,
    };
    let path = account.workspace_path().unwrap();
    let storage = factory.workspace(&path);
    let target = account
        .open_workspace(root.path(), storage.clone())
        .unwrap();
    account
        .claim_legacy_from(&target, true, old_vault.as_ref(), root.path(), &source)
        .unwrap();
    drop(target);
    let reopened = account.open_workspace(root.path(), storage).unwrap();
    assert_eq!(
        reopened.settings().unwrap().text_provider,
        TextProvider::Platform
    );
    assert_eq!(
        reopened
            .settings()
            .unwrap()
            .channel_branding
            .unwrap()
            .requests["avatar"]
            .state,
        RequestState::Received
    );
    assert_eq!(
        reopened.get(&job.id).unwrap().ai_requests["text"].supersedes,
        Some("b".repeat(32))
    );
    assert_eq!(
        reopened.get(&job.id).unwrap().platform_ai_requests["text"].request_id,
        key
    );
    assert_eq!(
        reopened.secret::<String>("openai_key").unwrap().as_deref(),
        Some("synthetic-old-key")
    );
    assert_eq!(std::fs::read(cache).unwrap(), raw);
    assert_eq!(
        std::fs::read(source.join("workspace.sqlite3")).unwrap(),
        db_before
    );
}

#[test]
fn actual_windows_dpapi_legacy_library_and_vault_reencrypt_under_current_owner_and_survive_reopen()
{
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("旧工作区");
    let old_vault = Arc::new(DpapiVault::new(
        source.join("secure"),
        "VideoPublisher.PersonalLocalAI.v1",
    ));
    let store = Workspace::open(&source, root.path(), None, old_vault.clone(), false).unwrap();
    let id = "synthetic-native.apps.googleusercontent.com";
    store
        .set_secret(
            "google_client",
            Some(&GoogleClient {
                client_id: id.into(),
                client_secret: "synthetic-fixed-original".into(),
            }),
        )
        .unwrap();
    store
        .update_settings(|s| {
            s.google_accounts.push(GoogleAccount {
                id: "existing".into(),
                label: "旧本地账号".into(),
                channels: vec![],
                state: GoogleState::Disconnected,
                updated_at: 1.0,
            });
            Ok(())
        })
        .unwrap();
    store
        .save_google_application(&GoogleClient {
            client_id: id.into(),
            client_secret: "synthetic-new-library".into(),
        })
        .unwrap();
    let old_job = store.add(Job::default()).unwrap();
    drop(store);
    let before = std::fs::read(source.join("workspace.sqlite3")).unwrap();
    let old_cipher = std::fs::read(source.join("secure/credentials.dpapi")).unwrap();
    let target_root = root.path().join("new");
    let account = DesktopAccount::open(
        &target_root,
        Arc::new(DpapiVault::new(
            target_root.join("account"),
            "synthetic-account",
        )),
        Arc::new(LocalAccount),
    )
    .unwrap();
    account
        .login("test@example.test", "synthetic-password")
        .unwrap();
    let factory = VaultFactory {
        root: target_root.clone(),
        youtube: false,
    };
    let path = target_root
        .join("profiles")
        .join(account.profile_key().unwrap());
    let workspace_vault = factory.workspace(&path);
    let target = account
        .open_workspace(root.path(), workspace_vault.clone())
        .unwrap();
    account
        .claim_legacy_from(&target, true, old_vault.as_ref(), root.path(), &source)
        .unwrap();
    target.migrate_google_applications().unwrap();
    assert_eq!(
        target.google_application(id).unwrap().client_secret,
        "synthetic-new-library"
    );
    assert_eq!(
        target
            .google_account_client("existing")
            .unwrap()
            .unwrap()
            .client_secret,
        "synthetic-fixed-original"
    );
    assert_ne!(
        std::fs::read(path.join("secure/credentials.dpapi")).unwrap(),
        old_cipher
    );
    assert!(
        DpapiVault::new(path.join("secure"), "VideoPublisher.PersonalLocalAI.v1")
            .read()
            .is_err()
    );
    drop(target);
    let reopened = account
        .open_workspace(root.path(), workspace_vault)
        .unwrap();
    assert_eq!(reopened.get(&old_job.id).unwrap().id, old_job.id);
    assert_eq!(
        reopened.google_application(id).unwrap().client_secret,
        "synthetic-new-library"
    );
    assert_eq!(
        std::fs::read(source.join("workspace.sqlite3")).unwrap(),
        before
    );
    assert_eq!(
        std::fs::read(source.join("secure/credentials.dpapi")).unwrap(),
        old_cipher
    );
    assert!(
        account
            .claim_legacy_from(&reopened, true, old_vault.as_ref(), root.path(), &source)
            .unwrap()
            .already_claimed
    );
    let backup = std::fs::read_dir(&path)
        .unwrap()
        .flatten()
        .find(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("legacy-backup-")
        })
        .unwrap()
        .path();
    assert_eq!(
        std::fs::read(backup.join("secure/credentials.dpapi")).unwrap(),
        old_cipher
    );
    let recovery_root = root.path().join("recovery");
    let recovery = DesktopAccount::open(
        &recovery_root,
        Arc::new(DpapiVault::new(
            recovery_root.join("account"),
            "synthetic-account",
        )),
        Arc::new(LocalAccount),
    )
    .unwrap();
    recovery
        .login("test@example.test", "synthetic-password")
        .unwrap();
    let recovery_path = recovery_root
        .join("profiles")
        .join(recovery.profile_key().unwrap());
    let restored = recovery
        .open_workspace(root.path(), factory.workspace(&recovery_path))
        .unwrap();
    recovery
        .claim_legacy_from(
            &restored,
            true,
            factory.legacy_at(&backup).as_ref(),
            root.path(),
            &backup,
        )
        .unwrap();
    assert_eq!(restored.get(&old_job.id).unwrap().id, old_job.id);
    assert_eq!(
        restored.google_application(id).unwrap().client_secret,
        "synthetic-new-library"
    );
}
