use super::*;
use std::fs;

fn fixture() -> (ReleaseConfiguration, Release) {
    let config: ReleaseConfiguration =
        serde_json::from_str(include_str!("../../../../packaging/release.json")).unwrap();
    let release: Release = serde_json::from_value(serde_json::json!({
        "product":"publisher", "identifier":config.identifier, "version":"0.1.2", "notes":"修复与更新", "pub_date":"2026-11-08T00:00:00Z", "schema_min":0, "schema_max":21,
        "platforms":{"windows-x86_64":{"url":"https://videokit.live/publisher/desktop/releases/0.1.2/Publisher.exe", "signature":"signed", "sha256":"a".repeat(64), "size":4096}}
    })).unwrap();
    (config, release)
}

#[test]
fn releases_require_new_stable_version_and_correct_identity() {
    let (config, mut release) = fixture();
    assert_eq!(release.validate(&config, "0.1.1", 21), Ok(true));
    assert_eq!(release.validate(&config, "0.1.2", 21), Ok(false));
    assert_eq!(release.validate(&config, "0.2.0", 21), Ok(false));
    release.version = "0.1.3-beta.1".into();
    assert_eq!(release.validate(&config, "0.1.1", 21), Ok(false));
    release.version = "0.1.3".into();
    release.product = "other".into();
    assert!(release.validate(&config, "0.1.1", 21).is_err());
}

#[test]
fn releases_reject_external_paths_bad_sizes_and_future_schema() {
    for url in [
        "https://43.128.202.6/publisher/desktop/releases/x.exe",
        "http://videokit.live/publisher/desktop/releases/x.exe",
        "https://evil.test/publisher/desktop/releases/x.exe",
        "https://videokit.live/api/x.exe",
        "https://user@videokit.live/publisher/desktop/releases/x.exe",
        "https://videokit.live/publisher/desktop/releases/x.exe?secret=x",
    ] {
        let (config, mut release) = fixture();
        release.platforms.get_mut("windows-x86_64").unwrap().url = url.into();
        assert!(release.validate(&config, "0.1.1", 21).is_err(), "{url}");
    }
    let (config, mut release) = fixture();
    release.schema_min = 22;
    assert!(release.validate(&config, "0.1.1", 21).is_err());
    release.schema_min = 0;
    release.platforms.get_mut("windows-x86_64").unwrap().size = MAX_PACKAGE_BYTES + 1;
    assert!(release.validate(&config, "0.1.1", 21).is_err());
}

#[test]
fn backup_captures_wal_data_excludes_cache_and_detects_tampering() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("source");
    fs::create_dir_all(source.join("publisher")).unwrap();
    fs::create_dir_all(source.join("cache")).unwrap();
    fs::write(source.join("cache/unused"), "cache").unwrap();
    fs::write(source.join("settings.json"), "设置").unwrap();
    let db = rusqlite::Connection::open(source.join("publisher/workspace.sqlite3")).unwrap();
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA user_version=21; CREATE TABLE jobs(id TEXT); INSERT INTO jobs VALUES('kept');").unwrap();
    let destination = temp.path().join("copy");
    let records = backup::snapshot(&source, &destination).unwrap();
    assert!(!destination.join("cache").exists());
    assert!(!destination.join("publisher/workspace.sqlite3-wal").exists());
    for record in &records {
        backup::verify_file(&destination.join(&record.path), record).unwrap();
    }
    let restored =
        rusqlite::Connection::open(destination.join("publisher/workspace.sqlite3")).unwrap();
    assert_eq!(
        restored
            .query_row("SELECT id FROM jobs", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "kept"
    );
    assert!(backup::snapshot(&source, &destination).is_err());
    fs::write(destination.join("settings.json"), "changed").unwrap();
    assert!(
        backup::verify_file(
            &destination.join("settings.json"),
            records.iter().find(|r| r.path == "settings.json").unwrap()
        )
        .is_err()
    );
}

#[test]
fn backup_rejects_future_database_and_traversal_manifest() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("source");
    fs::create_dir_all(source.join("publisher")).unwrap();
    let db = rusqlite::Connection::open(source.join("publisher/workspace.sqlite3")).unwrap();
    db.pragma_update(None, "user_version", 999).unwrap();
    assert!(backup::snapshot(&source, &temp.path().join("copy")).is_err());
    fs::write(
        source.join("backup-manifest.json"),
        r#"[{"path":"../outside","sha256":"a","bytes":1}]"#,
    )
    .unwrap();
    assert!(backup::manifest(&source).is_err());
}

fn youtube_fixture() -> (ReleaseConfiguration, Release) {
    let (mut config, mut release) = fixture();
    config.identifier = YOUTUBE_IDENTIFIER.into();
    config.product = "videohub".into();
    config.endpoint = format!("https://hub.example.test{YOUTUBE_ENDPOINT}");
    release.identifier.clone_from(&config.identifier);
    release.product.clone_from(&config.product);
    release.version = "2.1.0".into();
    release.minimum_version = Some("2.0.0".into());
    release
        .platforms
        .get_mut("windows-x86_64")
        .unwrap()
        .signature = "c2lnbmVk".into();
    release.platforms.get_mut("windows-x86_64").unwrap().url = format!(
        "https://hub.example.test/downloads/desktop/2.1.0/{}.exe",
        "a".repeat(64)
    );
    (config, release)
}

