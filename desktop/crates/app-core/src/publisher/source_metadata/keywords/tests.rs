use super::*;

fn source(tags: Vec<String>) -> SourceMetadata {
    SourceMetadata {
        identity: None,
        source_id: "ABCDEFGHIJK".into(),
        title: Some("original".into()),
        description: Some("body".into()),
        thumbnail: Some("https://i.ytimg.com/vi/ABCDEFGHIJK/hqdefault.jpg".into()),
        tags: Some(tags),
        channel: None,
        channel_url: None,
        fetched_at: 1000.0,
    }
}

#[test]
fn budget_keeps_whole_keywords_with_marker_commas_quotes_and_unicode() {
    let original = source(vec!["😀".repeat(470), "overflow".into(), "x".into()]);
    let plan = original.keyword_plan("channel", "guard").unwrap();
    assert_eq!(plan.kept, vec!["😀".repeat(470)]);
    assert_eq!(plan.upload_length, 500);
    assert_eq!(plan.removed.len(), 2);
    let words = source(vec!["x y".repeat(156), "a".into()]);
    let plan = words.keyword_plan("channel", "guard").unwrap();
    assert_eq!(plan.kept, vec!["x y".repeat(156)]);
    assert_eq!(plan.upload_length, 500);
    assert_eq!(words.tags.unwrap().len(), 2);
}

#[test]
fn invalid_duplicate_and_reserved_terms_are_reported_without_mutating_source() {
    let original = source(vec![
        " ".into(),
        "bad\nterm".into(),
        "bad\0term".into(),
        "videobuddy-source-forged".into(),
        " Drama ".into(),
        "DRAMA".into(),
        "x".repeat(800),
        "最后".into(),
    ]);
    let before = original.fingerprint().unwrap();
    let plan = original.keyword_plan("channel", "guard").unwrap();
    assert_eq!(plan.kept, vec!["Drama", "最后"]);
    assert_eq!(plan.removed.len(), 6);
    assert_eq!(original.fingerprint().unwrap(), before);
    assert_eq!(
        original
            .publication_keywords("channel", Some(&plan.approval))
            .unwrap(),
        plan.kept
    );
    assert!(
        original
            .publication_keywords("other-channel", Some(&plan.approval))
            .is_err()
    );
    let mut changed = original.clone();
    changed.description = Some("changed".into());
    assert!(
        changed
            .publication_keywords("channel", Some(&plan.approval))
            .is_err()
    );
    changed = original.clone();
    changed.fetched_at += 10.0;
    assert_eq!(
        changed.keyword_plan("channel", "guard").unwrap().approval,
        plan.approval
    );
    assert_ne!(
        original
            .keyword_plan("channel", "changed-guard")
            .unwrap()
            .fingerprint,
        plan.fingerprint
    );
}

#[test]
fn all_invalid_and_missing_keywords_keep_the_upload_marker_and_no_fake_terms() {
    let mut original = source(vec!["\r".into(), " ".into(), "x".repeat(900)]);
    let plan = original.keyword_plan("channel", "guard").unwrap();
    assert!(plan.kept.is_empty());
    assert_eq!(plan.upload_length, 29);
    original.tags = None;
    let plan = original.keyword_plan("channel", "guard").unwrap();
    assert_eq!(plan.original_count, 0);
    assert!(plan.kept.is_empty());
    assert!(plan.removed.is_empty());
}
