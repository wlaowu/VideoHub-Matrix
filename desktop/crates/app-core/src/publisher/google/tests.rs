use super::*;
use serde_json::json;
use std::{collections::VecDeque, sync::atomic::Ordering};

use super::super::google_applications::tests::TestStorage as Secrets;
mod upload_reconciliation;

struct ReplyHook {
    name: &'static str,
    change: Box<dyn FnOnce() + Send>,
}
struct Step {
    name: &'static str,
    reply: Result<GoogleReply>,
}
#[derive(Default)]
pub(super) struct Gateway {
    steps: Mutex<VecDeque<Step>>,
    pub(super) calls: Mutex<Vec<(&'static str, String)>>,
    store: Mutex<Option<Arc<Workspace>>>,
    upload_progress: Mutex<VecDeque<(u64, f64)>>,
    pause_after_submission: AtomicBool,
    reply_hook: Mutex<Option<ReplyHook>>,
}
fn reply(status: u16, body: Value) -> GoogleReply {
    GoogleReply {
        status,
        body,
        location: String::new(),
        range: String::new(),
    }
}
fn token(access: &str) -> GoogleToken {
    GoogleToken {
        access_token: access.into(),
        refresh_token: "synthetic-refresh".into(),
        expires_at: now() + 3600.0,
        expires_in: 3600,
        scope: String::new(),
        token_type: "Bearer".into(),
    }
}
impl Gateway {
    pub(super) fn push(&self, name: &'static str, reply: GoogleReply) {
        self.steps.lock().unwrap().push_back(Step {
            name,
            reply: Ok(reply),
        });
    }
    pub(super) fn channels(&self) {
        self.push(
            "channels",
            reply(
                200,
                json!({"items":[{"id":"UC-one","snippet":{"title":"频道一"}}]}),
            ),
        );
    }
    pub(super) fn done(&self) {
        assert!(self.steps.lock().unwrap().is_empty());
    }
}
impl GoogleGateway for Gateway {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        Ok(Some(GoogleClient {
            client_id: "synthetic.apps.googleusercontent.com".into(),
            client_secret: String::new(),
        }))
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        panic!("unexpected callback")
    }
    fn open_browser(&self, _: &str) -> Result<()> {
        panic!("unexpected browser")
    }
    fn token(&self, _: &str, _: &BTreeMap<String, String>, _: &AtomicBool) -> Result<GoogleReply> {
        let step = self.steps.lock().unwrap().pop_front().unwrap();
        assert_eq!(step.name, "token");
        step.reply
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        Ok(false)
    }
    fn perform_with_progress(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
        progress: &mut dyn FnMut(u64, bool) -> Result<()>,
    ) -> Result<GoogleReply> {
        if self.pause_after_submission.load(Ordering::SeqCst)
            && let GoogleOperation::UploadChunk { bytes, .. } = &operation
        {
            progress(bytes.len() as u64, false)?;
            std::thread::sleep(std::time::Duration::from_millis(600));
            progress(bytes.len() as u64, false)?;
        }
        self.perform(connection, operation, stop)
    }
    fn perform(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        let name = match operation {
            GoogleOperation::ChannelsMine { .. } => "channels",
            GoogleOperation::ChannelUploads { .. } => "uploads",
            GoogleOperation::Playlist { page, .. } => {
                if page.is_some() {
                    "playlist-next"
                } else {
                    "playlist"
                }
            }
            GoogleOperation::Videos {
                details: VideoDetails::Inventory,
                ..
            } => "inventory",
            GoogleOperation::CreateUpload { metadata, .. } => {
                assert_eq!(metadata["status"]["privacyStatus"], "private");
                let guard = self.store.lock().unwrap();
                let store = guard.as_ref().unwrap();
                let job = store.jobs().unwrap().remove(0);
                assert!(
                    store
                        .secret::<UploadSession>(&format!("upload_{}", job.id))
                        .unwrap()
                        .unwrap()
                        .creating
                );
                "create"
            }
            GoogleOperation::UploadStatus { size, .. } => {
                assert_eq!(size, 10);
                "status"
            }
            GoogleOperation::UploadChunk { offset, bytes, .. } => {
                let expected = self.upload_progress.lock().unwrap().pop_front();
                let expected_offset = expected.map_or(2, |(offset, _)| offset);
                assert_eq!(offset, expected_offset);
                assert_eq!(bytes, &b"0123456789"[expected_offset as usize..]);
                if let Some((_, progress)) = expected {
                    let store = self.store.lock().unwrap();
                    let job = store.as_ref().unwrap().jobs().unwrap().remove(0);
                    assert!(
                        job.progress_known,
                        "server-confirmed progress must be visible before sending"
                    );
                    assert_eq!(job.progress, progress);
                }
                "chunk"
            }
            GoogleOperation::Videos {
                details: VideoDetails::Processing,
                ..
            } => "processing",
            GoogleOperation::Videos {
                details: VideoDetails::Visibility,
                ..
            } => "visibility",
            GoogleOperation::Videos {
                details: VideoDetails::Recovery,
                ..
            } => "recovery",
            GoogleOperation::Thumbnail { .. } => "thumbnail",
            GoogleOperation::Publish { metadata } => {
                assert_eq!(metadata["status"]["privacyStatus"], "public");
                "publish"
            }
        };
        self.calls
            .lock()
            .unwrap()
            .push((name, connection.token.clone()));
        let step = self
            .steps
            .lock()
            .unwrap()
            .pop_front()
            .expect("unexpected request");
        assert_eq!(name, step.name);
        let mut hook = self.reply_hook.lock().unwrap();
        if hook.as_ref().is_some_and(|hook| hook.name == name) {
            (hook.take().unwrap().change)();
        }
        step.reply
    }
}

