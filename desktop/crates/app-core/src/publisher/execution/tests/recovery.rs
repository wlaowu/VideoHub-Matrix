use super::*;

struct RecoveryGateway {
    chunks: AtomicUsize,
    statuses: AtomicUsize,
    fail_until: usize,
    code: &'static str,
}
fn reply(status: u16, body: Value) -> GoogleReply {
    GoogleReply {
        status,
        body,
        range: String::new(),
        location: String::new(),
    }
}
impl GoogleGateway for RecoveryGateway {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        Ok(None)
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        panic!("no authorization")
    }
    fn open_browser(&self, _: &str) -> Result<()> {
        panic!("no browser")
    }
    fn token(&self, _: &str, _: &BTreeMap<String, String>, _: &AtomicBool) -> Result<GoogleReply> {
        panic!("valid synthetic token")
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        panic!("no revoke")
    }
    fn perform(
        &self,
        _: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
    ) -> Result<GoogleReply> {
        match operation {
            GoogleOperation::ChannelsMine { .. } => Ok(reply(
                200,
                json!({"items":[{"id":"UC-one","snippet":{"title":"test"}}]}),
            )),
            GoogleOperation::UploadStatus { url, size } => {
                assert_eq!(
                    url,
                    "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=synthetic"
                );
                assert_eq!(size, 10);
                let n = self.statuses.fetch_add(1, Ordering::SeqCst);
                let mut result = reply(308, Value::Null);
                result.range = if n == 0 { "bytes=0-1" } else { "bytes=0-3" }.into();
                Ok(result)
            }
            GoogleOperation::UploadChunk { offset, bytes, .. } => {
                let n = self.chunks.fetch_add(1, Ordering::SeqCst);
                assert_eq!(offset, if n == 0 { 2 } else { 4 });
                assert_eq!(bytes, b"0123456789"[offset as usize..]);
                assert_eq!(self.statuses.load(Ordering::SeqCst), n + 1);
                if n < self.fail_until {
                    if self.code == "cancelled" {
                        stop.store(true, Ordering::SeqCst);
                    }
                    return Err(Error::business(self.code, "synthetic failure"));
                }
                Ok(reply(200, json!({"id":"AAAAAAAAAAA"})))
            }
            GoogleOperation::Videos {
                details: VideoDetails::Processing,
                ids,
            } => Ok(reply(
                200,
                json!({"items":[{"id":ids[0],"snippet":{"channelId":"UC-one"},"processingDetails":{"processingStatus":"succeeded"}}]}),
            )),
            GoogleOperation::Thumbnail { .. } | GoogleOperation::Publish { .. } => {
                Ok(reply(200, json!({})))
            }
            GoogleOperation::Videos {
                details: VideoDetails::Visibility,
                ..
            } => {
                if self.code == "pause_after_visibility" {
                    stop.store(true, Ordering::SeqCst);
                }
                Ok(reply(
                    200,
                    json!({"items":[{"status":{"privacyStatus":"public"}}]}),
                ))
            }
            _ => panic!("recovery must never create another upload"),
        }
    }
}
fn setup(
    fail_until: usize,
    code: &'static str,
) -> (
    tempfile::TempDir,
    Arc<Workspace>,
    Execution,
    Arc<RecoveryGateway>,
    String,
) {
    let (dir, store, media, _, original) = fixture();
    store
        .set_secret(
            "google_client",
            Some(
                &validate_google_client("synthetic.apps.googleusercontent.com", "synthetic-secret")
                    .unwrap(),
            ),
        )
        .unwrap();
    let token = GoogleToken {
        access_token: "synthetic".into(),
        refresh_token: "synthetic".into(),
        expires_at: now() + 3600.0,
        expires_in: 3600,
        scope: String::new(),
        token_type: "Bearer".into(),
    };
    let account = GooglePool::new(&store)
        .register(
            &token,
            vec![Channel {
                id: "UC-one".into(),
                name: "test".into(),
                ..Default::default()
            }],
            "",
        )
        .unwrap();
    let video = dir.path().join("test.mp4");
    std::fs::write(&video, b"0123456789").unwrap();
    let cover = dir.path().join("cover.jpg");
    std::fs::write(&cover, b"cover").unwrap();
    let job = store
        .add(Job {
            state: JobState::Running,
            stage: Stage::Uploading,
            google_account_id: account.clone(),
            channel_id: "UC-one".into(),
            title: "synthetic".into(),
            description: "synthetic".into(),
            video_path: video.to_string_lossy().into(),
            cover_path: cover.to_string_lossy().into(),
            visibility: Visibility::Public,
            audience: Audience::General,
            rights: true,
            reviewed: true,
            ..Default::default()
        })
        .unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&UploadSession {
                url: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=synthetic"
                    .into(),
                google_account_id: Some(account),
                channel_id: Some("UC-one".into()),
                ..Default::default()
            }),
        )
        .unwrap();
    let gateway = Arc::new(RecoveryGateway {
        chunks: AtomicUsize::new(0),
        statuses: AtomicUsize::new(0),
        fail_until,
        code,
    });
    let execution = Execution::new(
        store.clone(),
        Arc::new(Google::new(store.clone(), gateway.clone())),
        media,
        original.ai.clone(),
    );
    (dir, store, execution, gateway, job.id)
}
#[test]
fn automatic_recovery_queries_original_session_and_uses_new_server_offset_before_finishing() {
    let (_dir, store, execution, gateway, id) = setup(1, "network_error");
    let mut retries = 0;
    assert!(
        execution
            .upload_with_recovery(&id, &AtomicBool::new(false), &mut retries)
            .unwrap()
    );
    assert_eq!(retries, 1);
    assert_eq!(gateway.chunks.load(Ordering::SeqCst), 2);
    let job = store.get(&id).unwrap();
    assert_eq!(job.actual_visibility, Some(Visibility::Public));
    assert!(job.cover_uploaded);
}
#[test]
fn connection_recovery_continues_after_two_failures_without_creating_another_upload() {
    let (_dir, store, execution, gateway, id) = setup(3, "network_error");
    let mut retries = 0;
    assert!(
        execution
            .upload_with_recovery(&id, &AtomicBool::new(false), &mut retries)
            .unwrap()
    );
    assert_eq!(retries, 3);
    assert_eq!(gateway.chunks.load(Ordering::SeqCst), 4);
    assert_eq!(gateway.statuses.load(Ordering::SeqCst), 4);
    assert_eq!(
        store.process_details(&id).unwrap().transfer.unwrap().retry,
        3
    );
    assert_eq!(
        store.get(&id).unwrap().actual_visibility,
        Some(Visibility::Public)
    );
}
#[test]
fn quota_and_user_pause_do_not_retry() {
    for code in ["quotaExceeded", "invalid_grant", "cancelled"] {
        let (_dir, _, execution, gateway, id) = setup(10, code);
        let mut retries = 0;
        assert_eq!(
            execution
                .upload_with_recovery(&id, &AtomicBool::new(false), &mut retries)
                .unwrap_err()
                .code,
            code
        );
        assert_eq!(retries, 0);
        assert_eq!(gateway.chunks.load(Ordering::SeqCst), 1);
    }
}

