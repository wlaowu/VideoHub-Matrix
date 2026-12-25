use super::*;
mod material_reference;
mod recovery;
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::PathBuf, sync::atomic::AtomicUsize};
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
struct Gateway;
impl GoogleGateway for Gateway {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        Ok(None)
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        panic!("not authorization")
    }
    fn open_browser(&self, _: &str) -> Result<()> {
        panic!("not authorization")
    }
    fn token(&self, _: &str, _: &BTreeMap<String, String>, _: &AtomicBool) -> Result<GoogleReply> {
        panic!("not upload")
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        panic!("not upload")
    }
    fn perform(
        &self,
        _: &GoogleConnection,
        _: GoogleOperation,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        panic!("not upload")
    }
}
#[derive(Default)]
struct Media {
    downloads: AtomicUsize,
    references: AtomicUsize,
    hold: AtomicBool,
    fail_reference: AtomicBool,
    fail_download: AtomicBool,
    omit_download_duration: AtomicBool,
    poster_urls: Mutex<Vec<String>>,
    poster_replies: Mutex<std::collections::VecDeque<Option<&'static str>>>,
}
impl MediaTools for Media {
    fn download_cover(
        &self,
        url: &str,
        folder: &Path,
        _: &DownloadOptions,
        _: &AtomicBool,
    ) -> Result<PathBuf> {
        self.poster_urls.lock().unwrap().push(url.to_owned());
        if let Some(code) = self
            .poster_replies
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or(Some("resource_image_unavailable"))
        {
            return Err(Error::business(code, "合成海报响应"));
        }
        self.save_cover(b"downloaded poster", folder)
    }

