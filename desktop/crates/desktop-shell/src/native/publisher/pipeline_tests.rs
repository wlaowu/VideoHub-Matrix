use super::super::{ai::AiHttp, google::GoogleHttp, media::NativeMedia};
use super::{
    server_tests::{Credentials, SessionCleanup, checked},
    *,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{
    Action, AiConnection, AiGateway, AiImageReference, AiProbe, BatchAction, Error, Job, JobState,
    RequestState,
};

// Only the response delivery timing is controlled. The original request, service,
// model, payload, credentials and idempotency key all use the real HTTP adapter.
struct PauseAfterTextResponse {
    inner: AiHttp,
    arrived: mpsc::Sender<()>,
    calls: AtomicUsize,
}
impl AiGateway for PauseAfterTextResponse {
    fn models(&self, c: &AiConnection, p: AiProbe, stop: &AtomicBool) -> Result<Value> {
        self.inner.models(c, p, stop)
    }
    fn capabilities(&self, c: &AiConnection, stop: &AtomicBool) -> Result<Value> {
        self.inner.capabilities(c, stop)
    }
    fn response(&self, c: &AiConnection, p: &Value, key: &str, stop: &AtomicBool) -> Result<Value> {
        assert_eq!(
            self.calls.fetch_add(1, Ordering::SeqCst),
            0,
            "a received text result must install locally"
        );
        let body = self.inner.response(c, p, key, stop)?;
        self.arrived
            .send(())
            .map_err(|_| Error::business("test_observer_closed", "联验观察者已关闭。"))?;
        let end = Instant::now() + Duration::from_secs(5);
        while !stop.load(Ordering::SeqCst) {
            if Instant::now() >= end {
                return Err(Error::business(
                    "test_pause_not_signalled",
                    "联验暂停同步点未触发。",
                ));
            }
            thread::sleep(Duration::from_millis(5));
        }
        Ok(body)
    }
    fn image(
        &self,
        c: &AiConnection,
        p: &Value,
        r: Option<AiImageReference<'_>>,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        self.inner.image(c, p, r, key, stop)
    }
}

struct StopExecution(Arc<PublisherDesktop>);
impl Drop for StopExecution {
    fn drop(&mut self) {
        if let Err(error) = self.0.pause() {
            eprintln!("pipeline cleanup pause: {}", error.code);
            return;
        }
        let end = Instant::now() + Duration::from_secs(5);
        loop {
            match self.0.snapshot() {
                Ok(snapshot) if snapshot.active.is_none() => break,
                Err(error) => {
                    eprintln!("pipeline cleanup snapshot: {}", error.code);
                    break;
                }
                _ if Instant::now() >= end => {
                    eprintln!("pipeline cleanup waiting deadline");
                    break;
                }
                _ => thread::sleep(Duration::from_millis(25)),
            }
        }
    }
}

fn wait_job(
    desktop: &PublisherDesktop,
    id: &str,
    timeout: Duration,
    accept: impl Fn(&Job, bool) -> bool,
) -> Job {
    let end = Instant::now() + timeout;
    loop {
        let snapshot = checked(desktop.snapshot(), "pipeline snapshot");
        let idle = snapshot.active.is_none();
        let job = snapshot
            .jobs
            .into_iter()
            .find(|item| item.job.id == id)
            .expect("pipeline job")
            .job;
        if accept(&job, idle) {
            return job;
        }
        assert_ne!(
            job.state,
            JobState::Error,
            "pipeline error code: {}",
            job.error_code
        );
        assert!(Instant::now() < end, "pipeline wait timed out");
        thread::sleep(Duration::from_millis(25));
    }
}

fn wait_for_text_response(
    receiver: &mpsc::Receiver<()>,
    timeout: Duration,
    task_health: impl Fn() -> Result<()>,
) -> Result<()> {
    let end = Instant::now() + timeout;
    loop {
        task_health()?;
        let remaining = end.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(Error::business(
                "test_response_wait_timeout",
                "联验观察器未收到生成响应。",
            ));
        }
        match receiver.recv_timeout(remaining.min(Duration::from_millis(25))) {
            Ok(()) => return Ok(()),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                task_health()?;
                return Err(Error::business(
                    "test_response_channel_closed",
                    "联验响应观察通道已结束。",
                ));
            }
        }
    }
}

