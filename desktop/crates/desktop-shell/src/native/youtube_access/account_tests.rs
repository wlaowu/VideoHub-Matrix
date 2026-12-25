use super::*;
use ring::signature::{ED25519, UnparsedPublicKey};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

const FIRST: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SECOND: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const EMAIL: &str = "member@example.test";
const PASSWORD: &str = "fixture-password";
const MEMBER: &str = "6d479886-effd-4564-92df-64fdb57be33a";
const EXPIRY: &str = "2099-01-01T00:00:00.000000Z";

struct Request {
    line: String,
    token: Option<String>,
    body: Value,
}

impl Request {
    async fn read(listener: &TcpListener) -> (Self, TcpStream) {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut buffer = Vec::new();
        let mut bytes = [0; 2048];
        loop {
            let count = stream.read(&mut bytes).await.unwrap();
            assert!(count > 0);
            buffer.extend_from_slice(&bytes[..count]);
            let Some(end) = buffer.windows(4).position(|part| part == b"\r\n\r\n") else {
                continue;
            };
            let header = std::str::from_utf8(&buffer[..end]).unwrap();
            let field = |name: &str| {
                header.lines().find_map(|line| {
                    let (key, value) = line.split_once(':')?;
                    key.eq_ignore_ascii_case(name).then_some(value.trim())
                })
            };
            assert_eq!(
                field("X-VideoHub-Version"),
                header
                    .starts_with("POST /api/account/v1/status ")
                    .then_some(env!("CARGO_PKG_VERSION"))
            );
            assert_eq!(
                field("X-VideoHub-Catalog-Lease"),
                header
                    .starts_with("POST /api/youtube/v1/resources ")
                    .then_some("rolling-v1")
            );
            let length = field("content-length").map_or(0, |size| size.parse::<usize>().unwrap());
            if buffer.len() >= end + 4 + length {
                let body = if length == 0 {
                    Value::Null
                } else {
                    serde_json::from_slice(&buffer[end + 4..end + 4 + length]).unwrap()
                };
                return (
                    Self {
                        line: header.lines().next().unwrap().to_owned(),
                        token: field("authorization")
                            .map(|value| value.strip_prefix("Bearer ").unwrap().to_owned()),
                        body,
                    },
                    stream,
                );
            }
        }
    }

    fn assert(&self, line: &str, token: Option<&str>, body: Value) {
        assert_eq!(self.line, line);
        assert_eq!(self.token.as_deref(), token);
        assert_eq!(self.body, body);
    }

    fn verify_proof(&self, session: &str, access_only: bool) -> String {
        assert_eq!(self.line, "POST /api/account/v1/status HTTP/1.1");
        assert_eq!(self.token.as_deref(), Some(session));
        assert_eq!(self.body["access_only"], access_only);
        assert_eq!(self.body.as_object().unwrap().len(), 3);
        let public = self.body["public_key"].as_str().unwrap();
        let signature = self.body["signature"].as_str().unwrap();
        UnparsedPublicKey::new(&ED25519, decode_hex(public))
            .verify(
                format!("videobuddy-device-v1:{session}").as_bytes(),
                &decode_hex(signature),
            )
            .unwrap();
        public.into()
    }
}

fn decode_hex(text: &str) -> Vec<u8> {
    text.as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
        .collect()
}

async fn reply(mut stream: TcpStream, status: &str, headers: &str, body: Value) {
    let body = body.to_string();
    let wire = format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len(),
    );
    stream.write_all(wire.as_bytes()).await.unwrap();
}

async fn listen() -> (String, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    (
        format!("http://{}/", listener.local_addr().unwrap()),
        listener,
    )
}

fn session(token: &str) -> Value {
    json!({"session":token,"session_expires_at":EXPIRY})
}

fn login() -> Command {
    Command::Login {
        email: EMAIL.into(),
        password: PASSWORD.into(),
    }
}

fn full_status() -> Command {
    Command::Status { access_only: false }
}

