mod review;
use super::*;
use videohub_matrix_core::collection::{Intent, Page};

const PROFILE: &str = "f050b19b00edfb9a5f39ec7ece5f084ebdf25e5e4c037c46565cdd67199e33b2";
const FIRST: &str = "6564be7674316eae4cc65e3df4bb36b1f9acca48950be3099417d43548c8f616";
const LAST: &str = "1122b08253cb181cdb841562d63b2a292d118a0bccc3b987df60a6a097705a28";

#[test]
fn catalog_shared_pages_round_trip_with_complete_matrix_digest() {
    let sample = fixture();
    for (name, digest) in [("profile", PROFILE), ("first", FIRST), ("last", LAST)] {
        let row = &sample["catalog"][name];
        let intent = Intent::parse(&row["intent"]).expect(name);
        let (page, _) = Page::from_provider(&row["page"], &intent).expect(name);
        assert_eq!(json!(page), row["page"]);
        assert_eq!(page.digest(), digest);
    }
}

#[test]
fn new_items_are_exclusive_and_bound_to_the_requested_identity() {
    let sample = fixture();
    let catalog = &sample["catalog"];
    for (name, legacy) in [("profile", "discovery"), ("first", "assigned")] {
        let row = &catalog[name];
        let old = &sample[legacy]["authorize"]["request"];
        let intent = Intent::parse(&row["intent"]).unwrap();
        let old_intent = Intent::parse(old).unwrap();
        assert!(Page::parse(&row["page"], &old_intent).is_err());
        // Keep the old envelope valid so the item shape itself is under test.
        let mut old_page = sample["edge"]["terminal"]["request"].clone();
        if name == "profile" {
            old_page["items"] = sample["edge"]["v5"]["page"]["items"].clone();
            old_page["items"][0]["source"] = json!("IMPORT");
        }
        assert!(Page::parse(&old_page, &old_intent).is_ok());
        assert!(Page::parse(&old_page, &intent).is_err());
        for bad in [json!("a/b"), json!("a".repeat(257)), json!(13), json!("")] {
            let mut request = row["intent"].clone();
            request["params"]["secUserId"] = bad;
            assert!(Intent::parse(&request).is_err());
        }
        for key in ["scope", "endpoint", "params", "assignmentId"] {
            let mut request = row["intent"].clone();
            request[key] = Value::Null;
            assert!(Intent::parse(&request).is_err());
        }
        let mut empty = row["page"].clone();
        empty["items"] = json!([]);
        assert!(Page::parse(&empty, &intent).is_err());
    }
    let profile = &catalog["profile"];
    let intent = Intent::parse(&profile["intent"]).unwrap();
    for (key, bad) in [
        ("source", json!("HOT")),
        ("platform", json!("other")),
        ("secUserId", json!("different")),
        ("displayName", json!(" ")),
        ("creatorUid", json!(123)),
    ] {
        let mut page = profile["page"].clone();
        page["items"][0][key] = bad;
        assert!(Page::parse(&page, &intent).is_err());
    }
    let mut page = profile["page"].clone();
    page["items"] = json!(vec![page["items"][0].clone(); 2]);
    assert!(Page::parse(&page, &intent).is_err());
    let mut request = profile["intent"].clone();
    request["position"]["cursor"] = json!("1");
    assert!(Intent::parse(&request).is_err());
}

