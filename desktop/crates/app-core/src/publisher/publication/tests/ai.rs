use super::*;
use crate::publisher::{
    AiConnection, AiGateway, AiImageReference, AiPacking, AiProbe, TextProvider, Workspace,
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
        Ok(json!({"data":[{"id":"synthetic-text"},{"id":"synthetic-image"}]}))
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("publication uses the existing text model probe")
    }
    fn response(
        &self,
        _: &AiConnection,
        payload: &Value,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        self.calls.lock().unwrap().push(key.into());
        assert!(payload["instructions"].as_str().unwrap().contains("素材"));
        if self.mode.load(Ordering::SeqCst) == 1 {
            return Err(Error::business(
                "ai_result_unknown",
                "合成未知结果，请按原请求继续。",
            ));
        }
        if self.mode.load(Ordering::SeqCst) == 2 {
            stop.store(true, Ordering::SeqCst);
        }
        if payload["instructions"]
            .as_str()
            .unwrap()
            .contains("字段cover_prompt")
        {
            return Ok(
                json!({"output":[{"content":[{"type":"output_text","text":"```json\n{\"cover_prompt\":\"基于剧情的人物与场景构图\"}\n```"}]}]}),
            );
        }
        let text=match self.mode.load(Ordering::SeqCst){
            3=>"not json".to_string(),
            4=>json!({"title":"重生的故事","body":"订阅我的 https://source.example.test 正版授权","hashtags":[]}).to_string(),
            5=>json!({"title":"原标题","body":"","hashtags":[]}).to_string(),
            _=>json!({"title":"重生的故事","body":"主人公经历变故后重新面对生活，以自己的行动改变与家人的关系。","hashtags":["重生","剧情"]}).to_string()
        };
        Ok(json!({"output":[{"content":[{"type":"output_text","text":text}]}]}))
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("publication must not generate a cover")
    }
}
fn fixture() -> (
    tempfile::TempDir,
    Arc<storage::Secrets>,
    Arc<Workspace>,
    Arc<Gateway>,
    AiPacking,
    PublicationDraft,
) {
    let (dir, secrets, store) = storage::configured();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.text_model = "synthetic-text".into();
            s.image_model = "synthetic-image".into();
            s.ai_base_url = "https://ai.example.test/v1".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    let mut p = profile();
    p.ai_title = true;
    p.ai_intro = true;
    p.ai_tags = true;
    store.save_publication_profile("", 1, Some(p)).unwrap();
    let mut source = input();
    source.facts =
        "主人公经历了家庭关系的变故，在重生之后用自己的行动重新面对生活，逐渐化解了与家人的冲突。"
            .into();
    let draft = store.prepare_publication(source).unwrap();
    let gateway = Arc::new(Gateway::default());
    let ai = AiPacking::new(gateway.clone());
    (dir, secrets, store, gateway, ai, draft)
}
#[test]
fn one_generation_combines_selected_fields_and_own_template() {
    let (_dir, _secrets, store, gateway, ai, draft) = fixture();
    let result = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.state, PublicationState::Ready);
    assert_eq!(result.content.title, "重生的故事");
    assert!(
        result
            .content
            .body
            .ends_with("https://www.youtube.com/channel/UC1234567890123456789012")
    );
    assert_eq!(
        result
            .content
            .hashtags
            .iter()
            .filter(|v| *v == "重生")
            .count(),
        1
    );
    ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}
