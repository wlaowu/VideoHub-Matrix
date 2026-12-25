use super::*;
use serde_json::Value;
use std::{
    io::{Read, Write},
    sync::Mutex,
};
use videobuddy_youtube_core::local_ai::{
    LocalVault, SubscriptionGateway, SubscriptionOperation, SubscriptionReply,
};

#[derive(Default)]
struct Vault(Mutex<Option<Value>>);
impl LocalVault for Vault {
    fn read(&self) -> Result<Option<Value>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &Value) -> Result<()> {
        *self.0.lock().unwrap() = Some(value.clone());
        Ok(())
    }
}
struct Offline;
impl SubscriptionGateway for Offline {
    fn request(&self, _: SubscriptionOperation, _: &AtomicBool) -> Result<SubscriptionReply> {
        panic!("unexpected external operation")
    }
    fn stream(
        &self,
        _: &str,
        _: &Value,
        _: &AtomicBool,
        _: &mut dyn FnMut(&[u8]) -> Result<bool>,
    ) -> Result<()> {
        panic!("unexpected external generation")
    }
}
fn request(
    server: &Server,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: &str,
) -> (u16, String, Value) {
    let bytes = raw_request(server, method, path, headers, body.as_bytes());
    let (head, body) = bytes.split_once("\r\n\r\n").unwrap();
    (
        head.split_whitespace().nth(1).unwrap().parse().unwrap(),
        head.into(),
        serde_json::from_str(body).unwrap_or(Value::Null),
    )
}
fn raw_request(
    server: &Server,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) -> String {
    let mut socket = TcpStream::connect(server.listener.local_addr().unwrap()).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    write!(
        socket,
        "{method} {path} HTTP/1.1\r\nHost: {}\r\nContent-Length: {}\r\n",
        server.origin.trim_start_matches("http://"),
        body.len()
    )
    .unwrap();
    for (name, value) in headers {
        write!(socket, "{name}: {value}\r\n").unwrap();
    }
    socket.write_all(b"\r\n").unwrap();
    socket.write_all(body).unwrap();
    let mut bytes = String::new();
    socket.read_to_string(&mut bytes).unwrap();
    bytes
}
#[test]
fn accepted_windows_connection_waits_for_delayed_headers_and_fragmented_bootstrap() {
    let clock = Arc::new(videobuddy_youtube_core::local_ai::SystemClock);
    let provider = Arc::new(
        Provider::new(Arc::new(Vault::default()), Arc::new(Offline), clock.clone()).unwrap(),
    );
    let assets = tempfile::tempdir().unwrap();
    let server = Arc::new(Server::bind(0, provider, None, clock, assets.path().into()).unwrap());
    let stop = Arc::new(AtomicBool::new(false));
    let worker = {
        let server = server.clone();
        let stop = stop.clone();
        thread::spawn(move || server.run(stop).unwrap())
    };
    let result = (|| -> std::io::Result<String> {
        let mut client = TcpStream::connect(server.listener.local_addr()?)?;
        client.set_read_timeout(Some(Duration::from_secs(5)))?;
        thread::sleep(Duration::from_millis(160));
        client.write_all(b"POST /local/bootstrap HTTP/1.1\r\n")?;
        thread::sleep(Duration::from_millis(100));
        let body = json!({"ticket":server.sessions.launch_ticket().unwrap().unwrap()}).to_string();
        write!(
            client,
            "Host: {}\r\nOrigin: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            server.origin.trim_start_matches("http://"),
            server.origin,
            body.len()
        )?;
        client.write_all(&body.as_bytes()[..10])?;
        thread::sleep(Duration::from_millis(100));
        client.write_all(&body.as_bytes()[10..])?;
        let mut reply = String::new();
        client.read_to_string(&mut reply)?;
        Ok(reply)
    })();
    stop.store(true, Ordering::SeqCst);
    worker.join().unwrap();
    let reply = result.unwrap();
    assert!(
        reply.starts_with("HTTP/1.1 200"),
        "delayed valid bootstrap must not fail before its input arrives"
    );
    assert!(reply.contains("Set-Cookie: vb_ui="));
    let body: Value = serde_json::from_str(reply.split_once("\r\n\r\n").unwrap().1).unwrap();
    assert!(body["csrf"].as_str().is_some_and(|s| !s.is_empty()));
}

