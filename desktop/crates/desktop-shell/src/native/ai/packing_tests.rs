use super::*;
use crate::native::{media::NativeMedia, secure::DpapiVault};
use base64::Engine;
use serde_json::json;
use std::{
    fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::Arc,
    thread,
    time::Instant,
};
use videobuddy_youtube_core::publisher::{
    AccountGateway, AccountReply, AiPacking, DesktopAccount, Job, JobState, Owner, RequestState,
    TextProvider, Workspace,
};

pub(super) fn licensed_account(root: &std::path::Path, owner: &Owner) -> Arc<DesktopAccount> {
    struct License(Owner);
    impl AccountGateway for License {
        fn request(
            &self,
            origin: &str,
            _: &str,
            _: &str,
            path: &str,
            _: Option<&Value>,
            token: Option<&str>,
        ) -> Result<AccountReply> {
            assert_eq!(origin, self.0.origin);
            assert!(path.ends_with("/login") || path.ends_with("/me"));
            if path.ends_with("/me") {
                assert_eq!(token, Some("a".repeat(64).as_str()));
            }
            Ok(AccountReply {
                status: 200,
                body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":{"productId":"publisher","account":{"id":self.0.account_id,"email":"test@example.test"},"session":{"id":"packing-session","expiresAt":"2099-01-01T00:00:00Z"},"access":{"state":"active","expiresAt":null,"operatorExempt":false,"canStart":true},"sessionToken":"a".repeat(64)}}),
            })
        }
    }
    let account = Arc::new(
        DesktopAccount::open(
            root,
            Arc::new(DpapiVault::new(
                root.join("software-session"),
                "VideoPublisherDesktop.Test.License.v1",
            )),
            Arc::new(License(owner.clone())),
        )
        .unwrap(),
    );
    account.configure(&owner.origin, "").unwrap();
    account
        .login("test@example.test", "synthetic-password")
        .unwrap();
    account
}

pub(super) fn request(socket: &mut TcpStream) -> (String, Vec<u8>) {
    // Windows accept inherits FIONBIO from the bounded nonblocking listener.
    // The test reader uses a blocking socket with a deadline, just like the real transport.
    socket.set_nonblocking(false).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut bytes = Vec::new();
    loop {
        let mut chunk = [0; 4096];
        let count = socket.read(&mut chunk).unwrap();
        assert!(count > 0);
        bytes.extend_from_slice(&chunk[..count]);
        assert!(bytes.len() < 1024 * 1024);
        if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
            let header = String::from_utf8(bytes[..end].to_vec()).unwrap();
            let length = header
                .to_lowercase()
                .lines()
                .find_map(|l| l.strip_prefix("content-length: "))
                .unwrap_or("0")
                .parse::<usize>()
                .unwrap();
            if bytes.len() >= end + 4 + length {
                return (header, bytes[end + 4..end + 4 + length].to_vec());
            }
        }
    }
}

