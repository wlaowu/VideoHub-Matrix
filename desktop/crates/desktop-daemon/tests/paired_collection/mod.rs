//! Drive the paired daemon over its real private transport. Only Matrix is a peer.
use super::*;
use tokio::task::JoinHandle;
use videohub_matrix_core::collection::{Intent, Page};

async fn online(root: &Path, server: &TcpListener) -> (Worker, Value, Wire, View) {
    let (child, approved, login) = begin(root, server).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(server).await;
    let events = stream(server).await;
    (child, approved, events, published_events(root).await)
}

fn call(root: &Path, view: &View, command: Value) -> JoinHandle<Result<Value, String>> {
    let path = root.to_owned();
    let stamp = stamp(view);
    tokio::spawn(async move {
        pairing::collection_action(&path, &stamp, command)
            .await
            .map(|v| json!(v))
    })
}

fn workspace() -> Value {
    json!({"version":1,"workstationId":"station-a","provider":"mock","policyVersion":"p1","batchId":"batch-1",
   "keyVersion":"k1","truncated":false,"creators":[],"jobs":[]})
}

mod peer;
use peer::{api, quiet};

async fn snapshot(server: &TcpListener, data: &Value) {
    api(server, "GET", "collection/workspace")
        .await
        .reply(200, data)
        .await;
}
async fn permit(server: &TcpListener, root: &Path) -> (Value, Wire) {
    snapshot(server, &workspace()).await;
    let auth = api(server, "POST", "collection/authorize").await;
    let req = auth.body.clone();
    assert_eq!(req["scope"], "discovery");
    assert_eq!(req["params"], json!({"platform":"douyin","query":"短剧"}));
    // The request is already durable by the time Matrix sees it.
    let db = rusqlite::Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let frozen: String = db
        .query_row("SELECT intent FROM jobs WHERE started=1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&frozen).unwrap(), req);
    let p = json!({"version":1,"decision":"GRANTED","orderId":"o1","executionId":"e1","requestId":req["requestId"],"keyVersion":"k1","reservedUsdMicros":"0"});
    auth.reply(201, &p).await;
    let dispatch = api(server, "POST", "collection/dispatch").await;
    assert_eq!(
        dispatch.body,
        json!({"version":1,"requestId":req["requestId"],"orderId":"o1","executionId":"e1","keyVersion":"k1","provider":"mock"})
    );
    let unsent: i64 = db
        .query_row(
            "SELECT count(*) FROM executions WHERE sent=0 AND receipt IS NULL",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(unsent, 1);
    (req, dispatch)
}

fn search() -> Value {
    json!({"action":"search","source":"SEARCH","query":"短剧"})
}

#[tokio::test]
async fn missing_receipt_response_recovers_by_digest_without_another_dispatch() {
    receipt_after_restart(false, false).await;
}
#[tokio::test]
async fn unknown_price_after_restart_does_not_change_on_lookup_or_repost() {
    receipt_after_restart(true, false).await;
    receipt_after_restart(true, true).await;
}
async fn receipt_after_restart(unknown: bool, missing: bool) {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, mut approved, events, v) = online(&root, &server).await;
    let action = call(&root, &v, search());
    let (req, dispatch) = permit(&server, &root).await;
    let mut approval = dispatch.body.clone();
    approval["apiKey"] = Value::Null;
    dispatch.reply(200, &approval).await;
    let packet = api(&server, "POST", "collection/receipts").await;
    let receipt = packet.body.clone();
    assert_eq!(receipt["outcome"], "PAGE");
    assert_eq!(receipt["requestId"], req["requestId"]);
    assert_eq!(receipt["items"].as_array().unwrap().len(), 3);
    let uid = receipt["items"][0]["creatorUid"].as_str().unwrap();
    assert!(uid.starts_with("00") && uid.len() > 16);
    let page = Page::parse(&receipt, &Intent::parse(&req).unwrap()).unwrap();
    drop(packet);
    assert_eq!(action.await.unwrap().unwrap_err(), "unavailable");
    drop(child);
    drop(events);
    let _next = start(&root, &server, "工作站 A");
    let get = incoming(&server).await;
    get.check("POST", "workstations/pairing/status");
    approved["state"] = json!("BOUND");
    approved["expiresAt"] = Value::Null;
    get.reply(200, &approved).await;
    complete(&server, &mut approved)
        .await
        .reply(200, &sample()["complete"]["response"])
        .await;
    ready(&server).await;
    // SSE headers and startup reconciliation are deliberately independent.
    let one = incoming(&server).await;
    let two = incoming(&server).await;
    let (mut stream, ws) = if one.headers.contains("/workstations/events ") {
        (one, two)
    } else {
        (two, one)
    };
    stream.check("GET", "workstations/events");
    stream.socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: connected\n\n").await.unwrap();
    ws.check("GET", "collection/workspace");
    ws.reply(200, &workspace()).await;
    let lookup = api(
        &server,
        "GET",
        &format!(
            "collection/receipts/{}",
            receipt["receiptId"].as_str().unwrap()
        ),
    )
    .await;
    let answer = if missing {
        lookup
            .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
            .await;
        let again = api(&server, "POST", "collection/receipts").await;
        assert_eq!(again.body, receipt);
        again
    } else {
        lookup
    };
    let mut ack = json!({"version":1,"orderId":"o1","executionId":"e1","receiptId":receipt["receiptId"],"result":"ACK","billing":"CHARGED","pageSha256":page.digest(),"estimatedUsdMicros":"2000","nextPosition":null});
    if unknown {
        ack["billing"] = json!("ESTIMATED");
        ack["estimatedUsdMicros"] = Value::Null;
    }
    answer.reply(200, &ack).await;
    let connected = published_events(&root).await;
    let repeated = call(&root, &connected, search());
    snapshot(&server, &workspace()).await;
    snapshot(&server, &workspace()).await;
    assert!(repeated.await.unwrap().is_ok());
    let db = rusqlite::Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM executions e JOIN jobs j ON e.job=j.id WHERE sent=1 AND reported=1 AND page IS NOT NULL",[],|r|r.get::<_,i64>(0)).unwrap(),1);
    assert_eq!(db.query_row("SELECT count(*) FROM receipt_confirmations WHERE execution='e1' AND (estimated_usd_micros IS NULL)=?",[unknown],|r|r.get::<_,i64>(0)).unwrap(),1);
    quiet(&server).await;
}

#[tokio::test]
async fn dispatch_mismatch_does_not_send_and_logout_preempts_a_stalled_lookup() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, v) = online(&root, &server).await;
    let action = call(&root, &v, search());
    let (req, d) = permit(&server, &root).await;
    let mut grant = d.body.clone();
    grant["apiKey"] = Value::Null;
    grant["executionId"] = json!("other");
    d.reply(200, &grant).await;
    assert_eq!(action.await.unwrap().unwrap_err(), "invalid");
    let action = call(&root, &v, search());
    snapshot(&server, &workspace()).await;
    let _held = api(
        &server,
        "GET",
        &format!("collection/requests/{}", req["requestId"].as_str().unwrap()),
    )
    .await;
    let db = rusqlite::Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM executions WHERE sent=0 AND receipt IS NULL",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
    assert_eq!(
        call(&root, &v, search()).await.unwrap().unwrap_err(),
        "busy"
    );
    let confirmed = pairing::request(&root, Action::Logout, Some(stamp(&v)))
        .await
        .unwrap();
    no_visible_snapshot(&confirmed);
    authenticated(&server, "logout")
        .await
        .reply(200, &common::fixture()["workstation"]["logout"]["response"])
        .await;
    assert!(action.await.unwrap().is_err());
    let out = view(&root, Phase::LoggedOut).await;
    assert_eq!(
        call(&root, &v, search()).await.unwrap().unwrap_err(),
        "stale"
    );
    assert_eq!(
        call(&root, &out, search()).await.unwrap().unwrap_err(),
        "denied"
    );
    // Logged-out devices must not even send a heartbeat.
    super::quiet(&server).await;
}

