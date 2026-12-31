//! Matrix refusals allow an explicit recheck at exactly one boundary.
use super::*;
use rusqlite::{Connection, OpenFlags};

fn ledger(root: &Path) -> Connection {
    Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap()
}

fn counts(root: &Path) -> (i64, i64, i64, i64) {
    ledger(root).query_row("SELECT (SELECT count(*) FROM jobs), count(*), coalesce(sum(sent),0), coalesce(sum(reported),0) FROM executions",[],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))).unwrap()
}

fn refusal() -> Value {
    json!({"version":1,"decision":"PAUSED","reason":"POLICY"})
}
fn rate_limit() -> Value {
    json!({"version":1,"code":"RATE_LIMITED"})
}

async fn finish(server: &TcpListener, dispatch: Wire, action: JoinHandle<Result<Value, String>>) {
    let mut grant = dispatch.body.clone();
    grant["apiKey"] = Value::Null;
    dispatch.reply(200, &grant).await;
    let receipt = api(server, "POST", "collection/receipts").await;
    assert_eq!(receipt.body["outcome"], "PAGE");
    for field in ["requestId", "orderId", "executionId"] {
        assert_eq!(receipt.body[field], grant[field]);
    }
    let ack = json!({"version":1,"orderId":grant["orderId"],"executionId":grant["executionId"],"receiptId":receipt.body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":"1000","nextPosition":receipt.body["nextPosition"]});
    receipt.reply(200, &ack).await;
    snapshot(server, &workspace()).await;
    assert!(action.await.unwrap().is_ok());
}

pub(super) async fn restart(
    root: &Path,
    server: &TcpListener,
    mut approved: Value,
) -> (Worker, Wire, View) {
    let next = start(root, server, "工作站 A");
    let get = incoming(server).await;
    get.check("POST", "workstations/pairing/status");
    approved["state"] = json!("BOUND");
    approved["expiresAt"] = Value::Null;
    get.reply(200, &approved).await;
    complete(server, &mut approved)
        .await
        .reply(200, &sample()["complete"]["response"])
        .await;
    ready(server).await;
    let events = stream(server).await;
    (next, events, published_events(root).await)
}

#[tokio::test]
async fn ungranted_pause_and_throttle_resume_same_request_after_restart_only_on_user_action() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, approved, events, v) = online(&root, &server).await;
    let mut original = None;
    for (status, body, code) in [
        (200, refusal(), "paused"),
        (429, rate_limit(), "rate_limited"),
    ] {
        let action = call(&root, &v, search());
        snapshot(&server, &workspace()).await;
        let auth = api(&server, "POST", "collection/authorize").await;
        assert_eq!(
            original.get_or_insert_with(|| auth.body.clone()),
            &auth.body
        );
        auth.reply(status, &body).await;
        assert_eq!(action.await.unwrap().unwrap_err(), code);
        assert_eq!(counts(&root), (1, 0, 0, 0));
        assert_eq!(
            ledger(&root)
                .query_row("SELECT started FROM jobs WHERE order_id IS NULL", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    drop(child);
    drop(events);
    let (_worker, _events, current) = restart(&root, &server, approved).await;
    quiet(&server).await;
    let action = call(&root, &current, search());
    let (request, dispatch) = permit(&server, &root).await;
    assert_eq!(Some(request), original);
    finish(&server, dispatch, action).await;
    assert_eq!(counts(&root), (1, 1, 1, 1));
    quiet(&server).await;
}

#[tokio::test]
async fn ambiguous_authorization_or_existing_order_can_only_be_looked_up() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _events, v) = online(&root, &server).await;
    for (index, (status, body)) in [
        (
            200,
            json!({"version":1,"decision":"PAUSED","orderId":"existing"}),
        ),
        (
            200,
            json!({"version":1,"decision":"PAUSED","reason":"POLICY","executionId":"x"}),
        ),
        (
            200,
            json!({"version":1,"decision":"PAUSED","reason":"POLICY","apiKey":null}),
        ),
        (
            200,
            json!({"version":1,"decision":"PAUSED","reason":"unknown"}),
        ),
        (
            200,
            json!({"version":2,"decision":"PAUSED","reason":"POLICY"}),
        ),
        (
            429,
            json!({"version":1,"code":"RATE_LIMITED","orderId":"x"}),
        ),
        (403, rate_limit()),
        (0, Value::Null),
    ]
    .into_iter()
    .enumerate()
    {
        let mut cmd = search();
        cmd["query"] = json!(format!("拒绝{index}"));
        let action = call(&root, &v, cmd.clone());
        snapshot(&server, &workspace()).await;
        let req = api(&server, "POST", "collection/authorize").await;
        let id = req.body["requestId"].as_str().unwrap().to_owned();
        if status == 0 {
            drop(req)
        } else {
            req.reply(status, &body).await
        }
        let error = action.await.unwrap().unwrap_err();
        assert!(!matches!(error.as_str(), "paused" | "rate_limited"));
        let action = call(&root, &v, cmd);
        snapshot(&server, &workspace()).await;
        api(&server, "GET", &format!("collection/requests/{id}"))
            .await
            .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
            .await;
        assert!(action.await.unwrap().is_err());
    }
    assert_eq!(counts(&root), (8, 0, 0, 0));
    quiet(&server).await;
}

fn denied() -> Value {
    json!({"version":1,"code":"DISPATCH_DENIED"})
}
fn pending(id: &Value) -> Value {
    let mut ws = workspace();
    ws["jobs"] = json!([{"id":id,"state":"PENDING","uid":null,"endpoint":"mock.discovery.page","createdAt":1000,"fault":null,"estimatedUsdMicros":null}]);
    ws
}

#[tokio::test]
async fn explicit_dispatch_refusal_requires_the_same_live_grant_and_fresh_online_dispatch() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _events, v) = online(&root, &server).await;
    let first = call(&root, &v, search());
    let (req, d) = permit(&server, &root).await;
    let original = d.body.clone();
    d.reply(403, &denied()).await;
    assert_eq!(first.await.unwrap().unwrap_err(), "paused");
    let ws = pending(&req["requestId"]);
    let status = call(&root, &v, json!({"action":"snapshot"}));
    snapshot(&server, &ws).await;
    assert!(status.await.unwrap().is_ok());
    quiet(&server).await;
    let next = call(&root, &v, search());
    snapshot(&server, &ws).await;
    let d = api(&server, "POST", "collection/dispatch").await;
    assert_eq!(d.body, original);
    d.reply(429, &rate_limit()).await;
    assert_eq!(next.await.unwrap().unwrap_err(), "rate_limited");
    assert_eq!(counts(&root), (1, 1, 0, 0));
    let next = call(&root, &v, search());
    snapshot(&server, &ws).await;
    let d = api(&server, "POST", "collection/dispatch").await;
    assert_eq!(d.body, original);
    finish(&server, d, next).await;
    assert_eq!(counts(&root), (1, 1, 1, 1));
    quiet(&server).await;
}

