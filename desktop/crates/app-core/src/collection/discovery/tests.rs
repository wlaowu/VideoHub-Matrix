use super::*;
fn open(path: &std::path::Path) -> Ledger {
    let db = Ledger::open(path, !path.exists(), "w", "o", "d", &[]).unwrap();
    db.add_assignment("a", "007").unwrap();
    db.set_ready("a", true).unwrap();
    db
}
fn intent(cursor: &str) -> Intent {
    Intent::parse(&json!({"version":1,"batchId":"b","policyVersion":"p","requestId":format!("request{cursor}"),"assignmentId":"a","scope":"assigned","endpoint":"mock.catalog.page","params":{"creatorUid":"007","secUserId":"abc","platform":"douyin"},"position":{"cursor":cursor}})).unwrap()
}
fn empty(db: &Ledger, cursor: &str, first: &str, second: &str) -> (Job, Page, Value) {
    let i = intent(cursor);
    let id = &i.request_id;
    let order = format!("o{cursor}");
    let retry = format!("retry{cursor}");
    db.enqueue(&i).unwrap();
    db.db
        .execute(
            "UPDATE jobs SET order_id=?,started=1,recovery_id=? WHERE id=?",
            params![order, retry, id],
        )
        .unwrap();
    for (n, next) in [(0, first), (1, second)] {
        let exec = format!("e{cursor}_{n}");
        let request = if n == 0 { id } else { &retry };
        let receipt = json!({"version":1,"outcome":"PAGE","items":[],"requestId":request,"orderId":order,"executionId":exec,"receiptId":format!("r{exec}"),"providerRequestId":format!("prov{exec}"),"hasMore":true,"nextPosition":{"cursor":next}});
        db.db.execute("INSERT INTO executions(id,job,order_id,request,attempt,key_version,sent,reported,receipt) VALUES(?,?,?,?,?,'k',1,?,?)",params![exec,id,order,request,n,n==0,receipt.to_string()]).unwrap();
    }
    let job = db.pending().unwrap().pop().unwrap();
    let body = job.receipt.as_ref().unwrap();
    let page = Page::paired(body, &i).unwrap();
    let ack = json!({"version":1,"result":"ACK","billing":"REVIEW","orderId":order,"receiptId":body["receiptId"],"executionId":body["executionId"],"gap":true,"nextPosition":body["nextPosition"]});
    (job, page, ack)
}
#[test]
fn crossing_requires_two_empty_pages_and_exact_review_only_once() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("a");
    let db = open(&path);
    let (job, page, ack) = empty(&db, "0", "020", "020");
    assert!(!db.can_start(&intent("020")).unwrap());
    for (k, v) in [
        ("gap", json!(false)),
        ("result", json!("EVIDENCE_ONLY")),
        ("receiptId", json!("x")),
        ("nextPosition", json!({"cursor":"20"})),
    ] {
        let mut bad = ack.clone();
        bad[k] = v;
        assert!(db.record_gap(&job, &page, &bad).is_err());
    }
    db.record_gap(&job, &page, &ack).unwrap();
    drop(db);
    let db = open(&path);
    assert!(db.pending().unwrap().is_empty());
    assert!(db.confirmed_page(&intent("0")).unwrap().is_none());
    assert!(db.can_start(&intent("020")).unwrap());
    assert!(!db.can_start(&intent("20")).unwrap());
    let mut wrong = json!(intent("020"));
    wrong["assignmentId"] = json!("other");
    assert!(!db.can_start(&Intent::parse(&wrong).unwrap()).unwrap());
    let (job, page, mut ack) = empty(&db, "020", "030", "030");
    assert!(db.record_gap(&job, &page, &ack).is_err());
    ack["nextPosition"] = Value::Null;
    db.record_gap(&job, &page, &ack).unwrap();
    assert!(!db.can_start(&intent("030")).unwrap());
    assert_eq!(db.last_complete("007", "a").unwrap(), None);
    let other = open(&tmp.path().join("other"));
    let (job, page, ack) = empty(&other, "0", "01", "02");
    assert!(other.record_gap(&job, &page, &ack).is_err());
    assert!(!other.can_start(&intent("02")).unwrap());
}
#[test]
fn history_all_pages_recent_twenty_reuse_and_assignment_loss() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open(&tmp.path().join("file"));
    for cursor in ["0", "2"] {
        let i = intent(cursor);
        db.enqueue(&i).unwrap();
        let job = db.pending().unwrap().pop().unwrap();
        db.start(&job).unwrap();
        db.remember(&job, cursor).unwrap();
        let items:Vec<_>=(if cursor=="0"{1..=15}else{13..=29}).map(|n|json!({"workId":format!("00{n}"),"title":format!("作品{cursor}"),"publishedAt":format!("2026-12-{n:02}T00:00:00.000Z"),"durationMs":1,"episode":null,"mixId":null})).collect();
        let raw = json!({"items":items,"hasMore":cursor=="0","nextPosition":if cursor=="0"{json!({"cursor":"2"})}else{Value::Null}});
        db.complete(&job, &Page::paired(&raw, &i).unwrap()).unwrap();
    }
    let (total, items) = db.history("007", "a", 0).unwrap();
    assert_eq!(total, 29);
    let (_, rest) = db.history("007", "a", 20).unwrap();
    assert_eq!(rest.len(), 9);
    let mut input = rest.clone();
    input.extend(items.clone());
    input.extend(items.clone());
    let sample = assessment_sample(input);
    assert_eq!(sample.len(), 20);
    assert_eq!(sample[0].work_id, "0029");
    assert_eq!(sample[14].title.as_deref(), Some("作品0"));
    let result = Screening {
        genre: "爱情".into(),
        rationale: "样本含花絮".into(),
        supporting: vec!["0029".into()],
        drama_count: 1,
        continuity: None,
        uncertain: vec!["需更早作品".into()],
        priority: "PENDING".into(),
    };
    db.assessment("007", "a", "p", sample.clone(), Some(&result))
        .unwrap();
    assert_eq!(
        db.assessment("007", "a", "p", items.clone(), None).unwrap(),
        Some(result)
    );
    assert!(
        db.assessment("007", "a", "p2", items.clone(), None)
            .unwrap()
            .is_none()
    );
    assert!(
        db.assessment("007", "a", "p", rest, None)
            .unwrap()
            .is_none()
    );
    db.set_ready("a", false).unwrap();
    assert!(db.history("007", "a", 0).is_err());
    assert!(db.assessment("007", "a", "p", items, None).is_err());
}
#[test]
fn daily_windows_are_explicit_deduplicated_and_board_local() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("w");
    let db = open(&file);
    assert!(db.plan(None).unwrap().due(0).is_empty());
    let plan = Plan {
        enabled: true,
        start: 22 * 60,
        end: 2 * 60,
        offset_minutes: 480,
        keyword: Some("剧".into()),
        seed: Some("001".into()),
        boards: vec!["1002".into(), "1003".into()],
        strategy: "P1".into(),
        free_slots: 2,
    };
    let time = 16 * 3600000;
    assert!(plan.due(0).is_empty());
    assert_eq!(plan.due(time).len(), 4);
    assert_eq!(plan.day(time - 1), 0);
    assert_eq!(plan.day(time), 1);
    db.plan(Some(&plan)).unwrap();
    db.daily_run(1, "HOT:1002", "b", Some("FAILED")).unwrap();
    assert_eq!(db.daily_run(1, "HOT:1003", "b", None).unwrap(), None);
    db.daily_run(1, "HOT:1003", "b", Some("CONFIRMED")).unwrap();
    drop(db);
    let db = open(&file);
    assert_eq!(db.plan(None).unwrap(), plan);
    assert_eq!(
        db.daily_run(1, "HOT:1003", "b", None).unwrap().as_deref(),
        Some("CONFIRMED")
    );
    assert_eq!(db.daily_run(2, "HOT:1003", "b", None).unwrap(), None);
}