#[test]
fn loopback_launch_csrf_api_key_and_duplicate_headers_no_upstream() {
    let clock = Arc::new(videobuddy_youtube_core::local_ai::SystemClock);
    let provider = Arc::new(
        Provider::new(Arc::new(Vault::default()), Arc::new(Offline), clock.clone()).unwrap(),
    );
    let key = provider.local_key().unwrap();
    let assets = tempfile::tempdir().unwrap();
    let server = Arc::new(Server::bind(0, provider, None, clock, assets.path().into()).unwrap());
    let ticket = server.sessions.launch_ticket().unwrap().unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let worker = {
        let server = server.clone();
        let stop = stop.clone();
        thread::spawn(move || server.run(stop).unwrap())
    };
    assert_eq!(
        request(&server, "GET", "/health", &[], "").2["service"],
        "VideoPublisherDesktopLocalAI"
    );
    assert_eq!(
        request(&server, "GET", "/health", &[("Host", "attacker")], "").0,
        403
    );
    assert_eq!(
        request(
            &server,
            "GET",
            "/health",
            &[("Origin", "https://attacker.test")],
            ""
        )
        .0,
        403
    );
    assert_eq!(request(&server, "OPTIONS", "/v1/responses", &[], "").0, 403);
    assert_eq!(request(&server, "GET", "/local/status", &[], "").0, 401);
    let body = json!({"ticket":ticket}).to_string();
    let origin = server.origin.as_str();
    assert_eq!(
        request(
            &server,
            "POST",
            "/local/bootstrap",
            &[("Content-Type", "application/json")],
            &body
        )
        .0,
        403
    );
    let (status, headers, data) = request(
        &server,
        "POST",
        "/local/bootstrap",
        &[("Content-Type", "application/json"), ("Origin", origin)],
        &body,
    );
    assert_eq!(status, 200);
    let cookie = headers
        .lines()
        .find_map(|s| s.strip_prefix("Set-Cookie: "))
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    assert!(headers.contains("HttpOnly; SameSite=Strict"));
    assert!(!headers.contains("Access-Control-Allow-Origin"));
    assert_eq!(
        request(
            &server,
            "POST",
            "/local/bootstrap",
            &[("Content-Type", "application/json"), ("Origin", origin)],
            &body
        )
        .0,
        401
    );
    assert_eq!(
        request(
            &server,
            "POST",
            "/local/key",
            &[
                ("Content-Type", "application/json"),
                ("Origin", origin),
                ("Cookie", cookie)
            ],
            "{}"
        )
        .2["error"]["code"],
        "invalid_csrf"
    );
    let csrf = data["csrf"].as_str().unwrap();
    let mutation = [
        ("Content-Type", "application/json"),
        ("Origin", origin),
        ("Cookie", cookie),
        ("X-Local-CSRF", csrf),
    ];
    assert_eq!(
        request(&server, "POST", "/local/key", &mutation, "{}").2["key"],
        key
    );
    let authorization = format!("Bearer {key}");
    assert_eq!(
        request(
            &server,
            "GET",
            "/v1/capabilities",
            &[("Authorization", &authorization)],
            ""
        )
        .2["image"],
        false
    );
    assert_eq!(
        request(
            &server,
            "GET",
            "/v1/capabilities",
            &[
                ("Authorization", &authorization),
                ("Authorization", &authorization)
            ],
            ""
        )
        .0,
        401
    );
    assert_eq!(
        request(
            &server,
            "POST",
            "/v1/responses",
            &[
                ("Authorization", &authorization),
                ("Content-Type", "application/json"),
                ("Transfer-Encoding", "chunked")
            ],
            "{}"
        )
        .2["error"]["code"],
        "invalid_transfer"
    );
    assert_eq!(
        request(&server, "POST", "/local/rotate-key", &mutation, "{}").0,
        200
    );
    assert_eq!(
        request(
            &server,
            "GET",
            "/v1/capabilities",
            &[("Authorization", &authorization)],
            ""
        )
        .0,
        401
    );
    assert_eq!(
        request(&server, "GET", "/auth/callback?state=a&state=b", &[], "").2["error"]["code"],
        "invalid_callback"
    );
    assert!(
        Server::bind(
            server.listener.local_addr().unwrap().port(),
            server.provider.clone(),
            None,
            server.clock.clone(),
            assets.path().into()
        )
        .is_err()
    );
    stop.store(true, Ordering::SeqCst);
    worker.join().unwrap();
}
#[test]
fn multipart_binary_and_duplicate_parts_and_oversized_json_are_rejected() {
    let raw=b"preamble\r\n--xyz\r\nContent-Disposition: form-data; name=\"prompt\"\r\n\r\nhello\r\n--xyz\r\nContent-Disposition: form-data; name=\"image\"; filename=\"test.png\"\r\nContent-Type: image/png\r\n\r\n\x00\xff\x01\r\n--xyz--\r\n";
    let req = Request {
        method: "POST".into(),
        target: "/".into(),
        headers: vec![
            (
                "content-type".into(),
                "multipart/form-data; boundary=\"xyz\"".into(),
            ),
            ("content-length".into(), raw.len().to_string()),
        ],
    };
    let (fields, image) = multipart::read(&req, &mut &raw[..]).unwrap();
    assert_eq!(fields["prompt"], "hello");
    assert_eq!(image, [0, 255, 1]);
    let duplicate=b"--xyz\r\nContent-Disposition: form-data; name=image\r\n\r\na\r\n--xyz\r\nContent-Disposition: form-data; name=image\r\n\r\nb\r\n--xyz--\r\n";
    let mut req = req;
    req.headers[1].1 = duplicate.len().to_string();
    assert_eq!(
        multipart::read(&req, &mut &duplicate[..]).unwrap_err().code,
        "invalid_multipart"
    );
    req.headers = vec![
        ("content-type".into(), "application/json".into()),
        ("content-length".into(), "131073".into()),
    ];
    assert_eq!(req.json(&mut &b""[..]).unwrap_err().status, 413);
}

