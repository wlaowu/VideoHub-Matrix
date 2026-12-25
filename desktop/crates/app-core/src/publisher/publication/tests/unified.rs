use super::*;
use crate::publisher::SourceMetadata;

pub(super) fn unified_input() -> PublicationInput {
    PublicationInput {
        theater: Default::default(),
        automation_policy: None,
        text_policy: Some(ResourceTextPolicy::AiSourceCleanupV1),
        source_metadata: Some(SourceMetadata {
            identity: None,
            source_id: "AAAAAAAAAAA".into(),
            title: Some("山野故事".into()),
            description: Some("人物回到故乡，与家人共同解决生活中的困难。".into()),
            thumbnail: Some("https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg".into()),
            tags: Some(vec!["剧情".into()]),
            channel: Some("来源剧场".into()),
            channel_url: None,
            fetched_at: 1.0,
        }),
        ..input()
    }
}
pub(super) fn unified_profile() -> PublicationProfile {
    PublicationProfile {
        text_policy: Some(ResourceTextPolicy::AiSourceCleanupV1),
        append_template: Some(false),
        ..PublicationProfile::default()
    }
}
fn result() -> CleanupResult {
    CleanupResult {
        cover_badge: None,
        overlay_text: None,
        cover_prompt: None,
        description_state: None,
        content: PublicationContent {
            title: "山野故事".into(),
            body: "人物回到故乡，与家人共同解决生活中的困难。".into(),
            hashtags: vec!["剧情".into()],
            keywords: vec!["剧情".into()],
        },
        report: CleanupReport {
            version: None,
            needs_review: false,
            findings: Vec::new(),
        },
    }
}
#[test]
fn unified_empty_template_is_valid_and_empty_description_still_requires_ai() {
    let p = unified_profile();
    let mut input = unified_input();
    assert!(validate_profile(&p).is_ok());
    assert!(p.needs_ai(&input));
    input.source_metadata.as_mut().unwrap().description = Some(String::new());
    assert!(p.needs_ai(&input));
    assert!(build(&input, &p, None).is_ok());
    input.source_metadata.as_mut().unwrap().description = None;
    assert!(build(&input, &p, None).is_err());
}
#[test]
fn all_eight_enhancement_combinations_use_the_same_assembler() {
    for mask in 0..8 {
        let p = PublicationProfile {
            ai_title: mask & 1 != 0,
            ai_intro: mask & 2 != 0,
            ai_tags: mask & 4 != 0,
            ..unified_profile()
        };
        let c = build(&unified_input(), &p, Some(&result().content)).unwrap();
        assert_eq!(c.title, "山野故事");
        assert_eq!(c.body, result().content.body);
        assert_eq!(c.keywords, vec!["剧情"]);
    }
}
#[test]
fn optional_template_renders_target_once_and_preserves_source() {
    let input = unified_input();
    let source = input.source_metadata.clone();
    let p = PublicationProfile {
        append_template: Some(true),
        template: "欢迎来到{频道名称}\n{频道链接}".into(),
        ..unified_profile()
    };
    let c = build(&input, &p, Some(&result().content)).unwrap();
    assert_eq!(c.body.matches("欢迎来到").count(), 1);
    assert!(c.body.contains(&input.channel_id));
    assert_eq!(input.source_metadata, source);
}
#[test]
fn report_cannot_invent_source_spans_or_hide_review() {
    let mut output = result();
    output.report.findings.push(cleanup::CleanupFinding {
        replacement: None,
        field: "body".into(),
        original: "不存在".into(),
        action: "removed".into(),
        reason: "宣传".into(),
    });
    assert!(cleanup::validate_result(&unified_input(), &output).is_err());
    output.report.findings[0].original = "人物".into();
    output.report.findings[0].action = "review".into();
    assert!(cleanup::validate_result(&unified_input(), &output).is_err());
    output.report.needs_review = true;
    assert!(cleanup::validate_result(&unified_input(), &output).is_ok());
}
#[test]
fn residual_identity_requires_review_but_target_link_is_allowed() {
    let mut output = result();
    output.content.body = "来源剧场，欢迎订阅".into();
    assert!(!cleanup::residuals(&unified_input(), &output.content, true).is_empty());
    output.content.body = format!(
        "https://www.youtube.com/channel/{}",
        unified_input().channel_id
    );
    assert!(cleanup::residuals(&unified_input(), &output.content, true).is_empty());
}
#[test]
fn upload_approval_is_bound_to_the_final_content_and_target() {
    let mut job = Job {
        id: "synthetic".into(),
        text_policy: Some(ResourceTextPolicy::AiSourceCleanupV1),
        ..Job::default()
    };
    let first = cleanup::job_fingerprint(&job).unwrap();
    job.description = "手动修改".into();
    assert_ne!(first, cleanup::job_fingerprint(&job).unwrap());
    let second = cleanup::job_fingerprint(&job).unwrap();
    job.channel_id = "其他频道".into();
    assert_ne!(second, cleanup::job_fingerprint(&job).unwrap());
}
#[test]
fn schema15_reopen_keeps_legacy_jobs_and_converts_only_on_explicit_action() {
    let (dir, secrets, store) = storage::configured();
    let job = store
        .add(Job {
            source_url: "https://youtube.com/watch?v=AAAAAAAAAAA".into(),
            channel_id: input().channel_id,
            resource: Some(crate::publisher::automation::ResourceSnapshot {
                theater: Default::default(),
                id: "AAAAAAAAAAA".into(),
                url: "https://youtube.com/watch?v=AAAAAAAAAAA".into(),
                title: "原任务".into(),
                description: "原介绍".into(),
                thumbnail: "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg".into(),
                published_at: String::new(),
                fetched_at: String::new(),
            }),
            ..Job::default()
        })
        .unwrap();
    let before = serde_json::to_value(store.get(&job.id).unwrap()).unwrap();
    drop(store);
    let store = storage::open(dir.path(), secrets);
    assert_eq!(
        serde_json::to_value(store.get(&job.id).unwrap()).unwrap(),
        before
    );
    let fingerprint = store.conversion_preview(&job.id).unwrap();
    assert!(store.convert_cleanup(&job.id, "stale").is_err());
    let converted = store.convert_cleanup(&job.id, &fingerprint).unwrap();
    assert!(converted.text_policy.is_some());
    assert_eq!(converted.id, job.id);
    assert!(!converted.reviewed);
}