#[tokio::test]
async fn channel_references_use_one_account_read_and_return_only_public_fields() {
    let directory = tempfile::tempdir().unwrap();
    let (origin, listener) = listen().await;
    let worker = tokio::spawn(async move {
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/login HTTP/1.1",
            None,
            json!({"email":EMAIL,"password":PASSWORD,"device":"Windows 电脑"}),
        );
        reply(stream, "200 OK", "", session(FIRST)).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/channel-references HTTP/1.1",
            Some(FIRST),
            json!({"theater":"en","genre":"ai_animation","page":2}),
        );
        reply(stream, "200 OK", "", json!({
            "items":[{"channel_id":"UC-test","title":"Real reference","description":"Original\ntext",
            "genre":null,"subscriber_count":"18446744073709551615","url":"some-admin-field","token":FIRST}],
            "page":2,"page_size":12,"total":13,"session":FIRST
        })).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/channel-references HTTP/1.1",
            Some(FIRST),
            json!({"theater":"zh"}),
        );
        reply(
            stream,
            "401 Unauthorized",
            "",
            json!({"code":"ACCOUNT_SESSION_REQUIRED"}),
        )
        .await;
        assert!(
            tokio::time::timeout(Duration::from_millis(50), listener.accept())
                .await
                .is_err()
        );
    });
    let state = AccessState::from_origins(directory.path(), Some(origin), None);
    state.execute(login()).await.unwrap();
    let reference = |query| {
        serde_json::from_value::<Command>(json!({"action":"channel_references","query":query}))
            .unwrap()
    };
    assert!(
        state
            .execute(reference(json!({"theater":"zh","page":0})))
            .await
            .is_err()
    );
    let result = state
        .execute(reference(
            json!({"theater":"en","genre":"ai_animation","page":2}),
        ))
        .await
        .unwrap();
    assert_eq!(
        result,
        json!({"items":[{
        "channel_id":"UC-test","title":"Real reference","description":"Original\ntext",
        "genre":null,"subscriber_count":"18446744073709551615"
    }], "total":13,"page":2,"page_size":12})
    );
    assert!(
        state
            .execute(reference(json!({"theater":"zh"})))
            .await
            .unwrap_err()
            .expired
    );
    assert!(state.credential().await.unwrap().is_none());
    worker.await.unwrap();
}

