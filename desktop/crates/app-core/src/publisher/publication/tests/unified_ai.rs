use super::unified::{unified_input, unified_profile};
use super::*;
use crate::publisher::{
    AiConnection, AiGateway, AiImageReference, AiPacking, AiProbe, TextProvider,
};
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU8, Ordering},
};

#[derive(Default)]
struct Gateway {
    mode: AtomicU8,
    calls: Mutex<Vec<String>>,
}
impl AiGateway for Gateway {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(json!({"data":[{"id":"synthetic-text"}]}))
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("no capabilities request")
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("text cleanup cannot generate images")
    }
    fn response(
        &self,
        _: &AiConnection,
        payload: &Value,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        self.calls.lock().unwrap().push(key.into());
        let input: Value = serde_json::from_str(payload["input"].as_str().unwrap()).unwrap();
        let mode = self.mode.load(Ordering::SeqCst);
        if mode == 1 {
            return Err(Error::business("ai_result_unknown", "synthetic unknown"));
        }
        if mode == 2 {
            stop.store(true, Ordering::SeqCst);
        }
        if mode == 7 {
            return Err(crate::publisher::generation_http_failure(
                404,
                &json!({"error":{"code":"model_not_found"}}),
            ));
        }
        if mode == 3 {
            return Ok(json!({"output_text":"malformed"}));
        }
        if mode == 5 {
            return Ok(
                json!({"output_text":json!({"content":{"title":input["title"],"body":input["description"].as_str().unwrap().replace("来源剧场",input["targetChannel"].as_str().unwrap()),"hashtags":[],"keywords":input["keywords"]},"report":{"version":3,"needs_review":false,"findings":[{"field":"body","original":"来源剧场","action":"replaced","replacement":input["targetChannel"],"reason":"订阅宣传替换为实际发布频道"}]}}).to_string()}),
            );
        }
        if mode == 6 {
            let sample: Value = serde_json::from_str(include_str!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../contracts/fixtures/source-cleanup-projection-v1.json"
            )))
            .unwrap();
            return Ok(json!({"output_text":sample["result"].to_string()}));
        }
        Ok(
            json!({"output_text":json!({"content":{"title":input["title"],"body":input["description"],"hashtags":[],"keywords":input["keywords"]},"report":if payload["instructions"].as_str().is_some_and(|s| s.contains("version:3")) {json!({"version":3,"needs_review":mode==4,"findings":[]})} else {json!({"needs_review":mode==4,"findings":[]})}}).to_string()}),
        )
    }
}
fn setup() -> (
    tempfile::TempDir,
    Arc<storage::Secrets>,
    Arc<crate::publisher::Workspace>,
    Arc<Gateway>,
    AiPacking,
    PublicationDraft,
) {
    let (dir, secrets, store) = storage::configured();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.text_model = "synthetic-text".into();
            s.ai_base_url = "https://ai.example.test/v1".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    store
        .save_publication_profile("", 1, Some(unified_profile()))
        .unwrap();
    let draft = store.prepare_publication(unified_input()).unwrap();
    let gateway = Arc::new(Gateway::default());
    let ai = AiPacking::new(gateway.clone());
    (dir, secrets, store, gateway, ai, draft)
}
#[test]
fn unified_unknown_survives_reopen_and_requires_keyed_retry() {
    let (dir, secrets, store, gateway, ai, draft) = setup();
    gateway.mode.store(1, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Unknown
    );
    drop(store);
    let store = storage::open(dir.path(), secrets);
    gateway.mode.store(0, Ordering::SeqCst);
    assert_eq!(
        retry_unknown_text(&store, &ai, &draft, None).state,
        PublicationState::Ready
    );
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_ne!(calls[0], calls[1]);
}
#[test]
fn fixed_template_change_reuses_the_original_ai_result() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    let mut profile = unified_profile();
    profile.append_template = Some(true);
    profile.template = "欢迎订阅自己的频道\n{频道链接}".into();
    store
        .save_publication_profile("", 2, Some(profile))
        .unwrap();
    let next = store.prepare_publication(draft.input).unwrap();
    let result = ai
        .generate_publication(&store, &next.id, false, &AtomicBool::new(false))
        .unwrap();
    assert!(result.content.body.contains("欢迎订阅自己的频道"));
    assert_eq!(result.state, PublicationState::Ready);
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}
#[test]
fn malformed_result_requires_explicit_regeneration_and_cancelled_complete_result_is_reused() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    gateway.mode.store(3, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    let rejected = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(!rejected.pending());
    assert_eq!(
        rejected.outcome,
        Some(crate::publisher::PaidOutcome::ReceivedLocalRuleRejected)
    );
    gateway.mode.store(0, Ordering::SeqCst);
    let recovered = ai
        .generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(recovered.state, PublicationState::Ready);
    assert_ne!(gateway.calls.lock().unwrap()[1], rejected.key);
    gateway.mode.store(2, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
            .is_err()
    );
    gateway.mode.store(0, Ordering::SeqCst);
    assert_eq!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .unwrap()
            .state,
        PublicationState::Ready
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 3);
}
#[test]
fn uncertain_result_stays_in_attention_and_never_gets_an_automatic_approval() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    gateway.mode.store(4, Ordering::SeqCst);
    let result = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.state, PublicationState::Attention);
    assert!(result.cleanup.unwrap().needs_review);
    assert!(result.cleanup_reviewed.is_none());
}

