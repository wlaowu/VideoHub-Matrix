use super::super::{ai::AiHttp, google::GoogleHttp, media::NativeMedia};
use super::*;
use base64::Engine;
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{Action, BrandingAction, Job, JobState, RequestState};

mod paid_outcomes;

struct Server {
    origin: String,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
    calls: Arc<Mutex<Vec<Value>>>,
}
impl Server {
    fn new(raw: Vec<u8>) -> Self {
        Self::with_generation_response(raw, None)
    }
    fn with_generation_response(raw: Vec<u8>, truncate: Option<&'static str>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let stop = Arc::new(AtomicBool::new(false));
        let signal = stop.clone();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let received = calls.clone();
        let worker = thread::spawn(move || {
            while !signal.load(Ordering::SeqCst) {
                let (mut socket, _) = match listener.accept() {
                    Ok(s) => s,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5));
                        continue;
                    }
                    Err(e) => panic!("listener {e}"),
                };
                socket.set_nonblocking(false).unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut part = [0; 8192];
                let mut end = 0;
                let mut length = 0;
                loop {
                    let n = socket.read(&mut part).unwrap();
                    if n == 0 {
                        break;
                    }
                    bytes.extend_from_slice(&part[..n]);
                    assert!(bytes.len() < 1_000_000);
                    if end == 0
                        && let Some(position) = bytes.windows(4).position(|b| b == b"\r\n\r\n")
                    {
                        end = position + 4;
                        let header = String::from_utf8_lossy(&bytes[..end]);
                        length = header
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|s| s.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                    }
                    if end > 0 && bytes.len() >= end + length {
                        break;
                    }
                }
                let header = String::from_utf8_lossy(&bytes[..end]);
                let path = header.split_whitespace().nth(1).unwrap();
                let body = &bytes[end..end + length];
                let lower = header.to_ascii_lowercase();
                let license = path.starts_with("/api/v5/");
                let encoded = if license {
                    assert!(path.ends_with("/login") || path.ends_with("/me"));
                    if path.ends_with("/me") {
                        assert!(
                            lower.contains(&format!("authorization: bearer {}", "a".repeat(64)))
                        );
                        assert!(!lower.contains("synthetic-api-key"));
                    }
                    let data = json!({"productId":"publisher","account":{"id":"synthetic-owner","email":"test@example.test"},"session":{"id":"native-session","expiresAt":"2099-01-01T00:00:00Z"},"access":{"state":"active","expiresAt":null,"operatorExempt":false,"canStart":true},"sessionToken":"a".repeat(64)});
                    serde_json::to_vec(&json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":data})).unwrap()
                } else {
                    assert!(lower.contains("authorization: bearer synthetic-api-key"));
                    assert!(!lower.contains(&"a".repeat(64)));
                    if truncate.is_some_and(|prefix| path.starts_with(prefix))
                        && header.starts_with("POST ")
                    {
                        let key = header
                            .lines()
                            .find_map(|line| {
                                let (name, value) = line.split_once(':')?;
                                name.eq_ignore_ascii_case("idempotency-key")
                                    .then(|| value.trim())
                            })
                            .expect("paid POST must carry a key");
                        received
                            .lock()
                            .unwrap()
                            .push(json!({"path":path,"key":key}));
                        socket.write_all(b"HTTP/1.1 200 OK\r\nX-Request-ID: trace-local-test\r\nContent-Type: application/json\r\nContent-Length: 300\r\nConnection: close\r\n\r\n{").unwrap();
                        continue;
                    }
                    let result = match path {
                        "/v1/models" => {
                            json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"image","capabilities":["image"]}]})
                        }
                        "/v1/responses" => {
                            let input: Value = serde_json::from_slice(body).unwrap();
                            assert_eq!(input["model"], "writer");
                            received.lock().unwrap().push(json!({"path":path}));
                            let mut content = json!({"title":"原剧依据标题","description":"测试剧情介绍","cover_prompt":"基于角色和冲突的横版封面"});
                            if input["text"]["format"]["name"] == "publication_materials" {
                                content["edits"] = json!([]);
                            }
                            json!({"output_text":content.to_string()})
                        }
                        "/v1/images/generations" | "/v1/images/edits" => {
                            let text = String::from_utf8_lossy(body);
                            if path.ends_with("edits") {
                                assert!(
                                    text.contains("reference.jpg") || text.contains("avatar.jpg")
                                );
                            } else {
                                let input: Value = serde_json::from_slice(body).unwrap();
                                assert_eq!(input["model"], "image");
                            }
                            received.lock().unwrap().push(json!({"path":path}));
                            json!({"data":[{"b64_json":base64::engine::general_purpose::STANDARD.encode(&raw)}]})
                        }
                        _ => panic!("unhandled synthetic path {path}"),
                    };
                    if path != "/v1/models" {
                        assert!(lower.contains("idempotency-key:"));
                    }
                    serde_json::to_vec(&result).unwrap()
                };
                write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",encoded.len()).unwrap();
                socket.write_all(&encoded).unwrap();
            }
        });
        Self {
            origin,
            stop,
            worker: Some(worker),
            calls,
        }
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(w) = self.worker.take() {
            let result = w.join();
            if !thread::panicking() {
                assert!(result.is_ok(), "synthetic server worker failed");
            }
        }
    }
}
fn open(root: &Path, output: &Path) -> PublisherDesktop {
    let account = DesktopAccount::open(
        root,
        Arc::new(DpapiVault::new(
            root.join("accounts-secure"),
            "VideoPublisherDesktop.PlatformAccount.v1",
        )),
        Arc::new(PlatformHttp),
    )
    .unwrap();
    PublisherDesktop::new(
        account,
        Arc::new(VaultFactory {
            root: root.into(),
            youtube: false,
        }),
        output.into(),
        Arc::new(NativeMedia::open().unwrap()),
        Arc::new(AiHttp),
        Arc::new(GoogleHttp),
        Arc::new(AiHttp),
    )
}
fn idle(desktop: &PublisherDesktop) {
    let end = Instant::now() + Duration::from_secs(40);
    loop {
        let s = desktop.snapshot().unwrap();
        if !s.background_work.tasks && !s.background_work.branding {
            return;
        }
        assert!(Instant::now() < end, "isolated pipeline deadline");
        thread::sleep(Duration::from_millis(25));
    }
}
#[test]
fn v060_real_http_dpapi_dual_auth_queue_cover_branding_and_reopen() {
    let root = tempfile::tempdir().unwrap();
    let app = root.path().join("app");
    let output = root.path().join("output");
    let mut buffer = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(320, 180, image::Rgb([40, 90, 130]))
        .write_to(&mut buffer, image::ImageFormat::Png)
        .unwrap();
    let original = buffer.into_inner();
    let server = Server::new(original.clone());
    let desktop = open(&app, &output);
    desktop.platform_configure(&server.origin, "").unwrap();
    desktop
        .platform_login("test@example.test", "synthetic-password")
        .unwrap();
    desktop
        .save_services(
            videobuddy_youtube_core::publisher::ServiceEdit {
                text_provider: Some(videobuddy_youtube_core::publisher::TextProvider::Api),
                ai_base_url: Some(format!("{}/v1", server.origin)),
                text_model: Some("writer".into()),
                image_model: Some("image".into()),
                ..Default::default()
            },
            "synthetic-api-key",
        )
        .unwrap();
    let account = DesktopAccount::open(
        &app,
        Arc::new(DpapiVault::new(
            app.join("accounts-secure"),
            "VideoPublisherDesktop.PlatformAccount.v1",
        )),
        Arc::new(PlatformHttp),
    )
    .unwrap();
    account.refresh().unwrap();
    let path = account.workspace_path().unwrap();
    let store = account
        .open_workspace(
            &output,
            Arc::new(DpapiVault::new(
                path.join("secure"),
                "VideoPublisherDesktop.Workspace.v1",
            )),
        )
        .unwrap();
    let reference = root.path().join("reference.png");
    fs::write(&reference, &original).unwrap();
    let job=store.add(Job{facts:"合成的原剧依据具有完整人物关系、戏剧冲突和情节发展，用于验证当前账号平台 AI 与本机持久化流程。".into(),reference_path:reference.to_string_lossy().into(),..Default::default()}).unwrap();
    drop(store);
    drop(account);
    desktop.run_job(&job.id, Action::Text).unwrap();
    idle(&desktop);
    let snapshot = desktop.snapshot().unwrap();
    let generated = &snapshot
        .jobs
        .iter()
        .find(|j| j.job.id == job.id)
        .unwrap()
        .job;
    assert_ne!(generated.state, JobState::Error);
    assert_eq!(generated.title, "原剧依据标题");
    desktop.run_job(&job.id, Action::Cover).unwrap();
    idle(&desktop);
    let snapshot = desktop.snapshot().unwrap();
    let generated = &snapshot
        .jobs
        .iter()
        .find(|j| j.job.id == job.id)
        .unwrap()
        .job;
    assert_eq!(generated.ai_requests["cover"].state, RequestState::Complete);
    assert_eq!(
        image::open(&generated.cover_path)
            .unwrap()
            .to_rgb8()
            .dimensions(),
        (1920, 1080)
    );
    desktop
        .generate_branding("山河旅行影像", "自然风格与深绿配色", BrandingAction::Both)
        .unwrap();
    idle(&desktop);
    let snapshot = desktop.snapshot().unwrap();
    let draft = snapshot
        .settings
        .as_ref()
        .unwrap()
        .channel_branding
        .as_ref()
        .unwrap();
    assert_eq!(draft.state, "ready", "{}", draft.message);
    assert!(draft.platform_ai_requests.is_empty());
    assert!(draft.banner_safe_layout.is_none());
    let revision = draft.banner_local_revision.clone();
    let folder = desktop.branding_folder().unwrap();

    assert_eq!(
        image::open(folder.join("avatar.jpg"))
            .unwrap()
            .to_rgb8()
            .dimensions(),
        (800, 800)
    );
    assert_eq!(
        image::open(folder.join("banner.jpg"))
            .unwrap()
            .to_rgb8()
            .dimensions(),
        (2560, 1440)
    );
    assert_eq!(
        fs::read(folder.join(format!("avatar-{}.source", draft.requests["avatar"].key))).unwrap(),
        original
    );
    drop(desktop);
    let reopened = open(&app, &output);
    reopened.platform_refresh().unwrap();
    let snapshot = reopened.snapshot().unwrap();
    assert_eq!(
        snapshot
            .settings
            .unwrap()
            .channel_branding
            .unwrap()
            .banner_local_revision,
        draft.banner_local_revision
    );
    assert_eq!(
        server
            .calls
            .lock()
            .unwrap()
            .iter()
            .map(|b| b["path"].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec![
            "/v1/responses",
            "/v1/images/edits",
            "/v1/images/generations",
            "/v1/images/edits"
        ]
    );
    assert!(snapshot.has_api_key);
    assert!(!revision.is_empty());
}