#[test]
fn upload_speed_remains_positive_during_short_ack_wait() {
    let (_dir, store, gateway, google, job, account) = fixture();
    saved(
        &store,
        &job,
        UploadSession {
            url: "https://www.googleapis.com/upload/synthetic".into(),
            google_account_id: Some(account),
            channel_id: Some(job.channel_id.clone()),
            ..UploadSession::default()
        },
    );
    gateway.channels();
    let mut status = reply(308, Value::Null);
    status.range = "bytes=0-1".into();
    gateway.push("status", status);
    gateway.pause_after_submission.store(true, Ordering::SeqCst);
    gateway.steps.lock().unwrap().push_back(Step {
        name: "chunk",
        reply: Err(Error::business("network_error", "synthetic interruption")),
    });
    assert_eq!(
        google
            .upload(&job.id, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "network_error"
    );
    let transfer = store.process_details(&job.id).unwrap().transfer.unwrap();
    assert_eq!(transfer.received_bytes.as_deref(), Some("2"));
    assert_eq!(transfer.local_bytes.as_deref(), Some("10"));
    assert!(
        transfer.speed_bps.is_some_and(|speed| speed > 0.0),
        "recent submitted bytes must survive a short acknowledgement wait: {:?}",
        transfer.speed_bps
    );
    gateway.done();
}

#[test]
fn resumed_upload_exposes_server_checkpoint_before_sending_and_after_chunk_ack() {
    for received in [0, 2, 6] {
        let (_dir, store, gateway, google, job, account) = fixture();
        store
            .set_secret(
                &format!("upload_{}", job.id),
                Some(&UploadSession {
                    url: "https://www.googleapis.com/upload/synthetic".into(),
                    google_account_id: Some(account),
                    channel_id: Some(job.channel_id.clone()),
                    ..UploadSession::default()
                }),
            )
            .unwrap();
        gateway.channels();
        let mut status = reply(308, Value::Null);
        if received > 0 {
            status.range = format!("bytes=0-{}", received - 1);
        }
        gateway.push("status", status);
        gateway
            .upload_progress
            .lock()
            .unwrap()
            .push_back((received, received as f64 * 10.0));
        if received == 0 {
            let mut partial = reply(308, Value::Null);
            partial.range = "bytes=0-1".into();
            gateway.push("chunk", partial);
            gateway.upload_progress.lock().unwrap().push_back((2, 20.0));
        }
        gateway.steps.lock().unwrap().push_back(Step {
            name: "chunk",
            reply: Err(Error::business("network_error", "synthetic interruption")),
        });
        assert_eq!(
            google
                .upload(&job.id, &AtomicBool::new(false))
                .unwrap_err()
                .code,
            "network_error"
        );
        let current = store.get(&job.id).unwrap();
        assert!(current.progress_known);
        assert_eq!(current.progress, received.max(2) as f64 * 10.0);
        assert!(current.message.contains("YouTube 已确认"));
        assert!(current.youtube_id.is_empty());
        assert!(!current.cover_uploaded);
        assert!(
            store
                .secret::<UploadSession>(&format!("upload_{}", job.id))
                .unwrap()
                .is_some()
        );
        gateway.done();
    }
}
type GoogleFixture = (
    tempfile::TempDir,
    Arc<Workspace>,
    Arc<Gateway>,
    Google,
    Job,
    String,
);

pub(super) fn fixture() -> GoogleFixture {
    owned_fixture(None)
}

fn youtube_fixture() -> GoogleFixture {
    owned_fixture(Some(Owner {
        origin: "https://accounts.example.invalid".into(),
        product_id: "youtube-member".into(),
        account_id: uuid::Uuid::new_v4().to_string(),
    }))
}

fn owned_fixture(owner: Option<Owner>) -> GoogleFixture {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(
        Workspace::open(
            dir.path(),
            &dir.path().join("out"),
            owner,
            Arc::new(Secrets::default()),
            false,
        )
        .unwrap(),
    );
    store
        .set_secret(
            "google_client",
            Some(
                &validate_google_client("synthetic.apps.googleusercontent.com", "synthetic-secret")
                    .unwrap(),
            ),
        )
        .unwrap();
    let account = GooglePool::new(&store)
        .register(
            &token("first-access"),
            vec![Channel {
                id: "UC-one".into(),
                name: "频道一".into(),
                ..Channel::default()
            }],
            "",
        )
        .unwrap();
    if store
        .owner()
        .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
    {
        store
            .update_settings(|s| {
                s.channel_theater = Some(crate::publisher::ChannelTheater {
                    channel_id: "UC-one".into(),
                    theater: crate::publisher::Theater::Zh,
                });
                Ok(())
            })
            .unwrap();
    }
    let video = dir.path().join("synthetic.mp4");
    std::fs::write(&video, b"0123456789").unwrap();
    let cover = dir.path().join("synthetic.jpg");
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let job = store
        .add(Job {
            channel_id: "UC-one".into(),
            google_account_id: account.clone(),
            title: "合成标题".into(),
            description: "简介".into(),
            rights: true,
            reviewed: true,
            visibility: Visibility::Public,
            audience: Audience::General,
            video_path: video.to_string_lossy().into(),
            cover_path: cover.to_string_lossy().into(),
            ..Job::default()
        })
        .unwrap();
    let gateway = Arc::new(Gateway::default());
    *gateway.store.lock().unwrap() = Some(store.clone());
    let google = Google::new(store.clone(), gateway.clone());
    (dir, store, gateway, google, job, account)
}
fn processing(state: &str) -> GoogleReply {
    reply(
        200,
        json!({"items":[{"id":"ABCDEFGHIJK","snippet":{"channelId":"UC-one"},"processingDetails":{"processingStatus":state}}]}),
    )
}

#[test]
fn pending_youtube_processing_does_not_hold_completed_upload() {
    let (_dir, store, gateway, google, job, _) = fixture();
    gateway.channels();
    let mut created = reply(200, Value::Null);
    created.location = "https://www.googleapis.com/upload/synthetic".into();
    gateway.push("create", created);
    let mut status = reply(308, Value::Null);
    status.range = "bytes=0-1".into();
    gateway.push("status", status);
    gateway.push("chunk", reply(200, json!({"id":"ABCDEFGHIJK"})));
    gateway.push("processing", processing("processing"));
    gateway.push("thumbnail", reply(200, json!({})));
    gateway.channels();
    gateway.push("publish", reply(200, json!({})));
    gateway.push(
        "visibility",
        reply(
            200,
            json!({"items":[{"status":{"privacyStatus":"public"}}]}),
        ),
    );
    assert!(google.upload(&job.id, &AtomicBool::new(false)).unwrap());
    let current = store.get(&job.id).unwrap();
    assert!(current.cover_uploaded);
    assert_eq!(current.stage, Stage::Complete);
    assert_eq!(current.actual_visibility, Some(Visibility::Public));
    assert!(
        store
            .secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap()
            .is_none()
    );
    gateway.done();
}
fn saved(store: &Workspace, job: &Job, session: UploadSession) {
    store
        .set_secret(&format!("upload_{}", job.id), Some(&session))
        .unwrap();
}
#[test]
fn upload_private_first_server_offset_checkpoints_then_final_readback() {
    let (_dir, store, gateway, google, job, _) = fixture();
    let second = GooglePool::new(&store)
        .register(
            &token("second-access"),
            vec![Channel {
                id: "UC-two".into(),
                name: "频道二".into(),
                ..Default::default()
            }],
            "",
        )
        .unwrap();
    GooglePool::new(&store).select("UC-two", &second).unwrap();
    assert_eq!(store.settings().unwrap().selected_google_account, second);
    gateway.channels();
    let mut created = reply(200, Value::Null);
    created.location = "https://www.googleapis.com/upload/synthetic".into();
    gateway.push("create", created);
    let mut status = reply(308, Value::Null);
    status.range = "bytes=0-1".into();
    gateway.push("status", status);
    gateway.push("chunk", reply(200, json!({"id":"ABCDEFGHIJK"})));
    gateway.push("processing", processing("processing"));
    gateway.push("thumbnail", reply(200, json!({})));
    gateway.channels();
    gateway.push("publish", reply(200, json!({})));
    gateway.push(
        "visibility",
        reply(
            200,
            json!({"items":[{"status":{"privacyStatus":"public"}}]}),
        ),
    );
    assert!(google.upload(&job.id, &AtomicBool::new(false)).unwrap());
    assert_eq!(store.get(&job.id).unwrap().stage, Stage::Complete);
    assert!(
        store
            .secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap()
            .is_none()
    );
    gateway.done();
    assert!(
        gateway
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|(_, access)| access == "first-access")
    );
}
#[test]
fn uploaded_video_recovers_late_details_without_resending_or_republishing() {
    let (_dir, store, gateway, google, job, _) = fixture();
    gateway.channels();
    let mut created = reply(200, Value::Null);
    created.location = "https://www.googleapis.com/upload/synthetic".into();
    gateway.push("create", created);
    let mut status = reply(308, Value::Null);
    status.range = "bytes=0-1".into();
    gateway.push("status", status);
    gateway.push("chunk", reply(200, json!({"id":"ABCDEFGHIJK"})));
    gateway.push("processing", reply(200, json!({"items":[]})));
    gateway.push(
        "processing",
        reply(200, json!({"items":[{"id":"ABCDEFGHIJK"}]})),
    );
    gateway.push("processing", processing("succeeded"));
    gateway.push("thumbnail", reply(200, json!({})));
    gateway.channels();
    gateway.push("publish", reply(200, json!({})));
    gateway.push(
        "visibility",
        reply(
            200,
            json!({"items":[{"status":{"privacyStatus":"public"}}]}),
        ),
    );
    assert!(google.upload(&job.id, &AtomicBool::new(false)).unwrap());
    let current = store.get(&job.id).unwrap();
    assert_eq!(current.youtube_id, "ABCDEFGHIJK");
    assert_eq!(current.stage, Stage::Complete);
    gateway.done();
}