    fn scan(&self, _: &str, _: &DownloadOptions, _: &AtomicBool) -> Result<Value> {
        panic!("not scanning")
    }
    fn download(
        &self,
        _: &str,
        folder: &Path,
        _: &DownloadOptions,
        stop: &AtomicBool,
        _: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
        progress: &mut dyn FnMut(DownloadProgress) -> Result<()>,
    ) -> Result<DownloadedVideo> {
        self.downloads.fetch_add(1, Ordering::SeqCst);
        while self.hold.load(Ordering::SeqCst) {
            check_stop(stop)?;
            std::thread::sleep(Duration::from_millis(10));
        }
        for message in ["正在读取视频页面…", "连接未完成，正在重试（1/3）"] {
            progress(DownloadProgress {
                metrics: None,
                percent: 0.0,
                known: false,
                message: message.into(),
                checkpoint: true,
            })?;
        }
        progress(DownloadProgress {
            metrics: None,
            percent: 42.0,
            known: true,
            message: "合成下载".into(),
            checkpoint: false,
        })?;
        if self.fail_download.load(Ordering::SeqCst) {
            std::fs::write(folder.join("video.mp4.part"), b"completed-fragment")?;
            return Err(Error::business(
                "download_connection_timeout",
                "连接视频来源超时，请检查系统代理后继续下载。",
            ));
        }
        let path = folder.join("video.mp4");
        std::fs::write(&path, b"synthetic-video")?;
        Ok(DownloadedVideo {
            source_metadata: None,
            created_by_download: true,
            path,
            title: "合成素材".into(),
            description: "合成剧情依据".repeat(20),
            width: Some(1080),
            height: Some(1920),
            duration: (!self.omit_download_duration.load(Ordering::SeqCst)).then_some(12.0),
        })
    }
    fn reference(
        &self,
        _: &Path,
        output: &Path,
        _: &DownloadOptions,
        _: &AtomicBool,
    ) -> Result<()> {
        self.references.fetch_add(1, Ordering::SeqCst);
        if self.fail_reference.load(Ordering::SeqCst) {
            return Err(Error::business(
                "step_timeout",
                "当前步骤等待超时，已保留完成的素材。请检查网络或服务后继续。",
            ));
        }
        std::fs::write(output, b"synthetic-reference")?;
        Ok(())
    }
    fn import_image(&self, input: &Path, output: &Path, _: ImageKind) -> Result<()> {
        std::fs::copy(input, output)?;
        Ok(())
    }
    fn preview(&self, _: &Path) -> Result<String> {
        panic!("not previewing")
    }
    fn ai_reference(&self, input: &Path) -> Result<Vec<u8>> {
        Ok(std::fs::read(input)?)
    }
    fn save_cover(&self, raw: &[u8], folder: &Path) -> Result<PathBuf> {
        let path = folder.join("cover.jpg");
        std::fs::write(&path, raw)?;
        Ok(path)
    }
    fn save_branding(&self, _: &[u8], _: &Path, _: BrandingImage) -> Result<PathBuf> {
        panic!("not branding")
    }
}
struct Ai {
    store: Arc<Workspace>,
    calls: Mutex<Vec<String>>,
}
impl Ai {
    fn stage(&self, step: &str, index: usize) {
        let job = self.store.jobs().unwrap().remove(0);
        assert_eq!(job.stage_index, index);
        assert_eq!(job.stage_count, 4);
        assert_eq!(job.stage_timeout, 600);
        assert!(!job.progress_known);
        self.calls.lock().unwrap().push(step.into());
    }
}
impl AiGateway for Ai {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(json!({"data":[{"id":"gpt-6-luna"},{"id":"gpt-image-2.5-flare"}]}))
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("not configuration")
    }
    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        self.stage("text", 3);
        Ok(
            json!({"output_text":"{\"title\":\"新标题\",\"description\":\"新简介\",\"cover_prompt\":\"原剧参考\"}"}),
        )
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        reference: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        self.stage("cover", 4);
        assert!(reference.is_some());
        Ok(json!({"data":[{"b64_json":"c3ludGhldGlj"}]}))
    }
}
fn fixture() -> (
    tempfile::TempDir,
    Arc<Workspace>,
    Arc<Media>,
    Arc<Ai>,
    Arc<Execution>,
) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(
        Workspace::open(
            dir.path(),
            &dir.path().join("out"),
            None,
            Arc::new(Secrets::default()),
            false,
        )
        .unwrap(),
    );
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            Ok(())
        })
        .unwrap();
    store.set_secret("openai_key", Some(&"synthetic")).unwrap();
    let media = Arc::new(Media::default());
    let ai = Arc::new(Ai {
        store: store.clone(),
        calls: Mutex::new(Vec::new()),
    });
    let google = Arc::new(Google::new(store.clone(), Arc::new(Gateway)));
    let execution = Arc::new(Execution::new(
        store.clone(),
        google,
        media.clone(),
        Arc::new(AiPacking::new(ai.clone())),
    ));
    (dir, store, media, ai, execution)
}
fn wait(mut condition: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(4);
    while !condition() {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn download_prefers_measured_duration_and_keeps_catalog_duration_when_missing() {
    for (omit_duration, expected) in [(false, 12.0), (true, 3751.0)] {
        let (_dir, store, media, ai, execution) = fixture();
        media
            .omit_download_duration
            .store(omit_duration, Ordering::SeqCst);
        let job = store
            .add(Job {
                source_url: "https://youtu.be/ABCDEFGHIJK".into(),
                duration: Some(3751.0),
                ..Job::default()
            })
            .unwrap();
        assert!(job.video_path.is_empty());
        execution
            .submit(vec![job.id.clone()], Submission::Single(Action::Download))
            .unwrap();
        wait(|| !execution.queue.busy().unwrap());
        let downloaded = store.get(&job.id).unwrap();
        assert_eq!(downloaded.state, JobState::Ready);
        assert_eq!(downloaded.duration, Some(expected));
        assert!(Path::new(&downloaded.video_path).is_file());
        assert_eq!(media.downloads.load(Ordering::SeqCst), 1);
        assert!(ai.calls.lock().unwrap().is_empty());
    }
}
#[test]
fn prepare_tracks_four_steps_and_reuses_completed_materials() {
    let (_dir, store, media, ai, execution) = fixture();
    let job = store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Job::default()
        })
        .unwrap();
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Prepare))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let finished = store.get(&job.id).unwrap();
    assert_eq!(finished.state, JobState::Ready);
    assert_eq!(finished.resolution, "1080 × 1920");
    assert!(!finished.reviewed);
    assert_eq!(ai.calls.lock().unwrap().as_slice(), ["text", "cover"]);
    assert_eq!(
        store.settings().unwrap().ai_last_generation.unwrap().state,
        "success"
    );
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Prepare))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    assert_eq!(media.downloads.load(Ordering::SeqCst), 1);
    assert_eq!(media.references.load(Ordering::SeqCst), 1);
    assert_eq!(ai.calls.lock().unwrap().len(), 2);
    assert!(execution.failure().unwrap().is_none());
}