#[tokio::test]
async fn registration_polls_reviews_then_activates_and_restores_the_same_device() {
    assert!(
        serde_json::from_value::<Command>(json!({"action":"status","access_only":true})).is_ok()
    );
    let directory = tempfile::tempdir().unwrap();
    let (origin, listener) = listen().await;
    let worker = tokio::spawn(async move {
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/send-code HTTP/1.1",
            None,
            json!({"email":EMAIL,"purpose":"register"}),
        );
        reply(stream, "429 Too Many Requests", "Retry-After: 32\r\n", json!({"error":"验证码发送过于频繁。","code":"ACCOUNT_RATE_LIMIT","retry_after_seconds":30})).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/register HTTP/1.1",
            None,
            json!({"email":EMAIL,"password":PASSWORD,"code":"123456","device":"Windows 电脑"}),
        );
        reply(stream, "200 OK", "", session(FIRST)).await;
        let (request, stream) = Request::read(&listener).await;
        let key = request.verify_proof(FIRST, false);
        reply(stream, "200 OK", "", json!({"access":"pending","email":EMAIL,"review_contacts_revision":i64::MAX - 1,"review_contacts":{"revision":i64::MAX - 1,"message":"审核客服","items":[{"label":"客服","image":"data:image/png;base64,AAAA"}]}})).await;
        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(FIRST, true), key);
        reply(
            stream,
            "200 OK",
            "",
            json!({"access":"pending","email":EMAIL,"review_contacts_revision":i64::MAX}),
        )
        .await;
        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(FIRST, true), key);
        reply(
            stream,
            "200 OK",
            "",
            json!({"access":"activation","email":EMAIL}),
        )
        .await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/activate-card HTTP/1.1",
            Some(FIRST),
            json!({"code":"sample-card"}),
        );
        reply(stream, "200 OK", "", json!({"activated":true})).await;
        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(FIRST, false), key);
        reply(stream, "200 OK", "", json!({"access":"active","email":EMAIL,"member_id":MEMBER,"expires_at":EXPIRY,"points":"1000"})).await;
        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(FIRST, false), key);
        reply(
            stream,
            "401 Unauthorized",
            "",
            json!({"error":"登录已过期，请重新登录。","code":"ACCOUNT_SESSION_EXPIRED"}),
        )
        .await;
    });
    let state = AccessState::from_origins(directory.path(), Some(origin.clone()), None);
    let error = state
        .execute(Command::SendCode {
            email: EMAIL.into(),
            purpose: "register".into(),
        })
        .await
        .err()
        .unwrap();
    assert_eq!(
        serde_json::to_value(AccessFailure::from(error)).unwrap(),
        json!({"error":"验证码发送过于频繁。","retry_after_seconds":32})
    );
    assert_eq!(
        state
            .execute(Command::Register {
                email: EMAIL.into(),
                password: PASSWORD.into(),
                code: "123456".into()
            })
            .await
            .unwrap(),
        json!({"ok":true})
    );
    let pending = state.execute(full_status()).await.unwrap();
    assert_eq!(pending["access"], "pending");
    assert_eq!(pending["review_contacts"]["items"][0]["label"], "客服");
    assert_eq!(
        pending["review_contacts_revision"],
        (i64::MAX - 1).to_string()
    );
    assert_eq!(
        pending["review_contacts"]["revision"],
        (i64::MAX - 1).to_string()
    );
    let light = state
        .execute(Command::Status { access_only: true })
        .await
        .unwrap();
    assert_eq!(light["review_contacts_revision"], i64::MAX.to_string());
    assert!(light.get("review_contacts").is_none());
    assert_eq!(
        state
            .execute(Command::Status { access_only: true })
            .await
            .unwrap()["access"],
        "activation"
    );
    assert_eq!(
        state
            .execute(Command::ActivateCard {
                code: " sample-card ".into()
            })
            .await
            .unwrap()["activated"],
        true
    );
    let seed = state.device.lock().await.read().unwrap().unwrap().seed;
    drop(state);
    let state = AccessState::from_origins(directory.path(), Some(origin.clone()), None);
    assert_eq!(
        state.execute(full_status()).await.unwrap()["access"],
        "active"
    );
    let active_revision = state.session_revision();
    assert!(state.execute(full_status()).await.unwrap().is_null());
    assert_ne!(state.session_revision(), active_revision);
    let restarted = AccessState::from_origins(directory.path(), Some(origin), None);
    assert!(restarted.execute(full_status()).await.unwrap().is_null());
    let saved = restarted.device.lock().await.read().unwrap().unwrap();
    assert_eq!(saved.seed, seed);
    assert!(saved.account_session.is_none());
    worker.await.unwrap();
}

#[tokio::test]
async fn obsolete_401_cannot_clear_a_new_login_and_offline_logout_still_clears_it() {
    let directory = tempfile::tempdir().unwrap();
    let (origin, listener) = listen().await;
    let state = std::sync::Arc::new(AccessState::from_origins(
        directory.path(),
        Some(origin.clone()),
        None,
    ));
    let (seen_tx, seen_rx) = tokio::sync::oneshot::channel();
    let (committed_tx, committed_rx) = tokio::sync::oneshot::channel();
    let worker = tokio::spawn(async move {
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/login HTTP/1.1",
            None,
            json!({"email":EMAIL,"password":PASSWORD,"device":"Windows 电脑"}),
        );
        reply(stream, "200 OK", "", session(FIRST)).await;
        let (request, stale) = Request::read(&listener).await;
        let first_key = request.verify_proof(FIRST, false);
        seen_tx.send(()).unwrap();
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/login HTTP/1.1",
            None,
            json!({"email":EMAIL,"password":PASSWORD,"device":"Windows 电脑"}),
        );
        reply(stream, "200 OK", "", session(SECOND)).await;
        committed_rx.await.unwrap();
        reply(
            stale,
            "401 Unauthorized",
            "",
            json!({"code":"ACCOUNT_SESSION_EXPIRED"}),
        )
        .await;
        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(SECOND, false), first_key);
        reply(
            stream,
            "200 OK",
            "",
            json!({"access":"other_device","email":EMAIL}),
        )
        .await;
    });
    state.execute(login()).await.unwrap();
    let old = {
        let state = state.clone();
        tokio::spawn(async move { state.execute(full_status()).await })
    };
    seen_rx.await.unwrap();
    let previous = state.session_revision();
    state.execute(login()).await.unwrap();
    let current = state.session_revision();
    assert_ne!(current, previous);
    committed_tx.send(()).unwrap();
    assert!(old.await.unwrap().is_err());
    assert_eq!(state.session_revision(), current);
    assert_eq!(
        state.execute(full_status()).await.unwrap()["access"],
        "other_device"
    );
    let denied = state.session_revision();
    assert_ne!(denied, current);
    worker.await.unwrap();
    assert_eq!(
        state.execute(Command::Logout).await.unwrap(),
        json!({"ok":true})
    );
    assert_ne!(state.session_revision(), denied);
    let restarted = AccessState::from_origins(directory.path(), Some(origin), None);
    assert!(restarted.execute(full_status()).await.unwrap().is_null());
}

