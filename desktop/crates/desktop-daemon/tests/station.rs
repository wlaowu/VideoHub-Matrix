#![cfg(debug_assertions)]
mod common;
use common::*;
use serde_json::{Value, json};
use std::path::Path;
use tokio::{
    net::TcpListener,
    time::{Duration, sleep, timeout},
};
use videohub_matrix_daemon::Client;

fn config(matrix: &TcpListener) -> Value {
    let w: Value = serde_json::from_str(include_str!(
        "../../../contracts/fixtures/workstation-v1.json"
    ))
    .unwrap();
    json!({"matrix":matrix.local_addr().unwrap(),"organizationId":w["organizationId"],"identityRef":w["identityRef"]})
}
async fn register(matrix: &TcpListener, session: &str) {
    let w = incoming(matrix).await;
    let mut v = fixture()["workstation"]["register"].clone();
    w.check("POST", v["path"].as_str().unwrap());
    assert_eq!(w.body, v["request"]);
    v["response"]["sessionId"] = json!(session);
    w.reply(200, &v["response"]).await;
}
async fn beat(matrix: &TcpListener, session: &str) {
    let w = incoming(matrix).await;
    w.check("POST", "workstations/sync");
    assert_eq!(w.body, json!({"version":1}));
    assert!(w.headers.contains(&format!("x-lab-session: {session}\r\n")));
    let mut v = fixture()["workstation"]["heartbeat"]["response"].clone();
    v["sessionId"] = json!(session);
    w.reply(200, &v).await;
}

#[tokio::test]
async fn new_worker_registers_automatically() {
    let temp = tempfile::tempdir().unwrap();
    let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let _worker = spawn(&temp.path().join("station"), &config(&matrix));
    register(&matrix, "session-2").await;
    beat(&matrix, "session-2").await;
    beat(&matrix, "session-2").await;
}

async fn state(root: &Path, assignment: &str, want: bool) {
    timeout(Duration::from_secs(3), async {
        loop {
            let db = rusqlite::Connection::open_with_flags(
                root.join("collection.sqlite3"),
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            )
            .unwrap();
            let ready: bool = db
                .query_row(
                    "SELECT ready FROM assignments WHERE id=?1",
                    [assignment],
                    |r| r.get(0),
                )
                .unwrap();
            if ready == want {
                return;
            }
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn restart_rotates_session_and_only_revoked_assignment_stops() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("A");
    let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let v = fixture();
    let first = &v["workstation"]["sync"]["response"]["assignment"];
    let second = json!({"assignmentId":"assignment-9","platform":"douyin","creatorUid":"009"});
    let mut cfg = config(&matrix);
    cfg["assignments"] = json!([first, second]);
    for session in ["old", "new"] {
        let mut worker = spawn(&path, &cfg);
        register(&matrix, session).await;
        beat(&matrix, session).await;
        for task in [first, &second] {
            let w = incoming(&matrix).await;
            w.check("POST", "workstations/sync");
            assert_eq!(
                w.body,
                json!({"version":1,"assignmentId":task["assignmentId"]})
            );
            if session == "new" && task == first {
                w.reply(409, &v["workstation"]["errors"][2]["response"])
                    .await;
            } else {
                w.reply(200,&json!({"version":1,"workstationId":"station-a","sessionId":session,"assignment":task})).await;
            }
        }
        state(&path, "assignment-9", true).await;
        state(&path, "assignment-7", session == "old").await;
        if session == "new" {
            let mut client = Client::new(path.clone());
            client.connect().await.unwrap();
            let shutdown =
                tokio::spawn(
                    async move { client.request(json!({"type":"shutdown"})).await.unwrap() },
                );
            let logout = incoming(&matrix).await;
            logout.check("POST", "workstations/logout");
            assert!(logout.headers.contains("x-lab-session: new\r\n"));
            assert_eq!(logout.body, v["workstation"]["logout"]["request"]);
            logout
                .reply(200, &v["workstation"]["logout"]["response"])
                .await;
            shutdown.await.unwrap();
            assert!(worker.0.wait().unwrap().success());
            state(&path, "assignment-9", false).await;
        }
    }
}

#[tokio::test]
async fn cannot_rebind_workspace_to_a_different_station() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("A");
    let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let cfg = config(&matrix);
    let worker = spawn(&path, &cfg);
    register(&matrix, "old").await;
    beat(&matrix, "old").await;
    drop(worker);
    let _worker = spawn(&path, &cfg);
    let w = incoming(&matrix).await;
    w.reply(
        200,
        &json!({"version":1,"workstationId":"station-b","sessionId":"new"}),
    )
    .await;
    assert!(
        timeout(Duration::from_millis(1300), matrix.accept())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn independent_workspaces_recheck_after_disconnect_and_reject_stale_session() {
    let temp = tempfile::tempdir().unwrap();
    let a = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let b = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut cfg = config(&a);
    let v = fixture();
    let sync = &v["workstation"]["sync"];
    cfg["assignments"] = json!([sync["response"]["assignment"]]);
    let path = temp.path().join("A");
    let _a = spawn(&path, &cfg);
    let mut second = config(&b);
    second["identityRef"] = json!("verified-device-b");
    let _b = spawn(&temp.path().join("B"), &second);
    register(&a, "session-2").await;
    let binding = json!({"version":1,"workstationId":"station-b","sessionId":"session-b"});
    incoming(&b).await.reply(200, &binding).await;
    for turn in 0..4 {
        let heartbeat = incoming(&b).await;
        heartbeat.check("POST", "workstations/sync");
        assert!(heartbeat.headers.contains("x-lab-session: session-b"));
        heartbeat.reply(200, &binding).await;
        if turn == 1 {
            drop(incoming(&a).await);
        } else {
            beat(&a, "session-2").await;
            let w = incoming(&a).await;
            assert_eq!(w.body, sync["request"]);
            let mut answer = sync["response"].clone();
            if turn == 2 {
                answer["sessionId"] = json!("stale");
            }
            w.reply(200, &answer).await;
        }
        state(&path, "assignment-7", turn == 0 || turn == 3).await;
    }
}

#[tokio::test]
async fn denied_registration_leaves_the_unrelated_local_worker_available() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("local");
    let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let _worker = spawn(&path, &config(&matrix));
    incoming(&matrix)
        .await
        .reply(403, &fixture()["workstation"]["errors"][1]["response"])
        .await;
    assert!(
        timeout(Duration::from_millis(100), matrix.accept())
            .await
            .is_err()
    );
    let mut client = Client::new(path);
    client.connect().await.unwrap();
    client.request(json!({"type":"shutdown"})).await.unwrap();
}

#[tokio::test]
async fn mismatched_device_or_organization_fails_before_any_registration() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("bound");
    let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let original = config(&matrix);
    let first = spawn(&path, &original);
    register(&matrix, "first").await;
    beat(&matrix, "first").await;
    drop(first);
    for field in ["identityRef", "organizationId"] {
        let mut other = original.clone();
        other[field] = json!("different");
        let mut worker = spawn(&path, &other);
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
            timeout(Duration::from_millis(100), matrix.accept())
                .await
                .is_err()
        );
    }
    let _worker = spawn(&path, &original);
    register(&matrix, "restored").await;
    beat(&matrix, "restored").await;
}
