use super::*;
use videohub_matrix_core::collection::{Intent, Page};

#[test]
fn no_progress_wrong_mode_or_page_limit_is_not_a_continuation() {
    let v = fixture();
    let v5 = &v["edge"]["v5"];
    let intent = Intent::parse(&v5["request"]).unwrap();
    let mut repeat = v5["page"].clone();
    repeat["nextPosition"] = v5["request"]["position"].clone();
    repeat["nextPosition"]["page"] = json!("2");
    assert!(Page::parse(&repeat, &intent).is_err());
    for next in [
        json!({"cursor":"003"}),
        Value::Null,
        v["edge"]["invalid"]["numericPosition"].clone(),
    ] {
        let mut page = v5["page"].clone();
        page["nextPosition"] = next;
        assert!(Page::parse(&page, &intent).is_err());
    }
    let mut oversized = v5["page"].clone();
    oversized["items"] = json!(vec![v5["page"]["items"][0].clone(); 11]);
    assert!(Page::parse(&oversized, &intent).is_err());
    let mut last = v5["request"].clone();
    last["position"]["page"] = json!("200");
    let mut page = v5["page"].clone();
    page["nextPosition"]["page"] = json!("201");
    assert!(Page::parse(&page, &Intent::parse(&last).unwrap()).is_err());
}

#[tokio::test]
async fn only_exact_not_found_allows_reposting_the_original_intent() {
    let lab = Lab::new("assigned").await;
    let first = lab.launch().await;
    let w = lab.authorize().await;
    drop(first);
    drop(w);
    let missing = &lab.sample["edge"]["missing"];
    for bad in [
        json!({"version":2,"code":"NOT_FOUND"}),
        json!({"code":"NOT_FOUND"}),
        json!({"version":1,"code":"UNKNOWN"}),
        json!({"version":1,"code":"NOT_FOUND","requestId":"other"}),
    ] {
        let _worker = lab.launch().await;
        let w = lab.next().await;
        w.check("GET", "collection/requests/req-a");
        w.reply(404, &bad).await;
        assert!(
            timeout(Duration::from_millis(130), lab.matrix.accept())
                .await
                .is_err()
        );
    }
    let _worker = lab.launch().await;
    lab.next().await.reply(404, &missing["response"]).await;
    lab.authorize()
        .await
        .reply(200, &lab.sample["noGrant"][0]["response"])
        .await;
    lab.no_packet().await;
}

#[tokio::test]
async fn unrelated_reuse_cannot_move_the_current_cursor() {
    let lab = Lab::new("assigned").await;
    let _worker = lab.launch().await;
    let mut wrong = lab.sample["assigned"]["lookup"]["response"].clone();
    wrong["requestId"] = json!("other");
    lab.authorize().await.reply(200, &wrong).await;
    assert!(
        timeout(Duration::from_millis(180), lab.matrix.accept())
            .await
            .is_err()
    );
    assert_eq!(lab.position(), json!({"cursor":"0"}));
}

#[tokio::test]
async fn charged_terminal_reuse_stops_an_already_queued_page() {
    let mut lab = Lab::new("assigned").await;
    let mut later = lab.config["requests"][0].clone();
    later["requestId"] = json!("req-after");
    later["position"] = json!({"cursor":"00030"});
    lab.config["requests"].as_array_mut().unwrap().push(later);
    let _worker = lab.launch().await;
    let mut reuse = lab.sample["assigned"]["lookup"]["response"].clone();
    reuse["billing"] = json!("CHARGED");
    reuse["hasMore"] = json!(false);
    reuse["nextPosition"] = Value::Null;
    lab.authorize().await.reply(200, &reuse).await;
    lab.committed(&Value::Null).await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
}