fn active_status() -> Value {
    json!({
        "access":"active", "member_id":MEMBER, "email":EMAIL, "expires_at":EXPIRY
    })
}

#[tokio::test]
async fn active_member_can_read_personal_models_catalog_balance_and_entries() {
    let directory = tempfile::tempdir().unwrap();
    let (origin, listener) = listen().await;
    let root = origin.trim_end_matches('/').to_owned();
    let model_base = "https://power.example.test/v1";
    let model_key = "fixture-personal-key";
    let worker = tokio::spawn(async move {
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/login HTTP/1.1",
            None,
            json!({"email":EMAIL,"password":PASSWORD,"device":"Windows 电脑"}),
        );
        reply(stream, "200 OK", "", session(FIRST)).await;
        let (request, stream) = Request::read(&listener).await;
        let key = request.verify_proof(FIRST, true);
        reply(stream, "200 OK", "", active_status()).await;
        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(FIRST, true), key);
        reply(stream, "200 OK", "", active_status()).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/model-access HTTP/1.1",
            Some(FIRST),
            json!({}),
        );
        reply(
            stream,
            "200 OK",
            "",
            json!({"base_url":model_base,"api_key":model_key}),
        )
        .await;

        let (request, stream) = Request::read(&listener).await;
        assert_eq!(request.verify_proof(FIRST, true), key);
        reply(stream, "200 OK", "", active_status()).await;
        for _ in 0..2 {
            let (request, stream) = Request::read(&listener).await;
            request.assert(
                "POST /api/youtube/v1/resources HTTP/1.1",
                Some(FIRST),
                json!({"kind":"summary","theater":"zh"}),
            );
            reply(stream, "200 OK", "", json!({"data":{"count":4}})).await;
        }

        let (request, stream) = Request::read(&listener).await;
        request.verify_proof(FIRST, false);
        let mut status = active_status();
        status["points"] = json!("90071992547.40993");
        status["available_cny"] = json!("9007199254.740993");
        status["rate"] = json!("10");
        status["key_active"] = json!(true);
        reply(stream, "200 OK", "", status).await;

        for (body, next_cursor) in [(json!({}), "after/2"), (json!({"before":"after/2"}), "")] {
            let (request, stream) = Request::read(&listener).await;
            request.assert("POST /api/account/v1/entries HTTP/1.1", Some(FIRST), body);
            reply(
                stream,
                "200 OK",
                "",
                json!({
                    "currency":"CNY",
                    "entries":[{"id":MEMBER,"kind":"consumption","created_at":EXPIRY,
                        "amount_micro_cny":-9_007_199_254_740_993_i64,
                        "points":"-90071992547.40993","amount_cny":"-9007199254.740993","rate":"10"}],
                    "next_cursor":next_cursor
                }),
            )
            .await;
        }
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/logout-others HTTP/1.1",
            Some(FIRST),
            json!({}),
        );
        reply(stream, "200 OK", "", json!({"done":true})).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/password HTTP/1.1",
            Some(FIRST),
            json!({"current":PASSWORD,"next":"replacement-password"}),
        );
        reply(stream, "200 OK", "", json!({"done":true})).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/logout HTTP/1.1",
            Some(FIRST),
            json!({}),
        );
        reply(stream, "200 OK", "", json!({"done":true})).await;
        let (request, stream) = Request::read(&listener).await;
        request.assert(
            "POST /api/account/v1/reset HTTP/1.1",
            None,
            json!({"email":EMAIL,"password":"new-password","code":"987654"}),
        );
        reply(stream, "200 OK", "", json!({"result":"ok"})).await;
    });
    let state = AccessState::from_origins(directory.path(), Some(origin), None);
    state.execute(login()).await.unwrap();
    let error = state.model(&root, "unrelated-member").await.err().unwrap();
    assert_eq!(error.code, "workspace_owner_mismatch");
    let models = state.model(&root, MEMBER).await.unwrap();
    assert_eq!(models.base_url, model_base);
    assert_eq!(models.key, model_key);
    let params = BTreeMap::from([
        ("kind".to_owned(), "summary".to_owned()),
        ("theater".to_owned(), "zh".to_owned()),
    ]);
    assert_eq!(
        state.catalog(&root, MEMBER, params.clone()).await.unwrap()["data"]["count"],
        4
    );
    assert_eq!(
        state
            .execute(Command::ResourceQuery {
                params,
                scope: "test".into()
            })
            .await
            .unwrap()["data"]["count"],
        4
    );
    let status = state.execute(full_status()).await.unwrap();
    assert_eq!(status["points"], "90071992547.40993");
    assert_eq!(status["available_cny"], "9007199254.740993");
    assert_eq!(status["rate"], "10");
    assert_eq!(status["key_active"], true);
    let entries = state
        .execute(Command::Entries { before: None })
        .await
        .unwrap();
    assert_eq!(entries["next_cursor"], "after/2");
    assert_eq!(entries["entries"][0]["points"], "-90071992547.40993");
    assert_eq!(entries["entries"][0]["amount_cny"], "-9007199254.740993");
    assert!(entries["entries"][0].get("amount_micro_cny").is_none());
    let second = state
        .execute(Command::Entries {
            before: Some("after/2".into()),
        })
        .await
        .unwrap();
    assert_eq!(second["next_cursor"], "");
    assert_eq!(
        state.execute(Command::LogoutOthers).await.unwrap(),
        json!({"done":true})
    );
    assert_eq!(
        state
            .execute(Command::ChangePassword {
                current: PASSWORD.into(),
                next: "replacement-password".into()
            })
            .await
            .unwrap(),
        json!({"done":true})
    );
    assert_eq!(
        state.execute(Command::Logout).await.unwrap(),
        json!({"ok":true})
    );
    assert_eq!(
        state
            .execute(Command::Reset {
                email: EMAIL.into(),
                password: "new-password".into(),
                code: "987654".into()
            })
            .await
            .unwrap(),
        json!({"result":"ok"})
    );
    assert!(state.execute(full_status()).await.unwrap().is_null());
    worker.await.unwrap();
}

