use super::*;
fn logged() -> (tempfile::TempDir, DesktopAccount, Arc<Gateway>) {
    let root = tempfile::tempdir().unwrap();
    let (a, g, _) = fixture(root.path());
    g.reply(snapshot("one", true));
    a.login("person@example.test", "synthetic-password")
        .unwrap();
    (root, a, g)
}
fn summary() -> Value {
    json!({"billingVersion":1,"productId":"publisher","availableCredits":10,"heldCredits":0,"spentCredits":0,"version":1,"billingMode":"unpriced","operatorExempt":false,"canRecharge":false,"prices":null})
}
fn order() -> Value {
    json!({"id":"owned-order","source":"business","productId":"publisher","priceVersionId":"price-v1","catalogVersionId":"price-v1","optionId":"small","credits":17,"amountMinor":2345,"currency":"CNY","paymentState":"paid","creditState":"applied","createdAt":"2026-10-30T00:00:00Z","expiresAt":"2026-10-30T00:30:00Z","paidAt":"2026-10-30T00:01:00Z","ledgerId":"owned-ledger","diagnosticCode":null,"canPay":false})
}
fn commerce(g: &Gateway, data: Value, version: Value) {
    g.replies.lock().unwrap().push_back(Ok(AccountReply{status:200,body:json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","commerceVersion":version,"data":data})}));
}
fn orders(row: Value) -> Value {
    json!({"productId":"publisher","accountId":"one","orders":[row],"nextBefore":null})
}
#[test]
fn v060_billing_current_session_and_rejects_fake_or_foreign_balances() {
    let (root, a, g) = logged();
    g.reply(summary());
    assert_eq!(
        a.billing(BillingKind::Summary, None).unwrap().data["availableCredits"],
        10
    );
    assert_eq!(
        g.calls.lock().unwrap().last().unwrap().0,
        "GET /products/publisher/credits/summary"
    );
    for (k, v) in [
        ("productId", json!("transcription")),
        ("availableCredits", json!(true)),
        ("canRecharge", json!(true)),
        ("heldCredits", json!(-1)),
    ] {
        let mut d = summary();
        d[k] = v;
        g.reply(d);
        assert!(a.billing(BillingKind::Summary, None).is_err());
    }
    assert!(!root.path().join("billing.json").exists());
}
#[test]
fn v060_billing_pagination_is_bounded_before_network() {
    let (_r, a, g) = logged();
    g.reply(
        json!({"billingVersion":1,"productId":"publisher","entries":[],"nextBeforeVersion":null}),
    );
    a.billing(BillingKind::Ledger, Some(json!(10))).unwrap();
    assert_eq!(
        g.calls.lock().unwrap().last().unwrap().1,
        Some(json!({"limit":20,"beforeVersion":10}))
    );
    let count = g.calls.lock().unwrap().len();
    for (k, c) in [
        (BillingKind::Ledger, json!(true)),
        (BillingKind::Ledger, json!(0)),
        (BillingKind::History, json!("../other")),
        (BillingKind::Summary, json!(1)),
    ] {
        assert!(a.billing(k, Some(c)).is_err());
    }
    assert_eq!(g.calls.lock().unwrap().len(), count);
}
#[test]
fn v060_billing_unknown_usage_remains_unknown_and_invalid_charges_fail() {
    let (_r, a, g) = logged();
    let row = json!({"requestId":"owned-request","taskId":"own-task","operation":"cover","state":"unknown","mode":"unpriced","chargedCredits":0,"quotedCredits":null,"createdAt":"2026-10-30T00:00:00Z","usage":{"inputTokens":null,"outputTokens":null,"totalTokens":null}});
    let data = json!({"billingVersion":1,"productId":"publisher","requests":[row],"nextBeforeRequestId":null});
    g.reply(data.clone());
    assert!(
        a.billing(BillingKind::History, None).unwrap().data["requests"][0]["usage"]["totalTokens"]
            .is_null()
    );
    for v in [json!(-1), json!(true), json!("100")] {
        let mut d = data.clone();
        d["requests"][0]["chargedCredits"] = v;
        g.reply(d);
        assert!(a.billing(BillingKind::History, None).is_err());
    }
}
#[test]
fn v060_records_signed_out_never_queries() {
    let root = tempfile::tempdir().unwrap();
    let (a, g, _) = fixture(root.path());
    assert!(a.billing(BillingKind::Summary, None).is_err());
    assert!(a.commerce(CommerceKind::Orders, None).is_err());
    assert!(g.calls.lock().unwrap().is_empty());
}
#[test]
fn v060_orders_current_session_and_exact_money_and_states() {
    let (root, a, g) = logged();
    commerce(&g, orders(order()), json!(1));
    assert_eq!(
        a.commerce(CommerceKind::Orders, None).unwrap().data["orders"][0]["id"],
        "owned-order"
    );
    assert_eq!(
        g.calls.lock().unwrap().last().unwrap().1,
        Some(json!({"limit":20}))
    );
    for (k, v) in [
        ("productId", json!("other")),
        ("source", json!("legacy")),
        ("credits", json!(true)),
        ("amountMinor", json!(-1)),
        ("canPay", json!(true)),
        ("paymentState", json!("unpaid")),
        ("creditState", json!("refunded")),
        ("createdAt", json!("yesterday")),
        ("currency", json!("USD")),
        ("catalogVersionId", json!("wrong")),
        ("ledgerId", Value::Null),
        ("extra", json!("owner")),
    ] {
        let mut row = order();
        row[k] = v;
        commerce(&g, orders(row), json!(1));
        assert!(a.commerce(CommerceKind::Orders, None).is_err(), "{k}");
    }
    for (k, v) in [
        ("accountId", json!("two")),
        ("productId", json!("other")),
        ("payment", json!("allowed")),
    ] {
        let mut data = orders(order());
        data[k] = v;
        commerce(&g, data, json!(1));
        assert!(a.commerce(CommerceKind::Orders, None).is_err());
    }
    assert!(!root.path().join("commerce.json").exists());
}
#[test]
fn v060_orders_locator_bounds_duplicate_and_next_cursor() {
    let (_r, a, g) = logged();
    let cursor = json!({"source":"business","id":"owned-order"});
    let mut data = orders(order());
    data["nextBefore"] = cursor.clone();
    commerce(&g, data, json!(1));
    a.commerce(CommerceKind::Orders, Some(cursor.clone()))
        .unwrap();
    assert_eq!(
        g.calls.lock().unwrap().last().unwrap().1,
        Some(json!({"limit":20,"before":cursor}))
    );
    let count = g.calls.lock().unwrap().len();
    for (k, c) in [
        (CommerceKind::Orders, Some(json!(true))),
        (
            CommerceKind::Orders,
            Some(json!({"source":"legacy","id":"owned-order"})),
        ),
        (
            CommerceKind::Order,
            Some(json!({"source":"business","id":"../other"})),
        ),
        (CommerceKind::Catalog, Some(cursor.clone())),
        (CommerceKind::Order, None),
        (
            CommerceKind::Refunds,
            Some(json!({"source":"business","id":"owned-order","accountId":"two"})),
        ),
    ] {
        assert!(a.commerce(k, c).is_err());
    }
    assert_eq!(g.calls.lock().unwrap().len(), count);
    for (rows, next) in [
        (vec![order(); 21], Value::Null),
        (vec![order(); 2], Value::Null),
        (vec![order()], json!({"source":"business","id":"other"})),
        (vec![], cursor),
    ] {
        commerce(
            &g,
            json!({"productId":"publisher","accountId":"one","orders":rows,"nextBefore":next}),
            json!(1),
        );
        assert!(a.commerce(CommerceKind::Orders, None).is_err());
    }
}
#[test]
fn v060_order_refund_snapshot_is_owned_and_matches_original_amount() {
    let (_r, a, g) = logged();
    let refund = json!({"id":"original-refund","orderId":"owned-order","productId":"publisher","state":"unknown","credits":17,"amountMinor":2345,"createdAt":"2026-10-30T00:02:00Z","finishedAt":null,"diagnosticCode":"REFUND_QUERY_UNKNOWN"});
    let data = json!({"productId":"publisher","accountId":"one","order":order(),"refunds":[refund],"legacyRefundRecordsAvailable":false});
    let cursor = json!({"source":"business","id":"owned-order"});
    commerce(&g, data.clone(), json!(1));
    assert_eq!(
        a.commerce(CommerceKind::Order, Some(cursor.clone()))
            .unwrap()
            .data["refunds"][0]["state"],
        "unknown"
    );
    for (k, v) in [
        ("orderId", json!("other")),
        ("productId", json!("other")),
        ("amountMinor", json!(1)),
        ("credits", json!(1)),
        ("state", json!("succeeded")),
        ("finishedAt", json!("2026-10-30T00:03:00Z")),
    ] {
        let mut d = data.clone();
        d["refunds"][0][k] = v;
        commerce(&g, d, json!(1));
        assert!(
            a.commerce(CommerceKind::Order, Some(cursor.clone()))
                .is_err()
        );
    }
}
#[test]
fn v060_catalog_is_informational_only_and_envelope_version_must_be_integer_one() {
    let (_r, a, g) = logged();
    let data = json!({"productId":"publisher","accountId":"one","available":false,"versionId":"catalog-v1","currency":"CNY","options":[{"id":"small","credits":17,"amountMinor":2345}]});
    commerce(&g, data.clone(), json!(1));
    assert_eq!(
        a.commerce(CommerceKind::Catalog, None).unwrap().data["available"],
        false
    );
    for (k, v) in [
        ("available", json!(true)),
        ("currency", json!("USD")),
        ("accountId", json!("two")),
        (
            "options",
            json!([{"id":"small","credits":true,"amountMinor":1}]),
        ),
    ] {
        let mut d = data.clone();
        d[k] = v;
        commerce(&g, d, json!(1));
        assert!(a.commerce(CommerceKind::Catalog, None).is_err());
    }
    for version in [Value::Null, json!(true), json!(2), json!("1")] {
        commerce(&g, data.clone(), version);
        assert!(a.commerce(CommerceKind::Catalog, None).is_err());
    }
}