#[test]
fn legacy_prompt3_keyed_retry_preserves_payload_then_regeneration_uses_current_format() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    gateway.mode.store(1, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    let mut request = store.publication_request(&draft.id).unwrap().unwrap();
    request.prompt_version = 3;
    let mut old_input: Value =
        serde_json::from_str(request.payload["input"].as_str().unwrap()).unwrap();
    old_input
        .as_object_mut()
        .unwrap()
        .remove("cleanupProjectionVersion");
    request.payload["input"] = json!(serde_json::to_string(&old_input).unwrap());
    request.payload["instructions"] = json!(cleanup::INSTRUCTIONS);
    request.fingerprint = crate::publisher::compatibility::digest(
        format!(
            "source-cleanup-v2-prompt3:https://ai.example.test/v1/responses{}",
            crate::legacy_json::python_json(&request.payload, false)
        )
        .as_bytes(),
    );
    store.save_publication_request(&draft.id, &request).unwrap();
    gateway.mode.store(0, Ordering::SeqCst);
    let result = retry_unknown_text(&store, &ai, &draft, None);
    assert_eq!(result.cleanup.unwrap().version, None);
    assert_eq!(
        store
            .publication_request(&draft.id)
            .unwrap()
            .unwrap()
            .supersedes,
        Some(request.key.clone())
    );
    let next = ai
        .generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(next.cleanup.unwrap().version, Some(3));
    let new_request = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(new_request.prompt_version, 6);
    assert_ne!(new_request.key, request.key);
}

#[test]
fn prompt4_keyed_retry_keeps_frozen_payload_and_original_receipt() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    gateway.mode.store(1, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    let mut request = store.publication_request(&draft.id).unwrap().unwrap();
    request.prompt_version = 4;
    let mut old_input: Value =
        serde_json::from_str(request.payload["input"].as_str().unwrap()).unwrap();
    old_input
        .as_object_mut()
        .unwrap()
        .remove("cleanupProjectionVersion");
    request.payload["input"] = json!(serde_json::to_string(&old_input).unwrap());
    request.payload["instructions"] =
        json!(crate::publisher::publication::replacement::INSTRUCTIONS);
    request.fingerprint = crate::publisher::compatibility::digest(
        format!(
            "source-cleanup-v3-prompt4:https://ai.example.test/v1/responses{}",
            crate::legacy_json::python_json(&request.payload, false)
        )
        .as_bytes(),
    );
    store.save_publication_request(&draft.id, &request).unwrap();
    gateway.mode.store(0, Ordering::SeqCst);
    let result = retry_unknown_text(&store, &ai, &draft, None);
    assert_eq!(result.cleanup.unwrap().version, Some(3));
    let resumed = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(resumed.supersedes, Some(request.key));
    assert_eq!(resumed.payload, request.payload);
    assert_eq!(resumed.prompt_version, 4);
}

#[test]
fn valid_contextual_replacement_is_ready_and_fixed_description_is_composed_once() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    let mut input = draft.input;
    let source = input.source_metadata.as_mut().unwrap();
    source.channel = Some("来源剧场".into());
    source.description = Some("故事从故乡开始。欢迎订阅来源剧场。".into());
    let mut profile = unified_profile();
    profile.append_template = Some(true);
    profile.template = "固定说明 {频道名称}".into();
    store
        .save_publication_profile("", 2, Some(profile))
        .unwrap();
    let draft = store.prepare_publication(input).unwrap();
    gateway.mode.store(5, Ordering::SeqCst);
    let result = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.state, PublicationState::Ready);
    assert!(!result.content.body.contains("来源剧场"));
    assert_eq!(result.content.body.matches("固定说明").count(), 1);
    assert!(result.content.body.contains(&result.input.channel_name));
    assert_eq!(result.cleanup.unwrap().version, Some(3));
}