#[tokio::test]
async fn unknown_ack_or_conflicting_billing_does_not_close_a_timeout() {
    for billing in [json!("ESTIMATED"), Value::Null] {
        let lab = Lab::new("assigned").await;
        let worker = lab.launch().await;
        let packet = lab.send().await;
        drop(worker);
        drop(packet);
        let timeout = &lab.sample["edge"]["timeout"];
        Connection::open(lab.path.join("collection.sqlite3"))
            .unwrap()
            .execute(
                "UPDATE executions SET receipt=?,deadline=0 WHERE id='exec-1'",
                [timeout["request"].to_string()],
            )
            .unwrap();
        let _worker = lab.launch().await;
        let w = lab.next().await;
        let mut wrong = timeout["response"].clone();
        wrong["billing"] = billing;
        w.reply(200, &wrong).await;
        lab.no_packet().await;
        assert!(
            !lab.db()
                .query_row("SELECT reported FROM executions", [], |r| r
                    .get::<_, bool>(0))
                .unwrap()
        );
    }
}

#[tokio::test]
async fn lookup_reuses_the_frozen_page_without_a_grant_or_dispatch() {
    let lab = Lab::new("assigned").await;
    let worker = lab.launch().await;
    lab.authorize()
        .await
        .reply(200, &lab.sample["noGrant"][0]["response"])
        .await;
    lab.no_packet().await;
    drop(worker);
    let _worker = lab.launch().await;
    let query = lab.next().await;
    let lookup = &lab.sample["assigned"]["lookup"];
    query.check("GET", lookup["path"].as_str().unwrap());
    query.reply(200, &lookup["response"]).await;
    lab.advanced().await;
    lab.no_packet().await;
    assert_eq!(
        lab.db()
            .query_row("SELECT count(*) FROM executions", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[tokio::test]
async fn invalid_frozen_reports_are_preserved_without_reposting() {
    for name in ["legacyTimeout", "terminalPosition"] {
        let lab = Lab::new("assigned").await;
        let worker = lab.launch().await;
        let packet = lab.send().await;
        drop(worker);
        drop(packet);
        let raw = lab.sample["edge"]["invalid"][name].to_string();
        Connection::open(lab.path.join("collection.sqlite3"))
            .unwrap()
            .execute("UPDATE executions SET receipt=? WHERE id='exec-1'", [&raw])
            .unwrap();
        let _worker = lab.launch().await;
        lab.recheck().await;
        assert!(
            timeout(Duration::from_millis(180), lab.matrix.accept())
                .await
                .is_err()
        );
        lab.no_packet().await;
        assert_eq!(
            lab.db()
                .query_row("SELECT receipt FROM executions WHERE reported=0", [], |r| r
                    .get::<_, String>(0))
                .unwrap(),
            raw
        );
    }
}

#[tokio::test]
async fn v5_cannot_start_with_an_unconfirmed_second_page() {
    let mut lab = Lab::new("discovery").await;
    let v5 = &lab.sample["edge"]["v5"];
    lab.config["requests"][0] = v5["request"].clone();
    lab.config["requests"][0]["position"] = v5["page"]["nextPosition"].clone();
    let _worker = lab.launch().await;
    assert!(
        timeout(Duration::from_millis(200), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
}

#[tokio::test]
async fn v5_a_b_a_cursor_cycle_is_blocked_even_if_page_increments() {
    let mut lab = Lab::new("discovery").await;
    let v5 = &lab.sample["edge"]["v5"];
    let mut second = v5["request"].clone();
    second["position"] = v5["page"]["nextPosition"].clone();
    second["requestId"] = json!("req-second");
    lab.config["requests"] = json!([v5["request"], second]);
    let _worker = lab.launch().await;
    let mut reuse = v5["page"].clone();
    reuse["version"] = json!(1);
    reuse["decision"] = json!("REUSE");
    reuse["billing"] = json!("ESTIMATED");
    reuse["orderId"] = json!("order-first");
    lab.authorize().await.reply(200, &reuse).await;
    lab.committed(&second["position"]).await;
    let request = lab.next().await;
    assert_eq!(request.body, second);
    reuse["orderId"] = json!("order-second");
    reuse["nextPosition"] = v5["request"]["position"].clone();
    reuse["nextPosition"]["page"] = json!("3");
    request.reply(200, &reuse).await;
    lab.recheck().await;
    lab.no_packet().await;
    assert_eq!(
        lab.db()
            .query_row(
                "SELECT count(*) FROM jobs WHERE page IS NOT NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        1
    );
}
