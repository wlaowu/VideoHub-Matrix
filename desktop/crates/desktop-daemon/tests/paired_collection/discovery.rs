use super::*;

async fn page(root: &Path, server: &TcpListener, v: &View, after: Value, n: u32) -> Value {
    let command = call(
        root,
        v,
        json!({"action":"keywordPage","query":"甜宠","after":after}),
    );
    snapshot(server, &workspace()).await;
    let auth = api(server, "POST", "collection/authorize").await;
    let req = auth.body.clone();
    let expected = if n == 1 {
        json!({"page":"1","offset":"0","backtrace":"","search_id":""})
    } else {
        json!({"page":"2","offset":"0010","backtrace":"trace_0","search_id":"search_0"})
    };
    assert_eq!(req["position"], expected);
    assert_eq!(req["params"], json!({"platform":"douyin","query":"甜宠"}));
    let order = format!("o{n}");
    let exec = format!("e{n}");
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":order,"executionId":exec,"requestId":req["requestId"],"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let d = api(server, "POST", "collection/dispatch").await;
    assert_eq!(d.body["requestId"], req["requestId"]);
    let mut check = d.body.clone();
    check["apiKey"] = Value::Null;
    d.reply(200, &check).await;
    let report = api(server, "POST", "collection/receipts").await;
    let body = report.body.clone();
    assert_eq!(body["hasMore"], n == 1);
    assert!(!body.to_string().contains("localLeads"));
    assert_eq!(body["items"][0].as_object().unwrap().len(), 3);
    report.reply(200,&json!({"version":1,"orderId":order,"executionId":exec,"receiptId":body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":null,"nextPosition":body["nextPosition"]})).await;
    snapshot(server, &workspace()).await;
    let result = command.await.unwrap().unwrap();
    let p = &result["local"]["pages"][0];
    assert_eq!(p["request"], req["requestId"]);
    assert_eq!(p["hits"].as_array().unwrap().len(), 3);
    assert!(p["hits"][0]["workId"].as_str().unwrap().starts_with("00"));
    assert_eq!(p["hits"][0]["uid"], body["items"][0]["creatorUid"]);
    assert_eq!(p["more"], n == 1);
    result
}

#[tokio::test]
async fn only_latest_confirmed_v5_page_survives_restart_and_selects_opaque_cursor() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, approved, events, v) = online(&root, &server).await;
    let first = page(&root, &server, &v, Value::Null, 1).await;
    let request = &first["local"]["pages"][0]["request"];
    drop(child);
    drop(events);
    let (_next, _events, v) = pause::restart(&root, &server, approved).await;
    let second = page(&root, &server, &v, request.clone(), 2).await;
    assert_eq!(second["local"]["pages"][1], first["local"]["pages"][0]);
    for bad in [
        request.clone(),
        second["local"]["pages"][0]["request"].clone(),
        json!("foreign"),
    ] {
        let action = call(
            &root,
            &v,
            json!({"action":"keywordPage","query":"甜宠","after":bad}),
        );
        snapshot(&server, &workspace()).await;
        assert_eq!(action.await.unwrap().unwrap_err(), "stale");
    }
    quiet(&server).await;
}

#[tokio::test]
async fn single_bad_board_does_not_block_other_plan_or_repeat_manual_and_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, approved, events, v) = online(&root, &server).await;
    let plan = json!({"enabled":true,"start":0,"end":0,"offsetMinutes":480,"boards":["1002","1003"],"keyword":null,"seed":null});
    let set = call(&root, &v, json!({"action":"plan","plan":plan}));
    snapshot(&server, &workspace()).await;
    assert_eq!(set.await.unwrap().unwrap()["local"]["plan"], plan);
    snapshot(&server, &workspace()).await;
    let auth = api(&server, "POST", "collection/authorize").await;
    assert_eq!(auth.body["params"]["query"], "HOT:1002");
    auth.reply(
        200,
        &json!({"version":1,"decision":"PAUSED","reason":"POLICY"}),
    )
    .await;
    quiet(&server).await;
    drop(child);
    drop(events);
    let (_child, _events, v) = pause::restart(&root, &server, approved).await;
    snapshot(&server, &workspace()).await;
    let auth = api(&server, "POST", "collection/authorize").await;
    let req = auth.body.clone();
    assert_eq!(req["params"]["query"], "HOT:1003");
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":"board","executionId":"e3","requestId":req["requestId"],"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let d = api(&server, "POST", "collection/dispatch").await;
    let mut check = d.body.clone();
    check["apiKey"] = Value::Null;
    d.reply(200, &check).await;
    let report = api(&server, "POST", "collection/receipts").await;
    let body = report.body.clone();
    assert_eq!(body["items"][0]["source"], "HOT");
    report.reply(200,&json!({"version":1,"orderId":"board","executionId":"e3","receiptId":body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":null,"nextPosition":null})).await;
    let manual = call(
        &root,
        &v,
        json!({"action":"search","source":"HOT","query":"1003"}),
    );
    snapshot(&server, &workspace()).await;
    snapshot(&server, &workspace()).await;
    assert_eq!(
        manual.await.unwrap().unwrap()["local"]["pages"][0]["query"],
        "HOT:1003"
    );
    quiet(&server).await;
}
#[tokio::test]
async fn old_single_page_is_not_dispatched_again_and_http_cannot_inject_local_authority() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let first = call(&root, &v, search());
    let (req, d) = permit(&server, &root).await;
    assert_eq!(req["position"], json!({"cursor":"0"}));
    let mut check = d.body.clone();
    check["apiKey"] = Value::Null;
    d.reply(200, &check).await;
    let report = api(&server, "POST", "collection/receipts").await;
    let body = report.body.clone();
    report.reply(200,&json!({"version":1,"orderId":"o1","executionId":"e1","receiptId":body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":null,"nextPosition":null})).await;
    snapshot(&server, &workspace()).await;
    let original = first.await.unwrap().unwrap();
    let same = call(
        &root,
        &v,
        json!({"action":"keywordPage","query":"短剧","after":null}),
    );
    snapshot(&server, &workspace()).await;
    snapshot(&server, &workspace()).await;
    assert_eq!(
        same.await.unwrap().unwrap()["local"]["pages"],
        original["local"]["pages"]
    );
    let forged = call(
        &root,
        &v,
        json!({"action":"history","uid":"1","assignmentId":"other","offset":0}),
    );
    let mut view = workspace();
    view["local"] = json!({"tracking":[]});
    snapshot(&server, &view).await;
    assert_eq!(forged.await.unwrap().unwrap_err(), "invalid");
    let foreign = call(
        &root,
        &v,
        json!({"action":"history","uid":"1","assignmentId":"other","offset":0}),
    );
    snapshot(&server, &workspace()).await;
    assert_eq!(foreign.await.unwrap().unwrap_err(), "denied");
    quiet(&server).await;
}

#[tokio::test]
async fn manual_claim_returns_tracking_in_the_same_ipc_without_a_dispatch() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let uid = "001997000000000000321";
    let response = call(
        &root,
        &v,
        json!({"action":"claim","uid":uid,"source":"IMPORT"}),
    );
    snapshot(&server, &workspace()).await;
    let lookup = api(&server, "POST", "creators/lookup").await;
    assert_eq!(lookup.body["creators"][0]["creatorUid"], uid);
    lookup.reply(200,&json!({"version":1,"creators":[{"platform":"douyin","creatorUid":uid,"state":"UNASSIGNED"}]})).await;
    let claim = api(&server, "POST", "creators/claim").await;
    assert_eq!(claim.body["creatorUid"], uid);
    let assignment = json!({"creatorUid":uid,"platform":"douyin","assignmentId":"claim-2"});
    claim
        .reply(
            200,
            &json!({"version":1,"result":"OWNED_HERE","assignment":assignment}),
        )
        .await;
    let refresh = api(&server, "POST", "workstations/assignments").await;
    let mut data = sample()["assignments"]["response"].clone();
    data["assignments"].as_array_mut().unwrap().push(assignment);
    data["revision"] = json!("88");
    refresh.reply(200, &data).await;
    let mut ws = workspace();
    ws["creators"] = json!([{"uid":uid,"owner":"A","workstationId":"station-a","assignmentId":"claim-2","sources":["IMPORT"],"completed":0,"lastSeen":null,"nextPosition":null}]);
    snapshot(&server, &ws).await;
    let actual = response.await.unwrap().unwrap();
    assert_eq!(actual["local"]["tracking"][0]["assignmentId"], "claim-2");
    assert_eq!(actual["local"]["tracking"][0]["mode"], "MANUAL");
    quiet(&server).await;
}
