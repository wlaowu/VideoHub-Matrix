use super::*;

fn catalog() -> Value {
    let mut ws = workspace();
    let a = &sample()["assignments"]["response"]["assignments"][0];
    ws["creators"] = json!([{"uid":a["creatorUid"],"workstationId":"station-a","owner":"本机","assignmentId":a["assignmentId"],"sources":["IMPORT"],"completed":0,"lastSeen":0,"catalog":{"secUserId":"creator","displayName":"测试作者","blocked":false,"status":"UNREAD","screening":"PENDING","pages":0,"items":[]},"nextPosition":{"cursor":"0"}}]);
    ws
}

async fn set_hold(root: &Path, server: &TcpListener, held: bool) -> View {
    act(root, Phase::Connected, Action::Retry).await;
    authenticated(server, "assignments")
        .await
        .reply(200, &sample()["assignments"]["response"])
        .await;
    let mut response = common::fixture()["workstation"]["recovery"]["response"].clone();
    if held {
        response["recovery"]["holds"] = json!([{"scope":"account","reason":"POLICY","until":null}])
    }
    authenticated(server, "sync")
        .await
        .reply(200, &response)
        .await;
    let v = published_events(root).await;
    assert_eq!(!v.holds.is_empty(), held);
    v
}

async fn refuse(root: &Path, server: &TcpListener, v: &View) -> (Value, Value, Value) {
    let mut ws = catalog();
    let row = &ws["creators"][0];
    let cmd =
        json!({"action":"collectCreator","assignmentId":row["assignmentId"],"uid":row["uid"]});
    let action = call(root, v, cmd.clone());
    snapshot(server, &ws).await;
    let auth = api(server, "POST", "collection/authorize").await;
    assert_eq!(auth.body["assignmentId"], cmd["assignmentId"]);
    assert_eq!(auth.body["params"]["creatorUid"], cmd["uid"]);
    let id = auth.body["requestId"].clone();
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":"o1","executionId":"e1","requestId":id,"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let dispatch = api(server, "POST", "collection/dispatch").await;
    let envelope = dispatch.body.clone();
    dispatch.reply(403, &denied()).await;
    assert_eq!(action.await.unwrap().unwrap_err(), "paused");
    ws["jobs"] = pending(&id)["jobs"].clone();
    ws["jobs"][0]["uid"] = cmd["uid"].clone();
    ws["jobs"][0]["endpoint"] = json!("mock.catalog.page");
    (ws, cmd, envelope)
}

#[tokio::test]
async fn local_catalog_hint_is_unforgeable_and_survives_temporary_policy_hold() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _stream, v) = online(&root, &server).await;
    let mut spoof = catalog();
    spoof["creators"][0]["deferredRequestId"] = json!("untrusted");
    let read = call(&root, &v, json!({"action":"snapshot"}));
    snapshot(&server, &spoof).await;
    assert_eq!(read.await.unwrap().unwrap_err(), "invalid");
    let (ws, cmd, envelope) = refuse(&root, &server, &v).await;
    let held = set_hold(&root, &server, true).await;
    let blocked = call(&root, &held, cmd.clone());
    snapshot(&server, &ws).await;
    assert_eq!(blocked.await.unwrap().unwrap_err(), "denied");
    assert_eq!(counts(&root), (1, 1, 0, 0));
    let restored = set_hold(&root, &server, false).await;
    let read = call(&root, &restored, json!({"action":"snapshot"}));
    snapshot(&server, &ws).await;
    let hint = read.await.unwrap().unwrap();
    assert_eq!(
        hint["creators"][0]["deferredRequestId"],
        envelope["requestId"]
    );
    let mut wrong = cmd.clone();
    wrong["assignmentId"] = json!("other");
    let blocked = call(&root, &restored, wrong);
    snapshot(&server, &ws).await;
    assert_eq!(blocked.await.unwrap().unwrap_err(), "denied");
    let action = call(&root, &restored, cmd);
    snapshot(&server, &ws).await;
    let d = api(&server, "POST", "collection/dispatch").await;
    assert_eq!(d.body, envelope);
    finish(&server, d, action).await;
    assert_eq!(counts(&root), (1, 1, 1, 1));
    quiet(&server).await;
}

#[tokio::test]
async fn catalog_changed_policy_or_pending_identity_cannot_unlock() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_worker, _, _stream, v) = online(&root, &server).await;
    let (ws, cmd, _) = refuse(&root, &server, &v).await;
    for (field, replacement) in [
        ("id", "different"),
        ("state", "REVIEW"),
        ("fault", "READ_TIMEOUT"),
        ("endpoint", "mock.creator.page"),
    ] {
        let mut wrong = ws.clone();
        wrong["jobs"][0][field] = json!(replacement);
        let blocked = call(&root, &v, cmd.clone());
        snapshot(&server, &wrong).await;
        assert!(blocked.await.unwrap().is_err());
    }
    let mut changed = ws.clone();
    changed["policyVersion"] = json!("p2");
    let blocked = call(&root, &v, cmd.clone());
    snapshot(&server, &changed).await;
    assert!(blocked.await.unwrap().is_err());
    let after = call(&root, &v, cmd);
    snapshot(&server, &ws).await;
    assert!(after.await.unwrap().is_err());
    assert_eq!(counts(&root), (1, 1, 0, 0));
    quiet(&server).await;
}
