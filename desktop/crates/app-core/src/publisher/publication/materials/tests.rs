use super::*;

#[test]
fn source_topic_overflow_keeps_first_sixty_whole_topics_and_story_text() {
    let description = format!(
        "人物回到故乡。\n{}\n故事仍在继续。",
        (0..65)
            .map(|i| format!("#话题{i}"))
            .collect::<Vec<_>>()
            .join(" ")
    );
    let source = input(&description);
    let cleaned = result(
        &source,
        MaterialMode::ReuseSource,
        response(serde_json::json!([])),
    )
    .expect("source topic overflow must be normalized before validation");
    assert!(cleaned.content.body.starts_with("人物回到故乡。"));
    assert!(cleaned.content.body.ends_with("故事仍在继续。"));
    assert!(cleaned.content.body.contains("#话题59"));
    assert!(!cleaned.content.body.contains("#话题60"));
    assert_eq!(
        super::super::rules::topic_words(&cleaned.content.body).len(),
        60
    );
}

#[test]
fn regenerated_materials_share_the_same_publication_topic_limit() {
    let description = (0..65)
        .map(|i| format!("#话题{i}"))
        .collect::<Vec<_>>()
        .join(" ");
    let source = input(&description);
    let value: MaterialTextResult = serde_json::from_value(serde_json::json!({
        "edits":[], "title":"山野故事", "description":description,
        "cover_prompt":"以山野人物与故乡为主要画面。"
    }))
    .unwrap();
    let cleaned = result(&source, MaterialMode::AiRegenerate, value).unwrap();
    assert_eq!(
        super::super::rules::topic_words(&cleaned.content.body).len(),
        60
    );
    assert!(!cleaned.content.body.contains("#话题60"));
}

#[test]
fn topic_limit_deduplicates_across_fields_and_is_idempotent() {
    let mut content = PublicationContent {
        title: "故事 #Drama".into(),
        body: format!(
            "正文 ＃drama\n{}\n保留剧情。",
            (0..59)
                .map(|i| format!("#词{i}"))
                .collect::<Vec<_>>()
                .join(" ")
        ),
        hashtags: vec!["额外话题".into()],
        keywords: vec!["后台关键词".into()],
    };
    assert_eq!(super::super::rules::limit_topics(&mut content), 2);
    assert!(content.body.contains("保留剧情。"));
    assert!(!content.body.contains("＃drama"));
    assert!(content.hashtags.is_empty());
    assert_eq!(content.keywords, ["后台关键词"]);
    let before = serde_json::to_string(&content).unwrap();
    assert_eq!(super::super::rules::limit_topics(&mut content), 0);
    assert_eq!(serde_json::to_string(&content).unwrap(), before);
}

fn input(description: &str) -> PublicationInput {
    serde_json::from_value(serde_json::json!({
        "title":"山野故事", "facts":"", "genre":null,
        "channel_id":"UCaaaaaaaaaaaaaaaaaaaaaa", "channel_name":"自己的频道",
        "source_id":"abcdefghijk", "material_mode":"reuse_source",
        "source_metadata": {
            "source_id":"abcdefghijk", "title":"山野故事", "description":description,
            "thumbnail":"https://example.test/cover.jpg", "tags":[],
            "channel":"来源频道", "channel_url":null, "fetched_at":1
        }
    }))
    .unwrap()
}

fn response(edits: serde_json::Value) -> MaterialTextResult {
    serde_json::from_value(serde_json::json!({
        "edits":edits, "title":null, "description":null, "cover_prompt":null
    }))
    .unwrap()
}

#[test]
fn no_promotion_preserves_all_whitespace_and_source_title() {
    let source = input("  人物回到故乡。\r\n与家人共同解决困难。\n\n");
    let result = result(
        &source,
        MaterialMode::ReuseSource,
        response(serde_json::json!([])),
    )
    .unwrap();
    assert_eq!(
        result.content.body,
        source
            .source_metadata
            .as_ref()
            .unwrap()
            .description
            .as_ref()
            .unwrap()
            .as_str()
    );
    assert_eq!(result.content.title, "山野故事");
    assert_eq!(result.description_state, Some(DescriptionState::Unchanged));
}

#[test]
fn numbered_edits_remove_only_promotion_and_allow_empty() {
    let source = input("人物回到故乡。欢迎订阅来源频道！");
    let cleaned = result(
        &source,
        MaterialMode::ReuseSource,
        response(serde_json::json!([{"segment":"s1","action":"remove","replacement":null}])),
    )
    .unwrap();
    assert_eq!(cleaned.content.body, "人物回到故乡。");
    assert_eq!(cleaned.report.findings[0].original, "欢迎订阅来源频道！");
    let source = input("欢迎订阅来源频道！");
    let empty = result(
        &source,
        MaterialMode::ReuseSource,
        response(serde_json::json!([{"segment":"s0","action":"remove","replacement":null}])),
    )
    .unwrap();
    assert_eq!(empty.content.body, "");
    assert_eq!(empty.description_state, Some(DescriptionState::Empty));
}