#[tokio::test]
async fn access_origin_comes_only_from_configuration() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    let compiled = "https://example.test/";
    let missing = AccessState::from_origins(path, None, None);
    assert_eq!(missing.execute(Command::Configured).await.unwrap(), false);
    assert_eq!(
        missing.execute(full_status()).await.unwrap_err().message,
        NOT_CONFIGURED
    );
    let blank = AccessState::from_origins(path, Some(" ".into()), Some(compiled));
    assert_eq!(blank.execute(Command::Configured).await.unwrap(), false);
    let fallback = AccessState::from_origins(path, None, Some(compiled));
    assert_eq!(fallback.platform().unwrap().origin.as_str(), compiled);
    let local = "http://127.0.0.1:8230/";
    let runtime = AccessState::from_origins(path, Some(local.into()), Some(compiled));
    assert_eq!(runtime.platform().unwrap().origin.as_str(), local);
    let invalid =
        AccessState::from_origins(path, Some("https://example.test/subpath/".into()), None);
    assert!(invalid.execute(Command::Configured).await.is_err());
    assert!(platform_url("https://example.test/?to=api").is_none());
    assert!(platform_url("http://example.test/").is_none());
    assert!(valid_url("https://example.test/v1").is_some());
}

#[test]
fn customer_access_errors_hide_service_diagnostics() {
    assert_eq!(
        public_access_message(
            "model-access",
            "中转 Key 前缀不符 https://internal.example.test/"
        ),
        "暂时无法获取模型权限，请重试。"
    );
    assert_eq!(
        public_access_message("register", "验证码无效或已失效"),
        "验证码无效或已失效"
    );
}

