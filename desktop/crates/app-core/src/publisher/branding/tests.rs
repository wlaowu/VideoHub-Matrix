use super::*;
use std::time::Instant;
mod text;
#[derive(Default)]
struct Secrets(Mutex<Vec<u8>>);
impl SecretStorage for Secrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, bytes: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = bytes.to_vec();
        Ok(())
    }
}
type ImageCall = (String, Value, Option<Vec<u8>>);
#[derive(Default)]
struct Ai {
    calls: Mutex<Vec<ImageCall>>,
    hold: AtomicBool,
    hold_probe: AtomicBool,
    entered_probe: AtomicBool,
    late: AtomicBool,
    bad_image: AtomicBool,
    disconnect: AtomicBool,
}
impl AiGateway for Ai {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        self.entered_probe.store(true, Ordering::SeqCst);
        wait(|| !self.hold_probe.load(Ordering::SeqCst));
        Ok(
            json!({"data":[{"id":"synthetic-image","capabilities":["image"]},{"id":"other-image","capabilities":["image"]}]}),
        )
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("not import")
    }
    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        panic!("branding must not create text")
    }
    fn image(
        &self,
        _: &AiConnection,
        payload: &Value,
        reference: Option<AiImageReference<'_>>,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        if let Some(reference) = &reference {
            assert_eq!(reference.filename, "avatar.jpg");
        }
        self.calls.lock().unwrap().push((
            key.into(),
            payload.clone(),
            reference.map(|r| r.bytes.to_vec()),
        ));
        if self.disconnect.load(Ordering::SeqCst) {
            let mut error = Error::business("ai_result_unknown", "模拟收到响应头后断流。");
            error.upstream_request_id = Some("trace-banner".into());
            return Err(error);
        }
        while self.hold.load(Ordering::SeqCst) {
            if stop.load(Ordering::SeqCst) {
                return Err(super::super::media::cancelled());
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        if self.late.load(Ordering::SeqCst) {
            stop.store(true, Ordering::SeqCst);
        }
        let encoded = if self.bad_image.load(Ordering::SeqCst) {
            "??"
        } else {
            "c3ludGhldGlj"
        };
        let mut body = json!({"data":[{"b64_json":encoded}]});
        body[crate::publisher::AI_UPSTREAM_REQUEST_ID_FIELD] = json!("upstream-image");
        Ok(body)
    }
}
#[derive(Default)]
struct Media {
    fail_export: AtomicBool,
}
impl MediaTools for Media {
    fn scan(&self, _: &str, _: &DownloadOptions, _: &AtomicBool) -> Result<Value> {
        panic!("not material")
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
        panic!("not material")
    }
    fn reference(&self, _: &Path, _: &Path, _: &DownloadOptions, _: &AtomicBool) -> Result<()> {
        panic!("not material")
    }
    fn import_image(&self, _: &Path, _: &Path, _: ImageKind) -> Result<()> {
        panic!("not material")
    }
    fn preview(&self, _: &Path) -> Result<String> {
        panic!("not previewing")
    }
    fn ai_reference(&self, _: &Path) -> Result<Vec<u8>> {
        panic!("avatar is not normalized video reference")
    }
    fn save_cover(&self, _: &[u8], _: &Path) -> Result<PathBuf> {
        panic!("not material")
    }
    fn save_branding(&self, raw: &[u8], folder: &Path, asset: BrandingImage) -> Result<PathBuf> {
        if self.fail_export.load(Ordering::SeqCst) {
            return Err(Error::business("disk_full", "本地图片导出失败。"));
        }
        let path = folder.join(format!("{}.jpg", asset.name()));
        std::fs::write(&path, raw)?;
        Ok(path)
    }
}
fn fixture() -> (tempfile::TempDir, Arc<Workspace>, Arc<Ai>, Arc<Branding>) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(
        Workspace::open(
            dir.path(),
            &dir.path().join("output"),
            None,
            Arc::new(Secrets::default()),
            false,
        )
        .unwrap(),
    );
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.image_model = "synthetic-image".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    let ai = Arc::new(Ai::default());
    let manager = Arc::new(Branding::new(
        store.clone(),
        Arc::new(AiPacking::new(ai.clone())),
        Arc::new(Media::default()),
    ));
    (dir, store, ai, manager)
}
fn wait(mut condition: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(4);
    while !condition() {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
}
fn start(manager: &Arc<Branding>, asset: BrandingAction) {
    manager.start("测试频道", "统一画风", asset).unwrap();
    wait(|| !manager.active().unwrap());
}
#[test]
fn received_original_survives_export_failure_and_reopen_without_ai_credentials() {
    let (dir, store, ai, _) = fixture();
    let media = Arc::new(Media::default());
    media.fail_export.store(true, Ordering::SeqCst);
    let manager = Arc::new(Branding::new(
        store.clone(),
        Arc::new(AiPacking::new(ai.clone())),
        media,
    ));
    start(&manager, BrandingAction::Avatar);
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.requests["avatar"].state, RequestState::Received);
    assert_eq!(
        draft.requests["avatar"].upstream_request_id.as_deref(),
        Some("upstream-image")
    );
    let generation = store.settings().unwrap().ai_last_generation.unwrap();
    assert_eq!(generation.step, "avatar");
    assert_eq!(generation.state, "error");
    assert!(!generation.code.is_empty());
    let cache = source_path(
        &manager.folder().unwrap(),
        BrandingImage::Avatar,
        &draft.requests["avatar"].key,
    )
    .unwrap();
    assert_eq!(std::fs::read(&cache).unwrap(), b"synthetic");
    assert!(manager.save_draft("改变名称", "改变风格").is_err());
    store.set_secret::<String>("openai_key", None).unwrap();
    drop(manager);
    drop(store);
    let reopened = Arc::new(
        Workspace::open(
            dir.path(),
            &dir.path().join("output"),
            None,
            Arc::new(Secrets::default()),
            false,
        )
        .unwrap(),
    );
    let manager = Arc::new(Branding::new(
        reopened.clone(),
        Arc::new(AiPacking::new(ai.clone())),
        Arc::new(Media::default()),
    ));
    // A migrated provider label must not prevent local cache export or enable a new remote call.
    reopened
        .update_settings(|s| {
            s.text_provider = TextProvider::Platform;
            Ok(())
        })
        .unwrap();
    start(&manager, BrandingAction::Avatar);
    let recovered = reopened.settings().unwrap().channel_branding.unwrap();
    assert_eq!(recovered.requests["avatar"].state, RequestState::Complete);
    assert_eq!(
        recovered.requests["avatar"].key,
        draft.requests["avatar"].key
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
    assert_eq!(std::fs::read(cache).unwrap(), b"synthetic");
    let generation = reopened.settings().unwrap().ai_last_generation.unwrap();
    assert_eq!(generation.step, "avatar");
    assert_eq!(generation.state, "success");
    // Corrupted received bytes must not trigger a new network generation either.
    reopened
        .update_settings(|s| {
            s.channel_branding
                .as_mut()
                .unwrap()
                .requests
                .get_mut("avatar")
                .unwrap()
                .state = RequestState::Received;
            Ok(())
        })
        .unwrap();
    let cache = source_path(
        &manager.folder().unwrap(),
        BrandingImage::Avatar,
        &draft.requests["avatar"].key,
    )
    .unwrap();
    std::fs::write(cache, b"corrupt").unwrap();
    start(&manager, BrandingAction::Avatar);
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
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}
#[test]
fn malformed_avatar_retains_receipt_and_late_valid_avatar_is_only_exported_locally() {
    let (_dir, store, ai, manager) = fixture();
    ai.bad_image.store(true, Ordering::SeqCst);
    start(&manager, BrandingAction::Avatar);
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.state, "error");
    assert_eq!(
        draft.requests["avatar"].upstream_request_id.as_deref(),
        Some("upstream-image")
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);

    let (_other_dir, store, ai, manager) = fixture();
    ai.late.store(true, Ordering::SeqCst);
    start(&manager, BrandingAction::Avatar);
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.state, "paused");
    assert_eq!(draft.requests["avatar"].state, RequestState::Received);
    assert_eq!(
        draft.requests["avatar"].upstream_request_id.as_deref(),
        Some("upstream-image")
    );
    start(&manager, BrandingAction::Avatar);
    assert_eq!(
        store.settings().unwrap().channel_branding.unwrap().requests["avatar"].state,
        RequestState::Complete
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}

