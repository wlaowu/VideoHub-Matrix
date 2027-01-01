#![cfg(debug_assertions)]
#[allow(dead_code)]
mod common;
use common::{Worker, incoming};
use serde_json::{Value, json};
use std::{path::Path, process::Command, time::Duration};
use tokio::{net::TcpListener, time::timeout};

fn sample() -> Value {
    serde_json::from_str::<Value>(include_str!(
        "../../../contracts/fixtures/workstation-v1.json"
    ))
    .unwrap()["pairing"]
        .take()
}

fn start(path: &Path, server: &TcpListener, name: &str) -> Worker {
    let config = json!({"root":format!("http://{}",server.local_addr().unwrap()),
        "organizationId":"matrix-a","deviceName":name,
        "vaultKey":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"});
    Worker(
        Command::new(env!("CARGO_BIN_EXE_videohub-matrix-daemon"))
            .arg("--station-lab")
            .arg(path)
            .env("VIDEOHUB_PAIRING_LAB", config.to_string())
            .spawn()
            .unwrap(),
    )
}

#[tokio::test]
async fn first_start_applies_before_register_and_restart_checks_original() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let child = start(&root, &listener, "制作工作站 A");
    let apply = incoming(&listener).await;
    apply.check("POST", "workstations/pairing/apply");
    let mut request = sample()["apply"]["request"].clone();
    for k in ["requestId", "publicKey"] {
        request[k] = apply.body[k].clone();
    }
    assert!(apply.body == request);
    assert_eq!(request["publicKey"].as_str().unwrap().len(), 43);
    assert_eq!(
        uuid::Uuid::parse_str(request["requestId"].as_str().unwrap())
            .unwrap()
            .get_version_num(),
        4
    );
    let mut reply = sample()["apply"]["response"].clone();
    reply["requestId"] = request["requestId"].clone();
    apply.reply(200, &reply).await;
    assert!(
        timeout(Duration::from_millis(250), listener.accept())
            .await
            .is_err()
    );
    drop(child);
    let _child = start(&root, &listener, "工作站改名");
    let status = incoming(&listener).await;
    status.check("POST", "workstations/pairing/status");
    request.as_object_mut().unwrap().remove("deviceName");
    assert!(status.body == request);
    status.reply(200, &reply).await;
}

async fn pending(root: &Path, listener: &TcpListener) -> Value {
    let child = start(root, listener, "工作站");
    let apply = incoming(listener).await;
    apply.check("POST", "workstations/pairing/apply");
    let mut result = sample()["apply"]["response"].clone();
    result["requestId"] = apply.body["requestId"].clone();
    apply.reply(200, &result).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    drop(child);
    result
}

#[tokio::test]
async fn denied_does_not_start_login_or_reapply_on_reboot() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut result = pending(&root, &listener).await;
    let child = start(&root, &listener, "改名");
    let status = incoming(&listener).await;
    status.check("POST", "workstations/pairing/status");
    result["state"] = json!("REJECTED");
    result["code"] = Value::Null;
    result["expiresAt"] = Value::Null;
    status.reply(200, &result).await;
    assert!(
        timeout(Duration::from_millis(250), listener.accept())
            .await
            .is_err()
    );
    drop(child);
    let _second = start(&root, &listener, "改名");
    assert!(
        timeout(Duration::from_millis(400), listener.accept())
            .await
            .is_err()
    );
}

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use common::Wire;
use tokio::io::AsyncWriteExt;
use videohub_matrix_daemon::pairing::{self, Action, Phase, View};
async fn view(root: &Path, phase: Phase) -> View {
    timeout(Duration::from_secs(3), async {
        loop {
            if let Ok(v) = pairing::request(root, Action::Snapshot, None).await
                && v.phase == phase
            {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("no matching device state")
}
async fn act(root: &Path, phase: Phase, action: Action) {
    let stamp = json!(view(root, phase).await)["stamp"]
        .as_str()
        .unwrap()
        .to_owned();
    pairing::request(root, action, Some(stamp)).await.unwrap();
}

async fn complete(listener: &TcpListener, approved: &mut Value) -> Wire {
    let challenge = incoming(listener).await;
    challenge.check("POST", "workstations/pairing/challenge");
    assert!(challenge.body["requestId"] == approved["requestId"]);
    assert!(challenge.body["loginId"] != approved["requestId"]);
    let mut reply = sample()["challenge"]["response"].clone();
    for key in ["requestId", "loginId"] {
        reply[key] = challenge.body[key].clone()
    }
    let nonce = B64.encode(
        uuid::Uuid::new_v4()
            .to_string()
            .as_bytes()
            .get(..32)
            .unwrap(),
    );
    reply["nonce"] = json!(nonce);
    challenge.reply(200, &reply).await;
    let complete = incoming(listener).await;
    complete.check("POST", "workstations/pairing/complete");
    let b = &complete.body;
    assert!(
        b["nonce"] == nonce
            && b["loginId"] == reply["loginId"]
            && b["requestId"] == approved["requestId"]
    );
    let string = |k: &str| b[k].as_str().unwrap();
    let bytes = [
        "VideoHub-Matrix/workstation/v1",
        "matrix-a",
        string("requestId"),
        string("publicKey"),
        string("loginId"),
        &nonce,
    ]
    .join("\n");
    let key = B64.decode(string("publicKey")).unwrap();
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, key)
        .verify(bytes.as_bytes(), &B64.decode(string("signature")).unwrap())
        .unwrap();
    complete
}

async fn approve(root: &Path, listener: &TcpListener, approved: &mut Value) -> Wire {
    let v = view(root, Phase::Pending).await;
    assert!(v.code.as_deref() == sample()["apply"]["response"]["code"].as_str());
    act(root, Phase::Pending, Action::Retry).await;
    let status = incoming(listener).await;
    status.check("POST", "workstations/pairing/status");
    approved["state"] = json!("APPROVED");
    approved["code"] = Value::Null;
    status.reply(200, approved).await;
    complete(listener, approved).await
}

async fn begin(root: &Path, server: &TcpListener) -> (Worker, Value, Wire) {
    let child = start(root, server, "工作站 A");
    let apply = incoming(server).await;
    let mut approved = sample()["apply"]["response"].clone();
    approved["requestId"] = apply.body["requestId"].clone();
    apply.reply(200, &approved).await;
    let completion = approve(root, server, &mut approved).await;
    (child, approved, completion)
}

async fn authenticated(listener: &TcpListener, path: &str) -> Wire {
    let wire = incoming(listener).await;
    wire.check(
        if path == "events" { "GET" } else { "POST" },
        &format!("workstations/{path}"),
    );
    assert!(
        wire.headers
            .to_lowercase()
            .contains("authorization: bearer fixture-only-not-a-credential\r\n")
    );
    assert!(!wire.headers.to_lowercase().contains("x-lab"));
    wire
}
async fn sync(listener: &TcpListener) {
    let sync = authenticated(listener, "sync").await;
    let r = &common::fixture()["workstation"]["recovery"];
    assert!(sync.body == r["request"]);
    sync.reply(200, &r["response"]).await;
}
async fn ready(listener: &TcpListener) {
    let get = authenticated(listener, "assignments").await;
    assert_eq!(get.body, json!({"version":1}));
    get.reply(200, &sample()["assignments"]["response"]).await;
    sync(listener).await;
    let beat = authenticated(listener, "heartbeat").await;
    assert_eq!(beat.body, json!({"version":1}));
    beat.reply(200, &sample()["heartbeat"]["response"]).await;
}
async fn stream(listener: &TcpListener) -> Wire {
    let mut stream = authenticated(listener, "events").await;
    assert!(
        stream
            .headers
            .to_lowercase()
            .contains("accept: text/event-stream")
    );
    stream.socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: connected\r\n\r\n").await.unwrap();
    stream
}

#[tokio::test]
async fn lost_complete_reuses_login_and_transfer_pulls_full_snapshot() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, mut approved, lost) = begin(&root, &server).await;
    let login = lost.body["loginId"].clone();
    let key = lost.body["publicKey"].clone();
    drop(child);
    drop(lost);
    let _child = start(&root, &server, "B");
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    approved["state"] = json!("BOUND");
    approved["expiresAt"] = Value::Null;
    status.reply(200, &approved).await;
    let again = complete(&server, &mut approved).await;
    assert!(again.body["loginId"] == login && again.body["publicKey"] == key);
    again.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let mut events = stream(&server).await;
    let connected = view(&root, Phase::Connected).await;
    assert!(
        connected.assignments.len() == 1
            && connected.assignments[0].creator_uid == "0012345678901234567890123456789"
    );
    assert!(connected.code.is_none());
    let projection = json!(connected).to_string();
    for field in [
        "sessionId",
        "signature",
        "publicKey",
        "accessToken",
        "nonce",
        "fixture-only",
    ] {
        assert!(!projection.contains(field))
    }
    let frame = format!("event: change\r\ndata: {}\r\n\r\n", sample()["change"]);
    events
        .socket
        .write_all(frame.repeat(8).as_bytes())
        .await
        .unwrap();
    let refresh = authenticated(&server, "assignments").await;
    refresh.reply(200, &sample()["afterTransfer"]).await;
    let v = view(&root, Phase::Connected).await;
    assert!(v.assignments.is_empty() && v.retired == 1 && v.revision.as_deref() == Some("88"));
    assert!(
        timeout(Duration::from_millis(350), server.accept())
            .await
            .is_err()
    );
    drop(events);
    let reconnect = authenticated(&server, "assignments").await;
    let mut returned = sample()["assignments"]["response"].clone();
    returned["revision"] = json!("89");
    returned["assignments"][0]["assignmentId"] = json!("assignment-9");
    reconnect.reply(200, &returned).await;
    sync(&server).await;
    let _stream = stream(&server).await;
    let v = published_events(&root).await;
    assert!(v.retired == 1 && v.assignments[0].assignment_id == "assignment-9");
    act(&root, Phase::Connected, Action::Logout).await;
    authenticated(&server, "logout")
        .await
        .reply(200, &common::fixture()["workstation"]["logout"]["response"])
        .await;
    view(&root, Phase::LoggedOut).await;
    assert!(
        timeout(Duration::from_millis(300), server.accept())
            .await
            .is_err()
    );
}

async fn quiet(server: &TcpListener) {
    assert!(
        timeout(Duration::from_millis(400), server.accept())
            .await
            .is_err()
    )
}

#[tokio::test]
async fn revoked_login_and_denied_device_do_not_automatically_take_back_a_session() {
    for (status, state, expected) in [
        (401, "BOUND", Phase::Invalid),
        (403, "DISABLED", Phase::Disabled),
        (403, "UNBOUND", Phase::Unbound),
        (403, "BOUND", Phase::Denied),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("station");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (child, mut approval, login) = begin(&root, &server).await;
        login.reply(200, &sample()["complete"]["response"]).await;
        let initial = authenticated(&server, "assignments").await;
        initial.reply(status,&json!({"version":1,"code":if status==401{"SESSION_INVALID"}else{"STATION_DENIED"}})).await;
        if status == 403 {
            let check = incoming(&server).await;
            check.check("POST", "workstations/pairing/status");
            approval["state"] = json!(state);
            approval["expiresAt"] = Value::Null;
            check.reply(200, &approval).await;
        }
        let result = view(&root, expected).await;
        assert!(result.assignments.is_empty() && result.code.is_none());
        quiet(&server).await;
        drop(child);
        let _child = start(&root, &server, "新名称");
        view(&root, expected).await;
        quiet(&server).await;
    }
}

#[tokio::test]
async fn corrupt_and_lost_evidence_cannot_recover_by_device_name() {
    for missing in [true, false] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("station");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let previous = pending(&root, &server).await;
        let saved = root.join("isolated.dat");
        let encrypted = std::fs::read(&saved).unwrap();
        let id = previous["requestId"].as_str().unwrap().as_bytes();
        assert!(!encrypted.windows(id.len()).any(|s| s == id));
        std::fs::rename(&saved, root.join("old.dat")).unwrap();
        if !missing {
            std::fs::write(&saved, b"corrupt").unwrap()
        }
        let _child = start(&root, &server, "工作站");
        view(&root, if missing { Phase::Lost } else { Phase::Storage }).await;
        quiet(&server).await;
        if missing {
            act(&root, Phase::Lost, Action::Reapply).await;
            let new = incoming(&server).await;
            new.check("POST", "workstations/pairing/apply");
            assert!(new.body["requestId"] != previous["requestId"]);
        } else {
            assert_eq!(std::fs::read(&saved).unwrap(), b"corrupt");
            std::fs::rename(&saved, root.join("unreadable.dat")).unwrap();
            std::fs::rename(root.join("old.dat"), &saved).unwrap();
            act(&root, Phase::Storage, Action::Retry).await;
            let check = incoming(&server).await;
            check.check("POST", "workstations/pairing/status");
            assert!(check.body["requestId"] == previous["requestId"]);
        }
    }
}

