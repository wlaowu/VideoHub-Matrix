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
    assert_eq!(body["items"][0].as_object().unwrap().len(), 5);
    assert_eq!(
        body["items"][0]["secUserId"],
        json!(format!(
            "mock_{}",
            body["items"][0]["creatorUid"].as_str().unwrap()
        ))
    );
    assert!(
        body["items"][0]["workId"]
            .as_str()
            .unwrap()
            .starts_with("00")
    );
    assert!(body["items"][0].get("account").is_none());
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
    let plan = json!({"enabled":true,"start":0,"end":0,"offsetMinutes":480,"boards":["1002","1003"],"keyword":null,"seed":null,"strategy":"P1","freeSlots":0});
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
async fn paused_tracking_keeps_explicit_manual_catalog_check_available() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let a = &sample()["assignments"]["response"]["assignments"][0];
    let uid = a["creatorUid"].as_str().unwrap();
    let assignment = a["assignmentId"].as_str().unwrap();
    let mut ws = workspace();
    ws["creators"] = json!([{
        "uid":uid,"owner":"本机","workstationId":"station-a","assignmentId":assignment,
        "sources":["IMPORT"],"completed":0,"lastSeen":0,
        "catalog":{"secUserId":"creator","displayName":"测试作者","blocked":false,"status":"UNREAD","screening":"PENDING","pages":0,"items":[]},
        "nextPosition":{"cursor":"0"}
    }]);
    let pause = call(
        &root,
        &v,
        json!({"action":"track","uid":uid,"assignmentId":assignment,"mode":"PAUSED"}),
    );
    snapshot(&server, &ws).await;
    pause.await.unwrap().unwrap();

    let manual = call(
        &root,
        &v,
        json!({"action":"collectCreator","uid":uid,"assignmentId":assignment}),
    );
    snapshot(&server, &ws).await;
    let auth = api(&server, "POST", "collection/authorize").await;
    assert_eq!(auth.body["assignmentId"], assignment);
    assert_eq!(auth.body["endpoint"], "mock.catalog.page");
    let req = auth.body.clone();
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":"manual-paused","executionId":"manual-paused-1","requestId":req["requestId"],"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let dispatch = api(&server, "POST", "collection/dispatch").await;
    let mut grant = dispatch.body.clone();
    grant["apiKey"] = Value::Null;
    dispatch.reply(200, &grant).await;
    let receipt = api(&server, "POST", "collection/receipts").await;
    let body = receipt.body.clone();
    receipt.reply(200,&json!({"version":1,"orderId":body["orderId"],"executionId":body["executionId"],"receiptId":body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":"1000","nextPosition":body["nextPosition"]})).await;
    snapshot(&server, &workspace()).await;
    let outcome = manual.await.unwrap();
    assert!(outcome.is_ok(), "manual paused result: {outcome:?}");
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
    let mut known = workspace();
    known["creators"] = json!([{"uid":uid,"owner":null,"workstationId":null,"assignmentId":null,"sources":["IMPORT"],"completed":0,"lastSeen":null,"nextPosition":null}]);
    snapshot(&server, &known).await;
    let lookup = api(&server, "POST", "creators/lookup").await;
    assert_eq!(lookup.body["creators"][0]["creatorUid"], uid);
    lookup.reply(200,&json!({"version":1,"creators":[{"platform":"douyin","creatorUid":uid,"state":"UNASSIGNED"}]})).await;
    let claim = api(&server, "POST", "creators/claim").await;
    assert_eq!(claim.body["creatorUid"], uid);
    assert_eq!(claim.body["manual"], true);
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

#[tokio::test]
async fn unknown_manual_claim_is_rejected_before_lookup() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let action = call(
        &root,
        &v,
        json!({"action":"claim","uid":"009999999999999999999","source":"IMPORT"}),
    );
    snapshot(&server, &workspace()).await;
    assert_eq!(action.await.unwrap().unwrap_err(), "denied");
    quiet(&server).await;
}

#[tokio::test]
async fn scope18_import_focus_release_queue_and_assessment_use_native_ipc_and_persist_evidence() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let batch = call(
        &root,
        &v,
        json!({
            "action":"importBatch","batchId":"file-A-1","mode":"DISCOVER","format":"ROWS",
            "rows":[{"line":7,"raw":"@0007","type":"HANDLE"},{"line":10,"raw":"@0007","type":"HANDLE"},{"line":11,"raw":"街角茶社","type":"NICKNAME"}]
        }),
    );
    snapshot(&server, &workspace()).await;
    let imported = api(&server, "POST", "creators/imports").await;
    assert_eq!(imported.body["batchId"], "file-A-1");
    assert_eq!(imported.body["rows"].as_array().unwrap().len(), 3);
    imported.reply(200,&json!({"version":1,"batchId":"file-A-1","rows":[
      {"line":7,"raw":"@0007","type":"HANDLE","state":"READY","value":"0007","duplicateOf":null,"selectedUid":null,"candidates":[{"creatorUid":"0012345678901234567890123456789","secUserId":"MS4wLjABAAAA_MatrixDemo01","displayName":"街角茶社","handle":"0007"}]},
      {"line":10,"raw":"@0007","type":"HANDLE","state":"DUPLICATE","value":"0007","duplicateOf":7,"selectedUid":null,"candidates":[]},
      {"line":11,"raw":"街角茶社","type":"NICKNAME","state":"CHOOSE","value":"街角茶社","duplicateOf":null,"selectedUid":null,"candidates":[]}]})).await;
    snapshot(&server, &workspace()).await;
    let imported_view = match batch.await.unwrap() {
        Ok(v) => v,
        Err(e) => panic!("import IPC error: {e}"),
    };
    assert_eq!(imported_view["local"]["lastAction"]["batchId"], "file-A-1");
    assert_eq!(imported_view["local"]["imports"][0]["batchId"], "file-A-1");

    let confirm = call(
        &root,
        &v,
        json!({"action":"confirmImport","batchId":"file-A-1","line":7,"creatorUid":"0012345678901234567890123456789"}),
    );
    snapshot(&server, &workspace()).await;
    let confirmed = api(&server, "POST", "creators/confirm").await;
    assert_eq!(confirmed.body["line"], 7);
    confirmed.reply(200,&json!({"version":1,"batchId":"file-A-1","line":7,"creatorUid":"0012345678901234567890123456789","state":"NEW"})).await;
    snapshot(&server, &workspace()).await;
    assert_eq!(
        confirm.await.unwrap().unwrap()["local"]["lastAction"]["state"],
        "NEW"
    );

    let focus = call(
        &root,
        &v,
        json!({"action":"focusWork","creatorUid":"0012345678901234567890123456789","workId":"00123456789012345678"}),
    );
    snapshot(&server, &workspace()).await;
    let focus_request = api(&server, "POST", "creators/focus").await;
    assert_eq!(focus_request.body["workId"], "00123456789012345678");
    focus_request.reply(200,&json!({"version":1,"creatorUid":"0012345678901234567890123456789","workId":"00123456789012345678","state":"RECORDED"})).await;
    snapshot(&server, &workspace()).await;
    assert_eq!(
        focus.await.unwrap().unwrap()["local"]["focus"][0]["workId"],
        "00123456789012345678"
    );

    let next = call(
        &root,
        &v,
        json!({"action":"nextCreator","kind":"CREATOR","requestId":"request-7"}),
    );
    snapshot(&server, &workspace()).await;
    let next_request = api(&server, "POST", "creators/next").await;
    assert_eq!(next_request.body["kind"], "CREATOR");
    next_request.reply(200,&json!({"version":1,"requestId":"request-7","kind":"CREATOR","state":"CLAIMED","assignment":{"assignmentId":"assignment-7","platform":"douyin","creatorUid":"0012345678901234567890123456789"}})).await;
    // assignment-7 is already in the authenticated fixture, so no refresh is needed.
    snapshot(&server, &workspace()).await;
    assert_eq!(
        next.await.unwrap().unwrap()["local"]["lastAction"]["requestId"],
        "request-7"
    );

    let assessment = call(
        &root,
        &v,
        json!({"action":"assessment","creatorUid":"0012345678901234567890123456789","assignmentId":"assignment-7","workIds":["00123456789012345678"],"revision":2,"outcome":"FILTERED","topics":["都市"],"contentTypes":["解说"],"quality":"A","fit":"C","reason":"样本为解说，保留为其他方向候选"}),
    );
    snapshot(&server, &workspace()).await;
    let assessment_request = api(&server, "POST", "creators/assessment").await;
    assert_eq!(assessment_request.body["revision"], 2);
    assessment_request.reply(200,&json!({"version":1,"creatorUid":"0012345678901234567890123456789","assignmentId":"assignment-7","workIds":["00123456789012345678"],"revision":2,"outcome":"FILTERED","topics":["都市"],"contentTypes":["解说"],"quality":"A","fit":"C","reason":"样本为解说，保留为其他方向候选","reused":false})).await;
    snapshot(&server, &workspace()).await;
    assert_eq!(
        assessment.await.unwrap().unwrap()["local"]["assessments"][0]["revision"],
        2
    );

    let release = call(
        &root,
        &v,
        json!({"action":"releaseAssignments","assignments":[{"creatorUid":"0012345678901234567890123456789","assignmentId":"assignment-7"}]}),
    );
    snapshot(&server, &workspace()).await;
    let release_request = api(&server, "POST", "creators/release").await;
    assert_eq!(
        release_request.body["assignments"][0]["assignmentId"],
        "assignment-7"
    );
    release_request
        .reply(
            200,
            &json!({"version":1,"results":[{"assignmentId":"assignment-7","state":"RELEASED"}]}),
        )
        .await;
    snapshot(&server, &workspace()).await;
    assert_eq!(
        release.await.unwrap().unwrap()["local"]["lastAction"]["results"][0]["state"],
        "RELEASED"
    );
    quiet(&server).await;
}

#[tokio::test]
async fn scope18_new_allocation_waits_for_the_exact_authoritative_assignment() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let next = call(
        &root,
        &v,
        json!({"action":"nextCreator","kind":"CREATOR","requestId":"req-fresh"}),
    );
    snapshot(&server, &workspace()).await;
    let request = api(&server, "POST", "creators/next").await;
    let a = json!({"creatorUid":"000991","platform":"douyin","assignmentId":"assignment-709"});
    request
        .reply(200, &json!({"version":1,"state":"CLAIMED","assignment":a}))
        .await;
    let sync = api(&server, "POST", "workstations/assignments").await;
    assert!(!next.is_finished());
    let mut set = sample()["assignments"]["response"].clone();
    set["revision"] = json!("88");
    set["assignments"].as_array_mut().unwrap().push(a.clone());
    sync.reply(200, &set).await;
    let mut ws = workspace();
    ws["creators"] = json!([{"uid":"000991","owner":"A","workstationId":"station-a","assignmentId":"assignment-709","sources":["SEARCH"],"completed":0,"lastSeen":null,"nextPosition":null}]);
    snapshot(&server, &ws).await;
    let reply = next.await.unwrap().unwrap();
    assert_eq!(reply["local"]["lastAction"]["assignment"], a);
    assert_eq!(
        reply["local"]["tracking"][0]["assignmentId"],
        "assignment-709"
    );
    quiet(&server).await;
}