#[test]
fn saving_a_design_does_not_generate_and_pending_design_cannot_be_replaced() {
    let (_dir, store, ai, manager) = fixture();
    assert!(manager.save_draft("", "自然摄影").is_err());
    manager.save_draft(" 新频道 ", " 自然摄影 ").unwrap();
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.name, "新频道");
    assert_eq!(draft.state, "draft");
    assert_eq!(draft.id.len(), 32);
    assert!(ai.calls.lock().unwrap().is_empty());
    store
        .update_settings(|s| {
            s.channel_branding.as_mut().unwrap().requests.insert(
                "avatar".into(),
                GenerationRequest {
                    fingerprint: "retained".into(),
                    key: "retained".into(),
                    state: RequestState::Pending,
                    ..Default::default()
                },
            );
            Ok(())
        })
        .unwrap();
    assert!(manager.save_draft("另一个频道", "另一种画风").is_err());
    assert_eq!(
        store.settings().unwrap().channel_branding.unwrap().id,
        draft.id
    );
    assert!(ai.calls.lock().unwrap().is_empty());
}
#[test]
fn pair_reuses_completed_assets_keeps_directory_and_avatar_marks_old_banner_stale() {
    let (dir, store, ai, manager) = fixture();
    start(&manager, BrandingAction::Both);
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.state, "ready");
    assert_eq!(draft.requests.len(), 2);
    let generation = store.settings().unwrap().ai_last_generation.unwrap();
    assert_eq!(generation.step, "banner");
    assert_eq!(generation.state, "success");
    assert!(store.jobs().unwrap().is_empty());
    assert_eq!(ai.calls.lock().unwrap().len(), 2);
    {
        let calls = ai.calls.lock().unwrap();
        assert!(calls[0].2.is_none());
        assert_eq!(calls[1].2.as_deref(), Some(b"synthetic".as_slice()));
    }
    let original = manager.folder().unwrap();
    store
        .update_settings(|s| {
            s.output_dir = dir.path().join("different").to_string_lossy().into();
            Ok(())
        })
        .unwrap();
    assert_eq!(manager.folder().unwrap(), original);
    start(&manager, BrandingAction::Both);
    assert_eq!(ai.calls.lock().unwrap().len(), 2);
    start(&manager, BrandingAction::Avatar);
    assert!(
        store
            .settings()
            .unwrap()
            .channel_branding
            .unwrap()
            .banner_needs_refresh
    );
    start(&manager, BrandingAction::Both);
    assert!(
        !store
            .settings()
            .unwrap()
            .channel_branding
            .unwrap()
            .banner_needs_refresh
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 4);
}
#[test]
fn cancel_preserves_pending_request_and_rejects_changed_design_model_and_foreign_preview() {
    let (dir, store, ai, manager) = fixture();
    ai.hold.store(true, Ordering::SeqCst);
    manager
        .start("测试频道", "统一画风", BrandingAction::Avatar)
        .unwrap();
    wait(|| !ai.calls.lock().unwrap().is_empty());
    manager.cancel();
    wait(|| !manager.active().unwrap());
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.state, "paused");
    let key = draft.requests["avatar"].key.clone();
    assert!(
        manager
            .start("新名称", "统一画风", BrandingAction::Avatar)
            .is_err()
    );
    ai.hold.store(false, Ordering::SeqCst);
    store
        .update_settings(|s| {
            s.image_model = "other-image".into();
            Ok(())
        })
        .unwrap();
    let retry = || {
        manager.start_with_decision(
            "测试频道",
            "统一画风",
            BrandingAction::Avatar,
            Some(BrandingDecision {
                key: key.clone(),
                retry: Some(true),
            }),
        )
    };
    assert!(
        manager
            .start("测试频道", "统一画风", BrandingAction::Avatar)
            .is_err()
    );
    retry().unwrap();
    wait(|| !manager.active().unwrap());
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
    assert_eq!(
        store.settings().unwrap().channel_branding.unwrap().state,
        "error"
    );
    store
        .update_settings(|s| {
            s.image_model = "synthetic-image".into();
            Ok(())
        })
        .unwrap();
    retry().unwrap();
    wait(|| !manager.active().unwrap());
    let draft = store.settings().unwrap().channel_branding.unwrap();
    assert_eq!(draft.requests["avatar"].supersedes.as_ref(), Some(&key));
    assert_ne!(ai.calls.lock().unwrap()[1].0, key);
    assert!(retry().is_err());
    assert_eq!(ai.calls.lock().unwrap().len(), 2);
    let foreign = dir.path().join("avatar.jpg");
    std::fs::write(&foreign, b"foreign").unwrap();
    store
        .update_settings(|s| {
            s.channel_branding.as_mut().unwrap().avatar_path = foreign.to_string_lossy().into();
            Ok(())
        })
        .unwrap();
    assert!(manager.asset_path(BrandingImage::Avatar).is_err());
}
#[test]
fn banner_disconnect_reopens_and_only_original_key_decides_the_next_call() {
    let (dir, store, ai, manager) = fixture();
    start(&manager, BrandingAction::Avatar);
    ai.disconnect.store(true, Ordering::SeqCst);
    start(&manager, BrandingAction::Banner);
    let old = store.settings().unwrap().channel_branding.unwrap().requests["banner"].clone();
    assert_eq!(old.upstream_request_id.as_deref(), Some("trace-banner"));
    assert_eq!(old.state, RequestState::Pending);
    drop(manager);
    drop(store);
    let store = Arc::new(
        Workspace::open(
            dir.path(),
            &dir.path().join("output"),
            None,
            Arc::new(Secrets::default()),
            true,
        )
        .unwrap(),
    );
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    let manager = Arc::new(Branding::new(
        store.clone(),
        Arc::new(AiPacking::new(ai.clone())),
        Arc::new(Media::default()),
    ));
    let decide = |key: &str, retry: bool| {
        manager.start_with_decision(
            "测试频道",
            "统一画风",
            BrandingAction::Banner,
            Some(BrandingDecision {
                key: key.into(),
                retry: Some(retry),
            }),
        )
    };
    let count = || {
        ai.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, _, r)| r.is_some())
            .count()
    };
    assert!(
        manager
            .start("测试频道", "统一画风", BrandingAction::Both)
            .is_err()
    );
    assert!(
        manager
            .start("测试频道", "统一画风", BrandingAction::Banner)
            .is_err()
    );
    assert!(decide("stale", true).is_err());
    assert_eq!(count(), 1);
    decide(&old.key, true).unwrap();
    wait(|| !manager.active().unwrap());
    let next = store.settings().unwrap().channel_branding.unwrap().requests["banner"].clone();
    assert_ne!(next.key, old.key);
    assert_eq!(next.supersedes.as_ref(), Some(&old.key));
    assert!(decide(&old.key, true).is_err());
    assert!(decide(&old.key, false).is_err());
    assert_eq!(count(), 2);
    decide(&next.key, false).unwrap();
    assert!(decide(&next.key, true).is_err());
    let terminal = store.settings().unwrap().channel_branding.unwrap().requests["banner"].clone();
    assert!(terminal.abandoned);
    assert_eq!(terminal.key, next.key);
    start(&manager, BrandingAction::Both);
    assert_eq!(count(), 2);
}

