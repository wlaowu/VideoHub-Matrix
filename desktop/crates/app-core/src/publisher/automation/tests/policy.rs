use super::*;

#[test]
fn historical_catalog_listing_accepts_old_publication_and_labels_ingestion_fallback() {
    let mut items: Vec<_> = (0..4).map(candidate).collect();
    for item in &mut items {
        item.video.published_at = "2020-01-01T00:00:00Z".into();
    }
    let mut future = candidate(5);
    future.video.catalog_published_at = Some("2026-11-05T00:00:00Z".into());
    assert!(!selection::eligible(
        &future,
        &channel(0, 4),
        1793750400.0,
        Some(&SelectionPolicy::default())
    ));
    assert!(!selection::eligible(
        &items[0],
        &channel(0, 4),
        1793750400.0,
        Some(&SelectionPolicy {
            hot_percent: 0,
            ..Default::default()
        })
    ));
    items[1].video.catalog_published_at = Some("2026-10-20T00:00:00Z".into());
    items[2].video.catalog_published_at = None;
    items[3].video.catalog_published_at = None;
    items[3].video.first_ingested_at = "2026-10-20T00:00:00Z".into();
    let candidates = items
        .into_iter()
        .map(|item| (item.video.id.clone(), item))
        .collect();
    let policy = SelectionPolicy {
        hot_percent: 100,
        ..Default::default()
    };
    let selected = select(
        &candidates,
        &[(channel(0, 4), 4, 0)],
        &mut BTreeSet::new(),
        "history",
        1793750400.0,
        Some(&policy),
        || false,
    )
    .unwrap();
    assert_eq!(
        selected
            .iter()
            .map(|member| member.resource.id.as_str())
            .collect::<BTreeSet<_>>(),
        ["A0000000000", "A0000000001", "A0000000002", "A0000000003"]
            .into_iter()
            .collect()
    );
    assert!(
        selected
            .iter()
            .all(|member| member.reason.contains("历史剧"))
    );
    assert!(
        selected
            .iter()
            .find(|member| member.resource.id == "A0000000002")
            .unwrap()
            .reason
            .contains("首次入库")
    );
}

#[test]
fn five_single_item_batches_continue_the_original_sixty_forty_sequence() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let policy = SelectionPolicy::default();
    let config = AutomationConfig {
        selection_defaults: Some(policy.clone()),
        channels: vec![channel(0, 10)],
    };
    let candidates = (0..20)
        .map(|id| {
            let item = candidate(id);
            (item.video.id.clone(), item)
        })
        .collect();
    for (index, expected) in ["hot", "fresh", "hot", "fresh", "hot"]
        .into_iter()
        .enumerate()
    {
        let mut used: BTreeSet<String> = ws
            .resource_usage()
            .unwrap()
            .into_iter()
            .map(|usage| usage.resource_id)
            .collect();
        let phase = ws.selection_cursor("channel-0", 60).unwrap();
        let members = select(
            &candidates,
            &[(channel(0, 10), 1, phase)],
            &mut used,
            "single",
            1793750400.0,
            Some(&policy),
            || false,
        )
        .unwrap();
        assert_eq!(members[0].lane, expected);
        let mut value = batch(0, 10);
        value.algorithm = 2;
        value.selection_config = Some(config.clone());
        value.requested = 1;
        value.members = members;
        value.digest = digest(&value).unwrap();
        running(&ws, &value);
        ws.automation_job(&value.id, &value.members[0].id).unwrap();
        assert_eq!(
            ws.selection_cursor("channel-0", 60).unwrap(),
            (index + 1) as u64
        );
        ws.mutate_automation(&value.id, |batch| {
            batch.state = AutomationState::Paused;
            Ok(())
        })
        .unwrap();
        ws.end_automation(&value.id).unwrap();
    }
}

