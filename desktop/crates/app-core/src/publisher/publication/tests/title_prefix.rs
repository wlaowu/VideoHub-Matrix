use super::*;
use crate::publisher::{MaterialMode, Workspace};
use rusqlite::Connection;

#[test]
fn prepared_title_overflow_reserves_prefix_and_retains_topics_and_raw_source() {
    let mut input = unified::unified_input();
    input.material_mode = Some(MaterialMode::ReuseSource);
    let prefix = "MULTISUB 🔥【已完结】";
    let profile = PublicationProfile {
        material_mode: Some(MaterialMode::ReuseSource),
        title_prefix: Some(prefix.into()),
        append_template: Some(false),
        ..Default::default()
    };
    let title = format!("{} #剧情 #AI", "字".repeat(85));
    input.title = title.clone();
    input.source_metadata.as_mut().unwrap().title = Some(title.clone());
    let content = build(&input, &profile, None).unwrap();
    assert_eq!(content.title.chars().count(), 100);
    assert!(content.title.starts_with(&format!("{prefix} ")));
    assert!(content.title.ends_with('…'));
    assert!(!content.title.contains('#'));
    assert!(render(&content).contains("#剧情"));
    assert!(render(&content).to_lowercase().contains("#ai"));
    let again = build(&input, &profile, Some(&content)).unwrap();
    assert_eq!(again.title, content.title);
    assert_eq!(again.hashtags, content.hashtags);
    assert_eq!(input.source_metadata.unwrap().title.unwrap(), title);
}

#[test]
fn title_preparation_keeps_short_titles_and_moves_whole_topics_before_cutting() {
    let mut input = unified::unified_input();
    input.material_mode = Some(MaterialMode::ReuseSource);
    let prefix = "MULTISUB 🔥【已完结】";
    let profile = PublicationProfile {
        material_mode: Some(MaterialMode::ReuseSource),
        title_prefix: Some(prefix.into()),
        append_template: Some(false),
        ..Default::default()
    };
    for (body, topics, length, shortened) in [
        ("字".repeat(84), "", 100, false),
        ("字".repeat(85), "", 100, true),
        ("字".repeat(84), " #Drama", 100, false),
        ("🎬".repeat(85), " #剧情", 100, true),
    ] {
        input.source_metadata.as_mut().unwrap().title = Some(format!("{body}{topics}"));
        let content = build(&input, &profile, None).unwrap();
        assert_eq!(content.title.chars().count(), length);
        assert_eq!(content.title.ends_with('…'), shortened);
        assert_eq!(
            content.body,
            input
                .source_metadata
                .as_ref()
                .unwrap()
                .description
                .as_deref()
                .unwrap()
        );
        if !topics.is_empty() {
            assert!(render(&content).contains(topics.trim()));
        }
    }
}