fn completed_catalog_workspace() -> Value {
    let a = &sample()["assignments"]["response"]["assignments"][0];
    let uid = a["creatorUid"].as_str().unwrap();
    let assignment = a["assignmentId"].as_str().unwrap();
    let mut ws = workspace();
    ws["creators"] = json!([{
        "uid":uid,"owner":"本机","workstationId":"station-a","assignmentId":assignment,
        "sources":["IMPORT"],"completed":1,"lastSeen":0,
        "catalog":{"secUserId":"creator","displayName":"测试作者","blocked":false,"status":"COMPLETE","screening":"PASSED","pages":1,"items":[]},
        "nextPosition":null
    }]);
    ws
}

#[tokio::test]
async fn complete_without_successor_rechecks_from_zero_on_the_current_assignment() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("s");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _approved, _events, v) = online(&root, &server).await;
    let ws = completed_catalog_workspace();
    let uid = ws["creators"][0]["uid"].as_str().unwrap();
    let assignment = ws["creators"][0]["assignmentId"].as_str().unwrap();
    let manual = json!({"action":"collectCreator","uid":uid,"assignmentId":assignment});
    for (key, value) in [
        ("blocked", json!(true)),
        ("screening", json!("PENDING")),
        ("status", json!("INCOMPLETE")),
        ("pages", json!(0)),
    ] {
        let mut denied = ws.clone();
        denied["creators"][0]["catalog"][key] = value;
        let request = call(&root, &v, manual.clone());
        snapshot(&server, &denied).await;
        assert!(request.await.unwrap().is_err());
    }
    let mut inconsistent = ws.clone();
    inconsistent["creators"][0]["nextPosition"] = json!({"cursor":"101"});
    let request = call(&root, &v, manual.clone());
    snapshot(&server, &inconsistent).await;
    assert!(request.await.unwrap().is_err());
    let stale = call(
        &root,
        &v,
        json!({"action":"collectCreator","uid":uid,"assignmentId":"old"}),
    );
    snapshot(&server, &ws).await;
    assert_eq!(stale.await.unwrap().unwrap_err(), "denied");
    let mut blocked = ws.clone();
    blocked["jobs"] = json!([{"id":"old","uid":uid,"endpoint":"mock.catalog.page","state":"PENDING","fault":null,"createdAt":0,"estimatedUsdMicros":null}]);
    let pending = call(&root, &v, manual.clone());
    snapshot(&server, &blocked).await;
    assert!(pending.await.unwrap().is_err());
    let pause = call(
        &root,
        &v,
        json!({"action":"track","uid":uid,"assignmentId":assignment,"mode":"PAUSED"}),
    );
    snapshot(&server, &ws).await;
    pause.await.unwrap().unwrap();
    let mut recheck = call(&root, &v, manual.clone());
    snapshot(&server, &ws).await;
    let auth = tokio::select! {
        result=&mut recheck=>panic!("manual recheck ended before authorization: {:?}",result.unwrap().err()),
        request=api(&server,"POST","collection/authorize")=>request,
    };
    assert_eq!(auth.body["endpoint"], "mock.catalog.page");
    assert_eq!(auth.body["scope"], "assigned");
    assert_eq!(auth.body["assignmentId"], assignment);
    assert_eq!(auth.body["batchId"], ws["batchId"]);
    assert_eq!(
        auth.body["params"],
        json!({"platform":"douyin","creatorUid":uid,"secUserId":"creator"})
    );
    assert_eq!(auth.body["position"], json!({"cursor":"0"}));
    let request = auth.body.clone();
    auth.reply(201,&json!({"version":1,"decision":"GRANTED","orderId":"manual-recheck","executionId":"manual-recheck-1","requestId":request["requestId"],"keyVersion":"k1","reservedUsdMicros":"0"})).await;
    let dispatch = api(&server, "POST", "collection/dispatch").await;
    let mut grant = dispatch.body.clone();
    grant["apiKey"] = Value::Null;
    dispatch.reply(200, &grant).await;
    let receipt = api(&server, "POST", "collection/receipts").await;
    let body = receipt.body.clone();
    assert_eq!(body["requestId"], request["requestId"]);
    assert_eq!(body["nextPosition"], json!({"cursor":"20"}));
    receipt.reply(200,&json!({"version":1,"orderId":body["orderId"],"executionId":body["executionId"],"receiptId":body["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":"1000","nextPosition":body["nextPosition"]})).await;
    snapshot(&server, &ws).await;
    let updated = recheck.await.unwrap().unwrap();
    let tracking = &updated["local"]["tracking"][0];
    assert_eq!(tracking["mode"], "PAUSED");
    assert!(
        tracking["lastAttemptAt"].is_number()
            && tracking["lastSuccessfulCheckAt"].is_null()
            && tracking["nextCheckAt"].is_null()
    );
    // A second click in this same Matrix batch reuses the confirmed first page.
    let repeat = call(&root, &v, manual);
    snapshot(&server, &ws).await;
    snapshot(&server, &ws).await;
    repeat.await.unwrap().unwrap();
    quiet(&server).await;
}

