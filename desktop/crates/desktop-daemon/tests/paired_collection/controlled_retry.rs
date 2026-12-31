//! Crash after dispatch, with the durable first timeout and Matrix ACK already
//! present. Only the stopped, temporary mock worker's clock evidence is seeded.
use super::*;
use rusqlite::{Connection, OpenFlags, params};

async fn seed(root: &Path, server: &TcpListener, due: i64) -> (Worker, Wire, Value) {
    let (child, approved, events, v) = online(root, server).await;
    let first = call(root, &v, search());
    let (req, d) = permit(server, root).await;
    let mut grant = d.body.clone();
    grant["apiKey"] = Value::Null;
    d.reply(200, &grant).await;
    let packet = api(server, "POST", "collection/receipts").await;
    let mut receipt = packet.body.clone();
    for key in ["items", "providerRequestId", "hasMore", "nextPosition"] {
        receipt.as_object_mut().unwrap().remove(key);
    }
    receipt["outcome"] = json!("UNKNOWN");
    receipt["error"] = json!("READ_TIMEOUT");
    drop(child);
    drop(events);
    drop(packet);
    assert!(first.await.unwrap().is_err());
    let db = Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .unwrap();
    assert_eq!(db.execute("UPDATE executions SET receipt=?1,fault='READ_TIMEOUT',deadline=?2,reported=1 WHERE sent=1 AND id='e1' AND attempt=0",params![serde_json::to_string_pretty(&receipt).unwrap(),due]).unwrap(),1);
    drop(db);
    restart(root, server, approved, req, &workspace()).await
}
async fn restart(
    root: &Path,
    server: &TcpListener,
    mut approved: Value,
    req: Value,
    projection: &Value,
) -> (Worker, Wire, Value) {
    let child = start(root, server, "工作站 A");
    let check = incoming(server).await;
    check.check("POST", "workstations/pairing/status");
    approved["state"] = json!("BOUND");
    approved["expiresAt"] = Value::Null;
    check.reply(200, &approved).await;
    complete(server, &mut approved)
        .await
        .reply(200, &sample()["complete"]["response"])
        .await;
    ready(server).await;
    let a = incoming(server).await;
    let b = incoming(server).await;
    let (mut stream, ws) = if a.headers.contains("/workstations/events ") {
        (a, b)
    } else {
        (b, a)
    };
    stream.check("GET", "workstations/events");
    stream.socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: connected\n\n").await.unwrap();
    ws.check("GET", "collection/workspace");
    ws.reply(200, projection).await;
    (child, stream, req)
}
fn lookup(req: &Value) -> String {
    format!("collection/requests/{}", req["requestId"].as_str().unwrap())
}
const CHECK: &str = "9db12758-336c-4b3f-8179-f70612d5dba3";
fn eligible() -> Value {
    json!({"version":1,"orderId":"o1","decision":"RECOVERY_ELIGIBLE","previousExecutionId":"e1","reason":"READ_TIMEOUT","recoveryCheck":CHECK})
}
fn verify_recheck(root: &Path, request: &Value, reason: &str) {
    let id = request["requestId"].clone();
    assert_eq!(
        request,
        &json!({"version":1,"orderId":"o1","requestId":id,"previousExecutionId":"e1","reason":reason,"recoveryCheck":CHECK,
        "proof":{"ended":true,"localMissing":true,"pendingMissing":true,"cacheMissing":true,"chargeUnknown":true}})
    );
    let conn = db(root);
    let evidence=conn.query_row("SELECT payload FROM recovery_checks c JOIN jobs j ON c.request_id=j.recovery_id WHERE c.recovery_check=?1 AND c.reason=?2 AND c.previous_execution_id='e1' AND j.order_id='o1' AND c.request_id=?3",params![CHECK,reason,id.as_str()],|r|r.get::<_,String>(0)).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&evidence).unwrap(), *request);
}
async fn grant(server: &TcpListener, root: &Path, reason: &str) -> Wire {
    let q = api(server, "POST", "collection/authorize").await;
    let id = q.body["requestId"].clone();
    verify_recheck(root, &q.body, reason);
    q.reply(201,&json!({"version":1,"decision":"GRANTED","requestId":id,"orderId":"o1","keyVersion":"k1","reservedUsdMicros":"0","previousExecutionId":"e1","executionId":"e2","recoveryNumber":1})).await;
    let d = api(server, "POST", "collection/dispatch").await;
    assert_eq!(
        d.body,
        json!({"version":1,"provider":"mock","orderId":"o1","keyVersion":"k1","requestId":id,"executionId":"e2"})
    );
    d
}
fn db(root: &Path) -> Connection {
    Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap()
}

