mod ai;
mod batch;
mod source_modes;
mod storage;
mod unified;
mod unified_ai;
#[test]
fn shared_v1_fixture_matches_rules_and_render_bytes() {
    let value: serde_json::Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/publication-copy-v1.json"
    )))
    .unwrap();
    let profile: PublicationProfile = serde_json::from_value(value["profile"].clone()).unwrap();
    let source: PublicationInput = serde_json::from_value(value["input"].clone()).unwrap();
    let content = build(&source, &profile, None).unwrap();
    assert_eq!(serde_json::to_value(&content).unwrap(), value["content"]);
    assert_eq!(render(&content), value["description"].as_str().unwrap());
}
use super::*;
pub(in crate::publisher) fn retry_unknown_text(
    store: &crate::publisher::Workspace,
    ai: &crate::publisher::AiPacking,
    draft: &PublicationDraft,
    reference: Option<&[u8]>,
) -> PublicationDraft {
    use std::sync::atomic::AtomicBool;
    let stop = AtomicBool::new(false);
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
    let late_receipt = store.publication_request(&draft.id).unwrap().unwrap();
    let original = store.pending_paid_draft_text(&job).unwrap().unwrap();
    assert_eq!(original.target, PaidTarget::DraftText);
    assert!(
        ai.generate_publication_with_reference(store, &draft.id, true, reference, &stop)
            .is_err()
    );
    store
        .resolve_draft_text(&job.id, &original.key, true)
        .unwrap();
    let reserved = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(reserved.key, original.key);
    assert!(reserved.retry_reserved);
    assert!(
        store
            .update_draft_text_receipt(&draft.id, &late_receipt)
            .is_err()
    );
    assert!(
        ai.generate_publication_with_reference(store, &draft.id, false, reference, &stop)
            .is_err()
    );
    let result = ai
        .generate_publication_text(
            store,
            &draft.id,
            true,
            reference,
            &stop,
            Some(&original.key),
        )
        .unwrap();
    let next = store.publication_request(&draft.id).unwrap().unwrap();
    assert_eq!(next.supersedes.as_deref(), Some(original.key.as_str()));
    assert_ne!(next.key, original.key);
    assert_eq!(next.payload, late_receipt.payload);
    assert_eq!(next.prompt_version, late_receipt.prompt_version);
    assert!(
        store
            .update_draft_text_receipt(&draft.id, &late_receipt)
            .is_err()
    );
    let receipt = next.prior_receipts.last().unwrap();
    assert_eq!(receipt.key, original.key);
    assert_eq!(receipt.upstream_request_id, original.upstream_request_id);
    assert!(
        store
            .resolve_draft_text(&job.id, &original.key, true)
            .is_err()
    );
    assert!(
        ai.generate_publication_text(store, &draft.id, true, reference, &stop, Some(&next.key))
            .is_err()
    );
    result
}
mod material_modes;
mod title_prefix;
fn input() -> PublicationInput {
    PublicationInput {
        theater: Default::default(),
        automation_policy: None,
        material_mode: None,
        text_policy: None,

        source_keywords_approval: None,
        source_mode: None,
        source_metadata: None,
        source_id: "synthetic-source".into(),
        title: "重生後逆襲的故事 #旧标签".into(),
        facts: String::new(),
        genre: Some(super::super::resource_library::ResourceGenre::LiveAction),
        channel_id: "UC1234567890123456789012".into(),
        channel_name: "我的剧场".into(),
    }
}
fn profile() -> PublicationProfile {
    PublicationProfile {
        template: "欢迎来到{频道名称}\n{频道链接}".into(),
        fixed_tags: vec!["#我的剧场".into()],
        ..Default::default()
    }
}
#[test]
fn template_and_related_topics_preserve_lines() {
    let content = build(&input(), &profile(), None).unwrap();
    assert_eq!(content.title, "重生後逆襲的故事");
    assert_eq!(
        content.hashtags,
        vec!["我的剧场", "短剧", "真人短剧", "重生", "逆袭"]
    );
    assert!(render(&content).contains(
        "我的剧场\nhttps://www.youtube.com/channel/UC1234567890123456789012\n\n#我的剧场"
    ));
}
#[test]
fn validates_utf8_total_and_manual_hashtags() {
    let mut content = PublicationContent {
        keywords: Vec::new(),
        title: "片名".into(),
        body: "中".repeat(1666),
        hashtags: vec![],
    };
    assert!(validate_content(&content).is_ok());
    content.hashtags.push("剧情".into());
    assert!(validate_content(&content).is_err());
    content.body = (0..60)
        .map(|i| format!("#词{i}"))
        .collect::<Vec<_>>()
        .join(" ");
    assert!(validate_content(&content).is_err());
    content.hashtags.clear();
    assert!(validate_content(&content).is_ok());
}
#[test]
fn inheritance_template_validation_and_tag_normalization() {
    assert!(validate_profile(&PublicationProfile::default()).is_err());
    let mut p = profile();
    p.template = "{未知}".into();
    assert!(validate_profile(&p).is_err());
    assert_eq!(
        normalize_tags(&["#Drama".into(), "＃drama".into()]).unwrap(),
        vec!["Drama"]
    );
    assert!(normalize_tags(&["有 空格".into()]).is_err());
}
#[test]
fn rules_dont_duplicate_manual_topics_or_fabricate_fifteen() {
    let mut p = profile();
    p.template = "自己的说明 #重生".into();
    let c = build(&input(), &p, None).unwrap();
    assert!(!c.hashtags.contains(&"重生".to_string()));
    assert!(c.hashtags.len() < 15);
    p.ai_title = true;
    p.ai_intro = true;
    p.ai_tags = true;
    let ai = PublicationContent {
        keywords: Vec::new(),
        title: "重生的故事".into(),
        body: "有依据的剧情导语".into(),
        hashtags: vec!["逆袭".into()],
    };
    let c = build(&input(), &p, Some(&ai)).unwrap();
    assert!(c.body.starts_with("有依据的剧情导语\n\n自己的说明"));
}
#[test]
fn legacy_render_keeps_original_bytes() {
    let content = PublicationContent {
        keywords: Vec::new(),
        title: "旧任务".into(),
        body: "\n旧说明\n".into(),
        hashtags: vec![],
    };
    assert_eq!(render(&content), "\n旧说明\n");
}
#[test]
fn template_expansion_is_single_pass_and_source_promotion_is_not_copied() {
    let mut source = input();
    source.channel_name = "自己的{频道链接}频道".into();
    source.facts = "来源频道推广".repeat(2000);
    let content = build(&source, &profile(), None).unwrap();
    assert!(content.body.contains("自己的{频道链接}频道"));
    assert!(!content.body.contains("来源频道推广"));
}
