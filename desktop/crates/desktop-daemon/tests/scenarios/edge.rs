use super::*;

#[tokio::test]
async fn rate_limit_uses_iso_deadline_and_scope() {
    use tokio::io::AsyncWriteExt;
    let mut lab = Lab::new("assigned").await;
    lab.config["nowMs"] = json!(1798732200000_u64);
    let _worker = lab.launch().await;
    let mut packet = lab.send().await;
    packet.socket.write_all(b"HTTP/1.1 429 Test\r\nRetry-After: 60\r\nX-RateLimit-Scope: endpoint\r\nContent-Length: 0\r\n\r\n").await.unwrap();
    let w = lab.next().await;
    assert_receipt(&w, &lab.sample["edge"]["rateLimited"]["request"]);
    let deadline: i64 = lab
        .db()
        .query_row("SELECT deadline FROM executions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(deadline, 1798732260000);
    lab.no_packet().await;
}

#[tokio::test]
async fn provider_terminal_cursor_is_local_evidence_only() {
    let lab = Lab::new("assigned").await;
    let _worker = lab.launch().await;
    let packet = lab.send().await;
    let edge = &lab.sample["edge"];
    let raw = &edge["invalid"]["terminalPosition"];
    packet
        .reply(
            200,
            &json!({"items":raw["items"],"nextPosition":raw["nextPosition"],
        "hasMore":false,"providerRequestId":raw["providerRequestId"]}),
        )
        .await;
    let w = lab.next().await;
    assert_receipt(&w, &edge["terminal"]["request"]);
    let cursor: String = lab
        .db()
        .query_row(
            "SELECT position FROM provider_positions WHERE execution='exec-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&cursor).unwrap(),
        raw["nextPosition"]
    );
    let mut ack = edge["terminal"]["response"].clone();
    ack["receiptId"] = w.body["receiptId"].clone();
    w.reply(200, &ack).await;
    lab.committed(&Value::Null).await;
    lab.no_packet().await;
}

#[tokio::test]
async fn provider_v5_counter_converts_only_at_the_wire_boundary() {
    let mut lab = Lab::new("discovery").await;
    let edge = &lab.sample["edge"];
    let v5 = &edge["v5"];
    lab.config["requests"][0] = v5["request"].clone();
    let _worker = lab.launch().await;
    let packet = lab.send().await;
    assert_eq!(packet.body["position"], edge["invalid"]["numericPosition"]);
    let mut raw = v5["page"].clone();
    raw["nextPosition"]["page"] = json!(2);
    raw["providerRequestId"] = json!("mock-v5");
    packet.reply(200, &raw).await;
    let w = lab.next().await;
    for field in ["items", "hasMore", "nextPosition"] {
        assert_eq!(w.body[field], v5["page"][field]);
    }
    let receipt_id = w.body["receiptId"].clone();
    w.reply(
        200,
        &json!({"version":1,"result":"ACK","billing":"ESTIMATED",
        "orderId":"order-d","executionId":"exec-d","receiptId":receipt_id,
        "estimatedUsdMicros":"1800","nextPosition":v5["page"]["nextPosition"]}),
    )
    .await;
    lab.committed(&v5["page"]["nextPosition"]).await;
}

#[tokio::test]
async fn rejects_numeric_matrix_input_and_mixed_scope() {
    use videohub_matrix_core::collection::{Intent, Page};
    let v = fixture();
    let edge = &v["edge"];
    let mut request = edge["v5"]["request"].clone();
    request["position"] = edge["invalid"]["numericPosition"].clone();
    assert!(Intent::parse(&request).is_err());
    for scope in ["assigned", "discovery"] {
        let intent = Intent::parse(&v[scope]["authorize"]["request"]).unwrap();
        let mut wrong = v["assigned"]["lookup"]["response"].clone();
        if scope == "assigned" {
            wrong["items"] = edge["v5"]["page"]["items"].clone();
        }
        assert!(Page::parse(&wrong, &intent).is_err());
        assert!(Page::parse(&edge["v5"]["page"], &intent).is_err());
        assert!(Page::parse(&edge["invalid"]["terminalPosition"], &intent).is_err());
    }
}

// Replay complete frozen messages, including fixture receipt IDs, from a
// stopped worker. The HTTP peers below never translate business fields.
#[tokio::test]
async fn exact_fixture_receipts_and_acks_cross_the_daemon_unchanged() {
    for name in ["timeout", "rateLimited", "terminal", "charged"] {
        let lab = Lab::new("assigned").await;
        let edge = &lab.sample["edge"];
        let (request, ack) = if name == "charged" {
            (&lab.sample["assigned"]["receipt"]["request"], &edge[name])
        } else {
            (&edge[name]["request"], &edge[name]["response"])
        };
        let worker = lab.launch().await;
        let packet = lab.send().await;
        drop(worker);
        drop(packet);
        Connection::open(lab.path.join("collection.sqlite3"))
            .unwrap()
            .execute(
                "UPDATE executions SET receipt=? WHERE id='exec-1'",
                [request.to_string()],
            )
            .unwrap();
        let _worker = lab.launch().await;
        let query = lab.next().await;
        query.check(
            "GET",
            &format!(
                "collection/receipts/{}",
                request["receiptId"].as_str().unwrap()
            ),
        );
        query.reply(404, &edge["missing"]["response"]).await;
        let post = lab.next().await;
        post.check("POST", "collection/receipts");
        assert_eq!(&post.body, request);
        post.reply(200, ack).await;
        if request["outcome"] == "PAGE" {
            lab.committed(&request["nextPosition"]).await;
        } else {
            lab.wait_reported(request["executionId"].as_str().unwrap())
                .await;
            lab.no_packet().await;
            assert_eq!(lab.position(), json!({"cursor":"0"}));
            assert!(
                lab.db()
                    .query_row("SELECT reported FROM executions", [], |r| r
                        .get::<_, bool>(0))
                    .unwrap()
            );
        }
        lab.no_packet().await;
    }
}
