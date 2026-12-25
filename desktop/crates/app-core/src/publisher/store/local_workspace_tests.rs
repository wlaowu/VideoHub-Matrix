use super::*;
use crate::publisher::{Audience, LocalImportRequest, MaterialCatalog, MediaTools, Visibility};
use std::sync::atomic::AtomicBool;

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
fn workspace(root: &Path) -> Workspace {
    Workspace::open(
        &root.join("workspace"),
        &root.join("output"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap()
}
struct Media;
impl MediaTools for Media {
    fn scan(
        &self,
        _: &str,
        _: &crate::publisher::DownloadOptions,
        _: &AtomicBool,
    ) -> Result<serde_json::Value> {
        unreachable!()
    }
    fn download(
        &self,
        _: &str,
        _: &Path,
        _: &crate::publisher::DownloadOptions,
        _: &AtomicBool,
        _: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
        _: &mut dyn FnMut(crate::publisher::DownloadProgress) -> Result<()>,
    ) -> Result<crate::publisher::DownloadedVideo> {
        unreachable!()
    }
    fn reference(
        &self,
        _: &Path,
        _: &Path,
        _: &crate::publisher::DownloadOptions,
        _: &AtomicBool,
    ) -> Result<()> {
        unreachable!()
    }
    fn import_image(&self, _: &Path, _: &Path, _: crate::publisher::ImageKind) -> Result<()> {
        unreachable!()
    }
    fn preview(&self, _: &Path) -> Result<String> {
        unreachable!()
    }
    fn ai_reference(&self, _: &Path) -> Result<Vec<u8>> {
        unreachable!()
    }
    fn save_cover(&self, _: &[u8], _: &Path) -> Result<PathBuf> {
        unreachable!()
    }
    fn save_branding(
        &self,
        _: &[u8],
        _: &Path,
        _: crate::publisher::BrandingImage,
    ) -> Result<PathBuf> {
        unreachable!()
    }
}
fn video(root: &Path, name: &str) -> PathBuf {
    fs::create_dir_all(root).unwrap();
    let path = root.join(name);
    fs::write(&path, b"synthetic video").unwrap();
    path
}
fn discover_ready(store: &Workspace) {
    store
        .discover_local_videos(&Media, &AtomicBool::new(false))
        .unwrap();
    let data = store.lock().unwrap();
    for mut candidate in local_videos::read_candidates(&data.connection).unwrap() {
        candidate.observed_at = now() - 5.0;
        local_videos::write_candidate(&data.connection, &candidate).unwrap();
    }
    drop(data);
    store
        .discover_local_videos(&Media, &AtomicBool::new(false))
        .unwrap();
}
fn delete(store: &Workspace, id: &str, cleanup: bool) -> crate::publisher::DeleteResult {
    let ids = vec![id.into()];
    let preview = store.deletion_preview(&ids).unwrap();
    store.delete_jobs(&ids, &preview.token, cleanup).unwrap()
}

#[test]
fn local_manual_video_can_validate_without_a_publication_profile() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let path = video(&dir.path().join("input"), "成品.mp4");
    let mut job = MaterialCatalog::new(&store)
        .import_videos(&[path])
        .unwrap()
        .remove(0);
    assert_eq!(job.title, "成品");
    assert!(!job.publication_required);
    job.cover_path = video(&dir.path().join("input"), "cover.jpg")
        .to_string_lossy()
        .into_owned();
    job.channel_id = "channel".into();
    job.rights = true;
    job.reviewed = true;
    job.audience = Audience::General;
    crate::publisher::validate_publish(&job).unwrap();
    job.publication_required = true;
    assert!(crate::publisher::validate_publish(&job).is_err());
}

#[test]
fn per_video_metadata_wins_and_shared_metadata_is_not_used_for_multiple_videos() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let a = video(&dir.path().join("input"), "甲.mp4");
    let b = video(&dir.path().join("input"), "乙.mp4");
    fs::write(
        a.with_extension("info.json"),
        r#"{"title":"甲标题","description":"甲简介","duration":12.5}"#,
    )
    .unwrap();
    fs::write(
        a.parent().unwrap().join("source.info.json"),
        r#"{"title":"错误共用标题"}"#,
    )
    .unwrap();
    let jobs = MaterialCatalog::new(&store).import_videos(&[a, b]).unwrap();
    assert_eq!(jobs[0].title, "甲标题");
    assert_eq!(jobs[0].description, "甲简介");
    assert_eq!(jobs[1].title, "乙");
    assert!(jobs[1].facts.is_empty());
}

