use super::*;
use crate::native::{
    ai::AiHttp,
    google::GoogleHttp,
    media::NativeMedia,
    process::{self, ProcessRequest},
};
use std::{
    fs,
    os::windows::fs::OpenOptionsExt,
    sync::atomic::AtomicBool,
    thread,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{ImageKind, LocalImportRequest};

fn open(root: &Path) -> PublisherDesktop {
    let account_root = root.join("account");
    let account = DesktopAccount::open(
        &account_root,
        Arc::new(DpapiVault::new(
            account_root.join("session"),
            "synthetic-local-workspace-account",
        )),
        Arc::new(super::legacy_tests::LocalAccount),
    )
    .unwrap();
    if account.status().unwrap().has_saved_session {
        account.refresh().unwrap();
    } else {
        account
            .login("test@example.test", "synthetic-password")
            .unwrap();
    }
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(VaultFactory {
            root: account_root,
            youtube: false,
        }),
        root.join("output"),
        Arc::new(NativeMedia::open().unwrap()),
        Arc::new(AiHttp),
        Arc::new(GoogleHttp),
        Arc::new(AiHttp),
    );
    desktop.platform_refresh().unwrap();
    desktop
}

fn request(id: &str, reimport: bool) -> LocalImportRequest {
    LocalImportRequest {
        ids: vec![id.into()],
        channel_id: String::new(),
        reimport,
    }
}

#[test]
fn retained_upload_local_deletion_uses_real_dpapi_and_survives_desktop_restart() {
    use videobuddy_youtube_core::publisher::{JobState, SecretStorage, Stage};
    let root = tempfile::tempdir().unwrap();
    let desktop = open(root.path());
    let job = desktop
        .add_link("https://www.youtube.com/watch?v=AAAAAAAAAAA")
        .unwrap();
    let snapshot = desktop.snapshot().unwrap();
    assert!(
        snapshot
            .workspace_features
            .contains(&"retained_upload_deletion_v1")
    );
    let workspace = root
        .path()
        .join("account/profiles")
        .join(snapshot.account.profile_key.unwrap());
    let account_root = root.path().join("account");
    let account = DesktopAccount::open(
        &account_root,
        Arc::new(DpapiVault::new(
            account_root.join("session"),
            "synthetic-local-workspace-account",
        )),
        Arc::new(super::legacy_tests::LocalAccount),
    )
    .unwrap();
    account.refresh().unwrap();
    let vault = Arc::new(DpapiVault::new(
        workspace.join("secure"),
        "VideoPublisherDesktop.Workspace.v1",
    ));
    let store = account
        .open_workspace(&root.path().join("output"), vault.clone())
        .unwrap();
    store
        .update(&job.id, |saved| {
            saved.state = JobState::Error;
            saved.stage = Stage::Uploaded;
            saved.youtube_id = "ABCDEFGHIJK".into();
            saved.google_account_id = "disconnected-original-account".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&serde_json::json!({"creating":true})),
        )
        .unwrap();
    drop(store);
    let ids = vec![job.id.clone()];
    assert!(desktop.deletion_preview(ids.clone()).is_err());
    let preview = desktop
        .retained_upload_deletion_preview(ids.clone())
        .unwrap();
    desktop
        .delete_jobs_retaining_upload(ids.clone(), preview.token.clone())
        .unwrap();
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    // Core checks the DPAPI-sealed evidence by decrypting it before committing.
    // The original encrypted checkpoint remains available after local deletion too.
    let original: serde_json::Value = serde_json::from_slice(&vault.read().unwrap()).unwrap();
    assert_eq!(original[format!("upload_{}", job.id)]["creating"], true);
    drop(desktop);
    let reopened = open(root.path());
    assert!(reopened.snapshot().unwrap().jobs.is_empty());
    assert_eq!(
        reopened
            .delete_jobs_retaining_upload(ids, preview.token)
            .unwrap()
            .deleted,
        1
    );
    assert_eq!(
        reopened
            .add_link("https://www.youtube.com/watch?v=AAAAAAAAAAA")
            .unwrap_err()
            .code,
        "source_deleted"
    );
}