#[test]
fn received_cover_installs_through_the_job_action_after_reference_and_key_are_removed() {
    let (_dir, store, _, ai, execution) = fixture();
    let job = store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Default::default()
        })
        .unwrap();
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Prepare))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let finished = store.get(&job.id).unwrap();
    let old = &finished.ai_requests["cover"];
    std::fs::remove_file(&finished.reference_path).unwrap();
    std::fs::remove_file(&finished.cover_path).unwrap();
    store.set_secret::<String>("openai_key", None).unwrap();
    let captured = store
        .update(&job.id, |j| {
            j.cover_path.clear();
            j.cover_prompt.clear();
            j.ai_requests.get_mut("cover").unwrap().state = RequestState::Received;
            Ok(())
        })
        .unwrap();
    assert!(store.pending_paid_task(&captured).unwrap().is_empty());
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Cover))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let restored = store.get(&job.id).unwrap();
    assert_eq!(restored.ai_requests["cover"].state, RequestState::Complete);
    assert_eq!(restored.ai_requests["cover"].key, old.key);
    assert_eq!(std::fs::read(restored.cover_path).unwrap(), b"synthetic");
    assert_eq!(ai.calls.lock().unwrap().as_slice(), ["text", "cover"]);
}

#[test]
fn migration_feedback_keeps_semantic_checkpoints_failure_and_partial_files_across_reopen_and_resume()
 {
    let (dir, store, media, _, execution) = fixture();
    let job = store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Job::default()
        })
        .unwrap();
    media.fail_download.store(true, Ordering::SeqCst);
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Download))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let failed = store.get(&job.id).unwrap();
    assert_eq!(failed.state, JobState::Error);
    assert_eq!(failed.error_code, "download_connection_timeout");
    assert_eq!(failed.progress, 42.0);
    assert!(failed.progress_known);
    assert!(
        failed
            .history
            .iter()
            .any(|entry| entry.message.contains("重试（1/3）"))
    );
    assert!(
        !failed
            .history
            .iter()
            .any(|entry| entry.message == "合成下载")
    );
    assert_eq!(
        std::fs::read(
            store
                .folder(&job.id)
                .unwrap()
                .read_dir()
                .unwrap()
                .map(|entry| entry.unwrap().path().join("video.mp4.part"))
                .find(|path| path.is_file())
                .expect("the owned staging fragment")
        )
        .unwrap(),
        b"completed-fragment"
    );
    let reopened = Workspace::open(
        dir.path(),
        &dir.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    assert_eq!(reopened.get(&job.id).unwrap().error_code, failed.error_code);
    assert_eq!(
        reopened
            .get(&job.id)
            .unwrap()
            .history
            .last()
            .unwrap()
            .message,
        failed.message
    );
    media.fail_download.store(false, Ordering::SeqCst);
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Download))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let finished = store.get(&job.id).unwrap();
    assert_eq!(finished.state, JobState::Ready);
    assert!(Path::new(&finished.video_path).is_file());
    assert!(
        finished
            .history
            .iter()
            .any(|entry| entry.state == JobState::Error)
    );
    assert!(finished.history.len() <= 80);
}
#[test]
fn reference_timeout_preserves_download_and_resumes_only_unfinished_steps() {
    let (_dir, store, media, ai, execution) = fixture();
    let job = store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Job::default()
        })
        .unwrap();
    media.fail_reference.store(true, Ordering::SeqCst);
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Prepare))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let failed = store.get(&job.id).unwrap();
    assert_eq!(failed.state, JobState::Error);
    assert_eq!(failed.error_code, "step_timeout");
    assert_eq!(failed.stage, Stage::Reference);
    assert!(Path::new(&failed.video_path).is_file());
    assert!(ai.calls.lock().unwrap().is_empty());
    media.fail_reference.store(false, Ordering::SeqCst);
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Prepare))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Ready);
    assert_eq!(media.downloads.load(Ordering::SeqCst), 1);
    assert_eq!(media.references.load(Ordering::SeqCst), 2);
}
#[test]
fn whole_batch_preflight_pause_and_resume_preserve_actions() {
    let (_dir, store, media, _, execution) = fixture();
    let first = store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Job::default()
        })
        .unwrap();
    let demo = store
        .add(Job {
            demo: true,
            ..Job::default()
        })
        .unwrap();
    assert!(
        execution
            .submit(
                vec![first.id.clone(), demo.id],
                Submission::Batch(BatchAction::Prepare)
            )
            .is_err()
    );
    assert_eq!(store.get(&first.id).unwrap().state, JobState::Draft);
    assert_eq!(media.downloads.load(Ordering::SeqCst), 0);
    let second = store
        .add(Job {
            source_url: "https://youtu.be/ZYXWVUTSRQP".into(),
            ..Job::default()
        })
        .unwrap();
    media.hold.store(true, Ordering::SeqCst);
    execution
        .submit(
            vec![first.id.clone(), second.id.clone()],
            Submission::Single(Action::Download),
        )
        .unwrap();
    wait(|| media.downloads.load(Ordering::SeqCst) == 1);
    execution.queue.pause(&store).unwrap();
    wait(|| !execution.queue.busy().unwrap());
    assert_eq!(store.get(&first.id).unwrap().state, JobState::Paused);
    assert_eq!(store.get(&second.id).unwrap().state, JobState::Paused);
    assert_eq!(
        store.get(&second.id).unwrap().action,
        Some(Action::Download)
    );
    media.hold.store(false, Ordering::SeqCst);
    execution
        .submit(
            vec![first.id.clone(), second.id.clone()],
            Submission::Batch(BatchAction::Resume),
        )
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    assert_eq!(store.get(&first.id).unwrap().state, JobState::Ready);
    assert_eq!(store.get(&second.id).unwrap().state, JobState::Ready);
}
#[test]
fn manual_queue_pausing_rejects_new_steps_until_active_worker_stops() {
    let (_dir, store, _, _, execution) = fixture();
    let queue = &execution.queue;
    let first = store.add(Job::default()).unwrap();
    let second = store.add(Job::default()).unwrap();
    queue
        .submit(&store, vec![(first.id.clone(), Action::Prepare)])
        .unwrap();
    queue.next().unwrap().unwrap();
    queue.pause(&store).unwrap();
    let submit = || queue.submit(&store, vec![(second.id.clone(), Action::Prepare)]);
    assert_eq!(submit().unwrap_err().code, "job_busy");
    assert!(!queue.contains(&second.id).unwrap());
    queue.finish(&first.id).unwrap();
    assert_eq!(submit().unwrap(), 1);
}