#[test]
fn legacy_local_mode_is_preserved_until_explicitly_edited_and_links_cannot_bypass_templates() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store
        .add(Job {
            publication_required: true,
            title: "人工标题".into(),
            ..Default::default()
        })
        .unwrap();
    assert!(store.get(&job.id).unwrap().publication_required);
    let edited = store
        .edit(
            &job.id,
            JobEdit {
                publication_required: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(!edited.publication_required);
    assert_eq!(edited.title, "人工标题");
    let linked = store
        .add(Job {
            source_url: "https://www.youtube.com/watch?v=AAAAAAAAAAA".into(),
            publication_required: true,
            ..Default::default()
        })
        .unwrap();
    assert!(
        store
            .edit(
                &linked.id,
                JobEdit {
                    publication_required: Some(false),
                    ..Default::default()
                }
            )
            .is_err()
    );
}

#[test]
fn deletion_keeps_files_by_default_and_retries_are_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let input = video(&dir.path().join("input"), "原视频.mp4");
    let job = MaterialCatalog::new(&store)
        .import_videos(std::slice::from_ref(&input))
        .unwrap()
        .remove(0);
    let generated = store.folder(&job.id).unwrap().join("cover.jpg");
    fs::write(&generated, b"generated").unwrap();
    store
        .register_generated_file(&job.id, &generated, &AtomicBool::new(false))
        .unwrap();
    let ids = vec![job.id.clone()];
    let preview = store.deletion_preview(&ids).unwrap();
    assert_eq!(preview.files.len(), 1);
    let result = store.delete_jobs(&ids, &preview.token, false).unwrap();
    assert_eq!(result.deleted, 1);
    assert!(input.exists());
    assert!(generated.exists());
    assert!(store.get(&job.id).is_err());
    assert!(store.jobs().unwrap().is_empty());
    assert_eq!(
        store
            .delete_jobs(&ids, &preview.token, false)
            .unwrap()
            .deleted,
        1
    );
}

#[test]
fn deletion_rechecks_the_entire_selection_and_changed_tokens_without_partial_removal() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let a = store.add(Job::default()).unwrap();
    let b = store.add(Job::default()).unwrap();
    let ids = vec![a.id.clone(), b.id.clone()];
    let preview = store.deletion_preview(&ids).unwrap();
    for state in [JobState::Queued, JobState::Running, JobState::Waiting] {
        store
            .update(&b.id, |j| {
                j.state = state;
                Ok(())
            })
            .unwrap();
        assert!(store.delete_jobs(&ids, &preview.token, false).is_err());
        assert!(store.get(&a.id).is_ok());
    }
    store
        .update(&b.id, |j| {
            j.state = JobState::Paused;
            Ok(())
        })
        .unwrap();
    assert_eq!(
        store
            .delete_jobs(&ids, &preview.token, false)
            .unwrap_err()
            .code,
        "delete_changed"
    );
    assert_eq!(store.jobs().unwrap().len(), 2);
}

#[test]
fn upload_sessions_and_unverified_remote_ids_prevent_deletion() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store.add(Job::default()).unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&serde_json::json!({"creating":true})),
        )
        .unwrap();
    assert_eq!(
        store
            .deletion_preview(std::slice::from_ref(&job.id))
            .unwrap_err()
            .code,
        "delete_locked"
    );
    let other = store
        .add(Job {
            youtube_id: "BBBBBBBBBBB".into(),
            state: JobState::Paused,
            ..Default::default()
        })
        .unwrap();
    assert!(store.deletion_preview(&[other.id]).is_err());
}

