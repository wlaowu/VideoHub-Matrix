use super::*;
mod pipeline;
mod policy;
mod retry;
use crate::publisher::resource_library::{CatalogVideo, DiscoveryMetric, ResourceGenre};
use crate::publisher::*;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Secrets(Mutex<Vec<u8>>);
impl SecretStorage for Secrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, bytes: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = bytes.to_vec();
        Ok(())
    }
}
fn store(path: &std::path::Path, recover: bool, secrets: Arc<Secrets>) -> Workspace {
    Workspace::open(path, &path.join("out"), None, secrets, recover).unwrap()
}
fn channel(id: usize, target: u16) -> AutomationChannel {
    AutomationChannel {
        theater: Default::default(),
        selection_override: None,
        account_id: format!("account-{id}"),
        channel_id: format!("channel-{id}"),
        application_id: "application".into(),
        account_label: format!("账号{id}"),
        channel_name: format!("频道{id}"),
        target,
        genre: None,
        visibility: Visibility::Private,
        audience: Audience::General,
    }
}
fn source(id: usize) -> ResourceSnapshot {
    let id = format!("A{id:010}");
    ResourceSnapshot {
        theater: Default::default(),
        id: id.clone(),
        url: format!("https://www.youtube.com/watch?v={id}"),
        title: format!("合成视频{id}"),
        description: "对应简介".into(),
        thumbnail: format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
        published_at: "2026-11-03T00:00:00Z".into(),
        fetched_at: "2026-11-04T00:00:00Z".into(),
    }
}
fn batch(count: usize, target: u16) -> AutomationBatch {
    let mut batch = AutomationBatch {
        theater: Default::default(),
        selection_config: None,
        pipeline: None,
        manual_retry: None,
        id: new_id(),
        request_id: new_id(),
        revision: 1,
        digest: String::new(),
        state: AutomationState::Preview,
        created_at: 1793750400.0,
        expires_at: 1793752200.0,
        algorithm: 1,
        publication_version: None,
        seed: "seed".into(),
        scope: "scope".into(),
        members: (0..count)
            .map(|i| AutomationMember {
                upload_recovery: None,
                selection: None,
                id: new_id(),
                target: channel(0, target),
                resource: source(i),
                lane: "hot".into(),
                reason: "合成理由".into(),
                job_id: None,
                state: MemberState::Pending,
                message: String::new(),
                cursor_advanced: false,
                job_fingerprint: None,
                publication: None,
                publication_genre: None,
                publication_confirmed: false,
            })
            .collect(),
        blocked_accounts: BTreeSet::new(),
        message: String::new(),
        requested: count,
        warnings: Vec::new(),
    };
    batch.digest = digest(&batch).unwrap();
    batch
}
fn confirm(store: &Workspace, batch: &AutomationBatch) -> AutomationBatch {
    store
        .confirm_automation(
            &batch.id,
            batch.revision,
            &batch.digest,
            true,
            true,
            &[DailyBaseline {
                channel_id: "channel-0".into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        )
        .unwrap()
}

#[test]
fn retained_unknown_upload_is_counted_until_explicit_daily_baseline_acknowledgement() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    // Only quota accounting is isolated here; archive encryption is covered by deletion
    // round-trips and the real Windows DPAPI test.
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute("INSERT INTO retained_uploads(job_id,google_account_id,channel_id,video_id,retained_at,evidence) VALUES('synthetic','account-0','channel-0','',1,X'01')", []).unwrap();
    assert_eq!(ws.automation_daily(&[channel(0, 3)]).unwrap()[0].unknown, 1);
    let plan = batch(1, 3);
    ws.reserve_automation(&plan).unwrap();
    ws.set_resource_clock(plan.created_at).unwrap();
    confirm(&ws, &plan);
    assert_eq!(ws.automation_daily(&[channel(0, 3)]).unwrap()[0].unknown, 0);
    assert_eq!(
        db.query_row("SELECT count(*) FROM retained_uploads", [], |row| row
            .get::<_, u32>(0))
            .unwrap(),
        1
    );
}
fn running(store: &Workspace, batch: &AutomationBatch) {
    store.set_resource_clock(batch.created_at).unwrap();
    store.reserve_automation(batch).unwrap();
    confirm(store, batch);
    store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
}
fn candidate(id: usize) -> selection::Candidate {
    let source = source(id);
    selection::Candidate {
        recent_failure: false,
        video: CatalogVideo {
            id: source.id,
            url: source.url,
            title: source.title,
            description: source.description,
            thumbnail: Some(source.thumbnail),
            channel_id: "UC0000000000000000000000".into(),
            channel_title: "来源".into(),
            duration_seconds: Some(60),
            view_count: Some("99999999999999999999".into()),
            published_at: source.published_at,
            language: None,
            fetched_at: source.fetched_at,
            curated_title: None,
            genre: ResourceGenre::LiveAction,
            catalog_published_at: Some("2026-11-04T00:00:00Z".into()),
            first_ingested_at: "2026-11-04T00:00:00Z".into(),
            expires_at: "2026-11-11T00:00:00Z".into(),
        },
        metric: Some(DiscoveryMetric {
            id: format!("A{id:010}"),
            rank: 1,
            checked_at: Some("2026-11-04T00:00:00Z".into()),
            growth: Some("12345".into()),
            observed_from: Some("2026-11-02T00:00:00Z".into()),
            observed_to: Some("2026-11-04T00:00:00Z".into()),
        }),
    }
}

#[test]
fn large_catalog_keeps_seeded_ranking_with_history_and_recent_failures() {
    let candidates = (0..524)
        .map(|i| {
            let mut entry = candidate(i);
            entry.recent_failure = i % 13 == 0;
            entry.video.view_count = Some((i * 173 % 701).to_string());
            if i % 3 == 0 {
                entry.video.published_at = "2026-10-07T00:00:00Z".into();
            }
            if i % 5 == 0 {
                entry.metric = None;
            } else {
                entry.metric.as_mut().unwrap().growth = Some((i * 113 % 263).to_string());
            }
            (entry.video.id.clone(), entry)
        })
        .collect();
    let mut used: BTreeSet<_> = (0..40).map(|i| format!("A{i:010}")).collect();
    let selected = select(
        &candidates,
        &[(channel(0, 10), 100, 3)],
        &mut used,
        "catalog-524",
        timestamp("2026-11-04T00:00:00Z").unwrap(),
        Some(&SelectionPolicy::default()),
        || false,
    )
    .unwrap();
    assert_eq!(selected.len(), 100);
    assert_eq!(used.len(), 140);
    let order = selected
        .iter()
        .map(|m| format!("{}:{}", m.resource.id, m.lane))
        .collect::<Vec<_>>()
        .join(",");
    assert_eq!(
        crate::publisher::compatibility::digest(order.as_bytes()),
        "11aa483e68fe0a389880174749694488aecfe20bf6dcf01cdaaef22d1716fed3"
    );
}

#[test]
fn ten_channels_receive_one_hundred_unique_resources_and_stable_sixty_forty_lanes() {
    let candidates = (0..200)
        .map(|i| (format!("A{i:010}"), candidate(i)))
        .collect();
    let channels: Vec<_> = (0..10).map(|i| (channel(i, 10), 10, 0)).collect();
    let at = timestamp("2026-11-04T00:00:00Z").unwrap();
    let selected = select(
        &candidates,
        &channels,
        &mut BTreeSet::new(),
        "fixed-seed",
        at,
        None,
        || false,
    )
    .unwrap();
    assert_eq!(selected.len(), 100);
    assert_eq!(
        selected
            .iter()
            .map(|m| &m.resource.id)
            .collect::<BTreeSet<_>>()
            .len(),
        100
    );
    for channel in &channels {
        let own: Vec<_> = selected
            .iter()
            .filter(|m| m.target.channel_id == channel.0.channel_id)
            .collect();
        assert_eq!(own.iter().filter(|m| m.lane == "hot").count(), 6);
        assert_eq!(own.iter().filter(|m| m.lane == "fresh").count(), 4);
    }
    let again = select(
        &candidates,
        &channels,
        &mut BTreeSet::new(),
        "fixed-seed",
        at,
        None,
        || false,
    )
    .unwrap();
    assert_eq!(
        selected.iter().map(|m| &m.resource.id).collect::<Vec<_>>(),
        again.iter().map(|m| &m.resource.id).collect::<Vec<_>>()
    );
}

#[test]
fn selection_filters_old_future_used_genre_and_invalid_metadata_without_fabricating_growth() {
    let mut candidates: BTreeMap<_, _> = (0..7)
        .map(|i| (format!("A{i:010}"), candidate(i)))
        .collect();
    candidates
        .get_mut("A0000000001")
        .unwrap()
        .video
        .published_at = "2020-01-01T00:00:00Z".into();
    candidates
        .get_mut("A0000000002")
        .unwrap()
        .video
        .published_at = "2099-01-01T00:00:00Z".into();
    candidates.get_mut("A0000000003").unwrap().video.genre = ResourceGenre::Animation;
    candidates.get_mut("A0000000004").unwrap().video.thumbnail = None;
    candidates.get_mut("A0000000005").unwrap().metric = None;
    candidates
        .get_mut("A0000000006")
        .unwrap()
        .metric
        .as_mut()
        .unwrap()
        .observed_from = Some("2026-11-03T23:00:00Z".into());
    let mut target = channel(0, 10);
    target.genre = Some(ResourceGenre::LiveAction);
    let selected = select(
        &candidates,
        &[(target, 10, 0)],
        &mut BTreeSet::from(["A0000000000".into()]),
        "seed",
        timestamp("2026-11-04T00:00:00Z").unwrap(),
        None,
        || false,
    )
    .unwrap();
    assert_eq!(selected.len(), 2);
    assert!(selected.iter().all(|m| !m.reason.contains("真实观察")));
}

#[test]
fn config_rejects_duplicate_channels_and_invalid_daily_targets() {
    assert!(
        AutomationConfig {
            selection_defaults: None,
            channels: vec![channel(0, 0)]
        }
        .validate()
        .is_err()
    );
    assert!(
        AutomationConfig {
            selection_defaults: None,
            channels: vec![channel(0, 51)]
        }
        .validate()
        .is_err()
    );
    assert!(
        AutomationConfig {
            selection_defaults: None,
            channels: vec![channel(0, 3), channel(0, 3)]
        }
        .validate()
        .is_err()
    );
    assert!(
        AutomationConfig {
            selection_defaults: None,
            channels: vec![channel(0, 3), channel(1, 3)]
        }
        .validate()
        .is_ok()
    );
}

#[test]
fn mixed_reservation_conflict_rolls_back_entire_plan_and_leaves_original_job() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let existing = ws
        .add(Job {
            source_url: source(1).url,
            ..Default::default()
        })
        .unwrap();
    let plan = batch(2, 3);
    assert!(ws.reserve_automation(&plan).is_err());
    assert!(ws.automation_batches().unwrap().is_empty());
    assert_eq!(ws.resource_usage().unwrap().len(), 1);
    assert_eq!(ws.jobs().unwrap()[0].id, existing.id);
}

