use super::*;

fn fault(lab: &Lab, id: &str) -> (bool, Option<String>, bool, bool) {
    lab.db().query_row("SELECT e.reported,e.fault,j.evidence,j.page IS NOT NULL FROM executions e JOIN jobs j ON j.id=e.job WHERE e.id=?",[id], |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap()
}

fn db_receipt(lab: &Lab, id: &str) -> Value {
    let text: String = lab
        .db()
        .query_row("SELECT receipt FROM executions WHERE id=?", [id], |r| {
            r.get(0)
        })
        .unwrap();
    serde_json::from_str(&text).unwrap()
}

async fn quiet(lab: &Lab) {
    assert!(
        timeout(Duration::from_millis(220), lab.next())
            .await
            .is_err(),
        "unexpected Matrix order or receipt"
    );
    lab.no_packet().await;
}

fn digest(lab: &Lab, page: &Value) -> String {
    Page::parse(page, &Intent::parse(&lab.config["requests"][0]).unwrap())
        .unwrap()
        .digest()
}

async fn confirm(lab: &Lab, page: &Value) {
    let receipt = deliver(lab, page).await;
    let reply = ack(&receipt.body, &digest(lab, page));
    receipt.reply(200, &reply).await;
    lab.committed(&page["nextPosition"]).await;
}

#[test]
fn profile_and_catalog_reject_blank_and_nul_preserve_valid_text_and_i32_bounds() {
    let sample = fixture();
    for (name, key) in [("first", "title"), ("profile", "displayName")] {
        let row = &sample["catalog"][name];
        let intent = Intent::parse(&row["intent"]).unwrap();
        for text in [
            "",
            " \t\n\u{3000}",
            "\u{feff}",
            "\u{85}",
            "\u{feff}\u{85}\u{3000}",
            "\u{85}\u{feff}",
            "剧\0名",
        ] {
            let mut page = row["page"].clone();
            page["items"][0][key] = json!(text);
            assert!(Page::parse(&page, &intent).is_err(), "{key} {text:?}");
            assert!(Page::from_provider(&page, &intent).is_err());
        }
        let mut page = row["page"].clone();
        page["items"][0][key] = json!("\u{85}  中文原文\t \u{feff}");
        assert_eq!(json!(Page::parse(&page, &intent).unwrap()), page);
    }
    let first = &sample["catalog"]["first"];
    let intent = Intent::parse(&first["intent"]).unwrap();
    for key in ["durationMs", "episode"] {
        for n in [0, 1, 2147483647, 2147483648_i64] {
            let mut page = first["page"].clone();
            page["items"][0][key] = json!(n);
            assert_eq!(
                Page::parse(&page, &intent).is_ok(),
                (1..=2147483647).contains(&n),
                "{key} {n}"
            );
        }
    }
}

#[tokio::test]
async fn invalid_fields_report_unknown_and_keep_order_for_review() {
    for (name, key, value) in [
        ("first", "durationMs", json!(2147483648_i64)),
        ("first", "episode", json!(2147483648_i64)),
        ("first", "title", json!("标题\0末")),
        ("profile", "displayName", json!("\0作者")),
    ] {
        let lab = setup(name).await;
        let _child = lab.launch().await;
        let mut page = lab.sample["catalog"][name]["page"].clone();
        page["items"][0][key] = value;
        let w = deliver(&lab, &page).await;
        let receipt = w.body.clone();
        assert_eq!(receipt["outcome"], "UNKNOWN");
        assert_eq!(receipt["error"], "INVALID_PAGE");
        assert!(receipt.get("items").is_none());
        w.reply(200, &review_ack(&receipt)).await;
        let id = receipt["executionId"].as_str().unwrap();
        lab.wait_reported(id).await;
        assert_eq!(
            fault(&lab, id),
            (true, Some("INVALID_PAGE".into()), false, false)
        );
        assert_eq!(lab.position(), json!({"cursor":"0"}));
        assert_eq!(lab.packets.borrow().len(), 1);
    }
}

fn review_ack(receipt: &Value) -> Value {
    json!({"version":1,"result":"ACK","billing":"REVIEW","orderId":receipt["orderId"],
        "receiptId":receipt["receiptId"],"executionId":receipt["executionId"]})
}

#[tokio::test]
async fn first_confirmation_wins_within_and_across_pages_without_changing_receipts() {
    let mut lab = setup("first").await;
    let catalog = lab.sample["catalog"].clone();
    let original = &catalog["first"]["page"]["items"];
    let mut changed = original.clone();
    changed[0]["episode"] = Value::Null;
    changed[0]["title"] = json!("不同标题");
    changed[0]["mixId"] = Value::Null;
    changed[1]["episode"] = json!(12);
    changed[1]["durationMs"] = json!(12345);
    let mut first = catalog["first"]["page"].clone();
    first["items"]
        .as_array_mut()
        .unwrap()
        .extend(changed.as_array().unwrap().clone());
    let child = lab.launch().await;
    confirm(&lab, &first).await;
    assert_eq!(saved(&lab), *original);
    drop(child);

    lab.config["requests"][0] = catalog["last"]["intent"].clone();
    let mut last = catalog["last"]["page"].clone();
    last["items"] = json!([changed[0], changed[1], catalog["view"]["items"][2]]);
    let child = lab.launch().await;
    confirm(&lab, &last).await;
    drop(child);
    let _child = lab.launch().await;
    quiet(&lab).await;
    assert_eq!(saved(&lab), catalog["view"]["items"]);
    assert_eq!(lab.packets.borrow().len(), 2);
    for (name, page) in [("first", first), ("last", last)] {
        let id = catalog[name]["intent"]["requestId"].as_str().unwrap();
        let raw: String = lab
            .db()
            .query_row("SELECT page FROM jobs WHERE id=?", [id], |r| r.get(0))
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&raw).unwrap(), page);
        assert_eq!(
            db_receipt(&lab, &format!("executionId-{id}"))["items"],
            page["items"]
        );
    }
}

