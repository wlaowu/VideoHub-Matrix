use super::*;

#[tokio::test]
async fn page_and_pending_report_survive_lost_ack_without_a_second_charge() {
    let lab = Lab::new("assigned").await;
    let child = lab.launch().await;
    let w = lab.page().await;
    let original = w.body.clone();
    drop(child);
    drop(w);
    let _child = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check(
        "GET",
        &format!(
            "collection/receipts/{}",
            original["receiptId"].as_str().unwrap()
        ),
    );
    let missing = &lab.sample["edge"]["missing"];
    lookup
        .reply(
            missing["status"].as_u64().unwrap() as u16,
            &missing["response"],
        )
        .await;
    let retry = lab.next().await;
    assert_eq!(retry.body, original);
    let mut ack = lab.sample["assigned"]["receipt"]["response"].clone();
    ack["receiptId"] = original["receiptId"].clone();
    retry.reply(200, &ack).await;
    lab.advanced().await;
    lab.no_packet().await;
}

#[tokio::test]
async fn estimated_ack_with_unknown_price_completes_and_preserves_unknown() {
    let lab = Lab::new("assigned").await;
    let _worker = lab.launch().await;
    let receipt = lab.page().await;
    let mut ack = lab.sample["assigned"]["receipt"]["response"].clone();
    ack["receiptId"] = receipt.body["receiptId"].clone();
    ack["billing"] = json!("ESTIMATED");
    ack["estimatedUsdMicros"] = Value::Null;
    let execution_id = receipt.body["executionId"].as_str().unwrap().to_owned();
    receipt.reply(200, &ack).await;
    let current = incoming(&lab.matrix).await;
    current.check("POST", "workstations/sync");
    assert_eq!(current.body, lab.sample["workstation"]["sync"]["request"]);
    current
        .reply(200, &lab.sample["workstation"]["sync"]["response"])
        .await;
    lab.wait_reported(&execution_id).await;
    lab.no_packet().await;
    assert!(
        lab.db()
            .query_row("SELECT reported FROM executions", [], |row| row
                .get::<_, bool>(0))
            .unwrap()
    );
}

#[tokio::test]
async fn restart_after_send_queries_by_original_number_only() {
    let lab = Lab::new("discovery").await;
    let worker = lab.launch().await;
    let w = lab.send().await;
    assert_eq!(
        w.body["params"],
        json!({"platform":"douyin","query":"样例"})
    );
    drop(worker);
    drop(w);
    let _worker = lab.launch().await;
    let query = lab.next().await;
    query.check("GET", "collection/requests/req-discover-a");
    query
        .reply(200, &lab.sample["discovery"]["concurrent"]["response"])
        .await;
    lab.no_packet().await;
}

#[tokio::test]
async fn lost_grant_and_crash_before_dispatch_never_replay_the_execution() {
    for received in [false, true] {
        let lab = Lab::new("assigned").await;
        let worker = lab.launch().await;
        let w = lab.authorize().await;
        if received {
            w.reply(201, &lab.sample["assigned"]["authorize"]["response"])
                .await;
            let sync = incoming(&lab.matrix).await;
            sync.check("POST", "workstations/sync");
            let sent: bool = lab
                .db()
                .query_row("SELECT sent FROM executions", [], |r| r.get(0))
                .unwrap();
            assert!(!sent);
        }
        drop(worker);
        let _worker = lab.launch().await;
        let lookup = lab.next().await;
        lookup.check("GET", "collection/requests/req-a");
        lookup
            .reply(201, &lab.sample["assigned"]["authorize"]["response"])
            .await;
        lab.no_packet().await;
    }
}