#[tokio::test]
async fn paired_timeout_due_rechecks_original_then_consumes_only_one_zero_grant() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _stream, req) = seed(&root, &server, 1).await;
    api(&server, "GET", &lookup(&req))
        .await
        .reply(200, &eligible())
        .await;
    let d = grant(&server, &root, "READ_TIMEOUT").await;
    let mut ack = d.body.clone();
    ack["apiKey"] = Value::Null;
    d.reply(200, &ack).await;
    let packet = api(&server, "POST", "collection/receipts").await;
    assert_eq!(packet.body["requestId"], ack["requestId"]);
    assert_eq!(packet.body["executionId"], "e2");
    let receipt = packet.body["receiptId"].clone();
    packet.reply(200,&json!({"version":1,"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":null,"orderId":"o1","executionId":"e2","receiptId":receipt,"nextPosition":null})).await;
    quiet(&server).await;
    let conn = db(&root);
    assert_eq!(
        conn.query_row(
            "SELECT count(*) FROM executions WHERE order_id='o1' AND sent=1 AND reported=1",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        2
    );
    assert_eq!(
        conn.query_row(
            "SELECT count(*) FROM jobs WHERE page IS NOT NULL",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
}

#[tokio::test]
async fn early_eligibility_cannot_send_then_timer_rechecks_after_deadline() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let now = || {
        i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).unwrap()
    };
    let due = now() + 2500;
    let (_child, _stream, req) = seed(&root, &server, due).await;
    let first = api(&server, "GET", &lookup(&req)).await;
    assert!(now() < due);
    let mut early = eligible();
    early["recoveryCheck"] = json!("9db12758-336c-4b3f-8179-f70612d5dba4");
    first.reply(200, &early).await;
    let ws = api(&server, "GET", "collection/workspace").await;
    assert!(now() >= due);
    ws.reply(200, &workspace()).await;
    api(&server, "GET", &lookup(&req))
        .await
        .reply(200, &eligible())
        .await;
    let d = grant(&server, &root, "READ_TIMEOUT").await;
    assert_ne!(d.body["requestId"], req["requestId"]);
    drop(d);
    let v = published_events(&root).await;
    let cmd = call(&root, &v, search());
    snapshot(&server, &workspace()).await;
    api(&server, "GET", &lookup(&req))
        .await
        .reply(200, &eligible())
        .await;
    assert!(cmd.await.unwrap().is_err());
    quiet(&server).await;
    assert_eq!(
        db(&root)
            .query_row("SELECT count(*) FROM executions WHERE sent=1", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn late_page_wins_once_after_second_execution_is_evidence_only() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _stream, req) = seed(&root, &server, 1).await;
    api(&server, "GET", &lookup(&req))
        .await
        .reply(200, &eligible())
        .await;
    let reissue = grant(&server, &root, "READ_TIMEOUT").await;
    assert_ne!(reissue.body["requestId"], req["requestId"]);
    let mut answer = reissue.body.clone();
    answer["apiKey"] = Value::Null;
    reissue.reply(200, &answer).await;
    let page = api(&server, "POST", "collection/receipts").await;
    let first_id = page.body["receiptId"].clone();
    page.reply(200,&json!({"version":1,"result":"EVIDENCE_ONLY","receiptId":first_id,"orderId":"o1","executionId":"e2"})).await;
    let v = published_events(&root).await;
    let again = call(&root, &v, search());
    snapshot(&server, &workspace()).await;
    let req_path = lookup(&req);
    let late = api(&server, "GET", &req_path).await;
    late.reply(200,&json!({"version":1,"decision":"REUSE","billing":"ESTIMATED","orderId":"o1","items":[{"platform":"douyin","creatorUid":"000123","source":"SEARCH"}],"hasMore":false,"nextPosition":null})).await;
    snapshot(&server, &workspace()).await;
    assert!(again.await.unwrap().is_ok());
    let read = call(&root, &v, search());
    snapshot(&server, &workspace()).await;
    snapshot(&server, &workspace()).await;
    assert!(read.await.unwrap().is_ok());
    let conn = db(&root);
    let raw: String = conn
        .query_row("SELECT page FROM jobs WHERE order_id='o1'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&raw).unwrap()["items"][0]["creatorUid"],
        "000123"
    );
    assert_eq!(
        conn.query_row("SELECT count(*) FROM executions WHERE sent=1", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        2
    );
    let other = call(
        &root,
        &v,
        json!({"action":"search","query":"其他","source":"SEARCH"}),
    );
    snapshot(&server, &workspace()).await;
    let allow = api(&server, "POST", "collection/authorize").await;
    assert_eq!(allow.body["params"]["query"], "其他");
    allow
        .reply(
            200,
            &json!({"version":1,"decision":"PAUSED","reason":"POLICY"}),
        )
        .await;
    assert_eq!(other.await.unwrap().unwrap_err(), "paused");
    quiet(&server).await;
}

#[tokio::test]
async fn lost_second_permit_keeps_original_lookup_without_reauthorization() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _stream, req) = seed(&root, &server, 1).await;
    api(&server, "GET", &lookup(&req))
        .await
        .reply(200, &eligible())
        .await;
    let q = api(&server, "POST", "collection/authorize").await;
    verify_recheck(&root, &q.body, "READ_TIMEOUT");
    assert_ne!(q.body["requestId"], req["requestId"]);
    drop(q);
    let v = published_events(&root).await;
    for _ in 0..2 {
        let cmd = call(&root, &v, search());
        snapshot(&server, &workspace()).await;
        api(&server, "GET", &lookup(&req))
            .await
            .reply(200, &eligible())
            .await;
        assert_eq!(cmd.await.unwrap().unwrap_err(), "busy");
    }
    assert_eq!(
        db(&root)
            .query_row("SELECT count(*) FROM executions", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
    quiet(&server).await;
}

#[tokio::test]
async fn paired_proxy_413_retains_page_and_only_looks_up_receipt_on_repeat() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _stream, v) = online(&root, &server).await;
    let first = call(&root, &v, search());
    let (_, d) = permit(&server, &root).await;
    let mut grant = d.body.clone();
    grant["apiKey"] = Value::Null;
    d.reply(200, &grant).await;
    let wire = api(&server, "POST", "collection/receipts").await;
    let original = wire.body.clone();
    let path = format!(
        "collection/receipts/{}",
        original["receiptId"].as_str().unwrap()
    );
    wire.reply(413, &json!({"version":1,"code":"PAGE_TOO_LARGE"}))
        .await;
    api(&server, "GET", &path)
        .await
        .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
        .await;
    assert!(first.await.unwrap().is_err());
    let retry = call(&root, &v, search());
    snapshot(&server, &workspace()).await;
    api(&server, "GET", &path)
        .await
        .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
        .await;
    assert!(retry.await.unwrap().is_err());
    quiet(&server).await;
    let persisted=db(&root).query_row("SELECT e.receipt FROM executions e JOIN rejected_sizes r ON r.execution=e.id JOIN jobs j ON e.job=j.id WHERE e.sent=1 AND e.reported=0 AND j.page IS NULL",[],|r|r.get::<_,String>(0)).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&persisted).unwrap(), original);
}

#[tokio::test]
async fn delayed_lookup_or_contradictory_eligibility_cannot_grant_a_second_execution() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _stream, req) = seed(&root, &server, 1).await;
    let v = published_events(&root).await;
    let mut wrong = eligible();
    wrong["previousExecutionId"] = json!("wrong");
    api(&server, "GET", &lookup(&req))
        .await
        .reply(200, &wrong)
        .await;
    for field in [
        "billing",
        "items",
        "code",
        "requestId",
        "decision",
        "reason",
        "previousExecutionId",
        "orderId",
    ] {
        let mut invalid = eligible();
        invalid[field] = json!("CHARGED");
        let action = call(&root, &v, search());
        snapshot(&server, &workspace()).await;
        api(&server, "GET", &lookup(&req))
            .await
            .reply(200, &invalid)
            .await;
        assert!(action.await.unwrap().is_err());
    }
    assert_eq!(
        db(&root)
            .query_row("SELECT count(*) FROM executions WHERE sent=1", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        1
    );
    quiet(&server).await;
}

mod empty;