#[test]
fn task_requests_do_not_inherit_deleted_task_locks_or_cross_task_cached_results() {
    let (_dir, _secrets, store, gateway, ai, _) = setup();
    let input = unified_input();
    let first = store
        .add(crate::publisher::Job {
            channel_id: input.channel_id.clone(),
            source_title: input.title.clone(),
            text_policy: input.text_policy,
            ..Default::default()
        })
        .unwrap();
    let draft = store
        .prepare_job_publication(&first, input.clone())
        .unwrap();
    gateway.mode.store(1, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    let second = store
        .add(crate::publisher::Job {
            channel_id: input.channel_id.clone(),
            source_title: input.title.clone(),
            text_policy: input.text_policy,
            ..Default::default()
        })
        .unwrap();
    let next = store
        .prepare_job_publication(&second, input.clone())
        .unwrap();
    assert_ne!(next.id, draft.id);
    gateway.mode.store(0, Ordering::SeqCst);
    assert_eq!(
        ai.generate_publication(&store, &next.id, false, &AtomicBool::new(false))
            .unwrap()
            .state,
        PublicationState::Ready
    );
    let current = store.get(&first.id).unwrap();
    let mut changed = input.clone();
    changed.facts = "同任务改变输入仍需沿未决请求恢复".into();
    assert!(store.prepare_job_publication(&current, changed).is_err());
    let preview = store
        .deletion_preview(std::slice::from_ref(&first.id))
        .unwrap();
    store
        .delete_jobs(std::slice::from_ref(&first.id), &preview.token, false)
        .unwrap();
    let third = store
        .add(crate::publisher::Job {
            channel_id: input.channel_id.clone(),
            source_title: input.title.clone(),
            text_policy: input.text_policy,
            ..Default::default()
        })
        .unwrap();
    let fresh = store.prepare_job_publication(&third, input).unwrap();
    assert_eq!(
        ai.generate_publication(&store, &fresh.id, false, &AtomicBool::new(false))
            .unwrap()
            .state,
        PublicationState::Ready
    );
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert_ne!(calls[1], calls[2]);
}

#[test]
fn pre_generated_batch_draft_is_reused_by_its_task_without_a_second_generation() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    let ready = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    let job = store
        .add(crate::publisher::Job {
            channel_id: ready.input.channel_id.clone(),
            source_title: ready.input.title.clone(),
            text_policy: ready.input.text_policy,
            publication: Some(ready.binding()),
            ..Default::default()
        })
        .unwrap();
    let adopted = store
        .prepare_job_publication(&job, ready.input.clone())
        .unwrap();
    assert_eq!(adopted.id, ready.id);
    assert_eq!(
        ai.generate_publication(&store, &adopted.id, false, &AtomicBool::new(false))
            .unwrap()
            .state,
        PublicationState::Ready
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn checked_edit_projection_recovers_inconsistent_model_body_without_second_generation() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    let sample: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/source-cleanup-projection-v1.json"
    )))
    .unwrap();
    let mut input = draft.input;
    let source = input.source_metadata.as_mut().unwrap();
    source.title = Some(sample["input"]["title"].as_str().unwrap().into());
    source.description = Some(sample["input"]["description"].as_str().unwrap().into());
    source.channel = Some("来源故事屋".into());
    source.channel_url = Some("https://www.youtube.com/@source".into());
    source.identity = None;
    source.tags = Some(vec!["森林故事".into()]);
    input.channel_name = "林间故事屋".into();
    input.channel_id = "UC1234567890123456789012".into();
    let draft = store.prepare_publication(input).unwrap();
    gateway.mode.store(6, Ordering::SeqCst);
    let ready = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(ready.state, PublicationState::Ready);
    assert_eq!(ready.content.body, sample["expectedBody"].as_str().unwrap());
    let replay = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        serde_json::to_value(replay.content).unwrap(),
        serde_json::to_value(ready.content).unwrap()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn proven_json_model_rejection_allows_plain_continue_without_leaving_a_pending_receipt() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup();
    gateway.mode.store(7, Ordering::SeqCst);
    let error = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap_err();
    assert_eq!(error.code, "model_not_found");
    let rejected = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(
        rejected.outcome,
        Some(crate::publisher::PaidOutcome::ConfirmedPreExecutionRejected)
    );
    assert!(!rejected.pending());
    assert_eq!(
        gateway.calls.lock().unwrap().as_slice(),
        std::slice::from_ref(&rejected.key)
    );
    gateway.mode.store(0, Ordering::SeqCst);
    let recovered = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(recovered.state, PublicationState::Ready);
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_ne!(calls[1], rejected.key);
}