#[test]
fn published_deletion_keeps_source_claim_and_upload_ledger() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let url = "https://www.youtube.com/watch?v=AAAAAAAAAAA";
    let job = store
        .add(Job {
            source_url: url.into(),
            channel_id: "channel".into(),
            youtube_id: "BBBBBBBBBBB".into(),
            state: JobState::Done,
            ..Default::default()
        })
        .unwrap();
    store
        .lock()
        .unwrap()
        .connection
        .execute(
            "INSERT INTO upload_ledger VALUES('BBBBBBBBBBB',?1,'channel','2026-11-04',123)",
            [&job.id],
        )
        .unwrap();
    store
        .remember_source("channel", "AAAAAAAAAAA", "BBBBBBBBBBB")
        .unwrap();
    delete(&store, &job.id, false);
    assert_eq!(
        store
            .add(Job {
                source_url: url.into(),
                ..Default::default()
            })
            .unwrap_err()
            .code,
        "source_deleted"
    );
    assert_eq!(
        store.published_sources("channel").unwrap()["AAAAAAAAAAA"],
        "BBBBBBBBBBB"
    );
    assert_eq!(
        store
            .lock()
            .unwrap()
            .connection
            .query_row("SELECT count(*) FROM upload_ledger", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert!(
        store.resource_usage().unwrap()[0]
            .message
            .contains("已删除")
    );
    assert_eq!(store.resource_usage().unwrap()[0].state, "deleted");
}

#[test]
fn cleanup_only_removes_registered_unchanged_unshared_files() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let original = video(&dir.path().join("input"), "original.mp4");
    let job = MaterialCatalog::new(&store)
        .import_videos(std::slice::from_ref(&original))
        .unwrap()
        .remove(0);
    let folder = store.folder(&job.id).unwrap();
    let generated = folder.join("generated.jpg");
    fs::write(&generated, b"created").unwrap();
    let unknown = folder.join("user.txt");
    fs::write(&unknown, b"user").unwrap();
    store
        .register_generated_file(&job.id, &generated, &AtomicBool::new(false))
        .unwrap();
    let result = delete(&store, &job.id, true);
    assert!(!generated.exists());
    assert!(unknown.exists());
    assert!(original.exists());
    assert_eq!(result.records[0].files[0].state, "cleaned");

    let job = store.add(Job::default()).unwrap();
    let changed = store.folder(&job.id).unwrap().join("changed.jpg");
    fs::write(&changed, b"old").unwrap();
    store
        .register_generated_file(&job.id, &changed, &AtomicBool::new(false))
        .unwrap();
    fs::write(&changed, b"user replacement").unwrap();
    assert_eq!(
        delete(&store, &job.id, true).records[0].files[0].state,
        "retained"
    );
    assert!(changed.exists());

    let job = store.add(Job::default()).unwrap();
    let shared = store.folder(&job.id).unwrap().join("shared.jpg");
    fs::write(&shared, b"shared").unwrap();
    store
        .register_generated_file(&job.id, &shared, &AtomicBool::new(false))
        .unwrap();
    store
        .add(Job {
            cover_path: shared.to_string_lossy().into_owned(),
            state: JobState::Done,
            ..Default::default()
        })
        .unwrap();
    assert!(
        store
            .deletion_preview(std::slice::from_ref(&job.id))
            .unwrap()
            .files
            .is_empty()
    );
    delete(&store, &job.id, true);
    assert!(shared.exists());
}

#[test]
fn discovery_waits_for_stability_ignores_subdirectories_and_imports_idempotently() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let input = dir.path().join("input");
    video(&input, "one.mp4");
    video(&input.join("sub"), "nested.mp4");
    store.set_local_video_directory(&input).unwrap();
    store
        .discover_local_videos(&Media, &AtomicBool::new(false))
        .unwrap();
    let inbox = store.local_video_inbox().unwrap();
    assert_eq!(inbox.candidates.len(), 1);
    assert!(!inbox.candidates[0].ready);
    discover_ready(&store);
    let candidate = store.local_video_inbox().unwrap().candidates.remove(0);
    assert!(candidate.ready);
    let request = LocalImportRequest {
        ids: vec![candidate.id],
        channel_id: String::new(),
        reimport: false,
    };
    let first = store.import_local_candidates(&request, &Media).unwrap();
    let again = store.import_local_candidates(&request, &Media).unwrap();
    assert_eq!(first[0].id, again[0].id);
    assert_eq!(store.jobs().unwrap().len(), 1);
}

