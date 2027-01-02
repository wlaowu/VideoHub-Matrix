use super::*;

#[tokio::test]
async fn no_grant_errors_and_rotated_key_never_dispatch() {
    let v = fixture();
    for row in v["noGrant"]
        .as_array()
        .unwrap()
        .iter()
        .chain(v["workstation"]["errors"].as_array().unwrap())
    {
        let lab = Lab::new("assigned").await;
        let _worker = lab.launch().await;
        lab.authorize()
            .await
            .reply(row["status"].as_u64().unwrap() as u16, &row["response"])
            .await;
        lab.no_packet().await;
        assert_eq!(
            lab.db()
                .query_row("SELECT count(*) FROM executions", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    let mut lab = Lab::new("assigned").await;
    lab.config["keyVersion"] = json!("k2");
    let _worker = lab.launch().await;
    lab.authorize()
        .await
        .reply(201, &v["assigned"]["authorize"]["response"])
        .await;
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
async fn transfer_between_grant_and_dispatch_or_ack_prevents_progress() {
    for after in [false, true] {
        let lab = Lab::new("assigned").await;
        let _worker = lab.launch().await;
        if after {
            let w = lab.page().await;
            let mut ack = lab.sample["assigned"]["receipt"]["response"].clone();
            ack["receiptId"] = w.body["receiptId"].clone();
            w.reply(200, &ack).await;
        } else {
            lab.authorize()
                .await
                .reply(201, &lab.sample["assigned"]["authorize"]["response"])
                .await;
        }
        let check = incoming(&lab.matrix).await;
        assert_eq!(check.body["assignmentId"], "assignment-7");
        check
            .reply(409, &lab.sample["workstation"]["errors"][2]["response"])
            .await;
        lab.no_packet().await;
        assert_eq!(lab.position(), json!({"cursor":"0"}));
    }
}

#[tokio::test]
async fn duplicate_creator_is_visible_but_does_not_get_a_second_assignment() {
    for race in [false, true] {
        let mut lab = Lab::new("discovery").await;
        lab.config["requests"] = json!([]);
        lab.config["claim"] = lab.sample["creators"]["claim"]["request"].clone();
        lab.config["claim"]["manual"] = json!(true);
        let _worker = lab.launch().await;
        let w = lab.next().await;
        w.check("POST", "creators/lookup");
        assert_eq!(w.body, lab.sample["creators"]["lookup"]["request"]);
        let mut result = lab.sample["creators"]["lookup"]["response"].clone();
        if race {
            result["creators"][0]["state"] = json!("UNASSIGNED");
            result["creators"][0]
                .as_object_mut()
                .unwrap()
                .remove("workstationId");
        }
        w.reply(200, &result).await;
        if race {
            let w = lab.next().await;
            w.check("POST", "creators/claim");
            assert_eq!(w.body, lab.config["claim"]);
            w.reply(200, &lab.sample["creators"]["other"]).await;
        }
        lab.no_packet().await;
        let db = lab.db();
        assert_eq!(
            db.query_row("SELECT count(*) FROM assignments", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            db.query_row(
                "SELECT station FROM other_owners WHERE creator=?",
                [lab.config["claim"]["creatorUid"].as_str().unwrap()],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "station-a"
        );
        assert!(
            timeout(Duration::from_millis(100), lab.matrix.accept())
                .await
                .is_err()
        );
    }
}

#[tokio::test]
async fn creator_claim_binds_the_returned_assignment_and_rechecks_it() {
    let mut lab = Lab::new("assigned").await;
    lab.config["assignments"] = json!([]);
    lab.config["claim"] = lab.sample["creators"]["claim"]["request"].clone();
    lab.config["claim"]["manual"] = json!(true);
    let _worker = lab.launch().await;
    let w = lab.next().await;
    w.check("POST", "creators/lookup");
    let mut row = lab.sample["creators"]["lookup"]["request"].clone();
    row["creators"][0]["state"] = json!("NEW");
    w.reply(200, &row).await;
    let claim = timeout(Duration::from_secs(2), lab.next()).await.unwrap();
    claim.check("POST", "creators/claim");
    claim
        .reply(200, &lab.sample["creators"]["claim"]["response"])
        .await;
    lab.authorize()
        .await
        .reply(200, &lab.sample["noGrant"][0]["response"])
        .await;
    lab.no_packet().await;
}

#[tokio::test]
async fn after_session_rejection_no_other_job_may_request_authority() {
    let mut lab = Lab::new("assigned").await;
    let new = lab.sample["discovery"]["authorize"]["request"].clone();
    lab.config["requests"].as_array_mut().unwrap().push(new);
    let _worker = lab.launch().await;
    incoming(&lab.matrix)
        .await
        .reply(401, &lab.sample["workstation"]["errors"][0]["response"])
        .await;
    assert!(
        timeout(Duration::from_millis(300), lab.matrix.accept())
            .await
            .is_err()
    );
    lab.no_packet().await;
}

#[tokio::test]
async fn contradictory_sync_cannot_enable_a_granted_execution() {
    let lab = Lab::new("assigned").await;
    let _worker = lab.launch().await;
    lab.authorize()
        .await
        .reply(201, &lab.sample["assigned"]["authorize"]["response"])
        .await;
    let mut wrong = lab.sample["workstation"]["sync"]["response"].clone();
    wrong["code"] = json!("ASSIGNMENT_CHANGED");
    incoming(&lab.matrix).await.reply(200, &wrong).await;
    lab.no_packet().await;
}

#[tokio::test]
async fn transferred_page_only_attaches_evidence_to_the_old_execution() {
    let lab = Lab::new("assigned").await;
    let worker = lab.launch().await;
    let w = lab.page().await;
    let receipt = w.body.clone();
    drop(worker);
    drop(w);
    let _worker = lab.launch().await;
    let old = incoming(&lab.matrix).await;
    assert_eq!(old.body["assignmentId"], "assignment-7");
    old.reply(409, &lab.sample["workstation"]["errors"][2]["response"])
        .await;
    let lookup = lab.next().await;
    lookup.check(
        "GET",
        &format!(
            "collection/receipts/{}",
            receipt["receiptId"].as_str().unwrap()
        ),
    );
    lookup
        .reply(404, &json!({"version":1,"code":"NOT_FOUND"}))
        .await;
    let evidence = lab.next().await;
    assert_eq!(evidence.body, receipt);
    let mut confirmed = lab.sample["assigned"]["evidenceOnly"].clone();
    confirmed["receiptId"] = receipt["receiptId"].clone();
    evidence.reply(200, &confirmed).await;
    lab.no_packet().await;
    assert_eq!(lab.position(), json!({"cursor":"0"}));
    assert!(
        lab.db()
            .query_row("SELECT evidence FROM jobs", [], |r| r.get::<_, bool>(0))
            .unwrap()
    );
}

#[tokio::test]
async fn two_devices_sharing_a_mock_key_send_only_the_winning_discovery() {
    let a = Lab::new("discovery").await;
    let mut b = Lab::new("discovery").await;
    b.config["identityRef"] = json!("verified-device-b");
    b.config["provider"] = a.config["provider"].clone();
    b.config["mockKey"] = a.config["mockKey"].clone();
    b.config["requests"][0] = b.sample["discovery"]["concurrent"]["request"].clone();
    for name in ["register", "heartbeat"] {
        b.sample["workstation"][name]["response"] =
            json!({"version":1,"workstationId":"station-b","sessionId":"session-b"});
    }
    let (_first, _second) = tokio::join!(a.launch(), b.launch());
    let (winner, waiting) = tokio::join!(a.authorize(), b.authorize());
    assert_ne!(winner.body["requestId"], waiting.body["requestId"]);
    winner
        .reply(201, &a.sample["discovery"]["authorize"]["response"])
        .await;
    waiting
        .reply(200, &b.sample["discovery"]["concurrent"]["response"])
        .await;
    let packet = a.packet().await;
    assert_eq!(packet.body["executionId"], "exec-d");
    assert_eq!(
        b.db()
            .query_row("SELECT count(*) FROM executions", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
    a.no_packet().await;
    assert_eq!(a.packets.borrow().len(), 1);
}