#[test]
fn shared_v2_cases_match_native_validation() {
    let value: serde_json::Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/source-cleanup-v2.json"
    )))
    .unwrap();
    for case in value["cases"].as_array().unwrap() {
        let mut input = unified_input();
        let source = input.source_metadata.as_mut().unwrap();
        source.title = case["input"]["title"].as_str().map(str::to_string);
        source.description = case["input"]["description"].as_str().map(str::to_string);
        source.tags = serde_json::from_value(case["input"]["keywords"].clone()).unwrap();
        let profile = PublicationProfile {
            ai_title: case["options"]["title"].as_bool().unwrap(),
            ai_intro: case["options"]["intro"].as_bool().unwrap(),
            ai_tags: case["options"]["tags"].as_bool().unwrap(),
            ..unified_profile()
        };
        let valid = serde_json::from_value::<CleanupResult>(case["result"].clone())
            .ok()
            .is_some_and(|result| {
                cleanup::validate_result(&input, &result)
                    .and_then(|_| cleanup::validate_minimal(&input, &profile, &result))
                    .is_ok()
            });
        assert_eq!(valid, case["valid"].as_bool().unwrap(), "{}", case["name"]);
    }
}

#[test]
fn schema14_profiles_migrate_only_their_effective_options() {
    for mode in [
        crate::publisher::SourceMode::ChannelRules,
        crate::publisher::SourceMode::SourceWithChannel,
        crate::publisher::SourceMode::SourceOriginal,
    ] {
        let (dir, secrets, store) = storage::configured();
        let mut original = PublicationProfile {
            resource_mode: mode,
            ai_title: true,
            ai_intro: true,
            ai_tags: true,
            ..profile()
        };
        original.fixed_tags = normalize_tags(&original.fixed_tags).unwrap();
        store
            .save_publication_profile("", 1, Some(original.clone()))
            .unwrap();
        let job = store
            .add(Job {
                title: "历史人工文字".into(),
                ..Job::default()
            })
            .unwrap();
        let job_bytes = serde_json::to_value(store.get(&job.id).unwrap()).unwrap();
        drop(store);
        let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
        crate::publisher::store::legacy_claims_fixture(&db);
        db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=14;").unwrap();
        drop(db);
        let store = storage::open(dir.path(), secrets.clone());
        let record = store.publication_profile("").unwrap();
        assert_eq!(record.revision, 3);
        assert_eq!(
            store
                .publication_settings()
                .unwrap()
                .migration_sources
                .get(""),
            Some(&mode)
        );
        let adopted = record.profile.unwrap();
        assert_eq!(
            adopted.text_policy,
            Some(ResourceTextPolicy::AiSourceCleanupV1)
        );
        assert_eq!(
            adopted.append_template,
            Some(mode != crate::publisher::SourceMode::SourceOriginal)
        );
        assert_eq!(adopted.resource_mode, mode);
        assert_eq!(adopted.ai_title, mode.is_channel_rules());
        assert_eq!(adopted.ai_intro, mode.is_channel_rules());
        assert_eq!(adopted.ai_tags, mode.is_channel_rules());
        assert_eq!(
            adopted.fixed_tags,
            if mode.is_channel_rules() {
                original.fixed_tags.clone()
            } else {
                Vec::<String>::new()
            }
        );
        assert_eq!(
            serde_json::to_value(store.get(&job.id).unwrap()).unwrap(),
            job_bytes
        );
        drop(store);
        let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
        let body: String = db
            .query_row(
                "SELECT body FROM publication_legacy_profiles WHERE scope=''",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<PublicationProfile>(&body).unwrap(),
            original
        );
        drop(db);
        let store = storage::open(dir.path(), secrets);
        assert_eq!(store.publication_profile("").unwrap().revision, 3);
        store
            .save_publication_profile("", 3, Some(adopted))
            .unwrap();
        assert!(
            store
                .publication_settings()
                .unwrap()
                .migration_sources
                .is_empty()
        );
    }
}

