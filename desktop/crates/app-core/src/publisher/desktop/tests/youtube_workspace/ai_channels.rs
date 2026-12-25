use super::*;
use crate::publisher::publication::{
    MaterialMode, PublicationDraft, PublicationInput, PublicationState, ResourceTextPolicy,
    youtube_materials,
};
use std::sync::mpsc;

struct Providers {
    member: Members,
    managed_version: AtomicUsize,
    grants: AtomicUsize,
    probes: Mutex<Vec<String>>,
    posts: Mutex<Vec<(String, String, Value)>>,
    image_post_references: Mutex<Vec<bool>>,
    image_downloads: AtomicUsize,
    download_replies: Mutex<std::collections::VecDeque<Result<Vec<u8>>>>,
    reply: Mutex<Option<Value>>,
    pause: Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>>,
}

impl YouTubeMembership for Providers {
    fn verify(&self) -> Result<VerifiedYouTubeMember> {
        self.member.verify()
    }

    fn model_connection(&self, _: &str, _: &str) -> Result<Option<AiConnection>> {
        self.grants.fetch_add(1, Ordering::SeqCst);
        Ok(Some(AiConnection {
            base_url: "https://managed.example.test/v1".into(),
            proxy: String::new(),
            key: format!("managed-v{}", self.managed_version.load(Ordering::SeqCst)),
        }))
    }
}

impl AiGateway for Providers {
    fn models(&self, connection: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        self.probes.lock().unwrap().push(connection.key.clone());
        if let Some((entered, release)) = self.pause.lock().unwrap().take() {
            entered.send(()).unwrap();
            release.recv_timeout(Duration::from_secs(5)).unwrap();
        }
        if connection.key.starts_with("managed-") {
            if connection.key != format!("managed-v{}", self.managed_version.load(Ordering::SeqCst))
            {
                return Err(service_failure(401, &json!({"error": "invalid_api_key"})));
            }
            return Ok(json!({"data":[
                {"id":"gpt-6.2-sol","capabilities":["text"]},
                {"id":"gpt-image","capabilities":["image"]}
            ]}));
        }
        match connection.key.as_str() {
            "listing-forbidden" => {
                Err(service_failure(403, &json!({"error":"insufficient_scope"})))
            }
            "invalid-credential" => Err(service_failure(403, &json!({"error":"invalid_api_key"}))),
            _ => Ok(json!({"data":[]})),
        }
    }

    fn download_image(&self, receipt: &AiImageUrl, _: &AtomicBool) -> Result<Vec<u8>> {
        let url = receipt.checked_url()?;
        assert!(url.path().starts_with("/asset/"));
        self.image_downloads.fetch_add(1, Ordering::SeqCst);
        self.download_replies
            .lock()
            .unwrap()
            .pop_front()
            .expect("programmed GET")
    }

    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("no capability HTTP request")
    }

    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        panic!("must dispatch explicitly selected protocol")
    }

    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("stage one must not send an image request")
    }

    fn direct_generation(
        &self,
        connection: &AiConnection,
        operation: DirectAiOperation<'_>,
        payload: &Value,
        key: &str,
        receipt: &AiHeaderReceipt<'_>,
        _: &AtomicBool,
    ) -> Result<Value> {
        if let DirectAiOperation::Image(reference) = operation {
            self.image_post_references
                .lock()
                .unwrap()
                .push(reference.is_some());
            if let Some(reference) = reference {
                assert_eq!(reference.bytes, b"synthetic reference");
            }
        } else {
            let is_chat = matches!(operation, DirectAiOperation::Chat);
            assert_eq!(is_chat, !connection.key.starts_with("managed-"));
            assert_eq!(payload.get("messages").is_some(), is_chat);
        }
        self.posts
            .lock()
            .unwrap()
            .push((connection.key.clone(), key.into(), payload.clone()));
        receipt.record("provider-request-one")?;
        let mut response = self.reply.lock().unwrap().take().expect("programmed reply");
        response[AI_UPSTREAM_REQUEST_ID_FIELD] = json!("provider-request-one");
        Ok(response)
    }
}