#[test]
fn manual_shared_outage_only_pauses_dependent_work() {
    for (code, paused) in [
        ("source_metadata_rate_limited", [true, false]),
        ("source_metadata_proxy_auth", [true, false]),
        ("download_proxy_auth", [true, false]),
        ("source_metadata_origin_required", [true, false]),
        ("source_metadata_bot_challenge", [true, false]),
        ("download_bot_challenge", [true, false]),
        ("download_dns_failed", [true, false]),
        ("disk_full", [true, true]),
        ("license_inactive", [true, true]),
        ("download_source_unavailable", [false, false]),
        ("youtube_video_pending", [false, false]),
    ] {
        let (_dir, store, _, _, execution) = fixture();
        let queue = &execution.queue;
        let first = store.add(Job::default()).unwrap();
        let download = store.add(Job::default()).unwrap();
        let cover = store.add(Job::default()).unwrap();
        queue
            .submit(
                &store,
                vec![
                    (first.id.clone(), Action::Prepare),
                    (download.id.clone(), Action::Download),
                    (cover.id.clone(), Action::Cover),
                ],
            )
            .unwrap();
        queue.next().unwrap().unwrap();
        execution
            .record_failure(&first.id, Error::business(code, "合成故障"))
            .unwrap();
        queue.finish(&first.id).unwrap();
        for (job, blocked) in [download, cover].iter().zip(paused) {
            assert_eq!(queue.contains(&job.id).unwrap(), !blocked, "{code}");
            assert_eq!(
                store.get(&job.id).unwrap().state,
                if blocked {
                    JobState::Paused
                } else {
                    JobState::Queued
                },
                "{code}"
            );
        }
    }
}