#[test]
fn reject_malformed_metadata_missing_nulls_and_abnormal_cursors() {
    let sample = fixture();
    let row = &sample["catalog"]["first"];
    let intent = Intent::parse(&row["intent"]).unwrap();
    for (key, bad) in [
        ("workId", json!(42)),
        ("mixId", json!("mix")),
        ("title", Value::Null),
        ("episode", json!(0)),
        ("durationMs", json!(-1)),
        ("mixEpisode", json!(2)),
        ("publishedAt", json!("2026-02-29T08:00:00.000Z")),
        ("publishedAt", json!("2026-02-28T08:00:00Z")),
    ] {
        let mut page = row["page"].clone();
        page["items"][0][key] = bad;
        assert!(Page::parse(&page, &intent).is_err(), "{key}");
    }
    for key in ["episode", "mixId"] {
        let mut page = row["page"].clone();
        page["items"][1].as_object_mut().unwrap().remove(key);
        assert!(Page::parse(&page, &intent).is_err());
    }
    for bad in [
        Value::Null,
        json!({"cursor":"0"}),
        json!({"cursor":20}),
        json!({"cursor":"-1"}),
    ] {
        let mut page = row["page"].clone();
        page["nextPosition"] = bad;
        assert!(Page::from_provider(&page, &intent).is_err());
    }
    let mut page = row["page"].clone();
    page["items"] = json!(vec![page["items"][0].clone(); 21]);
    assert!(Page::parse(&page, &intent).is_err());
}

async fn setup(name: &str) -> Lab {
    let mut lab = Lab::new(if name == "profile" {
        "discovery"
    } else {
        "assigned"
    })
    .await;
    lab.config["requests"][0] = lab.sample["catalog"][name]["intent"].clone();
    lab
}

fn grant(lab: &Lab) -> Value {
    let intent = &lab.config["requests"][0];
    let mut grant = lab.sample["assigned"]["authorize"]["response"].clone();
    grant["requestId"] = intent["requestId"].clone();
    for field in ["orderId", "executionId"] {
        grant[field] = json!(format!("{field}-{}", intent["requestId"].as_str().unwrap()));
    }
    grant
}

async fn deliver(lab: &Lab, page: &Value) -> Wire {
    let intent = &lab.config["requests"][0];
    let grant = grant(lab);
    lab.authorize().await.reply(201, &grant).await;
    let wire = lab.packet().await;
    assert_eq!(
        wire.body,
        json!({"endpoint":intent["endpoint"],"executionId":grant["executionId"],"params":intent["params"],"position":intent["position"]})
    );
    let mut response = page.clone();
    response["providerRequestId"] = intent["requestId"].clone();
    wire.reply(200, &response).await;
    let receipt = lab.next().await;
    receipt.check("POST", "collection/receipts");
    receipt
}

fn ack(receipt: &Value, digest: &str) -> Value {
    json!({"version":1,"orderId":receipt["orderId"],"executionId":receipt["executionId"],
    "receiptId":receipt["receiptId"],"result":"ACK","billing":"CHARGED","estimatedUsdMicros":"1800",
    "pageSha256":digest,"nextPosition":receipt["nextPosition"]})
}

fn saved(lab: &Lab) -> Value {
    let data: String = lab
        .db()
        .query_row(
            "SELECT json_group_array(json(item) ORDER BY rowid) FROM catalog_works",
            [],
            |r| r.get(0),
        )
        .unwrap();
    serde_json::from_str(&data).unwrap()
}

#[tokio::test]
async fn profile_replay_and_catalog_recovery_only_dispatch_each_page_once() {
    let mut lab = setup("first").await;
    let catalog = lab.sample["catalog"].clone();
    lab.config["requests"][0] = catalog["profile"]["intent"].clone();
    let child = lab.launch().await;
    let w = deliver(&lab, &catalog["profile"]["page"]).await;
    assert_eq!(w.body["items"], catalog["profile"]["page"]["items"]);
    let reply = ack(&w.body, PROFILE);
    w.reply(200, &reply).await;
    lab.committed(&Value::Null).await;
    drop(child);

    lab.config["requests"][0] = catalog["first"]["intent"].clone();
    let child = lab.launch().await;
    let w = deliver(&lab, &catalog["first"]["page"]).await;
    let receipt = w.body.clone();
    assert_eq!(receipt["items"], catalog["first"]["page"]["items"]);
    assert_eq!(lab.position(), json!({"cursor":"0"}));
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
        .reply(404, &lab.sample["edge"]["missing"]["response"])
        .await;
    let retry = lab.next().await;
    assert_eq!(retry.body, receipt);
    retry.reply(200, &ack(&receipt, FIRST)).await;
    lab.committed(&catalog["last"]["intent"]["position"]).await;
    assert_eq!(saved(&lab), catalog["first"]["page"]["items"]);
    lab.no_packet().await;
    drop(child);

    lab.config["requests"][0] = catalog["last"]["intent"].clone();
    let child = lab.launch().await;
    let w = deliver(&lab, &catalog["last"]["page"]).await;
    let receipt = w.body.clone();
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
    lookup.reply(200, &ack(&receipt, LAST)).await;
    lab.committed(&Value::Null).await;
    assert_eq!(saved(&lab), catalog["view"]["items"]);
    drop(child);
    lab.config["requests"] = json!([
        catalog["first"]["intent"],
        catalog["profile"]["intent"],
        catalog["last"]["intent"]
    ]);
    let _child = lab.launch().await;
    lab.recheck().await;
    lab.no_packet().await;
    assert_eq!(lab.packets.borrow().len(), 3);
    assert_eq!(saved(&lab), catalog["view"]["items"]);
}

