use super::*;
use serde_json::json;
use std::sync::{Arc, Mutex};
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
struct Gateway {
    calls: Mutex<Vec<String>>,
    compatible: bool,
}
impl AiGateway for Gateway {
    fn models(&self, c: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        assert!(c.proxy.is_empty());
        self.calls.lock().unwrap().push("models".into());
        Ok(
            json!({"data":[{"id":"z-text","capabilities":["text"]},{"id":"a-text","capabilities":["text"]},{"id":"picture","capabilities":["image"]}]}),
        )
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        self.calls.lock().unwrap().push("capabilities".into());
        Ok(if self.compatible {
            json!({"gatewayVersion":1,"defaults":{"textModel":"z-text"}})
        } else {
            json!({"image":true})
        })
    }
    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        panic!("configuration cannot generate")
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("configuration cannot generate")
    }
}
#[test]
fn address_change_requires_new_key_and_does_not_expose_old_key_to_new_service() {
    let folder = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        folder.path(),
        folder.path(),
        None,
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    let gateway = Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: true,
    });
    let ai = AiPacking::new(gateway.clone());
    let config = ServiceConfiguration::new(&store, &ai);
    config
        .save(
            ServiceEdit {
                text_provider: Some(TextProvider::Api),
                ..ServiceEdit::default()
            },
            "original-key",
        )
        .unwrap();
    store
        .update_settings(|s| {
            s.google_status_sync = true;
            Ok(())
        })
        .unwrap();
    assert!(
        config
            .save(
                ServiceEdit {
                    ai_base_url: Some("https://different.test/v1".into()),
                    ..ServiceEdit::default()
                },
                ""
            )
            .is_err()
    );
    assert_eq!(
        store.settings().unwrap().ai_base_url,
        "https://api.openai.com/v1"
    );
    assert_eq!(
        store.secret::<String>("openai_key").unwrap().unwrap(),
        "original-key"
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
    config
        .save(
            ServiceEdit {
                ai_base_url: Some("https://different.test/v1".into()),
                ..ServiceEdit::default()
            },
            "new-key",
        )
        .unwrap();
    assert!(!store.settings().unwrap().google_status_sync);
    config.clear_key().unwrap();
    assert!(store.secret::<String>("openai_key").unwrap().is_none());
}
#[test]
fn import_validates_both_protocols_before_saving_and_honors_explicit_models_then_defaults() {
    let folder = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        folder.path(),
        folder.path(),
        None,
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    store
        .update_settings(|s| {
            s.proxy = "http://127.0.0.1:9999".into();
            s.selected_channel = "UC-kept".into();
            Ok(())
        })
        .unwrap();
    let input = r#"{"base_url":"http://127.0.0.1:12345/v1","api_key":"synthetic-key"}"#;
    store
        .set_secret("openai_key", Some(&"previous-working-key"))
        .unwrap();
    let before = serde_json::to_value(store.settings().unwrap()).unwrap();
    let bad = AiPacking::new(Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: false,
    }));
    assert_eq!(
        ServiceConfiguration::new(&store, &bad)
            .import(input, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "gateway_contract"
    );
    assert_eq!(
        store.secret::<String>("openai_key").unwrap().unwrap(),
        "previous-working-key"
    );
    assert_eq!(
        serde_json::to_value(store.settings().unwrap()).unwrap(),
        before
    );
    let gateway = Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: true,
    });
    let ai = AiPacking::new(gateway.clone());
    let config = ServiceConfiguration::new(&store, &ai);
    for invalid in [
        r#"{"base_url":"http://remote.example/v1","api_key":"synthetic-key"}"#,
        r#"{"base_url":"https://relay.example/v1","api_key":"synthetic-key","selected_channel":"UC-other"}"#,
        r#"{"base_url":"https://relay.example/v1","api_key":"key with spaces"}"#,
    ] {
        assert!(config.import(invalid, &AtomicBool::new(false)).is_err());
    }
    assert!(gateway.calls.lock().unwrap().is_empty());
    let imported = config.import(input, &AtomicBool::new(false)).unwrap();
    assert_eq!(imported.text_models, ["a-text", "z-text"]);
    assert_eq!(store.settings().unwrap().text_model, "z-text");
    assert_eq!(store.settings().unwrap().selected_channel, "UC-kept");
    assert!(
        !serde_json::to_string(&store.settings().unwrap())
            .unwrap()
            .contains("synthetic-key")
    );
    assert!(
        !std::fs::read(folder.path().join("workspace.sqlite3"))
            .unwrap()
            .windows(b"synthetic-key".len())
            .any(|w| w == b"synthetic-key")
    );
    assert_eq!(*gateway.calls.lock().unwrap(), ["models", "capabilities"]);
    let mut explicit: Value = serde_json::from_str(input).unwrap();
    explicit["text_model"] = json!("a-text");
    config
        .import(&explicit.to_string(), &AtomicBool::new(false))
        .unwrap();
    assert_eq!(store.settings().unwrap().text_model, "a-text");
    assert!(store.settings().unwrap().ai_last_generation.is_none());
}