#[tokio::test]
async fn retry_after_blocks_polling_and_wrong_matrix_never_gets_assignments() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, mut finish) = begin(&root, &server).await;
    finish.socket.write_all(b"HTTP/1.1 429 Rate Limited\r\nRetry-After: 1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
    view(&root, Phase::Limited).await;
    quiet(&server).await;
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    let mut approved = sample()["status"]["response"].clone();
    approved["requestId"] = status.body["requestId"].clone();
    status.reply(200, &approved).await;
    let login = complete(&server, &mut approved).await;
    let mut result = sample()["complete"]["response"].clone();
    result["organizationId"] = json!("matrix-b");
    login.reply(200, &result).await;
    view(&root, Phase::Conflict).await;
    quiet(&server).await;
}

#[tokio::test]
async fn lost_logout_requires_confirmation_before_another_login() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let _events = stream(&server).await;
    let connected = published_events(&root).await;
    pairing::request(&root, Action::Logout, Some(stamp(&connected)))
        .await
        .unwrap();
    drop(authenticated(&server, "logout").await);
    let v = timeout(Duration::from_secs(2), async {
        loop {
            let v = pairing::request(&root, Action::Snapshot, None)
                .await
                .unwrap();
            if json!(v)["phase"] == "LOGOUT_PENDING" {
                break v;
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    })
    .await
    .expect("logout loss must be a visible, recoverable stop");
    assert!(v.assignments.is_empty());
    quiet(&server).await;
    act(&root, v.phase, Action::Logout).await;
    authenticated(&server, "logout")
        .await
        .reply(200, &common::fixture()["workstation"]["logout"]["response"])
        .await;
    view(&root, Phase::LoggedOut).await;
}

#[tokio::test]
async fn heartbeat_finds_missing_event_and_eligibility_cannot_clear_unrelated_holds() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let mut events = stream(&server).await;
    let start = tokio::time::Instant::now();
    let (s, _) = timeout(Duration::from_secs(13), server.accept())
        .await
        .unwrap()
        .unwrap();
    assert!(start.elapsed() >= Duration::from_secs(9));
    let mut heartbeat = sample()["heartbeat"]["response"].clone();
    heartbeat["revision"] = json!("90");
    let mut input = tokio::io::BufReader::new(s);
    let mut line = String::new();
    use tokio::io::{AsyncBufReadExt, AsyncReadExt};
    while !line.ends_with("\r\n\r\n") {
        assert!(input.read_line(&mut line).await.unwrap() > 0)
    }
    assert!(line.starts_with("POST /api/account/v1/workstations/heartbeat "));
    input.read_exact(&mut [0; 13]).await.unwrap();
    Wire {
        socket: input.into_inner(),
        headers: line,
        body: Value::Null,
    }
    .reply(200, &heartbeat)
    .await;
    let mut assigned = sample()["assignments"]["response"].clone();
    assigned["revision"] = json!("90");
    authenticated(&server, "assignments")
        .await
        .reply(200, &assigned)
        .await;
    let mut sync_reply = common::fixture()["workstation"]["recovery"]["response"].clone();
    sync_reply["recovery"]["holds"] =
        json!([{"reason":"403","scope":"mock.catalog.page","until":null}]);
    authenticated(&server, "sync")
        .await
        .reply(200, &sync_reply)
        .await;
    let v = view(&root, Phase::Connected).await;
    assert!(v.holds == ["mock.catalog.page"]);
    for (rev, scope) in [("91", "assignments"), ("92", "eligibility")] {
        let frame = format!(
            "event: change\ndata: {}\n\n",
            json!({"version":1,"revision":rev,"scope":scope})
        );
        events
            .socket
            .write_all(&frame.as_bytes()[..10])
            .await
            .unwrap();
        events
            .socket
            .write_all(&frame.as_bytes()[10..])
            .await
            .unwrap();
        assigned["revision"] = json!(rev);
        authenticated(&server, "assignments")
            .await
            .reply(200, &assigned)
            .await;
        if rev == "92" {
            sync(&server).await;
        }
        let v = view(&root, Phase::Connected).await;
        assert_eq!(v.holds.is_empty(), rev == "92");
    }
}

