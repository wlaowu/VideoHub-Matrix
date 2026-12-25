use super::*;
use std::sync::atomic::AtomicUsize;

#[test]
fn quota_advice_distinguishes_payment_sources_without_reclassifying_unknown_posts() {
    for code in [
        "insufficient_quota",
        "insufficient_user_quota",
        "quota_not_enough",
    ] {
        let error = generation_http_failure(403, &json!({"error":{"code":code}}));
        assert_eq!(error.code, code);
        assert_eq!(
            error.paid_outcome,
            Some(PaidOutcome::ConfirmedPreExecutionRejected)
        );
        assert!(error.message.contains("内置 AI 请检查平台积分"));
        assert!(error.message.contains("自定义模型请检查服务商"));
    }
    let body = json!({"error":{"message":"余额不足"}});
    assert!(
        service_failure(403, &body)
            .message
            .contains("自定义模型请检查服务商")
    );
    let unknown = generation_http_failure(502, &body);
    assert_eq!(unknown.paid_outcome, Some(PaidOutcome::SentOutcomeUnknown));
    assert!(!unknown.message.contains("积分"));
    assert!(!service_failure(403, &Value::Null).message.contains("积分"));
}

#[test]
fn inactive_license_points_to_account_authorization_and_keeps_provider_code() {
    let error = service_failure(403, &json!({"error":{"code":"license_inactive"}}));
    assert_eq!(error.code, "license_inactive");
    assert_eq!(error.http_status, Some(403));
    assert_eq!(
        error.diagnostic.as_deref(),
        Some("HTTP 403 license_inactive")
    );
    assert!(error.message.contains("账号与授权"));
    assert!(error.message.contains("卡密"));
}

#[test]
fn youtube_image_contract_uses_explicit_platform_preset_and_exact_model() {
    let old =
        json!({"model":"gpt-image","size":"2048x1152","quality":"high","n":"1","prompt":"cover"});
    for (size, expected) in [("2048x1152", "1536x1024"), ("1024x1024", "1024x1024")] {
        let mut payload = old.clone();
        payload["size"] = json!(size);
        apply_youtube_image_contract(Some(AiPreset::Platform), &mut payload, false);
        assert_eq!(
            payload,
            json!({"model":"gpt-image","size":expected,"quality":"auto","n":1,"prompt":"cover","response_format":"b64_json"})
        );
    }
    for quality in ["high", "auto"] {
        let mut payload = old.clone();
        payload["quality"] = json!(quality);
        apply_youtube_image_contract(Some(AiPreset::Platform), &mut payload, true);
        assert_eq!(payload["quality"], quality);
        assert_eq!(payload["size"], "1536x1024");
    }
    for (preset, model) in [
        (None, "gpt-image"),
        (Some(AiPreset::OpenaiCompatible), "gpt-image"),
        (Some(AiPreset::Platform), "different-model"),
    ] {
        let mut payload = old.clone();
        payload["model"] = json!(model);
        let expected = payload.clone();
        apply_youtube_image_contract(preset, &mut payload, true);
        assert_eq!(payload, expected);
    }
}