#[test]
fn unknown_and_duplicate_segments_are_rejected() {
    let source = input("人物回到故乡。");
    for edits in [
        serde_json::json!([{"segment":"missing","action":"remove","replacement":null}]),
        serde_json::json!([{"segment":"s0","action":"remove","replacement":null},{"segment":"s0","action":"remove","replacement":null}]),
    ] {
        assert!(result(&source, MaterialMode::ReuseSource, response(edits)).is_err());
    }
}

#[test]
fn reuse_does_not_accept_generated_fields() {
    let source = input("人物回到故乡。");
    let mut value = response(serde_json::json!([]));
    value.title = Some("新名称".into());
    assert!(result(&source, MaterialMode::ReuseSource, value).is_err());
}

#[test]
fn shared_contract_examples_match_the_platform() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/material-modes-v1.json"
    )))
    .unwrap();
    for sample in fixture["cases"].as_array().unwrap() {
        let source = input(sample["description"].as_str().unwrap());
        let checked = result(
            &source,
            MaterialMode::ReuseSource,
            response(sample["edits"].clone()),
        )
        .unwrap();
        assert_eq!(checked.content.body, sample["expected"].as_str().unwrap());
    }
}

#[test]
fn shared_material_topic_budget_matches_platform_bytes() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/material-topic-budget-v1.json"
    )))
    .unwrap();
    for sample in fixture["cases"].as_array().unwrap() {
        let mut source = input(sample["body"].as_str().unwrap());
        source.title = sample["title"].as_str().unwrap().into();
        source.source_metadata.as_mut().unwrap().title = Some(source.title.clone());
        let checked = result(
            &source,
            MaterialMode::ReuseSource,
            response(serde_json::json!([])),
        )
        .unwrap();
        assert_eq!(
            checked.content.title,
            sample["expectedTitle"].as_str().unwrap()
        );
        assert_eq!(
            checked.content.body,
            sample["expectedBody"].as_str().unwrap()
        );
        let mut normalized = checked.content.clone();
        super::super::rules::limit_topics(&mut normalized);
        assert_eq!(normalized.title, checked.content.title);
        assert_eq!(normalized.body, checked.content.body);
    }
}

#[test]
fn removed_promotion_with_remaining_separators_is_a_legal_empty_description() {
    let source = input("订阅来源频道。\n\n");
    let checked = result(
        &source,
        MaterialMode::ReuseSource,
        response(serde_json::json!([
            {"segment":"s0","action":"remove","replacement":null}
        ])),
    )
    .unwrap();
    assert_eq!(checked.content.body, "");
    assert_eq!(checked.description_state, Some(DescriptionState::Empty));
}

#[test]
fn english_copy_and_source_cleanup_have_distinct_output_boundaries() {
    let mut input = input("Dr. Lee meets 王明.  Subscribe now!\r\n");
    input.theater = crate::publisher::Theater::En;
    let response = serde_json::json!({"edits":[],"title":"Secrets at Dawn","description":"Lee confronts an old friend.","cover_prompt":"Two friends facing each other at dawn.","overlay_text":"Secrets At Dawn","hashtags":["ShortDrama"],"keywords":["old friends"]});
    let parsed: EnglishMaterial = serde_json::from_value(response.clone()).unwrap();
    let out = parsed.apply(&input, MaterialMode::AiRegenerate).unwrap();
    assert_eq!(out.overlay_text.as_deref(), Some("Secrets At Dawn"));
    assert_eq!(out.content.hashtags, ["ShortDrama"]);
    assert_eq!(out.content.keywords, ["old friends"]);
    for (key, bad) in [
        ("title", "代替"),
        ("overlay_text", "Only"),
        ("cover_prompt", "A 漢 character"),
    ] {
        let mut value = response.clone();
        value[key] = serde_json::json!(bad);
        assert!(
            serde_json::from_value::<EnglishMaterial>(value)
                .unwrap()
                .apply(&input, MaterialMode::AiRegenerate)
                .is_err()
        );
    }
    let cleaned=serde_json::from_value::<EnglishMaterial>(serde_json::json!({
      "edits":[{"segment":"s1","action":"remove","replacement":null}],"title":null,"description":null,"cover_prompt":null,"overlay_text":null,"hashtags":[],"keywords":[]
    })).unwrap().apply(&input,MaterialMode::ReuseSource).unwrap();
    assert_eq!(cleaned.content.body, "Dr. Lee meets 王明.\r\n");
}