fn rename_directory(from: &Path, to: &Path) {
    // The discovery worker briefly opens media without delete sharing on Windows.
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match fs::rename(from, to) {
            Ok(()) => return,
            Err(error)
                if matches!(error.raw_os_error(), Some(5 | 32)) && Instant::now() < deadline =>
            {
                thread::sleep(Duration::from_millis(50));
            }
            Err(error) => panic!("native test directory rename failed: {error}"),
        }
    }
}

#[test]
fn real_windows_directory_import_delete_cleanup_and_encrypted_reopen() {
    let temporary = tempfile::tempdir().unwrap();
    let root = temporary.path();
    let input = root.join("本地视频");
    fs::create_dir(&input).unwrap();
    let a = input.join("甲.mp4");
    let b = input.join("乙.mp4");
    let ffmpeg = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tools/cache/ffmpeg-7.1.exe");
    process::run(
        ProcessRequest {
            program: ffmpeg,
            arguments: vec![
                "-nostdin".into(),
                "-v".into(),
                "error".into(),
                "-f".into(),
                "lavfi".into(),
                "-i".into(),
                "color=c=blue:s=160x90:r=1".into(),
                "-t".into(),
                "1".into(),
                "-c:v".into(),
                "libx264".into(),
                a.clone().into_os_string(),
            ],
            directory: root.into(),
            timeout: Some(Duration::from_secs(30)),
        },
        &AtomicBool::new(false),
        |_| Ok(()),
    )
    .unwrap();
    fs::copy(&a, &b).unwrap();
    let original_video = fs::read(&a).unwrap();
    fs::write(
        a.with_extension("info.json"),
        r#"{"description":"甲专属简介"}"#,
    )
    .unwrap();
    fs::write(
        input.join("source.info.json"),
        r#"{"description":"不得串用的共用资料"}"#,
    )
    .unwrap();
    fs::write(input.join("未就绪.mp4"), b"incomplete synthetic media").unwrap();
    fs::create_dir(input.join("子目录")).unwrap();
    fs::copy(&a, input.join("子目录/忽略.mp4")).unwrap();

    let desktop = open(root);
    desktop
        .choose_local_video_directory(|| Ok(Some(input.clone())))
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    let inbox = loop {
        let inbox = desktop.local_video_inbox(true).unwrap();
        if inbox.candidates.iter().filter(|c| c.ready).count() == 2 {
            break inbox;
        }
        assert!(
            Instant::now() < deadline,
            "native video readiness timed out"
        );
        thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(inbox.candidates.len(), 3);
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    let ca = inbox
        .candidates
        .iter()
        .find(|c| c.name == "甲.mp4")
        .unwrap();
    let cb = inbox
        .candidates
        .iter()
        .find(|c| c.name == "乙.mp4")
        .unwrap();
    let (manual, directory) = thread::scope(|scope| {
        let manual = scope.spawn(|| desktop.import_videos(|| Ok(vec![a.clone()])).unwrap());
        let directory = scope.spawn(|| {
            desktop
                .import_local_candidates(request(&ca.id, false))
                .unwrap()
        });
        (manual.join().unwrap(), directory.join().unwrap())
    });
    let ja = &manual[0];
    assert_eq!(directory[0].id, ja.id);
    assert!(!ja.publication_required);
    assert_eq!(ja.description, "甲专属简介");
    desktop.ignore_local_videos(vec![cb.id.clone()]).unwrap();
    assert!(
        desktop
            .import_local_candidates(request(&cb.id, false))
            .is_err()
    );
    let jb = desktop
        .import_local_candidates(request(&cb.id, true))
        .unwrap()
        .remove(0);
    assert_eq!(jb.title, "乙");
    assert!(jb.description.is_empty());
    assert_eq!(desktop.snapshot().unwrap().jobs.len(), 2);

    let original_image = root.join("用户原图.png");
    image::RgbImage::from_pixel(160, 90, image::Rgb([10, 20, 30]))
        .save(&original_image)
        .unwrap();
    let image_bytes = fs::read(&original_image).unwrap();
    let with_cover = desktop
        .choose_image(&ja.id, ImageKind::Cover, || {
            Ok(Some(original_image.clone()))
        })
        .unwrap()
        .unwrap();
    let preview = desktop.deletion_preview(vec![jb.id.clone()]).unwrap();
    desktop
        .delete_jobs(preview.ids, preview.token, false)
        .unwrap();
    assert_eq!(fs::read(&b).unwrap(), original_video);
    assert!(Path::new(&with_cover.cover_path).exists());

    // A real Windows handle permits hashing but denies deletion until it is released.
    let held_cover = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&with_cover.cover_path)
        .unwrap();
    let preview = desktop.deletion_preview(vec![ja.id.clone()]).unwrap();
    assert_eq!(preview.files.len(), 1);
    let deleted = desktop
        .delete_jobs(preview.ids.clone(), preview.token.clone(), true)
        .unwrap();
    assert_eq!(deleted.records[0].files[0].state, "failed");
    assert_eq!(desktop.deleted_jobs().unwrap().len(), 2);
    desktop
        .delete_jobs(preview.ids, preview.token, true)
        .unwrap();
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    drop(desktop);

    let reopened = open(root);
    assert!(reopened.snapshot().unwrap().jobs.is_empty());
    let records = reopened.deleted_jobs().unwrap();
    let record = records.iter().find(|r| r.id == ja.id).unwrap();
    assert_eq!(record.files[0].state, "failed");
    drop(held_cover);
    let retried = reopened.retry_deleted_cleanup(&ja.id).unwrap();
    assert_eq!(retried.files[0].state, "cleaned");
    assert!(!Path::new(&with_cover.cover_path).exists());
    assert_eq!(fs::read(&a).unwrap(), original_video);
    assert_eq!(fs::read(&original_image).unwrap(), image_bytes);

    let disconnected = root.join("离线目录");
    rename_directory(&input, &disconnected);
    assert!(reopened.local_video_inbox(true).is_err());
    let offline = reopened.local_video_inbox(false).unwrap();
    assert_eq!(offline.directory, inbox.directory);
    assert_eq!(offline.candidates.len(), 3);
    rename_directory(&disconnected, &input);
    let restored = reopened.local_video_inbox(true).unwrap();
    assert_eq!(
        restored
            .candidates
            .iter()
            .find(|c| c.id == ca.id)
            .unwrap()
            .state,
        "deleted"
    );
    let reimported = reopened
        .import_local_candidates(request(&ca.id, true))
        .unwrap();
    assert_ne!(reimported[0].id, ja.id);
    assert!(!reimported[0].publication_required);
    let second = reopened
        .import_local_candidates(request(&cb.id, true))
        .unwrap();
    let ids = vec![reimported[0].id.clone(), second[0].id.clone()];
    let batch = reopened.deletion_preview(ids).unwrap();
    assert_eq!(batch.names.len(), 2);
    assert_eq!(
        reopened
            .delete_jobs(batch.ids, batch.token, false)
            .unwrap()
            .deleted,
        2
    );
    assert!(reopened.snapshot().unwrap().jobs.is_empty());
    assert_eq!(fs::read(&a).unwrap(), original_video);
    assert_eq!(fs::read(&b).unwrap(), original_video);
}

