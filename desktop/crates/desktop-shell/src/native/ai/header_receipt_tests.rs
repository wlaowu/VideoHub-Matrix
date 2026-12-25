use super::*;
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex, mpsc},
    thread,
};
use videobuddy_youtube_core::publisher::{AiPacking, Job, SecretStorage, TextProvider, Workspace};

#[derive(Default)]
struct TestSecrets(Mutex<Vec<u8>>);
impl SecretStorage for TestSecrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, bytes: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = bytes.to_vec();
        Ok(())
    }
}

#[test]
fn html_502_after_acceptance_preserves_original_key_and_never_posts_again_after_reopen() {
    const SECRET: &str = "synthetic-private-key";
    const FACTS: &str = "synthetic-private-prompt-for-header-receipt-test";
    const HEADER_ID: &str = "upstream-header-17";
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(TestSecrets::default());
    let open = || {
        Workspace::open(
            dir.path(),
            &dir.path().join("out"),
            None,
            secrets.clone(),
            false,
        )
        .unwrap()
    };
    let store = open();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    server.set_nonblocking(true).unwrap();
    store
        .update_settings(|s| {
            s.ai_base_url = format!("http://{}/v1", server.local_addr().unwrap());
            s.text_provider = TextProvider::Api;
            s.text_model = "writer".into();
            s.image_model = "poster".into();
            Ok(())
        })
        .unwrap();
    store.set_secret("openai_key", Some(&SECRET)).unwrap();
    let job = store
        .add(Job {
            facts: FACTS.into(),
            ..Job::default()
        })
        .unwrap();
    let (sent, headers) = mpsc::channel();
    let (release, blocked) = mpsc::channel();
    let finished = AtomicBool::new(false);
    let done = &finished;
    let posts = Mutex::new(Vec::new());
    let recorded = &posts;
    let limit = Duration::from_secs(10);
    thread::scope(|scope| {
        scope.spawn(move || {
            for path in ["GET /v1/models ", "POST /v1/responses "] {
                let deadline = Instant::now() + limit;
                let mut socket = loop {
                    match server.accept() {
                        Ok((socket, _)) => break socket,
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline => thread::sleep(Duration::from_millis(5)),
                        Err(e) => panic!("expected loopback request to {path}: {e}"),
                    }
                };
                socket.set_nonblocking(false).unwrap();
                socket.set_read_timeout(Some(limit)).unwrap();
                let mut reader = BufReader::new(&socket);
                let mut lines = String::new();
                while !lines.ends_with("\r\n\r\n") {
                    assert!(reader.read_line(&mut lines).unwrap() > 0);
                }
                assert!(lines.starts_with(path));
                if path.starts_with("GET") {
                    let body = r#"{"data":[{"id":"writer","capabilities":["text"]},{"id":"poster","capabilities":["image"]}]}"#;
                    write!(socket,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                } else {
                    let length = lines.lines().find_map(|line| line.to_ascii_lowercase().strip_prefix("content-length: ")?.parse().ok()).unwrap();
                    let mut payload = vec![0;length];
                    reader.read_exact(&mut payload).unwrap();
                    assert!(String::from_utf8(payload).unwrap().contains(FACTS));
                    let key = lines.lines().find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("idempotency-key").then(|| value.trim().to_owned())
                    }).unwrap();
                    recorded.lock().unwrap().push(key);
                    const BODY: &str = "<html>502 Bad Gateway</html>";
                    // The provider accepted the POST, but the reverse proxy returns HTML.
                    write!(socket,"HTTP/1.1 502 Bad Gateway\r\nX-Request-ID: {SECRET}\r\nX-Oneapi-Request-Id: {HEADER_ID}\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", BODY.len()).unwrap();
                    sent.send(()).unwrap();
                    blocked.recv_timeout(limit).unwrap();
                    socket.write_all(BODY.as_bytes()).unwrap();
                }
            }
            let deadline = Instant::now() + limit;
            while !done.load(Ordering::SeqCst) && Instant::now() < deadline {
                match server.accept() {
                    Ok((mut socket, _)) => {
                        socket.set_read_timeout(Some(limit)).unwrap();
                        let mut line = String::new();
                        BufReader::new(&socket).read_line(&mut line).unwrap();
                        if line.starts_with("POST ") {
                            recorded.lock().unwrap().push(line);
                        }
                        socket.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(error) => panic!("unexpected loopback error: {error}"),
                }
            }
        });
        let pending = scope.spawn(|| {
            AiPacking::new(Arc::new(AiHttp)).generate_text(&store, &job.id, &AtomicBool::new(false))
        });
        headers.recv_timeout(limit).unwrap();
        let reader = open();
        let record = reader.get(&job.id).unwrap().ai_requests["text"].clone();
        assert!(record.upstream_request_id.is_none());
        let receipt = reader.ai_header_receipt(&record.key);
        let deadline = Instant::now() + limit;
        while receipt.read().unwrap().is_none() {
            assert!(
                Instant::now() < deadline,
                "header was not persisted before the body"
            );
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(receipt.read().unwrap().as_deref(), Some(HEADER_ID));
        let recovery = AiPacking::new(Arc::new(AiHttp))
            .generate_text(&reader, &job.id, &AtomicBool::new(false))
            .unwrap_err();
        assert_eq!(recovery.code, "ai_request_pending");
        assert_eq!(recovery.upstream_request_id.as_deref(), Some(HEADER_ID));
        assert!(!pending.is_finished());
        assert!(
            reader
                .ai_header_receipt("unrelated")
                .read()
                .unwrap()
                .is_none()
        );
        receipt.record(HEADER_ID).unwrap();
        assert!(receipt.record("conflicting-header").is_err());
        let files = fs::read_dir(dir.path().join("ai-header-receipts"))
            .unwrap()
            .collect::<std::io::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(files.len(), 1);
        let filename = files[0].file_name().into_string().unwrap();
        assert_eq!(filename.len(), 64);
        assert!(filename.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(!filename.contains(&record.key));
        assert_eq!(fs::read(files[0].path()).unwrap(), HEADER_ID.as_bytes());
        release.send(()).unwrap();
        let error = pending.join().unwrap().unwrap_err();
        assert_eq!(error.code, "ai_result_unknown");
        assert!(error.message.contains("HTTP 502"));
        assert!(!error.message.contains(SECRET) && !error.message.contains(HEADER_ID));
        let reopened = open();
        let saved = reopened.get(&job.id).unwrap().ai_requests["text"].clone();
        assert_eq!(saved.key, record.key);
        assert_eq!(saved.outcome, Some(PaidOutcome::SentOutcomeUnknown));
        assert_eq!(
            saved.state,
            videobuddy_youtube_core::publisher::RequestState::Pending
        );
        let recovered = AiPacking::new(Arc::new(AiHttp))
            .generate_text(&reopened, &job.id, &AtomicBool::new(false))
            .unwrap_err();
        finished.store(true, Ordering::SeqCst);
        assert_eq!(recovered.code, "ai_request_pending");
        assert_eq!(
            posts.lock().unwrap().as_slice(),
            std::slice::from_ref(&record.key),
            "exactly one POST under the original key"
        );
        assert_eq!(error.upstream_request_id.as_deref(), Some(HEADER_ID));
        assert_eq!(
            open()
                .ai_header_receipt(&record.key)
                .read()
                .unwrap()
                .as_deref(),
            Some(HEADER_ID)
        );
    });
}

#[test]
fn image_receipt_accepts_echoed_idempotency_key_and_preserves_first_header_on_conflict() {
    let dir = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        dir.path(),
        &dir.path().join("out"),
        None,
        Arc::new(TestSecrets::default()),
        false,
    )
    .unwrap();
    let receipt = store.ai_header_receipt("local-test");
    for (header, conflict) in [
        ("X-Request-ID: local-test\r\n", false),
        ("X-Request-ID: different-id\r\n", true),
    ] {
        let (connection, server) = super::tests::loopback_reply("{}", header, false);
        let result = AiHttp.direct_generation(
            &connection,
            DirectAiOperation::Image(None),
            &serde_json::json!({"prompt":"synthetic-private-prompt"}),
            "local-test",
            &receipt,
            &AtomicBool::new(false),
        );
        if conflict {
            let error = result.unwrap_err();
            assert_eq!(error.code, "ai_result_unknown");
            assert_eq!(error.upstream_request_id.as_deref(), Some("different-id"));
        } else {
            assert_eq!(
                videobuddy_youtube_core::publisher::take_ai_upstream_request_id(
                    &mut result.unwrap()
                )
                .as_deref(),
                Some("local-test")
            );
        }
        server.join().unwrap();
        assert_eq!(receipt.read().unwrap().as_deref(), Some("local-test"));
    }
}

#[test]
fn chat_request_ids_do_not_echo_messages_or_reference_data() {
    use serde_json::json;
    let stop = std::sync::atomic::AtomicBool::new(false);
    let payload = json!({"model":"test-chat","messages":[
        {"role":"system","content":"private-instructions"},
        {"role":"user","content":[
            {"type":"text","text":"secret-story"},
            {"type":"image_url","image_url":{"url":"data:image/jpeg;base64,cG9zdGVy"}}
        ]}
    ]});
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let connection = AiConnection {
        base_url: format!("http://{}/api/v3", listener.local_addr().unwrap()),
        proxy: String::new(),
        key: "private-channel-key".into(),
    };
    let handle = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut reader = BufReader::new(&mut socket);
        let mut request = String::new();
        while !request.ends_with("\r\n\r\n") {
            assert!(reader.read_line(&mut request).unwrap() > 0);
        }
        let length = request
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("content-length: ")?
                    .parse()
                    .ok()
            })
            .unwrap();
        let mut bytes = vec![0; length];
        reader.read_exact(&mut bytes).unwrap();
        assert!(String::from_utf8(bytes).unwrap().contains("secret-story"));
        socket.write_all(b"HTTP/1.1 200 OK\r\nX-Request-ID: secret-story\r\nX-Oneapi-Request-Id: real-chat-id\r\nContent-Length: 20\r\nConnection: close\r\n\r\n{").unwrap();
        request
    });
    let trace = AiTrace::new(&connection, "chat/completions", Some(&payload), None);
    assert!(trace.is_sensitive("private-instructions"));
    assert!(trace.is_sensitive("secret-story"));
    assert!(trace.is_sensitive("cG9zdGVy"));
    assert!(trace.is_sensitive(&connection.key));
    assert!(!trace.is_sensitive("real-chat-id"));

    let dir = tempfile::tempdir().unwrap();
    let store = Workspace::open(
        dir.path(),
        dir.path(),
        None,
        Arc::new(TestSecrets::default()),
        false,
    )
    .unwrap();
    let receipt = store.ai_header_receipt("local-chat-id");
    let error = send_generation(
        &connection,
        DirectAiOperation::Chat,
        &payload,
        "local-chat-id",
        Some(&receipt),
        &stop,
    )
    .unwrap_err();
    let request = handle.join().unwrap();
    assert!(request.starts_with("POST /api/v3/chat/completions HTTP/1.1"));
    assert_eq!(error.code, "ai_result_unknown");
    assert_eq!(error.upstream_request_id.as_deref(), Some("real-chat-id"));
    assert_eq!(receipt.read().unwrap().as_deref(), Some("real-chat-id"));
    let diagnostic = error.diagnostic.unwrap();
    assert!(diagnostic.contains("local-chat-id"));
    assert!(!diagnostic.contains("secret-story") && !diagnostic.contains("cG9zdGVy"));
}
