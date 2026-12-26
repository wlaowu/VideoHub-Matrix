use rusqlite::Connection;
use serde_json::{Value, json};
use videohub_matrix_core::collection_recovery::PendingRecovery;
use videohub_matrix_core::reconnect::{Session, Workspace};

fn fixture() -> Value {
    let data: Value = serde_json::from_str(include_str!(
        "../../../contracts/fixtures/collection-v1.json"
    ))
    .unwrap();
    data["recovery"].clone()
}
fn pending() -> PendingRecovery {
    let request = &fixture()["request"];
    PendingRecovery {
        session: Session {
            workspace: Workspace {
                workspace_id: "test".into(),
                organization_id: "matrix-a".into(),
                workstation_id: "station-a".into(),
            },
            session_id: "session-2".into(),
        },
        request_id: request["requestId"].as_str().unwrap().into(),
        order_id: request["orderId"].as_str().unwrap().into(),
        previous_execution_id: request["previousExecutionId"].as_str().unwrap().into(),
        key_version: "k1".into(),
    }
}
#[test]
fn a_new_permit_can_only_be_consumed_once_even_after_restart() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let p = pending();
    let mut body = fixture()["grant"].clone();
    body["reservedUsdMicros"] = json!("10000");
    let mut db = Connection::open(file.path()).unwrap();
    assert_eq!(
        p.claim(&mut db, &p.session, 201, body.to_string().as_bytes())
            .unwrap()
            .as_deref(),
        Some("exec-2")
    );
    drop(db);
    let mut db = Connection::open(file.path()).unwrap();
    for execution in ["exec-2", "exec-3"] {
        body["executionId"] = json!(execution);
        assert!(
            p.claim(&mut db, &p.session, 201, body.to_string().as_bytes())
                .unwrap()
                .is_none()
        );
    }
}
#[test]
fn no_send_for_stale_responses_unknown_versions_and_excess_amounts() {
    let mut db = Connection::open_in_memory().unwrap();
    let p = pending();
    let data = fixture();
    let grant = &data["grant"];
    let mut inactive = p.session.clone();
    inactive.session_id = "old".into();
    assert!(
        p.claim(&mut db, &inactive, 201, grant.to_string().as_bytes())
            .unwrap()
            .is_none()
    );
    assert!(
        p.claim(&mut db, &p.session, 200, grant.to_string().as_bytes())
            .unwrap()
            .is_none()
    );
    for decision in data["noSend"].as_array().unwrap() {
        let mut body = grant.clone();
        body["decision"] = decision.clone();
        assert!(
            p.claim(&mut db, &p.session, 201, body.to_string().as_bytes())
                .unwrap()
                .is_none()
        );
    }
    for (field, value) in [
        ("orderId", json!("other")),
        ("requestId", json!("different")),
        ("executionId", json!("exec-1")),
        ("previousExecutionId", json!("different")),
        ("keyVersion", json!("old")),
        ("recoveryNumber", json!(2)),
        ("version", json!(2)),
        ("reservedUsdMicros", json!("10001")),
        ("reservedUsdMicros", json!("-1")),
        ("reservedUsdMicros", json!(2)),
        ("extra", json!(true)),
    ] {
        let mut body = grant.clone();
        body[field] = value;
        assert!(
            p.claim(&mut db, &p.session, 201, body.to_string().as_bytes())
                .unwrap()
                .is_none()
        );
    }
    assert!(
        p.claim(&mut db, &p.session, 201, grant.to_string().as_bytes())
            .unwrap()
            .is_some()
    );
}