#[test]
fn youtube_publish_commands_reject_stale_sessions_and_legacy_upload_entry_points() {
    use videobuddy_youtube_core::publisher::{
        Action, Audience, AutomationCommand, BatchAction, Job, JobState, Owner, PublicationCommand,
        TaskPublishPreview, VerifiedYouTubeMember, Visibility, Workspace,
    };
    struct Member(String);
    impl YouTubeMembership for Member {
        fn verify(&self) -> Result<VerifiedYouTubeMember> {
            Ok(VerifiedYouTubeMember {
                origin: "https://accounts.example.test".into(),
                member_id: self.0.clone(),
                email: "member@example.test".into(),
                expires_at: "2099-01-01T00:00:00Z".into(),
            })
        }
    }
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("account");
    let output = temp.path().join("out");
    let member = uuid::Uuid::new_v4().to_string();
    let desktop = PublisherState::with_update_gate(
        root.clone(),
        output.clone(),
        None,
        Arc::new(videobuddy_youtube_core::updates::UpdateGate::new(false)),
        Some(Arc::new(Member(member.clone()))),
    )
    .0
    .unwrap();
    let session = desktop.youtube_workspace_login().unwrap();
    let path = root.join("profiles").join(session.profile_key.unwrap());
    let vault = VaultFactory {
        root,
        youtube: true,
    }
    .workspace(&path);
    let store = Workspace::open(
        &path,
        &output,
        Some(Owner {
            origin: "https://accounts.example.test".into(),
            product_id: "youtube-member".into(),
            account_id: member,
        }),
        vault,
        false,
    )
    .unwrap();
    store
        .update_settings(|settings| {
            use videobuddy_youtube_core::publisher::{
                Channel, ChannelTheater, GoogleAccount, GoogleState, Theater,
            };
            let channel = Channel {
                id: "UC-test".into(),
                account_id: "google-test".into(),
                ..Default::default()
            };
            settings.selected_channel.clone_from(&channel.id);
            settings
                .selected_google_account
                .clone_from(&channel.account_id);
            settings.google_accounts.push(GoogleAccount {
                id: channel.account_id.clone(),
                label: "test".into(),
                channels: vec![channel.clone()],
                state: GoogleState::Connected,
                updated_at: 0.0,
            });
            settings.channels.push(channel.clone());
            settings.channel_theater = Some(ChannelTheater {
                channel_id: channel.id,
                theater: Theater::Zh,
            });
            Ok(())
        })
        .unwrap();
    let paused = |action| {
        store
            .add(Job {
                state: JobState::Paused,
                action: Some(action),
                ..Job::default()
            })
            .unwrap()
    };
    let prepare = paused(Action::Prepare);
    let upload = paused(Action::Upload);
    assert!(
        matches!(desktop.preview_task_publish(&upload.id, "previous-session").unwrap(),
        TaskPublishPreview::Blocked { blocker, .. } if blocker.code == "session_changed")
    );
    assert_eq!(
        desktop
            .confirm_task_publish(&[], "previous-session")
            .unwrap_err()
            .code,
        "session_changed"
    );
    for action in [Action::Upload, Action::ResourcePublish] {
        assert_eq!(
            desktop.run_job(&upload.id, action).unwrap_err().code,
            "publish_confirmation_required"
        );
    }
    for action in [BatchAction::Upload, BatchAction::Resume] {
        assert_eq!(
            desktop
                .run_batch(vec![prepare.id.clone(), upload.id.clone()], action)
                .unwrap_err()
                .code,
            "publish_confirmation_required"
        );
    }
    assert_eq!(
        desktop
            .publication_command(PublicationCommand::PublishCleaned {
                job: upload.id.clone(),
                fingerprint: String::new(),
                visibility: Visibility::Private,
                audience: Audience::General,
                rights: true,
            })
            .err()
            .unwrap()
            .code,
        "publish_confirmation_required"
    );
    assert_eq!(
        desktop
            .automation_command(AutomationCommand::PublishOriginal {
                request: uuid::Uuid::new_v4().to_string(),
                scope: session.session_scope.unwrap(),
                resource: "abcdefghijk".into(),
                account: "account".into(),
                channel: "channel".into(),
                visibility: Visibility::Private,
                audience: Audience::General,
                rights: true,
                reviewed: true,
            })
            .err()
            .unwrap()
            .code,
        "publish_confirmation_required"
    );
    assert_eq!(store.get(&prepare.id).unwrap().state, JobState::Paused);
    assert_eq!(store.get(&upload.id).unwrap().state, JobState::Paused);
    assert_eq!(
        desktop
            .choose_local_video_directory(|| panic!("picker opened for 2.0"))
            .err()
            .unwrap()
            .code,
        "resource_library_required"
    );
}