fn fixture() -> (tempfile::TempDir, Arc<PublisherDesktop>, Arc<Providers>) {
    let dir = tempfile::tempdir().unwrap();
    let id = new_id();
    let providers = Arc::new(Providers {
        member: Members(Mutex::new((id.clone(), "2099-01-01T00:00:00Z"))),
        managed_version: AtomicUsize::new(1),
        grants: AtomicUsize::new(0),
        probes: Mutex::default(),
        posts: Mutex::default(),
        image_post_references: Mutex::default(),
        image_downloads: AtomicUsize::new(0),
        download_replies: Mutex::default(),
        reply: Mutex::default(),
        pause: Mutex::default(),
    });
    let account = DesktopAccount::open_youtube(
        dir.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(id))),
        providers.clone(),
    )
    .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = Arc::new(PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        dir.path().join("output"),
        adapters.clone(),
        providers.clone(),
        adapters.clone(),
        adapters,
    ));
    desktop.youtube_workspace_login().unwrap();
    stop_monitors(&desktop);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .update_services(Some(None), |settings, _| {
            settings.ai_base_url.clear();
            settings.ai_health = None;
            Ok(())
        })
        .unwrap();
    providers.grants.store(0, Ordering::SeqCst);
    providers.probes.lock().unwrap().clear();
    (dir, desktop, providers)
}

fn stop_monitors(desktop: &PublisherDesktop) {
    let monitors = desktop.lock().unwrap().monitors.take().unwrap();
    monitors.quiesce().unwrap();
}