#[test]
fn preview_blocks_manual_duplicate_and_cancel_releases_only_unstarted_claims() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(2, 3);
    ws.reserve_automation(&plan).unwrap();
    assert!(
        ws.add(Job {
            source_url: source(0).url,
            ..Default::default()
        })
        .is_err()
    );
    ws.end_automation(&plan.id).unwrap();
    assert!(ws.resource_usage().unwrap().is_empty());
    assert!(
        ws.add(Job {
            source_url: source(0).url,
            ..Default::default()
        })
        .is_ok()
    );
}

#[test]
fn confirmation_requires_exact_digest_rights_review_baseline_and_valid_preview() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(1, 3);
    ws.reserve_automation(&plan).unwrap();
    ws.set_resource_clock(plan.created_at).unwrap();
    let base = [DailyBaseline {
        channel_id: "channel-0".into(),
        count: 0,
        acknowledge_unknown: true,
    }];
    assert!(
        ws.confirm_automation(&plan.id, 1, "wrong", true, true, &base)
            .is_err()
    );
    assert!(
        ws.confirm_automation(&plan.id, 1, &plan.digest, false, true, &base)
            .is_err()
    );
    assert!(
        ws.confirm_automation(&plan.id, 1, &plan.digest, true, false, &base)
            .is_err()
    );
    assert!(
        ws.confirm_automation(&plan.id, 1, &plan.digest, true, true, &[])
            .is_err()
    );
    let first = confirm(&ws, &plan);
    let second = confirm(&ws, &plan);
    assert_eq!(first.revision, second.revision);
    assert!(ws.jobs().unwrap().is_empty());
}