#[test]
fn stale_ordinary_image_worker_cannot_charge_after_another_workspace_reserves_or_finishes() {
    for asset in [BrandingAction::Avatar, BrandingAction::Banner] {
        for disconnect in [false, true] {
            let (dir, store, slow_ai, slow) = fixture();
            if asset == BrandingAction::Banner {
                start(&slow, BrandingAction::Avatar);
            }
            let fast_store = Arc::new(
                Workspace::open(
                    dir.path(),
                    &dir.path().join("output"),
                    None,
                    Arc::new(Secrets::default()),
                    false,
                )
                .unwrap(),
            );
            fast_store
                .set_secret("openai_key", Some(&"synthetic-only"))
                .unwrap();
            let fast_ai = Arc::new(Ai::default());
            fast_ai.disconnect.store(disconnect, Ordering::SeqCst);
            let fast = Arc::new(Branding::new(
                fast_store,
                Arc::new(AiPacking::new(fast_ai.clone())),
                Arc::new(Media::default()),
            ));
            store
                .update_settings(|s| {
                    s.ai_health = None;
                    Ok(())
                })
                .unwrap();
            let initial_calls = slow_ai.calls.lock().unwrap().len();
            slow_ai.entered_probe.store(false, Ordering::SeqCst);
            slow_ai.hold_probe.store(true, Ordering::SeqCst);
            slow.start("测试频道", "统一画风", asset).unwrap();
            wait(|| slow_ai.entered_probe.load(Ordering::SeqCst));

            start(&fast, asset);
            let winner = store.settings().unwrap().channel_branding.unwrap();
            let request = &winner.requests[asset.name()];
            assert_eq!(
                request.state,
                if disconnect {
                    RequestState::Pending
                } else {
                    RequestState::Complete
                }
            );
            assert_eq!(fast_ai.calls.lock().unwrap().len(), 1);
            if disconnect {
                assert_eq!(
                    fast.start("测试频道", "统一画风", asset).unwrap_err().code,
                    "branding_pending"
                );
            }
            slow_ai.hold_probe.store(false, Ordering::SeqCst);
            wait(|| !slow.active().unwrap());

            let current = store.settings().unwrap().channel_branding.unwrap();
            let retained = &current.requests[asset.name()];
            assert_eq!(slow_ai.calls.lock().unwrap().len(), initial_calls);
            assert_eq!(fast_ai.calls.lock().unwrap().len(), 1);
            assert_eq!(retained.key, request.key);
            assert_eq!(retained.state, request.state);
            assert_eq!(retained.upstream_request_id, request.upstream_request_id);
            assert_eq!(current.state, winner.state);
            assert_eq!(current.message, winner.message);
        }
    }
}