#[tokio::test]
async fn page_thirty_lost_ack_requires_exact_digest_and_matching_execution() {
    let mut lab = Lab::new("assigned").await;
    lab.config["requests"][0]["position"] = json!({"cursor":"00029"});
    // Seed 29 previously confirmed pages in a stopped, isolated workspace.
    let previous = lab.launch().await;
    drop(previous);
    {
        let mut db = Connection::open(lab.path.join("collection.sqlite3")).unwrap();
        let tx = db.transaction().unwrap();
        for index in 0..29 {
            let mut request = lab.config["requests"][0].clone();
            let key = format!("history-{index}");
            let from = json!({"cursor":format!("{index:05}")});
            let to = json!({"cursor":format!("{:05}",index+1)});
            request["requestId"] = json!(key);
            request["position"] = from;
            let page = json!({"items":[],"hasMore":true,"nextPosition":to});
            tx.execute(
                "INSERT INTO jobs(id,intent,query_key,position,started,order_id,page)
                VALUES(?1,?2,?3,?4,1,?1,?5)",
                rusqlite::params![
                    key,
                    request.to_string(),
                    json!([request["endpoint"], request["params"], request["position"]])
                        .to_string(),
                    to.to_string(),
                    page.to_string()
                ],
            )
            .unwrap();
        }
        tx.commit().unwrap();
    }
    let worker = lab.launch().await;
    let w = lab.page().await;
    let mut ack = lab.sample["assigned"]["receiptLookup"]["response"].clone();
    ack["receiptId"] = w.body["receiptId"].clone();
    drop(worker);
    drop(w);
    for field in [
        "pageSha256",
        "executionId",
        "receiptId",
        "orderId",
        "nextPosition",
        "billing",
    ] {
        let _worker = lab.launch().await;
        let mut wrong = ack.clone();
        wrong[field] = json!("other");
        lab.next().await.reply(200, &wrong).await;
        lab.no_packet().await;
        assert_eq!(lab.position(), json!({"cursor":"00029"}));
    }
    let _worker = lab.launch().await;
    lab.next().await.reply(200, &ack).await;
    lab.advanced().await;
    lab.no_packet().await;
    assert_eq!(lab.packets.borrow().get("exec-1"), Some(&1));
    assert_eq!(lab.packets.borrow().len(), 1);
    assert_eq!(
        lab.db()
            .query_row(
                "SELECT count(*) FROM jobs WHERE page IS NOT NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        30
    );
}

#[tokio::test]
async fn archive_work_ids_survive_the_wire_sqlite_and_restart() {
    let lab = Lab::new("assigned").await;
    let worker = lab.launch().await;
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../docs/01-六阶段方案/依据/VideoHub-TikHub-App-Web-94871878180-20261224.json");
    let archive: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let mut works = vec![];
    for source in ["app", "web"] {
        for row in archive[source]["rows"].as_array().unwrap() {
            let item = json!({"workId":row["id"].as_str().unwrap()});
            if !works.contains(&item) {
                works.push(item)
            }
        }
    }
    assert_eq!(works.len(), 26);
    works.push(json!({"workId":"000123456789012345678901234"}));
    let packet = lab.send().await;
    packet.reply(200,&json!({"providerRequestId":"mock-02","items":works,"nextPosition":{"cursor":"00030"},"hasMore":false})).await;
    let receipt = lab.next().await;
    assert_eq!(receipt.body["items"], json!(works));
    assert_eq!(receipt.body.get("nextPosition"), Some(&Value::Null));
    let mut ack = lab.sample["edge"]["terminal"]["response"].clone();
    ack["receiptId"] = receipt.body["receiptId"].clone();
    receipt.reply(200, &ack).await;
    lab.committed(&Value::Null).await;
    drop(worker);
    let _worker = lab.launch().await;
    lab.recheck().await;
    let text: String = lab
        .db()
        .query_row("SELECT page FROM jobs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&text).unwrap()["items"],
        json!(works)
    );
    lab.no_packet().await;
}

#[tokio::test]
async fn discovery_v5_reuses_original_fields_and_blocks_repeated_position() {
    for next in [
        json!("1"),
        json!("2"),
        json!("3"),
        json!(2),
        json!("02"),
        json!("201"),
    ] {
        let mut lab = Lab::new("discovery").await;
        let edge = &lab.sample["edge"]["v5"];
        lab.config["requests"][0] = edge["request"].clone();
        let position = edge["request"]["position"].clone();
        let mut page = edge["page"].clone();
        page["version"] = json!(1);
        page["orderId"] = json!("order-d");
        page["decision"] = json!("REUSE");
        page["billing"] = json!("ESTIMATED");
        page["nextPosition"]["page"] = next.clone();
        let _worker = lab.launch().await;
        lab.authorize().await.reply(200, &page).await;
        if next == "2" {
            lab.recheck().await;
        }
        lab.no_packet().await;
        assert_eq!(
            lab.position(),
            if next == "2" {
                page["nextPosition"].clone()
            } else {
                position
            }
        );
    }
}

#[tokio::test]
async fn repeated_query_keeps_the_unresolved_request_across_batches() {
    let mut lab = Lab::new("discovery").await;
    let worker = lab.launch().await;
    lab.authorize()
        .await
        .reply(200, &lab.sample["discovery"]["concurrent"]["response"])
        .await;
    lab.no_packet().await;
    drop(worker);
    lab.config["requests"][0]["batchId"] = json!("next-batch");
    lab.config["requests"][0]["requestId"] = json!("fresh-id");
    let _worker = lab.launch().await;
    let w = lab.next().await;
    w.check("GET", "collection/requests/req-discover-a");
    assert_eq!(
        lab.db()
            .query_row("SELECT count(*) FROM jobs", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn service_unavailable_during_sync_defers_the_saved_report() {
    let lab = Lab::new("assigned").await;
    let worker = lab.launch().await;
    let receipt = lab.page().await;
    drop(worker);
    drop(receipt);
    let _worker = lab.launch().await;
    let sync = incoming(&lab.matrix).await;
    assert_eq!(sync.body["assignmentId"], "assignment-7");
    sync.reply(503, &lab.sample["workstation"]["errors"][3]["response"])
        .await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
    assert_eq!(lab.position(), json!({"cursor":"0"}));
}

#[tokio::test]
async fn receipt_lookup_cannot_substitute_a_different_request() {
    let lab = Lab::new("assigned").await;
    let worker = lab.launch().await;
    let w = lab.page().await;
    let mut ack = lab.sample["assigned"]["receiptLookup"]["response"].clone();
    ack["receiptId"] = w.body["receiptId"].clone();
    ack["requestId"] = json!("unrelated");
    drop(worker);
    drop(w);
    let _worker = lab.launch().await;
    lab.next().await.reply(200, &ack).await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    assert_eq!(lab.position(), json!({"cursor":"0"}));
}

#[tokio::test]
async fn invalid_receipt_does_not_advance_on_conflicting_or_missing_work_ids() {
    for items in [
        json!([["012345"]]),
        json!([{"workId":12345}]),
        json!([{"workId":"1e5"}]),
        json!([{"workId":"123","url":"ignored"}]),
        json!(vec![json!({"workId":"123"}); 101]),
    ] {
        let lab = Lab::new("assigned").await;
        let _worker = lab.launch().await;
        let w = lab.send().await;
        w.reply(200,&json!({"providerRequestId":"mock-invalid","items":items,"nextPosition":{"cursor":"00030"},"hasMore":true})).await;
        let receipt = lab.next().await;
        assert_eq!(receipt.body["error"], "INVALID_PAGE");
        assert_eq!(lab.position(), json!({"cursor":"0"}));
    }
}

#[tokio::test]
async fn unknown_price_is_durable_after_restart_lookup_and_repost() {
    for found in [true, false] {
        let lab = Lab::new("assigned").await;
        let child = lab.launch().await;
        let packet = lab.page().await;
        let receipt = packet.body.clone();
        drop(packet);
        drop(child);
        let child = lab.launch().await;
        let mut ack = lab.sample["assigned"]["receiptLookup"]["response"].clone();
        ack["receiptId"] = receipt["receiptId"].clone();
        ack["billing"] = json!("ESTIMATED");
        ack["estimatedUsdMicros"] = Value::Null;
        let lookup = lab.next().await;
        lookup.check(
            "GET",
            &format!(
                "collection/receipts/{}",
                receipt["receiptId"].as_str().unwrap()
            ),
        );
        let answer = if found {
            lookup
        } else {
            lookup
                .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
                .await;
            let again = lab.next().await;
            assert_eq!(again.body, receipt);
            again
        };
        answer.reply(200, &ack).await;
        lab.advanced().await;
        drop(child);
        let _next = lab.launch().await;
        assert_eq!(lab.db().query_row("SELECT count(*) FROM receipt_confirmations WHERE estimated_usd_micros IS NULL AND billing='ESTIMATED'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        lab.no_packet().await;
    }
}