#[test]
fn expired_preview_keeps_no_executable_approval() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(1, 3);
    ws.reserve_automation(&plan).unwrap();
    ws.set_resource_clock(plan.expires_at + 1.0).unwrap();
    assert!(
        ws.confirm_automation(&plan.id, 1, &plan.digest, true, true, &[])
            .is_err()
    );
}

#[test]
fn creating_and_resuming_same_member_uses_same_job_and_advances_cursor_once() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(1, 3);
    running(&ws, &plan);
    let one = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    let two = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    assert_eq!(one.id, two.id);
    assert_eq!(ws.automation_cursor("channel-0").unwrap(), 1);
    assert_eq!(one.google_account_id, "account-0");
    assert_eq!(one.channel_id, "channel-0");
    assert_eq!(one.title, source(0).title);
    assert_eq!(one.description, source(0).description);
    assert!(one.rights && one.reviewed);
}

#[test]
fn later_edit_does_not_get_silently_overwritten_by_old_batch_confirmation() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(1, 3);
    running(&ws, &plan);
    let job = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    ws.update(&job.id, |j| {
        j.title = "用户后续修改".into();
        Ok(())
    })
    .unwrap();
    assert!(ws.automation_job(&plan.id, &plan.members[0].id).is_err());
    assert_eq!(ws.get(&job.id).unwrap().title, "用户后续修改");
}