#[test]
fn quota_pauses_only_matching_uploads_and_keeps_preparation() {
    for code in [
        "uploadLimitExceeded",
        "google_channel_mismatch",
        "youtube_thumbnail_permission",
        "uploadRateLimitExceeded",
        "quotaExceeded",
    ] {
        let (dir, store, _, _, execution) = fixture();
        let cover = dir.path().join("synthetic.jpg");
        std::fs::write(&cover, b"cover").unwrap();
        let mut plan = Vec::new();
        for (account, action) in [
            ("one", Action::Upload),
            ("one", Action::ResourcePublish),
            ("one", Action::Download),
            ("one", Action::Upload),
            ("one", Action::Prepare),
            ("two", Action::Upload),
        ] {
            let video = dir.path().join(format!("synthetic-{}.mp4", plan.len()));
            std::fs::write(&video, b"video").unwrap();
            let job = store.add(Job {
                google_account_id: account.into(),
                channel_id: "UC-test".into(),
                rights: true,
                reviewed: true,
                title: "合成".into(),
                audience: Audience::General,
                video_path: video.to_string_lossy().into(),
                cover_path: cover.to_string_lossy().into(),
                resource: Some(serde_json::from_value(json!({
                    "id":"AAAAAAAAAAA", "url":"https://www.youtube.com/watch?v=AAAAAAAAAAA",
                    "title":"合成", "description":"", "thumbnail":"", "fetched_at":"", "published_at":""
                })).unwrap()),
                ..Default::default()
            }).unwrap();
            plan.push((job.id, action));
        }
        execution.queue.submit(&store, plan.clone()).unwrap();
        let (failed, _) = execution.queue.next().unwrap().unwrap();
        execution
            .record_failure(&failed, Error::business(code, "合成上传故障"))
            .unwrap();
        assert_eq!(store.get(&failed).unwrap().error_code, code);
        execution.queue.finish(&failed).unwrap();
        for (id, action) in &plan[1..] {
            let job = store.get(id).unwrap();
            let paused = matches!(action, Action::Upload | Action::ResourcePublish)
                && (code == "quotaExceeded" || job.google_account_id == "one");
            if paused {
                assert_eq!(job.state, JobState::Paused);
                assert!(!execution.queue.contains(id).unwrap());
            } else {
                assert_eq!(job.state, JobState::Queued);
                assert_eq!(
                    execution.queue.next().unwrap().unwrap(),
                    (id.clone(), *action)
                );
                execution.queue.finish(id).unwrap();
            }
        }
        assert!(execution.queue.next().unwrap().is_none());
    }
}
#[test]
fn total_generation_deadline_and_waiting_are_cancellable() {
    let stop = AtomicBool::new(false);
    let result: Result<()> = deadline(
        &stop,
        Duration::from_millis(30),
        ai_deadline_error(),
        |local| {
            while !local.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(super::super::media::cancelled())
        },
    );
    let error = result.unwrap_err();
    assert_eq!(error.code, "ai_result_unknown");
    assert!(error.message.contains("不会自动重发"));
    assert!(error.message.contains("核对结算流水和请求编号"));
    let interrupted: Result<()> = deadline(
        &stop,
        Duration::from_millis(15),
        ai_deadline_error(),
        |local| {
            while !local.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            let mut error = ai_deadline_error();
            error.upstream_request_id = Some("header-before-timeout".into());
            Err(error)
        },
    );
    assert_eq!(
        interrupted.unwrap_err().upstream_request_id.as_deref(),
        Some("header-before-timeout")
    );
    let start = Instant::now();
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(20));
        flag.store(true, Ordering::SeqCst);
    });
    assert_eq!(
        interruptible_wait(&stop, Duration::from_secs(15))
            .unwrap_err()
            .code,
        "cancelled"
    );
    thread.join().unwrap();
    assert!(start.elapsed() < Duration::from_secs(1));
}