#[test]
fn ignored_and_deleted_files_need_explicit_reimport_and_survive_restart() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let input = dir.path().join("input");
    video(&input, "one.mp4");
    store.set_local_video_directory(&input).unwrap();
    discover_ready(&store);
    let candidate = store.local_video_inbox().unwrap().candidates.remove(0);
    store
        .ignore_local_videos(std::slice::from_ref(&candidate.id))
        .unwrap();
    let mut request = LocalImportRequest {
        ids: vec![candidate.id.clone()],
        channel_id: String::new(),
        reimport: false,
    };
    assert!(store.import_local_candidates(&request, &Media).is_err());
    request.reimport = true;
    let first = store
        .import_local_candidates(&request, &Media)
        .unwrap()
        .remove(0);
    delete(&store, &first.id, false);
    drop(store);
    let store = workspace(dir.path());
    discover_ready(&store);
    assert_eq!(
        store.local_video_inbox().unwrap().candidates[0].state,
        "deleted"
    );
    request.reimport = false;
    assert!(store.import_local_candidates(&request, &Media).is_err());
    request.reimport = true;
    let second = store
        .import_local_candidates(&request, &Media)
        .unwrap()
        .remove(0);
    assert_ne!(first.id, second.id);
}

#[test]
fn changed_files_and_disconnected_directories_keep_records_and_can_be_retried() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let input = dir.path().join("input");
    let path = video(&input, "one.mp4");
    store.set_local_video_directory(&input).unwrap();
    discover_ready(&store);
    let candidate = store.local_video_inbox().unwrap().candidates.remove(0);
    fs::write(&path, b"replacement video with different length").unwrap();
    assert!(
        store
            .import_local_candidates(
                &LocalImportRequest {
                    ids: vec![candidate.id.clone()],
                    channel_id: String::new(),
                    reimport: false
                },
                &Media
            )
            .is_err()
    );
    fs::rename(&input, dir.path().join("offline")).unwrap();
    assert!(
        store
            .discover_local_videos(&Media, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(
        store.local_video_inbox().unwrap().candidates[0].id,
        candidate.id
    );
    fs::rename(dir.path().join("offline"), &input).unwrap();
    discover_ready(&store);
    fs::remove_file(path).unwrap();
    store
        .discover_local_videos(&Media, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        store.local_video_inbox().unwrap().candidates[0].state,
        "missing"
    );
}

#[test]
fn input_and_output_directory_overlap_is_rejected_in_both_directions() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let output = dir.path().join("output");
    fs::create_dir_all(output.join("sub")).unwrap();
    assert!(store.set_local_video_directory(&output).is_err());
    assert!(
        store
            .set_local_video_directory(&output.join("sub"))
            .is_err()
    );
    assert!(store.set_local_video_directory(dir.path()).is_err());
    assert!(store.settings().unwrap().local_video_dir.is_empty());
}

#[test]
fn schema_eight_migration_preserves_job_bytes_and_has_a_verified_backup() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store
        .add(Job {
            title: "旧任务".into(),
            publication_required: true,
            visibility: Visibility::Private,
            ..Default::default()
        })
        .unwrap();
    let db = &store.lock().unwrap().connection;
    let before: String = db
        .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))
        .unwrap();
    crate::publisher::store::legacy_claims_fixture(db);
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE local_video_candidates; DROP TABLE deleted_jobs; DROP TABLE generated_files; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=8").unwrap();
    let reopened = workspace(dir.path());
    let data = reopened.lock().unwrap();
    let after: String = data
        .connection
        .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after);
    assert_eq!(
        data.connection
            .pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
            .unwrap(),
        SCHEMA_VERSION
    );
    assert!(
        fs::read_dir(dir.path().join("workspace"))
            .unwrap()
            .any(|e| e
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("workspace.before-schema24."))
    );
}

