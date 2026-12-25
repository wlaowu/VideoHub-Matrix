use super::*;
use crate::publisher::ai::publication::material_cover::CoverIntent;
use crate::publisher::{
    AiConnection, AiGateway, AiImageReference, AiPacking, AiProbe, TextProvider,
};
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

#[derive(Default)]
struct Gateway {
    calls: Mutex<Vec<String>>,
    payloads: Mutex<Vec<Value>>,
    unknown: AtomicBool,
    conflicting: AtomicBool,
    wrong_language: AtomicBool,
    malformed: AtomicBool,
    image_calls: Mutex<Vec<String>>,
    image_unknown: AtomicBool,
    image_malformed: AtomicBool,
    image_cancel: AtomicBool,
    obstruct_receipt_in: Mutex<Option<std::path::PathBuf>>,
}
impl AiGateway for Gateway {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(
            json!({"data":[{"id":"synthetic-text","capabilities":["text"]},{"id":"synthetic-image","capabilities":["image"]}]}),
        )
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        Ok(json!({"features":{"referenceImages":true}}))
    }
    fn response(
        &self,
        _: &AiConnection,
        payload: &Value,
        key: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        self.calls.lock().unwrap().push(key.into());
        self.payloads.lock().unwrap().push(payload.clone());
        let format = &payload["text"]["format"];
        assert_eq!(format["type"], "json_schema");
        assert_eq!(format["strict"], true);
        assert_eq!(format["schema"]["properties"]["edits"]["type"], "array");
        if self.conflicting.load(Ordering::SeqCst) {
            return Err(conflicting_response());
        }
        if self.unknown.load(Ordering::SeqCst) {
            let mut error = Error::business("network_error", "synthetic connection lost");
            error.upstream_request_id = Some("upstream-text-disconnect".into());
            return Err(error);
        }
        if self.malformed.load(Ordering::SeqCst) {
            return Ok(
                json!({"output_text":"{",crate::publisher::AI_UPSTREAM_REQUEST_ID_FIELD:"upstream-text-invalid"}),
            );
        }
        let visual = payload["input"].is_array();
        let raw = if visual {
            assert!(
                payload["input"][0]["content"][1]["image_url"]
                    .as_str()
                    .unwrap()
                    .starts_with("data:image/jpeg;base64,")
            );
            payload["input"][0]["content"][0]["text"].as_str().unwrap()
        } else {
            payload["input"].as_str().unwrap()
        };
        let input: Value = serde_json::from_str(raw).unwrap();
        assert_eq!(visual, input["mode"] == "ai_regenerate");
        let result = if format["name"] == "english_materials_v1" && visual {
            let title = if self.wrong_language.load(Ordering::SeqCst) {
                "Secret 秘密"
            } else {
                "A Secret Reunion"
            };
            json!({"edits":[],"title":title,"description":"Two friends meet again.","cover_prompt":"Two friends by an old house.","overlay_text":"Secret Reunion","hashtags":["#Drama"],"keywords":["Reunion"]})
        } else if visual {
            json!({"edits":[],"title":"新名称","description":"有资料依据的新内容简介。","cover_prompt":"依据参考海报绘制人物与场景。"})
        } else {
            json!({"edits":[],"title":null,"description":null,"cover_prompt":null})
        };
        Ok(
            json!({"output_text":result.to_string(),crate::publisher::AI_UPSTREAM_REQUEST_ID_FIELD:"upstream-valid-text"}),
        )
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        reference: Option<AiImageReference<'_>>,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        assert!(reference.is_some());
        self.image_calls.lock().unwrap().push(key.into());
        if self.conflicting.load(Ordering::SeqCst) {
            return Err(conflicting_response());
        }
        if self.image_unknown.load(Ordering::SeqCst) {
            let mut failure = Error::business("ai_result_unknown", "synthetic image unknown");
            failure.upstream_request_id = Some("mock-stream".into());
            return Err(failure);
        }
        if self.image_cancel.load(Ordering::SeqCst) {
            stop.store(true, Ordering::SeqCst);
        }
        if let Some(folder) = self.obstruct_receipt_in.lock().unwrap().as_ref() {
            let digest = crate::publisher::compatibility::digest(key.as_bytes());
            std::fs::create_dir(folder.join(format!("cover-received-{digest}.bin")))?;
        }
        let encoded = if self.image_malformed.load(Ordering::SeqCst) {
            "?"
        } else {
            "Zg=="
        };
        let mut body = json!({"data":[{"b64_json":encoded}]});
        body[crate::publisher::AI_UPSTREAM_REQUEST_ID_FIELD] = json!("mock-received");
        Ok(body)
    }
}
fn setup(
    mode: MaterialMode,
) -> (
    tempfile::TempDir,
    Arc<storage::Secrets>,
    Arc<crate::publisher::Workspace>,
    Arc<Gateway>,
    AiPacking,
    PublicationDraft,
) {
    let (dir, secrets, store) = storage::configured();
    store
        .update_settings(|settings| {
            settings.text_provider = TextProvider::Api;
            settings.text_model = "synthetic-text".into();
            settings.image_model = "synthetic-image".into();
            settings.ai_base_url = "https://ai.example.test/v1".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-only"))
        .unwrap();
    store
        .save_publication_profile(
            "",
            1,
            Some(PublicationProfile {
                material_mode: Some(mode),
                append_template: Some(false),
                ..Default::default()
            }),
        )
        .unwrap();
    let mut input = unified::unified_input();
    input.material_mode = Some(mode);
    let draft = store.prepare_publication(input).unwrap();
    let gateway = Arc::new(Gateway::default());
    let ai = AiPacking::new(gateway.clone());
    (dir, secrets, store, gateway, ai, draft)
}
#[test]
fn reuse_without_promotion_preserves_bytes_and_reuses_completed_result() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup(MaterialMode::ReuseSource);
    let result = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(
        result.content.body,
        draft.input.source_metadata.unwrap().description.unwrap()
    );
    assert_eq!(result.description_state, Some(DescriptionState::Unchanged));
    ai.generate_publication_with_reference(&store, &draft.id, false, None, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn material_title_prefix_reuses_ai_results_and_keeps_each_modes_body() {
    for mode in [MaterialMode::ReuseSource, MaterialMode::AiRegenerate] {
        let (_dir, _secrets, store, gateway, ai, original) = setup(mode);
        let mut profile = original.profile.clone();
        profile.title_prefix = Some("🎬【短劇】".into());
        let draft = store
            .prepare_publication_profile(original.input, profile, 3)
            .unwrap();
        let reference =
            (mode == MaterialMode::AiRegenerate).then_some(b"synthetic-reference".as_slice());
        let result = ai
            .generate_publication_with_reference(
                &store,
                &draft.id,
                false,
                reference,
                &AtomicBool::new(false),
            )
            .unwrap();
        assert!(result.content.title.starts_with("🎬【短劇】 "));
        let source = result.input.source_metadata.as_ref().unwrap();
        if mode == MaterialMode::ReuseSource {
            assert_eq!(result.content.body, source.description.as_deref().unwrap());
        } else {
            assert_eq!(result.content.title, "🎬【短劇】 新名称");
            assert!(result.cover_prompt.is_some());
        }
        let reused = ai
            .generate_publication_with_reference(
                &store,
                &draft.id,
                false,
                reference,
                &AtomicBool::new(false),
            )
            .unwrap();
        assert_eq!(reused.content.title, result.content.title);
        assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    }
}
#[test]
fn regenerate_requires_and_transports_real_reference_bytes_on_text_route() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
    assert!(
        ai.generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false)
        )
        .is_err()
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
    let result = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            Some(b"synthetic-image-content"),
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(result.content.title, "新名称");
    assert!(result.cover_prompt.is_some());
}
#[test]
fn reopened_unknown_keeps_reference_and_requires_keyed_retry() {
    let (dir, secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
    gateway.unknown.store(true, Ordering::SeqCst);
    assert!(
        ai.generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            Some(b"first"),
            &AtomicBool::new(false)
        )
        .is_err()
    );
    drop(store);
    let store = storage::open(dir.path(), secrets);
    assert!(
        ai.generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            Some(b"changed"),
            &AtomicBool::new(false)
        )
        .is_err()
    );
    gateway.unknown.store(false, Ordering::SeqCst);
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    retry_unknown_text(&store, &ai, &draft, Some(b"first"));
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_ne!(calls[0], calls[1]);
}
#[test]
fn known_empty_description_is_ready_locally_and_template_is_combined_once() {
    let (_dir, _secrets, store, gateway, _ai, draft) = setup(MaterialMode::ReuseSource);
    let mut input = draft.input;
    input.source_metadata.as_mut().unwrap().description = Some(String::new());
    let mut profile = draft.profile;
    profile.append_template = Some(true);
    profile.template = "欢迎来到自己的频道".into();
    let draft = store
        .prepare_publication_profile(input, profile, 2)
        .unwrap();
    assert_eq!(draft.state, PublicationState::Ready);
    assert_eq!(draft.description_state, Some(DescriptionState::Empty));
    assert_eq!(draft.content.body, "欢迎来到自己的频道");
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn material_modes_reserve_source_marker_budget_before_marking_ready() {
    for mode in [MaterialMode::ReuseSource, MaterialMode::AiRegenerate] {
        let (_dir, _secrets, store, gateway, ai, original) = setup(mode);
        let mut input = original.input;
        let raw = vec!["a".repeat(470), "剧情".into()];
        input.source_metadata.as_mut().unwrap().tags = Some(raw.clone());
        let draft = store.prepare_publication(input).unwrap();
        let result = ai
            .generate_publication_with_reference(
                &store,
                &draft.id,
                false,
                (mode == MaterialMode::AiRegenerate).then_some(b"reference".as_slice()),
                &AtomicBool::new(false),
            )
            .unwrap();
        assert_eq!(result.state, PublicationState::Ready);
        crate::publisher::source_metadata::validate_keywords(
            &result.content.keywords,
            "https://youtube.com/watch?v=AAAAAAAAAAA",
        )
        .unwrap();
        assert_eq!(
            result.input.source_metadata.as_ref().unwrap().tags,
            Some(raw)
        );
        let reread = store.publication_draft(&draft.id).unwrap();
        assert_eq!(reread.content.keywords, result.content.keywords);
        ai.generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            (mode == MaterialMode::AiRegenerate).then_some(b"reference".as_slice()),
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    }
}

#[test]
fn empty_description_normalizes_unusable_keywords_without_ai() {
    let (_dir, _secrets, store, gateway, _ai, original) = setup(MaterialMode::ReuseSource);
    let mut input = original.input;
    let raw = vec![
        "剧情".into(),
        "剧情".into(),
        "invalid\nword".into(),
        "x".repeat(600),
        "短剧".into(),
    ];
    let source = input.source_metadata.as_mut().unwrap();
    source.description = Some(String::new());
    source.tags = Some(raw.clone());
    let draft = store.prepare_publication(input).unwrap();
    assert_eq!(draft.state, PublicationState::Ready);
    assert_eq!(draft.content.keywords, vec!["剧情", "短剧"]);
    assert_eq!(draft.input.source_metadata.unwrap().tags, Some(raw));
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn completed_material_keywords_are_repaired_locally_and_review_survives_reopen() {
    let (dir, secrets, store, gateway, ai, original) = setup(MaterialMode::ReuseSource);
    let mut input = original.input;
    input.source_metadata.as_mut().unwrap().tags = Some(vec!["a".repeat(470), "剧情".into()]);
    let draft = store.prepare_publication(input).unwrap();
    let completed = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap();
    let old = store
        .mutate_publication(&draft.id, completed.revision, |current| {
            current.content.keywords = current
                .input
                .source_metadata
                .as_ref()
                .unwrap()
                .tags
                .clone()
                .unwrap();
            current.cleanup_reviewed = Some(
                crate::publisher::publication::cleanup::review_fingerprint(current)?,
            );
            Ok(())
        })
        .unwrap();
    drop(store);
    let store = storage::open(dir.path(), secrets);
    let repaired = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_ne!(old.content.keywords, repaired.content.keywords);
    assert_eq!(
        repaired.cleanup_reviewed,
        Some(crate::publisher::publication::cleanup::review_fingerprint(&repaired).unwrap())
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    let again = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(again.revision, repaired.revision);
    assert_eq!(again.input.source_metadata, old.input.source_metadata);
}

struct Media;
impl crate::publisher::MediaTools for Media {
    fn scan(
        &self,
        _: &str,
        _: &crate::publisher::DownloadOptions,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("no scan")
    }
    fn download(
        &self,
        _: &str,
        _: &std::path::Path,
        _: &crate::publisher::DownloadOptions,
        _: &AtomicBool,
        _: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
        _: &mut dyn FnMut(crate::publisher::DownloadProgress) -> Result<()>,
    ) -> Result<crate::publisher::DownloadedVideo> {
        panic!("no download")
    }
    fn reference(
        &self,
        _: &std::path::Path,
        _: &std::path::Path,
        _: &crate::publisher::DownloadOptions,
        _: &AtomicBool,
    ) -> Result<()> {
        panic!("no extraction")
    }
    fn import_image(
        &self,
        _: &std::path::Path,
        _: &std::path::Path,
        _: crate::publisher::ImageKind,
    ) -> Result<()> {
        panic!("no import")
    }
    fn preview(&self, _: &std::path::Path) -> Result<String> {
        panic!("no preview")
    }
    fn ai_reference(&self, path: &std::path::Path) -> Result<Vec<u8>> {
        Ok(std::fs::read(path)?)
    }
    fn save_cover(&self, raw: &[u8], folder: &std::path::Path) -> Result<std::path::PathBuf> {
        let path = folder.join("cover.jpg");
        std::fs::write(&path, raw)?;
        Ok(path)
    }
    fn save_branding(
        &self,
        _: &[u8],
        _: &std::path::Path,
        _: crate::publisher::BrandingImage,
    ) -> Result<std::path::PathBuf> {
        panic!("no branding")
    }
}
#[test]
fn youtube_image_contract_only_supersedes_a_failed_material_cover_and_preserves_text() {
    use crate::publisher::RequestState;
    let (_dir, _secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
    let stop = AtomicBool::new(false);
    let prepared = ai
        .generate_publication_with_reference(&store, &draft.id, false, Some(b"original"), &stop)
        .unwrap();
    let old_id = "previous-cover";
    for state in [
        RequestState::Pending,
        RequestState::Received,
        RequestState::Failed,
    ] {
        let version = store.publication_draft(&draft.id).unwrap().revision;
        store
            .mutate_publication(&draft.id, version, |draft| {
                draft.cover_request = Some(crate::publisher::GenerationRequest {
                    key: old_id.into(),
                    fingerprint: "legacy-image-wire".into(),
                    state,
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        assert!(
            ai.generate_material_cover(&store, &draft.id, &Media, b"original", &stop)
                .is_err()
        );
        let result = ai.material_cover(
            &store,
            &store.publication_draft(&draft.id).unwrap(),
            None,
            &Media,
            b"original",
            CoverIntent::Redraw,
            &stop,
        );
        let current = store.publication_draft(&draft.id).unwrap();
        let cover = current.cover_request.unwrap();
        assert_eq!(current.content.title, prepared.content.title);
        assert_eq!(current.content.body, prepared.content.body);
        assert_eq!(gateway.calls.lock().unwrap().len(), 1);
        if state == RequestState::Failed {
            result.unwrap();
            assert_eq!(cover.supersedes.as_deref(), Some(old_id));
            assert_eq!(cover.state, RequestState::Complete);
            assert_eq!(*gateway.image_calls.lock().unwrap(), vec![cover.key]);
        } else {
            assert!(result.is_err());
            assert_eq!(cover.key, old_id);
            assert_eq!(cover.state, state);
            assert!(gateway.image_calls.lock().unwrap().is_empty());
        }
    }
}

#[test]
fn image_failure_keeps_text_and_reopens_with_same_cover_request() {
    let (dir, secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
    ai.generate_publication_with_reference(
        &store,
        &draft.id,
        false,
        Some(b"original"),
        &AtomicBool::new(false),
    )
    .unwrap();
    gateway.image_unknown.store(true, Ordering::SeqCst);
    assert!(
        ai.generate_material_cover(
            &store,
            &draft.id,
            &Media,
            b"original",
            &AtomicBool::new(false)
        )
        .is_err()
    );
    let partial = store.publication_draft(&draft.id).unwrap();
    assert_eq!(partial.content.title, "新名称");
    assert_eq!(partial.state, PublicationState::Ready);
    drop(store);
    let store = storage::open(dir.path(), secrets);
    gateway.image_unknown.store(false, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    let previous = partial.cover_request.as_ref().unwrap();
    assert_eq!(previous.upstream_request_id.as_deref(), Some("mock-stream"));
    for intent in [CoverIntent::Restore, CoverIntent::Redraw] {
        assert!(
            ai.material_cover(&store, &partial, None, &Media, b"original", intent, &stop)
                .is_err()
        );
    }
    assert_eq!(gateway.image_calls.lock().unwrap().len(), 1);
    let ready = ai
        .material_cover(
            &store,
            &partial,
            None,
            &Media,
            b"original",
            CoverIntent::Retry(&previous.key),
            &stop,
        )
        .unwrap();
    let completed = ready.cover_request.as_ref().unwrap();
    assert_eq!(completed.supersedes.as_ref(), Some(&previous.key));
    assert_eq!(
        completed.upstream_request_id.as_deref(),
        Some("mock-received")
    );
    assert!(
        ai.material_cover(
            &store,
            &ready,
            None,
            &Media,
            b"original",
            CoverIntent::Retry(&previous.key),
            &stop
        )
        .is_err()
    );
    std::fs::remove_file(ready.cover_path.as_ref().unwrap()).unwrap();
    let restored = ai
        .generate_material_cover(&store, &ready.id, &Media, b"original", &stop)
        .unwrap();
    assert_eq!(std::fs::read(restored.cover_path.unwrap()).unwrap(), b"f");
    assert_eq!(
        *gateway.image_calls.lock().unwrap(),
        vec![previous.key.clone(), completed.key.clone()]
    );
    assert_ne!(previous.key, completed.key);
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}
#[test]
fn redraw_captures_response_id_before_decode_and_preserves_the_approved_original() {
    let (dir, _, store, gateway, ai, original) = setup(MaterialMode::AiRegenerate);
    let stop = AtomicBool::new(false);
    let prepared = ai
        .generate_publication_with_reference(&store, &original.id, false, Some(b"source"), &stop)
        .unwrap();
    let poster = dir
        .path()
        .join("original.jpg")
        .to_string_lossy()
        .into_owned();
    std::fs::write(&poster, b"original artwork").unwrap();
    let draft = store
        .mutate_publication(&prepared.id, prepared.revision, |d| {
            d.cover_path = Some(poster.clone());
            d.poster_reference = Some(poster.clone());
            Ok(())
        })
        .unwrap();
    let job = store
        .add(Job {
            channel_id: draft.input.channel_id.clone(),
            material_mode: Some(MaterialMode::AiRegenerate),
            title: "approved text".into(),
            cover_path: poster.clone(),
            source_cover_path: poster.clone(),
            text_policy: Some(ResourceTextPolicy::MaterialModesV1),
            publication: Some(draft.binding()),
            ..Default::default()
        })
        .unwrap();
    let job = store
        .update(&job.id, |j| {
            j.reviewed = true;
            j.cleanup_approval = Some(crate::publisher::publication::cleanup::job_fingerprint(j)?);
            Ok(())
        })
        .unwrap();
    ai.material_cover(
        &store,
        &draft,
        Some(&job),
        &Media,
        b"original",
        CoverIntent::Restore,
        &stop,
    )
    .unwrap();
    assert!(gateway.image_calls.lock().unwrap().is_empty());
    gateway.image_malformed.store(true, Ordering::SeqCst);
    let error = ai
        .material_cover(
            &store,
            &draft,
            Some(&job),
            &Media,
            b"original",
            CoverIntent::Redraw,
            &stop,
        )
        .unwrap_err();
    assert_eq!(error.upstream_request_id.as_deref(), Some("mock-received"));
    assert_eq!(error.code, "ai_local_rule_rejected");
    let current = store.get(&job.id).unwrap();
    assert!(store.pending_paid_draft_cover(&current).unwrap().is_none());
    let draft = store.publication_draft(&draft.id).unwrap();
    let rejected = draft.cover_request.as_ref().unwrap();
    assert_eq!(
        rejected.upstream_request_id.as_deref(),
        Some("mock-received")
    );
    assert_eq!(
        rejected.outcome,
        Some(crate::publisher::PaidOutcome::ReceivedLocalRuleRejected)
    );
    assert_eq!(draft.state, PublicationState::Ready);
    assert!(current.reviewed);
    assert_eq!(current.cover_path, poster);
    assert_eq!(draft.cover_path.as_ref(), Some(&poster));
    assert_eq!(std::fs::read(&poster).unwrap(), b"original artwork");
    gateway.image_malformed.store(false, Ordering::SeqCst);
    let changed = ai
        .material_cover(
            &store,
            &draft,
            Some(&current),
            &Media,
            b"original",
            CoverIntent::Redraw,
            &stop,
        )
        .unwrap();
    let current = store.get(&job.id).unwrap();
    assert_ne!(current.cover_path, poster);
    assert_eq!(changed.cover_path.as_ref(), Some(&current.cover_path));
    assert_eq!(changed.poster_reference.as_ref(), Some(&poster));
    assert_eq!(current.source_cover_path, poster);
    assert_eq!(std::fs::read(&current.cover_path).unwrap(), b"f");
    assert_eq!(std::fs::read(&poster).unwrap(), b"original artwork");
    assert!(!current.reviewed);
    assert!(crate::publisher::rules::publish::text_approval_valid(&current).unwrap());
    assert_eq!(gateway.image_calls.lock().unwrap().len(), 2);
}

#[test]
fn cancelled_after_response_caches_bytes_and_reinstalls_without_another_post() {
    let (dir, secrets, store, gateway, ai, original) = setup(MaterialMode::AiRegenerate);
    let stop = AtomicBool::new(false);
    let draft = ai
        .generate_publication_with_reference(&store, &original.id, false, Some(b"source"), &stop)
        .unwrap();
    gateway.image_cancel.store(true, Ordering::SeqCst);
    let error = ai
        .generate_material_cover(&store, &draft.id, &Media, b"original", &stop)
        .unwrap_err();
    assert_eq!(error.upstream_request_id.as_deref(), Some("mock-received"));
    drop(store);
    let store = storage::open(dir.path(), secrets);
    let before = store
        .publication_draft(&draft.id)
        .unwrap()
        .cover_request
        .unwrap();
    assert_eq!(before.state, crate::publisher::RequestState::Received);
    assert_eq!(before.upstream_request_id.as_deref(), Some("mock-received"));
    stop.store(false, Ordering::SeqCst);
    let restored = ai
        .generate_material_cover(&store, &draft.id, &Media, b"", &stop)
        .unwrap();
    assert_eq!(restored.cover_request.unwrap().key, before.key);
    assert_eq!(std::fs::read(restored.cover_path.unwrap()).unwrap(), b"f");
    assert_eq!(gateway.image_calls.lock().unwrap().len(), 1);
}

#[test]
fn missing_received_cover_must_not_turn_restore_into_a_new_charge() {
    let (_dir, _, store, gateway, ai, original) = setup(MaterialMode::AiRegenerate);
    let stop = AtomicBool::new(false);
    let draft = ai
        .generate_publication_with_reference(&store, &original.id, false, Some(b"source"), &stop)
        .unwrap();
    gateway.image_cancel.store(true, Ordering::SeqCst);
    ai.generate_material_cover(&store, &draft.id, &Media, b"original", &stop)
        .unwrap_err();
    let draft = store.publication_draft(&draft.id).unwrap();
    let request = draft.cover_request.as_ref().unwrap();
    assert_eq!(request.state, crate::publisher::RequestState::Received);
    let folder = store.publication_reference_folder(&draft.id).unwrap();
    let path = folder.join(format!(
        "cover-received-{}.bin",
        crate::publisher::compatibility::digest(request.key.as_bytes())
    ));
    let job = store
        .add(Job {
            channel_id: draft.input.channel_id.clone(),
            theater: draft.input.theater,
            material_mode: Some(MaterialMode::AiRegenerate),
            text_policy: Some(ResourceTextPolicy::MaterialModesV1),
            publication: Some(draft.binding()),
            ..Default::default()
        })
        .unwrap();
    let state = || {
        let pending = store.pending_paid_draft_cover(&job).unwrap().unwrap();
        assert_eq!(pending.key, request.key);
        pending.image_fetch_state
    };
    assert!(matches!(
        state(),
        Some(crate::publisher::ImageFetchState::Available)
    ));
    std::fs::remove_file(path).unwrap();
    assert!(matches!(
        state(),
        Some(crate::publisher::ImageFetchState::Unavailable)
    ));
    stop.store(false, Ordering::SeqCst);
    gateway.image_cancel.store(false, Ordering::SeqCst);
    let failure = ai
        .material_cover(
            &store,
            &draft,
            None,
            &Media,
            b"original",
            CoverIntent::Retry(&request.key),
            &stop,
        )
        .unwrap_err();
    assert_eq!(
        *gateway.image_calls.lock().unwrap(),
        vec![request.key.clone()]
    );
    assert_eq!(failure.upstream_request_id, request.upstream_request_id);
    assert_eq!(
        store
            .publication_draft(&draft.id)
            .unwrap()
            .cover_request
            .unwrap()
            .key,
        request.key
    );
}

#[test]
fn failed_local_image_write_keeps_the_upstream_id_and_the_original_request() {
    let (_dir, _, store, gateway, ai, original) = setup(MaterialMode::AiRegenerate);
    let stop = AtomicBool::new(false);
    let draft = ai
        .generate_publication_with_reference(&store, &original.id, false, Some(b"source"), &stop)
        .unwrap();
    *gateway.obstruct_receipt_in.lock().unwrap() =
        Some(store.publication_reference_folder(&draft.id).unwrap());
    let error = ai
        .generate_material_cover(&store, &draft.id, &Media, b"original", &stop)
        .unwrap_err();
    assert_eq!(error.code, "ai_result_unknown");
    assert_eq!(error.upstream_request_id.as_deref(), Some("mock-received"));
    let request = store
        .publication_draft(&draft.id)
        .unwrap()
        .cover_request
        .unwrap();
    assert_eq!(
        request.upstream_request_id.as_deref(),
        Some("mock-received")
    );
    assert!(
        ai.generate_material_cover(&store, &draft.id, &Media, b"original", &stop)
            .is_err()
    );
    assert_eq!(*gateway.image_calls.lock().unwrap(), vec![request.key]);
}

#[test]
fn explicitly_reviewed_ambiguous_text_can_continue_its_image_step() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
    let generated = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            Some(b"original"),
            &AtomicBool::new(false),
        )
        .unwrap();
    let uncertain = store
        .mutate_publication(&draft.id, generated.revision, |current| {
            current.cleanup.as_mut().unwrap().needs_review = true;
            current.state = PublicationState::Attention;
            Ok(())
        })
        .unwrap();
    assert!(
        ai.generate_material_cover(
            &store,
            &draft.id,
            &Media,
            b"original",
            &AtomicBool::new(false)
        )
        .is_err()
    );
    let approval = crate::publisher::publication::cleanup::review_fingerprint(&uncertain).unwrap();
    store
        .mutate_publication(&draft.id, uncertain.revision, |current| {
            current.cleanup_reviewed = Some(approval);
            Ok(())
        })
        .unwrap();
    gateway.image_unknown.store(true, Ordering::SeqCst);
    assert!(
        ai.generate_material_cover(
            &store,
            &draft.id,
            &Media,
            b"original",
            &AtomicBool::new(false)
        )
        .is_err()
    );
    let retained = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            Some(b"original"),
            &AtomicBool::new(false),
        )
        .unwrap();
    assert!(retained.cleanup_reviewed.is_some());
    gateway.image_unknown.store(false, Ordering::SeqCst);
    let ready = ai
        .material_cover(
            &store,
            &retained,
            None,
            &Media,
            b"original",
            CoverIntent::Retry(&retained.cover_request.as_ref().unwrap().key),
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(ready.state, PublicationState::Ready);
    assert!(std::path::Path::new(ready.cover_path.as_ref().unwrap()).is_file());
}
#[test]
fn manual_content_can_be_confirmed_without_fabricating_an_ai_report() {
    let (_dir, _secrets, store, _gateway, _ai, original) = setup(MaterialMode::ReuseSource);
    let job = store
        .add(Job {
            title: "人工名称".into(),
            description: "人工内容".into(),
            source_metadata: original.input.source_metadata.clone(),
            channel_id: original.input.channel_id.clone(),
            material_mode: Some(MaterialMode::ReuseSource),
            text_policy: Some(ResourceTextPolicy::MaterialModesV1),
            source_mode: Some(crate::publisher::SourceMode::SourceWithChannel),
            ..Default::default()
        })
        .unwrap();
    let draft = store.prepare_job_publication(&job, original.input).unwrap();
    let confirmed = store
        .review_cleanup(&job.id, &draft.id, draft.revision, &draft.fingerprint)
        .unwrap();
    assert!(confirmed.cleanup_approval.is_some());
    assert_eq!(confirmed.title, "人工名称");
    assert_eq!(confirmed.description, "人工内容");
    let accepted = store.publication_draft(&draft.id).unwrap();
    assert!(accepted.cleanup.is_none());
    assert_eq!(accepted.description_state, Some(DescriptionState::Manual));
}

#[test]
fn shortening_a_prepared_title_can_be_confirmed_without_another_ai_request() {
    let (_dir, _secrets, store, gateway, ai, original) = setup(MaterialMode::ReuseSource);
    let ready = ai
        .generate_publication_with_reference(
            &store,
            &original.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap();
    let job = store
        .add(Job {
            title: "待准备标题".into(),
            source_metadata: original.input.source_metadata.clone(),
            channel_id: original.input.channel_id.clone(),
            material_mode: Some(MaterialMode::ReuseSource),
            text_policy: Some(ResourceTextPolicy::MaterialModesV1),
            source_mode: Some(crate::publisher::SourceMode::SourceWithChannel),
            ..Default::default()
        })
        .unwrap();
    let prepared = store
        .apply_publication(
            &job.id,
            &ready,
            &crate::publisher::store::publication_guard(&job).unwrap(),
            false,
        )
        .unwrap();
    let edited = store
        .edit(
            &job.id,
            crate::publisher::JobEdit {
                title: Some("人工精简标题".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(edited.cleanup_approval.is_none());
    let current = store.cleanup_draft_for_job(&job.id).unwrap().unwrap();
    assert!(
        store
            .review_cleanup(&job.id, &ready.id, ready.revision, &ready.fingerprint)
            .is_err()
    );
    let adopted = store
        .review_cleanup(&job.id, &current.id, current.revision, &current.fingerprint)
        .unwrap();
    assert_eq!(adopted.title, "人工精简标题");
    assert_eq!(adopted.description, prepared.description);
    assert!(crate::publisher::rules::publish::text_approval_valid(&adopted).unwrap());
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn link_entry_freezes_material_mode_and_template_before_source_probe() {
    let (_dir, _secrets, store, _gateway, _ai, initial) = setup(MaterialMode::ReuseSource);
    store
        .update_settings(|s| {
            s.selected_channel = initial.input.channel_id.clone();
            Ok(())
        })
        .unwrap();
    let job = crate::publisher::MaterialCatalog::new(&store)
        .add_link("https://youtu.be/ZZZZZZZZZZZ")
        .unwrap();
    assert_eq!(job.material_mode, Some(MaterialMode::ReuseSource));
    let binding = job
        .publication
        .as_ref()
        .expect("freeze even before source is read");
    let frozen = store.publication_draft(&binding.draft_id).unwrap();
    store
        .save_publication_profile(
            "",
            2,
            Some(PublicationProfile {
                material_mode: Some(MaterialMode::AiRegenerate),
                template: "新的默认模板".into(),
                ..Default::default()
            }),
        )
        .unwrap();
    store
        .update(&job.id, |j| {
            let mut source = initial.input.source_metadata.unwrap();
            source.source_id = "ZZZZZZZZZZZ".into();
            j.source_metadata = Some(source);
            Ok(())
        })
        .unwrap();
    let job = store.get(&job.id).unwrap();
    let next = store
        .prepare_job_publication(&job, store.publication_input(&job).unwrap())
        .unwrap();
    assert_eq!(next.profile.material_mode, Some(MaterialMode::ReuseSource));
    assert_eq!(next.profile.template, frozen.profile.template);
    assert_eq!(next.profile_revision, frozen.profile_revision);
}

#[test]
fn automatic_policy_requires_ai_final_decisions_and_preserves_legacy_review() {
    let mut input = unified::unified_input();
    input.material_mode = Some(MaterialMode::ReuseSource);
    let value = || {
        serde_json::from_value::<super::super::materials::MaterialTextResult>(json!({
            "edits":[{"segment":"s0","action":"review","replacement":null}],
            "title":null,"description":null,"cover_prompt":null
        }))
        .unwrap()
    };
    assert!(
        super::super::materials::result(&input, MaterialMode::ReuseSource, value())
            .unwrap()
            .report
            .needs_review
    );
    input.automation_policy = Some(1);
    assert_eq!(
        super::super::materials::result(&input, MaterialMode::ReuseSource, value())
            .unwrap_err()
            .code,
        "automation_ai_decision_incomplete"
    );
}

#[test]
fn automatic_prompt_version_survives_keyed_retry() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup(MaterialMode::ReuseSource);
    let mut input = draft.input.clone();
    input.automation_policy = Some(1);
    let draft = store
        .prepare_publication_profile(input, draft.profile, draft.profile_revision)
        .unwrap();
    gateway.unknown.store(true, Ordering::SeqCst);
    assert!(
        ai.generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false)
        )
        .is_err()
    );
    let original = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(original.prompt_version, 8);
    assert_eq!(
        original.upstream_request_id.as_deref(),
        Some("upstream-text-disconnect")
    );
    assert!(
        original.payload["instructions"]
            .as_str()
            .unwrap()
            .contains("自动批次策略v1")
    );
    gateway.unknown.store(false, Ordering::SeqCst);
    let completed = retry_unknown_text(&store, &ai, &draft, None);
    assert_eq!(completed.state, PublicationState::Ready);
    assert_eq!(
        store
            .publication_request(&draft.id)
            .unwrap()
            .unwrap()
            .supersedes,
        Some(original.key.clone())
    );
    assert_eq!(
        gateway.calls.lock().unwrap().as_slice(),
        &[
            original.key,
            store.publication_request(&draft.id).unwrap().unwrap().key
        ]
    );
}

#[test]
fn automatic_complete_invalid_json_is_terminal_without_another_post() {
    let (_dir, _secrets, store, gateway, ai, draft) = setup(MaterialMode::ReuseSource);
    let mut input = draft.input.clone();
    input.automation_policy = Some(1);
    let draft = store
        .prepare_publication_profile(input, draft.profile, draft.profile_revision)
        .unwrap();
    gateway.malformed.store(true, Ordering::SeqCst);
    let error = ai
        .generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false),
        )
        .unwrap_err();
    assert_eq!(error.code, "ai_local_rule_rejected");
    let failed = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(!failed.pending());
    assert_eq!(
        failed.upstream_request_id.as_deref(),
        Some("upstream-text-invalid")
    );
    assert_eq!(error.upstream_request_id, failed.upstream_request_id);
    gateway.malformed.store(false, Ordering::SeqCst);
    assert!(
        ai.generate_publication_with_reference(
            &store,
            &draft.id,
            false,
            None,
            &AtomicBool::new(false)
        )
        .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    ai.generate_publication_with_reference(&store, &draft.id, true, None, &AtomicBool::new(false))
        .unwrap();
    assert_ne!(
        failed.key,
        store.publication_request(&draft.id).unwrap().unwrap().key
    );
}

#[test]
fn historical_empty_receipt_requires_keyed_resolution_and_preserves_manual_materials() {
    let (dir, secrets, store, gateway, ai, draft) = setup(MaterialMode::ReuseSource);
    let job = store
        .add(Job {
            channel_id: draft.input.channel_id.clone(),
            publication: Some(draft.binding()),
            source_metadata: draft.input.source_metadata.clone(),
            text_policy: draft.input.text_policy,
            material_mode: draft.profile.material_mode,
            title: "已核对标题".into(),
            description: "手工说明".into(),
            ..Default::default()
        })
        .unwrap();
    let legacy: PublicationRequest =
        serde_json::from_value(json!({"key":"legacy-local","fingerprint":"old",
        "payload":{},"complete":true,"response":null}))
        .unwrap();
    store.save_publication_request(&draft.id, &legacy).unwrap();
    drop(store);
    let store = storage::open(dir.path(), secrets);
    assert_eq!(
        store.pending_paid_draft_text(&job).unwrap().unwrap().key,
        legacy.key
    );
    let mut changed = draft.input.clone();
    changed.facts.push_str("new facts");
    assert!(store.prepare_job_publication(&job, changed).is_err());
    assert!(
        store
            .update(&job.id, |j| {
                j.publication = None;
                Ok(())
            })
            .is_err()
    );
    assert!(
        ai.generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
            .is_err()
    );
    assert!(store.resolve_draft_text(&job.id, "wrong", false).is_err());
    store
        .resolve_draft_text(&job.id, &legacy.key, false)
        .unwrap();
    assert!(store.pending_paid_draft_text(&job).unwrap().is_none());
    assert!(store.update_draft_text_receipt(&draft.id, &legacy).is_err());
    assert!(
        store
            .resolve_draft_text(&job.id, &legacy.key, true)
            .is_err()
    );
    let manual = store.publication_draft(&draft.id).unwrap();
    assert_eq!(manual.description_state, Some(DescriptionState::Manual));
    let approved = store
        .review_cleanup(&job.id, &draft.id, manual.revision, &manual.fingerprint)
        .unwrap();
    assert!(approved.cleanup_approval.is_some());
    assert_eq!(approved.description, "手工说明");
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn bound_pending_poster_blocks_facts_changes_even_without_a_text_request() {
    let (_dir, _secrets, store, gateway, _ai, draft) = setup(MaterialMode::AiRegenerate);
    let job = store
        .add(Job {
            channel_id: draft.input.channel_id.clone(),
            material_mode: draft.profile.material_mode,
            publication: Some(draft.binding()),
            ..Default::default()
        })
        .unwrap();
    store
        .mutate_publication(&draft.id, draft.revision, |d| {
            d.cover_request = Some(crate::publisher::GenerationRequest {
                key: "pending-poster".into(),
                ..Default::default()
            });
            Ok(())
        })
        .unwrap();
    let mut changed = draft.input.clone();
    changed.facts.push_str("new facts");
    assert!(store.prepare_job_publication(&job, changed).is_err());
    assert_eq!(
        store.get(&job.id).unwrap().publication.unwrap().draft_id,
        draft.id
    );
    assert_eq!(
        store
            .publication_draft(&draft.id)
            .unwrap()
            .cover_request
            .unwrap()
            .key,
        "pending-poster"
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn failed_local_text_result_write_keeps_upstream_receipt_and_blocks_replay() {
    let (dir, secrets, store, gateway, ai, draft) = setup(MaterialMode::ReuseSource);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER reject_text_result BEFORE UPDATE ON publication_requests WHEN json_extract(NEW.body,'$.complete')=1 BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END;").unwrap();
    let stop = AtomicBool::new(false);
    let error = ai
        .generate_publication(&store, &draft.id, false, &stop)
        .unwrap_err();
    assert_eq!(
        error.upstream_request_id.as_deref(),
        Some("upstream-valid-text")
    );
    db.execute_batch("DROP TRIGGER reject_text_result").unwrap();
    drop(db);
    drop(store);
    let store = storage::open(dir.path(), secrets);
    let receipt = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(receipt.pending());
    assert_eq!(receipt.upstream_request_id, error.upstream_request_id);
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Unknown
    );
    assert!(
        ai.generate_publication(&store, &draft.id, true, &stop)
            .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
}

#[test]
fn english_material_output_is_scoped_and_invalid_language_never_resends() {
    for invalid in [false, true] {
        let (_dir, _secrets, store, gateway, ai, original) = setup(MaterialMode::AiRegenerate);
        let mut input = original.input;
        input.theater = crate::publisher::Theater::En;
        let draft = store.prepare_publication(input).unwrap();
        assert_ne!(draft.fingerprint, original.fingerprint);
        assert!(draft.profile.title_prefix.is_none() && draft.profile.fixed_tags.is_empty());
        gateway.wrong_language.store(invalid, Ordering::SeqCst);
        for _ in 0..2 {
            let result = ai.generate_publication_with_reference(
                &store,
                &draft.id,
                false,
                Some(b"reference"),
                &AtomicBool::new(false),
            );
            if invalid {
                assert!(result.is_err());
            } else {
                let ready = result.unwrap();
                assert_eq!(ready.overlay_text.as_deref(), Some("Secret Reunion"));
                assert_eq!(ready.content.keywords, ["Reunion"]);
            }
        }
        assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    }
}

#[test]
fn paid_text_retry_preflight_failure_preserves_original_key_and_header_on_reopen() {
    let (dir, secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
    gateway.unknown.store(true, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    assert!(
        ai.generate_publication_with_reference(&store, &draft.id, false, Some(b"first"), &stop)
            .is_err()
    );
    let job = store
        .add(Job {
            channel_id: draft.input.channel_id.clone(),
            publication: Some(draft.binding()),
            material_mode: draft.profile.material_mode,
            text_policy: draft.input.text_policy,
            source_metadata: draft.input.source_metadata.clone(),
            ..Default::default()
        })
        .unwrap();
    let old = store.publication_request(&draft.id).unwrap().unwrap();
    store.resolve_draft_text(&job.id, &old.key, true).unwrap();
    let decision = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(
        ai.generate_publication_text(
            &store,
            &draft.id,
            true,
            Some(b"changed"),
            &stop,
            Some(&decision.key)
        )
        .is_err()
    );
    drop(store);
    let store = storage::open(dir.path(), secrets);
    let visible = store.pending_paid_draft_text(&job).unwrap().unwrap();
    assert_eq!(visible.key, old.key);
    assert_eq!(
        visible.upstream_request_id.as_deref(),
        Some("upstream-text-disconnect")
    );
    let retained = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(retained.fingerprint, old.fingerprint);
    assert_eq!(retained.prior_receipts.len(), old.prior_receipts.len());
    assert!(
        ai.generate_publication_with_reference(&store, &draft.id, false, Some(b"first"), &stop)
            .is_err()
    );
    assert_eq!(gateway.calls.lock().unwrap().as_slice(), [old.key.as_str()]);
    gateway.unknown.store(false, Ordering::SeqCst);
    store.resolve_draft_text(&job.id, &old.key, true).unwrap();
    ai.generate_publication_text(
        &store,
        &draft.id,
        true,
        Some(b"first"),
        &stop,
        Some(&old.key),
    )
    .unwrap();
    let sent = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(sent.supersedes.as_deref(), Some(old.key.as_str()));
    assert_ne!(sent.key, old.key);
    assert_eq!(*gateway.calls.lock().unwrap(), [old.key, sent.key]);
}

fn conflicting_response() -> Error {
    let mut error = crate::publisher::generation_http_failure(
        502,
        &json!({"error":{"code":"AI_GATEWAY_OUTCOME_UNKNOWN","errors":[{"reason":"no_available_channel"}]}}),
    );
    error.upstream_request_id = Some("upstream-uncertain".into());
    error
}

#[test]
fn paid_conflicting_response_blocks_new_text_and_cover_posts_after_reopen() {
    for cover in [false, true] {
        let (dir, secrets, store, gateway, ai, draft) = setup(MaterialMode::AiRegenerate);
        let stop = AtomicBool::new(false);
        let text = |store: &crate::publisher::Workspace| {
            ai.generate_publication_with_reference(
                store,
                &draft.id,
                false,
                Some(b"reference"),
                &stop,
            )
        };
        if cover {
            text(&store).unwrap();
        }
        gateway.conflicting.store(true, Ordering::SeqCst);
        let send = |store: &crate::publisher::Workspace| {
            if cover {
                ai.generate_material_cover(store, &draft.id, &Media, b"reference", &stop)
            } else {
                text(store)
            }
        };
        let calls = if cover {
            &gateway.image_calls
        } else {
            &gateway.calls
        };
        assert!(send(&store).is_err());
        let original = calls.lock().unwrap()[0].clone();
        drop(store);
        let store = storage::open(dir.path(), secrets);
        gateway.conflicting.store(false, Ordering::SeqCst);
        assert!(send(&store).is_err());
        let (key, upstream) = if cover {
            let r = store
                .publication_draft(&draft.id)
                .unwrap()
                .cover_request
                .unwrap();
            (r.key, r.upstream_request_id)
        } else {
            let r = store.publication_request(&draft.id).unwrap().unwrap();
            (r.key, r.upstream_request_id)
        };
        assert_eq!(key, original);
        assert_eq!(upstream.as_deref(), Some("upstream-uncertain"));
        assert_eq!(*calls.lock().unwrap(), [original]);
    }
}