#[test]
fn optional_header_receipt_preserves_pending_task_and_branding_decisions_on_read_errors() {
    let (dir, store, _, _, execution) = fixture();
    let task_key = new_id();
    let brand_key = new_id();
    let pending = |key: &str| GenerationRequest {
        key: key.into(),
        ..Default::default()
    };
    let mut job = Job::default();
    job.ai_requests.insert("text".into(), pending(&task_key));
    let job = store.add(job).unwrap();
    store
        .update_settings(|s| {
            let draft = s.channel_branding.get_or_insert_with(Default::default);
            draft.requests.insert("avatar".into(), pending(&brand_key));
            Ok(())
        })
        .unwrap();
    let check = |task_id: Option<&str>, brand_id: Option<&str>| {
        let reply = execution
            .publication_command(PublicationCommand::PaidStatus {
                job: job.id.clone(),
            })
            .unwrap();
        assert_eq!(reply.paid_requests.len(), 1);
        assert_eq!(reply.paid_requests[0].key, task_key);
        assert_eq!(
            reply.paid_requests[0].upstream_request_id.as_deref(),
            task_id
        );
        let draft = store.settings().unwrap().channel_branding.unwrap();
        assert_eq!(draft.requests["avatar"].key, brand_key);
        assert_eq!(draft.requests["avatar"].state, RequestState::Pending);
        assert_eq!(
            draft.requests["avatar"].upstream_request_id.as_deref(),
            brand_id
        );
    };
    check(None, None);
    store
        .ai_header_receipt(&task_key)
        .record("task-header")
        .unwrap();
    store
        .ai_header_receipt(&brand_key)
        .record("brand-header")
        .unwrap();
    check(Some("task-header"), Some("brand-header"));
    let receipts = dir.path().join("ai-header-receipts");
    for file in std::fs::read_dir(&receipts).unwrap() {
        std::fs::write(file.unwrap().path(), b"bad receipt!").unwrap();
    }
    assert!(
        store
            .ai_header_receipt(&task_key)
            .record("replacement")
            .is_err()
    );
    check(None, None);
    store
        .update(&job.id, |job| {
            job.ai_requests.get_mut("text").unwrap().upstream_request_id = Some("db-header".into());
            Ok(())
        })
        .unwrap();
    check(Some("db-header"), None);
}

#[test]
fn source_challenge_streak_breaks_on_success_other_errors_or_identity_change() {
    let mut streak = pipeline::AccessStreak::default();
    for interruption in [
        "",
        "source_metadata_region_restricted",
        "source_metadata_access_required",
    ] {
        assert!(!streak.observe("batch", "one", "download_access_denied"));
        assert!(!streak.observe("batch", "one", "source_metadata_bot_challenge"));
        assert!(!streak.observe("batch", "one", interruption));
    }
    for (batch, channel) in [("batch", "one"), ("batch", "two"), ("other", "two")] {
        assert!(!streak.observe(batch, channel, "download_bot_challenge"));
        assert!(!streak.observe(batch, channel, "source_metadata_access_denied"));
    }
    assert!(streak.observe("other", "two", "download_access_denied"));
}

#[test]
fn paid_reopen_between_file_and_state_commit_restores_text_and_cover_without_post() {
    let (dir, store, media, ai, execution) = fixture();
    let job = store
        .add(Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Default::default()
        })
        .unwrap();
    execution
        .submit(vec![job.id.clone()], Submission::Single(Action::Prepare))
        .unwrap();
    wait(|| !execution.queue.busy().unwrap());
    let finished = store.get(&job.id).unwrap();
    assert_eq!(finished.state, JobState::Ready);
    std::fs::remove_file(&finished.cover_path).unwrap();
    store
        .update(&job.id, |j| {
            j.title.clear();
            j.description.clear();
            j.cover_path.clear();
            for name in ["text", "cover"] {
                let r = j.ai_requests.get_mut(name).unwrap();
                r.state = RequestState::Pending;
                r.outcome = None;
            }
            Ok(())
        })
        .unwrap();
    let reopened = Workspace::open(
        dir.path(),
        &dir.path().join("out"),
        None,
        Arc::new(Secrets::default()),
        true,
    )
    .unwrap();
    assert!(
        reopened
            .pending_paid_task(&reopened.get(&job.id).unwrap())
            .unwrap()
            .is_empty()
    );
    let stop = AtomicBool::new(false);
    execution
        .ai
        .generate_text(&reopened, &job.id, &stop)
        .unwrap();
    execution
        .ai
        .generate_cover(&reopened, &job.id, media.as_ref(), &stop)
        .unwrap();
    let restored = reopened.get(&job.id).unwrap();
    assert_eq!(restored.title, finished.title);
    assert_eq!(std::fs::read(restored.cover_path).unwrap(), b"synthetic");
    for name in ["text", "cover"] {
        assert_eq!(restored.ai_requests[name].state, RequestState::Complete);
        assert_eq!(
            restored.ai_requests[name].key,
            finished.ai_requests[name].key
        );
    }
    assert_eq!(ai.calls.lock().unwrap().as_slice(), ["text", "cover"]);
}

