use super::*;
use crate::native::{media::NativeMedia, secure::DpapiVault};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    net::TcpListener,
    path::Path,
    sync::{Arc, mpsc},
    thread,
};
use videobuddy_youtube_core::publisher::{
    AiPacking, JobState, Owner, PublisherDesktop, RequestState, SecretStorage, Workspace,
    WorkspaceSecrets,
};

struct TestVault(Arc<DpapiVault>);
impl WorkspaceSecrets for TestVault {
    fn workspace(&self, _: &Path) -> Arc<dyn SecretStorage> {
        self.0.clone()
    }
    fn legacy(&self) -> Arc<dyn SecretStorage> {
        self.0.clone()
    }
}

// Keep the original URL in the request fingerprint; route test traffic to a dynamic local port.
struct LoopbackGateway {
    original: String,
    local: String,
}
impl LoopbackGateway {
    fn route(&self, connection: &AiConnection) -> AiConnection {
        assert_eq!(connection.base_url, self.original);
        AiConnection {
            base_url: self.local.clone(),
            proxy: String::new(),
            key: connection.key.clone(),
        }
    }
}
impl AiGateway for LoopbackGateway {
    fn models(
        &self,
        connection: &AiConnection,
        purpose: AiProbe,
        stop: &AtomicBool,
    ) -> Result<Value> {
        AiHttp.models(&self.route(connection), purpose, stop)
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("unexpected capability request")
    }
    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        panic!("unexpected text generation")
    }
    fn image(
        &self,
        connection: &AiConnection,
        payload: &Value,
        reference: Option<AiImageReference<'_>>,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        AiHttp.image(&self.route(connection), payload, reference, key, stop)
    }
}