#[tokio::test]
async fn offline_restart_retains_the_last_bound_progress_and_cannot_accept_stale_controls() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let _events = stream(&server).await;
    let saved = view(&root, Phase::Connected).await;
    let stamp = json!(saved)["stamp"].as_str().unwrap().to_owned();
    drop(child);
    let _child = start(&root, &server, "改名");
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    drop(status);
    let offline = view(&root, Phase::Offline).await;
    assert!(offline.assignments == saved.assignments && offline.revision == saved.revision);
    assert!(!json!(offline)["canLogout"].as_bool().unwrap() && !offline.events);
    assert!(
        pairing::request(&root, Action::Logout, Some(stamp))
            .await
            .is_err()
    );
    quiet(&server).await;
}

#[tokio::test]
async fn normal_expiry_renews_before_timeout_but_conflict_never_takes_the_session_back() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, mut approval, login) = begin(&root, &server).await;
    let original = login.body["loginId"].clone();
    let mut result = sample()["complete"]["response"].clone();
    result["expiresAt"] = json!(
        (time::OffsetDateTime::now_utc() + time::Duration::seconds(3))
            .format(&time::format_description::well_known::Rfc3339)
            .unwrap()
    );
    login.reply(200, &result).await;
    ready(&server).await;
    let _stream = stream(&server).await;
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    approval["state"] = json!("BOUND");
    approval["expiresAt"] = Value::Null;
    status.reply(200, &approval).await;
    let again = complete(&server, &mut approval).await;
    assert!(again.body["loginId"] != original);
    again
        .reply(409, &json!({"version":1,"code":"PAIRING_CONFLICT"}))
        .await;
    let invalid = view(&root, Phase::Conflict).await;
    assert!(invalid.assignments.is_empty() && !invalid.events);
    quiet(&server).await;
}