#[test]
fn source_resilience_only_registered_local_preparations_survive_source_pause() {
    assert_ready_after_block(MaterialMode::AiRegenerate);
}

#[test]
fn source_resilience_local_reuse_with_poster_survives_source_pause() {
    assert_ready_after_block(MaterialMode::ReuseSource);
}

fn assert_ready_after_block(mode: MaterialMode) {
    let (_dir, store, _, _, execution) = fixture();
    let source = "https://www.youtube.com/watch?v=AAAAAAAAAAA";
    let first = store.add(Job::default()).unwrap();
    let job = store.add(Job::default()).unwrap();
    store
        .update(&job.id, |j| {
            j.source_url = source.into();
            j.material_mode = Some(mode);
            if mode == MaterialMode::ReuseSource {
                let poster = _dir.path().join("poster.jpg");
                std::fs::write(&poster, b"owned cover").unwrap();
                j.cover_path = poster.to_string_lossy().into();
            }
            j.resource = Some(crate::publisher::automation::ResourceSnapshot {
                id: "AAAAAAAAAAA".into(),
                url: source.into(),
                theater: Default::default(),
                title: "local".into(),
                description: String::new(),
                thumbnail: String::new(),
                published_at: String::new(),
                fetched_at: String::new(),
            });
            j.source_metadata = Some(SourceMetadata {
                source_id: "AAAAAAAAAAA".into(),
                fetched_at: 1000.0,
                identity: None,
                title: Some("local".into()),
                description: None,
                tags: None,
                thumbnail: None,
                channel_url: None,
                channel: None,
            });
            j.state = JobState::Running;
            Ok(())
        })
        .unwrap();
    let path = store
        .download_staging(&job.id, source)
        .unwrap()
        .join("video.mp4");
    std::fs::write(&path, b"owned").unwrap();
    let stop = AtomicBool::new(false);
    store
        .register_generated_video(&job.id, &path, &stop)
        .unwrap();
    store
        .update(&job.id, |j| {
            j.video_path = path.to_string_lossy().into();
            j.state = JobState::Ready;
            Ok(())
        })
        .unwrap();
    let queue = &execution.queue;
    queue
        .submit(
            &store,
            vec![
                (first.id.clone(), Action::Download),
                (job.id.clone(), Action::Prepare),
            ],
        )
        .unwrap();
    queue.next().unwrap().unwrap();
    execution
        .record_failure(
            &first.id,
            Error::business("source_metadata_bot_challenge", "synthetic"),
        )
        .unwrap();
    queue.finish(&first.id).unwrap();
    assert_eq!(
        queue.next().unwrap(),
        Some((job.id.clone(), Action::Prepare))
    );
    let mut ready = store.get(&job.id).unwrap();
    assert!(store.registered_source_video(&ready, Some(&stop)).unwrap());
    ready.source_download_mismatch = true;
    assert!(!store.registered_source_video(&ready, Some(&stop)).unwrap());
    ready.source_download_mismatch = false;
    ready.error_code = "download_bot_challenge".into();
    assert!(!store.registered_source_video(&ready, Some(&stop)).unwrap());
    ready.error_code.clear();
    std::fs::write(&path, b"changed").unwrap();
    assert_eq!(
        store
            .registered_source_video(&ready, Some(&stop))
            .unwrap_err()
            .code,
        "local_video_changed"
    );
}
