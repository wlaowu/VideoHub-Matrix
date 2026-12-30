//! Queue a known frame first, independent of machine speed and heartbeat timing.
use super::*;
use tokio::{io::AsyncReadExt, net::TcpStream};

const BEARER: &str = "Bearer fixture-only-not-a-credential";

async fn post(server: &TcpListener, path: &str, auth: &str, body: Value) -> TcpStream {
    let mut socket = TcpStream::connect(server.local_addr().unwrap())
        .await
        .unwrap();
    let payload = body.to_string();
    let request = format!(
        "POST /api/account/v1/{path} HTTP/1.1\r\nHost: localhost\r\nAuthorization: {auth}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    socket.write_all(request.as_bytes()).await.unwrap();
    socket
}

async fn verify(mut peer: TcpStream, expected: &Value) {
    let mut raw = String::new();
    timeout(Duration::from_secs(5), peer.read_to_string(&mut raw))
        .await
        .unwrap()
        .unwrap();
    let (header, data) = raw.split_once("\r\n\r\n").unwrap();
    assert!(header.starts_with("HTTP/1.1 200 "));
    assert_eq!(serde_json::from_str::<Value>(data).unwrap(), *expected);
}

#[tokio::test]
async fn heartbeat_before_workspace_preserves_the_original_collection_request() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _events, v) = online(&root, &server).await;
    let beat = post(
        &server,
        "workstations/heartbeat",
        BEARER,
        json!({"version":1}),
    )
    .await;
    let action = call(&root, &v, json!({"action":"snapshot"}));
    snapshot(&server, &workspace()).await;
    verify(beat, &sample()["heartbeat"]["response"]).await;
    let reply = action.await.unwrap().unwrap();
    assert_eq!(reply["workstationId"], "station-a");
    assert_eq!(reply["jobs"], json!([]));
    quiet(&server).await;
}

#[tokio::test]
async fn heartbeat_and_recovery_do_not_consume_the_expected_dispatch() {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let beat = post(
        &server,
        "workstations/heartbeat",
        BEARER,
        json!({"version":1}),
    )
    .await;
    let recovery = &common::fixture()["workstation"]["recovery"];
    let data = json!({"version":1,"requestId":"r1","orderId":"o1","executionId":"e1","keyVersion":"k1","provider":"mock"});
    let (wire, _client) = tokio::join!(api(&server, "POST", "collection/dispatch"), async {
        verify(beat, &sample()["heartbeat"]["response"]).await;
        let sync = post(
            &server,
            "workstations/sync",
            BEARER,
            recovery["request"].clone(),
        )
        .await;
        verify(sync, &recovery["response"]).await;
        post(&server, "collection/dispatch", BEARER, data.clone()).await
    });
    assert_eq!(wire.body, data);
}

async fn unexpected(path: &str, bearer: &str, body: Value) {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let _peer = post(&server, path, bearer, body).await;
    api(&server, "GET", "collection/workspace").await;
}

#[tokio::test]
#[should_panic(expected = "unexpected device authorization")]
async fn foreign_heartbeat_is_rejected() {
    unexpected(
        "workstations/heartbeat",
        "Bearer other-test-device",
        json!({"version":1}),
    )
    .await;
}

#[tokio::test]
#[should_panic(expected = "invalid heartbeat body")]
async fn malformed_heartbeat_is_rejected() {
    unexpected(
        "workstations/heartbeat",
        BEARER,
        json!({"version":1,"extra":true}),
    )
    .await;
}

#[tokio::test]
#[should_panic(expected = "invalid recovery body")]
async fn different_sync_is_not_a_recovery_poll() {
    unexpected(
        "workstations/sync",
        BEARER,
        json!({"version":1,"assignmentId":"other"}),
    )
    .await;
}

#[tokio::test]
#[should_panic(expected = "POST /api/account/v1/collection/authorize HTTP/1.1")]
async fn out_of_order_authorization_is_not_skipped() {
    unexpected("collection/authorize", BEARER, json!({"version":1})).await;
}

#[tokio::test]
#[should_panic(expected = "POST /api/account/v1/collection/receipts HTTP/1.1")]
async fn extra_receipt_after_heartbeat_fails_the_quiet_check() {
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let _beat = post(
        &server,
        "workstations/heartbeat",
        BEARER,
        json!({"version":1}),
    )
    .await;
    let _extra = post(&server, "collection/receipts", BEARER, json!({"version":1})).await;
    quiet(&server).await;
}