#[test]
fn tag_supplementation_follows_rules_and_never_displaces_fixed_tags() {
    let p = PublicationProfile {
        fixed_tags: vec!["自己的标签".into()],
        tag_target: 3,
        ai_tags: true,
        ..unified_profile()
    };
    let mut c = result().content;
    c.hashtags = vec!["额外建议".into()];
    let output = build(&unified_input(), &p, Some(&c)).unwrap();
    assert_eq!(output.hashtags, vec!["自己的标签", "短剧", "真人短剧"]);
    let p = PublicationProfile { tag_target: 1, ..p };
    assert_eq!(
        build(&unified_input(), &p, Some(&c)).unwrap().hashtags,
        vec!["自己的标签"]
    );
}

#[test]
fn shared_v3_replacement_cases_match_platform_and_preserve_minimal_changes() {
    let value: serde_json::Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/source-cleanup-v3.json"
    )))
    .unwrap();
    for case in value["cases"].as_array().unwrap() {
        let mut input = unified_input();
        let source = input.source_metadata.as_mut().unwrap();
        source.title = case["input"]["title"].as_str().map(str::to_string);
        source.description = case["input"]["description"].as_str().map(str::to_string);
        source.tags = serde_json::from_value(case["input"]["keywords"].clone()).unwrap();
        source.identity = serde_json::from_value(case["input"]["sourceIdentity"].clone()).unwrap();
        source.channel = case["input"]["sourceChannel"].as_str().map(str::to_string);
        source.channel_url = case["input"]["sourceChannelUrl"]
            .as_str()
            .map(str::to_string);
        input.channel_name = case["input"]["targetChannel"].as_str().unwrap().into();
        input.channel_id = case["input"]["targetChannelId"].as_str().unwrap().into();
        let profile = PublicationProfile {
            ai_title: case["options"]["title"].as_bool().unwrap(),
            ai_intro: case["options"]["intro"].as_bool().unwrap(),
            ai_tags: case["options"]["tags"].as_bool().unwrap(),
            ..unified_profile()
        };
        let valid = serde_json::from_value::<CleanupResult>(case["result"].clone())
            .ok()
            .is_some_and(|result| {
                cleanup::validate_result(&input, &result)
                    .and_then(|_| cleanup::validate_minimal(&input, &profile, &result))
                    .is_ok()
            });
        assert_eq!(valid, case["valid"].as_bool().unwrap(), "{}", case["name"]);
    }
}

