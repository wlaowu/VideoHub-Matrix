use super::*;
use crate::publisher::{Stage, Visibility};
use std::sync::atomic::AtomicBool;

#[derive(Default)]
struct Secrets(Mutex<Vec<u8>>);
impl SecretStorage for Secrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = value.to_vec();
        Ok(())
    }
}
fn workspace(root: &Path) -> Workspace {
    Workspace::open(
        root,
        &root.join("output"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap()
}
fn generated(ws: &Workspace) -> (String, PathBuf, PathBuf) {
    let job = ws.add(Job::default()).unwrap();
    let folder = ws.folder(&job.id).unwrap();
    let video = folder.join("video.mp4");
    let cover = folder.join("cover.jpg");
    fs::write(&video, b"synthetic generated video").unwrap();
    fs::write(&cover, b"synthetic cover").unwrap();
    ws.update(&job.id, |job| {
        job.state = JobState::Running;
        job.stage = Stage::Download;
        job.video_path = video.to_string_lossy().into();
        job.cover_path = cover.to_string_lossy().into();
        Ok(())
    })
    .unwrap();
    ws.register_generated_video(&job.id, &video, &AtomicBool::new(false))
        .unwrap();
    (job.id, video, cover)
}
fn complete(ws: &Workspace, id: &str) -> f64 {
    ws.update(id, |job| {
        job.state = JobState::Done;
        job.stage = Stage::Complete;
        job.cover_uploaded = true;
        job.youtube_id = "AAAAAAAAAAA".into();
        job.actual_visibility = Some(Visibility::Public);
        job.visibility = Visibility::Public;
        Ok(())
    })
    .unwrap();
    ws.process_details(id)
        .unwrap()
        .cleanup
        .unwrap()
        .due_at
        .unwrap()
}

#[test]
fn after_move_failure_preserves_task_ownership_and_deletion_lists_only_its_partials() {
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let url = "https://www.youtube.com/watch?v=ABCDEFGHIJK";
    let job = ws
        .add(Job {
            source_url: url.into(),
            state: JobState::Running,
            stage: Stage::Download,
            ..Default::default()
        })
        .unwrap();
    let outside = ws.folder(&job.id).unwrap().join("video.mp4");
    fs::write(&outside, b"preexisting loose video").unwrap();
    let source = crate::publisher::source_url(url).unwrap();
    let staging = ws.download_staging(&job.id, &source).unwrap();
    let final_video = staging.join("video.mp4");
    fs::write(
        &final_video,
        b"already moved, but the result JSON did not arrive",
    )
    .unwrap();
    for file in [
        "video.f137.mp4.part",
        "video.mp4.ytdl",
        "something.else.part",
    ] {
        fs::write(staging.join(file), b"partial").unwrap();
    }
    drop(ws);

    let ws = workspace(dir.path());
    ws.update(&job.id, |j| {
        j.state = JobState::Running;
        Ok(())
    })
    .unwrap();
    assert_eq!(ws.download_staging(&job.id, &source).unwrap(), staging);
    let mut result = crate::publisher::DownloadedVideo {
        path: outside.clone(),
        created_by_download: false,
        source_metadata: None,
        title: String::new(),
        description: String::new(),
        width: None,
        height: None,
        duration: None,
    };
    let stop = AtomicBool::new(false);
    ws.register_download_result(&job.id, &staging, &result, &stop)
        .unwrap();
    assert!(
        !ws.lock()
            .unwrap()
            .connection
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM generated_media WHERE job_id=?1)",
                [&job.id],
                |r| r.get::<_, bool>(0)
            )
            .unwrap()
    );
    result.path = final_video.clone();
    ws.register_download_result(&job.id, &staging, &result, &stop)
        .unwrap();
    ws.update(&job.id, |j| {
        j.video_path = crate::publisher::compatibility::stored_path(&final_video);
        Ok(())
    })
    .unwrap();
    let due = complete(&ws, &job.id);
    ws.clean_due_media(due - 1.0, &stop).unwrap();
    assert!(final_video.is_file());
    ws.clean_due_media(due, &stop).unwrap();
    assert!(!final_video.exists());
    let preview = ws.deletion_preview(std::slice::from_ref(&job.id)).unwrap();
    assert_eq!(
        preview
            .files
            .iter()
            .filter(|file| file.path.ends_with(".part") || file.path.ends_with(".ytdl"))
            .count(),
        2
    );
    assert!(
        preview
            .files
            .iter()
            .all(|file| !file.path.ends_with("something.else.part"))
    );
    ws.delete_jobs(&[job.id], &preview.token, true).unwrap();
    assert!(!staging.join("video.f137.mp4.part").exists());
    assert!(!staging.join("video.mp4.ytdl").exists());
    assert!(staging.join("something.else.part").is_file());
    assert!(outside.is_file());
}