#[test]
fn unresolved_or_failed_cover_needs_key_bound_decision_even_if_inputs_changed() {
    let (_dir, store, _, _) = fixture();
    let job = store.add(Job::default()).unwrap();
    let old = generation_key(&store, &job.id, "cover", "old-wire", 2).unwrap();
    for state in [
        RequestState::Pending,
        RequestState::Received,
        RequestState::Failed,
    ] {
        store
            .update(&job.id, |job| {
                job.ai_requests.get_mut("cover").unwrap().state = state;
                Ok(())
            })
            .unwrap();
        let result = generation_key(&store, &job.id, "cover", "corrected-wire", 2);
        let current = store.get(&job.id).unwrap().ai_requests["cover"].clone();
        assert_eq!(result.unwrap_err().code, "ai_request_pending");
        assert_eq!(current.key, old);
        if state == RequestState::Received {
            let info = store
                .pending_paid_task(&store.get(&job.id).unwrap())
                .unwrap()
                .remove(0);
            assert_eq!(info.key, old);
            assert!(matches!(
                info.image_fetch_state,
                Some(crate::publisher::ImageFetchState::Unavailable)
            ));
        }
        assert_eq!(current.state, state);
    }
}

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
    probes: AtomicUsize,
    calls: Mutex<Vec<String>>,
    fail: AtomicBool,
    response_override: Mutex<Option<Value>>,
    cancel_after_response: AtomicBool,
    delivery_barriers: Mutex<Option<(Arc<std::sync::Barrier>, Arc<std::sync::Barrier>)>>,
    model_reply: Mutex<Option<Result<Value>>>,
    change_model: Mutex<Option<Arc<Workspace>>>,
}
impl AiGateway for Gateway {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        self.probes.fetch_add(1, Ordering::SeqCst);
        if let Some(store) = self.change_model.lock().unwrap().take() {
            store
                .update_settings(|s| {
                    s.text_model = "new-model".into();
                    s.ai_health = None;
                    Ok(())
                })
                .unwrap();
        }
        if let Some(reply) = self.model_reply.lock().unwrap().take() {
            return reply;
        }
        Ok(json!({"data":[{"id":"gpt-6-luna"},{"id":"gpt-image-2.5-flare"}]}))
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("health must not request capabilities")
    }
    fn response(&self, _: &AiConnection, _: &Value, key: &str, stop: &AtomicBool) -> Result<Value> {
        self.calls.lock().unwrap().push(key.into());
        let barriers = self.delivery_barriers.lock().unwrap().take();
        if let Some((arrived, release)) = barriers {
            arrived.wait();
            release.wait();
        }
        if self.fail.load(Ordering::SeqCst) {
            let mut failure =
                service_failure(409, &json!({"error":{"code":"AI_GATEWAY_OUTCOME_UNKNOWN"}}));
            failure.upstream_request_id = Some("upstream-failure".into());
            return Err(failure);
        }
        if self.cancel_after_response.swap(false, Ordering::SeqCst) {
            stop.store(true, Ordering::SeqCst);
        }
        if let Some(body) = self.response_override.lock().unwrap().take() {
            return Ok(body);
        }
        Ok(
            json!({"_videobuddy_upstream_request_id":"upstream-success","output":[{"content":[{"type":"output_text","text":"```json\n{\"title\":\"标题\",\"description\":\"简介\",\"cover_prompt\":\"设计\"}\n```"}]}]}),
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
        panic!("text must not generate images")
    }
}
fn fixture() -> (tempfile::TempDir, Workspace, Arc<Gateway>, AiPacking) {
    let folder = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        folder.path(),
        &folder.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            Ok(())
        })
        .unwrap();
    store.set_secret("openai_key", Some(&"synthetic")).unwrap();
    let gateway = Arc::new(Gateway {
        probes: AtomicUsize::new(0),
        calls: Mutex::new(Vec::new()),
        fail: AtomicBool::new(true),
        response_override: Mutex::new(None),
        cancel_after_response: AtomicBool::new(false),
        delivery_barriers: Mutex::new(None),
        model_reply: Mutex::new(None),
        change_model: Mutex::new(None),
    });
    let packing = AiPacking::new(gateway.clone());
    (folder, store, gateway, packing)
}
#[test]
fn service_address_normalization_and_legacy_personal_images_do_not_fall_back() {
    assert_eq!(
        ai_base_url("http://127.0.0.1:8317/").unwrap(),
        "http://127.0.0.1:8317/v1"
    );
    assert_eq!(
        ai_base_url("https://relay.example/gateway/v1/").unwrap(),
        "https://relay.example/gateway/v1"
    );
    assert_eq!(
        ai_base_url("https://ARK.example.test:443/api/v3/").unwrap(),
        "https://ark.example.test/api/v3"
    );
    assert_eq!(
        ai_base_url("https://cloud.example.test/compatible-mode/v1").unwrap(),
        "https://cloud.example.test/compatible-mode/v1"
    );
    for url in [
        "https://example.com/api/v3/chat/completions",
        "https://example.com/v1/images/generations",
        "https://example.com/v1/models",
        "https://example.com/v1#credentials",
        "http://relay.example/v1",
        "https://user:secret@example.com/v1",
        "https://example.com/v1?key=secret",
        "file:///etc/passwd",
        "https://example.com/v1/responses",
    ] {
        assert!(ai_base_url(url).is_err());
    }
    let (_folder, store, gateway, packing) = fixture();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Local;
            Ok(())
        })
        .unwrap();
    assert!(
        packing
            .ensure(&store, true, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(gateway.probes.load(Ordering::SeqCst), 0);
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn transient_health_failure_remains_retryable_without_starting_generation() {
    for (failure, expected) in [
        (
            Error::business("account_timeout", "连接暂时不可用。"),
            "ai_health_temporary",
        ),
        (
            Error::business("account_network", "连接暂时不可用。"),
            "ai_health_temporary",
        ),
        (
            Error::business("timeout", "连接暂时不可用。"),
            "ai_health_temporary",
        ),
        (
            Error::business("network_error", "连接暂时不可用。"),
            "ai_health_temporary",
        ),
        (
            service_failure(503, &json!({"error":{"code":"server_error"}})),
            "ai_health_temporary",
        ),
        (
            service_failure(401, &json!({"error":{"code":"invalid_api_key"}})),
            "ai_health_failed",
        ),
        (
            service_failure(403, &json!({"error":{"code":"forbidden"}})),
            "ai_health_failed",
        ),
        (
            service_failure(429, &json!({"error":{"code":"rate_limit_exceeded"}})),
            "ai_health_failed",
        ),
    ] {
        let (_folder, store, gateway, packing) = fixture();
        *gateway.model_reply.lock().unwrap() = Some(Err(failure));
        let error = packing
            .ensure(&store, false, &AtomicBool::new(false))
            .err()
            .unwrap();
        assert_eq!(error.code, expected);
        assert_eq!(gateway.probes.load(Ordering::SeqCst), 1);
        assert!(gateway.calls.lock().unwrap().is_empty());
        packing
            .ensure(&store, false, &AtomicBool::new(false))
            .unwrap();
        assert_eq!(gateway.probes.load(Ordering::SeqCst), 2);
    }
}

#[test]
fn health_distinguishes_unconfigured_denied_timeout_missing_and_changed_configuration() {
    let (_folder, store, gateway, packing) = fixture();
    let store = Arc::new(store);
    let stop = AtomicBool::new(false);
    ServiceConfiguration::new(&store, &packing)
        .clear_key()
        .unwrap();
    assert_eq!(
        packing.health(&store, true, &stop).unwrap().state,
        "unconfigured"
    );
    assert_eq!(gateway.probes.load(Ordering::SeqCst), 0);
    store
        .set_secret("openai_key", Some(&"synthetic-health-secret"))
        .unwrap();
    assert_eq!(packing.health(&store, true, &stop).unwrap().state, "ready");
    packing.ensure(&store, true, &stop).unwrap();
    assert_eq!(gateway.probes.load(Ordering::SeqCst), 1);
    assert!(
        !serde_json::to_string(&store.settings().unwrap())
            .unwrap()
            .contains("synthetic-health-secret")
    );
    *gateway.model_reply.lock().unwrap() = Some(Err(service_failure(
        401,
        &json!({"error":{"code":"invalid_api_key"}}),
    )));
    assert_eq!(
        packing.health(&store, true, &stop).unwrap().state,
        "unauthorized"
    );
    *gateway.model_reply.lock().unwrap() =
        Some(Err(Error::business("timeout", "连接超时，请检查网络。")));
    assert_eq!(
        packing.health(&store, true, &stop).unwrap().state,
        "timeout"
    );
    let missing = json!({"data":[{"id":"gpt-6-luna","capabilities":["text"]}]});
    *gateway.model_reply.lock().unwrap() = Some(Ok(missing.clone()));
    let report = packing.health(&store, true, &stop).unwrap();
    assert!(report.text.ok && !report.image.ok);
    *gateway.model_reply.lock().unwrap() = Some(Ok(missing));
    assert_eq!(
        packing.ensure(&store, true, &stop).err().unwrap().code,
        "ai_health_failed"
    );
    *gateway.change_model.lock().unwrap() = Some(store.clone());
    assert_eq!(
        packing.health(&store, true, &stop).unwrap().state,
        "configuration_changed"
    );
    assert!(store.settings().unwrap().ai_health.is_none());
    packing.health(&store, true, &stop).unwrap();
    ServiceConfiguration::new(&store, &packing)
        .clear_key()
        .unwrap();
    assert!(store.settings().unwrap().ai_health.is_none());
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn missing_evidence_never_probes_and_only_explicit_resolution_can_send_a_second_post() {
    let (_folder, store, gateway, packing) = fixture();
    let job = store.add(Job::default()).unwrap();
    let stop = AtomicBool::new(false);
    assert_eq!(
        packing
            .generate_text(&store, &job.id, &stop)
            .unwrap_err()
            .code,
        "validation"
    );
    assert_eq!(gateway.probes.load(Ordering::SeqCst), 0);
    store
        .update(&job.id, |j| {
            j.facts = "合成剧情依据".repeat(10);
            Ok(())
        })
        .unwrap();
    assert_eq!(
        packing
            .generate_text(&store, &job.id, &stop)
            .unwrap_err()
            .code,
        "ai_result_unknown"
    );
    use task_generation::TaskAsset;
    let job = store.get(&job.id).unwrap();
    let first = job.ai_requests["text"].key.clone();
    let pending = store.pending_paid_task(&job).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(
        pending[0].upstream_request_id.as_deref(),
        Some("upstream-failure")
    );
    gateway.fail.store(false, Ordering::SeqCst);
    drop(store);
    let store = Workspace::open(
        _folder.path(),
        &_folder.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap();
    store.set_secret("openai_key", Some(&"synthetic")).unwrap();
    for _ in 0..2 {
        assert_eq!(
            packing
                .generate_text(&store, &job.id, &stop)
                .unwrap_err()
                .code,
            "ai_request_pending"
        );
    }
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    packing
        .generate_task(&store, &job, TaskAsset::Text, Some(&first), None, &stop)
        .unwrap();
    assert!(
        packing
            .generate_task(&store, &job, TaskAsset::Text, Some(&first), None, &stop)
            .is_err()
    );
    packing.generate_text(&store, &job.id, &stop).unwrap();
    let current = store.get(&job.id).unwrap();
    assert_eq!(current.title, "标题");
    let receipt = &current.ai_requests["text"];
    assert_eq!(receipt.state, RequestState::Complete);
    assert_eq!(receipt.supersedes.as_deref(), Some(first.as_str()));
    assert_eq!(
        receipt.upstream_request_id.as_deref(),
        Some("upstream-success")
    );
    assert_eq!(
        &*gateway.calls.lock().unwrap(),
        &[first, receipt.key.clone()]
    );
}
#[test]
fn late_result_cannot_overwrite_new_request_and_model_metadata_is_not_generation() {
    use task_generation::TaskAsset;
    let (_folder, store, gateway, packing) = fixture();
    let job = store
        .add(Job {
            facts: "原剧情事实".repeat(12),
            ..Job::default()
        })
        .unwrap();
    let arrived = Arc::new(std::sync::Barrier::new(2));
    let release = Arc::new(std::sync::Barrier::new(2));
    *gateway.delivery_barriers.lock().unwrap() = Some((arrived.clone(), release.clone()));
    gateway.fail.store(false, Ordering::SeqCst);
    std::thread::scope(|scope| {
        let worker =
            scope.spawn(|| packing.generate_text(&store, &job.id, &AtomicBool::new(false)));
        arrived.wait();
        let old = store.get(&job.id).unwrap();
        let first_key = &old.ai_requests["text"].key;
        let stop = AtomicBool::new(false);
        packing
            .generate_task(&store, &old, TaskAsset::Text, Some(first_key), None, &stop)
            .unwrap();
        let current = store
            .update(&job.id, |j| {
                j.title = "采用新结果".into();
                Ok(())
            })
            .unwrap();
        release.wait();
        assert_eq!(
            worker.join().unwrap().unwrap_err().code,
            "ai_request_changed"
        );
        let settled = store.get(&job.id).unwrap();
        assert_eq!(
            settled.ai_requests["text"].key,
            current.ai_requests["text"].key
        );
        assert_eq!(settled.title, "采用新结果");
        assert_eq!(gateway.calls.lock().unwrap().len(), 2);
    });
    assert_eq!(
        packing
            .health(&store, true, &AtomicBool::new(false))
            .unwrap()
            .state,
        "ready"
    );
    assert!(store.settings().unwrap().ai_last_generation.is_none());
}
#[test]
fn exact_original_prompts_and_fingerprints_match_shared_cases() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures/publisher-compatibility.json");
    let cases: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    for case in cases["text_requests"].as_array().unwrap() {
        let job = Job {
            name: case["name"].as_str().unwrap().into(),
            facts: case["facts"].as_str().unwrap().into(),
            ..Job::default()
        };
        let payload = text_payload(&job, "gpt-6-luna");
        assert_eq!(payload, case["payload"]);
        assert_eq!(
            digest(
                format!(
                    "{}{}",
                    case["url"].as_str().unwrap(),
                    python_json(&payload, false)
                )
                .as_bytes()
            ),
            case["fingerprint"]
        );
    }
}

#[test]
fn received_text_installs_after_reopen_without_probing_or_showing_a_paid_retry() {
    let (folder, store, gateway, packing) = fixture();
    let job = store
        .add(Job {
            facts: "原剧情事实".repeat(12),
            ..Job::default()
        })
        .unwrap();
    gateway.fail.store(false, Ordering::SeqCst);
    gateway.cancel_after_response.store(true, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    let error = packing.generate_text(&store, &job.id, &stop).unwrap_err();
    assert_eq!(error.code, "cancelled");
    assert_eq!(
        error.upstream_request_id.as_deref(),
        Some("upstream-success")
    );
    let received = store.get(&job.id).unwrap();
    assert_eq!(received.ai_requests["text"].state, RequestState::Received);
    assert!(received.title.is_empty());
    assert!(
        store
            .abandon_paid_task(
                &received,
                task_generation::TaskAsset::Text,
                &received.ai_requests["text"].key
            )
            .is_err()
    );
    drop(store);
    let store = Workspace::open(
        folder.path(),
        &folder.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap();
    assert!(
        store
            .pending_paid_task(&store.get(&job.id).unwrap())
            .unwrap()
            .is_empty()
    );
    packing
        .generate_text(&store, &job.id, &AtomicBool::new(false))
        .unwrap();
    let finished = store.get(&job.id).unwrap();
    assert_eq!(finished.title, "标题");
    assert_eq!(
        finished.ai_requests["text"].key,
        received.ai_requests["text"].key
    );
    assert_eq!(finished.ai_requests["text"].state, RequestState::Complete);
    assert_eq!(gateway.probes.load(Ordering::SeqCst), 1);
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn malformed_response_and_local_write_failure_keep_upstream_id_and_manual_resolution() {
    use task_generation::TaskAsset;
    for disk_failure in [false, true] {
        let (_folder, store, gateway, packing) = fixture();
        let job = store
            .add(Job {
                facts: "原剧情事实".repeat(12),
                ..Job::default()
            })
            .unwrap();
        let folder = store.folder(&job.id).unwrap();
        if disk_failure {
            std::fs::write(folder.join("ai-results"), b"not a directory").unwrap();
        } else {
            *gateway.response_override.lock().unwrap() = Some(
                json!({"_videobuddy_upstream_request_id":"upstream-success", "output_text":"invalid JSON"}),
            );
        }
        gateway.fail.store(false, Ordering::SeqCst);
        let stop = AtomicBool::new(false);
        let error = packing.generate_text(&store, &job.id, &stop).unwrap_err();
        assert_eq!(
            error.upstream_request_id.as_deref(),
            Some("upstream-success")
        );
        let job = store.get(&job.id).unwrap();
        if !disk_failure {
            assert_eq!(error.code, "ai_local_rule_rejected");
            assert_eq!(
                job.ai_requests["text"].outcome,
                Some(PaidOutcome::ReceivedLocalRuleRejected)
            );
            assert!(store.pending_paid_task(&job).unwrap().is_empty());
            assert!(packing.generate_text(&store, &job.id, &stop).is_err());
            assert_eq!(gateway.calls.lock().unwrap().len(), 1);
            continue;
        }
        let info = store.pending_paid_task(&job).unwrap().remove(0);
        assert_eq!(
            info.upstream_request_id.as_deref(),
            Some("upstream-success")
        );
        assert!(
            store
                .abandon_paid_task(&job, TaskAsset::Text, "wrong")
                .is_err()
        );
        store
            .abandon_paid_task(&job, TaskAsset::Text, &info.key)
            .unwrap();
        assert!(
            store
                .abandon_paid_task(&job, TaskAsset::Text, &info.key)
                .is_err()
        );
        let edited = store
            .update(&job.id, |j| {
                j.title = "手工标题".into();
                Ok(())
            })
            .unwrap();
        assert!(edited.ai_requests["text"].abandoned);
        crate::publisher::rules::publish::require_settled_generation(&edited, None, false).unwrap();
        packing.generate_text(&store, &job.id, &stop).unwrap();
        assert_eq!(store.get(&job.id).unwrap().title, "手工标题");
        assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    }
}

#[test]
fn legacy_failed_cover_prompt_needs_a_key_bound_decision_and_cannot_charge_reuse_source() {
    use crate::publisher::publication::PaidTarget;
    use task_generation::TaskAsset;
    let (_folder, store, gateway, packing) = fixture();
    let request: GenerationRequest = serde_json::from_value(
        json!({"key":"old-key","fingerprint":"old-fingerprint","state":"failed"}),
    )
    .unwrap();
    assert!(!request.abandoned && request.upstream_request_id.is_none());
    let mut job = Job {
        facts: "原剧情事实".repeat(12),
        material_mode: Some(MaterialMode::ReuseSource),
        ..Job::default()
    };
    job.ai_requests.insert("cover_prompt".into(), request);
    let job = store.add(job).unwrap();
    let stop = AtomicBool::new(false);
    assert_eq!(
        packing
            .generate_publication_cover_prompt(&store, &job.id, &stop)
            .unwrap_err()
            .code,
        "ai_request_pending"
    );
    let decision = store.pending_paid_task(&job).unwrap().remove(0);
    assert_eq!(decision.target, PaidTarget::TaskCover);
    let asset = TaskAsset::lookup(&job, decision.target, &decision.key).unwrap();
    assert!(
        packing
            .generate_task(&store, &job, asset, Some(&decision.key), None, &stop)
            .is_err()
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
    assert_eq!(gateway.probes.load(Ordering::SeqCst), 0);
    let job = store
        .update(&job.id, |j| {
            j.material_mode = None;
            Ok(())
        })
        .unwrap();
    gateway.fail.store(false, Ordering::SeqCst);
    packing
        .generate_task(&store, &job, asset, Some(&decision.key), None, &stop)
        .unwrap();
    assert!(
        packing
            .generate_task(&store, &job, asset, Some(&decision.key), None, &stop)
            .is_err()
    );
    let current = store.get(&job.id).unwrap();
    assert_eq!(current.cover_prompt, "设计");
    assert_eq!(
        current.ai_requests["cover_prompt"].supersedes.as_deref(),
        Some("old-key")
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn concurrent_confirmations_from_separate_sqlite_connections_can_only_spend_once() {
    use task_generation::TaskAsset;
    let (folder, store, gateway, packing) = fixture();
    let job = store
        .add(Job {
            facts: "原剧情事实".repeat(12),
            ..Job::default()
        })
        .unwrap();
    let key = generation_key(&store, &job.id, "text", "old-fingerprint", 2).unwrap();
    let job = store.get(&job.id).unwrap();
    let other = Workspace::open(
        folder.path(),
        &folder.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap();
    other.set_secret("openai_key", Some(&"synthetic")).unwrap();
    gateway.fail.store(false, Ordering::SeqCst);
    let start = std::sync::Barrier::new(2);
    let run = |store: &Workspace| {
        start.wait();
        packing.generate_task(
            store,
            &job,
            TaskAsset::Text,
            Some(&key),
            None,
            &AtomicBool::new(false),
        )
    };
    std::thread::scope(|scope| {
        let a = scope.spawn(|| run(&store));
        let b = run(&other);
        assert_ne!(a.join().unwrap().is_ok(), b.is_ok());
    });
    let settled = store.get(&job.id).unwrap();
    assert_eq!(settled.ai_requests["text"].state, RequestState::Complete);
    assert_eq!(
        settled.ai_requests["text"].supersedes.as_deref(),
        Some(key.as_str())
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn ambiguous_ai_responses_keep_status_without_leaking_provider_text_or_authorizing_retry() {
    for (status, reason) in [
        (502, "网关"),
        (504, "超时"),
        (429, "限流"),
        (403, "拒绝访问"),
        (503, "暂不可用"),
        (400, "异常"),
    ] {
        let error = generation_http_failure(
            status,
            &json!({"error":{"message":"private supplied details"}}),
        );
        assert_eq!(error.code, "ai_result_unknown");
        assert_eq!(error.paid_outcome, Some(PaidOutcome::SentOutcomeUnknown));
        assert!(error.message.contains(&format!("HTTP {status}")));
        assert!(error.message.contains(reason));
        assert!(!error.message.contains("private"));
    }
}

#[test]
fn response_status_and_untrusted_formats_do_not_authorize_another_paid_request() {
    for (status, body) in [
        (502, Value::Null),
        (502, json!({"error": {"code": "server_error"}})),
        (
            503,
            json!({"error": {"code": "AI_GATEWAY_REPLAY_UNAVAILABLE"}}),
        ),
        (400, Value::Null),
        (429, json!({"error": {"code": "unknown"}})),
        (404, json!({"error": {"code": "model_not_found!"}})),
    ] {
        let error = generation_http_failure(status, &body);
        assert_eq!(error.code, "ai_result_unknown");
        assert_eq!(error.paid_outcome, Some(PaidOutcome::SentOutcomeUnknown));
    }
    for (status, provider, local) in [
        (404, "model_not_found", "model_not_found"),
        (503, "no_available_channel", "no_available_channel"),
        (429, "rate_limit_exceeded", "ai_pre_execution_rate_limited"),
        (400, "context_length_exceeded", "context_length_exceeded"),
    ] {
        let error = generation_http_failure(status, &json!({"error": {"code": provider}}));
        assert_eq!(error.code, local);
        assert_eq!(
            error.paid_outcome,
            Some(PaidOutcome::ConfirmedPreExecutionRejected)
        );
    }
    use crate::publisher::automation::{FailureScope, failure_scope};
    assert_eq!(
        failure_scope("ai_pre_execution_rate_limited"),
        FailureScope::TemporaryService
    );
    assert_eq!(
        failure_scope("no_available_channel"),
        FailureScope::TemporaryService
    );
    assert_eq!(failure_scope("context_length_exceeded"), FailureScope::Item);
    assert_eq!(failure_scope("ai_local_rule_rejected"), FailureScope::Item);
}

#[test]
fn paid_conflicting_provider_evidence_and_proxy_failures_never_authorize_replacement() {
    for body in [
        json!({"code":"AI_GATEWAY_OUTCOME_UNKNOWN","error":{"code":"no_available_channel"}}),
        json!({"error":{"code":"no_available_channel","errors":[{"reason":"no_available_channel","code":"AI_GATEWAY_REPLAY_UNAVAILABLE"}]}}),
    ] {
        assert_eq!(
            generation_http_failure(503, &body).paid_outcome,
            Some(PaidOutcome::SentOutcomeUnknown)
        );
    }
    for (status, error) in [
        (502, json!({"code":"no_available_channel"})),
        (
            503,
            json!({"code":"AI_GATEWAY_OUTCOME_UNKNOWN","errors":[{"reason":"no_available_channel"}]}),
        ),
        (
            403,
            json!({"code":"invalid_api_key","status":"AI_GATEWAY_REPLAY_UNAVAILABLE"}),
        ),
        (
            429,
            json!({"code":"rate_limit_exceeded","errors":[{"reason":"rate_limit_exceeded"},{"reason":"server_error"}]}),
        ),
        (
            400,
            json!({"type":"invalid_request_error","code":"AI_GATEWAY_OUTCOME_UNKNOWN","errors":[{"reason":"invalid_parameter"}]}),
        ),
        (500, json!({"code":"content_filter"})),
    ] {
        let failure = generation_http_failure(status, &json!({"error":error}));
        assert_eq!(
            failure.paid_outcome,
            Some(PaidOutcome::SentOutcomeUnknown),
            "{status} {error}"
        );
        assert_eq!(failure.code, "ai_result_unknown");
    }
}

#[test]
fn paid_result_digest_is_durable_before_publishing_received_bytes() {
    let (_dir, store, gateway, packing) = fixture();
    let job = store
        .add(Job {
            facts: "合成剧情".repeat(12),
            ..Default::default()
        })
        .unwrap();
    let folder = store.folder(&job.id).unwrap();
    gateway.fail.store(false, Ordering::SeqCst);
    let arrived = Arc::new(std::sync::Barrier::new(2));
    let release = Arc::new(std::sync::Barrier::new(2));
    *gateway.delivery_barriers.lock().unwrap() = Some((arrived.clone(), release.clone()));
    let stop = AtomicBool::new(false);
    std::thread::scope(|scope| {
        let sending = scope.spawn(|| packing.generate_text(&store, &job.id, &stop));
        arrived.wait();
        let key = store.get(&job.id).unwrap().ai_requests["text"].key.clone();
        let file = folder
            .join("ai-results")
            .join(digest(key.as_bytes()))
            .join("received.bin");
        let obstruction = std::fs::create_dir_all(&file);
        release.wait();
        obstruction.unwrap();
        assert!(sending.join().unwrap().is_err());
        let request = &store.get(&job.id).unwrap().ai_requests["text"];
        assert_eq!(request.key, key);
        assert_eq!(request.state, RequestState::Pending);
        let bytes = serde_json::to_vec(&["标题", "简介", "设计"]).unwrap();
        assert_eq!(request.source_sha256, Some(digest(&bytes)));
        std::fs::remove_dir(&file).unwrap();
        std::fs::write(&file, b"replaced").unwrap();
        assert!(packing.generate_text(&store, &job.id, &stop).is_err());
        std::fs::write(&file, bytes).unwrap();
        packing.generate_text(&store, &job.id, &stop).unwrap();
        assert_eq!(store.get(&job.id).unwrap().title, "标题");
        assert_eq!(*gateway.calls.lock().unwrap(), [key]);
    });
}
