use super::*;
use crate::publisher::{SourceMetadata, SourceMode};

pub(super) fn original(description: Option<&str>) -> PublicationInput {
    let mut input = input();
    input.source_id = "ABCDEFGHIJK".into();
    input.source_mode = Some(SourceMode::SourceOriginal);
    input.source_metadata = Some(SourceMetadata {
        identity: None,
        source_id: input.source_id.clone(),
        title: Some("原标题 #原话题".into()),
        description: description.map(str::to_string),
        thumbnail: Some("https://i.ytimg.com/vi/ABCDEFGHIJK/hqdefault.jpg".into()),
        tags: Some(vec![
            "剧情".into(),
            "Drama".into(),
            "drama".into(),
            "two words".into(),
            "videobuddy-source-forged".into(),
        ]),
        channel: Some("原频道".into()),
        channel_url: None,
        fetched_at: 1000.0,
    });
    input
}
#[test]
fn original_preserves_exact_title_description_promotions_and_separate_keywords() {
    let input = original(Some("\n剧情 #故事\n欢迎原频道 https://youtube.com/@old\n"));
    let profile = PublicationProfile {
        resource_mode: SourceMode::SourceOriginal,
        ..Default::default()
    };
    let content = build(&input, &profile, None).unwrap();
    assert_eq!(content.title, "原标题 #原话题");
    assert_eq!(
        render(&content),
        input.source_metadata.unwrap().description.unwrap()
    );
    assert!(content.hashtags.is_empty());
    assert_eq!(content.keywords, vec!["剧情", "Drama", "two words"]);
    assert!(!profile.needs_ai(&original(Some("任意文字"))));
}
#[test]
fn hybrid_supports_empty_and_promo_only_without_fabricating_plot() {
    let mut profile = profile();
    profile.resource_mode = SourceMode::SourceWithChannel;
    let mut input = original(Some(""));
    input.source_mode = Some(profile.resource_mode);
    assert!(!profile.needs_ai(&input));
    assert_eq!(
        build(&input, &profile, None).unwrap().body,
        format!(
            "欢迎来到我的剧场\nhttps://www.youtube.com/channel/{}",
            input.channel_id
        )
    );
    input.source_metadata.as_mut().unwrap().description = Some("订阅原频道".into());
    assert!(profile.needs_ai(&input));
    let clean = PublicationContent {
        title: "unused".into(),
        body: String::new(),
        hashtags: vec![],
        keywords: vec![],
    };
    assert!(
        !build(&input, &profile, Some(&clean))
            .unwrap()
            .body
            .contains("订阅原频道")
    );
    let clean = PublicationContent {
        body: "剧情事实 #剧情".into(),
        ..clean
    };
    let content = build(&input, &profile, Some(&clean)).unwrap();
    assert!(content.body.starts_with("剧情事实 #剧情\n\n欢迎来到"));
    assert_eq!(content.body.matches("欢迎来到").count(), 1);
    assert!(content.hashtags.is_empty());
}
#[test]
fn unknown_is_not_empty_and_limits_keep_raw_snapshot_available() {
    let profile = PublicationProfile {
        resource_mode: SourceMode::SourceOriginal,
        ..Default::default()
    };
    assert!(build(&original(None), &profile, None).is_err());
    assert!(build(&original(Some("")), &profile, None).is_ok());
    let source = original(Some(&"中".repeat(2000)));
    assert!(build(&source, &profile, None).is_err());
    assert_eq!(
        source
            .source_metadata
            .unwrap()
            .description
            .unwrap()
            .chars()
            .count(),
        2000
    );
    let mut source = original(Some("剧情"));
    source.source_metadata.as_mut().unwrap().source_id = "DIFFERENT00".into();
    assert!(build(&source, &profile, None).is_err());
}
#[test]
fn source_identity_excludes_fetch_time_and_reserves_upload_marker_budget() {
    let mut source = original(Some("剧情")).source_metadata.unwrap();
    let first = source.fingerprint().unwrap();
    source.fetched_at += 1000.0;
    assert_eq!(first, source.fingerprint().unwrap());
    source.description = Some("新剧情".into());
    assert_ne!(first, source.fingerprint().unwrap());
    let marker = "videobuddy-source-ABCDEFGHIJK";
    let source_url = "https://youtube.com/watch?v=ABCDEFGHIJK";
    assert!(
        crate::publisher::source_metadata::validate_keywords(
            &["x".repeat(500 - marker.len() - 1)],
            source_url
        )
        .is_ok()
    );
    assert!(
        crate::publisher::source_metadata::validate_keywords(
            &["x".repeat(500 - marker.len())],
            source_url
        )
        .is_err()
    );
    assert!(
        crate::publisher::source_metadata::validate_keywords(&["x y".repeat(160)], source_url)
            .is_err()
    );
}