#[test]
fn schema16_keeps_schema15_job_bytes_and_old_approvals() {
    let (dir, secrets, store) = storage::configured();
    let job = store
        .add(Job {
            title: "历史已保存文案".into(),
            ..Job::default()
        })
        .unwrap();
    drop(store);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    let before: String = db
        .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))
        .unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE publication_material_profile_history; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=15")
        .unwrap();
    drop(db);
    let store = storage::open(dir.path(), secrets);
    assert_eq!(store.get(&job.id).unwrap().title, "历史已保存文案");
    drop(store);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    let after: String = db
        .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after);
    assert_eq!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        crate::publisher::Workspace::schema_version()
    );
}

#[test]
fn replacement_residuals_require_evidence_and_preserve_authorization_review() {
    let input = unified_input();
    let mut output = result();
    output.report.version = Some(3);
    output.content.body = format!("欢迎订阅{}", input.channel_name);
    assert!(!super::super::replacement::residuals(&input, &output).is_empty());
    output.report.findings.push(cleanup::CleanupFinding {
        replacement: Some(input.channel_name.clone()),
        field: "body".into(),
        original: "来源剧场".into(),
        action: "replaced".into(),
        reason: "频道订阅引导".into(),
    });
    assert!(super::super::replacement::residuals(&input, &output).is_empty());
    output.content.body.push_str(" 独家正版授权");
    assert!(!super::super::replacement::residuals(&input, &output).is_empty());
}

#[test]
fn source_homepage_alias_is_still_a_residual_after_name_replacement() {
    let mut input = unified_input();
    input.channel_id = "UC1234567890123456789012".into();
    input.source_metadata.as_mut().unwrap().channel_url =
        Some("https://www.youtube.com/@source".into());
    let mut output = result();
    output.report.version = Some(3);
    output.content.body = format!(
        "欢迎订阅{}，更多故事：https://youtube.com/@source?sub_confirmation=1",
        input.channel_name
    );
    output.report.findings.push(cleanup::CleanupFinding {
        field: "body".into(),
        original: "来源剧场".into(),
        action: "replaced".into(),
        replacement: Some(input.channel_name.clone()),
        reason: "替换普通频道宣传".into(),
    });
    assert!(!super::super::replacement::residuals(&input, &output).is_empty());
}

#[test]
fn source_homepage_replacement_accepts_verified_host_alias_and_rejects_other_channels() {
    let mut input = unified_input();
    input.channel_id = "UC1234567890123456789012".into();
    input.source_metadata.as_mut().unwrap().channel_url =
        Some("https://www.youtube.com/@source".into());
    for original in [
        "https://youtube.com/@source?sub_confirmation=1",
        "https://m.youtube.com/@source/",
    ] {
        input.source_metadata.as_mut().unwrap().description = Some(original.into());
        let mut output = result();
        output.report.version = Some(3);
        output.content.hashtags.clear();
        output.content.body = super::super::replacement::channel_url(&input).unwrap();
        output.report.findings = vec![cleanup::CleanupFinding {
            field: "body".into(),
            original: original.into(),
            action: "replaced".into(),
            replacement: Some(output.content.body.clone()),
            reason: "来源主页替换为目标频道主页".into(),
        }];
        assert!(cleanup::validate_result(&input, &output).is_ok());
        assert!(cleanup::validate_minimal(&input, &unified_profile(), &output).is_ok());
        for wrong in [
            "https://youtube.com/@other",
            "https://youtube.com.evil.test/@source",
        ] {
            input.source_metadata.as_mut().unwrap().description = Some(wrong.into());
            output.report.findings[0].original = wrong.into();
            assert!(cleanup::validate_result(&input, &output).is_err());
        }
    }
}