#[test]
fn local_font_assets_keep_mime_csp_and_directory_boundary() {
    let clock = Arc::new(videobuddy_youtube_core::local_ai::SystemClock);
    let provider = Arc::new(
        Provider::new(Arc::new(Vault::default()), Arc::new(Offline), clock.clone()).unwrap(),
    );
    let directory = tempfile::tempdir().unwrap();
    let assets = directory.path().join("control");
    std::fs::create_dir_all(assets.join("assets")).unwrap();
    let bytes = b"wOF2\0\xffsynthetic-font-bytes";
    std::fs::write(assets.join("assets/test.woff2"), bytes).unwrap();
    std::fs::write(directory.path().join("outside.woff2"), bytes).unwrap();
    std::fs::write(assets.join("assets/private.json"), b"{}").unwrap();
    let server = Server::bind(0, provider, None, clock, assets).unwrap();
    let mut output = Vec::new();
    server.asset("/assets/test.woff2", &mut output).unwrap();
    let boundary = output
        .windows(4)
        .position(|value| value == b"\r\n\r\n")
        .unwrap()
        + 4;
    let headers = std::str::from_utf8(&output[..boundary]).unwrap();
    assert!(headers.contains("Content-Type: font/woff2\r\n"));
    assert!(headers.contains("Content-Security-Policy: default-src 'self';"));
    assert!(headers.contains("X-Content-Type-Options: nosniff"));
    assert_eq!(&output[boundary..], bytes);
    for path in [
        "/../outside.woff2",
        "/assets/%2e%2e/outside.woff2",
        "/assets/private.json",
    ] {
        assert_eq!(server.asset(path, &mut Vec::new()).unwrap_err().status, 404);
    }
}

#[test]
fn production_control_page_uses_real_rust_http_sessions_and_csrf() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let assets = root.join("dist-local-ai");
    assert!(
        assets.join("index.html").is_file(),
        "run npm.cmd run build:ai before native UI verification"
    );
    let clock = Arc::new(videobuddy_youtube_core::local_ai::SystemClock);
    let provider = Arc::new(
        Provider::new(Arc::new(Vault::default()), Arc::new(Offline), clock.clone()).unwrap(),
    );
    let server = Arc::new(Server::bind(0, provider, None, clock, assets).unwrap());
    let launch = server.launch_url().unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let worker = {
        let server = server.clone();
        let stop = stop.clone();
        thread::spawn(move || server.run(stop).unwrap())
    };
    let result = std::process::Command::new("node.exe")
        .arg(root.join("tests/native/local-ai-control.mjs"))
        .env("VIDEO_PUBLISHER_TEST_CONTROL_URL", launch)
        .env("NO_PROXY", "localhost,127.0.0.1,::1")
        .current_dir(&root)
        .output();
    stop.store(true, Ordering::SeqCst);
    worker.join().unwrap();
    let result = result.unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
}