async fn reuse_first(lab: &Lab, digest: &str) {
    let mut reuse = lab.sample["catalog"]["first"]["page"].clone();
    for (k,v) in json!({"decision":"REUSE","version":1,"orderId":"reuse-first","billing":"ESTIMATED","pageSha256":digest}).as_object().unwrap(){
        reuse[k]=v.clone();
    }
    lab.authorize().await.reply(200, &reuse).await;
}

#[tokio::test]
async fn reuse_then_cursor_cycle_saves_evidence_without_advancing() {
    let mut lab = setup("first").await;
    let child = lab.launch().await;
    reuse_first(&lab, FIRST).await;
    let catalog = lab.sample["catalog"].clone();
    lab.committed(&catalog["first"]["page"]["nextPosition"])
        .await;
    lab.no_packet().await;
    drop(child);
    lab.config["requests"][0] = catalog["last"]["intent"].clone();
    let _child = lab.launch().await;
    let mut cycle = catalog["last"]["page"].clone();
    cycle["hasMore"] = json!(true);
    cycle["nextPosition"] = json!({"cursor":"0"});
    let w = deliver(&lab, &cycle).await;
    assert_eq!(w.body["error"], "INVALID_PAGE");
    assert_eq!(w.body["outcome"], "UNKNOWN");
    let mut reply = ack(&w.body, LAST);
    reply["billing"] = json!("REVIEW");
    let id = w.body["executionId"].as_str().unwrap().to_owned();
    w.reply(200, &reply).await;
    lab.wait_reported(&id).await;
    let cursor: String = lab
        .db()
        .query_row(
            "SELECT position FROM provider_positions WHERE execution=?",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&cursor).unwrap(),
        cycle["nextPosition"]
    );
    assert_eq!(lab.position(), catalog["last"]["intent"]["position"]);
    assert_eq!(saved(&lab), catalog["first"]["page"]["items"]);
    assert_eq!(lab.packets.borrow().len(), 1);
}

#[tokio::test]
async fn invalid_reuse_or_changed_assignment_cannot_dispatch_or_commit() {
    for case in ["bad_digest", "revoked", "late"] {
        let lab = setup("first").await;
        let _child = lab.launch().await;
        if case == "bad_digest" {
            reuse_first(&lab, LAST).await;
        } else {
            if case == "revoked" {
                lab.authorize().await.reply(201, &grant(&lab)).await;
            } else {
                let w = deliver(&lab, &lab.sample["catalog"]["first"]["page"]).await;
                let reply = ack(&w.body, FIRST);
                w.reply(200, &reply).await;
            }
            let check = incoming(&lab.matrix).await;
            assert_eq!(check.body["assignmentId"], "assignment-7");
            check
                .reply(409, &lab.sample["workstation"]["errors"][2]["response"])
                .await;
        }
        lab.no_packet().await;
        assert_eq!(lab.packets.borrow().len(), usize::from(case == "late"));
        assert_eq!(lab.position(), json!({"cursor":"0"}));
        assert_eq!(saved(&lab), json!([]));
    }
}