#[test]
fn selection_shared_fixture_matches_rust_and_invalid_save_keeps_previous_config() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../../../contracts/fixtures/automation-selection-v1.json"
    ))
    .unwrap();
    let config: AutomationConfig =
        serde_json::from_value(fixture["configured"]["config"].clone()).unwrap();
    config.validate().unwrap();
    assert_eq!(config.selection_defaults.as_ref().unwrap().hot_percent, 70);
    let value: AutomationBatch = serde_json::from_value(fixture["batch"].clone()).unwrap();
    value.validate_pipeline().unwrap();
    let mut history = value.clone();
    history.members[0]
        .selection
        .as_mut()
        .unwrap()
        .catalog_published_at = Some("2020-01-01T00:00:00Z".into());
    history.validate_pipeline().unwrap();
    history.members[0]
        .selection
        .as_mut()
        .unwrap()
        .catalog_published_at = Some("2099-01-01T00:00:00Z".into());
    assert!(history.validate_pipeline().is_err());
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    ws.save_automation_config(&config).unwrap();
    let mut wrong = config.clone();
    wrong
        .selection_defaults
        .as_mut()
        .unwrap()
        .max_duration_seconds = Some(600);
    assert!(ws.save_automation_config(&wrong).is_err());
    assert_eq!(ws.automation_config().unwrap(), config);
}

#[test]
fn configured_percentages_hold_across_one_hundred_slots_and_channel_overrides() {
    let candidates = (0..200)
        .map(|id| {
            let item = candidate(id);
            (item.video.id.clone(), item)
        })
        .collect();
    let at = timestamp("2026-11-04T00:00:00Z").unwrap();
    for percent in [0, 1, 33, 50, 60, 70, 99, 100] {
        let policy = SelectionPolicy {
            hot_percent: percent,
            ..Default::default()
        };
        let selected = select(
            &candidates,
            &[(channel(0, 50), 100, 0)],
            &mut BTreeSet::new(),
            "quota",
            at,
            Some(&policy),
            || false,
        )
        .unwrap();
        assert_eq!(selected.len(), 100);
        assert_eq!(
            selected
                .iter()
                .filter(|member| member.lane == "hot")
                .count(),
            usize::from(percent)
        );
        assert!(
            selected
                .iter()
                .all(|member| member.selection.as_ref().unwrap().inherited)
        );
    }
}

#[test]
fn selection_cursor_and_frozen_rules_survive_save_and_reopen_without_double_advance() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let policy = SelectionPolicy {
        hot_percent: 70,
        ..Default::default()
    };
    let mut value = batch(1, 10);
    value.algorithm = 2;
    value.selection_config = Some(AutomationConfig {
        selection_defaults: Some(policy.clone()),
        channels: vec![channel(0, 10)],
    });
    value.members[0].selection = Some(SelectionEvidence {
        catalog_published_at: None,
        first_ingested_at: None,
        version: 1,
        policy: policy.clone(),
        inherited: true,
        phase: 0,
        duration_seconds: Some(3600),
        source_lane: "hot".into(),
    });
    value.digest = digest(&value).unwrap();
    running(&ws, &value);
    assert_eq!(ws.selection_cursor("channel-0", 70).unwrap(), 0);
    let first = ws.automation_job(&value.id, &value.members[0].id).unwrap();
    assert_eq!(first.duration, Some(3600.0));
    assert!(first.video_path.is_empty());
    ws.update(&first.id, |job| {
        job.duration = Some(3597.0);
        Ok(())
    })
    .unwrap();
    let again = ws.automation_job(&value.id, &value.members[0].id).unwrap();
    assert_eq!(first.id, again.id);
    assert_eq!(again.duration, Some(3597.0));
    assert_eq!(ws.selection_cursor("channel-0", 70).unwrap(), 1);
    ws.save_automation_config(&AutomationConfig {
        selection_defaults: Some(SelectionPolicy {
            hot_percent: 10,
            min_duration_seconds: Some(7200),
            max_duration_seconds: None,
        }),
        channels: vec![channel(0, 10)],
    })
    .unwrap();
    let frozen = ws.automation_batch().unwrap().unwrap();
    assert_eq!(
        frozen.members[0]
            .selection
            .as_ref()
            .unwrap()
            .policy
            .hot_percent,
        70
    );
    drop(ws);
    let ws = store(dir.path(), false, secrets);
    assert_eq!(ws.selection_cursor("channel-0", 70).unwrap(), 1);
    assert_eq!(ws.selection_cursor("channel-0", 10).unwrap(), 0);
    assert_eq!(
        ws.automation_config()
            .unwrap()
            .selection_defaults
            .unwrap()
            .hot_percent,
        10
    );
}