struct Inference {
    truncated: AtomicBool,
    calls: std::sync::atomic::AtomicUsize,
}
impl SubscriptionGateway for Inference {
    fn request(&self, op: SubscriptionOperation, _: &AtomicBool) -> Result<SubscriptionReply> {
        match op {
            SubscriptionOperation::Models { token } => {
                assert_eq!(token, "synthetic-private-upstream");
                Ok(SubscriptionReply {
                    status: 200,
                    body: json!({"models":[{"slug":"test-model","display_name":"Test","visibility":"list"}]}),
                    request_id: None,
                })
            }
            _ => panic!("unexpected operation"),
        }
    }
    fn stream(
        &self,
        token: &str,
        payload: &Value,
        _: &AtomicBool,
        receive: &mut dyn FnMut(&[u8]) -> Result<bool>,
    ) -> Result<()> {
        assert_eq!(token, "synthetic-private-upstream");
        assert_eq!(payload["store"], false);
        assert_eq!(payload["stream"], true);
        self.calls.fetch_add(1, Ordering::SeqCst);
        receive(b"data: {\"type\":\"response.output_text.delta\",\"delta\":\"ok\"}\n\n")?;
        if !self.truncated.load(Ordering::SeqCst) {
            receive(b"data: {\"type\":\"response.completed\",\"response\":{\"id\":\"completed\",\"output\":[{\"content\":[{\"type\":\"output_text\",\"text\":\"ok\"}]}]}}\n\n")?;
        }
        Ok(())
    }
}
struct ImageFixture {
    bytes: Vec<u8>,
    calls: Arc<std::sync::atomic::AtomicUsize>,
}
impl videobuddy_youtube_core::local_ai::ImageBackend for ImageFixture {
    fn open<'a>(
        &self,
        reference: Option<&[u8]>,
        _: &'a AtomicBool,
    ) -> Result<Box<dyn videobuddy_youtube_core::local_ai::ImageSession + 'a>> {
        if let Some(reference) = reference {
            assert_eq!(reference, self.bytes);
        }
        Ok(Box::new(Self {
            bytes: self.bytes.clone(),
            calls: self.calls.clone(),
        }))
    }
    fn verify(&self, bytes: &[u8], maximum: Option<u64>) -> Result<(u32, u32)> {
        videobuddy_youtube_core::local_ai::ImageBackend::verify(
            &super::super::CodexBackend,
            bytes,
            maximum,
        )
    }
}
impl videobuddy_youtube_core::local_ai::ImageSession for ImageFixture {
    fn models(&mut self) -> Result<Vec<String>> {
        Ok(vec!["gpt-6-luna".into()])
    }
    fn image(&mut self, _: &str, _: &str) -> Result<Vec<u8>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(self.bytes.clone())
    }
    fn close(&mut self) -> Result<()> {
        Ok(())
    }
}
#[test]
fn actual_http_json_sse_and_reference_image_catalog_replay_and_auth_are_equivalent() {
    use base64::Engine;
    let clock = Arc::new(videobuddy_youtube_core::local_ai::SystemClock);
    let vault = Arc::new(Vault::default());
    vault.write(&json!({"version":1,"host_id":"urn:uuid:synthetic","local_key":"synthetic-local-key","active":"test-client","profiles":{"test-client":{"client_id":"test-client","subject":"test-person","access_token":"synthetic-private-upstream","scopes":[videobuddy_youtube_core::local_ai::DIRECT_SCOPE],"expires_at":clock.now()+3600.}}})).unwrap();
    let gateway = Arc::new(Inference {
        truncated: AtomicBool::new(false),
        calls: std::sync::atomic::AtomicUsize::new(0),
    });
    let provider = Arc::new(Provider::new(vault, gateway.clone(), clock.clone()).unwrap());
    let root = tempfile::tempdir().unwrap();
    let mut image = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(64, 36, image::Rgb([0, 0, 255]))
        .write_to(&mut image, image::ImageFormat::Png)
        .unwrap();
    let bytes = image.into_inner();
    let image_calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let images = ImageService::new(
        provider.clone(),
        Arc::new(super::super::EncryptedImageCache::new(
            root.path().join("images"),
        )),
        Arc::new(ImageFixture {
            bytes: bytes.clone(),
            calls: image_calls.clone(),
        }),
    );
    let server =
        Arc::new(Server::bind(0, provider, Some(images), clock, root.path().into()).unwrap());
    let stop = Arc::new(AtomicBool::new(false));
    let worker = {
        let server = server.clone();
        let stop = stop.clone();
        thread::spawn(move || server.run(stop).unwrap())
    };
    let headers = [
        ("Authorization", "Bearer synthetic-local-key"),
        ("Content-Type", "application/json"),
    ];
    let catalog = request(&server, "GET", "/v1/models", &headers, "");
    assert_eq!(catalog.0, 200);
    assert_eq!(catalog.2["data"][0]["capabilities"], json!(["text"]));
    assert_eq!(catalog.2["data"][1]["capabilities"], json!(["image"]));
    let body = json!({"model":"test-model","input":"test"});
    let result = request(
        &server,
        "POST",
        "/v1/responses",
        &headers,
        &body.to_string(),
    );
    assert_eq!(result.0, 200);
    assert_eq!(result.2["id"], "completed");
    let mut streamed = body;
    streamed["stream"] = json!(true);
    let raw = raw_request(
        &server,
        "POST",
        "/v1/responses",
        &headers,
        streamed.to_string().as_bytes(),
    );
    assert!(raw.contains("text/event-stream"));
    assert!(raw.contains("response.completed"));
    gateway.truncated.store(true, Ordering::SeqCst);
    let raw = raw_request(
        &server,
        "POST",
        "/v1/responses",
        &headers,
        streamed.to_string().as_bytes(),
    );
    assert!(raw.contains("stream_interrupted"));
    assert_eq!(raw.matches("HTTP/1.1").count(), 1);
    assert_eq!(gateway.calls.load(Ordering::SeqCst), 3);
    let mut multipart = Vec::new();
    for (name, value) in [
        ("model", "codex-image"),
        ("prompt", "生成剧情封面"),
        ("n", "1"),
        ("size", "2048x1152"),
    ] {
        write!(
            multipart,
            "--test-boundary\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        )
        .unwrap();
    }
    multipart.extend_from_slice(b"--test-boundary\r\nContent-Disposition: form-data; name=\"image\"; filename=\"ref.png\"\r\nContent-Type: image/png\r\n\r\n");
    multipart.extend_from_slice(&bytes);
    multipart.extend_from_slice(b"\r\n--test-boundary--\r\n");
    let image_headers = [
        ("Authorization", "Bearer synthetic-local-key"),
        (
            "Content-Type",
            "multipart/form-data; boundary=test-boundary",
        ),
        ("Idempotency-Key", "http-request-one"),
    ];
    let mut first = Value::Null;
    for index in 0..2 {
        let raw = raw_request(
            &server,
            "POST",
            "/v1/images/edits",
            &image_headers,
            &multipart,
        );
        assert!(raw.starts_with("HTTP/1.1 200"), "{raw}");
        let result: Value = serde_json::from_str(raw.split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(result["actual_dimensions"], json!([64, 36]));
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(result["data"][0]["b64_json"].as_str().unwrap())
                .unwrap(),
            bytes
        );
        if index == 0 {
            first = result;
        } else {
            assert_eq!(result, first);
        }
    }
    assert_eq!(image_calls.load(Ordering::SeqCst), 1);
    let tail = b"--test-boundary--\r\n";
    let mut duplicate = multipart[..multipart.len() - tail.len()].to_vec();
    duplicate.extend_from_slice(b"--test-boundary\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\ncodex-image\r\n--test-boundary--\r\n");
    let rejected = raw_request(
        &server,
        "POST",
        "/v1/images/edits",
        &image_headers,
        &duplicate,
    );
    assert!(rejected.starts_with("HTTP/1.1 400"));
    assert_eq!(image_calls.load(Ordering::SeqCst), 1);
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    for entry in std::fs::read_dir(root.path().join("images")).unwrap() {
        let disk = std::fs::read(entry.unwrap().path().join("credentials.dpapi")).unwrap();
        assert!(!disk.windows(encoded.len()).any(|b| b == encoded.as_bytes()));
    }
    let denied = request(
        &server,
        "POST",
        "/v1/images/generations",
        &[
            ("Authorization", "Bearer wrong"),
            ("Content-Type", "application/json"),
        ],
        "{}",
    );
    assert_eq!(denied.0, 401);
    assert_eq!(image_calls.load(Ordering::SeqCst), 1);
    let ticket = server.sessions.launch_ticket().unwrap().unwrap();
    let (_, head, _) = request(
        &server,
        "POST",
        "/local/bootstrap",
        &[
            ("Content-Type", "application/json"),
            ("Origin", &server.origin),
        ],
        &json!({"ticket":ticket}).to_string(),
    );
    let cookie = head
        .lines()
        .find_map(|s| s.strip_prefix("Set-Cookie: "))
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    let (_, head, data) = request(&server, "GET", "/local/status", &[("Cookie", cookie)], "");
    assert!(head.contains("Cache-Control: no-store"));
    assert!(!head.contains("Access-Control-Allow-Origin"));
    let status = data.to_string();
    assert!(!status.contains("synthetic-private"));
    assert!(!status.contains("synthetic-local-key"));
    stop.store(true, Ordering::SeqCst);
    worker.join().unwrap();
}
