use super::*;

#[test]
fn publish_preflight_is_read_only_and_stale_sessions_cannot_submit() {
    let (temp, _accounts, adapters, desktop) = desktop_fixture();
    let status = desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let scope = status.session_scope.unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let video = temp.path().join("synthetic.mp4");
    let cover = temp.path().join("synthetic.jpg");
    std::fs::write(&video, b"synthetic").unwrap();
    std::fs::write(&cover, b"synthetic").unwrap();
    let job = store
        .add(Job {
            id: new_id(),
            title: "合成故事".into(),
            channel_id: "UC-synthetic".into(),
            audience: Audience::General,
            rights: true,
            reviewed: true,
            video_path: video.to_string_lossy().into(),
            cover_path: cover.to_string_lossy().into(),
            ..Default::default()
        })
        .unwrap();
    let before = serde_json::to_vec(&store.get(&job.id).unwrap()).unwrap();
    assert!(desktop.publish_preflight(&job.id, &scope).unwrap().ready);
    std::fs::remove_file(&cover).unwrap();
    let check = desktop.publish_preflight(&job.id, &scope).unwrap();
    assert!(!check.ready);
    assert_eq!(check.blocker.unwrap().target, PublishTarget::Content);
    assert_eq!(
        serde_json::to_vec(&store.get(&job.id).unwrap()).unwrap(),
        before
    );
    assert!(!desktop.snapshot().unwrap().background_work.tasks);
    assert!(!adapters.upload_started.load(Ordering::SeqCst));
    assert!(!adapters.download_started.load(Ordering::SeqCst));
    assert!(!adapters.started.load(Ordering::SeqCst));
    assert!(
        desktop
            .run_job_scoped(&job.id, Action::Upload, Some(&scope))
            .is_err()
    );
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Draft);
    desktop.platform_logout().unwrap();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    assert_eq!(
        desktop.publish_preflight(&job.id, &scope).unwrap_err().code,
        "session_changed"
    );
    assert_eq!(
        desktop
            .run_job_scoped(&job.id, Action::Upload, Some(&scope))
            .unwrap_err()
            .code,
        "session_changed"
    );
}