#[test]
fn three_daily_target_two_uploaded_only_one_remains_and_postprocessing_is_not_counted_twice() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let at = timestamp("2026-11-04T00:00:00Z").unwrap();
    ws.set_resource_clock(at).unwrap();
    for i in 0..2 {
        let job = ws
            .add(Job {
                channel_id: "channel-0".into(),
                youtube_id: format!("B{i:010}"),
                ..Default::default()
            })
            .unwrap();
        ws.record_uploaded(&job).unwrap();
        ws.record_uploaded(&job).unwrap();
    }
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(counts[0].uploaded, 2);
    assert_eq!(counts[0].remaining, 1);
    ws.set_resource_clock(at + 86400.0).unwrap();
    assert_eq!(
        ws.automation_daily(&[channel(0, 3)]).unwrap()[0].remaining,
        3
    );
}

#[test]
fn uncertain_upload_holds_a_slot_and_known_upload_keeps_the_same_source_identity() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    ws.set_resource_clock(timestamp("2026-11-04T00:00:00Z").unwrap())
        .unwrap();
    let job = ws
        .add(Job {
            channel_id: "channel-0".into(),
            source_url: source(0).url,
            ..Default::default()
        })
        .unwrap();
    ws.set_secret(
        &format!("upload_{}", job.id),
        Some(&UploadSession {
            creating: true,
            ..Default::default()
        }),
    )
    .unwrap();
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(counts[0].unknown, 1);
    assert_eq!(counts[0].remaining, 2);
    let original = ws
        .add(Job {
            source_url: "https://youtu.be/A0000000000".into(),
            channel_id: "other".into(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(original.id, job.id);
    assert_eq!(original.channel_id, "channel-0");
}

#[test]
fn restart_pauses_running_batch_and_retains_job_source_claim_and_binding() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let plan = batch(2, 3);
    running(&ws, &plan);
    let job = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    drop(ws);
    let reopened = store(dir.path(), true, secrets);
    let batch = reopened.automation_batch().unwrap().unwrap();
    assert_eq!(batch.state, AutomationState::Paused);
    assert_eq!(
        reopened.get(&job.id).unwrap().google_account_id,
        "account-0"
    );
    assert_eq!(reopened.resource_usage().unwrap().len(), 2);
}

#[test]
fn archived_or_missing_file_does_not_release_a_downloaded_resource_to_another_channel() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let job = ws
        .add(Job {
            archived: true,
            source_url: source(0).url,
            channel_id: "channel-0".into(),
            video_path: "missing-file".into(),
            ..Default::default()
        })
        .unwrap();
    let again = ws
        .add(Job {
            source_url: source(0).url,
            channel_id: "channel-1".into(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(job.id, again.id);
    assert!(again.archived);
    assert_eq!(ws.resource_usage().unwrap().len(), 1);
}

#[test]
fn schema_four_upgrade_preserves_jobs_and_has_a_verified_restore_backup() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let job = ws
        .add(Job {
            source_url: source(0).url,
            ..Default::default()
        })
        .unwrap();
    drop(ws);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE publication_requests; DROP TABLE publication_drafts; DROP TABLE publication_profiles; DROP TABLE job_process; DROP TABLE generated_media; DROP TABLE automation_settings;DROP TABLE automation_batches;DROP TABLE IF EXISTS download_staging; DROP TABLE IF EXISTS retired_cover_receipts; DROP TABLE resource_claims;DROP TABLE upload_ledger;DROP TABLE automation_baselines;DROP TABLE automation_cursors;PRAGMA user_version=4;").unwrap();
    drop(db);
    let upgraded = store(dir.path(), true, secrets);
    assert_eq!(upgraded.get(&job.id).unwrap().source_url, job.source_url);
    assert!(std::fs::read_dir(dir.path()).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
}

#[test]
fn day_boundary_is_utc_plus_eight_and_unknown_history_requires_a_baseline() {
    assert_eq!(
        day(timestamp("2026-11-03T15:59:59Z").unwrap()),
        "2026-11-03"
    );
    assert_eq!(
        day(timestamp("2026-11-03T16:00:00Z").unwrap()),
        "2026-11-04"
    );
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let job = ws
        .add(Job {
            channel_id: "channel-0".into(),
            youtube_id: "BBBBBBBBBBB".into(),
            ..Default::default()
        })
        .unwrap();
    ws.record_uploaded(&job).unwrap();
    ws.set_resource_clock(timestamp("2026-11-04T00:00:00Z").unwrap())
        .unwrap();
    assert_eq!(ws.automation_daily(&[channel(0, 3)]).unwrap()[0].unknown, 1);
    let plan = batch(1, 3);
    ws.reserve_automation(&plan).unwrap();
    ws.confirm_automation(
        &plan.id,
        1,
        &plan.digest,
        true,
        true,
        &[DailyBaseline {
            channel_id: "channel-0".into(),
            count: 1,
            acknowledge_unknown: true,
        }],
    )
    .unwrap();
    assert_eq!(ws.automation_daily(&[channel(0, 3)]).unwrap()[0].unknown, 0);
    assert_eq!(
        ws.automation_daily(&[channel(0, 3)]).unwrap()[0].external,
        1
    );
}

#[test]
fn uploader_description_matches_all_existing_presentation_cleanup_cases() {
    let cases: Vec<(String, String)> = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/resource-description.json"
    )))
    .unwrap();
    assert_eq!(cases.len(), 20);
    for (input, expected) in cases {
        assert_eq!(selection::clean_description(&input), expected, "{input}");
    }
}