#[test]
fn verified_publication_cleans_only_registered_video_after_twenty_four_hours_and_reopens() {
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let (id, video, cover) = generated(&ws);
    ws.remember_source("channel", "BBBBBBBBBBB", "AAAAAAAAAAA")
        .unwrap();
    let before = now();
    let due = complete(&ws, &id);
    assert!(due >= before + 86400.0);
    ws.clean_due_media(due - 1.0, &AtomicBool::new(false))
        .unwrap();
    assert!(video.is_file());
    drop(ws);
    let ws = workspace(dir.path());
    ws.clean_due_media(due, &AtomicBool::new(false)).unwrap();
    assert!(!video.exists());
    assert!(cover.is_file());
    assert_eq!(ws.get(&id).unwrap().youtube_id, "AAAAAAAAAAA");
    assert_eq!(
        ws.lock()
            .unwrap()
            .connection
            .query_row("SELECT count(*) FROM published_sources", [], |row| row
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        ws.process_details(&id).unwrap().cleanup.unwrap().state,
        CleanupState::Cleaned
    );
    ws.clean_due_media(due + 60.0, &AtomicBool::new(false))
        .unwrap();
}

#[test]
fn paused_failed_and_unverified_tasks_never_start_cleanup_countdown() {
    for state in [
        JobState::Paused,
        JobState::Error,
        JobState::Waiting,
        JobState::Done,
    ] {
        let dir = tempfile::tempdir().unwrap();
        let ws = workspace(dir.path());
        let (id, video, _) = generated(&ws);
        ws.update(&id, |job| {
            job.state = state;
            job.stage = Stage::Processing;
            job.youtube_id = "AAAAAAAAAAA".into();
            Ok(())
        })
        .unwrap();
        ws.clean_due_media(now() + 100000.0, &AtomicBool::new(false))
            .unwrap();
        assert!(video.is_file());
        assert!(ws.process_details(&id).unwrap().cleanup.is_none());
    }
}

#[test]
fn imported_original_and_changed_download_are_retained() {
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let original = dir.path().join("original.mp4");
    fs::write(&original, b"owned by user").unwrap();
    let imported = ws
        .add(Job {
            video_path: original.to_string_lossy().into(),
            ..Default::default()
        })
        .unwrap();
    ws.update(&imported.id, |job| {
        job.state = JobState::Done;
        job.stage = Stage::Complete;
        job.cover_uploaded = true;
        job.youtube_id = "AAAAAAAAAAA".into();
        job.actual_visibility = Some(job.visibility);
        Ok(())
    })
    .unwrap();
    let (id, video, _) = generated(&ws);
    let due = complete(&ws, &id);
    fs::write(&video, b"replaced by user").unwrap();
    ws.clean_due_media(due + 1.0, &AtomicBool::new(false))
        .unwrap();
    assert!(original.is_file());
    assert!(video.is_file());
    for id in [&imported.id, &id] {
        assert_eq!(
            ws.process_details(id).unwrap().cleanup.unwrap().state,
            CleanupState::Retained
        );
    }
}

#[test]
fn another_task_reference_cancel_and_interrupted_delete_are_safe() {
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let (id, video, _) = generated(&ws);
    let due = complete(&ws, &id);
    ws.clean_due_media(due, &AtomicBool::new(true)).unwrap();
    assert!(video.is_file());
    let other = ws
        .add(Job {
            source_url: "https://www.youtube.com/watch?v=BBBBBBBBBBB".into(),
            video_path: video.to_string_lossy().into(),
            ..Default::default()
        })
        .unwrap();
    assert_ne!(id, other.id);
    ws.clean_due_media(due, &AtomicBool::new(false)).unwrap();
    assert!(video.is_file());
    assert_eq!(ws.get(&other.id).unwrap().state, JobState::Draft);
    assert_eq!(
        ws.process_details(&id).unwrap().cleanup.unwrap().state,
        CleanupState::Retained
    );
    let (second, second_video, _) = generated(&ws);
    let due = complete(&ws, &second);
    fs::remove_file(&second_video).unwrap();
    ws.clean_due_media(due, &AtomicBool::new(false)).unwrap();
    assert_eq!(
        ws.process_details(&second).unwrap().cleanup.unwrap().state,
        CleanupState::Cleaned
    );
}

#[test]
fn schema_five_upgrade_preserves_job_bytes_and_creates_restore_backup() {
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let id = ws.add(Job::default()).unwrap().id;
    drop(ws);
    let db = Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE IF EXISTS generated_files; DROP TABLE job_process; DROP TABLE generated_media; DROP TABLE IF EXISTS publication_requests; DROP TABLE IF EXISTS publication_drafts; DROP TABLE IF EXISTS publication_profiles; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=5;").unwrap();
    let before: String = db
        .query_row("SELECT body FROM jobs WHERE id=?1", [&id], |row| row.get(0))
        .unwrap();
    let ws = workspace(dir.path());
    let after: String = ws
        .lock()
        .unwrap()
        .connection
        .query_row("SELECT body FROM jobs WHERE id=?1", [&id], |row| row.get(0))
        .unwrap();
    assert_eq!(before, after);
    assert!(ws.process_details(&id).unwrap().steps.is_empty());
    let backup = fs::read_dir(dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|p| {
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with(&format!(
                    "workspace.before-schema{}.",
                    super::super::SCHEMA_VERSION
                ))
        })
        .unwrap();
    let backup =
        Connection::open_with_flags(backup, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(
        backup
            .pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        5
    );
    assert_eq!(
        backup
            .query_row("SELECT body FROM jobs WHERE id=?1", [&id], |row| row
                .get::<_, String>(0))
            .unwrap(),
        before
    );
}

#[test]
fn schema_seven_observation_keeps_legacy_measurement_basis_and_upgrades_with_backup() {
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let job = ws.add(Job::default()).unwrap();
    let mut value = serde_json::to_value(ProcessDetails {
        transfer: Some(TransferMetrics {
            direction: TransferDirection::Upload,
            average_bps: Some(7000.0),
            ..Default::default()
        }),
        ..Default::default()
    })
    .unwrap();
    value["transfer"]
        .as_object_mut()
        .unwrap()
        .remove("measurement_version");
    ws.lock()
        .unwrap()
        .connection
        .execute(
            "INSERT INTO job_process VALUES(?1,?2)",
            params![job.id, serde_json::to_string(&value).unwrap()],
        )
        .unwrap();
    drop(ws);
    let db = Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests; DROP TABLE publisher_billing_state; DROP TABLE publisher_legacy_ai_requests; DROP TABLE IF EXISTS local_video_candidates; DROP TABLE IF EXISTS deleted_jobs; DROP TABLE generated_files").unwrap();
    // Reconstruct the historical two-column cursor table before downgrading.
    db.execute_batch("ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; ").unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.pragma_update(None, "user_version", 7).unwrap();
    let ws = workspace(dir.path());
    let metrics = ws.process_details(&job.id).unwrap().transfer.unwrap();
    assert_eq!(metrics.measurement_version, 1);
    assert_eq!(metrics.average_bps, Some(7000.0));
    assert_eq!(
        ws.lock()
            .unwrap()
            .connection
            .pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        super::super::SCHEMA_VERSION
    );
    assert!(fs::read_dir(dir.path()).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
}

#[test]
fn historical_processing_attempt_is_closed_before_resumed_publication() {
    use crate::publisher::process::StepState;
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let id = ws
        .add(Job {
            state: JobState::Running,
            stage: Stage::Uploaded,
            youtube_id: "AAAAAAAAAAA".into(),
            run_started_at: now() - 1.0,
            ..Default::default()
        })
        .unwrap()
        .id;
    ws.update(&id, |job| {
        job.stage = Stage::Processing;
        Ok(())
    })
    .unwrap();
    ws.update(&id, |job| {
        job.state = JobState::Paused;
        Ok(())
    })
    .unwrap();
    let paused = ws.process_details(&id).unwrap();
    let ended = paused.steps[0].ended_at;
    assert_eq!(paused.steps[0].state, StepState::Paused);
    assert!(ended.is_some());
    ws.update(&id, |job| {
        job.message = "保留历史等待记录".into();
        Ok(())
    })
    .unwrap();
    assert_eq!(ws.process_details(&id).unwrap().steps[0].ended_at, ended);
    ws.update(&id, |job| {
        job.state = JobState::Running;
        job.run_started_at += 10.0;
        Ok(())
    })
    .unwrap();
    ws.update(&id, |job| {
        job.stage = Stage::Publishing;
        Ok(())
    })
    .unwrap();
    let details = ws.process_details(&id).unwrap();
    assert_eq!(details.steps.len(), 2);
    assert_eq!(details.steps[0].state, StepState::Paused);
    assert_eq!(details.steps[1].stage, Stage::Publishing);
    assert_eq!(details.steps[1].state, StepState::Running);
}
#[cfg(windows)]
#[test]
fn cleanup_rejects_replaced_task_junction_and_preserves_outside_files() {
    use std::{os::windows::process::CommandExt, process::Command};
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let (id, video, _) = generated(&ws);
    let due = complete(&ws, &id);
    let folder = video.parent().unwrap();
    let saved = folder.with_extension("retained");
    let outside = dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    let outside_video = outside.join("video.mp4");
    fs::write(&outside_video, b"outside user file").unwrap();
    assert!(folder.starts_with(dir.path().canonicalize().unwrap()));
    assert!(saved.starts_with(dir.path().canonicalize().unwrap()));
    fs::rename(folder, &saved).unwrap();
    let status = Command::new(PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
        .args(["-NoProfile", "-NonInteractive", "-Command", "New-Item -ItemType Junction -Path $env:VP_TEST_LINK -Target $env:VP_TEST_TARGET -ErrorAction Stop | Out-Null"])
        .env("VP_TEST_LINK", folder).env("VP_TEST_TARGET", &outside).creation_flags(0x08000000).status().unwrap();
    assert!(status.success());
    ws.clean_due_media(due, &AtomicBool::new(false)).unwrap();
    assert_eq!(fs::read(&outside_video).unwrap(), b"outside user file");
    assert_eq!(
        ws.process_details(&id).unwrap().cleanup.unwrap().state,
        CleanupState::Retained
    );
    assert!(saved.join("video.mp4").is_file());
    fs::remove_dir(folder).unwrap();
}

#[cfg(windows)]
#[test]
fn locked_video_cleanup_retries_are_bounded_across_reopens() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = tempfile::tempdir().unwrap();
    let ws = workspace(dir.path());
    let (id, video, _) = generated(&ws);
    let due = complete(&ws, &id);
    let locked = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&video)
        .unwrap();
    ws.clean_due_media(due, &AtomicBool::new(false)).unwrap();
    assert_eq!(
        ws.process_details(&id).unwrap().cleanup.unwrap().attempts,
        1
    );
    drop(ws);
    let ws = workspace(dir.path());
    ws.clean_due_media(due + 60.0, &AtomicBool::new(false))
        .unwrap();
    ws.clean_due_media(due + 120.0, &AtomicBool::new(false))
        .unwrap();
    let status = ws.process_details(&id).unwrap().cleanup.unwrap();
    assert_eq!(status.state, CleanupState::Retained);
    assert_eq!(status.attempts, 3);
    drop(locked);
    ws.clean_due_media(due + 180.0, &AtomicBool::new(false))
        .unwrap();
    assert!(video.is_file());
}

#[test]
fn upload_steps_do_not_inherit_generation_deadlines() {
    let dir = tempfile::tempdir().unwrap();
    let store = workspace(dir.path());
    let job = store.add(Job::default()).unwrap();
    let generating = store
        .update(&job.id, |j| {
            j.stage = Stage::Cover;
            j.state = JobState::Running;
            j.stage_started_at = 10.0;
            j.stage_timeout = 600;
            Ok(())
        })
        .unwrap();
    assert_eq!(generating.stage_timeout, 600);
    for stage in [
        Stage::Creating,
        Stage::Uploading,
        Stage::Uploaded,
        Stage::Thumbnail,
        Stage::Publishing,
    ] {
        let before = now();
        let current = store
            .update(&job.id, |j| {
                j.stage = stage;
                Ok(())
            })
            .unwrap();
        assert_eq!(current.stage_timeout, 0, "{stage:?}");
        assert!(current.stage_started_at >= before);
        let started_at = store.get(&job.id).unwrap().stage_started_at;
        let same = store
            .update(&job.id, |j| {
                j.progress += 1.;
                Ok(())
            })
            .unwrap();
        assert_eq!(started_at, same.stage_started_at);
    }
}