#[test]
fn model_grant_accepts_a_personal_key_and_https_or_loopback() {
    let validate = |base_url: &str, api_key: &str| {
        Model {
            base_url: base_url.into(),
            api_key: api_key.into(),
        }
        .valid()
    };
    let key = "fixture-personal-key";
    assert!(validate("https://power.example.test/v1", key));
    assert!(validate("http://127.0.0.1:8123/v1", key));
    assert!(!validate("https://power.example.test/v1", ""));
    assert!(!validate("http://power.example.test/v1", key));
    assert!(!validate("https://user@power.example.test/v1", key));
    assert!(!validate("https://power.example.test/v1?unused", key));
}

#[tokio::test]
async fn reinstall_preserves_only_the_signing_key_and_requires_a_new_session() {
    let home = tempfile::tempdir().unwrap();
    let app = home.path().join(crate::native::installation::PRODUCT_ID);
    let (origin, listener) = listen().await;
    let worker = tokio::spawn(async move {
        let (req, stream) = Request::read(&listener).await;
        let key = req.verify_proof(FIRST, false);
        reply(stream, "200 OK", "", active_status()).await;
        let (req, stream) = Request::read(&listener).await;
        assert!(req.line.starts_with("POST /api/account/v1/login "));
        reply(stream, "200 OK", "", session(SECOND)).await;
        let (req, stream) = Request::read(&listener).await;
        let same_key = req.verify_proof(SECOND, false) == key;
        reply(stream, "200 OK", "", active_status()).await;
        same_key
    });
    let launch = || AccessState::from_origins(&app, Some(origin.clone()), None);
    let old = launch();
    let old_identity = Identity {
        seed: [71; 32],
        account_session: Some(FIRST.into()),
    };
    old.device
        .lock()
        .await
        .vault
        .write(&serde_json::to_vec(&old_identity).unwrap())
        .unwrap();
    old.execute(full_status()).await.unwrap();
    drop(old);
    std::fs::remove_dir_all(&app).unwrap();
    let restored = launch();
    assert!(restored.execute(full_status()).await.unwrap().is_null());
    restored.execute(login()).await.unwrap();
    restored.execute(full_status()).await.unwrap();
    assert!(worker.await.unwrap(), "reinstall changed the device key");
    let other = AccessState::from_origins(&app, Some("https://other.example.test".into()), None);
    assert!(other.device.lock().await.read().unwrap().is_none());
    let dev = AccessState::from_origins(
        &home
            .path()
            .join(crate::native::installation::DEVELOPMENT_ID),
        Some(origin.clone()),
        None,
    );
    assert!(dev.device.lock().await.read().unwrap().is_none());
}

#[tokio::test]
async fn missing_primary_uses_only_verified_backup_seed_and_never_resumes_old_login() {
    use videobuddy_youtube_core::updates::backup;
    let home = tempfile::tempdir().unwrap();
    let app = home.path().join(crate::native::installation::PRODUCT_ID);
    let launch =
        || AccessState::from_origins(&app, Some("https://fixture.example.test".into()), None);
    let state = launch();
    let device = state.device.lock().await;
    device
        .vault
        .write(
            &serde_json::to_vec(&Identity {
                seed: [34; 32],
                account_session: Some(FIRST.into()),
            })
            .unwrap(),
        )
        .unwrap();
    let snapshot = app.join("backups/before-update-fixture/data");
    std::fs::create_dir_all(snapshot.parent().unwrap()).unwrap();
    let files = backup::snapshot(&app, &snapshot).unwrap();
    std::fs::remove_dir_all(app.join("youtube-access")).unwrap();
    assert!(state.platform().is_ok());
    assert!(device.read().unwrap().is_none());
    assert!(device.login_seed(false).unwrap() == [34; 32]);
    std::fs::write(snapshot.join(&files[0].path), b"changed").unwrap();
    assert!(device.login_seed(false).is_err());
    device.reserve.write(b"malformed").unwrap();
    assert!(device.login_seed(false).is_err());
    device.vault.write(b"corrupt").unwrap();
    assert!(device.read().is_err());
}