async fn denied_status(server: &TcpListener, original: &Value, state: &str) {
    let status = incoming(server).await;
    status.check("POST", "workstations/pairing/status");
    assert!(status.body["requestId"] == original["requestId"]);
    assert!(
        !status
            .headers
            .to_ascii_lowercase()
            .contains("authorization:")
    );
    let mut result = original.clone();
    result["state"] = json!(state);
    result["expiresAt"] = Value::Null;
    status.reply(200, &result).await;
}

async fn assignments_at(server: &TcpListener, revision: &str) {
    let mut snapshot = sample()["assignments"]["response"].clone();
    snapshot["revision"] = json!(revision);
    authenticated(server, "assignments")
        .await
        .reply(200, &snapshot)
        .await;
}

async fn heartbeat_at(server: &TcpListener, revision: &str) {
    let mut beat = sample()["heartbeat"]["response"].clone();
    beat["revision"] = json!(revision);
    authenticated(server, "heartbeat")
        .await
        .reply(200, &beat)
        .await;
}

async fn sync_account_hold(root: &Path, server: &TcpListener) {
    let check = authenticated(server, "sync").await;
    assert_eq!(check.body, json!({"version":1,"recovery":true}));
    let pending = pairing::request(root, Action::Snapshot, None)
        .await
        .unwrap();
    assert!(pending.phase == Phase::Checking && pending.revision.as_deref() == Some("87"));
    let mut response = common::fixture()["workstation"]["recovery"]["response"].clone();
    response["recovery"]["holds"] = json!([{"scope":"account","reason":"POLICY","until":null}]);
    check.reply(200, &response).await;
}