#[tokio::test]
async fn confirmed_conflict_is_evidence_only_and_does_not_block_another_creator() {
    let mut lab = setup("profile").await;
    let child = lab.launch().await;
    let mut page = lab.sample["catalog"]["profile"]["page"].clone();
    let w = deliver(&lab, &page).await;
    let receipt = w.body.clone();
    let id = receipt["executionId"].as_str().unwrap();
    w.reply(409, &json!({"version":1,"code":"IDENTITY_CONFLICT"}))
        .await;
    lab.wait_reported(id).await;
    assert_eq!(
        fault(&lab, id),
        (true, Some("IDENTITY_CONFLICT".into()), true, false)
    );
    assert_eq!(db_receipt(&lab, id), receipt);
    drop(child);
    let child = lab.launch().await;
    quiet(&lab).await;
    drop(child);
    lab.config["requests"][0]["requestId"] = json!("second-profile");
    lab.config["requests"][0]["params"]["secUserId"] = json!("Other_2");
    page["items"][0]["secUserId"] = json!("Other_2");
    page["items"][0]["creatorUid"] = json!("0042");
    let _child = lab.launch().await;
    confirm(&lab, &page).await;
    assert_eq!(lab.packets.borrow().len(), 2);
    assert_eq!(
        lab.db()
            .query_row("SELECT count(*) FROM catalog_creators", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn full_repeat_rejected_on_receipt_lookup_keeps_last_confirmed_cursor() {
    let mut lab = setup("first").await;
    let catalog = lab.sample["catalog"].clone();
    let child = lab.launch().await;
    reuse_first(&lab, FIRST).await;
    lab.committed(&catalog["first"]["page"]["nextPosition"])
        .await;
    drop(child);
    lab.config["requests"][0] = catalog["last"]["intent"].clone();
    let mut more = catalog["first"]["page"].clone();
    more["items"].as_array_mut().unwrap().reverse();
    more["nextPosition"] = json!({"cursor":"00040"});
    let child = lab.launch().await;
    let w = deliver(&lab, &more).await;
    let receipt = w.body.clone();
    let id = receipt["executionId"].as_str().unwrap();
    drop(child);
    drop(w);
    let child = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check(
        "GET",
        &format!(
            "collection/receipts/{}",
            receipt["receiptId"].as_str().unwrap()
        ),
    );
    lookup
        .reply(409, &json!({"version":1,"code":"CATALOG_NO_PROGRESS"}))
        .await;
    lab.wait_reported(id).await;
    assert_eq!(
        fault(&lab, id),
        (true, Some("CATALOG_NO_PROGRESS".into()), true, false)
    );
    assert_eq!(db_receipt(&lab, id), receipt);
    drop(child);
    let _child = lab.launch().await;
    quiet(&lab).await;
    assert_eq!(lab.position(), catalog["last"]["intent"]["position"]);
    assert_eq!(saved(&lab), catalog["first"]["page"]["items"]);
    assert_eq!(lab.packets.borrow().len(), 1);
}

#[tokio::test]
async fn uncertain_or_contradictory_rejections_never_settle_a_receipt() {
    let lab = setup("profile").await;
    let child = lab.launch().await;
    let w = deliver(&lab, &lab.sample["catalog"]["profile"]["page"]).await;
    let original = w.body.clone();
    let id = original["executionId"].as_str().unwrap();
    w.reply(400, &json!({"version":1,"code":"IDENTITY_CONFLICT"}))
        .await;
    quiet(&lab).await;
    drop(child);
    for bad in [
        json!({"version":2,"code":"IDENTITY_CONFLICT"}),
        json!({"version":1,"code":"RECEIPT_CONFLICT"}),
        json!({"version":1,"code":"CATALOG_NO_PROGRESS"}),
        json!({"version":1,"code":"IDENTITY_CONFLICT","result":"ACK"}),
        json!({"version":1,"code":"IDENTITY_CONFLICT","requestId":"foreign"}),
        json!({"version":1,"code":"IDENTITY_CONFLICT","receiptId":"foreign"}),
        json!({"version":1,"code":"IDENTITY_CONFLICT","orderId":"foreign"}),
        json!({"version":1,"code":"IDENTITY_CONFLICT","executionId":"foreign"}),
    ] {
        let _child = lab.launch().await;
        let get = lab.next().await;
        get.check(
            "GET",
            &format!(
                "collection/receipts/{}",
                original["receiptId"].as_str().unwrap()
            ),
        );
        get.reply(409, &bad).await;
        assert!(
            timeout(Duration::from_millis(130), lab.next())
                .await
                .is_err()
        );
        assert_eq!(fault(&lab, id), (false, None, false, false));
        assert_eq!(db_receipt(&lab, id), original);
    }
    let _child = lab.launch().await;
    let get = lab.next().await;
    get.reply(409, &json!({"version":1,"code":"IDENTITY_CONFLICT"}))
        .await;
    lab.wait_reported(id).await;
    assert_eq!(
        fault(&lab, id),
        (true, Some("IDENTITY_CONFLICT".into()), true, false)
    );
    assert_eq!(lab.packets.borrow().len(), 1);
}

#[tokio::test]
async fn old_invalid_page_lookup_precedes_atomic_fallback_and_restart() {
    for name in ["first", "profile"] {
        let lab = setup(name).await;
        let child = lab.launch().await;
        let w = deliver(&lab, &lab.sample["catalog"][name]["page"]).await;
        let mut old = w.body.clone();
        let path = format!("collection/receipts/{}", old["receiptId"].as_str().unwrap());
        drop(child);
        drop(w);
        if name == "first" {
            old["items"][0]["episode"] = json!(2147483648_i64);
        } else {
            old["items"][0]["displayName"] = json!("示例\0作者");
        }
        let id = old["executionId"].as_str().unwrap();
        let raw = old.to_string();
        Connection::open(lab.path.join("collection.sqlite3"))
            .unwrap()
            .execute("UPDATE executions SET receipt=? WHERE id=?", [&raw, id])
            .unwrap();
        for (status, body) in [
            (503, json!({"version":1,"code":"NOT_FOUND"})),
            (404, json!({"version":2,"code":"NOT_FOUND"})),
            (
                404,
                json!({"version":1,"code":"NOT_FOUND","orderId":"other"}),
            ),
            (
                404,
                json!({"version":1,"code":"NOT_FOUND","receiptId":"other"}),
            ),
            (
                404,
                json!({"version":1,"code":"NOT_FOUND","billing":"CHARGED"}),
            ),
            (200, ack(&old, FIRST)),
        ] {
            let _child = lab.launch().await;
            let get = lab.next().await;
            get.check("GET", &path);
            get.reply(status, &body).await;
            assert!(
                timeout(Duration::from_millis(115), lab.next())
                    .await
                    .is_err()
            );
            assert_eq!(db_receipt(&lab, id), old);
            assert_eq!(fault(&lab, id), (false, None, false, false));
        }
        let child = lab.launch().await;
        let get = lab.next().await;
        get.check("GET", &path);
        get.reply(404, &lab.sample["edge"]["missing"]["response"])
            .await;
        let w = lab.next().await;
        w.check("POST", "collection/receipts");
        let expected = json!({"version":1,"receiptId":old["receiptId"],"orderId":old["orderId"],
            "executionId":id,"requestId":old["requestId"],"outcome":"UNKNOWN","error":"INVALID_PAGE"});
        assert_eq!(w.body, expected);
        assert_eq!(db_receipt(&lab, id), expected);
        let evidence: String = lab
            .db()
            .query_row(
                "SELECT receipt FROM invalid_page_evidence WHERE execution=?",
                [id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(evidence, raw);
        drop(child);
        drop(w);
        let _child = lab.launch().await;
        let get = lab.next().await;
        get.check("GET", &path);
        get.reply(200, &review_ack(&expected)).await;
        lab.wait_reported(id).await;
        assert_eq!(
            fault(&lab, id),
            (true, Some("INVALID_PAGE".into()), false, false)
        );
        assert_eq!(saved(&lab), json!([]));
        assert_eq!(lab.position(), json!({"cursor":"0"}));
        lab.no_packet().await;
        assert_eq!(lab.packets.borrow().len(), 1);
    }
}

async fn reuse_page(lab: &Lab, page: &Value, order: &str) {
    let mut reuse = page.clone();
    let meta = json!({"decision":"REUSE","version":1,"orderId":order,"billing":"CHARGED","pageSha256":digest(lab,page)});
    reuse
        .as_object_mut()
        .unwrap()
        .extend(meta.as_object().unwrap().clone());
    lab.authorize().await.reply(200, &reuse).await;
    lab.committed(&page["nextPosition"]).await;
    lab.no_packet().await;
}

#[tokio::test]
async fn new_assignment_reuses_both_confirmed_pages_before_a_single_continuation() {
    let mut a = setup("first").await;
    let sample = a.sample["catalog"].clone();
    let first = &sample["first"]["page"];
    let mut second = sample["last"]["page"].clone();
    second["hasMore"] = json!(true);
    second["nextPosition"] = json!({"cursor":"00040"});
    let mut last = sample["last"]["page"].clone();
    last["items"][1]["workId"] = json!("000444");
    let child = a.launch().await;
    confirm(&a, first).await;
    drop(child);
    a.config["requests"][0] = sample["last"]["intent"].clone();
    let child = a.launch().await;
    confirm(&a, &second).await;
    drop(child);
    a.config["requests"][0]["position"] = second["nextPosition"].clone();
    a.config["requests"][0]["requestId"] = json!("old-third");
    let child = a.launch().await;
    let late = deliver(&a, &last).await;

    let mut b = setup("first").await;
    for kind in ["register", "heartbeat", "sync"] {
        b.sample["workstation"][kind]["response"]["workstationId"] = json!("station-b");
        b.sample["workstation"][kind]["response"]["sessionId"] = json!("session-b");
    }
    b.sample["workstation"]["sync"]["request"]["assignmentId"] = json!("assignment-b");
    b.sample["workstation"]["sync"]["response"]["assignment"]["assignmentId"] =
        json!("assignment-b");
    b.config["assignments"][0]["assignmentId"] = json!("assignment-b");
    b.config["identityRef"] = json!("verified-device-b");
    b.config["requests"][0]["assignmentId"] = json!("assignment-b");
    let mut third = b.config["requests"][0].clone();
    third["position"] = second["nextPosition"].clone();
    third["requestId"] = json!("new-third");
    b.config["requests"][0] = third.clone();
    let blank = b.launch().await;
    quiet(&b).await;
    drop(blank);

    let reply = ack(&late.body, &digest(&a, &last));
    late.reply(200, &reply).await;
    let revoked = incoming(&a.matrix).await;
    revoked
        .reply(409, &a.sample["workstation"]["errors"][2]["response"])
        .await;
    quiet(&a).await;
    assert_eq!(a.position(), second["nextPosition"]);
    assert_eq!(saved(&a), sample["view"]["items"]);
    drop(child);

    for (index, page) in [first, &second].into_iter().enumerate() {
        b.config["requests"][0]["position"] = if index == 0 {
            json!({"cursor":"0"})
        } else {
            first["nextPosition"].clone()
        };
        b.config["requests"][0]["requestId"] = json!(format!("reuse-{index}"));
        let _child = b.launch().await;
        reuse_page(&b, page, &format!("old-order-{index}")).await;
    }
    assert_eq!(saved(&b), sample["view"]["items"]);
    b.config["requests"][0] = third;
    let _child = b.launch().await;
    confirm(&b, &last).await;
    assert_eq!(b.packets.borrow().len(), 1);
    assert_eq!(saved(&b).as_array().unwrap().len(), 4);
}

#[tokio::test]
async fn explicit_bad_input_requires_confirmed_absence_before_reporting_unknown() {
    let lab = setup("first").await;
    let _child = lab.launch().await;
    let w = deliver(&lab, &lab.sample["catalog"]["first"]["page"]).await;
    let original = w.body.clone();
    let id = original["executionId"].as_str().unwrap();
    w.reply(400, &json!({"version":1,"code":"INVALID_INPUT"}))
        .await;
    let get = lab.next().await;
    get.check(
        "GET",
        &format!(
            "collection/receipts/{}",
            original["receiptId"].as_str().unwrap()
        ),
    );
    assert_eq!(db_receipt(&lab, id), original);
    get.reply(404, &lab.sample["edge"]["missing"]["response"])
        .await;
    let update = lab.next().await;
    assert_eq!(update.body["outcome"], "UNKNOWN");
    assert_eq!(update.body["error"], "INVALID_PAGE");
    for k in ["orderId", "requestId", "executionId", "receiptId"] {
        assert_eq!(update.body[k], original[k]);
    }
    update.reply(200, &review_ack(&original)).await;
    lab.wait_reported(id).await;
    lab.no_packet().await;
    assert_eq!(lab.packets.borrow().len(), 1);
}

#[tokio::test]
async fn a_single_pin_or_partial_overlap_cannot_be_marked_as_a_full_repeat() {
    for pin_only in [true, false] {
        let mut lab = setup("first").await;
        let catalog = lab.sample["catalog"].clone();
        let child = lab.launch().await;
        reuse_first(&lab, FIRST).await;
        lab.committed(&catalog["first"]["page"]["nextPosition"])
            .await;
        drop(child);
        lab.config["requests"][0] = catalog["last"]["intent"].clone();
        let mut page = catalog["last"]["page"].clone();
        page["hasMore"] = json!(true);
        page["nextPosition"] = json!({"cursor":"00040"});
        if pin_only {
            page["items"] = json!([page["items"][0]]);
        }
        let child = lab.launch().await;
        let w = deliver(&lab, &page).await;
        let receipt = w.body.clone();
        let id = receipt["executionId"].as_str().unwrap();
        w.reply(409, &json!({"version":1,"code":"CATALOG_NO_PROGRESS"}))
            .await;
        quiet(&lab).await;
        assert_eq!(fault(&lab, id), (false, None, false, false));
        drop(child);
        let _child = lab.launch().await;
        let lookup = lab.next().await;
        lookup
            .reply(200, &ack(&receipt, &digest(&lab, &page)))
            .await;
        lab.committed(&page["nextPosition"]).await;
        assert_eq!(
            saved(&lab).as_array().unwrap().len(),
            if pin_only { 2 } else { 3 }
        );
        assert_eq!(lab.packets.borrow().len(), 1);
    }
}

#[tokio::test]
async fn same_work_for_another_creator_rolls_back_the_entire_confirmation() {
    let lab = setup("first").await;
    let _child = lab.launch().await;
    let page = &lab.sample["catalog"]["first"]["page"];
    let order = lab.authorize().await;
    let other = page["items"][1].clone();
    let db = Connection::open(lab.path.join("collection.sqlite3")).unwrap();
    db.execute("INSERT INTO catalog_creators VALUES('99','other')", [])
        .unwrap();
    db.execute(
        "INSERT INTO catalog_works(work_id,creator,item) VALUES(?,'99',?)",
        [other["workId"].as_str().unwrap(), &other.to_string()],
    )
    .unwrap();
    drop(db);
    let mut reuse = page.clone();
    reuse["version"] = json!(1);
    reuse["decision"] = json!("REUSE");
    reuse["billing"] = json!("CHARGED");
    reuse["orderId"] = json!("other-order");
    order.reply(200, &reuse).await;
    lab.recheck().await;
    quiet(&lab).await;
    assert_eq!(saved(&lab), json!([other]));
    assert_eq!(lab.position(), json!({"cursor":"0"}));
    assert_eq!(
        lab.db()
            .query_row("SELECT count(*) FROM catalog_creators", [], |r| r
                .get::<_, u32>(0))
            .unwrap(),
        1
    );
}