#[test]
fn automatic_tracking_honors_ownership_pause_and_complete_interval() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("d");
    let db = open(&path);
    let due = |t| db.due_creators(t).unwrap();
    assert!(due(0).is_empty());
    db.tracking("007", "a", Some(Tracking::Catalog)).unwrap();
    assert_eq!(due(0), vec![("007".into(), "a".into())]);
    let i = intent("0");
    db.enqueue(&i).unwrap();
    let job = db.pending().unwrap().pop().unwrap();
    db.start(&job).unwrap();
    db.remember(&job, "o").unwrap();
    let terminal =
        Page::paired(&json!({"items":[],"hasMore":false,"nextPosition":null}), &i).unwrap();
    assert_eq!(db.last_complete("007", "a").unwrap(), None);
    db.complete(&job, &terminal).unwrap();
    let at = db.last_complete("007", "a").unwrap().unwrap();
    assert!(due(at + 60 * 86_400_000 - 1).is_empty());
    assert_eq!(due(at + 60 * 86_400_000).len(), 1);
    db.tracking("007", "a", Some(Tracking::Paused)).unwrap();
    assert!(due(at + 61 * 86_400_000).is_empty());
    db.tracking("007", "a", Some(Tracking::Auto)).unwrap();
    db.set_ready("a", false).unwrap();
    assert!(due(at + 61 * 86_400_000).is_empty());
}