#[tokio::test]
async fn s8_01_missing_policy_retains_heartbeat_and_recovers_without_another_login() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, original, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    assignments_at(&server, "87").await;
    authenticated(&server, "sync")
        .await
        .reply(403, &json!({"version":1,"code":"STATION_DENIED"}))
        .await;
    denied_status(&server, &original, "BOUND").await;
    heartbeat_at(&server, "87").await;
    let _stream = stream(&server).await;
    let limited = view(&root, Phase::Connected).await;
    assert!(json!(limited)["policyUnavailable"] == true && limited.assignments.len() == 1);
    // No spontaneous login, second event stream or hot-loop policy read.
    assert!(
        timeout(Duration::from_secs(8), server.accept())
            .await
            .is_err()
    );
    heartbeat_at(&server, "87").await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    assignments_at(&server, "87").await;
    sync(&server).await;
    let restored = view(&root, Phase::Connected).await;
    assert!(restored.events && json!(restored)["policyUnavailable"] != true);
    quiet(&server).await;
}

#[tokio::test]
async fn s8_01_bound_does_not_override_session_revocation_during_policy_check() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, original, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let mut events = stream(&server).await;
    events.socket.write_all(b"event: change\ndata: {\"version\":1,\"revision\":\"88\",\"scope\":\"eligibility\"}\n\n").await.unwrap();
    assignments_at(&server, "88").await;
    authenticated(&server, "sync")
        .await
        .reply(403, &json!({"version":1,"code":"STATION_DENIED"}))
        .await;
    denied_status(&server, &original, "BOUND").await;
    let limited = view(&root, Phase::Connected).await;
    assert!(limited.events && json!(limited)["policyUnavailable"] == true);
    act(&root, Phase::Connected, Action::Retry).await;
    authenticated(&server, "assignments")
        .await
        .reply(401, &json!({"version":1,"code":"SESSION_INVALID"}))
        .await;
    let ended = view(&root, Phase::Invalid).await;
    assert!(ended.assignments.is_empty() && !ended.events);
    drop(child);
    let _second = start(&root, &server, "same");
    view(&root, Phase::Invalid).await;
    quiet(&server).await;
}