#[test]
fn unverified_video_id_holds_quota_until_channel_readback_and_target_cannot_change() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    ws.set_resource_clock(timestamp("2026-11-04T00:00:00Z").unwrap())
        .unwrap();
    let job = ws
        .add(Job {
            channel_id: "channel-0".into(),
            google_account_id: "account-0".into(),
            resource: Some(source(0)),
            source_url: source(0).url,
            youtube_id: "REMOTE00001".into(),
            ..Default::default()
        })
        .unwrap();
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(counts[0].unknown, 1);
    assert_eq!(counts[0].remaining, 2);
    ws.record_uploaded(&job).unwrap();
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(counts[0].unknown, 0);
    assert_eq!(counts[0].uploaded, 1);
    assert_eq!(
        ws.edit(
            &job.id,
            JobEdit {
                channel_id: Some("channel-other".into()),
                ..Default::default()
            }
        )
        .unwrap_err()
        .code,
        "resource_target_locked"
    );
    assert_eq!(ws.get(&job.id).unwrap().channel_id, "channel-0");
}
#[test]
fn selection_cancellation_keeps_all_allocations_uncommitted() {
    let mut used = BTreeSet::new();
    assert_eq!(
        select(
            &BTreeMap::new(),
            &[(channel(0, 10), 10, 0)],
            &mut used,
            "seed",
            1793750400.0,
            None,
            || true
        )
        .unwrap_err()
        .code,
        "cancelled"
    );
    assert!(used.is_empty());
}