#[test]
fn catalog_schedule_facts_keep_attempt_success_and_failure_separate() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open(&tmp.path().join("schedule"));
    db.tracking("007", "a", Some(Tracking::Catalog)).unwrap();

    db.catalog_attempt_at("007", "a", 1_000).unwrap();
    assert_eq!(
        db.catalog_schedule("007", "a").unwrap(),
        (Some(1_000), None, None)
    );
    // A failed/unfinished attempt is not retried in the same scheduler tick.
    assert!(db.due_creators(1_000).unwrap().is_empty());
    assert_eq!(
        db.due_creators(61_000).unwrap(),
        vec![("007".into(), "a".into())]
    );

    db.catalog_success_at("007", "a", 2_000).unwrap();
    assert_eq!(
        db.catalog_schedule("007", "a").unwrap(),
        (Some(1_000), Some(2_000), Some(2_000 + 60 * 86_400_000_i64))
    );
    assert!(
        db.due_creators(2_000 + 60 * 86_400_000_i64 - 1)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        db.due_creators(2_000 + 60 * 86_400_000_i64).unwrap(),
        vec![("007".into(), "a".into())]
    );

    // A later failed attempt advances only lastAttemptAt. Success and next
    // check remain tied to the last complete, gap-free round.
    db.catalog_attempt_at("007", "a", 3_000).unwrap();
    assert_eq!(
        db.catalog_schedule("007", "a").unwrap(),
        (Some(3_000), Some(2_000), Some(2_000 + 60 * 86_400_000_i64))
    );
    db.tracking("007", "a", Some(Tracking::Paused)).unwrap();
    assert!(db.due_creators(9_000_000_000_000).unwrap().is_empty());
    db.tracking("007", "a", Some(Tracking::Auto)).unwrap();
    db.set_ready("a", false).unwrap();
    assert!(db.due_creators(9_000_000_000_000).unwrap().is_empty());
}

#[test]
fn new_batch_starts_at_home_cannot_adopt_an_older_cursor_or_skip_pending() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open(&tmp.path().join("r"));
    let make = |batch: &str, cursor: &str| {
        let mut v = json!(intent(cursor));
        v["batchId"] = json!(batch);
        v["requestId"] = json!(format!("r_{batch}_{cursor}"));
        Intent::parse(&v).unwrap()
    };
    for b in ["first", "next"] {
        assert!(db.begin_read_batch(&make(b, "20")).is_err());
        for cursor in ["0", "20"] {
            let i = make(b, cursor);
            db.begin_read_batch(&i).unwrap();
            db.enqueue(&i).unwrap();
            assert!(db.can_start(&i).unwrap());
            let job = db.pending().unwrap().pop().unwrap();
            db.start(&job).unwrap();
            db.remember(&job, &i.request_id).unwrap();
            let more = cursor == "0";
            let p=Page::paired(&json!({"items":[{"workId":"0","title":"置顶","publishedAt":"2025-10-01T00:00:00.000Z","episode":null,"mixId":null,"durationMs":1}],"hasMore":more,"nextPosition":if more{json!({"cursor":"20"})}else{Value::Null}}),&i).unwrap();
            assert!(!db.catalog_loop(&i, &p).unwrap());
            db.complete(&job, &p).unwrap();
        }
    }
    assert_eq!(db.history("007", "a", 0).unwrap().0, 1);
    let i = make("pending", "0");
    db.begin_read_batch(&i).unwrap();
    db.enqueue(&i).unwrap();
    assert!(db.begin_read_batch(&make("another", "0")).is_err());
}

