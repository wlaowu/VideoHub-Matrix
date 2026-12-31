use super::*;
const LIMIT: usize = 1024 * 1024;

async fn send_sized(lab: &Lab, bytes: usize) {
    let grant = grant(lab);
    lab.authorize().await.reply(201, &grant).await;
    let wire = lab.packet().await;
    let mut p = lab.sample["catalog"]["profile"]["page"].clone();
    p["providerRequestId"] = json!("profile");
    p["items"][0]["displayName"] = json!("");
    let mut envelope = p.clone();
    for field in ["version", "requestId", "executionId", "orderId"] {
        envelope[field] = grant[field].clone()
    }
    envelope["receiptId"] = json!("x".repeat(36));
    envelope["outcome"] = json!("PAGE");
    let len = bytes - envelope.to_string().len();
    p["items"][0]["displayName"] = json!("剧".repeat(len / 3) + &"x".repeat(len % 3));
    wire.reply(200, &p).await;
}

#[tokio::test]
async fn multibyte_receipt_exact_limit_is_posted_but_one_byte_over_is_only_looked_up() {
    for size in [LIMIT + 1, LIMIT] {
        let lab = setup("profile").await;
        let child = lab.launch().await;
        send_sized(&lab, size).await;
        let first = lab.next().await;
        let raw: String = lab
            .db()
            .query_row("SELECT receipt FROM executions WHERE sent=1", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(raw.len(), size);
        let body: Value = serde_json::from_str(&raw).unwrap();
        let path = format!(
            "collection/receipts/{}",
            body["receiptId"].as_str().unwrap()
        );
        if size == LIMIT {
            first.check("POST", "collection/receipts");
            assert!(body == first.body);
            first
                .reply(413, &json!({"version":1,"code":"PAGE_TOO_LARGE"}))
                .await;
            lab.next().await.check("GET", &path);
        } else {
            first.check("GET", &path);
            first
                .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
                .await;
            assert!(
                timeout(Duration::from_millis(250), lab.matrix.accept())
                    .await
                    .is_err()
            );
        }
        drop(child);
        let _restarted = lab.launch().await;
        let check = lab.next().await;
        check.check("GET", &path);
        check
            .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
            .await;
        assert!(
            timeout(Duration::from_millis(250), lab.matrix.accept())
                .await
                .is_err()
        );
        assert_eq!(lab.db().query_row("SELECT count(*) FROM executions e JOIN jobs j ON e.job=j.id WHERE e.receipt=? AND e.reported=0 AND j.page IS NULL AND e.sent=1",[raw],|r|r.get::<_,i64>(0)).unwrap(),1);
        lab.no_packet().await;
    }
}