#[test]
fn explicit_historical_reconnect_preserves_jobs_requests_and_other_account_secrets_on_reopen() {
    struct License;
    impl AccountGateway for License {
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
                body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":{"productId":"publisher","account":{"id":"one","email":"person@example.test"},"session":{"id":"one","expiresAt":"2099-01-01T00:00:00Z"},"access":{"state":"active","expiresAt":null,"operatorExempt":false,"canStart":true},"sessionToken":"a".repeat(64)}}),
            })
        }
    }
    let folder = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let account = Arc::new(
        DesktopAccount::open(
            folder.path(),
            Arc::new(Secrets::default()),
            Arc::new(License),
        )
        .unwrap(),
    );
    account
        .configure("https://account.example.test", "")
        .unwrap();
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let store = account
        .open_workspace(folder.path(), secrets.clone())
        .unwrap();
    let owner = store.owner().unwrap().clone();
    let workspace_path = store.root().to_path_buf();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Local;
            Ok(())
        })
        .unwrap();
    let mut job = Job {
        title: "保留的旧文案".into(),
        facts: "保留的剧情依据".repeat(8),
        ..Default::default()
    };
    job.ai_requests.insert(
        "text".into(),
        GenerationRequest {
            key: "historical-request".into(),
            fingerprint: "historical-fingerprint".into(),
            state: RequestState::Pending,
            ..Default::default()
        },
    );
    let job = store.add(job).unwrap();
    // Compare the persisted input; the timestamp has already crossed the JSON storage boundary.
    let previous_job = serde_json::to_value(store.get(&job.id).unwrap()).unwrap();
    let other_secrets = Arc::new(Secrets::default());
    let other = Workspace::open(
        &folder.path().join("two"),
        folder.path(),
        Some(Owner {
            account_id: "two".into(),
            ..owner.clone()
        }),
        other_secrets,
        false,
    )
    .unwrap();
    other
        .set_secret("openai_key", Some(&"other-account-key"))
        .unwrap();
    let input = r#"{"base_url":"http://127.0.0.1:12345/v1","api_key":"new-account-key"}"#;
    let bad = AiPacking::new(Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: false,
    }))
    .with_account(account.clone());
    assert!(
        ServiceConfiguration::new(&store, &bad)
            .import(input, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(store.settings().unwrap().text_provider, TextProvider::Local);
    assert!(store.secret::<String>("openai_key").unwrap().is_none());
    let gateway = Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: true,
    });
    let ai = AiPacking::new(gateway.clone()).with_account(account);
    ServiceConfiguration::new(&store, &ai)
        .import(input, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        serde_json::to_value(store.get(&job.id).unwrap()).unwrap(),
        previous_job
    );
    assert_eq!(
        other.secret::<String>("openai_key").unwrap().as_deref(),
        Some("other-account-key")
    );
    drop(store);
    let reopened =
        Workspace::open(&workspace_path, folder.path(), Some(owner), secrets, false).unwrap();
    assert_eq!(
        reopened.settings().unwrap().text_provider,
        TextProvider::Api
    );
    assert_eq!(
        reopened.secret::<String>("openai_key").unwrap().as_deref(),
        Some("new-account-key")
    );
    assert_eq!(
        serde_json::to_value(reopened.get(&job.id).unwrap()).unwrap(),
        previous_job
    );
    assert_eq!(*gateway.calls.lock().unwrap(), ["models", "capabilities"]);
}

fn cache_test_health(config: &ServiceConfiguration<'_>) -> AiHealth {
    let connection = AiConnection {
        base_url: "https://models.example.test/v1".into(),
        key: "synthetic-test-key".into(),
        proxy: String::new(),
    };
    let models = json!({"data":[
        {"id":"z-text","capabilities":["text"]},
        {"id":"picture","capabilities":["image"]}
    ]});
    config.save_managed_listing(&connection, &models).unwrap();
    config.store.settings().unwrap().ai_health.unwrap()
}