fn set(
    desktop: &PublisherDesktop,
    text: AiChannel,
    image: AiChannel,
    text_key: Option<&str>,
    image_key: Option<&str>,
) -> ServiceSettings {
    desktop
        .save_ai_services(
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
        .unwrap()
}

fn custom(preset: AiPreset, model: &str) -> AiChannel {
    AiChannel {
        preset,
        model: model.into(),
        base_url: if preset == AiPreset::OpenaiCompatible {
            "https://custom.example.test/root/v2".into()
        } else {
            String::new()
        },
        ..Default::default()
    }
}

fn draft(store: &Workspace, index: usize, theater: Theater) -> PublicationDraft {
    let id = format!("ABCDE{index:06}");
    store
        .prepare_publication_profile(
            PublicationInput {
                theater,
                automation_policy: None,
                text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                material_mode: Some(MaterialMode::AiRegenerate),
                source_keywords_approval: None,
                source_mode: None,
                source_id: id.clone(),
                title: "Source story".into(),
                facts: String::new(),
                genre: None,
                channel_id: "UC1234567890123456789012".into(),
                channel_name: "Silver Harbor".into(),
                source_metadata: Some(SourceMetadata {
                    source_id: id,
                    title: Some("A lost letter".into()),
                    description: Some("She finds a letter and discovers a family secret.".into()),
                    thumbnail: None,
                    tags: None,
                    channel: None,
                    channel_url: None,
                    identity: None,
                    fetched_at: 1.0,
                }),
            },
            youtube_materials::profile(theater, None, None),
            0,
        )
        .unwrap()
}

fn materials(theater: Theater) -> Value {
    let (title, plot, headline, tags) = if theater.is_zh() {
        (
            "总裁归来找回旧信",
            "她发现一封旧信，家族秘密由此揭开。",
            "閃婚總裁",
            ["闪婚", "家族秘密", "真相", "昔日誓言", "重逢", "契约婚姻"],
        )
    } else {
        (
            "The Lost Letter",
            "She finds a letter that reveals a family secret.",
            "Lost Letter",
            [
                "Romance",
                "Secrets",
                "Family",
                "Betrayal",
                "Letters",
                "SecondChance",
            ],
        )
    };
    json!({
        "track":"female_romance","title":title,"plot_summary":plot,"hashtags":tags,
        "keywords":(1..=10).map(|i| if theater.is_zh() { format!("短劇主題{i}") } else { format!("Drama theme {i}") }).collect::<Vec<_>>(),
        "cover_badge":"HOT","cover_headline":headline,"cover_scene_prompt":"A woman reads a letter beside a doorway",
    })
}

fn chat_reply(theater: Theater) -> Value {
    json!({"choices":[{"finish_reason":"stop","message":{"content":format!("```json\n{}\n```",materials(theater))}}]})
}

#[test]
fn all_custom_text_presets_build_one_request_with_the_selected_capabilities() {
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let stop = AtomicBool::new(false);
    let cases = [
        (
            AiPreset::AliyunBailian,
            "qwen-plus",
            Theater::Zh,
            false,
            "listing-forbidden",
        ),
        (
            AiPreset::VolcengineArk,
            "ep-synthetic",
            Theater::En,
            false,
            "inference-only",
        ),
        (
            AiPreset::Deepseek,
            "deepseek-flash",
            Theater::Zh,
            true,
            "flash-key",
        ),
        (
            AiPreset::Deepseek,
            "deepseek-v4-pro",
            Theater::En,
            false,
            "pro-key",
        ),
        (
            AiPreset::Siliconflow,
            "Qwen/Qwen3-VL-Test",
            Theater::En,
            true,
            "silicon-key",
        ),
        (
            AiPreset::OpenaiCompatible,
            "third-party-model",
            Theater::En,
            false,
            "custom-key",
        ),
    ];
    for (index, (preset, model, theater, vision, key)) in cases.into_iter().enumerate() {
        let mut text = custom(preset, model);
        if preset == AiPreset::OpenaiCompatible {
            text.structured_output = Some(ChatFormat::JsonSchema);
        }
        set(
            &desktop,
            text,
            custom(AiPreset::Siliconflow, "test/image-model"),
            Some(key),
            Some("image-key"),
        );
        let before = providers.posts.lock().unwrap().len();
        let report = desktop.check_ai_channel(Some(AiRole::Text)).unwrap();
        assert_eq!(report.state, "unverified");
        assert_eq!(providers.posts.lock().unwrap().len(), before);
        *providers.reply.lock().unwrap() = Some(chat_reply(theater));
        let draft = draft(&store, index, theater);
        let reply = desktop
            .ai
            .generate_publication_with_reference(
                &store,
                &draft.id,
                false,
                vision.then_some(b"reference-poster"),
                &stop,
            )
            .unwrap();
        assert_eq!(reply.state, PublicationState::Ready);
        if theater.is_zh() {
            assert!(reply.content.title.contains("總裁歸來"));
        } else {
            assert!(reply.content.title.contains("The Lost Letter"));
        }
        let posts = providers.posts.lock().unwrap();
        assert_eq!(posts.len(), before + 1);
        let (sent_key, _, payload) = posts.last().unwrap();
        assert_eq!(sent_key, key);
        assert_eq!(payload["model"], model);
        assert_eq!(payload["messages"][1]["content"].is_array(), vision);
        if vision {
            assert_eq!(payload["messages"][1]["content"][1]["type"], "image_url");
        }
        assert_eq!(
            payload["response_format"]["type"],
            if preset == AiPreset::OpenaiCompatible {
                "json_schema"
            } else {
                "json_object"
            }
        );
        let stored = store.publication_request(&draft.id).unwrap().unwrap();
        assert_eq!(stored.ai_preset, Some(preset));
        assert_eq!(stored.prompt_version, 16);
        assert!(
            reply
                .cover_prompt
                .as_deref()
                .unwrap()
                .contains("Poster V8: auto ")
        );
        assert!(!stored.payload.to_string().contains("data:image"));
    }
    assert!(
        !providers
            .probes
            .lock()
            .unwrap()
            .contains(&"inference-only".to_owned())
    );
    assert_eq!(providers.grants.load(Ordering::SeqCst), 0);
    let checks_before = providers.posts.lock().unwrap().len();
    set(
        &desktop,
        custom(AiPreset::Deepseek, "deepseek-v4-pro"),
        AiChannel::default(),
        Some("invalid-credential"),
        None,
    );
    assert_eq!(
        desktop.check_ai_channel(Some(AiRole::Text)).unwrap().state,
        "forbidden"
    );
    assert_eq!(providers.posts.lock().unwrap().len(), checks_before);
    let queries_before = providers.probes.lock().unwrap().len();
    set(
        &desktop,
        AiChannel {
            base_url: format!("{}/ai/v1", store.owner().unwrap().origin),
            ..custom(AiPreset::OpenaiCompatible, "former-billing")
        },
        AiChannel::default(),
        Some("key-for-rejected-endpoint"),
        None,
    );
    assert_eq!(
        desktop.check_ai_channel(Some(AiRole::Text)).unwrap().state,
        "legacy_billing_requires_publisher"
    );
    assert_eq!(providers.probes.lock().unwrap().len(), queries_before);
}

#[test]
fn managed_refresh_sends_with_refreshed_key_and_keeps_custom_slots() {
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let custom_text = custom(AiPreset::Deepseek, "deepseek-v4-pro");
    let custom_image = custom(AiPreset::Siliconflow, "test/image-model");
    set(
        &desktop,
        custom_text.clone(),
        AiChannel::default(),
        Some("isolated-text-key"),
        None,
    );
    assert!(
        desktop
            .check_ai_channel(Some(AiRole::Image))
            .unwrap()
            .image
            .ok
    );
    assert_eq!(providers.grants.load(Ordering::SeqCst), 1);
    set(
        &desktop,
        AiChannel::default(),
        custom_image.clone(),
        None,
        Some("isolated-image-key"),
    );
    providers.managed_version.store(2, Ordering::SeqCst);
    *providers.reply.lock().unwrap() =
        Some(json!({"output_text":materials(Theater::En).to_string()}));
    let draft = draft(&store, 52, Theater::En);
    desktop
        .ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            Some(b"reference-poster"),
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(providers.posts.lock().unwrap()[0].0, "managed-v2");
    assert_eq!(providers.grants.load(Ordering::SeqCst), 2);
    assert_eq!(
        store.settings().unwrap().ai_channels.unwrap().image.model,
        custom_image.model
    );
    let resumed = set(&desktop, custom_text, custom_image, None, None);
    let status = resumed.ai_channel_status.unwrap();
    assert!(status.text.has_key && status.image.has_key);
}

#[test]
fn cover_headline_is_repaired_before_install_and_ordinary_resume_never_buys_more_text() {
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let stop = AtomicBool::new(false);
    set(
        &desktop,
        custom(AiPreset::Deepseek, "deepseek-v4-pro"),
        AiChannel::default(),
        Some("isolated-key"),
        None,
    );
    let draft = draft(&store, 731, Theater::En);
    let mut original = materials(Theater::En);
    original["cover_headline"] = json!("She Did Not Know His Secret");
    *providers.reply.lock().unwrap() = Some(
        json!({"choices":[{"finish_reason":"stop","message":{"content":original.to_string()}}]}),
    );
    for _ in 0..2 {
        let generated = desktop
            .ai
            .generate_publication_with_reference(&store, &draft.id, false, None, &stop)
            .unwrap();
        assert_eq!(
            generated.overlay_text.unwrap().replace('\n', " "),
            "She Didn't Know His Secret"
        );
        assert_eq!(generated.state, PublicationState::Ready);
        let record = store.publication_request(&draft.id).unwrap().unwrap();
        assert_eq!(
            record.upstream_request_id.as_deref(),
            Some("provider-request-one")
        );
        let posts = providers.posts.lock().unwrap();
        assert_eq!(posts.len(), 1);
        assert_eq!(posts[0].1, record.key);
    }
}

#[test]
fn completed_custom_refusal_is_terminal_and_a_late_probe_cannot_commit_after_member_switch() {
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let text = custom(AiPreset::Deepseek, "deepseek-v4-pro");
    set(
        &desktop,
        text,
        AiChannel::default(),
        Some("isolated-key"),
        None,
    );
    *providers.reply.lock().unwrap() =
        Some(json!({"choices":[{"finish_reason":"stop","message":{"refusal":"refused"}}]}));
    let draft = draft(&store, 53, Theater::En);
    let error = desktop
        .ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap_err();
    assert_eq!(error.code, "ai_local_rule_rejected");
    assert_eq!(
        error.upstream_request_id.as_deref(),
        Some("provider-request-one")
    );
    let receipt = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(!receipt.pending());
    assert!(
        desktop
            .ai
            .generate_publication_with_reference(
                &store,
                &draft.id,
                false,
                None,
                &AtomicBool::new(false),
            )
            .is_err()
    );
    assert_eq!(providers.posts.lock().unwrap().len(), 1);
    assert_eq!(
        store
            .publication_request(&draft.id)
            .unwrap()
            .unwrap()
            .ai_preset,
        Some(AiPreset::Deepseek)
    );
    let (entered, wait) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    *providers.pause.lock().unwrap() = Some((entered, resume));
    let health_before = store.settings().unwrap().ai_health.unwrap().checked_at;
    let pending = {
        let desktop = desktop.clone();
        std::thread::spawn(move || desktop.check_ai_channel(Some(AiRole::Text)))
    };
    wait.recv_timeout(Duration::from_secs(5)).unwrap();
    desktop.platform_logout().unwrap();
    providers.member.0.lock().unwrap().0 = new_id();
    desktop.youtube_workspace_login().unwrap();
    release.send(()).unwrap();
    assert!(pending.join().unwrap().is_err());
    stop_monitors(&desktop);
    assert_eq!(
        store.settings().unwrap().ai_health.unwrap().checked_at,
        health_before
    );
    let snapshot = desktop.snapshot().unwrap();
    assert!(snapshot.settings.unwrap().ai_channels.is_none());
}

fn cover_draft(store: &Workspace, index: usize) -> PublicationDraft {
    let draft = draft(store, index, Theater::En);
    store
        .mutate_publication(&draft.id, draft.revision, |draft| {
            draft.state = PublicationState::Ready;
            draft.cleanup = Some(crate::publisher::CleanupReport {
                version: Some(1),
                needs_review: false,
                findings: Vec::new(),
            });
            draft.cover_prompt = Some("A woman reads a letter at the door".into());
            draft.overlay_text = Some("Lost Letter".into());
            Ok(())
        })
        .unwrap()
}

#[test]
fn synchronous_cover_presets_send_the_expected_json_or_multipart_and_install_images() {
    use crate::publisher::ai::publication::material_cover::CoverIntent;
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let media = Adapters {
        accept_test_image: true,
        ..Default::default()
    };
    let stop = AtomicBool::new(false);
    let tests = [
        (AiPreset::Platform, "gpt-image", true, ImageProtocol::Edits),
        (
            AiPreset::AliyunBailian,
            "qwen-image-3.0",
            true,
            ImageProtocol::Generations,
        ),
        (
            AiPreset::AliyunBailian,
            "qwen-image-2.1-turbo",
            false,
            ImageProtocol::Generations,
        ),
        (
            AiPreset::VolcengineArk,
            "doubao-seedream-4-0-250828",
            true,
            ImageProtocol::Generations,
        ),
        (
            AiPreset::VolcengineArk,
            "ep-cover-test",
            false,
            ImageProtocol::Generations,
        ),
        (
            AiPreset::Siliconflow,
            "Kwai-Kolors/Kolors",
            false,
            ImageProtocol::Generations,
        ),
        (
            AiPreset::OpenaiCompatible,
            "synthetic-generate",
            false,
            ImageProtocol::Generations,
        ),
        (
            AiPreset::OpenaiCompatible,
            "synthetic-edit",
            true,
            ImageProtocol::Edits,
        ),
    ];
    for (index, (preset, model, reference, protocol)) in tests.into_iter().enumerate() {
        let mut image = if preset == AiPreset::Platform {
            AiChannel::default()
        } else {
            custom(preset, model)
        };
        if preset != AiPreset::Platform {
            image.image_reference = Some(reference);
        }
        if preset == AiPreset::OpenaiCompatible {
            image.image_protocol = Some(protocol);
        }
        let key = format!("isolated-cover-key-{index}");
        set(
            &desktop,
            AiChannel::default(),
            image,
            None,
            (preset != AiPreset::Platform).then_some(key.as_str()),
        );
        let response = if model == "qwen-image-3.0" {
            providers
                .download_replies
                .lock()
                .unwrap()
                .push_back(Ok(b"image".to_vec()));
            json!({"data":[{"url":"https://dashscope-result-sh.oss-cn-shanghai.aliyuncs.com/asset/a.png?sig=synthetic"}]})
        } else if preset == AiPreset::Siliconflow {
            providers
                .download_replies
                .lock()
                .unwrap()
                .push_back(Ok(b"image".to_vec()));
            json!({"images":[{"url":"https://api.siliconflow.cn/asset/a.png?sig=synthetic"}]})
        } else {
            json!({"data":[{"b64_json":"aW1hZ2U="}]})
        };
        *providers.reply.lock().unwrap() = Some(response);
        let draft = cover_draft(&store, index + 100);
        let reference = if reference {
            b"synthetic reference".as_slice()
        } else {
            &[]
        };
        let generated = desktop
            .ai
            .material_cover(
                &store,
                &draft,
                None,
                &media,
                reference,
                CoverIntent::Restore,
                &stop,
            )
            .unwrap();
        let receipt = generated.cover_request.unwrap();
        assert_eq!(receipt.state, RequestState::Complete);
        assert_eq!(receipt.ai_preset, Some(preset));
        assert_eq!(receipt.prompt_version, 8);
        assert_eq!(
            std::fs::read(generated.cover_path.unwrap()).unwrap(),
            b"image"
        );
        assert_eq!(receipt.source_sha256.is_some(), !reference.is_empty());
        let posts = providers.posts.lock().unwrap();
        let payload = &posts.last().unwrap().2;
        let multipart = *providers
            .image_post_references
            .lock()
            .unwrap()
            .last()
            .unwrap();
        assert_eq!(multipart, protocol == ImageProtocol::Edits);
        assert_eq!(payload["model"], model);
        assert_eq!(
            payload.get("image").is_some(),
            protocol == ImageProtocol::Generations && !reference.is_empty()
        );
        let direction = payload["prompt"].as_str().unwrap();
        match preset {
            AiPreset::OpenaiCompatible | AiPreset::Platform => {
                assert!(direction.contains("bottom 18%"))
            }
            AiPreset::VolcengineArk => assert!(direction.contains("inscribed 16:9")),
            _ => assert!(direction.contains("already 16:9")),
        }
        match preset {
            AiPreset::Platform => {
                assert_eq!(payload["size"], "1536x1024");
                assert_eq!(payload["quality"], "auto");
                assert!(
                    payload["prompt"]
                        .as_str()
                        .unwrap()
                        .contains("NATIVE CANVAS")
                );
                assert_eq!(payload["n"], 1);
                assert_eq!(payload["response_format"], "b64_json");
            }
            AiPreset::VolcengineArk => {
                assert_eq!(payload["stream"], false);
                assert_eq!(payload["response_format"], "b64_json");
            }
            AiPreset::AliyunBailian => assert_eq!(payload["response_format"], "b64_json"),
            AiPreset::Siliconflow => assert_eq!(payload["image_size"], "1024x576"),
            _ => assert!(payload.get("quality").is_none()),
        }
        if reference.is_empty() {
            let prompt = payload["prompt"].as_str().unwrap();
            assert!(!prompt.contains("reference image"));
            assert!(prompt.contains("Lost Letter") && prompt.contains("DramaBox"));
        }
    }
    assert_eq!(providers.posts.lock().unwrap().len(), 8);
    assert_eq!(providers.image_downloads.load(Ordering::SeqCst), 2);
    let unsupported = desktop
        .save_ai_services(
            ServiceEdit {
                ai_channels: Some(AiChannels {
                    text: AiChannel::default(),
                    image: custom(AiPreset::AliyunBailian, "wanx-async"),
                }),
                ..Default::default()
            },
            "",
            AiChannelKeys {
                text: None,
                image: Some("isolated-cover-key".into()),
            },
        )
        .unwrap_err();
    assert_eq!(unsupported.code, "image_model_unsupported");
}

#[test]
fn accepted_cover_resumes_only_its_get_and_expiry_never_posts_after_switching_providers() {
    use crate::publisher::ai::publication::material_cover::CoverIntent;
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let media = Adapters {
        accept_test_image: true,
        ..Default::default()
    };
    let stop = AtomicBool::new(false);
    for (index, expired) in [false, true].into_iter().enumerate() {
        set(
            &desktop,
            AiChannel::default(),
            custom(AiPreset::Siliconflow, "Kwai-Kolors/Kolors"),
            None,
            Some("silicon-image-key"),
        );
        *providers.reply.lock().unwrap() = Some(json!({
            "images":[{"url":"https://api.siliconflow.cn/asset/original.png?signature=encrypted-at-rest"}]
        }));
        providers.download_replies.lock().unwrap().extend([
            Err(Error::business(
                "image_download_unavailable",
                "synthetic offline",
            )),
            if expired {
                Err(Error::business("image_url_expired", "synthetic expired"))
            } else {
                Ok(b"image".to_vec())
            },
        ]);
        let draft = cover_draft(&store, index + 220);
        let original = desktop
            .ai
            .material_cover(
                &store,
                &draft,
                None,
                &media,
                &[],
                CoverIntent::Restore,
                &stop,
            )
            .unwrap_err();
        assert_eq!(original.code, "ai_result_unknown");
        assert_eq!(
            original.upstream_request_id.as_deref(),
            Some("provider-request-one")
        );
        let current = store.publication_draft(&draft.id).unwrap();
        let request = current.cover_request.as_ref().unwrap();
        assert!(
            !serde_json::to_string(&current)
                .unwrap()
                .contains("encrypted-at-rest")
        );
        set(
            &desktop,
            AiChannel::default(),
            custom(AiPreset::VolcengineArk, "ep-next"),
            None,
            Some("ark-image-key"),
        );
        let recovered = desktop.ai.material_cover(
            &store,
            &current,
            None,
            &media,
            &[],
            CoverIntent::Retry(&request.key),
            &stop,
        );
        if expired {
            assert_eq!(recovered.unwrap_err().code, "ai_result_unknown");
            let again = desktop
                .ai
                .material_cover(
                    &store,
                    &current,
                    None,
                    &media,
                    &[],
                    CoverIntent::Retry(&request.key),
                    &stop,
                )
                .unwrap_err();
            assert_eq!(
                again.upstream_request_id.as_deref(),
                Some("provider-request-one")
            );
        } else {
            assert!(recovered.unwrap().cover_path.is_some());
        }
        assert_eq!(providers.posts.lock().unwrap().len(), index + 1);
        assert_eq!(
            providers.image_downloads.load(Ordering::SeqCst),
            (index + 1) * 2
        );
    }
}

#[test]
fn unsafe_image_results_keep_a_terminal_receipt_without_storing_the_url_or_key() {
    use crate::publisher::ai::{image, publication::material_cover::CoverIntent};
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut config = custom(AiPreset::OpenaiCompatible, "cover-json");
    config.image_download_host = Some("cdn.example.test".into());
    let key = "synthetic-secret-for-cdn-test";
    set(&desktop, AiChannel::default(), config, None, Some(key));
    let stop = AtomicBool::new(false);
    let media = Adapters::default();
    for (index, url) in [
        "https://169.254.169.254/image",
        "https://unexpected.example.test/image",
        "https://cdn.example.test/image?credential=synthetic-secret-for-cdn-test",
    ]
    .into_iter()
    .enumerate()
    {
        *providers.reply.lock().unwrap() = Some(json!({"data":[{"url":url}]}));
        let draft = cover_draft(&store, 350 + index);
        let error = desktop
            .ai
            .material_cover(
                &store,
                &draft,
                None,
                &media,
                &[],
                CoverIntent::Restore,
                &stop,
            )
            .unwrap_err();
        assert_eq!(error.code, "ai_result_unknown");
        assert_eq!(
            error.upstream_request_id.as_deref(),
            Some("provider-request-one")
        );
        assert!(!error.message.contains(key));
        let current = store.publication_draft(&draft.id).unwrap();
        let request = current.cover_request.as_ref().unwrap();
        assert!(matches!(
            image::fetch_state(&store, &request.key).unwrap(),
            Some(ImageFetchState::Unavailable)
        ));
        assert!(
            desktop
                .ai
                .material_cover(
                    &store,
                    &current,
                    None,
                    &media,
                    &[],
                    CoverIntent::Retry(&request.key),
                    &stop,
                )
                .is_err()
        );
        assert_eq!(providers.posts.lock().unwrap().len(), index + 1);
        assert_eq!(providers.image_downloads.load(Ordering::SeqCst), 0);
    }
}

#[test]
fn v4_and_both_v5_quality_settings_replay_only_matching_fingerprints_on_explicit_retry() {
    verify_pending_cover(8, 8, "auto");
    verify_pending_cover(7, 7, "auto");
    verify_pending_cover(6, 6, "auto");
    verify_pending_cover(4, 4, "high");
    verify_pending_cover(5, 5, "high");
    verify_pending_cover(5, 5, "auto");
}

#[test]
fn v3_unknown_cover_keeps_key_until_explicit_retry_and_replays_auto_payload() {
    verify_pending_cover(3, 3, "auto");
}

#[test]
fn v2_retries_include_old_clients_that_saved_v3_for_v2_wire_bytes() {
    verify_pending_cover(2, 2, "auto");
    verify_pending_cover(3, 2, "auto");
}

fn verify_pending_cover(receipt_version: u32, template_version: u32, quality: &str) {
    use crate::legacy_json::python_json;
    use crate::publisher::{
        GenerationRequest, ai::publication::material_cover::CoverIntent, compatibility::digest,
    };
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    set(
        &desktop,
        AiChannel::default(),
        AiChannel::default(),
        None,
        None,
    );
    let media = Adapters {
        accept_test_image: true,
        ..Default::default()
    };
    let stop = AtomicBool::new(false);
    let draft = cover_draft(&store, 400);
    let reference = b"synthetic reference";
    let mut wire_draft = draft.clone();
    wire_draft.cover_request = Some(GenerationRequest {
        state: RequestState::Pending,
        ..Default::default()
    });
    let prompt =
        youtube_materials::cover_prompt_with_mode(&wire_draft, true, template_version, "1536x1024")
            .unwrap();
    assert_eq!(
        prompt.contains("CHARACTER & STYLE FIDELITY"),
        template_version == 2
    );
    let payload = json!({"model":"gpt-image","size":"1536x1024","quality":quality,"n":1,"response_format":"b64_json","prompt":prompt});
    let mut wire = format!(
        "https://managed.example.test/v1{}",
        python_json(&payload, false)
    )
    .into_bytes();
    wire.extend_from_slice(reference);
    let original = GenerationRequest {
        key: new_id(),
        prompt_version: receipt_version,
        supersedes: (receipt_version != template_version).then(new_id),
        state: RequestState::Pending,
        ai_preset: Some(AiPreset::Platform),
        fingerprint: digest(&wire),
        source_sha256: Some(digest(reference)),
        ..Default::default()
    };
    let pending = store
        .mutate_publication(&draft.id, draft.revision, |d| {
            d.cover_request = Some(original.clone());
            Ok(())
        })
        .unwrap();
    let run = |intent| {
        desktop
            .ai
            .material_cover(&store, &pending, None, &media, reference, intent, &stop)
    };
    assert_eq!(
        run(CoverIntent::Restore).unwrap_err().code,
        "ai_result_unknown"
    );
    assert!(run(CoverIntent::Retry("stale")).is_err());
    let changed = desktop.ai.material_cover(
        &store,
        &pending,
        None,
        &media,
        b"different reference",
        CoverIntent::Retry(&original.key),
        &stop,
    );
    assert_eq!(changed.unwrap_err().code, "ai_request_changed");
    assert_eq!(
        store
            .publication_draft(&draft.id)
            .unwrap()
            .cover_request
            .unwrap()
            .key,
        original.key
    );
    assert!(providers.posts.lock().unwrap().is_empty());
    *providers.reply.lock().unwrap() = Some(json!({"data":[{"b64_json":"aW1hZ2U="}]}));
    let result = run(CoverIntent::Retry(&original.key)).unwrap();
    let receipt = result.cover_request.as_ref().unwrap();
    assert_eq!(receipt.prompt_version, template_version);
    assert_eq!(receipt.supersedes.as_ref(), Some(&original.key));
    assert_eq!(receipt.fingerprint, original.fingerprint);
    assert_ne!(receipt.key, original.key);
    std::fs::remove_file(result.cover_path.as_ref().unwrap()).unwrap();
    let recovered = desktop
        .ai
        .material_cover(
            &store,
            &result,
            None,
            &media,
            reference,
            CoverIntent::Restore,
            &stop,
        )
        .unwrap();
    assert_eq!(recovered.cover_request.unwrap().key, receipt.key);
    let posts = providers.posts.lock().unwrap();
    assert_eq!(posts.len(), 1);
    assert_eq!(posts[0].1, receipt.key);
    assert_eq!(posts[0].2, payload);
}

#[test]
fn v15_pending_text_keeps_its_original_contract_until_explicit_retry() {
    use crate::legacy_json::python_json;
    use crate::publisher::{compatibility::digest, publication::PublicationRequest};
    let (_dir, desktop, providers) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let stop = AtomicBool::new(false);
    set(
        &desktop,
        AiChannel::default(),
        AiChannel::default(),
        None,
        None,
    );
    let d = draft(&store, 737, Theater::En);
    let reference = b"reference-poster";
    let payload = youtube_materials::text_payload(&d, "gpt-6.2-sol", 15).unwrap();
    let fingerprint = digest(
        format!(
            "youtube-materials-v6:https://managed.example.test/v1/responses{}:{}:{}:{}",
            python_json(&payload, false),
            digest(reference),
            d.input.source_id,
            d.profile.title_prefix.as_deref().unwrap_or_default()
        )
        .as_bytes(),
    );
    let key = "pending-v15";
    store
        .save_publication_request(
            &d.id,
            &PublicationRequest {
                key: key.into(),
                prompt_version: 15,
                payload: payload.clone(),
                fingerprint,
                retry_reserved: true,
                ..Default::default()
            },
        )
        .unwrap();
    let resume = |retry| {
        desktop
            .ai
            .generate_publication_text(&store, &d.id, false, Some(reference), &stop, retry)
    };
    assert_eq!(resume(None).unwrap_err().code, "ai_result_unknown");
    assert!(resume(Some("wrong-key")).is_err());
    assert!(providers.posts.lock().unwrap().is_empty());
    assert_eq!(store.publication_request(&d.id).unwrap().unwrap().key, key);
    *providers.reply.lock().unwrap() =
        Some(json!({"output_text":materials(Theater::En).to_string()}));
    let result = resume(Some(key)).unwrap();
    assert!(result.cover_prompt.unwrap().contains("Poster V7: "));
    resume(None).unwrap();
    let stored = store.publication_request(&d.id).unwrap().unwrap();
    assert_eq!(stored.prompt_version, 15);
    assert_eq!(stored.supersedes.as_deref(), Some(key));
    assert_eq!(stored.payload, payload);
    let posts = providers.posts.lock().unwrap();
    assert_eq!(posts.len(), 1);
    assert_eq!(posts[0].1, stored.key);
}