#[test]
fn stopped_upload_is_attention_even_with_a_known_remote_video() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    ws.add(Job {
        source_url: source(0).url,
        youtube_id: "REMOTE00001".into(),
        state: JobState::Paused,
        stage: Stage::Processing,
        ..Default::default()
    })
    .unwrap();
    assert_eq!(ws.resource_usage().unwrap()[0].state, "attention");
}

#[test]
fn unknown_statistics_have_an_explicit_fallback_reason() {
    let mut candidate = candidate(0);
    candidate.video.view_count = None;
    candidate.metric = None;
    let selected = select(
        &BTreeMap::from([(candidate.video.id.clone(), candidate)]),
        &[(channel(0, 1), 1, 0)],
        &mut BTreeSet::new(),
        "seed",
        timestamp("2026-11-04T00:00:00Z").unwrap(),
        None,
        || false,
    )
    .unwrap();
    assert_eq!(selected[0].reason, "播放统计未知 · 按原始发布时间排序");
}

#[test]
fn audit_poster_checkpoint_survives_crash_before_worker_finish() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let plan = batch(1, 1);
    running(&ws, &plan);
    let job = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    let cover = ws.folder(&job.id).unwrap().join("cover.jpg");
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    // This is the same durable update made by prepare_resource_assets before download.
    ws.update(&job.id, |job| {
        job.cover_path = cover.to_string_lossy().into();
        job.state = JobState::Running;
        Ok(())
    })
    .unwrap();
    drop(ws);
    let ws = store(dir.path(), true, secrets);
    assert_eq!(
        ws.automation_batch().unwrap().unwrap().state,
        AutomationState::Paused
    );
    ws.mutate_automation(&plan.id, |batch| {
        batch.state = AutomationState::Running;
        Ok(())
    })
    .unwrap();
    let resumed = ws.automation_job(&plan.id, &plan.members[0].id);
    assert!(
        resumed.is_ok(),
        "internally written poster must resume after crash, actual {resumed:?}"
    );
}

#[test]
fn audit_restart_preserves_unverified_upload_as_unknown_until_channel_readback() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    ws.set_resource_clock(now()).unwrap();
    let job = ws
        .add(Job {
            channel_id: "channel-0".into(),
            ..Default::default()
        })
        .unwrap();
    ws.update(&job.id, |job| {
        job.youtube_id = "REMOTE00001".into();
        job.stage = Stage::Uploaded;
        job.state = JobState::Running;
        Ok(())
    })
    .unwrap();
    let before = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(before[0].uploaded, 0);
    assert_eq!(before[0].unknown, 1);
    drop(ws);
    let recovered = store(dir.path(), true, secrets);
    recovered.set_resource_clock(now()).unwrap();
    let after = recovered.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(
        after[0].uploaded, 0,
        "no channel readback happened, unknown must not become confirmed"
    );
    assert_eq!(after[0].unknown, 1);
}

#[test]
fn poster_checkpoint_rolls_back_approval_when_job_write_fails() {
    let dir = tempfile::tempdir().unwrap();
    let ws = store(dir.path(), false, Arc::new(Secrets::default()));
    let plan = batch(1, 1);
    running(&ws, &plan);
    let job = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    let original = ws.automation_batch().unwrap().unwrap();
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER fail_job_update BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT,'synthetic checkpoint failure'); END;").unwrap();
    assert!(
        ws.update(&job.id, |job| {
            job.cover_path = "synthetic-cover.jpg".into();
            job.state = JobState::Running;
            Ok(())
        })
        .is_err()
    );
    let saved = ws.automation_batch().unwrap().unwrap();
    assert_eq!(saved.revision, original.revision);
    assert_eq!(
        saved.members[0].job_fingerprint,
        original.members[0].job_fingerprint
    );
    assert!(ws.get(&job.id).unwrap().cover_path.is_empty());
}