#[test]
fn repeated_upload_recovery_can_be_paused_during_backoff_with_its_session_retained() {
    let (_dir, store, execution, gateway, id) = setup(usize::MAX, "network_error");
    let stop = Arc::new(AtomicBool::new(false));
    let waiting_stop = stop.clone();
    let execution = Arc::new(execution);
    let watching = execution.clone();
    let waiting_store = store.clone();
    let waiting_id = id.clone();
    let waiter = std::thread::spawn(move || {
        let started = Instant::now();
        let mut observed = None;
        while started.elapsed() < Duration::from_secs(5) {
            if waiting_store
                .process_details(&waiting_id)
                .unwrap()
                .transfer
                .is_some_and(|metrics| metrics.retry > 0)
            {
                observed = watching.current_wait(None).unwrap();
                if observed.is_some() {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        waiting_stop.store(true, Ordering::SeqCst);
        observed
    });
    let mut retries = 0;
    let error = execution
        .upload_with_recovery(&id, &stop, &mut retries)
        .unwrap_err();
    let wait = waiter.join().unwrap().expect("live upload backoff");
    assert_eq!(
        wait.stage,
        crate::publisher::automation::RecoveryStage::Upload
    );
    assert_eq!(wait.affected, 1);
    assert!((1..=5).contains(&wait.seconds_left));
    assert!(execution.current_wait(None).unwrap().is_none());
    assert_eq!(error.code, "cancelled");
    assert_eq!(retries, 1);
    assert_eq!(gateway.chunks.load(Ordering::SeqCst), 1);
    assert!(
        store
            .secret::<UploadSession>(&format!("upload_{id}"))
            .unwrap()
            .is_some()
    );
}

#[test]
fn unlimited_recovery_backoff_is_bounded_respects_retry_after_and_handles_large_counts() {
    for (retry, seconds) in [(1, 5), (2, 15), (3, 30), (4, 60), (100, 60), (u32::MAX, 60)] {
        assert_eq!(
            upload_recovery_delay(retry, None),
            Duration::from_secs(seconds)
        );
    }
    assert_eq!(
        upload_recovery_delay(1, Some(Duration::from_secs(120))),
        Duration::from_secs(120)
    );
    assert_eq!(
        interruptible_wait(&AtomicBool::new(true), Duration::MAX)
            .unwrap_err()
            .code,
        "cancelled"
    );
}

#[test]
fn upload_repair_late_pause_does_not_demote_verified_task() {
    let (_dir, store, execution, gateway, id) = setup(0, "pause_after_visibility");
    let stop = AtomicBool::new(false);
    execution.execute(&id, Action::Upload, &stop).unwrap();
    assert!(stop.load(Ordering::SeqCst));
    let job = store.get(&id).unwrap();
    assert_eq!(job.state, JobState::Done);
    assert_eq!(job.stage, Stage::Complete);
    assert_eq!(gateway.chunks.load(Ordering::SeqCst), 1);
    assert!(store.process_details(&id).unwrap().cleanup.is_some());
}