#[tokio::test]
async fn s8_02_first_heartbeat_single_revision_gap_rechecks_limits_before_publish() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    assignments_at(&server, "87").await;
    sync(&server).await;
    heartbeat_at(&server, "88").await;
    assignments_at(&server, "88").await;
    sync_account_hold(&root, &server).await;
    let _stream = stream(&server).await;
    let updated = view(&root, Phase::Connected).await;
    assert!(updated.revision.as_deref() == Some("88") && updated.holds == ["account"]);
}

#[tokio::test]
async fn s8_03_event_throttle_keeps_http_and_s8_02_missed_single_change_live() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let mut events = authenticated(&server, "events").await;
    let start = tokio::time::Instant::now();
    events.socket.write_all(b"HTTP/1.1 429 Rate Limited\r\nRetry-After: 13\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
    assert!(
        timeout(Duration::from_secs(8), server.accept())
            .await
            .is_err()
    );
    let waiting = view(&root, Phase::Connected).await;
    assert!(!waiting.events);
    heartbeat_at(&server, "88").await;
    assert!(start.elapsed() < Duration::from_secs(13));
    assignments_at(&server, "88").await;
    sync_account_hold(&root, &server).await;
    let protected = view(&root, Phase::Connected).await;
    assert!(protected.holds == ["account"] && !protected.events);
    assignments_at(&server, "88").await;
    assert!(start.elapsed() >= Duration::from_secs(13));
    sync(&server).await;
    let _stream = stream(&server).await;
    quiet(&server).await;
    assert!(view(&root, Phase::Connected).await.events);
}

#[tokio::test]
async fn s8_04_logout_forbidden_rechecks_approval_and_keeps_revocation_on_restart() {
    for (state, expected) in [("UNBOUND", Phase::Unbound), ("DISABLED", Phase::Disabled)] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("station");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (child, original, login) = begin(&root, &server).await;
        login.reply(200, &sample()["complete"]["response"]).await;
        ready(&server).await;
        let _events = stream(&server).await;
        quiet(&server).await;
        act(&root, Phase::Connected, Action::Logout).await;
        authenticated(&server, "logout")
            .await
            .reply(403, &json!({"version":1,"code":"STATION_DENIED"}))
            .await;
        denied_status(&server, &original, state).await;
        let ended = view(&root, expected).await;
        assert!(!ended.events && ended.assignments.is_empty() && ended.revision.is_none());
        assert!(
            pairing::request(
                &root,
                Action::Logout,
                Some(json!(ended)["stamp"].as_str().unwrap().into())
            )
            .await
            .is_err()
        );
        drop(child);
        let _child = start(&root, &server, "改名");
        view(&root, expected).await;
        quiet(&server).await;
    }
}

