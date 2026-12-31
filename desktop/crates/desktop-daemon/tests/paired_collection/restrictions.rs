use super::*;

async fn change_limits(root: &Path, server: &TcpListener, key: &str, holds: Value) -> View {
    act(root, Phase::Connected, Action::Retry).await;
    peer::assignments(server).await;
    let mut response = common::fixture()["workstation"]["recovery"]["response"].clone();
    response["recovery"]["keyVersion"] = json!(key);
    response["recovery"]["holds"] = holds;
    peer::recovery(server).await.reply(200, &response).await;
    published_events(root).await
}

#[tokio::test]
async fn unknown_balance_does_not_act_like_zero_and_exhaustion_requires_new_authorization() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, _v) = online(&root, &server).await;
    for reason in ["UNKNOWN", "WARNING", "CRITICAL", "BALANCE", "402"] {
        let v = change_limits(
            &root,
            &server,
            "k1",
            json!([{"scope":"account","reason":reason,"until":null}]),
        )
        .await;
        if matches!(reason, "UNKNOWN" | "WARNING" | "CRITICAL") {
            assert!(v.holds.is_empty(), "{reason}");
        } else {
            assert_eq!(v.holds, ["account"]);
            let a = call(&root, &v, search());
            snapshot(&server, &workspace()).await;
            assert_eq!(a.await.unwrap().unwrap_err(), "denied");
        }
    }
    let restored = change_limits(&root, &server, "k1", json!([])).await;
    let a = call(&root, &restored, search());
    let (_, d) = permit(&server, &root).await;
    d.reply(403, &json!({"version":1,"code":"DISPATCH_DENIED"}))
        .await;
    assert_eq!(a.await.unwrap().unwrap_err(), "paused");
    quiet(&server).await;
}

#[tokio::test]
async fn old_release_and_rotated_keys_cannot_shorten_a_server_wait() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, _v) = online(&root, &server).await;
    let endpoint = "mock.discovery.page";
    for until in ["2099-12-29T10:00:00Z", "2099-12-29T09:00:00Z"] {
        let v = change_limits(
            &root,
            &server,
            "k1",
            json!([{"scope":endpoint,"reason":"429","until":until}]),
        )
        .await;
        assert_eq!(v.holds, [endpoint]);
    }
    let v = change_limits(&root, &server, "k2", json!([])).await;
    assert_eq!(v.holds, [endpoint]);
    let a = call(&root, &v, search());
    let mut ws = workspace();
    ws["keyVersion"] = json!("k2");
    snapshot(&server, &ws).await;
    assert_eq!(a.await.unwrap().unwrap_err(), "denied");
    quiet(&server).await;
}

#[tokio::test]
async fn dispatch_retry_after_blocks_recheck_until_the_original_deadline() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _, _events, v) = online(&root, &server).await;
    let first = call(&root, &v, search());
    let (_, mut d) = permit(&server, &root).await;
    let data = json!({"version":1,"code":"RATE_LIMITED"}).to_string();
    d.socket.write_all(format!("HTTP/1.1 429 Test\r\nRetry-After: 300\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",data.len(),data).as_bytes()).await.unwrap();
    assert_eq!(first.await.unwrap().unwrap_err(), "rate_limited");
    let again = call(&root, &v, search());
    snapshot(&server, &workspace()).await;
    tokio::select! {
      outcome=again=>assert_eq!(outcome.unwrap().unwrap_err(),"rate_limited"),
      _=server.accept()=>panic!("new dispatch inside Retry-After"),
    }
}