#[test]
fn fallback_only_for_checked_first_app_outage_and_mix_has_own_cursor() {
    let app = intent("0");
    let later = intent("12");
    assert!(web_first_page(&app, true, true).is_some());
    assert!(web_first_page(&app, true, false).is_none());
    assert!(web_first_page(&app, false, true).is_none());
    assert!(web_first_page(&later, true, true).is_none());
    let mut a = assessment_sample([Sample {
        work_id: "00019".into(),
        title: Some("散发".into()),
        published_at: Some("2026-12-01T00:00:00.000Z".into()),
        episode: None,
        mix_id: None,
        duration_ms: Some(200),
        details: Default::default(),
        suggest_words: None,
    }]);
    let mut b = a[0].clone();
    b.mix_id = Some("0001".into());
    b.work_id = "00020".into();
    a.extend([b.clone(), b]);
    let list = supplements(&a);
    assert_eq!(list.mixes, vec!["0001".to_string()]);
    assert_eq!(list.standalone, 1);
}
#[test]
fn only_same_query_coverage_resolves_a_gap_in_a_fresh_confirmed_batch() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open(&tmp.path().join("gap"));
    let (job, empty, ack) = empty(&db, "0", "017", "017");
    db.record_gap(&job, &empty, &ack).unwrap();
    assert_eq!(db.gap_count("a", "007").unwrap(), 1);
    for (batch, items) in [
        ("no_evidence", json!([])),
        (
            "covered",
            json!([{"workId":"0001","title":"作品","publishedAt":"2026-10-10T00:00:00.000Z","episode":null,"mixId":"001","durationMs":1}]),
        ),
    ] {
        let mut v = json!(intent("0"));
        v["batchId"] = json!(batch);
        v["requestId"] = json!(batch);
        let i = Intent::parse(&v).unwrap();
        db.begin_read_batch(&i).unwrap();
        db.enqueue(&i).unwrap();
        let job = db.pending().unwrap().pop().unwrap();
        db.start(&job).unwrap();
        db.remember(&job, batch).unwrap();
        let terminal = Page::paired(
            &json!({"items":items,"hasMore":false,"nextPosition":null}),
            &i,
        )
        .unwrap();
        db.complete(&job, &terminal).unwrap();
        assert_eq!(
            db.last_complete("007", "a").unwrap().is_some(),
            batch == "covered"
        );
    }
    assert_eq!(db.gap_count("a", "007").unwrap(), 0);
    assert_eq!(
        db.db
            .query_row(
                "SELECT count(*) FROM executions WHERE receipt IS NOT NULL",
                [],
                |r| r.get::<_, i32>(0)
            )
            .unwrap(),
        2
    );
}

#[test]
fn scope18_unknown_metadata_is_durable_without_inventing_a_release_time() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("unknown");
    let db = open(&path);
    let i = intent("0");
    db.enqueue(&i).unwrap();
    let job = db.pending().unwrap().pop().unwrap();
    db.start(&job).unwrap();
    db.remember(&job, "o1").unwrap();
    let unknown = json!({"workId":"00090","title":null,"publishedAt":null,"durationMs":null,"episode":null,"mixId":null,"topics":["都市"],"homePosition":0,"pinned":false});
    let raw = json!({"items":[unknown],"hasMore":false,"nextPosition":null});
    assert!(Page::parse(&raw, &i).is_err());
    let page = Page::paired(&raw, &i).unwrap();
    db.complete(&job, &page).unwrap();
    drop(db);
    let db = open(&path);
    let (total, items) = db.history("007", "a", 0).unwrap();
    assert_eq!(total, 1);
    assert_eq!(json!(items)[0], unknown);
    assert!(db.drama_groups("007").unwrap().is_empty());
}