#[test]
fn pure_fresh_shortage_does_not_use_older_hot_candidates_but_mixed_can_fill() {
    let mut item = candidate(0);
    item.video.published_at = "2026-10-20T00:00:00Z".into();
    let candidates = [(item.video.id.clone(), item)].into_iter().collect();
    let at = timestamp("2026-11-04T00:00:00Z").unwrap();
    let pure = SelectionPolicy {
        hot_percent: 0,
        ..Default::default()
    };
    assert!(
        select(
            &candidates,
            &[(channel(0, 1), 1, 0)],
            &mut BTreeSet::new(),
            "fresh",
            at,
            Some(&pure),
            || false
        )
        .unwrap()
        .is_empty()
    );
    let mixed = SelectionPolicy::default();
    let selected = select(
        &candidates,
        &[(channel(0, 1), 1, 1)],
        &mut BTreeSet::new(),
        "mixed",
        at,
        Some(&mixed),
        || false,
    )
    .unwrap();
    assert_eq!(selected.len(), 1);
    assert_eq!(selected[0].lane, "fresh");
    assert_eq!(selected[0].selection.as_ref().unwrap().source_lane, "hot");
}

#[test]
fn selection_workspace_upgrade_preserves_legacy_settings_and_cursor() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    ws.save_automation_config(&AutomationConfig {
        selection_defaults: None,
        channels: vec![channel(0, 10)],
    })
    .unwrap();
    drop(ws);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    let columns: i64 = db
        .query_row(
            "SELECT count(*) FROM pragma_table_info('automation_cursors')",
            [],
            |row| row.get(0),
        )
        .unwrap();
    if columns > 2 {
        db.execute_batch("DROP TABLE IF EXISTS retained_uploads; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent;").unwrap();
    }
    db.execute(
        "INSERT INTO automation_cursors(channel_id,position) VALUES('channel-0',3)",
        [],
    )
    .unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.pragma_update(None, "user_version", 19).unwrap();
    drop(db);
    let ws = store(dir.path(), false, secrets);
    assert_eq!(ws.automation_cursor("channel-0").unwrap(), 3);
    assert_eq!(ws.selection_cursor("channel-0", 60).unwrap(), 3);
    assert_eq!(ws.selection_cursor("channel-0", 70).unwrap(), 0);
    assert_eq!(ws.automation_config().unwrap().channels.len(), 1);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    assert_eq!(
        db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        crate::publisher::Workspace::schema_version()
    );
}

#[test]
fn configured_selection_filters_duration_before_assigning_a_pure_fresh_slot() {
    let mut target = channel(0, 5);
    target.selection_override = Some(SelectionPolicy {
        hot_percent: 0,
        min_duration_seconds: Some(1800),
        max_duration_seconds: Some(7200),
    });
    let mut items: Vec<_> = (0..7).map(candidate).collect();
    for (item, duration) in items.iter_mut().zip([
        Some(1799),
        Some(1800),
        Some(7200),
        Some(7201),
        None,
        Some(0),
        Some(3600),
    ]) {
        item.video.duration_seconds = duration;
    }
    let candidates = items
        .into_iter()
        .map(|item| (item.video.id.clone(), item))
        .collect();
    let selected = select(
        &candidates,
        &[(target, 5, 0)],
        &mut BTreeSet::new(),
        "duration",
        timestamp("2026-11-04T00:00:00Z").unwrap(),
        None,
        || false,
    )
    .unwrap();
    let ids: BTreeSet<_> = selected
        .iter()
        .map(|member| member.resource.id.clone())
        .collect();
    assert_eq!(
        ids,
        ["A0000000001", "A0000000002", "A0000000006"]
            .into_iter()
            .map(str::to_string)
            .collect()
    );
    assert!(selected.iter().all(|member| member.lane == "fresh"));
}

#[test]
fn catalog_placeholders_are_filtered_before_admission_without_matching_plot_words() {
    let mut video = candidate(1).video;
    video.curated_title = Some("已整理标题".into());
    for label in ["[Private video]", " [Deleted video] ", "[private VIDEO]"] {
        video.title = label.into();
        assert!(selection::freeze(&video).is_none());
    }
    for label in [
        "Private Video of a Wedding | Reviews & Explain",
        "她的秘密 [Deleted video]",
        "[FULL] 原声多语种",
    ] {
        video.title = label.into();
        assert!(selection::freeze(&video).is_some());
    }
}