#[tokio::test]
async fn mixed_environment_and_non_owner_details_never_reach_a_paired_window() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, v) = online(&root, &server).await;
    for invalid in [
        json!({"action":"snapshot","provider":"mock"}),
        json!({"action":"search","source":"SEARCH","query":"HOT:1002"}),
        json!({"action":"previewCreator","secUserId":"https://other.invalid"}),
    ] {
        tokio::select! {
            outcome=call(&root,&v,invalid)=>assert_eq!(outcome.unwrap().unwrap_err(),"invalid"),
            _=server.accept()=>panic!("a malformed IPC command reached Matrix"),
        }
    }
    let mut data = workspace();
    data["provider"] = json!("tikhub");
    let action = call(&root, &v, search());
    snapshot(&server, &data).await;
    assert_eq!(action.await.unwrap().unwrap_err(), "disabled");
    data["provider"] = json!("disabled");
    let action = call(&root, &v, search());
    snapshot(&server, &data).await;
    assert_eq!(action.await.unwrap().unwrap_err(), "disabled");
    data["provider"] = json!("mock");
    data["creators"] = json!([{"uid":"0001","owner":"他站","workstationId":"station-b","assignmentId":null,
   "sources":["IMPORT"],"lastSeen":1,"completed":0,"nextPosition":null,
   "catalog":{"secUserId":"owner","displayName":"作者","blocked":false,"screening":"PENDING","status":"UNREAD","pages":0,
   "items":[{"title":"作品","workId":"0004","publishedAt":"2026-12-24T00:00:00.000Z","durationMs":1000,"episode":null,"mixId":null}]}}]);
    let action = call(&root, &v, json!({"action":"snapshot"}));
    snapshot(&server, &data).await;
    assert_eq!(action.await.unwrap().unwrap_err(), "invalid");
    data["creators"][0]["catalog"]["items"] = json!([]);
    let deny = call(
        &root,
        &v,
        json!({"action":"collectCreator","uid":"0001","assignmentId":"assignment-7"}),
    );
    snapshot(&server, &data).await;
    assert_eq!(deny.await.unwrap().unwrap_err(), "denied");
    quiet(&server).await;
}