#[tokio::test]
async fn no_unconfirmed_continuation_or_mismatched_sec_user_can_start() {
    let mut lab = setup("last").await;
    let child = lab.launch().await;
    lab.recheck().await;
    assert!(
        timeout(Duration::from_millis(200), lab.next())
            .await
            .is_err()
    );
    drop(child);
    // A killed writer can leave a hot rollback journal. Let SQLite recover
    // this existing database before the usual read-only assertion.
    Connection::open_with_flags(
        lab.path.join("collection.sqlite3"),
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .unwrap()
    .query_row("PRAGMA schema_version", [], |row| row.get::<_, i64>(0))
    .unwrap();
    assert_eq!(
        lab.db()
            .query_row("SELECT sum(started) FROM jobs", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    // A different, fresh workspace knows this UID via the first page.
    lab = setup("first").await;
    let child = lab.launch().await;
    reuse_first(&lab, FIRST).await;
    lab.committed(&lab.sample["catalog"]["first"]["page"]["nextPosition"])
        .await;
    drop(child);
    lab.config["requests"][0]["params"]["secUserId"] = json!("different");
    lab.config["requests"][0]["requestId"] = json!("conflict");
    let _child = lab.launch().await;
    lab.recheck().await;
    assert!(
        timeout(Duration::from_millis(200), lab.next())
            .await
            .is_err()
    );
    lab.no_packet().await;
    assert_eq!(
        lab.db()
            .query_row("SELECT started FROM jobs WHERE id='conflict'", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[tokio::test]
async fn catalog_crash_after_dispatch_only_queries_the_original_order() {
    let lab = setup("first").await;
    let child = lab.launch().await;
    let grant = grant(&lab);
    lab.authorize().await.reply(201, &grant).await;
    let packet = lab.packet().await;
    drop(child);
    drop(packet);

    let _child = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check("GET", "collection/requests/catalog-1");
    lookup.reply(200,&json!({"version":1,"requestId":"catalog-1","orderId":grant["orderId"],"decision":"REVIEW"})).await;
    lab.no_packet().await;
    assert_eq!(lab.packets.borrow().len(), 1);
    assert_eq!(lab.position(), json!({"cursor":"0"}));
    assert_eq!(saved(&lab), json!([]));
}

#[tokio::test]
async fn catalog_lost_ack_rejects_a_digest_that_omits_the_work_metadata() {
    let lab = setup("first").await;
    let child = lab.launch().await;
    let first = &lab.sample["catalog"]["first"];
    let wire = deliver(&lab, &first["page"]).await;
    let original = wire.body.clone();
    drop(child);
    drop(wire);

    let mut stripped = first["page"].clone();
    for item in stripped["items"].as_array_mut().unwrap() {
        *item = json!({"workId":item["workId"]});
    }
    let legacy = Intent::parse(&lab.sample["assigned"]["authorize"]["request"]).unwrap();
    let digest = Page::parse(&stripped, &legacy).unwrap().digest();
    let child = lab.launch().await;
    let lookup = lab.next().await;
    let path = format!(
        "collection/receipts/{}",
        original["receiptId"].as_str().unwrap()
    );
    lookup.check("GET", &path);
    lookup.reply(200, &ack(&original, &digest)).await;
    lab.no_packet().await;
    assert_eq!(lab.position(), first["intent"]["position"]);
    assert_eq!(saved(&lab), json!([]));
    drop(child);

    let _child = lab.launch().await;
    let lookup = lab.next().await;
    lookup.check("GET", &path);
    lookup.reply(200, &ack(&original, FIRST)).await;
    lab.committed(&first["page"]["nextPosition"]).await;
    lab.no_packet().await;
    assert_eq!(saved(&lab), first["page"]["items"]);
    assert_eq!(lab.packets.borrow().len(), 1);
}

mod receipt_boundary;