#[test]
fn uploaded_video_stops_readback_on_pause_mismatch_or_http_error() {
    for (pause, response) in [
        (true, reply(200, json!({"items":[]}))),
        (false, reply(200, json!({"items":[{"id":"OTHER"}]}))),
        (false, reply(200, json!({"items":[{},{}]}))),
        (
            false,
            reply(
                200,
                json!({"items":[{"id":"ABCDEFGHIJK","snippet":{"channelId":"unrelated"}}]}),
            ),
        ),
        (
            false,
            reply(
                200,
                json!({"items":[{"id":"ABCDEFGHIJK","status":{"uploadStatus":"rejected"}}]}),
            ),
        ),
        (false, reply(403, json!({}))),
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        store
            .update(&job.id, |j| {
                j.youtube_id = "ABCDEFGHIJK".into();
                j.stage = Stage::Uploaded;
                Ok(())
            })
            .unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        if pause {
            let cancel = stop.clone();
            *gateway.reply_hook.lock().unwrap() = Some(ReplyHook {
                name: "processing",
                change: Box::new(move || cancel.store(true, Ordering::SeqCst)),
            });
        }
        gateway.channels();
        gateway.push("processing", response);
        let error = google.upload(&job.id, &stop).unwrap_err();
        if pause {
            assert_eq!(error.code, "cancelled");
        } else {
            assert_ne!(error.code, "youtube_video_pending");
        }
        assert_eq!(store.get(&job.id).unwrap().youtube_id, "ABCDEFGHIJK");
        gateway.done();
    }
}

#[test]
fn late_video_readback_never_publishes_after_the_local_binding_changes() {
    let (_dir, store, gateway, google, job, _) = fixture();
    store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.stage = Stage::Uploaded;
            Ok(())
        })
        .unwrap();
    let changed = store.clone();
    let id = job.id.clone();
    *gateway.reply_hook.lock().unwrap() = Some(ReplyHook {
        name: "processing",
        change: Box::new(move || {
            changed
                .update(&id, |j| {
                    j.youtube_id = "ZYXWVUTSRQP".into();
                    Ok(())
                })
                .unwrap();
        }),
    });
    gateway.channels();
    gateway.push("processing", processing("succeeded"));
    let error = google.upload(&job.id, &AtomicBool::new(false)).unwrap_err();
    assert!(error.message.contains("关联"));
    let current = store.get(&job.id).unwrap();
    assert_eq!(current.youtube_id, "ZYXWVUTSRQP");
    assert!(!current.cover_uploaded && current.actual_visibility.is_none());
    gateway.done();
}

#[test]
fn uploaded_video_missing_metadata_keeps_checkpoint_and_resumes_without_transfer() {
    for body in [
        json!({"items": []}),
        json!({"items": [{"id": "ABCDEFGHIJK"}]}),
    ] {
        let (_dir, store, gateway, google, job, account) = fixture();
        let session = UploadSession {
            url: "https://www.googleapis.com/upload/synthetic".into(),
            google_account_id: Some(account),
            channel_id: Some(job.channel_id.clone()),
            ..UploadSession::default()
        };
        let checkpoint = serde_json::to_value(&session).unwrap();
        saved(&store, &job, session);
        store
            .update(&job.id, |current| {
                current.youtube_id = "ABCDEFGHIJK".into();
                current.stage = Stage::Uploaded;
                Ok(())
            })
            .unwrap();
        gateway.channels();
        for _ in 0..4 {
            gateway.push("processing", reply(200, body.clone()));
        }
        let error = google.upload(&job.id, &AtomicBool::new(false)).unwrap_err();
        assert_eq!(error.code, "youtube_video_pending");
        assert!(!error.message.contains("不属于") && !error.message.contains("不一致"));
        assert_eq!(store.get(&job.id).unwrap().youtube_id, "ABCDEFGHIJK");
        assert!(!store.get(&job.id).unwrap().cover_uploaded);
        assert_eq!(
            serde_json::to_value(
                store
                    .secret::<UploadSession>(&format!("upload_{}", job.id))
                    .unwrap()
                    .unwrap()
            )
            .unwrap(),
            checkpoint
        );
        gateway.done();
        gateway.channels();
        gateway.push("processing", processing("succeeded"));
        gateway.push("thumbnail", reply(200, json!({})));
        gateway.channels();
        gateway.push("publish", reply(200, json!({})));
        gateway.push(
            "visibility",
            reply(
                200,
                json!({"items":[{"status":{"privacyStatus":"public"}}]}),
            ),
        );
        assert!(google.upload(&job.id, &AtomicBool::new(false)).unwrap());
        let current = store.get(&job.id).unwrap();
        assert_eq!(current.youtube_id, "ABCDEFGHIJK");
        assert!(current.cover_uploaded);
        assert_eq!(current.stage, Stage::Complete);
        assert_eq!(current.actual_visibility, Some(Visibility::Public));
        assert!(
            gateway
                .calls
                .lock()
                .unwrap()
                .iter()
                .all(|(operation, _)| { !["create", "chunk", "status"].contains(operation) })
        );
        gateway.done();
    }
}

#[test]
fn uncertain_creation_is_retained_and_known_rejection_clears_only_its_attempt() {
    for status in [500, 403] {
        let (_dir, store, gateway, google, job, _) = fixture();
        gateway.channels();
        gateway.push(
            "create",
            reply(
                status,
                json!({"error":{"errors":[{"reason":"quotaExceeded"}]}}),
            ),
        );
        assert!(google.upload(&job.id, &AtomicBool::new(false)).is_err());
        let session = store
            .secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap();
        assert_eq!(session.is_some(), status == 500);
        if status == 500 {
            gateway.channels();
            assert!(
                google
                    .upload(&job.id, &AtomicBool::new(false))
                    .unwrap_err()
                    .message
                    .contains("不确定")
            );
        }
        gateway.done();
    }
}
#[test]
fn invalid_offset_and_session_identity_cannot_send_chunks_or_new_upload() {
    for range in [
        "bytes=1-2",
        "bytes=0-10",
        "bytes=0-x",
        "bytes=0-18446744073709551615",
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        saved(
            &store,
            &job,
            UploadSession {
                url: "https://www.googleapis.com/upload/synthetic".into(),
                ..UploadSession::default()
            },
        );
        gateway.channels();
        let mut status = reply(308, Value::Null);
        status.range = range.into();
        gateway.push("status", status);
        assert!(google.upload(&job.id, &AtomicBool::new(false)).is_err());
        gateway.done();
    }
    let (_dir, store, gateway, google, job, _) = fixture();
    saved(
        &store,
        &job,
        UploadSession {
            creating: true,
            google_account_id: Some("wrong-account".into()),
            ..UploadSession::default()
        },
    );
    gateway.channels();
    assert!(
        google
            .upload(&job.id, &AtomicBool::new(false))
            .unwrap_err()
            .message
            .contains("账号或频道")
    );
    gateway.done();
}
pub(super) fn recovery(title: &str, visibility: &str) -> GoogleReply {
    reply(
        200,
        json!({"items":[{"id":"ABCDEFGHIJK","snippet":{"channelId":"UC-one","title":title},"status":{"privacyStatus":visibility},"contentDetails":{"duration":"PT1M"}}]}),
    )
}
#[test]
fn recovery_rechecks_private_identity_and_consumes_ticket_before_binding() {
    let (_dir, store, gateway, google, job, _) = fixture();
    saved(
        &store,
        &job,
        UploadSession {
            creating: true,
            ..UploadSession::default()
        },
    );
    gateway.channels();
    gateway.push("recovery", recovery(&job.title, "private"));
    let inspected = google.inspect_recovery(&job.id, "ABCDEFGHIJK").unwrap();
    gateway.channels();
    gateway.push("recovery", recovery(&job.title, "public"));
    assert!(google.bind_recovery(&job.id, &inspected.ticket).is_err());
    assert!(google.bind_recovery(&job.id, &inspected.ticket).is_err());
    assert!(store.get(&job.id).unwrap().youtube_id.is_empty());
    gateway.channels();
    gateway.push("recovery", recovery(&job.title, "private"));
    let inspected = google.inspect_recovery(&job.id, "ABCDEFGHIJK").unwrap();
    gateway.channels();
    gateway.push("recovery", recovery(&job.title, "private"));
    assert_eq!(
        google.bind_recovery(&job.id, &inspected.ticket).unwrap(),
        "ABCDEFGHIJK"
    );
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Paused);
    gateway.done();
}
#[test]
fn reset_requires_manual_confirmation_and_server_expiry_or_restores_existing_video() {
    for status in [308, 500, 410, 200] {
        let (_dir, store, gateway, google, job, _) = fixture();
        saved(
            &store,
            &job,
            UploadSession {
                url: "https://www.googleapis.com/upload/synthetic".into(),
                ..UploadSession::default()
            },
        );
        assert!(google.reset_upload(&job.id, &job.title, false).is_err());
        assert!(google.reset_upload(&job.id, "wrong", true).is_err());
        gateway.channels();
        gateway.push("status", reply(status, json!({"id":"ABCDEFGHIJK"})));
        let result = google.reset_upload(&job.id, &job.title, true);
        assert_eq!(result.is_ok(), matches!(status, 410 | 200));
        let updated = store.get(&job.id).unwrap();
        assert_eq!(updated.youtube_id == "ABCDEFGHIJK", status == 200);
        assert_eq!(
            store
                .secret::<UploadSession>(&format!("upload_{}", job.id))
                .unwrap()
                .is_none(),
            status == 410
        );
        if status == 410 {
            assert!(!updated.reviewed);
        }
        gateway.done();
    }
}

