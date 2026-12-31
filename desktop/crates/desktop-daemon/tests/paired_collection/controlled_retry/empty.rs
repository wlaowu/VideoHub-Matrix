use super::*;

fn catalog() -> Value {
    let mut ws = workspace();
    let sample = sample();
    let a = &sample["assignments"]["response"]["assignments"][0];
    ws["creators"] = json!([{"uid":a["creatorUid"],"workstationId":"station-a","owner":"本机","assignmentId":a["assignmentId"],"sources":["IMPORT"],"completed":0,"lastSeen":0,"nextPosition":{"cursor":"0"},"catalog":{"secUserId":"creator","displayName":"测试作者","blocked":false,"status":"UNREAD","screening":"PENDING","pages":0,"items":[]}}]);
    ws
}
fn now() -> i64 {
    i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).unwrap()
}

#[tokio::test]
async fn empty_catalog_rechecks_after_five_seconds_and_uses_the_original_cursor_only_once() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, approved, events, v) = online(&root, &server).await;
    let ws = catalog();
    let c = &ws["creators"][0];
    let first = call(
        &root,
        &v,
        json!({"action":"collectCreator","uid":c["uid"],"assignmentId":c["assignmentId"]}),
    );
    snapshot(&server, &ws).await;
    let auth = api(&server, "POST", "collection/authorize").await;
    let req = auth.body.clone();
    assert_eq!(req["position"], json!({"cursor":"0"}));
    assert_eq!(req["endpoint"], "mock.catalog.page");
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":"o1","executionId":"e1","requestId":req["requestId"],"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let d = api(&server, "POST", "collection/dispatch").await;
    let mut grant1 = d.body.clone();
    grant1["apiKey"] = Value::Null;
    d.reply(200, &grant1).await;
    let packet = api(&server, "POST", "collection/receipts").await;
    let mut receipt = packet.body.clone();
    assert_eq!(receipt["nextPosition"], json!({"cursor":"20"}));
    assert_eq!(receipt["hasMore"], true);
    receipt["items"] = json!([]);
    drop(child);
    drop(events);
    drop(packet);
    assert!(first.await.unwrap().is_err());
    // Simulate the durable first-page evidence of a stopped paired worker.
    let conn = Connection::open_with_flags(
        root.join("native-collection-mock.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .unwrap();
    let due = now() + 5000;
    assert_eq!(conn.execute("UPDATE executions SET receipt=?1,deadline=?2,reported=1 WHERE id='e1' AND attempt=0 AND sent=1",params![receipt.to_string(),due]).unwrap(),1);
    drop(conn);
    let (_child, _stream, req) = restart(&root, &server, approved, req, &ws).await;
    let original = lookup(&req);
    let early = api(&server, "GET", &original).await;
    assert!(now() < due);
    early
        .reply(
            200,
            &json!({"version":1,"orderId":"o1","decision":"REVIEW"}),
        )
        .await;
    quiet(&server).await;
    let fresh = api(&server, "GET", "collection/workspace").await;
    assert!(now() >= due);
    fresh.reply(200, &ws).await;
    let mut response = eligible();
    response["reason"] = json!("EMPTY_PAGE");
    api(&server, "GET", &original)
        .await
        .reply(200, &response)
        .await;
    let d = grant(&server, &root, "EMPTY_PAGE").await;
    let mut grant2 = d.body.clone();
    grant2["apiKey"] = Value::Null;
    d.reply(200, &grant2).await;
    let result = api(&server, "POST", "collection/receipts").await;
    assert_eq!(result.body["executionId"], "e2");
    assert_eq!(result.body["requestId"], grant2["requestId"]);
    assert_eq!(result.body["nextPosition"], receipt["nextPosition"]);
    assert_eq!(result.body["items"][0]["episode"], 1);
    let end = json!({"version":1,"orderId":"o1","executionId":"e2","receiptId":result.body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":null,"nextPosition":result.body["nextPosition"]});
    result.reply(200, &end).await;
    quiet(&server).await;
    let conn = db(&root);
    assert_eq!(
        conn.query_row(
            "SELECT count(*) FROM executions WHERE sent=1 AND reported=1 AND receipt IS NOT NULL",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        2
    );
    assert_eq!(conn.query_row("SELECT count(*) FROM jobs WHERE page IS NOT NULL AND json_extract(position,'$.cursor')='20'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
}

#[tokio::test]
async fn incomplete_or_inconsistent_check_never_claims_the_original_request() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _stream, req) = seed(&root, &server, 1).await;
    let path = lookup(&req);
    api(&server, "GET", &path)
        .await
        .reply(
            200,
            &json!({"version":1,"orderId":"o1","decision":"RECOVERY_ELIGIBLE"}),
        )
        .await;
    let v = published_events(&root).await;
    for (key, value) in [
        ("reason", json!("EMPTY_PAGE")),
        ("reason", json!("OTHER")),
        ("recoveryCheck", json!("")),
        ("recoveryCheck", json!("x/y")),
        ("recoveryCheck", Value::Null),
        ("previousExecutionId", Value::Null),
        ("proof", json!({})),
        ("version", json!(2)),
    ] {
        let mut bad = eligible();
        bad[key] = value;
        let command = call(&root, &v, search());
        snapshot(&server, &workspace()).await;
        api(&server, "GET", &path).await.reply(200, &bad).await;
        assert_eq!(command.await.unwrap().unwrap_err(), "invalid");
    }
    assert_eq!(
        db(&root)
            .query_row(
                "SELECT count(*) FROM jobs WHERE recovery_id IS NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        1
    );
    quiet(&server).await;
}