#[tokio::test]
async fn broken_primary_requires_explicit_reauthentication_and_keeps_exact_bytes() {
    let home = tempfile::tempdir().unwrap();
    let app = home.path().join(crate::native::installation::PRODUCT_ID);
    let (origin, listener) = listen().await;
    let state = AccessState::from_origins(&app, Some(origin), None);
    let folder = {
        let device = state.device.lock().await;
        device.reserve.write(&[98; 32]).unwrap();
        device.vault.write(b"not-json").unwrap();
        app.join("youtube-access").join(&device.origin_id)
    };
    let path = folder.join("credentials.dpapi");
    let raw = std::fs::read(&path).unwrap();
    let error = state.execute(full_status()).await.unwrap_err();
    assert_eq!(
        serde_json::to_value(AccessFailure::from(error)).unwrap()["code"],
        "device_recovery_required"
    );
    assert_eq!(std::fs::read(&path).unwrap(), raw);
    let worker = tokio::spawn(async move {
        let (req, stream) = Request::read(&listener).await;
        assert!(req.line.starts_with("POST /api/account/v1/login "));
        reply(stream, "200 OK", "", session(SECOND)).await;
    });
    let recover =
        serde_json::from_value(json!({"action":"recover_login","email":EMAIL,"password":PASSWORD}))
            .unwrap();
    state.execute(recover).await.unwrap();
    worker.await.unwrap();
    let saved = state.device.lock().await.read().unwrap().unwrap();
    assert!(saved.seed == [98; 32] && saved.account_session.as_deref() == Some(SECOND));
    assert!(
        std::fs::read_dir(folder)
            .unwrap()
            .flatten()
            .any(|e| e.path() != path && std::fs::read(e.path()).unwrap() == raw)
    );
}

#[tokio::test]
async fn verified_snapshot_survives_damaged_sibling_but_conflicting_seeds_require_consent() {
    use videobuddy_youtube_core::updates::backup;
    let home = tempfile::tempdir().unwrap();
    let state = AccessState::from_origins(
        home.path(),
        Some("https://fixture.example.test".into()),
        None,
    );
    let device = state.device.lock().await;
    let save = |number: u8| {
        device
            .vault
            .write(
                &serde_json::to_vec(&Identity {
                    seed: [number; 32],
                    account_session: Some(FIRST.into()),
                })
                .unwrap(),
            )
            .unwrap();
        let root = home
            .path()
            .join(format!("backups/before-update-{number}/data"));
        std::fs::create_dir_all(root.parent().unwrap()).unwrap();
        backup::snapshot(home.path(), &root).unwrap();
        root
    };
    std::fs::write(save(1).join("backup-manifest.json"), b"bad").unwrap();
    save(2);
    std::fs::remove_dir_all(home.path().join("youtube-access")).unwrap();
    assert!(device.login_seed(false).unwrap() == [2; 32]);
    save(3);
    std::fs::remove_dir_all(home.path().join("youtube-access")).unwrap();
    assert!(device.login_seed(false).is_err());
}

#[tokio::test]
async fn recovery_preserves_corrupt_reserve_and_refuses_locked_or_future_primary() {
    use std::os::windows::fs::OpenOptionsExt;
    let home = tempfile::tempdir().unwrap();
    let state = AccessState::from_origins(
        home.path(),
        Some("https://fixture.example.test".into()),
        None,
    );
    let device = state.device.lock().await;
    device.reserve.write(b"bad").unwrap();
    let reserve = device.reserve.path();
    let raw = std::fs::read(&reserve).unwrap();
    assert!(device.commit_login(FIRST, false).unwrap_err().recovery);
    assert!(device.read().unwrap().is_none());
    device.commit_login(FIRST, true).unwrap();
    assert!(
        std::fs::read_dir(reserve.parent().unwrap())
            .unwrap()
            .flatten()
            .any(|e| std::fs::read(e.path()).unwrap() == raw)
    );
    let path = device.vault.path();
    let healthy = std::fs::read(&path).unwrap();
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    assert!(!device.commit_login(SECOND, true).unwrap_err().recovery);
    drop(lock);
    assert_eq!(std::fs::read(&path).unwrap(), healthy);
    device.vault.write(br#"{"schema_version":77}"#).unwrap();
    let future = std::fs::read(&path).unwrap();
    assert!(!device.commit_login(SECOND, true).unwrap_err().recovery);
    assert_eq!(std::fs::read(&path).unwrap(), future);
    std::fs::write(&path, []).unwrap();
    assert!(device.read().is_err_and(|e| e.recovery));
    device.commit_login(SECOND, true).unwrap();
    assert!(device.read().unwrap().unwrap().account_session.as_deref() == Some(SECOND));
}