#[test]
fn cover_checkpoint_cannot_approve_a_user_import_or_changed_title() {
    for import in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let ws = store(dir.path(), false, Arc::new(Secrets::default()));
        let plan = batch(1, 1);
        running(&ws, &plan);
        let job = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
        let fingerprint = ws.automation_batch().unwrap().unwrap().members[0]
            .job_fingerprint
            .clone();
        ws.update(&job.id, |job| {
            job.cover_path = "cover-imported.jpg".into();
            if import {
                job.state = JobState::Paused;
                job.reviewed = false;
            } else {
                job.state = JobState::Running;
                job.title = "用户另行修改的标题".into();
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(
            ws.automation_batch().unwrap().unwrap().members[0].job_fingerprint,
            fingerprint
        );
        assert!(ws.automation_job(&plan.id, &plan.members[0].id).is_err());
    }
}

#[test]
fn restart_keeps_confirmed_and_unverified_counts_distinct_then_records_once() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let at = timestamp("2026-11-04T00:00:00Z").unwrap();
    ws.set_resource_clock(at).unwrap();
    let confirmed = ws
        .add(Job {
            channel_id: "channel-0".into(),
            youtube_id: "REMOTE00001".into(),
            ..Default::default()
        })
        .unwrap();
    ws.record_uploaded(&confirmed).unwrap();
    let pending = ws
        .add(Job {
            channel_id: "channel-0".into(),
            youtube_id: "REMOTE00002".into(),
            ..Default::default()
        })
        .unwrap();
    drop(ws);
    let ws = store(dir.path(), true, secrets.clone());
    ws.set_resource_clock(at).unwrap();
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(
        (counts[0].uploaded, counts[0].unknown, counts[0].remaining),
        (1, 1, 1)
    );
    ws.record_uploaded(&pending).unwrap();
    ws.record_uploaded(&pending).unwrap();
    drop(ws);
    let ws = store(dir.path(), true, secrets);
    ws.set_resource_clock(at).unwrap();
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(
        (counts[0].uploaded, counts[0].unknown, counts[0].remaining),
        (2, 0, 1)
    );
}

#[test]
fn schema_four_upload_ids_require_a_baseline_even_with_local_uploaded_history() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let at = timestamp("2026-11-04T00:00:00Z").unwrap();
    ws.add(Job {
        channel_id: "channel-0".into(),
        youtube_id: "REMOTE00001".into(),
        history: vec![HistoryEntry {
            at,
            stage: Stage::Uploaded,
            state: JobState::Running,
            message: "传输完成，尚未核验".into(),
        }],
        ..Default::default()
    })
    .unwrap();
    drop(ws);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE publication_requests; DROP TABLE publication_drafts; DROP TABLE publication_profiles; DROP TABLE job_process; DROP TABLE generated_media; DROP TABLE automation_settings;DROP TABLE automation_batches;DROP TABLE IF EXISTS download_staging; DROP TABLE IF EXISTS retired_cover_receipts; DROP TABLE resource_claims;DROP TABLE upload_ledger;DROP TABLE automation_baselines;DROP TABLE automation_cursors;PRAGMA user_version=4;").unwrap();
    drop(db);
    let ws = store(dir.path(), true, secrets);
    ws.set_resource_clock(at).unwrap();
    let counts = ws.automation_daily(&[channel(0, 3)]).unwrap();
    assert_eq!(
        (counts[0].uploaded, counts[0].unknown, counts[0].remaining),
        (0, 1, 2)
    );
}