#[test]
fn active_automation_batch_blocks_deletion_and_terminal_history_marks_deleted() {
    use crate::publisher::automation::*;
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store.add(Job::default()).unwrap();
    let mut batch = AutomationBatch {
        theater: Default::default(),
        selection_config: None,
        pipeline: None,
        manual_retry: None,
        id: new_id(),
        request_id: String::new(),
        revision: 1,
        digest: String::new(),
        state: AutomationState::Paused,
        created_at: now(),
        expires_at: now() + 1800.0,
        algorithm: 1,
        publication_version: None,
        seed: String::new(),
        scope: String::new(),
        blocked_accounts: Default::default(),
        message: String::new(),
        requested: 1,
        warnings: Vec::new(),
        members: vec![AutomationMember {
            upload_recovery: None,
            selection: None,
            id: new_id(),
            target: AutomationChannel {
                theater: Default::default(),
                selection_override: None,
                account_id: "account".into(),
                channel_id: "channel".into(),
                application_id: String::new(),
                account_label: String::new(),
                channel_name: String::new(),
                target: 1,
                genre: None,
                visibility: Visibility::Private,
                audience: Audience::General,
            },
            resource: ResourceSnapshot {
                theater: Default::default(),
                id: "AAAAAAAAAAA".into(),
                url: "https://www.youtube.com/watch?v=AAAAAAAAAAA".into(),
                title: "synthetic".into(),
                description: String::new(),
                thumbnail: String::new(),
                published_at: String::new(),
                fetched_at: String::new(),
            },
            lane: String::new(),
            reason: String::new(),
            job_id: Some(job.id.clone()),
            state: MemberState::Pending,
            message: String::new(),
            cursor_advanced: false,
            job_fingerprint: None,
            publication: None,
            publication_genre: None,
            publication_confirmed: false,
        }],
    };
    store
        .lock()
        .unwrap()
        .connection
        .execute(
            "INSERT INTO automation_batches VALUES(?1,?2)",
            params![batch.id, serde_json::to_string(&batch).unwrap()],
        )
        .unwrap();
    assert_eq!(
        store
            .deletion_preview(std::slice::from_ref(&job.id))
            .unwrap_err()
            .code,
        "delete_locked"
    );
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&serde_json::json!({"creating":true})),
        )
        .unwrap();
    assert_eq!(
        store
            .retained_upload_deletion_preview(std::slice::from_ref(&job.id))
            .unwrap_err()
            .code,
        "delete_locked"
    );
    store
        .set_secret::<serde_json::Value>(&format!("upload_{}", job.id), None)
        .unwrap();
    batch.state = AutomationState::Ended;
    store
        .lock()
        .unwrap()
        .connection
        .execute(
            "UPDATE automation_batches SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&batch).unwrap(), batch.id],
        )
        .unwrap();
    delete(&store, &job.id, false);
    assert!(
        store.automation_batches().unwrap()[0].members[0]
            .message
            .contains("已删除")
    );
}

#[test]
fn concurrent_manual_and_directory_imports_share_one_task() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(workspace(dir.path()));
    let input = dir.path().join("input");
    let path = video(&input, "one.mp4");
    store.set_local_video_directory(&input).unwrap();
    discover_ready(&store);
    let candidate = store.local_video_inbox().unwrap().candidates.remove(0);
    let request = LocalImportRequest {
        ids: vec![candidate.id],
        channel_id: String::new(),
        reimport: false,
    };
    std::thread::scope(|scope| {
        let directory = scope.spawn(|| {
            store
                .import_local_candidates(&request, &Media)
                .unwrap()
                .remove(0)
        });
        let manual = scope.spawn(|| {
            MaterialCatalog::new(&store)
                .import_videos(&[path])
                .unwrap()
                .remove(0)
        });
        assert_eq!(directory.join().unwrap().id, manual.join().unwrap().id);
    });
    assert_eq!(store.jobs().unwrap().len(), 1);
}