#[tokio::test]
async fn lost_dispatch_recheck_is_never_replayable() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _events, v) = online(&root, &server).await;
    let first = call(&root, &v, search());
    let (req, d) = permit(&server, &root).await;
    d.reply(429, &rate_limit()).await;
    assert_eq!(first.await.unwrap().unwrap_err(), "rate_limited");
    let ws = pending(&req["requestId"]);
    let next = call(&root, &v, search());
    snapshot(&server, &ws).await;
    drop(api(&server, "POST", "collection/dispatch").await);
    assert_eq!(next.await.unwrap().unwrap_err(), "unavailable");
    let after = call(&root, &v, search());
    snapshot(&server, &ws).await;
    let path = format!("collection/requests/{}", req["requestId"].as_str().unwrap());
    api(&server, "GET", &path)
        .await
        .reply(200, &json!({"version":1,"decision":"WAIT","orderId":"o1"}))
        .await;
    assert_eq!(after.await.unwrap().unwrap_err(), "busy");
    assert_eq!(counts(&root), (1, 1, 0, 0));
    quiet(&server).await;
}

#[tokio::test]
async fn dispatch_refusal_cannot_survive_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, mut approved, events, v) = online(&root, &server).await;
    let first = call(&root, &v, search());
    let (req, d) = permit(&server, &root).await;
    d.reply(403, &denied()).await;
    assert_eq!(first.await.unwrap().unwrap_err(), "paused");
    drop(child);
    drop(events);
    let _worker = start(&root, &server, "工作站 A");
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
    let one = incoming(&server).await;
    let two = incoming(&server).await;
    let (mut events, workspace) = if one.headers.contains("/workstations/events ") {
        (one, two)
    } else {
        (two, one)
    };
    events.check("GET", "workstations/events");
    events.socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n: connected\n\n").await.unwrap();
    let ws = pending(&req["requestId"]);
    workspace.check("GET", "collection/workspace");
    workspace.reply(200, &ws).await;
    let path = format!("collection/requests/{}", req["requestId"].as_str().unwrap());
    let wait = json!({"version":1,"orderId":"o1","decision":"WAIT"});
    api(&server, "GET", &path).await.reply(200, &wait).await;
    let current = published_events(&root).await;
    let after = call(&root, &current, search());
    snapshot(&server, &ws).await;
    api(&server, "GET", &path).await.reply(200, &wait).await;
    assert_eq!(after.await.unwrap().unwrap_err(), "busy");
    assert_eq!(counts(&root), (1, 1, 0, 0));
    quiet(&server).await;
}

