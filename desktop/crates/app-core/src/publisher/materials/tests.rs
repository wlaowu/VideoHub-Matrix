use super::*;
use serde_json::json;
use std::sync::{Arc, Mutex};
#[derive(Default)]
struct MemorySecrets(Mutex<Vec<u8>>);
impl crate::publisher::SecretStorage for MemorySecrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = value.to_vec();
        Ok(())
    }
}
fn store(root: &Path) -> Workspace {
    Workspace::open(
        root,
        &root.join("output"),
        None,
        Arc::new(MemorySecrets::default()),
        true,
    )
    .unwrap()
}

#[test]
fn nested_tabs_deduplicate_and_default_top_ten_excludes_live_and_threshold() {
    let info = json!({"_type":"playlist","entries":[{"_type":"playlist","title":"Videos","entries":[null,{"id":"a","view_count":21000},{"id":"b","view_count":4000}]},{"_type":"playlist","title":"More","entries":[{"id":"c","view_count":6000},{"id":"a","view_count":21000}]}]});
    let found = select_sources(&info, 5000, 10, &HashSet::new()).unwrap();
    assert_eq!(
        found.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(),
        ["a", "c"]
    );
    assert_eq!(
        found.iter().map(|v| v.views).collect::<Vec<_>>(),
        [21000.0, 6000.0]
    );
    let mut videos: Vec<_> = (0..30)
        .map(|i| json!({"id":i.to_string(),"view_count":i*1000}))
        .collect();
    videos[29]["live_status"] = json!("is_live");
    videos[28]["live_status"] = json!("is_upcoming");
    let found = select_sources(&json!({"entries":videos}), 5000, 10, &HashSet::new()).unwrap();
    assert_eq!(
        found.iter().map(|v| v.views as u64).collect::<Vec<_>>(),
        (18..=27).rev().map(|i| i * 1000).collect::<Vec<_>>()
    );
    assert!(
        select_sources(
            &json!({"entries":[{"id":"a","view_count":5000}]}),
            5000,
            10,
            &HashSet::new()
        )
        .unwrap()
        .is_empty()
    );
}

#[test]
fn scanner_excludes_before_ranking_and_uses_strict_threshold() {
    let info = json!({"entries":[{"id":"excluded","view_count":20000,"ie_key":"Youtube"},{"id":"threshold","view_count":5000},{"id":"second","view_count":6000,"ie_key":"Youtube"},{"id":"first","view_count":10000,"ie_key":"Youtube"},{"id":"live","view_count":99999,"live_status":"is_live"}]});
    let items = select_sources(&info, 5000, 2, &HashSet::from(["excluded".into()])).unwrap();
    assert_eq!(
        items.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(),
        ["first", "second"]
    );
    assert!(select_sources(&info, 0, 51, &HashSet::new()).is_err());
}
#[test]
fn scanner_caps_unique_leaves_globally_and_distinguishes_unknown_views() {
    assert_eq!(
        select_sources(
            &json!({"_type":"playlist","id":"empty","entries":[]}),
            5000,
            10,
            &HashSet::new()
        )
        .unwrap_err()
        .code,
        "scan_empty"
    );
    let first: Vec<_> = (0..300)
        .map(|i| json!({"id":format!("id{i}"),"view_count":6000}))
        .collect();
    let info = json!({"entries":[{"entries":first},{"id":"outside-cap","view_count":999999}]});
    let selected = select_sources(&info, 5000, 50, &HashSet::new()).unwrap();
    assert_eq!(selected.len(), 50);
    assert!(selected.iter().all(|i| i.name != "outside-cap"));
    assert_eq!(
        select_sources(
            &json!({"entries":[{"id":"unknown"}]}),
            5000,
            10,
            &HashSet::new()
        )
        .err()
        .unwrap()
        .code,
        "scan_views_unknown"
    );
    assert_eq!(
        select_sources(
            &json!({"entries":[{"id":"known","view_count":1},{"id":"unknown"}]}),
            5000,
            10,
            &HashSet::new()
        )
        .err()
        .unwrap()
        .code,
        "scan_views_partial"
    );
    let mut nested = json!({"id":"leaf","view_count":9000});
    for _ in 0..12 {
        nested = json!({"entries":[nested]});
    }
    assert_eq!(
        select_sources(&nested, 5000, 10, &HashSet::new())
            .err()
            .unwrap()
            .code,
        "scan_depth"
    );
}
#[test]
fn local_import_uses_bom_sidecar_and_does_not_queue_or_rebind_duplicate() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let catalog = MaterialCatalog::new(&store);
    let video = root.path().join("电影.mp4");
    fs::write(&video, b"synthetic").unwrap();
    fs::write(
        root.path().join("source.info.json"),
        "\u{feff}{\"title\":\"原始标题\",\"description\":\"剧情依据\",\"duration\":12.5}",
    )
    .unwrap();
    let first = catalog
        .import_videos(std::slice::from_ref(&video))
        .unwrap()
        .remove(0);
    assert_eq!(first.name, "原始标题");
    assert_eq!(first.duration, Some(12.5));
    assert_eq!(first.state, JobState::Draft);
    store
        .update_settings(|s| {
            s.selected_channel = "new-channel".into();
            Ok(())
        })
        .unwrap();
    let duplicate = catalog
        .import_videos(std::slice::from_ref(&video))
        .unwrap()
        .remove(0);
    assert_eq!(duplicate.id, first.id);
    assert!(duplicate.channel_id.is_empty());
    fs::write(root.path().join("source.info.json"), "{bad").unwrap();
    let other = root.path().join("另一部.mp4");
    fs::write(&other, b"synthetic").unwrap();
    let second = catalog.import_videos(&[other]).unwrap().remove(0);
    assert_eq!(second.name, "另一部");
    assert!(second.facts.is_empty());
}
#[test]
fn channel_dedupe_ignores_removed_remote_bindings_and_keeps_local_scope_separate() {
    let root = tempfile::tempdir().unwrap();
    let store = store(root.path());
    let catalog = MaterialCatalog::new(&store);
    store
        .update_settings(|s| {
            s.selected_channel = "one".into();
            Ok(())
        })
        .unwrap();
    let one = catalog.add_link("https://youtu.be/AAAAAAAAAAA").unwrap();
    let deleted = catalog.add_link("https://youtu.be/BBBBBBBBBBB").unwrap();
    store
        .update(&deleted.id, |j| {
            j.youtube_id = "DELETED0000".into();
            Ok(())
        })
        .unwrap();
    store
        .remember_source("one", "CCCCCCCCCCC", "REMOTE00000")
        .unwrap();
    let excluded = catalog
        .exclusions(
            "one",
            &[InventoryVideo {
                id: "REMOTE00000".into(),
                source_ids: vec!["DDDDDDDDDDD".into()],
            }],
        )
        .unwrap();
    assert!(excluded.contains("AAAAAAAAAAA"));
    assert!(excluded.contains("CCCCCCCCCCC"));
    assert!(excluded.contains("DDDDDDDDDDD"));
    assert!(!excluded.contains("BBBBBBBBBBB"));
    assert!(catalog.exclusions("two", &[]).unwrap().is_empty());
    let duplicated = catalog
        .add_scanned(
            vec![SourceItem {
                name: "other".into(),
                source_url: one.source_url,
                views: 9000.0,
            }],
            "two",
            "",
        )
        .unwrap();
    assert_eq!(duplicated[0].id, one.id);
    assert_eq!(duplicated[0].channel_id, "one");
}