#[test]
fn concurrent_discovery_has_one_candidate_and_manual_import_reconciles_ignored_state() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(workspace(dir.path()));
    let input = dir.path().join("input");
    let path = video(&input, "one.mp4");
    store.set_local_video_directory(&input).unwrap();
    std::thread::scope(|scope| {
        let a = scope.spawn(|| {
            store
                .discover_local_videos(&Media, &AtomicBool::new(false))
                .unwrap()
        });
        let b = scope.spawn(|| {
            store
                .discover_local_videos(&Media, &AtomicBool::new(false))
                .unwrap()
        });
        a.join().unwrap();
        b.join().unwrap();
    });
    assert_eq!(store.local_video_inbox().unwrap().candidates.len(), 1);
    discover_ready(&store);
    let candidate = store.local_video_inbox().unwrap().candidates.remove(0);
    store
        .ignore_local_videos(std::slice::from_ref(&candidate.id))
        .unwrap();
    let job = MaterialCatalog::new(&store)
        .import_videos(&[path])
        .unwrap()
        .remove(0);
    store
        .discover_local_videos(&Media, &AtomicBool::new(false))
        .unwrap();
    let candidate = store.local_video_inbox().unwrap().candidates.remove(0);
    assert_eq!(candidate.state, "imported");
    assert_eq!(candidate.job_id, Some(job.id));
}

#[test]
fn changing_directory_before_creation_rejects_the_old_candidates() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let input = dir.path().join("input");
    let path = video(&input, "one.mp4");
    store.set_local_video_directory(&input).unwrap();
    let previous = store.settings().unwrap().local_video_dir;
    let job =
        crate::publisher::materials::local_video_job(&path, &store.settings().unwrap()).unwrap();
    let other = dir.path().join("other");
    fs::create_dir(&other).unwrap();
    store.set_local_video_directory(&other).unwrap();
    assert_eq!(
        store
            .add_local_video(job, Some(&previous))
            .unwrap_err()
            .code,
        "candidate_changed"
    );
    assert!(store.jobs().unwrap().is_empty());
}

#[test]
fn manual_import_deleted_before_the_next_scan_keeps_the_discovery_marker() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let input = dir.path().join("input");
    let path = video(&input, "one.mp4");
    store.set_local_video_directory(&input).unwrap();
    discover_ready(&store);
    let job = MaterialCatalog::new(&store)
        .import_videos(&[path])
        .unwrap()
        .remove(0);
    assert!(
        store.local_video_inbox().unwrap().candidates[0]
            .job_id
            .is_none()
    );
    delete(&store, &job.id, false);
    store
        .discover_local_videos(&Media, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        store.local_video_inbox().unwrap().candidates[0].state,
        "deleted"
    );
}

#[test]
fn cleanup_rechecks_references_created_after_the_preview() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store.add(Job::default()).unwrap();
    let path = store.folder(&job.id).unwrap().join("shared.jpg");
    fs::write(&path, b"owned").unwrap();
    store
        .register_generated_file(&job.id, &path, &AtomicBool::new(false))
        .unwrap();
    let ids = vec![job.id.clone()];
    let preview = store.deletion_preview(&ids).unwrap();
    store
        .add(Job {
            cover_path: path.to_string_lossy().into_owned(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(
        store
            .delete_jobs(&ids, &preview.token, true)
            .unwrap_err()
            .code,
        "delete_changed"
    );
    assert!(path.exists());
    assert!(store.get(&job.id).is_ok());
}

#[cfg(windows)]
#[test]
fn failed_cleanup_is_durable_and_retries_after_reopen_without_touching_originals() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store.add(Job::default()).unwrap();
    let path = store.folder(&job.id).unwrap().join("cover.jpg");
    fs::write(&path, b"owned").unwrap();
    store
        .register_generated_file(&job.id, &path, &AtomicBool::new(false))
        .unwrap();
    let locked = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    let result = delete(&store, &job.id, true);
    assert_eq!(result.records[0].files[0].state, "failed");
    assert!(path.exists());
    drop(locked);
    drop(store);
    let store = workspace(dir.path());
    assert_eq!(
        store.retry_deleted_cleanup(&job.id).unwrap().files[0].state,
        "cleaned"
    );
    assert!(!path.exists());
}