mod assigned;

#[tokio::test]
async fn more_than_32_refusals_do_not_strand_the_first_or_last_query() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _events, v) = online(&root, &server).await;
    let mut cases = vec![];
    for n in 1..=33 {
        let mut cmd = search();
        cmd["query"] = json!(format!("短剧{n}"));
        let action = call(&root, &v, cmd.clone());
        snapshot(&server, &workspace()).await;
        let auth = api(&server, "POST", "collection/authorize").await;
        let id = auth.body["requestId"].clone();
        auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":format!("o{n}"),"executionId":format!("e{n}"),"requestId":id,"keyVersion":"k1","reservedUsdMicros":"0"})).await;
        let d = api(&server, "POST", "collection/dispatch").await;
        cases.push((cmd, d.body.clone()));
        d.reply(429, &rate_limit()).await;
        assert_eq!(action.await.unwrap().unwrap_err(), "rate_limited");
    }
    assert_eq!(counts(&root), (33, 33, 0, 0));
    for n in [0, 32] {
        let (cmd, expected) = &cases[n];
        let action = call(&root, &v, cmd.clone());
        snapshot(&server, &pending(&expected["requestId"])).await;
        let d = api(&server, "POST", "collection/dispatch").await;
        assert_eq!(&d.body, expected);
        finish(&server, d, action).await;
    }
    assert_eq!(counts(&root), (33, 33, 2, 2));
}

#[tokio::test]
async fn dispatch_unknown_version_order_conflict_or_auth_failure_never_enable_recheck() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _events, v) = online(&root, &server).await;
    for (n, (status, data)) in [
        (409, denied()),
        (403, json!({"version":1,"code":"STATION_DENIED"})),
        (403, json!({"version":2,"code":"DISPATCH_DENIED"})),
        (
            429,
            json!({"version":1,"code":"RATE_LIMITED","apiKey":null}),
        ),
        (503, rate_limit()),
    ]
    .into_iter()
    .enumerate()
    {
        let mut cmd = search();
        cmd["query"] = json!(format!("未知{n}"));
        let action = call(&root, &v, cmd.clone());
        snapshot(&server, &workspace()).await;
        let auth = api(&server, "POST", "collection/authorize").await;
        let id = auth.body["requestId"].clone();
        auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":format!("o{n}"),"executionId":format!("e{n}"),"requestId":id,"keyVersion":"k1","reservedUsdMicros":"0"})).await;
        api(&server, "POST", "collection/dispatch")
            .await
            .reply(status, &data)
            .await;
        assert!(action.await.unwrap().is_err());
        let retry = call(&root, &v, cmd);
        snapshot(&server, &pending(&id)).await;
        api(
            &server,
            "GET",
            &format!("collection/requests/{}", id.as_str().unwrap()),
        )
        .await
        .reply(
            200,
            &json!({"version":1,"decision":"WAIT","orderId":format!("o{n}")}),
        )
        .await;
        assert_eq!(retry.await.unwrap().unwrap_err(), "busy");
    }
    assert_eq!(counts(&root), (5, 5, 0, 0));
}