#[tokio::test]
async fn completed_catalog_auto_recheck_waits_for_the_persisted_deadline() {
    for due in [false, true] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("s");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (child, approved, events, v) = online(&root, &server).await;
        let ws = completed_catalog_workspace();
        let uid = ws["creators"][0]["uid"].as_str().unwrap();
        let id = ws["creators"][0]["assignmentId"].as_str().unwrap();
        let manual = call(
            &root,
            &v,
            json!({"action":"track","uid":uid,"assignmentId":id,"mode":"MANUAL"}),
        );
        snapshot(&server, &ws).await;
        manual.await.unwrap().unwrap();
        drop(child);
        drop(events);

        // Seed only the stopped isolated ledger, without changing the system clock.
        let db = rusqlite::Connection::open_with_flags(
            root.join("native-collection-mock.sqlite3"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
        )
        .unwrap();
        let now = i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
            .unwrap();
        let day = 86_400_000_i64;
        let last = now - if due { 61 } else { 59 } * day;
        db.execute("INSERT INTO catalog_schedule(assignment,uid,last_attempt,last_success,next_check) VALUES(?1,?2,?3,?3,?4)",
            rusqlite::params![id,uid,last,last+60*day]).unwrap();
        drop(db);
        let (_child, _events, v) = pause::restart(&root, &server, approved).await;
        let enable = call(
            &root,
            &v,
            json!({"action":"track","uid":uid,"assignmentId":id,"mode":"CATALOG"}),
        );
        snapshot(&server, &ws).await;
        let current = enable.await.unwrap().unwrap();
        assert_eq!(
            current["local"]["tracking"][0]["nextCheckAt"],
            last + 60 * day
        );
        if due {
            snapshot(&server, &ws).await;
            let auth = api(&server, "POST", "collection/authorize").await;
            assert_eq!(auth.body["assignmentId"], id);
            assert_eq!(auth.body["position"], json!({"cursor":"0"}));
            auth.reply(
                200,
                &json!({"version":1,"decision":"PAUSED","reason":"POLICY"}),
            )
            .await;
        }
        quiet(&server).await;
    }
}