#[test]
fn schema_five_reload_preserves_legacy_approval_session_and_existing_files() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let ws = store(dir.path(), false, secrets.clone());
    let plan = batch(1, 1);
    running(&ws, &plan);
    let job = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    let folder = ws.folder(&job.id).unwrap();
    let video = folder.join("video.mp4");
    let cover = folder.join("cover.jpg");
    std::fs::write(&video, b"legacy video bytes").unwrap();
    std::fs::write(&cover, b"legacy cover bytes").unwrap();
    ws.update(&job.id, |job| {
        job.state = JobState::Running;
        job.video_path = video.to_string_lossy().into();
        job.cover_path = cover.to_string_lossy().into();
        Ok(())
    })
    .unwrap();
    ws.set_secret(
        &format!("upload_{}", job.id),
        Some(&UploadSession {
            url: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=legacy".into(),
            ..Default::default()
        }),
    )
    .unwrap();
    let original_fingerprint = ws.automation_batch().unwrap().unwrap().members[0]
        .job_fingerprint
        .clone();
    let vault_before = secrets.read().unwrap();
    drop(ws);
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    let body: String = db
        .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))
        .unwrap();
    let mut body: serde_json::Value = serde_json::from_str(&body).unwrap();
    let fields = body.as_object_mut().unwrap();
    for key in ["publication", "publication_required", "hashtags"] {
        fields.remove(key);
    }
    db.execute(
        "UPDATE jobs SET body=?1 WHERE id=?2",
        rusqlite::params![body.to_string(), job.id],
    )
    .unwrap();
    let body: String = db
        .query_row(
            "SELECT body FROM automation_batches WHERE id=?1",
            [&plan.id],
            |r| r.get(0),
        )
        .unwrap();
    let mut body: serde_json::Value = serde_json::from_str(&body).unwrap();
    body.as_object_mut().unwrap().remove("publication_version");
    for member in body["members"].as_array_mut().unwrap() {
        member.as_object_mut().unwrap().remove("publication");
        member.as_object_mut().unwrap().remove("publication_genre");
    }
    db.execute(
        "UPDATE automation_batches SET body=?1 WHERE id=?2",
        rusqlite::params![body.to_string(), plan.id],
    )
    .unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE publication_requests; DROP TABLE publication_drafts; DROP TABLE publication_profiles; DROP TABLE job_process; DROP TABLE generated_media; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=5;").unwrap();
    drop(db);
    let ws = store(dir.path(), true, secrets.clone());
    assert_eq!(secrets.read().unwrap(), vault_before);
    let restored = ws.automation_batch().unwrap().unwrap();
    assert_eq!(restored.state, AutomationState::Paused);
    assert_eq!(restored.members[0].job_fingerprint, original_fingerprint);
    assert!(restored.publication_version.is_none());
    ws.mutate_automation(&plan.id, |batch| {
        batch.state = AutomationState::Running;
        Ok(())
    })
    .unwrap();
    let resumed = ws.automation_job(&plan.id, &plan.members[0].id).unwrap();
    assert_eq!(resumed.id, job.id);
    assert_eq!(resumed.title, source(0).title);
    assert_eq!(resumed.description, source(0).description);
    assert_eq!(resumed.channel_id, "channel-0");
    assert_eq!(resumed.google_account_id, "account-0");
    assert!(resumed.publication.is_none());
    assert_eq!(
        ws.secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap()
            .unwrap()
            .url,
        "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=legacy"
    );
    ws.update(&job.id, |job| {
        job.state = JobState::Done;
        job.stage = Stage::Complete;
        job.cover_uploaded = true;
        job.youtube_id = "REMOTE00001".into();
        job.actual_visibility = Some(job.visibility);
        Ok(())
    })
    .unwrap();
    ws.clean_due_media(now() + 100000.0, &std::sync::atomic::AtomicBool::new(false))
        .unwrap();
    assert_eq!(std::fs::read(video).unwrap(), b"legacy video bytes");
    assert_eq!(std::fs::read(cover).unwrap(), b"legacy cover bytes");
    assert_eq!(
        ws.process_details(&job.id).unwrap().cleanup.unwrap().state,
        crate::publisher::process::CleanupState::Retained
    );
    assert!(std::fs::read_dir(dir.path()).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
}