#[tokio::test]
async fn nonzero_or_foreign_grant_cannot_dispatch_or_be_replayed_by_lookup() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, v) = online(&root, &server).await;
    for (k, value) in [
        ("reservedUsdMicros", json!("1000")),
        ("requestId", json!("foreign")),
        ("keyVersion", json!("retired")),
    ] {
        let mut command = search();
        command["query"] = json!(k);
        let action = call(&root, &v, command.clone());
        snapshot(&server, &workspace()).await;
        let auth = api(&server, "POST", "collection/authorize").await;
        let request = auth.body["requestId"].as_str().unwrap().to_owned();
        let p = json!({"version":1,"decision":"GRANTED","orderId":"o1","executionId":"e1","requestId":request,"keyVersion":"k1","reservedUsdMicros":"0"});
        let mut wrong = p.clone();
        wrong[k] = value;
        auth.reply(201, &wrong).await;
        assert_eq!(action.await.unwrap().unwrap_err(), "invalid");
        let action = call(&root, &v, command);
        snapshot(&server, &workspace()).await;
        let lookup = api(&server, "GET", &format!("collection/requests/{request}")).await;
        lookup.reply(200, &p).await;
        assert_eq!(action.await.unwrap().unwrap_err(), "invalid");
    }
    let db = rusqlite::Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM executions", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    quiet(&server).await;
}

#[tokio::test]
async fn rejected_profile_uses_original_receipt_only_after_exact_absence() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, v) = online(&root, &server).await;
    let cmd = json!({"action":"previewCreator","secUserId":"matrix_demo_01"});
    let action = call(&root, &v, cmd.clone());
    snapshot(&server, &workspace()).await;
    let auth = api(&server, "POST", "collection/authorize").await;
    assert_eq!(auth.body["endpoint"], "mock.creator.profile");
    assert_eq!(
        auth.body["params"],
        json!({"platform":"douyin","secUserId":"matrix_demo_01"})
    );
    let request = auth.body["requestId"].clone();
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":"o1","executionId":"e1","requestId":request,"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let d = api(&server, "POST", "collection/dispatch").await;
    let mut grant = d.body.clone();
    grant["apiKey"] = Value::Null;
    d.reply(200, &grant).await;
    let first = api(&server, "POST", "collection/receipts").await;
    let original = first.body.clone();
    assert_eq!(original["outcome"], "PAGE");
    assert_eq!(original["items"][0]["secUserId"], "matrix_demo_01");
    let receipt = original["receiptId"].as_str().unwrap();
    let path = format!("collection/receipts/{receipt}");
    let bad = json!({"version":1,"code":"INVALID_INPUT"});
    first.reply(400, &bad).await;
    api(&server, "GET", &path)
        .await
        .reply(404, &json!({"version":2,"code":"NOT_FOUND"}))
        .await;
    assert!(action.await.unwrap().is_err());
    let again = call(&root, &v, cmd);
    snapshot(&server, &workspace()).await;
    let absent = json!({"version":1,"code":"NOT_FOUND"});
    api(&server, "GET", &path).await.reply(404, &absent).await;
    let replay = api(&server, "POST", "collection/receipts").await;
    assert_eq!(replay.body, original);
    replay.reply(400, &bad).await;
    api(&server, "GET", &path).await.reply(404, &absent).await;
    let review = api(&server, "POST", "collection/receipts").await;
    assert_eq!(
        review.body,
        json!({"version":1,"orderId":"o1","executionId":"e1","requestId":request,"receiptId":receipt,"outcome":"UNKNOWN","error":"INVALID_PAGE"})
    );
    review.reply(200,&json!({"version":1,"result":"ACK","orderId":"o1","executionId":"e1","receiptId":receipt,"billing":"REVIEW"})).await;
    assert_eq!(again.await.unwrap().unwrap_err(), "unavailable");
    peer::assignments(&server).await;
    peer::recovery(&server)
        .await
        .reply(
            200,
            &common::fixture()["workstation"]["recovery"]["response"],
        )
        .await;
    quiet(&server).await;
}

mod pause;

mod interleaving;

mod controlled_retry;
mod discovery;
mod restrictions;