#[test]
fn youtube_requires_a_stable_minimum_and_distinguishes_optional_updates() {
    let (config, mut release) = youtube_fixture();
    for (version, decision) in [
        ("1.9.9", UpdateDecision::Required),
        ("2.0.0", UpdateDecision::Available),
        ("2.0.9", UpdateDecision::Available),
        ("2.1.0", UpdateDecision::Latest),
        ("2.2.0", UpdateDecision::Latest),
    ] {
        assert_eq!(release.decision(&config, version, 21), Ok(decision));
    }
    for minimum in [
        None,
        Some(""),
        Some("2"),
        Some("2.2.0"),
        Some("2.0.0-rc.1"),
        Some("2.0.0+1"),
    ] {
        release.minimum_version = minimum.map(str::to_owned);
        assert!(release.decision(&config, "2.0.0", 21).is_err());
    }
}

#[test]
fn youtube_installer_must_match_the_workspace_range_in_its_signature() {
    let (config, mut release) = youtube_fixture();
    release.schema_max = 24;
    let signature = |file: &str| {
        STANDARD.encode(format!(
            "untrusted comment: test\nbytes\ntrusted comment: timestamp:1\tfile:{file}\tversion:2.1.0\nbytes\n"
        ))
    };
    let name = "VideoHub_2.1.0_x64_ws0-24-setup.exe";
    for file in ["another.exe", &format!("{name}\tfile:{name}"), name] {
        release
            .platforms
            .get_mut("windows-x86_64")
            .unwrap()
            .signature = signature(file);
        assert_eq!(release.validate(&config, "2.0.0", 24).is_ok(), file == name);
    }
    release.schema_max = 25;
    assert!(release.validate(&config, "2.0.0", 25).is_err());
    assert_eq!(
        release.decision(&config, "1.9.9", 25),
        Ok(UpdateDecision::Required)
    );
}

#[test]
fn youtube_required_policy_survives_incompatible_installer() {
    let (config, release) = youtube_fixture();
    assert_eq!(
        release.decision(&config, "1.9.9", 24),
        Ok(UpdateDecision::Required)
    );
    assert!(release.validate(&config, "1.9.9", 24).is_err());
    // An unusable optional upgrade is not a reason to clear an existing gate.
    assert!(release.decision(&config, "2.0.0", 24).is_err());
}

#[test]
fn youtube_rollback_ignores_old_schema_only_after_full_manifest_validation() {
    let (config, mut release) = youtube_fixture();
    for current in ["2.1.0", "2.2.0"] {
        assert_eq!(
            release.decision(&config, current, 24),
            Ok(UpdateDecision::Latest)
        );
        assert_eq!(release.validate(&config, current, 24), Ok(false));
    }
    release
        .platforms
        .get_mut("windows-x86_64")
        .unwrap()
        .signature
        .clear();
    assert!(release.decision(&config, "2.2.0", 24).is_err());
}

#[test]
fn youtube_invalid_schema_never_supplies_a_policy() {
    for (min, max) in [(0, 0), (5, 4), (1, 24), (0, u32::MAX)] {
        let (config, mut release) = youtube_fixture();
        release.schema_min = min;
        release.schema_max = max;
        for current in ["1.9.9", "2.0.0", "2.2.0"] {
            assert!(release.decision(&config, current, 24).is_err());
        }
    }
}

#[test]
fn youtube_rollback_rejects_malformed_artifact_and_version_fields() {
    let (config, release) = youtube_fixture();
    let mut bad = release.clone();
    bad.platforms.get_mut("windows-x86_64").unwrap().size = 1;
    assert!(bad.decision(&config, "2.2.0", 24).is_err());
    let mut bad = release.clone();
    bad.platforms.get_mut("windows-x86_64").unwrap().signature = "!!".into();
    assert!(bad.decision(&config, "2.2.0", 24).is_err());
    let mut bad = release;
    bad.version = "2.1.1000000".into();
    let artifact = bad.platforms.get_mut("windows-x86_64").unwrap();
    artifact.url = artifact.url.replace("2.1.0", "2.1.1000000");
    assert!(bad.decision(&config, "2.2.0", 24).is_err());
}

#[test]
fn youtube_binds_the_installer_to_exact_origin_version_and_digest() {
    let (config, release) = youtube_fixture();
    let url = &release.artifact().unwrap().url;
    for bad in [
        url.replace("https:", "http:"),
        url.replace("hub.", "cdn."),
        url.replace("2.1.0", "2.0.0"),
        url.replace(&"a".repeat(64), &"b".repeat(64)),
        url.replace("/downloads/", "/publisher/desktop/releases/"),
        url.replace("/desktop/", "/other/../desktop/"),
        format!("{url}?token=invalid"),
    ] {
        let mut changed = release.clone();
        changed.platforms.get_mut("windows-x86_64").unwrap().url = bad;
        assert!(changed.decision(&config, "2.0.0", 21).is_err());
        assert!(changed.decision(&config, "2.1.0", 21).is_err());
    }
    assert!(fixture().1.decision(&config, "2.0.0", 21).is_err());
}

#[test]
fn backup_includes_youtube_access_without_download_cache() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("source");
    let credential = "youtube-access/test-origin/credentials.dpapi";
    fs::create_dir_all(source.join("youtube-access/test-origin")).unwrap();
    fs::write(source.join(credential), b"synthetic opaque bytes").unwrap();
    fs::create_dir(source.join("updates")).unwrap();
    fs::write(source.join("updates/test.part"), b"cache").unwrap();
    let copy = temp.path().join("backup");
    let files = backup::snapshot(&source, &copy).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].path, credential);
    backup::verify_file(&copy.join(credential), &files[0]).unwrap();
    assert!(!copy.join("updates").exists());
}