#[test]
fn title_prefix_survives_manual_task_edits_and_failed_overflow_saves() {
    let (dir, secrets, store) = storage::configured();
    store
        .save_publication_profile(
            "",
            1,
            Some(PublicationProfile {
                title_prefix: Some("🎬【短劇】".into()),
                ..profile()
            }),
        )
        .unwrap();
    let draft = store.prepare_publication(input()).unwrap();
    let job = store
        .add(Job {
            channel_id: input().channel_id,
            source_title: input().title,
            ..Default::default()
        })
        .unwrap();
    let guard = crate::publisher::store::publication_guard(&job).unwrap();
    store
        .apply_publication(&job.id, &draft, &guard, false)
        .unwrap();
    let changed = store
        .edit(
            &job.id,
            crate::publisher::JobEdit {
                title: Some("💥【高清合集】《人工修改的作品》".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(changed.title, "🎬【短劇】 《人工修改的作品》");
    assert!(
        store
            .edit(
                &job.id,
                crate::publisher::JobEdit {
                    title: Some("字".repeat(100)),
                    ..Default::default()
                }
            )
            .is_err()
    );
    assert_eq!(store.get(&job.id).unwrap().title, changed.title);
    drop(store);
    assert_eq!(
        storage::open(dir.path(), secrets)
            .get(&job.id)
            .unwrap()
            .title,
        changed.title
    );
}

#[test]
fn title_prefix_is_shared_by_both_material_modes_and_preview() {
    let mut source_input = unified::unified_input();
    let original = source_input.source_metadata.clone().unwrap();
    for mode in [MaterialMode::ReuseSource, MaterialMode::AiRegenerate] {
        source_input.material_mode = Some(mode);
        let profile = PublicationProfile {
            material_mode: Some(mode),
            title_prefix: Some("🍂【全集漫劇】".into()),
            append_template: Some(false),
            ..Default::default()
        };
        let ai = PublicationContent {
            title: "MULTISUB 🔥【已完結】《新作品》".into(),
            body: "合成故事内容。".into(),
            hashtags: vec![],
            keywords: vec![],
        };
        let content = build(&source_input, &profile, Some(&ai)).unwrap();
        assert_eq!(content.title, "🍂【全集漫劇】 《新作品》");
        assert_eq!(
            build(&source_input, &profile, Some(&content))
                .unwrap()
                .title,
            content.title
        );
        assert_eq!(
            serde_json::to_value(&source_input.source_metadata).unwrap(),
            serde_json::to_value(Some(&original)).unwrap()
        );
        for title in [
            "【最新】《新作品》",
            "【2026最新】【4K高清完整版】【第1-60集】《新作品》",
            "[ENG SUB]《新作品》",
        ] {
            let mut candidate = ai.clone();
            candidate.title = title.into();
            let content = build(&source_input, &profile, Some(&candidate)).unwrap();
            assert_eq!(content.title, "🍂【全集漫劇】 《新作品》");
            assert_eq!(content.body, candidate.body);
        }
    }
    let profile = PublicationProfile {
        title_prefix: Some("🎬【短劇】".into()),
        ..profile()
    };
    assert!(
        build(&input(), &profile, None)
            .unwrap()
            .title
            .starts_with("🎬【短劇】 ")
    );
}

#[test]
fn title_prefix_inherits_overrides_and_freezes_while_profiles_change() {
    let (dir, secrets, store) = storage::configured();
    let channel = input().channel_id;
    let mut common = profile();
    common.title_prefix = Some("🔥【已完結】".into());
    store
        .save_publication_profile("", 1, Some(common.clone()))
        .unwrap();
    let draft = store.prepare_publication(input()).unwrap();
    assert!(draft.content.title.starts_with("🔥【已完結】 "));
    let own = PublicationProfile {
        title_prefix: Some("🍂【全集漫劇】".into()),
        ..common
    };
    store
        .save_publication_profile(&channel, 0, Some(own))
        .unwrap();
    assert!(
        store
            .prepare_publication(input())
            .unwrap()
            .content
            .title
            .starts_with("🍂【全集漫劇】 ")
    );
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().content.title,
        draft.content.title
    );
    store.save_publication_profile(&channel, 1, None).unwrap();
    assert_eq!(
        store
            .publication_profile(&channel)
            .unwrap()
            .profile
            .unwrap()
            .title_prefix
            .as_deref(),
        Some("🔥【已完結】")
    );
    drop(store);
    let reopened = storage::open(dir.path(), secrets);
    assert_eq!(
        reopened
            .publication_draft(&draft.id)
            .unwrap()
            .profile
            .title_prefix
            .as_deref(),
        Some("🔥【已完結】")
    );
    assert!(
        serde_json::to_value(PublicationProfile::default())
            .unwrap()
            .get("title_prefix")
            .is_none()
    );
}

#[test]
fn title_prefix_schema17_upgrade_preserves_bytes_and_rejects_corruption() {
    for corrupt in [false, true] {
        let (dir, secrets, store) = storage::configured();
        drop(store);
        let db = Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
        // Reconstruct the historical two-column cursor table before downgrading.
        db.execute_batch("DROP TABLE IF EXISTS retained_uploads; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; ").unwrap();
        crate::publisher::store::legacy_claims_fixture(&db);
        db.pragma_update(None, "user_version", 17).unwrap();
        if corrupt {
            db.execute("UPDATE publication_profiles SET body='{broken'", [])
                .unwrap();
        }
        let before: String = db
            .query_row(
                "SELECT body FROM publication_profiles WHERE scope=''",
                [],
                |row| row.get(0),
            )
            .unwrap();
        drop(db);
        let reopened = Workspace::open(dir.path(), &dir.path().join("output"), None, secrets, true);
        assert_eq!(reopened.is_err(), corrupt);
        drop(reopened);
        let db = Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .unwrap(),
            if corrupt {
                17
            } else {
                Workspace::schema_version()
            }
        );
        assert_eq!(
            db.query_row(
                "SELECT body FROM publication_profiles WHERE scope=''",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            before
        );
        assert!(
            std::fs::read_dir(dir.path())
                .unwrap()
                .flatten()
                .any(|entry| entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("workspace.before-schema24."))
        );
    }
}

#[test]
fn english_channel_rules_fall_back_only_inside_the_english_theater() {
    use crate::publisher::Theater;
    let (_dir, _secrets, store) = storage::configured();
    let mut source = input();
    source.theater = Theater::En;
    source.channel_name = "Drama Club".into();
    let mut common = profile();
    common.title_prefix = Some("精彩短劇".into());
    store
        .save_publication_profile("", 1, Some(common.clone()))
        .unwrap();
    source.text_policy = Some(ResourceTextPolicy::MaterialModesV1);
    source.material_mode = Some(MaterialMode::ReuseSource);
    assert!(
        store
            .prepare_publication(source.clone())
            .unwrap()
            .profile
            .title_prefix
            .is_none()
    );
    assert!(
        store
            .save_publication_profile("theater:en", 0, Some(common.clone()))
            .is_err()
    );
    common.template = "Watch {channel_name} {频道链接}".into();
    common.fixed_tags = vec!["Drama".into()];
    common.title_prefix = Some("Full Drama".into());
    store
        .save_publication_profile("theater:en", 0, Some(common.clone()))
        .unwrap();
    assert_eq!(
        store
            .prepare_publication(source.clone())
            .unwrap()
            .profile
            .title_prefix,
        common.title_prefix
    );
    let own = format!("theater:en:{}", source.channel_id);
    common.title_prefix = Some("Drama Club".into());
    store
        .save_publication_profile(&own, 0, Some(common.clone()))
        .unwrap();
    let draft = store.prepare_publication(source).unwrap();
    assert_eq!(draft.profile.title_prefix, common.title_prefix);
    assert_eq!(
        rules::channel_template(&draft.input, &common),
        format!(
            "Watch Drama Club https://www.youtube.com/channel/{}",
            draft.input.channel_id
        )
    );
}
