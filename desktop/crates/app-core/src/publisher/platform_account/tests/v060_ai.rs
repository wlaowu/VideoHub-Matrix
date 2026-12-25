use super::*;
use crate::publisher::*;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Default)]
struct Protocol {
    mode: Mutex<String>,
    calls: Mutex<Vec<String>>,
}
impl AccountGateway for Protocol {
    fn request(
        &self,
        _: &str,
        _: &str,
        _: &str,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
    ) -> Result<AccountReply> {
        self.calls.lock().unwrap().push(path.into());
        assert!(path.ends_with("/login") || path.ends_with("/me"));
        if !path.ends_with("/login") {
            assert_eq!(token, Some("a".repeat(64).as_str()));
            assert!(body.is_none());
        }
        let mode = self.mode.lock().unwrap().clone();
        if mode == "offline" {
            return Err(Error::business("account_network", "账号服务暂时无法连接。"));
        }
        let mut data = snapshot("one", true);
        match mode.as_str() {
            "no-access" => data["access"]["canStart"] = json!(false),
            "expired-license" => data["access"]["expiresAt"] = json!("2000-01-01T00:00:00Z"),
            "expired-session" => data["session"]["expiresAt"] = json!("2000-01-01T00:00:00Z"),
            "other-account" => data["account"]["id"] = json!("two"),
            "other-session" => data["session"]["id"] = json!("another"),
            _ => (),
        }
        Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":data}),
        })
    }
}
#[derive(Default)]
struct Api {
    calls: Mutex<Vec<(String, String)>>,
    unknown: AtomicBool,
    hold: AtomicBool,
    started: AtomicBool,
}
impl AiGateway for Api {
    fn models(&self, c: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        self.calls
            .lock()
            .unwrap()
            .push(("models".into(), c.key.clone()));
        if c.key != "synthetic-api-key" {
            return Err(service_failure(
                401,
                &json!({"error":{"code":"invalid_api_key"}}),
            ));
        }
        Ok(
            json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"writer-alt","capabilities":["text"]},{"id":"image","capabilities":["image"]}]}),
        )
    }
    fn capabilities(&self, c: &AiConnection, _: &AtomicBool) -> Result<Value> {
        assert_eq!(c.key, "synthetic-api-key");
        Ok(json!({"gatewayVersion":1,"defaults":{"textModel":"writer","imageModel":"image"}}))
    }
    fn response(&self, c: &AiConnection, _: &Value, key: &str, stop: &AtomicBool) -> Result<Value> {
        assert_eq!(c.key, "synthetic-api-key");
        self.calls
            .lock()
            .unwrap()
            .push(("response".into(), key.into()));
        self.started.store(true, Ordering::SeqCst);
        let end = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while self.hold.load(Ordering::SeqCst) {
            assert!(std::time::Instant::now() < end);
            if stop.load(Ordering::SeqCst) {
                return Err(crate::publisher::media::cancelled());
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        if self.unknown.load(Ordering::SeqCst) {
            return Err(service_failure(
                502,
                &json!({"error":{"code":"AI_GATEWAY_OUTCOME_UNKNOWN"}}),
            ));
        }
        Ok(
            json!({"output_text":json!({"title":"依据原剧的新标题","description":"依据已确认剧情的简介","cover_prompt":"基于人物与冲突的横版封面"}).to_string()}),
        )
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("text authorization cases cannot generate images")
    }
}
struct Fixture {
    _root: tempfile::TempDir,
    account: Arc<DesktopAccount>,
    license: Arc<Protocol>,
    vault: Arc<MemorySecrets>,
    workspace_vault: Arc<MemorySecrets>,
    store: Arc<Workspace>,
    api: Arc<Api>,
    ai: Arc<AiPacking>,
    job: Job,
}
fn fixture() -> Fixture {
    let root = tempfile::tempdir().unwrap();
    let vault = Arc::new(MemorySecrets::default());
    let license = Arc::new(Protocol::default());
    let account =
        Arc::new(DesktopAccount::open(root.path(), vault.clone(), license.clone()).unwrap());
    account
        .configure("https://platform.example.test", "")
        .unwrap();
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let workspace_vault = Arc::new(MemorySecrets::default());
    let store = Arc::new(
        account
            .open_workspace(&root.path().join("output"), workspace_vault.clone())
            .unwrap(),
    );
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.ai_base_url = "https://external-api.example.test/v1".into();
            s.text_model = "writer".into();
            s.image_model = "image".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-api-key"))
        .unwrap();
    let job = store
        .add(Job {
            facts: "测试原剧情依据包含完整人物、冲突、动机和情节发展，这些内容仅用于合成隔离验证。"
                .into(),
            ..Default::default()
        })
        .unwrap();
    let api = Arc::new(Api::default());
    let ai = Arc::new(AiPacking::new(api.clone()).with_account(account.clone()));
    Fixture {
        _root: root,
        account,
        license,
        vault,
        workspace_vault,
        store,
        api,
        ai,
        job,
    }
}
#[test]
fn dual_auth_missing_or_wrong_key_never_generates_and_license_never_receives_key() {
    let f = fixture();
    f.store.set_secret::<String>("openai_key", None).unwrap();
    assert!(
        f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(f.license.calls.lock().unwrap().len(), 1);
    assert!(f.api.calls.lock().unwrap().is_empty());
    f.store
        .set_secret("openai_key", Some(&"wrong-key"))
        .unwrap();
    assert!(
        f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(f.api.calls.lock().unwrap().len(), 1);
    assert!(f.store.get(&f.job.id).unwrap().ai_requests.is_empty());
}
#[test]
fn dual_auth_invalid_license_blocks_api_even_with_ready_metadata() {
    for mode in [
        "no-access",
        "expired-license",
        "expired-session",
        "offline",
        "other-account",
        "other-session",
    ] {
        let f = fixture();
        assert_eq!(
            f.ai.health(&f.store, true, &AtomicBool::new(false))
                .unwrap()
                .state,
            "ready"
        );
        f.api.calls.lock().unwrap().clear();
        *f.license.mode.lock().unwrap() = mode.into();
        assert!(
            f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
                .is_err(),
            "{mode}"
        );
        assert!(f.api.calls.lock().unwrap().is_empty(), "{mode}");
        assert!(f.store.get(&f.job.id).unwrap().ai_requests.is_empty());
    }
}
#[test]
fn dual_auth_missing_local_session_and_foreign_workspace_cannot_use_api() {
    let f = fixture();
    let root = f.account.root.clone();
    let unverified =
        Arc::new(DesktopAccount::open(&root, f.vault.clone(), f.license.clone()).unwrap());
    let ai = AiPacking::new(f.api.clone()).with_account(unverified);
    assert!(
        ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .is_err()
    );
    let foreign = Workspace::open(
        &root.join("foreign"),
        &root.join("output"),
        None,
        Arc::new(MemorySecrets::default()),
        false,
    )
    .unwrap();
    let job = foreign.add(f.job.clone()).unwrap();
    foreign
        .set_secret("openai_key", Some(&"synthetic-api-key"))
        .unwrap();
    assert!(
        f.ai.generate_text(&foreign, &job.id, &AtomicBool::new(false))
            .is_err()
    );
    assert!(f.api.calls.lock().unwrap().is_empty());
    assert!(
        AiPacking::new(f.api.clone())
            .generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .is_err()
    );
}
#[test]
fn dual_auth_valid_pair_preserves_unknown_key_and_completed_predecessor_without_login_writes() {
    let f = fixture();
    let before = f.vault.read().unwrap();
    f.api.unknown.store(true, Ordering::SeqCst);
    assert!(
        f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .is_err()
    );
    let pending = f.store.get(&f.job.id).unwrap().ai_requests["text"].clone();
    assert_eq!(pending.state, RequestState::Pending);
    let stop = AtomicBool::new(false);
    f.api.unknown.store(false, Ordering::SeqCst);
    assert_eq!(
        f.ai.generate_text(&f.store, &f.job.id, &stop)
            .unwrap_err()
            .code,
        "ai_request_pending"
    );
    f.ai.generate_task(
        &f.store,
        &f.store.get(&f.job.id).unwrap(),
        crate::publisher::ai::task_generation::TaskAsset::Text,
        Some(&pending.key),
        None,
        &stop,
    )
    .unwrap();
    let complete = f.store.get(&f.job.id).unwrap().ai_requests["text"].clone();
    assert_ne!(complete.key, pending.key);
    assert_eq!(complete.supersedes.as_deref(), Some(pending.key.as_str()));
    assert_eq!(complete.state, RequestState::Complete);
    f.ai.generate_text(&f.store, &f.job.id, &stop).unwrap();
    assert_eq!(
        f.store.get(&f.job.id).unwrap().ai_requests["text"].key,
        complete.key
    );
    assert_eq!(
        f.api
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(op, _)| op == "response")
            .count(),
        2
    );
    assert_eq!(f.vault.read().unwrap(), before);
    assert!(
        !serde_json::to_string(&f.store.settings().unwrap())
            .unwrap()
            .contains("synthetic-api-key")
    );
    assert!(
        f.api
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(op, _)| op == "models")
            .all(|(_, key)| key == "synthetic-api-key")
    );
}
#[test]
fn dual_auth_late_result_cannot_commit_after_session_identity_changes() {
    let f = fixture();
    f.api.hold.store(true, Ordering::SeqCst);
    let ai = f.ai.clone();
    let store = f.store.clone();
    let id = f.job.id.clone();
    let worker = std::thread::spawn(move || ai.generate_text(&store, &id, &AtomicBool::new(false)));
    let end = std::time::Instant::now() + std::time::Duration::from_secs(4);
    while !f.api.started.load(Ordering::SeqCst) {
        assert!(std::time::Instant::now() < end);
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    f.account
        .lock()
        .unwrap()
        .record
        .as_mut()
        .unwrap()
        .snapshot
        .session
        .id = "new-session".into();
    f.api.hold.store(false, Ordering::SeqCst);
    assert_eq!(
        worker.join().unwrap().unwrap_err().code,
        "account_owner_mismatch"
    );
    let job = f.store.get(&f.job.id).unwrap();
    assert_ne!(job.title, "依据原剧的新标题");
    assert_eq!(job.ai_requests["text"].state, RequestState::Pending);
}
#[test]
fn dual_auth_historical_provider_is_readable_but_never_implicit_session_generation() {
    let f = fixture();
    f.store
        .update_settings(|s| {
            s.text_provider = TextProvider::Platform;
            Ok(())
        })
        .unwrap();
    assert!(
        f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(
        f.store.settings().unwrap().text_provider,
        TextProvider::Platform
    );
    assert!(f.api.calls.lock().unwrap().is_empty());
    assert_eq!(f.license.calls.lock().unwrap().len(), 1);
    assert!(
        ServiceConfiguration::new(&f.store, &f.ai)
            .save(
                ServiceEdit {
                    text_provider: Some(TextProvider::Platform),
                    ..Default::default()
                },
                ""
            )
            .is_err()
    );
}

#[test]
fn dual_auth_unresolved_historical_receipt_cannot_be_reissued_on_api() {
    let f = fixture();
    f.store
        .update(&f.job.id, |job| {
            job.platform_ai_requests.insert(
                "text".into(),
                PlatformAiReceipt {
                    request_id: "old-platform-request".into(),
                    task_id: job.id.clone(),
                    operation: PlatformAiOperation::Title,
                    state: PlatformRequestState::Unknown,
                    mode: PlatformAiMode::Trial,
                    charged_credits: 0,
                    metadata: Default::default(),
                },
            );
            Ok(())
        })
        .unwrap();
    assert_eq!(
        f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "historical_ai_pending"
    );
    assert!(
        f.api
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|(op, _)| op != "response")
    );
    let job = f.store.get(&f.job.id).unwrap();
    assert!(job.ai_requests.is_empty());
    assert_eq!(
        job.platform_ai_requests["text"].request_id,
        "old-platform-request"
    );
}

#[test]
fn unknown_api_input_model_address_and_reopen_changes_keep_original_request_until_restored() {
    for variant in ["facts", "model", "address", "reopen"] {
        let f = fixture();
        f.api.unknown.store(true, Ordering::SeqCst);
        assert_eq!(
            f.ai.generate_text(&f.store, &f.job.id, &AtomicBool::new(false))
                .unwrap_err()
                .code,
            "ai_result_unknown"
        );
        let old = f.store.get(&f.job.id).unwrap().ai_requests["text"].clone();
        let settings = f.store.settings().unwrap();
        if variant == "facts" || variant == "reopen" {
            f.store.edit(&f.job.id,JobEdit{facts:Some("改变后的剧情依据包含不同的人物、冲突和情节，必须阻止尚未确认的请求被替换。".into()),..Default::default()}).unwrap();
        }
        let configuration = ServiceConfiguration::new(&f.store, &f.ai);
        if variant == "model" {
            configuration
                .save(
                    ServiceEdit {
                        text_model: Some("writer-alt".into()),
                        ..Default::default()
                    },
                    "",
                )
                .unwrap();
        }
        if variant == "address" {
            configuration
                .save(
                    ServiceEdit {
                        ai_base_url: Some("https://other-api.example.test/v1".into()),
                        ..Default::default()
                    },
                    "synthetic-api-key",
                )
                .unwrap();
        }
        let restored = if variant == "reopen" {
            Some(
                Workspace::open(
                    f.store.root(),
                    &f._root.path().join("output"),
                    f.store.owner().cloned(),
                    f.workspace_vault.clone(),
                    true,
                )
                .unwrap(),
            )
        } else {
            None
        };
        let current = restored.as_ref().unwrap_or(&f.store);
        assert_eq!(
            f.ai.generate_text(current, &f.job.id, &AtomicBool::new(false))
                .unwrap_err()
                .code,
            "ai_request_pending",
            "{variant}"
        );
        assert_eq!(
            current.get(&f.job.id).unwrap().ai_requests["text"].key,
            old.key
        );
        assert_eq!(
            f.api
                .calls
                .lock()
                .unwrap()
                .iter()
                .filter(|(op, _)| op == "response")
                .count(),
            1
        );
        current
            .edit(
                &f.job.id,
                JobEdit {
                    facts: Some(f.job.facts.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        ServiceConfiguration::new(current, &f.ai)
            .save(
                ServiceEdit {
                    text_model: Some(settings.text_model),
                    ai_base_url: Some(settings.ai_base_url),
                    ..Default::default()
                },
                "synthetic-api-key",
            )
            .unwrap();
        f.api.unknown.store(false, Ordering::SeqCst);
        let stop = AtomicBool::new(false);
        assert_eq!(
            f.ai.generate_text(current, &f.job.id, &stop)
                .unwrap_err()
                .code,
            "ai_request_pending"
        );
        f.ai.generate_task(
            current,
            &current.get(&f.job.id).unwrap(),
            crate::publisher::ai::task_generation::TaskAsset::Text,
            Some(&old.key),
            None,
            &stop,
        )
        .unwrap();
        let resolved = &current.get(&f.job.id).unwrap().ai_requests["text"];
        assert_ne!(resolved.key, old.key);
        assert_eq!(resolved.supersedes.as_deref(), Some(old.key.as_str()));
        assert_eq!(resolved.fingerprint, old.fingerprint);
    }
}

#[test]
fn cover_rechecks_software_session_after_reference_preparation_before_generation() {
    struct Reference(Arc<DesktopAccount>);
    impl MediaTools for Reference {
        fn scan(&self, _: &str, _: &DownloadOptions, _: &AtomicBool) -> Result<Value> {
            panic!("not scanning")
        }
        fn download(
            &self,
            _: &str,
            _: &Path,
            _: &DownloadOptions,
            _: &AtomicBool,
            _: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
            _: &mut dyn FnMut(DownloadProgress) -> Result<()>,
        ) -> Result<DownloadedVideo> {
            panic!("not downloading")
        }
        fn reference(&self, _: &Path, _: &Path, _: &DownloadOptions, _: &AtomicBool) -> Result<()> {
            panic!("not extracting")
        }
        fn import_image(&self, _: &Path, _: &Path, _: ImageKind) -> Result<()> {
            panic!("not importing")
        }
        fn preview(&self, _: &Path) -> Result<String> {
            panic!("not previewing")
        }
        fn ai_reference(&self, _: &Path) -> Result<Vec<u8>> {
            self.0
                .lock()
                .unwrap()
                .record
                .as_mut()
                .unwrap()
                .snapshot
                .session
                .id = "changed-during-image-preparation".into();
            Ok(b"synthetic-reference".to_vec())
        }
        fn save_cover(&self, _: &[u8], _: &Path) -> Result<PathBuf> {
            panic!("unauthorized image cannot be exported")
        }
        fn save_branding(&self, _: &[u8], _: &Path, _: BrandingImage) -> Result<PathBuf> {
            panic!("not branding")
        }
    }
    let f = fixture();
    let reference = f._root.path().join("reference.jpg");
    std::fs::write(&reference, b"synthetic-reference").unwrap();
    f.store
        .update(&f.job.id, |job| {
            job.reference_path = reference.to_string_lossy().into();
            job.cover_prompt = "synthetic cover".into();
            Ok(())
        })
        .unwrap();
    let error =
        f.ai.generate_cover(
            &f.store,
            &f.job.id,
            &Reference(f.account.clone()),
            &AtomicBool::new(false),
        )
        .unwrap_err();
    assert_eq!(error.code, "account_owner_mismatch");
    assert!(f.store.get(&f.job.id).unwrap().cover_path.is_empty());
    assert!(
        !f.store
            .get(&f.job.id)
            .unwrap()
            .ai_requests
            .contains_key("cover")
    );
    assert!(
        f.api
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|(op, _)| op == "models")
    );
}