#[test]
fn missing_uploaded_video_releases_local_binding_and_allows_deletion_without_reupload() {
    let (_dir, store, gateway, google, job, account) = fixture();
    saved(
        &store,
        &job,
        UploadSession {
            url: "https://www.googleapis.com/upload/synthetic".into(),
            google_account_id: Some(account),
            channel_id: Some(job.channel_id.clone()),
            ..UploadSession::default()
        },
    );
    let job = store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.stage = Stage::Uploaded;
            j.state = JobState::Error;
            j.error_code = "youtube_video_pending".into();
            j.action = Some(Action::Upload);
            j.stage_started_at = now() - 3600.0;
            Ok(())
        })
        .unwrap();
    assert!(
        store
            .deletion_preview(std::slice::from_ref(&job.id))
            .is_err()
    );
    gateway.channels();
    gateway.push("processing", reply(200, json!({"items":[]})));
    let result = google.reset_upload(&job.id, &job.title, true);
    assert!(
        result.is_ok(),
        "missing remote video needs a confirmed local reset: {result:?}"
    );
    let current = store.get(&job.id).unwrap();
    assert!(current.youtube_id.is_empty());
    assert!(!store.upload_locked(&current).unwrap());
    assert!(!current.reviewed);
    assert_eq!(current.state, JobState::Draft);
    assert_eq!(current.action, None);
    assert_eq!(current.stage_started_at, 0.0);
    assert_eq!(current.video_path, job.video_path);
    assert!(std::path::Path::new(&job.video_path).is_file());
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    let retained: u32 = db
        .query_row(
            "SELECT count(*) FROM upload_ledger WHERE video_id='ABCDEFGHIJK'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        retained, 1,
        "reset must not erase the original upload accounting slot"
    );
    let preview = store
        .deletion_preview(std::slice::from_ref(&job.id))
        .unwrap();
    store
        .delete_jobs(std::slice::from_ref(&job.id), &preview.token, false)
        .unwrap();
    assert!(std::path::Path::new(&job.video_path).is_file());
    assert_eq!(
        gateway
            .calls
            .lock()
            .unwrap()
            .iter()
            .map(|v| v.0)
            .collect::<Vec<_>>(),
        vec!["channels", "processing"]
    );
    gateway.done();
}

#[test]
fn disconnected_upload_can_be_removed_locally_then_account_removed_without_google_calls() {
    for video_id in ["", "ABCDEFGHIJK"] {
        let (_dir, store, gateway, google, job, account) = fixture();
        let job = store
            .update(&job.id, |j| {
                j.youtube_id = video_id.into();
                j.state = JobState::Error;
                j.stage = Stage::Uploaded;
                Ok(())
            })
            .unwrap();
        saved(
            &store,
            &job,
            UploadSession {
                url: "https://www.googleapis.com/upload/synthetic".into(),
                google_account_id: Some(account.clone()),
                channel_id: Some(job.channel_id.clone()),
                ..UploadSession::default()
            },
        );
        google.disconnect(Some(&account), false).unwrap();
        let pool = GooglePool::new(&store);
        assert_eq!(
            pool.remove(&account).unwrap_err().code,
            "google_upload_pending"
        );
        let ids = vec![job.id.clone()];
        assert!(store.deletion_preview(&ids).is_err());
        let preview = store.retained_upload_deletion_preview(&ids).unwrap();
        assert!(store.delete_jobs(&ids, &preview.token, false).is_err());
        let result = store
            .delete_jobs_retaining_upload(&ids, &preview.token)
            .unwrap();
        assert_eq!(result.deleted, 1);
        assert_eq!(
            store
                .delete_jobs_retaining_upload(&ids, &preview.token)
                .unwrap()
                .deleted,
            1
        );
        assert!(store.get(&job.id).is_err());
        assert!(std::path::Path::new(&job.video_path).is_file());
        assert!(
            store
                .secret::<Value>(&format!("upload_{}", job.id))
                .unwrap()
                .is_some()
        );
        pool.remove(&account).unwrap();
        assert!(store.settings().unwrap().google_accounts.is_empty());
        assert!(gateway.calls.lock().unwrap().is_empty());
        let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM retained_uploads WHERE job_id=?1 AND google_account_id=?2 AND channel_id=?3 AND video_id=?4", rusqlite::params![job.id, account, job.channel_id, video_id], |r| r.get::<_, u32>(0)).unwrap(), 1);
    }
}

#[test]
fn uploaded_reset_preserves_checkpoints_when_present_unreadable_or_unauthorized() {
    for response in [
        reply(
            200,
            json!({"items":[{"id":"ABCDEFGHIJK","snippet":{"channelId":"UC-one"}}]}),
        ),
        reply(403, json!({"error":{"message":"synthetic denial"}})),
        reply(503, json!({"error":{"message":"synthetic unavailable"}})),
        reply(200, json!({"items":"invalid"})),
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        saved(
            &store,
            &job,
            UploadSession {
                creating: true,
                ..UploadSession::default()
            },
        );
        let job = store
            .update(&job.id, |j| {
                j.youtube_id = "ABCDEFGHIJK".into();
                j.state = JobState::Error;
                j.stage = Stage::Uploaded;
                Ok(())
            })
            .unwrap();
        assert!(google.reset_upload(&job.id, &job.title, false).is_err());
        assert!(google.reset_upload(&job.id, "wrong title", true).is_err());
        let secret = store
            .secret::<serde_json::Value>(&format!("upload_{}", job.id))
            .unwrap();
        let before = serde_json::to_value(store.get(&job.id).unwrap()).unwrap();
        gateway.channels();
        gateway.push("processing", response);
        assert!(google.reset_upload(&job.id, &job.title, true).is_err());
        assert_eq!(
            serde_json::to_value(store.get(&job.id).unwrap()).unwrap(),
            before
        );
        assert_eq!(
            store
                .secret::<serde_json::Value>(&format!("upload_{}", job.id))
                .unwrap(),
            secret
        );
        gateway.done();
    }
}

