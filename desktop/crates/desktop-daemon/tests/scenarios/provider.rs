use super::*;

#[tokio::test]
async fn read_timeout_rechecks_deadline_and_consumes_exactly_one_new_execution() {
    let mut lab = Lab::new("assigned").await;
    let worker = lab.launch().await;
    let slow = lab.send().await;
    let report = lab.next().await;
    let sample = &lab.sample["edge"]["timeout"];
    assert_receipt(&report, &sample["request"]);
    assert_ne!(report.body, lab.sample["edge"]["invalid"]["legacyTimeout"]);
    let mut ack = sample["response"].clone();
    ack["receiptId"] = report.body["receiptId"].clone();
    report.reply(200, &ack).await;
    lab.wait_reported(ack["executionId"].as_str().unwrap())
        .await;
    drop(slow);
    drop(worker);
    assert_eq!(lab.position(), json!({"cursor":"0"}));
    let eligible = &lab.sample["noGrant"][4]["response"];
    lab.config["nowMs"] = json!(300999);
    let early = lab.launch().await;
    lab.next().await.reply(200, eligible).await;
    lab.no_packet().await;
    assert!(
        timeout(Duration::from_millis(150), lab.matrix.accept())
            .await
            .is_err()
    );
    drop(early);
    lab.config["nowMs"] = json!(301000);
    let worker = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check("GET", "collection/requests/req-a");
    lookup.reply(200, eligible).await;
    let recovery = lab.next().await;
    recovery.check("POST", "collection/authorize");
    let mut expected = lab.sample["recovery"]["request"].clone();
    expected["requestId"] = recovery.body["requestId"].clone();
    assert_ne!(expected["requestId"], "req-a");
    assert_eq!(recovery.body, expected);
    let mut grant = lab.sample["recovery"]["grant"].clone();
    grant["requestId"] = expected["requestId"].clone();
    recovery.reply(201, &grant).await;
    let packet = lab.packet().await;
    assert_eq!(packet.body["executionId"], "exec-2");
    assert_eq!(packet.body["position"], json!({"cursor":"0"}));
    drop(worker);
    drop(packet);
    lab.config["nowMs"] = json!(90000000);
    lab.config["keyVersion"] = json!("k2");
    let _worker = lab.launch().await;
    let query = lab.next().await;
    query.check(
        "GET",
        &format!(
            "collection/requests/{}",
            expected["requestId"].as_str().unwrap()
        ),
    );
    query.reply(200, eligible).await;
    lab.no_packet().await;
    assert_eq!(
        *lab.packets.borrow(),
        BTreeMap::from([("exec-1".to_owned(), 1), ("exec-2".to_owned(), 1)])
    );
    assert_eq!(
        lab.db()
            .query_row(
                "SELECT count(*) FROM matrix_tikhub_recovery_claim",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn upstream_faults_are_not_followed_or_retried() {
    use tokio::io::AsyncWriteExt;
    for (status, kind) in [
        (429, "429"),
        (500, "500"),
        (503, "500"),
        (302, "UNEXPECTED_RESPONSE"),
        (0, "DISCONNECTED"),
        (401, "401"),
        (403, "403"),
        (404, "404"),
        (402, "402"),
    ] {
        let lab = Lab::new("discovery").await;
        let _worker = lab.launch().await;
        let mut packet = lab.send().await;
        if status != 0 {
            let reply = format!(
                "HTTP/1.1 {status} Test\r\nRetry-After: 65\r\nLocation: http://{}/extra\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                lab.provider.local_addr().unwrap()
            );
            packet.socket.write_all(reply.as_bytes()).await.unwrap();
        }
        drop(packet);
        let w = lab.next().await;
        assert_eq!(w.body["outcome"], "UNKNOWN");
        assert_eq!(w.body["error"], kind);
        assert!(w.body.get("errorCode").is_none());
        assert!(w.body.get("items").is_none());
        if status == 429 {
            assert_eq!(
                lab.db()
                    .query_row("SELECT deadline FROM executions", [], |r| r
                        .get::<_, i64>(0))
                    .unwrap(),
                66000
            );
        }
        lab.no_packet().await;
        assert_eq!(lab.position(), json!({"cursor":"0"}));
    }
}

#[tokio::test]
async fn account_backoff_blocks_a_different_page_after_restart() {
    restart_after_throttle(true).await;
}

#[tokio::test]
async fn throttle_ack_interrupted_before_sqlite_commit_rechecks_receipt_first() {
    restart_after_throttle(false).await;
}

async fn restart_after_throttle(committed: bool) {
    let mut lab = Lab::new("discovery").await;
    let worker = lab.launch().await;
    let w = lab.send().await;
    w.reply(429, &json!({})).await;
    let receipt = lab.next().await;
    let ack = json!({"version":1,"orderId":"order-d","executionId":"exec-d","receiptId":receipt.body["receiptId"],"result":"ACK","billing":"REVIEW"});
    if committed {
        receipt.reply(200, &ack).await;
        lab.wait_reported("exec-d").await;
        lab.no_packet().await;
        drop(worker);
    } else {
        // Force the interruption between HTTP acknowledgement and SQLite commit.
        let blocker = rusqlite::Connection::open(lab.path.join("collection.sqlite3")).unwrap();
        blocker.execute_batch("BEGIN IMMEDIATE").unwrap();
        receipt.reply(200, &ack).await;
        lab.no_packet().await;
        drop(worker);
        blocker.execute_batch("ROLLBACK").unwrap();
    }
    lab.config["nowMs"] = json!(59999);
    let mut other = lab.config["requests"][0].clone();
    other["position"]["cursor"] = json!("123");
    other["requestId"] = json!("another-query");
    other["params"]["query"] = json!("独立查询");
    lab.config["requests"] = json!([other]);
    let worker = lab.launch().await;
    let _worker = if !committed {
        let receipt_id = ack["receiptId"].as_str().unwrap();
        let lookup = lab.next().await;
        lookup.check("GET", &format!("collection/receipts/{receipt_id}"));
        lookup.reply(200, &ack).await;
        lab.wait_reported("exec-d").await;
        lab.no_packet().await;
        drop(worker);
        lab.launch().await
    } else {
        worker
    };
    let query = lab.next().await;
    query.check("GET", "collection/requests/req-discover-a");
    query
        .reply(200, &lab.sample["discovery"]["concurrent"]["response"])
        .await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
}

#[tokio::test]
async fn discovered_creator_metadata_crosses_the_receipt_without_any_assigned_uid() {
    let lab = Lab::new("discovery").await;
    let _worker = lab.launch().await;
    let packet = lab.send().await;
    let results = json!([{"platform":"douyin","creatorUid":"00042","source":"SEARCH"}]);
    packet.reply(200,&json!({"providerRequestId":"mock-d","items":results,"nextPosition":{"cursor":"00030"},"hasMore":false})).await;
    let receipt = lab.next().await;
    assert_eq!(receipt.body["items"], results);
    assert!(receipt.body.get("assignmentId").is_none());
}

#[tokio::test]
async fn upstream_uses_only_the_runtime_mock_key() {
    let mut lab = Lab::new("assigned").await;
    let secret = uuid::Uuid::new_v4().to_string();
    lab.config["mockKey"] = json!(secret);
    let _worker = lab.launch().await;
    let packet = lab.send().await;
    assert!(!packet.headers.contains("x-lab-session"));
    assert!(
        packet
            .headers
            .contains(&format!("authorization: Bearer {secret}\r\n"))
    );
    assert!(!packet.body.to_string().contains(&secret));
    drop(packet);
    let receipt = lab.next().await;
    assert!(!receipt.headers.contains(&secret));
    assert!(!receipt.body.to_string().contains(&secret));
    let db = std::fs::read(lab.path.join("collection.sqlite3")).unwrap();
    assert!(
        !db.windows(secret.len())
            .any(|bytes| bytes == secret.as_bytes())
    );
}

#[tokio::test]
async fn known_throttle_survives_a_truncated_error_body() {
    use tokio::io::AsyncWriteExt;
    let lab = Lab::new("discovery").await;
    let _worker = lab.launch().await;
    let mut w = lab.send().await;
    w.socket
        .write_all(b"HTTP/1.1 429 Slow\r\nRetry-After: 77\r\nContent-Length: 20\r\n\r\n{")
        .await
        .unwrap();
    drop(w);
    let report = lab.next().await;
    assert_eq!(report.body["error"], "429");
    assert_eq!(
        lab.db()
            .query_row("SELECT deadline FROM executions", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        78000
    );
}