#[test]
fn real_text_and_cover_share_key_preserve_owner_and_reopen_completed_requests() {
    let root = tempfile::tempdir().unwrap();
    let output = root.path().join("output");
    let secure = Arc::new(DpapiVault::new(
        root.path().join("secure"),
        "VideoPublisherDesktop.Test.Packing.v1",
    ));
    let owner = Owner {
        origin: "https://platform.example.test".into(),
        product_id: "publisher".into(),
        account_id: "one".into(),
    };
    let account = licensed_account(root.path(), &owner);
    let db = account.workspace_path().unwrap();
    let store = Workspace::open(&db, &output, Some(owner.clone()), secure.clone(), false).unwrap();
    let reference = root.path().join("source.png");
    image::RgbImage::from_pixel(640, 360, image::Rgb([0, 150, 0]))
        .save(&reference)
        .unwrap();
    let image_bytes = fs::read(&reference).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}/v1", listener.local_addr().unwrap());
    listener.set_nonblocking(true).unwrap();
    let server = thread::spawn(move || {
        let mut keys = Vec::new();
        for endpoint in [
            "GET /v1/models ",
            "POST /v1/responses ",
            "GET /v1/models ",
            "POST /v1/images/edits ",
        ] {
            let end = Instant::now() + Duration::from_secs(20);
            let mut socket = loop {
                match listener.accept() {
                    Ok((s, _)) => break s,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        assert!(
                            Instant::now() < end,
                            "expected local AI request did not arrive"
                        );
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(e) => panic!("{e}"),
                }
            };
            let (header, body) = request(&mut socket);
            assert!(header.starts_with(endpoint));
            let normalized = header.to_lowercase();
            assert!(normalized.contains("authorization: bearer synthetic-packing-key"));
            if endpoint.starts_with("POST") {
                let key = normalized
                    .lines()
                    .find_map(|l| l.strip_prefix("idempotency-key: "))
                    .unwrap();
                assert_eq!(key.len(), 32);
                keys.push(key.to_owned());
            }
            let reply = if endpoint.contains("models") {
                json!({"data":[{"id":"writer-v1","capabilities":["text"]},{"id":"poster-v1","capabilities":["image"]}]})
            } else if endpoint.contains("responses") {
                let payload: Value = serde_json::from_slice(&body).unwrap();
                assert_eq!(payload["store"], false);
                assert_eq!(payload["model"], "writer-v1");
                json!({"output_text":"{\"title\":\"原剧情新标题\",\"description\":\"真实简介\",\"cover_prompt\":\"原剧封面设计\"}"})
            } else {
                assert!(normalized.contains("multipart/form-data"));
                assert!(body.windows(9).any(|w| w == b"poster-v1"));
                assert!(body.windows(4).any(|w| w == b"\xff\xd8\xff\xe0"));
                json!({"data":[{"b64_json":base64::engine::general_purpose::STANDARD.encode(&image_bytes)}]})
            };
            let raw = serde_json::to_vec(&reply).unwrap();
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",raw.len()).unwrap();
            socket.write_all(&raw).unwrap();
        }
        keys
    });
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.ai_base_url = address;
            s.text_model = "writer-v1".into();
            s.image_model = "poster-v1".into();
            s.proxy = "http://127.0.0.1:1".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&"synthetic-packing-key"))
        .unwrap();
    let job = store.add(Job { facts:"合成剧情依据：主人公离开山村之后经历多次考验，最终依靠家人和朋友的帮助找回失去的信心。".into(),reference_path:reference.to_string_lossy().into(), ..Default::default() }).unwrap();
    let other = store
        .add(Job {
            name: "另一个运行中的任务".into(),
            state: JobState::Running,
            ..Default::default()
        })
        .unwrap();
    let packing = AiPacking::new(Arc::new(AiHttp)).with_account(account);
    let stop = AtomicBool::new(false);
    packing.generate_text(&store, &job.id, &stop).unwrap();
    packing
        .generate_cover(&store, &job.id, &NativeMedia::open().unwrap(), &stop)
        .unwrap();
    let keys = server.join().unwrap();
    let saved = store.get(&job.id).unwrap();
    assert_eq!(saved.title, "原剧情新标题");
    assert_eq!(saved.ai_requests["text"].key, keys[0]);
    assert_eq!(saved.ai_requests["cover"].key, keys[1]);
    assert!(
        saved
            .ai_requests
            .values()
            .all(|v| v.state == RequestState::Complete)
    );
    let cover = image::open(&saved.cover_path).unwrap().into_rgb8();
    assert_eq!(cover.dimensions(), (1920, 1080));
    assert!(cover.get_pixel(5, 5)[1] > 100);
    let original = std::path::Path::new(&saved.cover_path).with_file_name("received.bin");
    assert!(
        original
            .canonicalize()
            .unwrap()
            .starts_with(store.folder(&job.id).unwrap().canonicalize().unwrap())
    );
    assert_eq!(fs::read(original).unwrap(), fs::read(&reference).unwrap());
    assert_eq!(store.get(&other.id).unwrap().state, JobState::Running);
    assert_eq!(store.owner(), Some(&owner));
    drop(store);
    for file in [
        db.join("workspace.sqlite3"),
        root.path().join("secure/credentials.dpapi"),
    ] {
        assert!(
            !fs::read(file)
                .unwrap()
                .windows(21)
                .any(|s| s == b"synthetic-packing-key")
        );
    }
    let reopened = Workspace::open(&db, &output, Some(owner), secure, true).unwrap();
    assert_eq!(
        reopened.get(&job.id).unwrap().ai_requests["text"].key,
        keys[0]
    );
    assert_eq!(reopened.get(&other.id).unwrap().state, JobState::Paused);
}
