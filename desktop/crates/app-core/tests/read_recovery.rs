//! Real, isolated SQLite. An empty response and a timeout cannot each create
//! a recovery attempt, even after a restart, a key rotation or a new session.
use serde_json::{Value, json};
use videohub_matrix_core::collection::{Intent, Ledger, Permit};
fn approval(n: usize, request: &str) -> Value {
    let mut v = json!({"version":1,"decision":"GRANTED","requestId":request,"orderId":"same-order","executionId":format!("e{n}"),"reservedUsdMicros":"0","keyVersion":format!("k{n}")});
    if n == 2 {
        v["previousExecutionId"] = json!("e1");
        v["recoveryNumber"] = json!(1)
    }
    v
}

#[test]
fn empty_and_timeout_in_either_order_share_one_slot_and_do_not_advance() {
    for first_empty in [true, false] {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("ledger");
        let f: Value = serde_json::from_str(include_str!(
            "../../../contracts/fixtures/collection-v1.json"
        ))
        .unwrap();
        let i = Intent::parse(&f["catalog"]["first"]["intent"]).unwrap();
        for n in 1..=2 {
            let mut db = Ledger::open(&path, n == 1, "ws", "org", "device", &[]).unwrap();
            let session = db.bind("station".into(), format!("session-{n}")).unwrap();
            let assignment = i.assignment_id.as_deref().unwrap();
            db.add_assignment(assignment, i.params["creatorUid"].as_str().unwrap())
                .unwrap();
            db.set_ready(assignment, true).unwrap();
            if n == 1 {
                db.enqueue(&i).unwrap();
            }
            let mut job = db.pending().unwrap().pop().unwrap();
            if n == 1 {
                db.start(&job).unwrap()
            } else {
                assert!(!job.can_recheck(if first_empty { 4999 } else { 299999 }));
                assert!(job.can_recheck(if first_empty { 5000 } else { 300000 }));
                db.recover(&mut job, "retry".into()).unwrap();
            }
            let request = if n == 1 { &i.request_id } else { "retry" };
            let raw = approval(n, request).to_string();
            let p = Permit::paired(raw.as_bytes(), &job, &format!("k{n}")).unwrap();
            db.grant(&job, &p, raw.as_bytes(), &session).unwrap();
            db.mark_sent(&job, &p).unwrap();
            let mut receipt = json!({"version":1,"orderId":"same-order","requestId":request,"executionId":p.execution_id,"receiptId":format!("r{n}")});
            let empty = first_empty == (n == 1);
            if empty {
                receipt["outcome"] = json!("PAGE");
                receipt["providerRequestId"] = json!("p");
                receipt["items"] = json!([]);
                receipt["hasMore"] = json!(true);
                receipt["nextPosition"] = json!({"cursor":"777"});
            } else {
                receipt["outcome"] = json!("UNKNOWN");
                receipt["error"] = json!("READ_TIMEOUT");
            }
            db.save_receipt(&p, &receipt, Some(if empty { 5000 } else { 300000 }), None)
                .unwrap();
            let job = db.pending().unwrap().pop().unwrap();
            db.reported(&job).unwrap();
        }
        let db = Ledger::open(&path, false, "ws", "org", "device", &[]).unwrap();
        let mut job = db.pending().unwrap().pop().unwrap();
        assert!(!job.can_recheck(u64::MAX));
        assert!(db.recover(&mut job, "third".into()).is_err());
        assert!(db.confirmed_page(&i).unwrap().is_none());
        assert!(Ledger::open(&path, false, "another", "org", "device", &[]).is_err());
        assert!(
            db.bind("another-station".into(), "session-3".into())
                .is_err()
        );
        let conn = rusqlite::Connection::open_with_flags(
            &path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        assert_eq!(conn.query_row("SELECT count(*) FROM executions WHERE sent=1 AND reported=1 AND receipt IS NOT NULL",[],|r|r.get::<_,u32>(0)).unwrap(),2);
    }
}