#[test]
fn original_sqlite_pending_cover_survives_reopens_and_only_key_bound_decisions_send() {
    let fixture: Value = serde_json::from_slice(
        &fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../contracts/fixtures/pending-cover-python312.json"),
        )
        .unwrap(),
    )
    .unwrap();
    for case in fixture["cases"].as_array().unwrap() {
        let root = tempfile::tempdir().unwrap();
        let owner: Owner = serde_json::from_value(case["owner"].clone()).unwrap();
        let account = super::packing_tests::licensed_account(root.path(), &owner);
        let db = account.workspace_path().unwrap();
        let output = root.path().join("output");
        fs::create_dir_all(&db).unwrap();
        let original_db = STANDARD
            .decode(case["sqlite_base64"].as_str().unwrap())
            .unwrap();
        assert_eq!(
            format!("{:x}", Sha256::digest(&original_db)),
            case["sqlite_sha256"]
        );
        fs::write(db.join("workspace.sqlite3"), original_db).unwrap();
        let reference = root.path().join("reference.image");
        fs::write(
            &reference,
            STANDARD
                .decode(case["reference_base64"].as_str().unwrap())
                .unwrap(),
        )
        .unwrap();
        let vault = Arc::new(DpapiVault::new(
            root.path().join("secure"),
            "VideoPublisherDesktop.Test.PendingCover.v1",
        ));
        let id = case["job_id"].as_str().unwrap();
        let expected_key = case["pending"]["key"].as_str().unwrap();
        let store =
            Workspace::open(&db, &output, Some(owner.clone()), vault.clone(), true).unwrap();
        let pending = store.get(id).unwrap();
        assert_eq!(pending.state, JobState::Paused);
        assert_eq!(
            serde_json::to_value(&pending.ai_requests["cover"]).unwrap(),
            case["pending"]
        );
        store
            .update(id, |job| {
                job.reference_path = reference.to_string_lossy().into_owned();
                Ok(())
            })
            .unwrap();
        store
            .update_settings(|settings| {
                settings.output_dir = output.to_string_lossy().into_owned();
                Ok(())
            })
            .unwrap();
        store
            .set_secret("openai_key", Some(&"synthetic-pending-key"))
            .unwrap();
        drop(store);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let gateway = Arc::new(LoopbackGateway {
            original: case["base_url"].as_str().unwrap().into(),
            local: format!("http://{}/v1", listener.local_addr().unwrap()),
        });
        let server_case = case.clone();
        // The client drives two explicit decisions across multiple workspace reopens.
        // End the listener with the test, independently of time spent opening local tools.
        let (client_lifetime, completed) = mpsc::channel::<()>();
        let server = thread::spawn(move || {
            let mut keys = Vec::new();
            while keys.len() < 2 {
                let mut socket = match listener.accept() {
                    Ok((socket, _)) => socket,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        if completed.try_recv() == Err(mpsc::TryRecvError::Disconnected) {
                            break;
                        }
                        thread::sleep(Duration::from_millis(5));
                        continue;
                    }
                    Err(error) => panic!("{error}"),
                };
                let (header, body) = super::packing_tests::request(&mut socket);
                let (status, reply) = if header.starts_with("GET /v1/models ") {
                    (
                        200,
                        json!({"data":[{"id":"writer-v1","capabilities":["text"]},{"id":"poster-v1","capabilities":["image"]}]}),
                    )
                } else {
                    assert!(header.starts_with("POST /v1/images/edits "));
                    let lower = header.to_lowercase();
                    let key = lower
                        .lines()
                        .find_map(|line| line.strip_prefix("idempotency-key: "))
                        .unwrap();
                    assert_ne!(key, server_case["pending"]["key"].as_str().unwrap());
                    keys.push(key.to_owned());
                    let start = body
                        .windows(2)
                        .position(|bytes| bytes == [0xff, 0xd8])
                        .unwrap();
                    let end = body
                        .windows(2)
                        .rposition(|bytes| bytes == [0xff, 0xd9])
                        .unwrap()
                        + 2;
                    assert_eq!(
                        format!("{:x}", Sha256::digest(&body[start..end])),
                        server_case["request"]["jpeg_sha256"]
                    );
                    if keys.len() == 1 {
                        (503, json!({"error":{"code":"AI_GATEWAY_OUTCOME_UNKNOWN"}}))
                    } else {
                        (
                            200,
                            json!({"data":[{"b64_json":server_case["reference_base64"]}]}),
                        )
                    }
                };
                let bytes = serde_json::to_vec(&reply).unwrap();
                write!(socket, "HTTP/1.1 {status} Test\r\nX-Request-ID: loopback-cover\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len()).unwrap();
                socket.write_all(&bytes).unwrap();
            }
            keys
        });
        let stop = AtomicBool::new(false);
        let store =
            Workspace::open(&db, &output, Some(owner.clone()), vault.clone(), true).unwrap();
        let packing = AiPacking::new(gateway.clone()).with_account(account.clone());
        assert_eq!(
            packing
                .generate_cover(&store, id, &NativeMedia::open().unwrap(), &stop)
                .unwrap_err()
                .code,
            "ai_request_pending"
        );
        let unknown = store.get(id).unwrap();
        assert!(unknown.cover_path.is_empty());
        assert_eq!(
            serde_json::to_value(&unknown.ai_requests["cover"]).unwrap(),
            case["pending"]
        );
        store
            .edit(
                id,
                videobuddy_youtube_core::publisher::JobEdit {
                    cover_prompt: Some("changed cover evidence".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(
            packing
                .generate_cover(&store, id, &NativeMedia::open().unwrap(), &stop)
                .unwrap_err()
                .code,
            "ai_request_pending"
        );
        assert_eq!(
            serde_json::to_value(&store.get(id).unwrap().ai_requests["cover"]).unwrap(),
            case["pending"]
        );
        store
            .edit(
                id,
                videobuddy_youtube_core::publisher::JobEdit {
                    cover_prompt: Some(unknown.cover_prompt.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        drop(packing);
        drop(store);
        let store =
            Workspace::open(&db, &output, Some(owner.clone()), vault.clone(), true).unwrap();
        assert_eq!(
            store.get(id).unwrap().ai_requests["cover"].key,
            expected_key
        );
        let desktop = PublisherDesktop::new(
            Arc::try_unwrap(account).ok().expect("test owns account"),
            Arc::new(TestVault(vault.clone())),
            output.clone(),
            Arc::new(NativeMedia::open().unwrap()),
            gateway,
            Arc::new(crate::native::google::GoogleHttp),
            Arc::new(AiHttp),
        );
        desktop.platform_refresh().unwrap();
        let retry = |key: &str| {
            desktop.publication_command(
                serde_json::from_value(json!({
                    "kind":"resolve_paid","target":"task_cover","job":id,"key":key,"retry":true
                }))
                .unwrap(),
            )
        };
        let error = retry(expected_key)
            .err()
            .expect("first explicit replacement is unknown");
        assert_eq!(error.code, "ai_result_unknown");
        let replacement = store.get(id).unwrap().ai_requests["cover"].clone();
        assert_ne!(replacement.key, expected_key);
        assert_eq!(replacement.supersedes.as_deref(), Some(expected_key));
        assert_eq!(
            replacement.upstream_request_id.as_deref(),
            Some("loopback-cover")
        );
        assert_eq!(replacement.state, RequestState::Pending);
        assert!(retry(expected_key).is_err());
        retry(&replacement.key).unwrap();
        let complete = store.get(id).unwrap();
        let final_key = complete.ai_requests["cover"].key.clone();
        assert_ne!(final_key, replacement.key);
        assert_eq!(
            complete.ai_requests["cover"].supersedes.as_deref(),
            Some(replacement.key.as_str())
        );
        drop(client_lifetime);
        assert_eq!(server.join().unwrap(), [replacement.key, final_key.clone()]);
        assert_eq!(complete.ai_requests["cover"].state, RequestState::Complete);
        assert_eq!(
            complete.ai_requests["cover"].fingerprint,
            case["pending"]["fingerprint"]
        );
        assert_eq!(
            image::open(&complete.cover_path)
                .unwrap()
                .into_rgb8()
                .dimensions(),
            (1920, 1080)
        );
        let receipt_path = Path::new(&complete.cover_path).with_file_name("received.bin");
        assert!(
            receipt_path
                .canonicalize()
                .unwrap()
                .starts_with(store.folder(id).unwrap().canonicalize().unwrap())
        );
        assert_eq!(
            fs::read(receipt_path).unwrap(),
            STANDARD
                .decode(case["reference_base64"].as_str().unwrap())
                .unwrap()
        );
        drop(desktop);
        drop(store);
        let reopened = Workspace::open(&db, &output, Some(owner), vault, true).unwrap();
        assert_eq!(
            reopened.get(id).unwrap().ai_requests["cover"].key,
            final_key
        );
        assert_eq!(
            reopened.get(id).unwrap().ai_requests["cover"].state,
            RequestState::Complete
        );
    }
}