async fn restricted_session(root: &Path, server: &TcpListener) -> (Worker, Value, Wire) {
    let (child, original, login) = begin(root, server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    assignments_at(server, "87").await;
    authenticated(server, "sync")
        .await
        .reply(403, &json!({"version":1,"code":"STATION_DENIED"}))
        .await;
    denied_status(server, &original, "BOUND").await;
    heartbeat_at(server, "87").await;
    let events = stream(server).await;
    timeout(Duration::from_secs(3), async {
        loop {
            let v = view(root, Phase::Connected).await;
            if v.events && json!(v)["policyUnavailable"] == true {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    (child, original, events)
}

fn no_visible_snapshot(v: &View) {
    assert!(v.assignments.is_empty() && v.revision.is_none() && v.holds.is_empty());
    assert!(!v.events && json!(v)["policyUnavailable"] != true);
    assert_eq!(v.retired, 0);
}

#[tokio::test]
async fn s8_01_restricted_restart_is_read_only_until_same_binding_and_policy_rechecked() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, mut original, _events) = restricted_session(&root, &server).await;
    let before = view(&root, Phase::Connected).await;
    drop(child);
    let _reboot = start(&root, &server, "重启后");
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    assert!(status.body["requestId"] == original["requestId"]);
    drop(status);
    let after = view(&root, Phase::Offline).await;
    assert!(after.assignments == before.assignments && !after.assignments.is_empty());
    assert_eq!(after.revision.as_deref(), Some("87"));
    assert!(json!(after)["policyUnavailable"] == true && after.holds.is_empty() && !after.events);
    let stamp = json!(after)["stamp"].as_str().unwrap().to_owned();
    for action in [Action::SignIn, Action::Reapply, Action::Logout] {
        assert!(
            pairing::request(&root, action, Some(stamp.clone()))
                .await
                .is_err()
        );
    }
    act(&root, Phase::Offline, Action::Retry).await;
    denied_status(&server, &original, "BOUND").await;
    let login = complete(&server, &mut original).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    assignments_at(&server, "87").await;
    let check = authenticated(&server, "sync").await;
    let checking = view(&root, Phase::Checking).await;
    assert!(json!(checking)["policyUnavailable"] == true);
    check
        .reply(
            200,
            &common::fixture()["workstation"]["recovery"]["response"],
        )
        .await;
    heartbeat_at(&server, "87").await;
    let _events = stream(&server).await;
    let restored = view(&root, Phase::Connected).await;
    assert!(
        json!(restored)["policyUnavailable"] != true && restored.assignments == before.assignments
    );
}

#[tokio::test]
async fn s8_01_restricted_cache_never_outlives_logout_revocation_or_reapplication() {
    for (state, phase, next) in [
        ("LOGGED_OUT", Phase::LoggedOut, Action::SignIn),
        ("DISABLED", Phase::Disabled, Action::Retry),
        ("UNBOUND", Phase::Unbound, Action::Reapply),
    ] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("station");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (child, original, _events) = restricted_session(&root, &server).await;
        act(&root, Phase::Connected, Action::Logout).await;
        let logout = authenticated(&server, "logout").await;
        no_visible_snapshot(&view(&root, Phase::Checking).await);
        if state == "LOGGED_OUT" {
            logout
                .reply(200, &common::fixture()["workstation"]["logout"]["response"])
                .await;
        } else {
            logout
                .reply(403, &json!({"version":1,"code":"STATION_DENIED"}))
                .await;
            denied_status(&server, &original, state).await;
        }
        no_visible_snapshot(&view(&root, phase).await);
        drop(child);
        let _again = start(&root, &server, "重启后");
        no_visible_snapshot(&view(&root, phase).await);
        quiet(&server).await;
        act(&root, phase, next).await;
        let retry = incoming(&server).await;
        if next == Action::Reapply {
            retry.check("POST", "workstations/pairing/apply");
            assert!(retry.body["requestId"] != original["requestId"]);
        } else {
            retry.check("POST", "workstations/pairing/status");
        }
        drop(retry);
        no_visible_snapshot(&view(&root, Phase::Offline).await);
        quiet(&server).await;
    }
}

#[tokio::test]
async fn s8_01_restricted_snapshot_cannot_be_read_in_another_workspace() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let other = tmp.path().join("other");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, _, _events) = restricted_session(&root, &server).await;
    drop(child);
    pending(&other, &server).await;
    std::fs::rename(other.join("isolated.dat"), other.join("original.dat")).unwrap();
    std::fs::copy(root.join("isolated.dat"), other.join("isolated.dat")).unwrap();
    let _another = start(&other, &server, "同名");
    no_visible_snapshot(&view(&other, Phase::Storage).await);
    quiet(&server).await;
}