#[test]
fn persisted_source_recovers_even_before_received_marker_and_replayed_export_is_read_only() {
    let (_dir, store, ai, manager) = fixture();
    start(&manager, BrandingAction::Avatar);
    let key = store.settings().unwrap().channel_branding.unwrap().requests["avatar"]
        .key
        .clone();
    store
        .update_settings(|s| {
            let r = s
                .channel_branding
                .as_mut()
                .unwrap()
                .requests
                .get_mut("avatar")
                .unwrap();
            r.state = RequestState::Pending;
            r.source_sha256 = None;
            s.text_provider = TextProvider::Platform;
            Ok(())
        })
        .unwrap();
    store.set_secret::<String>("openai_key", None).unwrap();
    let export = || {
        manager.start_with_decision(
            "测试频道",
            "统一画风",
            BrandingAction::Avatar,
            Some(BrandingDecision {
                key: key.clone(),
                retry: None,
            }),
        )
    };
    export().unwrap();
    wait(|| !manager.active().unwrap());
    assert_eq!(
        store.settings().unwrap().channel_branding.unwrap().requests["avatar"].state,
        RequestState::Complete
    );
    assert!(export().is_err());
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}
#[test]
fn prompts_and_pending_fingerprints_match_original_requests() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures/branding-compatibility.json");
    let fixture: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let draft = BrandingDraft {
        name: "测试频道 🌿".into(),
        style: "山水，金色与墨绿".into(),
        ..BrandingDraft::default()
    };
    for (index, asset) in [BrandingImage::Avatar, BrandingImage::Banner]
        .into_iter()
        .enumerate()
    {
        let case = &fixture["requests"][index];
        let payload = payload(&draft, asset, "synthetic-image");
        let mut expected = case["payload"].clone();
        if asset == BrandingImage::Banner {
            // The user canceled the mobile layout instruction; frozen source fixtures stay unchanged.
            expected["prompt"] = json!(
                expected["prompt"]
                    .as_str()
                    .unwrap()
                    .split("频道名和核心图形")
                    .next()
                    .unwrap()
            );
        }
        assert_eq!(payload, expected);
        let mut bytes = format!(
            "https://synthetic.example/v1{}",
            python_json(&payload, false)
        )
        .into_bytes();
        if let Some(reference) = case["reference_base64"].as_str() {
            bytes.extend(
                base64::engine::general_purpose::STANDARD
                    .decode(reference)
                    .unwrap(),
            );
        }
        if asset == BrandingImage::Avatar {
            assert_eq!(digest(&bytes), case["fingerprint"]);
        } else {
            assert!(!payload["prompt"].as_str().unwrap().contains("手机"));
            assert_ne!(digest(&bytes), case["fingerprint"]);
        }
    }
}