#[test]
fn response_observer_surfaces_failed_task_before_success_callback() {
    let (_sender, receiver) = mpsc::channel();
    let failure = wait_for_text_response(&receiver, Duration::from_millis(30), || {
        Err(Error::business("ai_health_failed", "连接检测未通过。"))
    })
    .expect_err("failed task must be observed");
    assert_eq!(failure.code, "ai_health_failed");
}

#[test]
#[ignore = "real platform and AI pipeline; explicit provisioned integration input required"]
fn real_local_video_prepare_pause_reopen_resume_and_export() {
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_LIVE_SERVER_TEST").as_deref(),
        Ok("1")
    );
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../artifacts/server-connection/20261030");
    checked(super::super::secure::reject_link(&base), "pipeline path");
    let input = DpapiVault::new(
        base.join("pipeline/input"),
        "VideoPublisherDesktop.IntegrationProvisioning.v1",
    );
    let credentials: Credentials =
        serde_json::from_slice(&checked(input.read(), "pipeline DPAPI input"))
            .unwrap_or_else(|_| panic!("invalid pipeline input"));
    let run = base.join("pipeline");
    assert!(
        !run.join("result.json").exists(),
        "Completed evidence exists; do not start another paid run."
    );
    let video = run
        .join("source/book-return.mp4")
        .canonicalize()
        .expect("owned source video");
    let root = run.join("publisher");
    let output = run.join("output");
    checked(
        super::super::secure::reject_link(&root),
        "pipeline profile path",
    );
    fs::create_dir_all(&root).expect("pipeline profile");
    let installation = format!(
        "{:x}",
        Sha256::digest(format!("pipeline:{}", credentials.account_id))
    )[..32]
        .to_owned();
    if !root.join("account-preferences.json").exists() {
        fs::write(root.join("account-preferences.json"), serde_json::to_vec(&json!({
            "origin":"https://videokit.live","installation_id":installation,"proxy":"","legacy_claim":null,
        })).expect("pipeline preferences")).expect("write pipeline preferences");
    }
    let _session_cleanup = SessionCleanup::new(root.clone(), output.clone());
    let (sender, receiver) = mpsc::channel();
    let gateway = Arc::new(PauseAfterTextResponse {
        inner: AiHttp,
        arrived: sender,
        calls: AtomicUsize::new(0),
    });
    let account = checked(
        DesktopAccount::open(
            &root,
            Arc::new(DpapiVault::new(
                root.join("accounts-secure"),
                "VideoPublisherDesktop.PlatformAccount.v1",
            )),
            Arc::new(PlatformHttp),
        ),
        "pipeline account",
    );
    let desktop = Arc::new(PublisherDesktop::new(
        account,
        Arc::new(VaultFactory {
            root: root.clone(),
            youtube: false,
        }),
        output.clone(),
        Arc::new(checked(NativeMedia::open(), "pipeline media")),
        gateway.clone(),
        Arc::new(GoogleHttp),
        Arc::new(AiHttp),
    ));
    let stop_guard = StopExecution(desktop.clone());
    let existing = checked(desktop.platform_status(), "pipeline saved-session status");
    let status = if existing.has_saved_session {
        checked(
            desktop.platform_refresh(),
            "restore only this pipeline session",
        )
    } else {
        checked(
            desktop.platform_login(&credentials.email, &credentials.password),
            "pipeline live login",
        )
    };
    assert_eq!(
        status.account.as_ref().map(|account| account.id.as_str()),
        Some(credentials.account_id.as_str())
    );
    assert!(
        status
            .access
            .is_some_and(|access| access.can_start && !access.operator_exempt)
    );
    let configured = checked(desktop.snapshot(), "pipeline saved configuration");
    if configured.has_api_key {
        let settings = configured.settings.expect("saved service settings");
        assert_eq!(settings.ai_base_url, "https://videokit.live/ai/v1");
        assert_eq!(settings.text_model, "codex:gpt-6-luna");
        assert_eq!(settings.image_model, "codex-image");
    } else {
        checked(
            desktop.import_ai_connection(
                &json!({
                    "base_url":"https://videokit.live/ai/v1","api_key":credentials.ai_key,
                    "text_model":"codex:gpt-6-luna","image_model":"codex-image",
                })
                .to_string(),
            ),
            "pipeline AI import",
        );
    }
    let imported = checked(
        desktop.import_videos(|| Ok(vec![video.clone()])),
        "ordinary local import",
    );
    let job = imported.first().expect("imported job");
    assert!(!job.demo && job.facts.chars().count() >= 30 && job.duration == Some(18.0));
    let recovered_health_failure = run.join("health-failure.json").exists();
    if recovered_health_failure {
        let failure: Value = serde_json::from_slice(
            &fs::read(run.join("health-failure.json")).expect("saved health failure"),
        )
        .expect("health failure JSON");
        assert_eq!(failure["jobId"].as_str(), Some(job.id.as_str()));
        assert_eq!(job.state, JobState::Error);
        assert_eq!(job.error_code, "ai_health_failed");
        assert_eq!(failure["generatedRequests"], 0);
        assert_eq!(
            format!(
                "{:x}",
                Sha256::digest(fs::read(&job.reference_path).expect("preserved reference"))
            ),
            failure["referenceSha256"]
                .as_str()
                .expect("reference fingerprint")
        );
    } else {
        assert_eq!(job.state, JobState::Draft);
    }
    let initial_state = job.state;
    assert!(job.ai_requests.is_empty() && gateway.calls.load(Ordering::SeqCst) == 0);
    let repeated = checked(
        desktop.import_videos(|| Ok(vec![video.clone()])),
        "duplicate local import",
    );
    assert_eq!(repeated[0].id, job.id);
    let demo = checked(desktop.add_demo(), "read-only demo");
    assert_eq!(
        desktop
            .run_job(&demo.id, Action::Prepare)
            .expect_err("demo must reject")
            .code,
        "demo_readonly"
    );
    assert!(
        desktop
            .run_batch(vec![job.id.clone(), "f".repeat(32)], BatchAction::Prepare)
            .is_err()
    );
    assert_eq!(gateway.calls.load(Ordering::SeqCst), 0);
    let untouched = wait_job(&desktop, &job.id, Duration::from_secs(2), |j, idle| {
        idle && j.state == initial_state
    });
    assert!(untouched.ai_requests.is_empty());
    let health = checked(
        desktop.check_ai_service(),
        "explicitly recheck AI health before continuing",
    );
    assert!(health.text.ok && health.image.ok);
    if recovered_health_failure {
        checked(
            desktop.run_batch(vec![job.id.clone()], BatchAction::Resume),
            "explicitly resume captured health failure",
        );
    } else {
        checked(
            desktop.run_job(&job.id, Action::Prepare),
            "submit full prepare",
        );
    }
    checked(
        wait_for_text_response(&receiver, Duration::from_secs(600), || {
            let snapshot = desktop.snapshot()?;
            if let Some(error) = snapshot.execution_error {
                return Err(error);
            }
            let current = snapshot
                .jobs
                .iter()
                .find(|item| item.job.id == job.id)
                .expect("observed job");
            if current.job.state == JobState::Error {
                return Err(Error::business(
                    &current.job.error_code,
                    &current.job.message,
                ));
            }
            Ok(())
        }),
        "real text response delivery",
    );
    assert_eq!(
        desktop
            .platform_logout()
            .err()
            .expect("busy logout must reject")
            .code,
        "workspace_busy"
    );
    checked(desktop.pause(), "pause after real upstream text response");
    let paused = wait_job(&desktop, &job.id, Duration::from_secs(10), |j, idle| {
        idle && j.state == JobState::Paused
    });
    let request = paused
        .ai_requests
        .get("text")
        .expect("received text checkpoint")
        .clone();
    assert_eq!(request.state, RequestState::Received);
    assert!(request.source_sha256.is_some());
    assert!(paused.title.is_empty() && paused.cover_path.is_empty());
    assert!(Path::new(&paused.reference_path).is_file() && Path::new(&paused.video_path).is_file());
    let reference_hash =
        Sha256::digest(fs::read(&paused.reference_path).expect("extracted reference"));
    let reference_modified = fs::metadata(&paused.reference_path)
        .expect("reference metadata")
        .modified()
        .expect("reference time");
    fs::write(run.join("paused.json"), serde_json::to_vec_pretty(&json!({
        "jobId":job.id,"textRequest":request,"videoPath":paused.video_path,"referencePath":paused.reference_path,
        "lateTextNotCommitted":true,"syntheticMaterial":true,"credentialsIncluded":false,
    })).expect("paused evidence")).expect("write paused evidence");
    drop(stop_guard);
    drop(desktop);
    let account = checked(
        DesktopAccount::open(
            &root,
            Arc::new(DpapiVault::new(
                root.join("accounts-secure"),
                "VideoPublisherDesktop.PlatformAccount.v1",
            )),
            Arc::new(PlatformHttp),
        ),
        "reopen pipeline account",
    );
    let reopened = Arc::new(PublisherDesktop::new(
        account,
        Arc::new(VaultFactory {
            root: root.clone(),
            youtube: false,
        }),
        output,
        Arc::new(checked(NativeMedia::open(), "reopen media")),
        gateway.clone(),
        Arc::new(GoogleHttp),
        Arc::new(AiHttp),
    ));
    let _stop_reopened = StopExecution(reopened.clone());
    checked(reopened.platform_refresh(), "restore pipeline session");
    thread::sleep(Duration::from_millis(300));
    let restored = wait_job(&reopened, &job.id, Duration::from_secs(2), |j, idle| {
        idle && j.state == JobState::Paused
    });
    assert_eq!(restored.ai_requests["text"].key, request.key);
    assert_eq!(
        restored.ai_requests["text"].fingerprint,
        request.fingerprint
    );
    assert!(restored.title.is_empty());
    checked(
        reopened.run_batch(vec![job.id.clone()], BatchAction::Resume),
        "explicit resume",
    );
    let finished = wait_job(&reopened, &job.id, Duration::from_secs(600), |j, idle| {
        idle && j.state == JobState::Ready
    });
    assert_eq!(gateway.calls.load(Ordering::SeqCst), 1);
    assert_eq!(finished.stage_index, 4);
    assert_eq!(finished.stage_count, 4);
    assert_eq!(finished.ai_requests["text"].key, request.key);
    assert_eq!(
        finished.ai_requests["text"].fingerprint,
        request.fingerprint
    );
    assert_eq!(finished.ai_requests["text"].state, RequestState::Complete);
    assert_eq!(finished.ai_requests["cover"].state, RequestState::Complete);
    assert_eq!(
        Sha256::digest(fs::read(&finished.reference_path).expect("reused reference")),
        reference_hash
    );
    assert_eq!(
        fs::metadata(&finished.reference_path)
            .expect("reused metadata")
            .modified()
            .expect("reused time"),
        reference_modified
    );
    assert_eq!(
        image::image_dimensions(&finished.cover_path).expect("pipeline cover"),
        (1920, 1080)
    );
    let original = Path::new(&finished.cover_path).with_file_name("received.bin");
    assert!(original.is_file());
    let exported = checked(reopened.export_job(&job.id), "export real generated copy");
    assert!(
        fs::read_to_string(&exported)
            .expect("UTF-8 export")
            .contains(&finished.title)
    );
    let logout = checked(reopened.platform_logout(), "pipeline logout");
    assert!(logout.local_cleared && logout.remote_revoked);
    fs::write(run.join("result.json"), serde_json::to_vec_pretty(&json!({
        "jobId":job.id,"requests":finished.ai_requests,"coverPath":finished.cover_path,"originalPath":original,"exported":exported,
        "checks":["ordinary local import with exact sidecar", "add does not execute", "local deduplication", "demo external-work rejection", "whole-batch rejection", "real four-stage prepare", "real FFmpeg reference", "busy logout rejection", "pause after actual upstream result", "late result not committed", "reopen without auto-start", "resume installs received text without another POST", "reference reused", "1920x1080 cover and original saved", "UTF-8 copy export", "own-session logout"],
        "pausedRequest":request,"controlledResponseDelivery":true,"uploaded":false,"credentialsIncluded":false,
    })).expect("pipeline evidence")).expect("write pipeline evidence");
    println!(
        "Live pipeline result: {}",
        run.join("result.json").display()
    );
}