#[test]
fn scope18_ack_isolates_only_signed_positions_and_commits_original_and_projection_together() {
    let f: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/collection-v1.json"
    )))
    .unwrap();
    let ack = &f["scope18"]["mixed"]["ack"];
    let items = &f["scope18"]["mixed"]["items"];
    let body = json!({"version":1,"receiptId":ack["receiptId"],"executionId":ack["executionId"],"orderId":ack["orderId"],"requestId":"request0","outcome":"PAGE","items":items,"hasMore":true,"nextPosition":ack["nextPosition"]});
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("mixed");
    let db = open(&path);
    let i = intent("0");
    db.enqueue(&i).unwrap();
    db.db
        .execute(
            "UPDATE jobs SET order_id='order-04',started=1 WHERE id='request0'",
            [],
        )
        .unwrap();
    db.db.execute("INSERT INTO executions(id,job,order_id,request,attempt,key_version,sent,reported,receipt) VALUES('execution-3','request0','order-04','request0',0,'k',1,0,?)",[body.to_string()]).unwrap();
    let pending = db.pending().unwrap().pop().unwrap();
    let original = Page::pending_receipt(&body, &i).unwrap();
    assert!(Page::paired(&body, &i).is_err());
    assert!(db.complete(&pending, &original).is_err());
    let mut expected = body.clone();
    expected["items"].as_array_mut().unwrap().remove(7);
    let accepted = Page::paired(&expected, &i).unwrap();
    assert_eq!(ack["pageSha256"], accepted.digest());
    for (key, value) in [
        ("accepted", json!(20)),
        ("quarantined", json!(2)),
        ("isolated", json!([])),
        ("isolated", json!([{"itemIndex":6,"reason":"INVALID_ID"}])),
        ("isolated", json!([{"itemIndex":7,"reason":"NEW"}])),
        ("pageSha256", json!(original.digest())),
    ] {
        let mut bad = ack.clone();
        bad[key] = value;
        assert!(
            Ledger::checked_page(&pending, &accepted, &bad, true).is_err(),
            "{key}"
        );
    }
    assert!(db.confirmed_page(&i).unwrap().is_none());
    let commit = Ledger::checked_page(&pending, &accepted, ack, true).unwrap();
    commit(&db).unwrap();
    drop(db);
    let db = open(&path);
    assert_eq!(db.history("007", "a", 0).unwrap().0, 19);
    assert_eq!(
        db.confirmed_page(&i).unwrap().unwrap().digest(),
        accepted.digest()
    );
    let stored: String = db
        .db
        .query_row(
            "SELECT receipt FROM executions WHERE id='execution-3'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&stored).unwrap(), body);
}

#[test]
fn scope18_round_robin_is_durable_and_preserves_earlier_turns() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("turns");
    let db = open(&path);
    db.add_assignment("b", "008").unwrap();
    db.set_ready("b", true).unwrap();
    db.tracking("007", "a", Some(Tracking::Auto)).unwrap();
    db.tracking("008", "b", Some(Tracking::Catalog)).unwrap();
    assert_eq!(db.due_creators(0).unwrap()[0].0, "007");
    db.mark_turn("007", "a", 1).unwrap();
    assert_eq!(db.due_creators(0).unwrap()[0].0, "008");
    let stable = db.reserve_request("CREATOR", "new-1").unwrap();
    drop(db);
    let db = open(&path);
    // Reopening clears authorization. Only the fixture's first assignment
    // is active until the second is verified again.
    assert_eq!(
        db.due_creators(0).unwrap(),
        vec![("007".to_string(), "a".to_string())]
    );
    db.set_ready("b", true).unwrap();
    assert_eq!(db.due_creators(0).unwrap()[0].0, "008");
    assert_eq!(db.reserve_request("CREATOR", "new-2").unwrap(), stable);
    db.finish_reservation("CREATOR", &stable).unwrap();
    assert_eq!(db.reserve_request("CREATOR", "new-3").unwrap(), "new-3");
    db.mark_turn("008", "b", 4).unwrap();
    for _ in 0..5 {
        if db.due_creators(0).unwrap()[0].0 == "008" {
            return;
        }
        db.mark_turn("007", "a", 1).unwrap();
    }
    panic!("history page starved");
}