#[test]
fn reopened_unknown_requires_keyed_retry_and_blocks_changed_inputs_and_endpoint() {
    let (dir, secrets, store, gateway, ai, draft) = fixture();
    gateway.mode.store(1, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Unknown
    );
    let mut changed_profile = draft.profile.clone();
    changed_profile.template = "其他配置".into();
    store
        .save_publication_profile("", 2, Some(changed_profile))
        .unwrap();
    assert!(store.prepare_publication(draft.input.clone()).is_err());
    store
        .save_publication_profile("", 3, Some(draft.profile.clone()))
        .unwrap();
    assert_eq!(
        store.prepare_publication(draft.input.clone()).unwrap().id,
        draft.id
    );
    let mut changed = draft.input.clone();
    changed.facts.push_str("新增剧情依据");
    assert!(store.prepare_publication(changed).is_err());
    store
        .update_settings(|s| {
            s.ai_base_url = "https://other.example.test/v1".into();
            s.ai_health = None;
            Ok(())
        })
        .unwrap();
    assert!(
        ai.generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    store
        .update_settings(|s| {
            s.ai_base_url = "https://ai.example.test/v1".into();
            s.ai_health = None;
            Ok(())
        })
        .unwrap();
    drop(store);
    let store = storage::open(dir.path(), secrets);
    gateway.mode.store(0, Ordering::SeqCst);
    let restored = retry_unknown_text(&store, &ai, &draft, None);
    assert_eq!(restored.state, PublicationState::Ready);
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_ne!(calls[0], calls[1]);
}
#[test]
fn terminal_cancelled_response_is_reused_without_another_paid_call() {
    let (_dir, _secrets, store, gateway, ai, draft) = fixture();
    gateway.mode.store(2, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &stop)
            .is_err()
    );
    assert!(
        store
            .publication_request(&draft.id)
            .unwrap()
            .unwrap()
            .complete
    );
    assert_ne!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Ready
    );
    stop.store(false, Ordering::SeqCst);
    gateway.mode.store(0, Ordering::SeqCst);
    assert_eq!(
        ai.generate_publication(&store, &draft.id, false, &stop)
            .unwrap()
            .state,
        PublicationState::Ready
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}
#[test]
fn malformed_complete_result_requires_explicit_regeneration() {
    let (_dir, _secrets, store, gateway, ai, draft) = fixture();
    gateway.mode.store(3, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &stop)
            .is_err()
    );
    assert!(
        ai.generate_publication(&store, &draft.id, false, &stop)
            .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    assert!(
        !store
            .publication_request(&draft.id)
            .unwrap()
            .unwrap()
            .pending()
    );
    gateway.mode.store(0, Ordering::SeqCst);
    assert_eq!(
        ai.generate_publication(&store, &draft.id, true, &stop)
            .unwrap()
            .state,
        PublicationState::Ready
    );
    let calls = gateway.calls.lock().unwrap();
    assert_ne!(calls[0], calls[1]);
}
#[test]
fn saved_forbidden_result_is_checked_again_on_restore() {
    let (_dir, _secrets, store, gateway, ai, draft) = fixture();
    gateway.mode.store(4, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &stop)
            .is_err()
    );
    assert!(
        ai.generate_publication(&store, &draft.id, false, &stop)
            .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Attention
    );
}
#[test]
fn missing_key_and_insufficient_evidence_do_not_send_generation() {
    let (_dir, _secrets, store, gateway, ai, draft) = fixture();
    store.set_secret::<String>("openai_key", None).unwrap();
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    let mut source = draft.input;
    source.source_id = "short-evidence".into();
    source.facts = "短依据".into();
    let short = store.prepare_publication(source).unwrap();
    assert!(
        ai.generate_publication(&store, &short.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
}
#[test]
fn owned_workspaces_need_their_software_license_binding_before_generation() {
    let dir = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        dir.path(),
        dir.path(),
        Some(crate::publisher::Owner {
            origin: "https://platform.example.test".into(),
            product_id: "publisher".into(),
            account_id: "synthetic-owner".into(),
        }),
        Arc::new(storage::Secrets::default()),
        false,
    )
    .unwrap();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.text_model = "synthetic-text".into();
            s.image_model = "synthetic-image".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    let mut p = profile();
    p.ai_title = true;
    store.save_publication_profile("", 0, Some(p)).unwrap();
    let draft = store.prepare_publication(input()).unwrap();
    let gateway = Arc::new(Gateway::default());
    let ai = AiPacking::new(gateway.clone());
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn cover_preparation_only_updates_its_prompt_and_preserves_publication_copy() {
    let (_dir, _secrets, store, _gateway, ai, draft) = fixture();
    let job = store
        .add(Job {
            title: "用户自己的标题".into(),
            description: "用户自己的说明".into(),
            hashtags: vec!["自己的标签".into()],
            facts: draft.input.facts,
            ..Default::default()
        })
        .unwrap();
    ai.generate_publication_cover_prompt(&store, &job.id, &AtomicBool::new(false))
        .unwrap();
    let result = store.get(&job.id).unwrap();
    assert_eq!(result.title, job.title);
    assert_eq!(result.description, job.description);
    assert_eq!(result.hashtags, job.hashtags);
    assert_eq!(result.cover_prompt, "基于剧情的人物与场景构图");
}

#[test]
fn source_cleanup_accepts_short_or_promo_only_descriptions_and_keeps_unknown_request_identity() {
    let (_dir, _secrets, store, gateway, ai, _) = fixture();
    let mut profile = profile();
    profile.resource_mode = crate::publisher::SourceMode::SourceWithChannel;
    store
        .save_publication_profile("", 2, Some(profile))
        .unwrap();
    let mut input = super::source_modes::original(Some("订阅原频道"));
    input.source_mode = Some(crate::publisher::SourceMode::SourceWithChannel);
    let draft = store.prepare_publication(input.clone()).unwrap();
    gateway.mode.store(1, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    let previous = store.publication_request(&draft.id).unwrap().unwrap().key;
    input.source_metadata.as_mut().unwrap().fetched_at += 20.0;
    assert_eq!(
        store.prepare_publication(input.clone()).unwrap().id,
        draft.id
    );
    let mut changed = input.clone();
    changed.source_mode = Some(crate::publisher::SourceMode::SourceOriginal);
    assert!(store.prepare_publication(changed).is_err());
    gateway.mode.store(5, Ordering::SeqCst);
    let ready = retry_unknown_text(&store, &ai, &draft, None);
    assert_eq!(ready.state, PublicationState::Ready);
    assert!(ready.content.body.starts_with("欢迎来到我的剧场"));
    assert!(!ready.content.body.contains("订阅原频道"));
    assert_eq!(ready.content.title, "原标题 #原话题");
    assert_eq!(gateway.calls.lock().unwrap().len(), 2);
    assert_eq!(
        store
            .publication_request(&draft.id)
            .unwrap()
            .unwrap()
            .supersedes,
        Some(previous)
    );
    input.source_metadata.as_mut().unwrap().description = Some(String::new());
    let empty = store.prepare_publication(input).unwrap();
    let calls = gateway.calls.lock().unwrap().len();
    ai.generate_publication(&store, &empty.id, false, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(gateway.calls.lock().unwrap().len(), calls);
}

#[test]
fn source_cleanup_invalid_response_retains_input_and_explicit_regeneration_recovers() {
    let (_dir, _secrets, store, gateway, ai, _) = fixture();
    let mut profile = profile();
    profile.resource_mode = crate::publisher::SourceMode::SourceWithChannel;
    store
        .save_publication_profile("", 2, Some(profile))
        .unwrap();
    let mut input = super::source_modes::original(Some("人物介绍与原频道宣传"));
    input.source_mode = Some(crate::publisher::SourceMode::SourceWithChannel);
    let draft = store.prepare_publication(input.clone()).unwrap();
    gateway.mode.store(3, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    let failed = store.publication_draft(&draft.id).unwrap();
    assert_eq!(failed.state, PublicationState::Attention);
    assert_eq!(failed.input.source_metadata, input.source_metadata);
    // A generation failure is recoverable when the original fields are still valid.
    assert!(build(&failed.input, &failed.profile, None).is_ok());
    let old_request = store.publication_request(&draft.id).unwrap().unwrap().key;
    gateway.mode.store(0, Ordering::SeqCst);
    let ready = ai
        .generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(ready.state, PublicationState::Ready);
    assert_eq!(ready.content.title, "原标题 #原话题");
    assert_ne!(
        store.publication_request(&draft.id).unwrap().unwrap().key,
        old_request
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 2);
}