#[test]
fn uploaded_reset_rejects_changed_authorized_channel_and_active_jobs() {
    let (_dir, store, gateway, google, job, _) = fixture();
    saved(&store, &job, UploadSession::default());
    store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.state = JobState::Running;
            Ok(())
        })
        .unwrap();
    assert!(google.reset_upload(&job.id, &job.title, true).is_err());
    store
        .update(&job.id, |j| {
            j.state = JobState::Error;
            Ok(())
        })
        .unwrap();
    gateway.push("channels", reply(200, json!({"items":[{"id":"UC-other"}]})));
    assert!(google.reset_upload(&job.id, &job.title, true).is_err());
    assert_eq!(store.get(&job.id).unwrap().youtube_id, "ABCDEFGHIJK");
    assert!(
        store
            .secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap()
            .is_some()
    );
    gateway.done();
}

#[test]
fn publish_validation_keeps_all_confirmations_and_original_unicode_limits() {
    let (_dir, _store, gateway, _google, job, _) = fixture();
    validate_publish(&job).unwrap();
    let invalid = [
        Job {
            rights: false,
            ..job.clone()
        },
        Job {
            reviewed: false,
            ..job.clone()
        },
        Job {
            channel_id: String::new(),
            ..job.clone()
        },
        Job {
            audience: Audience::Unknown,
            ..job.clone()
        },
        Job {
            title: "中".repeat(101),
            ..job.clone()
        },
        Job {
            title: "<标题>".into(),
            ..job.clone()
        },
        Job {
            description: "中".repeat(1667),
            ..job.clone()
        },
        Job {
            cover_path: "".into(),
            ..job.clone()
        },
    ];
    for candidate in invalid {
        assert!(validate_publish(&candidate).is_err());
    }
    validate_publish(&Job {
        title: "中".repeat(100),
        description: "中".repeat(1666),
        ..job.clone()
    })
    .unwrap();
    std::fs::File::create(&job.cover_path)
        .unwrap()
        .set_len(2 * 1024 * 1024 + 1)
        .unwrap();
    assert!(validate_publish(&job).is_err());
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn upload_limits_cover_failures_wrong_channel_and_rejected_processing_never_publish() {
    let (_dir, store, gateway, google, job, _) = fixture();
    gateway.channels();
    gateway.push(
        "create",
        reply(
            400,
            json!({"error":{"errors":[{"reason":"uploadLimitExceeded"}]}}),
        ),
    );
    assert_eq!(
        google
            .upload(&job.id, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "uploadLimitExceeded"
    );
    assert!(
        store
            .secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap()
            .is_none()
    );
    gateway.done();
    for scenario in ["cover", "wrong-channel", "rejected"] {
        let (_dir, store, gateway, google, job, _) = fixture();
        store
            .update(&job.id, |j| {
                j.youtube_id = "ABCDEFGHIJK".into();
                j.cover_uploaded = scenario == "rejected";
                Ok(())
            })
            .unwrap();
        gateway.channels();
        let mut details = processing(if scenario == "rejected" {
            "failed"
        } else {
            "succeeded"
        });
        if scenario == "wrong-channel" {
            details.body["items"][0]["snippet"]["channelId"] = json!("OTHER");
        }
        gateway.push("processing", details);
        if scenario == "cover" {
            gateway.push("thumbnail", reply(429, Value::Null));
        }
        let outcome = google.upload(&job.id, &AtomicBool::new(false));
        assert!(outcome.is_err());
        let stored = store.get(&job.id).unwrap();
        assert_eq!(stored.youtube_id, "ABCDEFGHIJK");
        assert_eq!(stored.cover_uploaded, scenario == "rejected");
        assert!(stored.actual_visibility.is_none());
        assert!(
            gateway
                .calls
                .lock()
                .unwrap()
                .iter()
                .all(|(name, _)| !["create", "chunk", "publish"].contains(name))
        );
        gateway.done();
    }
}

#[test]
fn thumbnail_forbidden_keeps_the_uploaded_private_video_and_excludes_quota_reasons() {
    for reason in [
        "forbidden",
        "insufficientPermissions",
        "quotaExceeded",
        "dailyLimitExceeded",
        "uploadRateLimitExceeded",
        "rateLimitExceeded",
        "userRateLimitExceeded",
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        store
            .update(&job.id, |job| {
                job.youtube_id = "ABCDEFGHIJK".into();
                Ok(())
            })
            .unwrap();
        gateway.channels();
        gateway.push("processing", processing("succeeded"));
        gateway.push(
            "thumbnail",
            reply(403, json!({"error":{"errors":[{"reason":reason}]}})),
        );
        let error = google.upload(&job.id, &AtomicBool::new(false)).unwrap_err();
        assert_eq!(error.http_status, Some(403));
        if matches!(reason, "forbidden" | "insufficientPermissions") {
            assert_eq!(error.code, "youtube_thumbnail_permission");
            assert!(error.message.contains("手机号验证"));
            assert!(
                error
                    .diagnostic
                    .as_deref()
                    .is_some_and(|value| value.contains(reason))
            );
        } else {
            assert_eq!(error.code, reason);
        }
        let saved = store.get(&job.id).unwrap();
        assert_eq!(saved.youtube_id, "ABCDEFGHIJK");
        assert!(!saved.cover_uploaded);
        assert_eq!(saved.stage, Stage::Thumbnail);
        assert!(saved.actual_visibility.is_none());
        gateway.done();
    }
}

#[test]
fn refreshed_default_does_not_rebind_task_and_foreign_session_never_receives_credentials() {
    let (_dir, store, gateway, google, job, first) = fixture();
    let pool = GooglePool::new(&store);
    assert!(pool.select("OTHER", &first).is_err());
    pool.select("UC-one", &first).unwrap();
    gateway.push(
        "channels",
        reply(
            200,
            json!({"items":[{"id":"OTHER","snippet":{"title":"另一个频道"}}]}),
        ),
    );
    google.refresh_channels().unwrap();
    assert!(store.settings().unwrap().selected_channel.is_empty());
    assert_eq!(store.get(&job.id).unwrap().channel_id, "UC-one");
    gateway.done();
    for url in [
        "https://www.googleapis.com.evil.org/upload",
        "http://www.googleapis.com/upload",
        "https://attacker.invalid/",
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        saved(
            &store,
            &job,
            UploadSession {
                url: url.into(),
                ..Default::default()
            },
        );
        gateway.channels();
        assert!(google.upload(&job.id, &AtomicBool::new(false)).is_err());
        assert_eq!(
            gateway
                .calls
                .lock()
                .unwrap()
                .iter()
                .map(|(n, _)| *n)
                .collect::<Vec<_>>(),
            ["channels"]
        );
        gateway.done();
    }
}
#[test]
fn pool_keeps_task_binding_and_reauthorization_cannot_replace_another_identity() {
    let (_dir, store, gateway, google, job, first) = fixture();
    let pool = GooglePool::new(&store);
    let second = pool
        .register(
            &token("second-access"),
            vec![Channel {
                id: "UC-two".into(),
                ..Channel::default()
            }],
            "",
        )
        .unwrap();
    pool.select("UC-two", &second).unwrap();
    assert_eq!(store.get(&job.id).unwrap().google_account_id, first);
    assert!(
        pool.register(
            &token("wrong-new"),
            vec![Channel {
                id: "UC-two".into(),
                ..Channel::default()
            }],
            &first
        )
        .is_err()
    );
    assert_eq!(
        google
            .access_token(&first, &AtomicBool::new(false))
            .unwrap(),
        "first-access"
    );
    gateway.push("publish", reply(401, Value::Null));
    google
        .request(
            &first,
            GoogleOperation::Publish {
                metadata: json!({"status":{"privacyStatus":"public"}}),
            },
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(
        store
            .secret::<GoogleToken>(&GooglePool::slot(&first))
            .unwrap()
            .unwrap()
            .expires_at,
        0.0
    );
    assert_eq!(
        google
            .access_token(&second, &AtomicBool::new(false))
            .unwrap(),
        "second-access"
    );
    gateway.done();
    pool.unavailable(&first, GoogleState::Disconnected).unwrap();
    assert!(google.upload(&job.id, &AtomicBool::new(false)).is_err());
    assert_eq!(pool.get(&second).unwrap().state, GoogleState::Connected);
}
#[test]
fn invalid_grant_expires_only_bound_account_and_legacy_migration_is_idempotent() {
    let (_dir, store, gateway, google, job, first) = fixture();
    let mut token = store
        .secret::<GoogleToken>(&GooglePool::slot(&first))
        .unwrap()
        .unwrap();
    token.expires_at = 0.0;
    store
        .set_secret(&GooglePool::slot(&first), Some(&token))
        .unwrap();
    gateway.push("token", reply(400, json!({"error":"invalid_grant"})));
    assert!(
        google
            .access_token(&first, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(
        GooglePool::new(&store).get(&first).unwrap().state,
        GoogleState::Expired
    );
    gateway.done();
    store
        .update_settings(|s| {
            s.google_accounts.clear();
            s.channels = vec![Channel {
                id: "UC-one".into(),
                ..Channel::default()
            }];
            s.selected_channel = "UC-one".into();
            Ok(())
        })
        .unwrap();
    store
        .update(&job.id, |j| {
            j.google_account_id.clear();
            Ok(())
        })
        .unwrap();
    store.set_secret("google_token", Some(&token)).unwrap();
    saved(
        &store,
        &job,
        UploadSession {
            creating: true,
            ..UploadSession::default()
        },
    );
    let pool = GooglePool::new(&store);
    pool.migrate().unwrap();
    pool.migrate().unwrap();
    assert_eq!(pool.accounts().unwrap().len(), 1);
    assert_eq!(
        store.get(&job.id).unwrap().google_account_id,
        "legacy-google"
    );
    assert!(
        store
            .secret::<GoogleToken>("google_token")
            .unwrap()
            .is_none()
    );
    assert!(pool.remove("legacy-google").is_err());
}

mod authorization_tests;

fn uploads(channel: &str) -> GoogleReply {
    reply(
        200,
        json!({"items":[{"id":channel,"contentDetails":{"relatedPlaylists":{"uploads":"UU-synthetic"}}}]}),
    )
}
#[test]
fn inventory_pagination_retains_provenance_tags_and_description_links() {
    let (_dir, _store, gateway, google, _job, account) = fixture();
    gateway.channels();
    gateway.push("uploads", uploads("UC-one"));
    gateway.push(
        "playlist",
        reply(
            200,
            json!({"items":[{"contentDetails":{"videoId":"first"}}],"nextPageToken":"next"}),
        ),
    );
    gateway.push(
        "playlist-next",
        reply(
            200,
            json!({"items":[{"contentDetails":{"videoId":"second"}}]}),
        ),
    );
    gateway.push("inventory",reply(200,json!({"items":[{"id":"first","snippet":{"channelId":"UC-one","title":"改名后","tags":["videobuddy-source-ABCDEFGHIJK"]}},{"id":"second","snippet":{"channelId":"UC-one","description":"来源 https://youtu.be/ZYXWVUTSRQP?t=30"}}]})));
    let videos = google
        .inventory("UC-one", &account, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(videos[0].source_ids, ["ABCDEFGHIJK"]);
    assert_eq!(videos[1].source_ids, ["ZYXWVUTSRQP"]);
    gateway.done();
}
#[test]
fn inventory_rejects_wrong_channel_repeated_pages_and_foreign_video() {
    for scenario in 0..3 {
        let (_dir, _store, gateway, google, _job, account) = fixture();
        gateway.channels();
        gateway.push(
            "uploads",
            uploads(if scenario == 0 { "UC-other" } else { "UC-one" }),
        );
        if scenario == 1 {
            gateway.push("playlist", reply(200, json!({"nextPageToken":"same"})));
            gateway.push("playlist-next", reply(200, json!({"nextPageToken":"same"})));
        }
        if scenario == 2 {
            gateway.push(
                "playlist",
                reply(
                    200,
                    json!({"items":[{"contentDetails":{"videoId":"foreign"}}]}),
                ),
            );
            gateway.push(
                "inventory",
                reply(
                    200,
                    json!({"items":[{"id":"foreign","snippet":{"channelId":"UC-other"}}]}),
                ),
            );
        }
        assert!(
            google
                .inventory("UC-one", &account, &AtomicBool::new(false))
                .is_err()
        );
        gateway.done();
    }
}

#[test]
fn pool_limits_connections_and_keeps_credentials_out_of_public_settings_and_database() {
    let (_dir, store, gateway, google, _, first) = fixture();
    let pool = GooglePool::new(&store);
    for index in 1..3 {
        pool.register(
            &token(&format!("private-access-{index}")),
            vec![Channel {
                id: format!("UC-{index}"),
                name: format!("频道 {index}"),
                ..Channel::default()
            }],
            "",
        )
        .unwrap();
    }
    assert_eq!(pool.accounts().unwrap().len(), 3);
    assert_eq!(
        Arc::new(google).connect("", "").err().unwrap().code,
        "google_pool_limit"
    );
    gateway.done();
    assert!(
        pool.register(
            &token("should-not-save"),
            vec![Channel {
                id: "UC-over-limit".into(),
                ..Channel::default()
            }],
            ""
        )
        .is_err()
    );
    let settings = serde_json::to_string(&store.settings().unwrap()).unwrap();
    assert!(!settings.contains("first-access"));
    assert!(!settings.contains("private-access"));
    let database = std::fs::read(store.root().join("workspace.sqlite3")).unwrap();
    assert!(
        !database
            .windows(b"private-access".len())
            .any(|part| part == b"private-access")
    );
    let second = pool
        .accounts()
        .unwrap()
        .into_iter()
        .find(|a| a.id != first)
        .unwrap();
    let mut channels = second.channels;
    channels.push(Channel {
        id: "UC-one".into(),
        ..Channel::default()
    });
    pool.refresh_channels(&second.id, channels).unwrap();
    assert!(pool.resolve("UC-one", "").is_err());
    assert_eq!(pool.resolve("UC-one", &second.id).unwrap(), second.id);
}

#[test]
fn historical_accounts_above_three_can_be_read_reauthorized_and_reduced_before_adding() {
    let (_dir, store, _, _, job, first) = fixture();
    let pool = GooglePool::new(&store);
    let mut historical = pool.accounts().unwrap();
    for index in 1..4 {
        let mut account = historical[0].clone();
        account.id = format!("legacy-{index}");
        account.label = format!("历史账号{index}");
        account.channels = vec![Channel {
            id: format!("UC-legacy-{index}"),
            name: account.label.clone(),
            ..Channel::default()
        }];
        historical.push(account);
    }
    store
        .update_settings(|settings| {
            settings.google_accounts = historical.clone();
            GooglePool::flatten(settings);
            Ok(())
        })
        .unwrap();
    assert_eq!(pool.accounts().unwrap(), historical);
    assert_eq!(
        pool.register(
            &token("renewed-access"),
            historical[0].channels.clone(),
            &first
        )
        .unwrap(),
        first
    );
    assert_eq!(pool.accounts().unwrap().len(), 4);
    assert_eq!(
        store
            .google_account_token(&first)
            .unwrap()
            .unwrap()
            .access_token,
        "renewed-access"
    );
    let before = pool.accounts().unwrap();
    let addition = vec![Channel {
        id: "UC-new".into(),
        name: "新账号".into(),
        ..Channel::default()
    }];
    assert_eq!(
        pool.register(&token("rejected-access"), addition.clone(), "")
            .unwrap_err()
            .code,
        "google_pool_limit"
    );
    assert_eq!(pool.accounts().unwrap(), before);
    pool.remove("legacy-3").unwrap();
    assert_eq!(pool.accounts().unwrap().len(), 3);
    assert_eq!(
        pool.register(&token("rejected-access"), addition.clone(), "")
            .unwrap_err()
            .code,
        "google_pool_limit"
    );
    pool.remove("legacy-2").unwrap();
    pool.register(&token("new-access"), addition, "").unwrap();
    assert_eq!(pool.accounts().unwrap().len(), 3);
    assert_eq!(store.get(&job.id).unwrap().google_account_id, first);
}
#[test]
fn interrupted_pool_migration_retains_old_credential_until_metadata_commit() {
    let (_dir, store, _, _, _, _) = fixture();
    store
        .set_secret("google_token", Some(&token("legacy-access")))
        .unwrap();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER synthetic_metadata_failure BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT,'synthetic disk failure'); END;").unwrap();
    let pool = GooglePool::new(&store);
    assert!(pool.migrate().is_err());
    assert_eq!(
        store
            .secret::<GoogleToken>("google_token")
            .unwrap()
            .unwrap()
            .access_token,
        "legacy-access"
    );
    db.execute_batch("DROP TRIGGER synthetic_metadata_failure")
        .unwrap();
    pool.migrate().unwrap();
    assert!(
        store
            .secret::<GoogleToken>("google_token")
            .unwrap()
            .is_none()
    );
    assert_eq!(
        store
            .secret::<GoogleToken>(&GooglePool::slot("legacy-google"))
            .unwrap()
            .unwrap()
            .access_token,
        "legacy-access"
    );
}

#[test]
fn channel_images_refresh_persist_and_keep_original_channel_account_binding() {
    let (dir, store, gateway, google, job, account) = fixture();
    let before = store.settings().unwrap();
    let image = "https://yt3.googleusercontent.com/channel-one=s88-c-k-c0x00ffffff-no-rj";
    gateway.push(
        "channels",
        reply(
            200,
            json!({"items":[{
                "id":"UC-one", "snippet":{"title":"频道一", "thumbnails":{
                    "default":{"url":image},
                    "high":{"url":"https://yt3.googleusercontent.com/unneeded-large"}
                }}
            }]}),
        ),
    );
    let channels = google.refresh_channels().unwrap();
    assert_eq!(channels[0].thumbnail_url.as_deref(), Some(image));
    let after = store.settings().unwrap();
    assert_eq!(
        after.google_accounts[0].channels[0]
            .thumbnail_url
            .as_deref(),
        Some(image)
    );
    assert_eq!(after.channels[0].thumbnail_url.as_deref(), Some(image));
    assert_eq!(after.channels[0].account_id, account);
    assert_eq!(after.selected_channel, before.selected_channel);
    assert_eq!(
        after.selected_google_account,
        before.selected_google_account
    );
    let saved = store.get(&job.id).unwrap();
    assert_eq!(saved.channel_id, job.channel_id);
    assert_eq!(saved.google_account_id, job.google_account_id);
    let reopened = Workspace::open(
        dir.path(),
        &dir.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    assert_eq!(
        reopened.settings().unwrap().google_accounts[0].channels[0]
            .thumbnail_url
            .as_deref(),
        Some(image)
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    gateway.done();
}

#[test]
fn optional_channel_images_preserve_legacy_data_and_ignore_untrusted_urls() {
    let old = json!({"id":"old", "name":"旧频道", "account_id":"account", "account_label":"备注"});
    let channel: Channel = serde_json::from_value(old.clone()).unwrap();
    assert_eq!(channel.thumbnail_url, None);
    assert_eq!(serde_json::to_value(channel).unwrap(), old);
    let (_dir, _store, gateway, google, _job, _account) = fixture();
    gateway.push("channels", reply(200, json!({"items":[
        {"id":"one", "snippet":{"title":"回退尺寸", "thumbnails":{
            "default":{"url":"http://yt3.googleusercontent.com/insecure"},
            "medium":{"url":"https://yt3.ggpht.com/medium?size=240"}
        }}},
        {"id":"two", "snippet":{"title":"外部主机", "thumbnails":{"default":{"url":"https://yt3.googleusercontent.com.attacker.invalid/image"}}}},
        {"id":"three", "snippet":{"title":"缺少图片"}},
        {"id":"four", "snippet":{"title":"含凭据", "thumbnails":{"default":{"url":"https://user:secret@yt3.googleusercontent.com/image"}}}}
    ]})));
    let channels = google
        .channels("first-access".into(), &AtomicBool::new(false))
        .unwrap();
    assert_eq!(channels.len(), 4);
    assert_eq!(
        channels[0].thumbnail_url.as_deref(),
        Some("https://yt3.ggpht.com/medium?size=240")
    );
    assert!(
        channels[1..]
            .iter()
            .all(|channel| channel.thumbnail_url.is_none())
    );
    gateway.done();
}

#[test]
fn youtube_binding_survives_disconnect_and_requires_explicit_removal() {
    use crate::publisher::google_pool::active_bound_channel;
    let (_dir, store, gateway, google, _, id) = youtube_fixture();
    let pool = GooglePool::new(&store);
    let original = pool.get(&id).unwrap().channels;
    let settings = store.settings().unwrap();
    assert_eq!(active_bound_channel(&settings).unwrap().account_id, id);
    store
        .update_settings(|s| {
            s.channel_audience = Some(ChannelAudience {
                channel_id: "UC-one".into(),
                audience: ChannelAudienceValue::Kids,
            });
            Ok(())
        })
        .unwrap();
    pool.unavailable(&id, GoogleState::Disconnected).unwrap();
    let settings = store.settings().unwrap();
    assert_eq!(settings.selected_google_account, id);
    assert_eq!(settings.selected_channel, "UC-one");
    assert!(active_bound_channel(&settings).is_err());
    assert_eq!(
        Arc::new(google).connect("", "").err().unwrap().code,
        "google_pool_limit"
    );
    let next = Channel {
        id: "UC-next".into(),
        ..Channel::default()
    };
    assert!(
        pool.register(&token("wrong"), vec![next.clone()], "")
            .is_err()
    );
    assert!(
        pool.register(&token("wrong"), vec![next.clone()], &id)
            .is_err()
    );
    assert!(store.google_account_token(&id).unwrap().is_none());
    pool.register(&token("renewed"), original, &id).unwrap();
    assert_eq!(
        active_bound_channel(&store.settings().unwrap()).unwrap().id,
        "UC-one"
    );
    assert_eq!(
        store.settings().unwrap().channel_audience.unwrap().audience,
        ChannelAudienceValue::Kids
    );
    pool.remove(&id).unwrap();
    let settings = store.settings().unwrap();
    assert!(settings.channel_audience.is_none());
    assert!(settings.channel_theater.is_none());
    assert!(settings.selected_google_account.is_empty() && settings.selected_channel.is_empty());
    pool.register(&token("new"), vec![next], "").unwrap();
    assert_eq!(
        active_bound_channel(&store.settings().unwrap()).unwrap().id,
        "UC-next"
    );
    gateway.done();
}

#[test]
fn youtube_binding_counts_connected_accounts_and_checks_both_channel_lists() {
    use crate::publisher::google_pool::active_bound_channel;
    let (_dir, store, _, _, _, id) = youtube_fixture();
    let mut settings = store.settings().unwrap();
    let mut history = settings.google_accounts[0].clone();
    history.id = "historical-account".into();
    history.state = GoogleState::Disconnected;
    settings.google_accounts.push(history);
    GooglePool::flatten(&mut settings);
    assert_eq!(active_bound_channel(&settings).unwrap().account_id, id);
    settings.google_accounts[1].state = GoogleState::Connected;
    assert!(active_bound_channel(&settings).is_err());
    settings.google_accounts.pop();
    settings.channels[0].account_id = "stale-account".into();
    assert!(active_bound_channel(&settings).is_err());
}

#[test]
fn youtube_rejects_multiple_candidates_at_registration_and_refresh() {
    use crate::publisher::google_pool::active_bound_channel;
    let (_dir, store, gateway, google, _, id) = youtube_fixture();
    let pool = GooglePool::new(&store);
    let original = pool.get(&id).unwrap().channels;
    let mut multiple = original.clone();
    multiple.push(Channel {
        id: "UC-other".into(),
        ..Channel::default()
    });
    let client = store.google_account_client(&id).unwrap().unwrap();
    assert_eq!(
        pool.register_with_client(&token("wrong"), multiple, &id, &client)
            .unwrap_err()
            .code,
        "google_multiple_channels"
    );
    assert_eq!(
        store
            .google_account_token(&id)
            .unwrap()
            .unwrap()
            .access_token,
        "first-access"
    );
    gateway.push(
        "channels",
        reply(
            200,
            json!({"items":[
                {"id":"UC-one","snippet":{"title":"one"}},
                {"id":"UC-other","snippet":{"title":"other"}}
            ]}),
        ),
    );
    assert_eq!(
        google.refresh_channels().unwrap_err().code,
        "google_multiple_channels"
    );
    let settings = store.settings().unwrap();
    assert!(active_bound_channel(&settings).is_err());
    assert_eq!(pool.get(&id).unwrap().channels, original);
    assert_eq!(settings.selected_channel, "UC-one");
    gateway.done();
}

#[test]
fn youtube_upload_rejects_ambiguous_or_wrong_live_identity_before_creating_session() {
    for items in [
        json!([{"id":"UC-other","snippet":{"title":"other"}}]),
        json!([{"id":"UC-one","snippet":{"title":"one"}},{"id":"UC-other","snippet":{"title":"other"}}]),
    ] {
        let (_dir, store, gateway, google, job, _) = youtube_fixture();
        gateway.push("channels", reply(200, json!({"items":items})));
        assert!(google.upload(&job.id, &AtomicBool::new(false)).is_err());
        assert!(
            crate::publisher::google_pool::active_bound_channel(&store.settings().unwrap())
                .is_err()
        );
        gateway.done();
    }
}

#[test]
fn youtube_binding_removal_waits_for_batch_before_any_upload_exists() {
    let (_dir, store, _, _, _, id) = youtube_fixture();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    let pool = GooglePool::new(&store);
    for state in ["preview", "paused"] {
        let body =
            json!({"state":state,"members":[],"selection_config":{"channels":[{"account_id":id}]}});
        db.execute(
            "INSERT OR REPLACE INTO automation_batches(id,body) VALUES('pending',?1)",
            [body.to_string()],
        )
        .unwrap();
        assert_eq!(pool.remove(&id).unwrap_err().code, "google_batch_pending");
        assert!(store.google_account_token(&id).unwrap().is_some());
    }
    db.execute(
        "UPDATE automation_batches SET body=json_set(body,'$.state','ended')",
        [],
    )
    .unwrap();
    pool.remove(&id).unwrap();
}

#[test]
fn youtube_binding_and_credential_reference_roll_back_together_on_first_authorization() {
    let (_dir, store, _, _, _, id) = youtube_fixture();
    let pool = GooglePool::new(&store);
    let client = store.google_account_client(&id).unwrap().unwrap();
    let channels = pool.get(&id).unwrap().channels;
    pool.remove(&id).unwrap();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER reject_binding BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;").unwrap();
    assert!(
        pool.register_with_client(&token("unused"), channels, "", &client)
            .is_err()
    );
    let settings = store.settings().unwrap();
    assert!(settings.google_accounts.is_empty());
    assert!(settings.selected_google_account.is_empty() && settings.selected_channel.is_empty());
    let published: i64 = db
        .query_row(
            "SELECT count(*) FROM google_account_applications",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(published, 0);
}

#[test]
fn publish_confirmation_remote_only_checkpoint_resumes_without_local_media() {
    use crate::publisher::{TaskPublishPreview, TaskQueue};
    let (_dir, store, gateway, google, job, _) = fixture();
    std::fs::remove_file(&job.video_path).unwrap();
    std::fs::remove_file(&job.cover_path).unwrap();
    store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.cover_uploaded = true;
            j.stage = Stage::Processing;
            j.state = JobState::Paused;
            Ok(())
        })
        .unwrap();
    let queue = TaskQueue::default();
    let TaskPublishPreview::Ready {
        guard,
        cover_data_url: None,
        ..
    } = queue
        .preview_task_publish(&store, &job.id, "scope")
        .unwrap()
    else {
        panic!("confirmed remote media should require no local media")
    };
    assert_eq!(
        queue
            .confirm_task_publish(&store, &[guard], "scope", || Ok(()))
            .unwrap(),
        1
    );
    assert_eq!(
        queue.next().unwrap(),
        Some((job.id.clone(), Action::Upload))
    );
    gateway.channels();
    gateway.push("processing", processing("succeeded"));
    gateway.channels();
    gateway.push("publish", reply(200, json!({})));
    gateway.push(
        "visibility",
        reply(
            200,
            json!({"items":[{"status":{"privacyStatus":"public"}}]}),
        ),
    );
    assert!(google.upload(&job.id, &AtomicBool::new(false)).unwrap());
    gateway.done();
    assert_eq!(store.get(&job.id).unwrap().stage, Stage::Complete);
}

#[test]
fn remote_thumbnail_import_finishes_without_a_local_video_or_another_upload() {
    use crate::publisher::{TaskPublishPreview, TaskQueue};
    let (dir, store, gateway, google, job, account) = youtube_fixture();
    std::fs::remove_file(&job.video_path).unwrap();
    std::fs::remove_file(&job.cover_path).unwrap();
    let job = store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.stage = Stage::Thumbnail;
            j.state = JobState::Paused;
            Ok(())
        })
        .unwrap();
    saved(
        &store,
        &job,
        UploadSession {
            google_account_id: Some(account),
            channel_id: Some(job.channel_id.clone()),
            fingerprint: Some("prior-video-fingerprint".into()),
            ..Default::default()
        },
    );
    let queue = TaskQueue::default();
    assert!(matches!(
        queue
            .preview_task_publish(&store, &job.id, "scope")
            .unwrap(),
        TaskPublishPreview::Blocked { .. }
    ));
    let cover = dir.path().join("new-cover.jpg");
    std::fs::write(&cover, b"synthetic new thumbnail").unwrap();
    let replaced = store.replace_remote_cover(&job, &cover).unwrap();
    assert_eq!(replaced.title, job.title);
    assert_eq!(replaced.description, job.description);
    assert_eq!(replaced.reviewed, job.reviewed);
    assert_eq!(replaced.audience, job.audience);
    let TaskPublishPreview::Ready {
        guard,
        cover_data_url: Some(_),
        ..
    } = queue
        .preview_task_publish(&store, &job.id, "scope")
        .unwrap()
    else {
        panic!("old upload bound to a remote video needs only the replacement thumbnail");
    };
    queue
        .confirm_task_publish(&store, &[guard], "scope", || Ok(()))
        .unwrap();
    assert_eq!(queue.next().unwrap().unwrap().1, Action::Upload);
    gateway.channels();
    let mut wrong = processing("succeeded");
    wrong.body["items"][0]["id"] = json!("ZYXWVUTSRQP");
    gateway.push("processing", wrong);
    let stop = AtomicBool::new(false);
    assert!(google.upload(&job.id, &stop).is_err());
    assert!(!store.get(&job.id).unwrap().cover_uploaded);
    gateway.channels();
    gateway.push("processing", processing("succeeded"));
    gateway.push("thumbnail", reply(200, json!({})));
    gateway.channels();
    gateway.push("publish", reply(200, json!({})));
    gateway.push(
        "visibility",
        reply(
            200,
            json!({"items":[{"status":{"privacyStatus":"public"}}]}),
        ),
    );
    assert!(google.upload(&job.id, &stop).unwrap());
    gateway.done();
    let calls = gateway.calls.lock().unwrap();
    assert!(
        !calls
            .iter()
            .any(|(name, _)| matches!(*name, "create" | "status" | "chunk"))
    );
    assert_eq!(
        calls
            .iter()
            .filter(|(name, _)| *name == "thumbnail")
            .count(),
        1
    );
    let result = store.get(&job.id).unwrap();
    assert!(result.cover_uploaded);
    assert_eq!(result.stage, Stage::Complete);
}