#[test]
fn audience_save_checks_current_binding_without_invalidating_ai_health() {
    let folder = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        folder.path(),
        folder.path(),
        Some(Owner {
            origin: "https://platform.example.test".into(),
            product_id: "youtube-member".into(),
            account_id: new_id(),
        }),
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    let gateway = Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: true,
    });
    let ai = AiPacking::new(gateway.clone());
    let config = ServiceConfiguration::new(&store, &ai);
    let channel = Channel {
        id: "UC-bound".into(),
        account_id: "google-one".into(),
        ..Default::default()
    };
    let set_audience = |channel_id: &str| {
        config.save(
            ServiceEdit {
                channel_audience: Some(ChannelAudience {
                    channel_id: channel_id.into(),
                    audience: ChannelAudienceValue::Kids,
                }),
                ..Default::default()
            },
            "",
        )
    };
    assert!(set_audience(&channel.id).is_err());
    store
        .update_settings(|s| {
            s.google_accounts.push(GoogleAccount {
                id: channel.account_id.clone(),
                label: "bound".into(),
                channels: vec![channel.clone()],
                state: GoogleState::Connected,
                updated_at: now(),
            });
            s.selected_channel = channel.id.clone();
            s.selected_google_account = channel.account_id.clone();
            s.channels = vec![channel.clone()];
            Ok(())
        })
        .unwrap();
    let health = cache_test_health(&config);
    let snapshot = serde_json::to_value(&health).unwrap();
    for _ in 0..2 {
        let saved = set_audience(&channel.id).unwrap();
        assert_eq!(
            saved.channel_audience.unwrap().audience,
            ChannelAudienceValue::Kids
        );
        assert_eq!(serde_json::to_value(saved.ai_health).unwrap(), snapshot);
    }
    assert!(set_audience("UC-other").is_err());
    assert!(
        config
            .save(
                ServiceEdit {
                    selected_channel: Some(String::new()),
                    ..Default::default()
                },
                ""
            )
            .is_err()
    );
    let saved = store.settings().unwrap();
    assert_eq!(saved.selected_channel, channel.id);
    assert_eq!(saved.channel_audience.unwrap().channel_id, channel.id);
    assert_eq!(serde_json::to_value(saved.ai_health).unwrap(), snapshot);
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn changed_connection_fields_and_key_invalidate_cached_health_but_equal_values_preserve_it() {
    let folder = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        folder.path(),
        folder.path(),
        None,
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    let gateway = Arc::new(Gateway {
        calls: Mutex::new(Vec::new()),
        compatible: true,
    });
    let ai = AiPacking::new(gateway.clone());
    let config = ServiceConfiguration::new(&store, &ai);
    let healthy = cache_test_health(&config);
    let initial = store.settings().unwrap();
    let unchanged = config
        .save(
            ServiceEdit {
                proxy: Some(initial.proxy),
                text_provider: Some(initial.text_provider),
                text_model: Some(initial.text_model),
                image_model: Some(initial.image_model),
                ai_base_url: Some(initial.ai_base_url),
                ..Default::default()
            },
            "synthetic-test-key",
        )
        .unwrap();
    assert_eq!(
        serde_json::to_value(unchanged.ai_health).unwrap(),
        serde_json::to_value(&healthy).unwrap()
    );

    for (fields, key) in [
        (
            ServiceEdit {
                text_model: Some("another-model".into()),
                ..Default::default()
            },
            "",
        ),
        (
            ServiceEdit {
                image_model: Some("another-image".into()),
                ..Default::default()
            },
            "",
        ),
        (
            ServiceEdit {
                proxy: Some("http://127.0.0.1:12345".into()),
                ..Default::default()
            },
            "",
        ),
        (
            ServiceEdit {
                ai_base_url: Some("https://other.example.test/v1".into()),
                ..Default::default()
            },
            "synthetic-test-key",
        ),
        (ServiceEdit::default(), "changed-test-key"),
    ] {
        cache_test_health(&config);
        assert!(config.save(fields, key).unwrap().ai_health.is_none());
        assert!(store.settings().unwrap().ai_health.is_none());
    }
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn youtube_channels_bind_distinct_vault_slots_and_failed_saves_keep_the_previous_settings() {
    #[derive(Default)]
    struct FaultingVault {
        inner: Secrets,
        fail: AtomicBool,
    }
    impl SecretStorage for FaultingVault {
        fn read(&self) -> Result<Vec<u8>> {
            self.inner.read()
        }
        fn write(&self, bytes: &[u8]) -> Result<()> {
            if self.fail.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(Error::business("test_vault_failure", "synthetic rollback"));
            }
            self.inner.write(bytes)
        }
    }
    let folder = tempfile::tempdir().unwrap();
    let vault = Arc::new(FaultingVault::default());
    let owner = Owner {
        origin: "https://member.example.test".into(),
        account_id: new_id(),
        product_id: "youtube-member".into(),
    };
    let open = || {
        Workspace::open(
            folder.path(),
            folder.path(),
            Some(owner.clone()),
            vault.clone(),
            false,
        )
    };
    let ws = open().unwrap();
    let core = AiPacking::new(Arc::new(Gateway {
        calls: Mutex::default(),
        compatible: true,
    }));
    let config = ServiceConfiguration::new(&ws, &core);
    assert!(ws.settings().unwrap().ai_channels.is_none());
    assert_eq!(
        super::super::ai::channel_status(&ws).unwrap().text.preset,
        AiPreset::Platform
    );
    ws.set_secret("openai_key", Some(&"synthetic-managed-vault"))
        .unwrap();

    let text = AiChannel {
        preset: AiPreset::AliyunBailian,
        base_url: "https://CHAT.example.test:443/compatible-mode/v1/".into(),
        model: "qwen-plus".into(),
        ..Default::default()
    };
    let image = AiChannel {
        preset: AiPreset::AliyunBailian,
        model: "qwen-image-3.0".into(),
        share_text_key: true,
        ..Default::default()
    };
    let save = |text, image, text_key: Option<&str>, image_key: Option<&str>| {
        config.save_with_channel_keys(
            ServiceEdit {
                ai_channels: Some(AiChannels { text, image }),
                ..Default::default()
            },
            "",
            AiChannelKeys {
                text: text_key.map(str::to_owned),
                image: image_key.map(str::to_owned),
            },
        )
    };
    let saved = save(
        text.clone(),
        image.clone(),
        Some("synthetic-text-vault"),
        None,
    )
    .unwrap();
    let status = saved.ai_channel_status.as_ref().unwrap();
    assert!(status.text.has_key && status.image.has_key);
    assert_eq!(
        saved.ai_channels.as_ref().unwrap().text.base_url,
        "https://chat.example.test/compatible-mode/v1"
    );
    let public = serde_json::to_string(&saved).unwrap();
    assert!(
        !public.contains("synthetic-text-vault") && !public.contains("synthetic-managed-vault")
    );
    assert!(
        ws.secret::<serde_json::Value>("custom_image_ai_key")
            .unwrap()
            .is_none()
    );

    let changed = AiChannel {
        base_url: "https://chat.example.test/api/v3".into(),
        ..text.clone()
    };
    for key in [None, Some("synthetic-text-vault")] {
        assert_eq!(
            save(changed.clone(), image.clone(), key, None)
                .unwrap_err()
                .code,
            "key_required_for_address"
        );
    }
    let changed_provider = AiChannel {
        preset: AiPreset::OpenaiCompatible,
        ..text.clone()
    };
    assert_eq!(
        save(changed_provider, AiChannel::default(), None, None)
            .unwrap_err()
            .code,
        "key_required_for_address"
    );
    vault.fail.store(true, std::sync::atomic::Ordering::SeqCst);
    assert_eq!(
        save(changed, image.clone(), Some("synthetic-new-vault"), None)
            .unwrap_err()
            .code,
        "test_vault_failure"
    );
    vault.fail.store(false, std::sync::atomic::Ordering::SeqCst);
    assert_eq!(ws.settings().unwrap().ai_channels, saved.ai_channels);
    save(text.clone(), image, None, None).unwrap();

    let image = AiChannel {
        preset: AiPreset::Siliconflow,
        model: "provider/image-model".into(),
        ..Default::default()
    };
    let current = save(
        AiChannel::default(),
        image.clone(),
        None,
        Some("synthetic-image-vault"),
    )
    .unwrap();
    assert!(current.ai_channel_status.as_ref().unwrap().image.has_key);
    assert_eq!(
        current.ai_channels.unwrap().image.preset,
        AiPreset::Siliconflow
    );
    drop(ws);
    let reopened = open().unwrap();
    assert_eq!(
        reopened
            .settings()
            .unwrap()
            .ai_channels
            .unwrap()
            .image
            .model,
        "provider/image-model"
    );
    for (slot, expected) in [
        ("custom_text_ai_key", "synthetic-text-vault"),
        ("custom_image_ai_key", "synthetic-image-vault"),
    ] {
        assert_eq!(
            reopened.secret::<serde_json::Value>(slot).unwrap().unwrap()["key"],
            expected
        );
    }
    assert_eq!(
        reopened.secret::<String>("openai_key").unwrap().as_deref(),
        Some("synthetic-managed-vault")
    );
}