#[test]
fn legacy_managed_retry_keeps_billing_identity_and_replaces_only_terminal_intents() {
    let legacy = Owner {
        origin: "https://billing.example".into(),
        product_id: "publisher".into(),
        account_id: "owner".into(),
    };
    assert!(!direct_branding(
        Some(&legacy),
        "https://billing.example/ai/v1/"
    ));
    assert!(direct_branding(Some(&legacy), "https://models.example/v1"));
    let old = GenerationRequest {
        key: new_id(),
        fingerprint: "original".into(),
        state: RequestState::Pending,
        supersedes: Some("parent".into()),
        upstream_request_id: Some("old-receipt".into()),
        ..Default::default()
    };
    let resumed = next_image_request(Some(&old), "original".into(), 2, false, false, None).unwrap();
    assert_eq!(resumed.key, old.key);
    assert_eq!(resumed.supersedes, old.supersedes);
    assert_eq!(resumed.upstream_request_id, old.upstream_request_id);
    assert!(next_image_request(Some(&old), "changed".into(), 2, false, false, None).is_err());
    let terminal = next_image_request(Some(&old), "original".into(), 2, false, true, None).unwrap();
    assert_ne!(terminal.key, old.key);
    assert_eq!(terminal.supersedes.as_ref(), Some(&old.key));
}
