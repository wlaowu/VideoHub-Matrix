use super::*;
use crate::publisher::channel_profile::*;

struct TextAi {
    calls: Mutex<Vec<(String, Value)>>,
    fail: AtomicBool,
    cancel: AtomicBool,
    output: Mutex<Value>,
}
impl AiGateway for TextAi {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(json!({"data":[{"id":"synthetic-text","capabilities":["text"]}]}))
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("not imported")
    }
    fn response(
        &self,
        _: &AiConnection,
        payload: &Value,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        self.calls
            .lock()
            .unwrap()
            .push((key.into(), payload.clone()));
        if self.fail.load(Ordering::SeqCst) {
            let mut error = Error::business("outcome_unknown", "合成未知结果");
            error.upstream_request_id = Some("test-upstream-123".into());
            return Err(error);
        }
        if self.cancel.load(Ordering::SeqCst) {
            stop.store(true, Ordering::SeqCst);
        }
        let mut body = self.output.lock().unwrap().clone();
        body[crate::publisher::AI_UPSTREAM_REQUEST_ID_FIELD] = json!("test-upstream-success");
        Ok(body)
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
fn text_fixture() -> (tempfile::TempDir, Arc<Workspace>, Arc<TextAi>, Branding) {
    let (dir, store, _, _) = fixture();
    store
        .update_settings(|s| {
            s.text_model = "synthetic-text".into();
            Ok(())
        })
        .unwrap();
    let gateway = Arc::new(TextAi {
        calls: Mutex::new(vec![]),
        fail: AtomicBool::new(false),
        cancel: AtomicBool::new(false),
        output: Mutex::new(
            json!({"output_text":serde_json::to_string(&json!({"names":["山野光影","林间放映室","远山故事"],"description":"面向喜欢自然和人物故事的观众，以清晰、温暖的风格分享影像与故事。"})).unwrap()}),
        ),
    });
    let manager = Branding::new(
        store.clone(),
        Arc::new(AiPacking::new(gateway.clone())),
        Arc::new(Media::default()),
    );
    (dir, store, gateway, manager)
}
fn brief() -> ChannelBrief {
    ChannelBrief {
        positioning: "分享自然与人物故事".into(),
        content_type: "旅行纪实".into(),
        audience: "喜欢户外故事的成年观众".into(),
        language: "简体中文".into(),
        style: "克制、温暖、蓝绿自然配色".into(),
        keep_name: false,
    }
}
fn save(manager: &Branding) -> ChannelProfileDraft {
    manager
        .save_text(
            "draft:default",
            0,
            brief(),
            "原有名称".into(),
            "原有介绍".into(),
        )
        .unwrap()
}
fn generate(
    manager: &Branding,
    draft: &ChannelProfileDraft,
    regenerate: bool,
) -> Result<ChannelProfileDraft> {
    let record = manager.begin_text(&draft.scope, draft.revision)?;
    manager.generate_text(
        record,
        if regenerate {
            TextAttempt::Regenerate
        } else {
            TextAttempt::Generate
        },
    )
}

#[test]
fn channel_text_scopes_conflicts_and_restart_keep_edited_values() {
    let (dir, store, _, manager) = text_fixture();
    let draft = save(&manager);
    assert!(
        manager
            .save_text("draft:default", 0, brief(), "覆盖".into(), "".into())
            .is_err()
    );
    assert_eq!(manager.read_text("draft:other").unwrap().revision, 0);
    assert!(manager.read_text("../foreign").is_err());
    drop(manager);
    drop(store);
    let reopened = Workspace::open(
        dir.path(),
        &dir.path().join("output"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap();
    let saved = reopened.channel_profile("draft:default").unwrap().draft;
    assert_eq!(saved.name, draft.name);
    assert_eq!(saved.description, draft.description);
}
#[test]
fn channel_generation_produces_candidates_without_overwriting_adopted_fields() {
    let (_dir, store, ai, manager) = text_fixture();
    let draft = save(&manager);
    let generated = generate(&manager, &draft, false).unwrap();
    assert_eq!(generated.candidates.len(), 3);
    assert_eq!(generated.name, "原有名称");
    assert_eq!(generated.description, "原有介绍");
    assert!(!generated.generated_description.is_empty());
    assert!(store.settings().unwrap().channel_branding.is_none());
    assert_eq!(
        generate(&manager, &generated, false).unwrap().request_id,
        generated.request_id
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
    let regenerated =
        generate(&manager, &manager.read_text("draft:default").unwrap(), true).unwrap();
    assert_ne!(regenerated.request_id, generated.request_id);
    assert_eq!(
        store
            .channel_profile("draft:default")
            .unwrap()
            .history
            .len(),
        1
    );
}
#[test]
fn unknown_channel_request_reopens_without_post_and_requires_current_key_for_retry() {
    let (dir, store, ai, manager) = text_fixture();
    let draft = save(&manager);
    ai.fail.store(true, Ordering::SeqCst);
    assert!(generate(&manager, &draft, false).is_err());
    let pending = manager.read_text("draft:default").unwrap();
    assert_eq!(pending.generation_state, "unknown");
    assert_eq!(
        pending.upstream_request_id.as_deref(),
        Some("test-upstream-123")
    );
    let old = pending.request_id.as_deref().unwrap();
    assert!(
        manager
            .save_text(
                &pending.scope,
                pending.revision,
                brief(),
                "改名".into(),
                String::new()
            )
            .is_err()
    );
    // Simulate a crash between recording intent and recording the error.
    store
        .update_channel_profile(&pending.scope, pending.revision, |record| {
            record.draft.generation_state = "generating".into();
            Ok(())
        })
        .unwrap();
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
    let manager = Branding::new(
        store.clone(),
        Arc::new(AiPacking::new(ai.clone())),
        Arc::new(Media::default()),
    );
    ai.fail.store(false, Ordering::SeqCst);
    let current = manager.read_text(&pending.scope).unwrap();
    assert_eq!(current.generation_state, "unknown");
    for regenerate in [false, true] {
        assert!(generate(&manager, &current, regenerate).is_err());
    }
    assert!(
        manager
            .generate_text(
                manager
                    .begin_text(&current.scope, current.revision)
                    .unwrap(),
                TextAttempt::RetryUnknown("stale-key")
            )
            .is_err()
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
    let result = manager
        .generate_text(
            manager
                .begin_text(&current.scope, current.revision)
                .unwrap(),
            TextAttempt::RetryUnknown(old),
        )
        .unwrap();
    assert!(
        manager
            .begin_text(&current.scope, current.revision)
            .is_err()
    );
    assert!(
        manager
            .generate_text(
                manager.begin_text(&result.scope, result.revision).unwrap(),
                TextAttempt::RetryUnknown(old)
            )
            .is_err()
    );
    assert_ne!(result.request_id, current.request_id);
    assert_eq!(result.supersedes.as_deref(), Some(old));
    let saved = store.channel_profile(&current.scope).unwrap();
    assert_eq!(saved.history[0].decision, Some(TextDecision::Superseded));
    assert_eq!(
        saved.history[0].upstream_request_id.as_deref(),
        Some("test-upstream-123")
    );
    let calls = ai.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_ne!(calls[0].0, calls[1].0);
}

#[test]
fn manual_decision_releases_edits_without_post_and_preserves_old_receipt() {
    let (_dir, store, ai, manager) = text_fixture();
    let draft = save(&manager);
    ai.fail.store(true, Ordering::SeqCst);
    assert!(generate(&manager, &draft, false).is_err());
    let pending = manager.read_text(&draft.scope).unwrap();
    let key = pending.request_id.as_deref().unwrap();
    assert!(
        manager
            .use_manual_text(&draft.scope, pending.revision, "wrong")
            .is_err()
    );
    let manual = manager
        .use_manual_text(&draft.scope, pending.revision, key)
        .unwrap();
    assert!(manual.request_id.is_none());
    assert!(
        manager
            .use_manual_text(&draft.scope, manual.revision, key)
            .is_err()
    );
    manager
        .save_text(
            &manual.scope,
            manual.revision,
            brief(),
            "手工名称".into(),
            "手工介绍".into(),
        )
        .unwrap();
    let record = store.channel_profile(&draft.scope).unwrap();
    assert_eq!(record.history[0].decision, Some(TextDecision::Manual));
    assert_eq!(record.history[0].id, key);
    assert_eq!(
        record.history[0].upstream_request_id.as_deref(),
        Some("test-upstream-123")
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}

#[test]
fn legacy_pending_channel_record_needs_no_new_fields() {
    let (_dir, store, ai, manager) = text_fixture();
    let draft = save(&manager);
    ai.fail.store(true, Ordering::SeqCst);
    assert!(generate(&manager, &draft, false).is_err());
    let mut raw = serde_json::to_value(store.channel_profile(&draft.scope).unwrap()).unwrap();
    for field in ["decision", "supersedes", "upstream_request_id"] {
        raw["request"].as_object_mut().unwrap().remove(field);
    }
    let restored: ChannelProfileRecord = serde_json::from_value(raw).unwrap();
    let request = restored.request.unwrap();
    assert!(!request.complete);
    assert!(
        request.upstream_request_id.is_none()
            && request.decision.is_none()
            && request.supersedes.is_none()
    );
}
#[test]
fn legacy_completed_flag_without_a_parsed_result_still_needs_a_keyed_decision() {
    let (_dir, store, ai, manager) = text_fixture();
    let draft = save(&manager);
    ai.fail.store(true, Ordering::SeqCst);
    assert!(generate(&manager, &draft, false).is_err());
    let unknown = manager.read_text(&draft.scope).unwrap();
    store
        .update_channel_profile(&draft.scope, unknown.revision, |record| {
            record.request.as_mut().unwrap().complete = true;
            record.draft.generation_state = "attention".into();
            Ok(())
        })
        .unwrap();
    let pending = manager.read_text(&draft.scope).unwrap();
    assert_eq!(pending.generation_state, "unknown");
    assert!(generate(&manager, &pending, true).is_err());
    manager
        .use_manual_text(
            &draft.scope,
            pending.revision,
            pending.request_id.as_deref().unwrap(),
        )
        .unwrap();
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}

#[test]
fn cancelled_received_channel_result_is_retained_but_not_adopted() {
    let (_dir, _, ai, manager) = text_fixture();
    let draft = save(&manager);
    ai.cancel.store(true, Ordering::SeqCst);
    let error = generate(&manager, &draft, false).unwrap_err();
    assert_eq!(
        error.upstream_request_id.as_deref(),
        Some("test-upstream-success")
    );
    let pending = manager.read_text("draft:default").unwrap();
    assert_eq!(
        pending.upstream_request_id.as_deref(),
        Some("test-upstream-success")
    );
    assert_eq!(pending.generation_state, "received");
    assert!(pending.candidates.is_empty());
    ai.cancel.store(false, Ordering::SeqCst);
    assert_eq!(
        generate(&manager, &pending, false)
            .unwrap()
            .candidates
            .len(),
        3
    );
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}
#[test]
fn invalid_response_text_retains_header_and_blocks_both_ordinary_generation_commands() {
    let (_dir, _, ai, manager) = text_fixture();
    let draft = save(&manager);
    *ai.output.lock().unwrap() = json!({"output_text":"{"});
    let error = generate(&manager, &draft, false).unwrap_err();
    assert_eq!(
        error.upstream_request_id.as_deref(),
        Some("test-upstream-success")
    );
    let pending = manager.read_text(&draft.scope).unwrap();
    assert_eq!(pending.generation_state, "unknown");
    assert_eq!(pending.upstream_request_id, error.upstream_request_id);
    for regenerate in [false, true] {
        assert!(generate(&manager, &pending, regenerate).is_err());
    }
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
}

#[test]
fn receipt_survives_local_result_write_failure_and_is_returned_when_even_receipt_write_fails() {
    for reject_receipt in [false, true] {
        let (dir, store, ai, manager) = text_fixture();
        let draft = save(&manager);
        let condition = if reject_receipt {
            "json_extract(NEW.body, '$.request.upstream_request_id') IS NOT NULL"
        } else {
            "json_extract(NEW.body, '$.request.complete') = 1"
        };
        rusqlite::Connection::open(dir.path().join("workspace.sqlite3"))
            .unwrap()
            .execute_batch(&format!(
                "CREATE TRIGGER reject_write BEFORE UPDATE ON channel_profile_drafts
                WHEN {condition} BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END;"
            ))
            .unwrap();
        let error = generate(&manager, &draft, false).unwrap_err();
        assert_eq!(
            error.upstream_request_id.as_deref(),
            Some("test-upstream-success")
        );
        let pending = manager.read_text(&draft.scope).unwrap();
        assert_eq!(pending.generation_state, "unknown");
        assert_eq!(pending.upstream_request_id.is_some(), !reject_receipt);
        if reject_receipt {
            let key = pending.request_id.as_ref().unwrap();
            store
                .ai_header_receipt(key)
                .record("channel-header")
                .unwrap();
            assert_eq!(
                manager
                    .read_text(&draft.scope)
                    .unwrap()
                    .upstream_request_id
                    .as_deref(),
                Some("channel-header")
            );
            let receipts = dir.path().join("ai-header-receipts");
            let path = std::fs::read_dir(receipts)
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .path();
            std::fs::write(path, b"bad receipt!").unwrap();
            let readable = manager.read_text(&draft.scope).unwrap();
            assert_eq!(readable.request_id.as_ref(), Some(key));
            assert!(readable.upstream_request_id.is_none());
            assert_eq!(readable.generation_state, "unknown");
        }
        assert!(generate(&manager, &pending, true).is_err());
        assert_eq!(ai.calls.lock().unwrap().len(), 1);
    }
}

#[test]
fn malformed_channel_result_requires_explicit_regeneration_and_keep_name_requires_zero_candidates()
{
    let (_dir, _, ai, manager) = text_fixture();
    let mut config = brief();
    config.keep_name = true;
    let draft = manager
        .save_text("draft:default", 0, config, "原频道".into(), "原介绍".into())
        .unwrap();
    assert!(generate(&manager, &draft, false).is_err());
    let pending = manager.read_text("draft:default").unwrap();
    assert!(generate(&manager, &pending, false).is_err());
    assert_eq!(ai.calls.lock().unwrap().len(), 1);
    *ai.output.lock().unwrap() = json!({"output_text":"{\"names\":[],\"description\":\"面向喜欢自然影像的观众分享山野故事。\"}"});
    let ready = generate(&manager, &manager.read_text("draft:default").unwrap(), true).unwrap();
    assert!(ready.candidates.is_empty());
    assert_eq!(ready.name, "原频道");
}
#[test]
fn channel_missing_key_material_and_disconnected_channel_never_generate() {
    let (_dir, store, ai, manager) = text_fixture();
    assert!(manager.begin_text("draft:default", 0).is_err());
    let draft = save(&manager);
    store.set_secret::<String>("openai_key", None).unwrap();
    assert!(generate(&manager, &draft, false).is_err());
    assert!(ai.calls.lock().unwrap().is_empty());
    let channel = manager
        .save_text("channel:disconnected", 0, brief(), "".into(), "".into())
        .unwrap();
    assert!(
        manager
            .begin_text(&channel.scope, channel.revision)
            .is_err()
    );
}

#[test]
fn channel_shared_contract_cases_match_platform_validation() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures/ai-text-formats-v1.json");
    let fixture: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    for case in fixture["cases"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["format"] == "channel_profile")
    {
        let output: ChannelTextOutput = serde_json::from_value(case["result"].clone()).unwrap();
        assert_eq!(
            validate_output(&output, case["channelOptions"]["names"].as_bool().unwrap()).is_ok(),
            case["valid"].as_bool().unwrap(),
            "{}",
            case["name"]
        );
    }
}

#[test]
fn english_channel_draft_preserves_name_and_adopts_a_received_request_after_theater_change() {
    let (_dir, store, ai, manager) = text_fixture();
    let scope = "channel:UC-drama";
    store
        .update_settings(|s| {
            s.channels = vec![Channel {
                id: "UC-drama".into(),
                ..Default::default()
            }];
            s.channel_theater = Some(ChannelTheater {
                channel_id: "UC-drama".into(),
                theater: Theater::En,
            });
            Ok(())
        })
        .unwrap();
    assert_eq!(manager.read_text(scope).unwrap().brief.language, "English");
    let brief = ChannelBrief {
        language: "English".into(),
        keep_name: true,
        ..brief()
    };
    let draft = manager
        .save_text(scope, 0, brief, "王明".into(), String::new())
        .unwrap();
    *ai.output.lock().unwrap() = json!({"output_text":json!({"names":[],"description":"A channel for viewers who love short dramas."}).to_string()});
    ai.cancel.store(true, Ordering::SeqCst);
    assert!(generate(&manager, &draft, false).is_err());
    store
        .update_settings(|s| {
            s.channel_theater.as_mut().unwrap().theater = Theater::Zh;
            Ok(())
        })
        .unwrap();
    let received = manager.read_text(scope).unwrap();
    assert_eq!(received.brief.language, "English");
    assert_eq!(received.generation_state, "received");
    let adopted = generate(&manager, &received, false).unwrap();
    assert_eq!(adopted.name, "王明");
    assert!(adopted.candidates.is_empty());
    let calls = ai.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert!(
        calls[0].1["instructions"]
            .as_str()
            .unwrap()
            .contains("English")
    );
}
