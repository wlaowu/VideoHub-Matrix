use super::*;
use videohub_matrix_core::collection::Intent;

#[test]
fn discovery_rejects_edge_whitespace_without_normalizing_the_query() {
    let mut request = fixture()["discovery"]["authorize"]["request"].clone();
    for query in [
        "",
        "   ",
        " 样例",
        "样例 ",
        "\u{3000}样例",
        "样例\u{a0}",
        "\u{feff}样例",
        "样例\u{feff}",
    ] {
        request["params"]["query"] = json!(query);
        assert!(Intent::parse(&request).is_err(), "{query:?}");
    }
    request["params"]["query"] = json!("样例  原文");
    let parsed = Intent::parse(&request).unwrap();
    assert_eq!(json!(parsed), request);
}

#[test]
fn discovery_rejects_every_c0_character_between_terms() {
    let mut request = fixture()["discovery"]["authorize"]["request"].clone();
    for control in '\0'..='\u{1f}' {
        request["params"]["query"] = json!(format!("样{control}例"));
        assert!(Intent::parse(&request).is_err(), "{control:?}");
    }
}

#[tokio::test]
async fn invalid_discovery_query_never_reaches_registration_or_authorization() {
    let mut lab = Lab::new("discovery").await;
    lab.config["requests"][0]["params"]["query"] = json!("样\t例");
    let mut worker = spawn(&lab.path, &lab.config);
    let status = timeout(Duration::from_secs(3), async {
        loop {
            if let Some(status) = worker.0.try_wait().unwrap() {
                break status;
            }
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(
        status.code(),
        Some(i32::from(videohub_matrix_daemon::INVALID_STORE))
    );
    assert!(
        timeout(Duration::from_millis(100), lab.matrix.accept())
            .await
            .is_err()
    );
    assert_eq!(
        lab.db()
            .query_row("SELECT count(*) FROM jobs", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    lab.no_packet().await;
}

fn discovery_page(source: &str) -> Value {
    json!({"items":[
        {"platform":"douyin","creatorUid":"00041","source":"SEARCH"},
        {"platform":"douyin","creatorUid":"00042","source":source}
    ],"hasMore":true,"nextPosition":{"cursor":"00030"}})
}

#[tokio::test]
async fn unknown_discovery_source_reports_invalid_page_and_only_reconciles_after_restart() {
    let mut lab = Lab::new("discovery").await;
    let worker = lab.launch().await;
    let mut page = discovery_page("OTHER");
    page["providerRequestId"] = json!("mock-d");
    lab.send().await.reply(200, &page).await;
    let report = lab.next().await;
    report.check("POST", "collection/receipts");
    let id = report.body["receiptId"].clone();
    assert_eq!(
        report.body,
        json!({"version":1,"orderId":"order-d","executionId":"exec-d",
        "requestId":"req-discover-a","receiptId":id,"outcome":"UNKNOWN","error":"INVALID_PAGE"})
    );
    report
        .reply(
            200,
            &json!({"version":1,"result":"ACK","billing":"REVIEW",
        "orderId":"order-d","executionId":"exec-d","receiptId":id}),
        )
        .await;
    timeout(Duration::from_secs(2), async {
        while !lab
            .db()
            .query_row(
                "SELECT reported FROM executions WHERE fault='INVALID_PAGE'",
                [],
                |r| r.get::<_, bool>(0),
            )
            .unwrap()
        {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    drop(worker);
    lab.config["nowMs"] = json!(90000000);
    let _worker = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check("GET", "collection/requests/req-discover-a");
    lookup
        .reply(
            200,
            &json!({"version":1,"orderId":"order-d","decision":"RECOVERY_ELIGIBLE"}),
        )
        .await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
    assert_eq!(lab.position(), json!({"cursor":"0"}));
    let unresolved: i64 = lab
        .db()
        .query_row(
            "SELECT count(*) FROM jobs WHERE order_id='order-d'
         AND page IS NULL AND recovery_id IS NULL AND evidence=0",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(unresolved, 1);
    assert_eq!(lab.packets.borrow().get("exec-d"), Some(&1));
}

#[tokio::test]
async fn discovery_reuse_rejects_unknown_source_then_accepts_the_four_exact_values() {
    let lab = Lab::new("discovery").await;
    let worker = lab.launch().await;
    let mut reuse = discovery_page("search");
    reuse["version"] = json!(1);
    reuse["decision"] = json!("REUSE");
    reuse["orderId"] = json!("order-d");
    reuse["billing"] = json!("ESTIMATED");
    lab.authorize().await.reply(200, &reuse).await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    assert_eq!(lab.position(), json!({"cursor":"0"}));
    drop(worker);

    let _worker = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check("GET", "collection/requests/req-discover-a");
    reuse["items"] = json!([
        {"platform":"douyin","creatorUid":"00041","source":"SEARCH"},
        {"platform":"douyin","creatorUid":"00042","source":"IMPORT"},
        {"platform":"douyin","creatorUid":"00043","source":"SIMILAR"},
        {"platform":"douyin","creatorUid":"00044","source":"HOT"}
    ]);
    lookup.reply(200, &reuse).await;
    lab.advanced().await;
    let saved: String = lab
        .db()
        .query_row("SELECT page FROM jobs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&saved).unwrap()["items"],
        reuse["items"]
    );
    lab.no_packet().await;
}

// A previously persisted PAGE may already have been submitted. Its receipt
// identity and bytes must survive the upgrade without another upload.
#[tokio::test]
async fn legacy_invalid_discovery_page_stays_local_after_restart() {
    let lab = Lab::new("discovery").await;
    let worker = lab.launch().await;
    let packet = lab.send().await;
    drop(worker);
    drop(packet);
    let mut old = discovery_page("OTHER");
    old["version"] = json!(1);
    old["orderId"] = json!("order-d");
    old["requestId"] = json!("req-discover-a");
    old["executionId"] = json!("exec-d");
    old["receiptId"] = json!("legacy-d");
    old["providerRequestId"] = json!("mock-d");
    old["outcome"] = json!("PAGE");
    let frozen = old.to_string();
    Connection::open(lab.path.join("collection.sqlite3"))
        .unwrap()
        .execute(
            "UPDATE executions SET receipt=? WHERE id='exec-d'",
            [&frozen],
        )
        .unwrap();
    let mut restarted = lab.launch().await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
    assert!(restarted.0.try_wait().unwrap().is_none());
    let saved: String = lab
        .db()
        .query_row(
            "SELECT receipt FROM executions WHERE order_id='order-d' AND reported=0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(saved, frozen);
    assert_eq!(lab.position(), json!({"cursor":"0"}));
}