// Returning headers from the test server and publishing SSE readiness in
// the daemon are different events. Observe the latter through the real IPC.
async fn published_events(root: &Path) -> View {
    timeout(Duration::from_secs(3), async {
        loop {
            let current = pairing::request(root, Action::Snapshot, None)
                .await
                .unwrap();
            if current.phase == Phase::Connected && current.events {
                return current;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("stream readiness was not published")
}

fn stamp(v: &View) -> String {
    json!(v)["stamp"].as_str().unwrap().into()
}

#[tokio::test]
async fn s8_05_confirmed_logout_does_not_wait_for_or_depend_on_event_headers() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let _unanswered = authenticated(&server, "events").await;
    let before = view(&root, Phase::Connected).await;
    assert!(!before.events && !before.assignments.is_empty());
    let receipt = pairing::request(&root, Action::Logout, Some(stamp(&before)))
        .await
        .unwrap();
    no_visible_snapshot(&receipt);
    let post = authenticated(&server, "logout").await;
    assert_eq!(
        post.body,
        common::fixture()["workstation"]["logout"]["request"]
    );
    no_visible_snapshot(&view(&root, Phase::Checking).await);
    assert_eq!(
        pairing::request(&root, Action::Logout, Some(stamp(&before)))
            .await
            .err()
            .as_deref(),
        Some("stale")
    );
    post.reply(200, &common::fixture()["workstation"]["logout"]["response"])
        .await;
    no_visible_snapshot(&view(&root, Phase::LoggedOut).await);
    quiet(&server).await;
}

#[tokio::test]
async fn s8_05_old_click_after_stream_publication_and_after_transfer_is_rejected() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let mut event = authenticated(&server, "events").await;
    let before = view(&root, Phase::Connected).await;
    assert!(!before.events);
    event.socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: ready\n\n").await.unwrap();
    let after = published_events(&root).await;
    assert!(stamp(&before) != stamp(&after) && before.revision == after.revision);
    assert_eq!(
        pairing::request(&root, Action::Logout, Some(stamp(&before)))
            .await
            .err()
            .as_deref(),
        Some("stale")
    );
    quiet(&server).await;
    let frame = format!("event: change\ndata: {}\n\n", sample()["change"]);
    event.socket.write_all(frame.as_bytes()).await.unwrap();
    let pull = authenticated(&server, "assignments").await;
    pull.reply(200, &sample()["afterTransfer"]).await;
    let moved = published_events(&root).await;
    assert!(moved.assignments.is_empty() && moved.retired == 1);
    assert_eq!(
        pairing::request(&root, Action::Logout, Some(stamp(&after)))
            .await
            .err()
            .as_deref(),
        Some("stale")
    );
    quiet(&server).await;
    pairing::request(&root, Action::Logout, Some(stamp(&moved)))
        .await
        .unwrap();
    authenticated(&server, "logout")
        .await
        .reply(200, &common::fixture()["workstation"]["logout"]["response"])
        .await;
    view(&root, Phase::LoggedOut).await;
    quiet(&server).await;
}

#[tokio::test]
async fn s8_05_interrupted_logout_stays_stopped_and_cannot_target_the_next_session() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, mut original, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let _unanswered = authenticated(&server, "events").await;
    let old = view(&root, Phase::Connected).await;
    let accepted = pairing::request(&root, Action::Logout, Some(stamp(&old)))
        .await
        .unwrap();
    no_visible_snapshot(&accepted);
    let unanswered = authenticated(&server, "logout").await;
    drop(child);
    drop(unanswered);

    let _second = start(&root, &server, "工作站 A");
    let pending = view(&root, Phase::LogoutPending).await;
    no_visible_snapshot(&pending);
    assert!(json!(pending)["canLogout"] == false);
    quiet(&server).await;
    // Neither a stale approval nor an old IPC receipt can log out the new login.
    act(&root, Phase::LogoutPending, Action::SignIn).await;
    denied_status(&server, &original, "BOUND").await;
    let next = complete(&server, &mut original).await;
    let mut binding = sample()["complete"]["response"].clone();
    binding["sessionId"] = json!("next-session");
    binding["accessToken"] = json!("fixture-next-session");
    next.reply(200, &binding).await;
    let mut replies = [
        ("assignments", sample()["assignments"]["response"].clone()),
        (
            "sync",
            common::fixture()["workstation"]["recovery"]["response"].clone(),
        ),
        ("heartbeat", sample()["heartbeat"]["response"].clone()),
    ];
    for (op, body) in &mut replies {
        let req = incoming(&server).await;
        req.check("POST", &format!("workstations/{op}"));
        assert!(req.headers.contains("Bearer fixture-next-session"));
        body["sessionId"] = binding["sessionId"].clone();
        req.reply(200, body).await;
    }
    let _headers = incoming(&server).await;
    _headers.check("GET", "workstations/events");
    let current = view(&root, Phase::Connected).await;
    for prior in [&old, &accepted, &pending] {
        assert_eq!(
            pairing::request(&root, Action::Logout, Some(stamp(prior)))
                .await
                .err()
                .as_deref(),
            Some("stale")
        );
    }
    quiet(&server).await;
    pairing::request(&root, Action::Logout, Some(stamp(&current)))
        .await
        .unwrap();
    let post = incoming(&server).await;
    post.check("POST", "workstations/logout");
    assert!(post.headers.contains("Bearer fixture-next-session"));
    post.reply(200, &common::fixture()["workstation"]["logout"]["response"])
        .await;
    no_visible_snapshot(&view(&root, Phase::LoggedOut).await);
}

#[tokio::test]
async fn s8_05_failed_persistence_cannot_acknowledge_or_send_logout() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, login) = begin(&root, &server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let _events = stream(&server).await;
    let current = published_events(&root).await;
    // Block atomic replacement only inside this disposable encrypted test vault.
    let file = root.join("isolated.dat");
    std::fs::rename(&file, root.join("original.dat")).unwrap();
    std::fs::create_dir(&file).unwrap();
    assert!(
        pairing::request(&root, Action::Logout, Some(stamp(&current)))
            .await
            .is_err()
    );
    no_visible_snapshot(&view(&root, Phase::Storage).await);
    quiet(&server).await;
}

mod paired_collection;

mod station_names;
