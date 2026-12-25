use super::*;
use std::time::Duration;

#[test]
fn discovery_common_pages_keep_exact_growth_and_reject_cross_board_or_bad_windows() {
    let examples: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/resource-discovery-v1.json"
    )))
    .unwrap();
    for board in [
        DiscoveryBoard::Latest,
        DiscoveryBoard::Views,
        DiscoveryBoard::Growth7d,
    ] {
        let filters = CatalogQuery {
            discovery: Some(board),
            ..CatalogQuery::default()
        };
        let value = examples[board.wire()].clone();
        let page = decode_page(value.clone(), "staging", &filters).unwrap();
        let path = path(&filters, None, None).unwrap().0;
        assert!(path.contains("/discovery/pages?"));
        assert!(path.contains(&format!("board={}", board.wire())));
        if board == DiscoveryBoard::Growth7d {
            let metrics = &page.metadata.discovery.as_ref().unwrap().metrics;
            assert_eq!(
                metrics
                    .iter()
                    .map(|v| v.growth.as_deref())
                    .collect::<Vec<_>>(),
                vec![Some("9"), Some("0"), Some("-10")]
            );
        }
        let mut wrong = value.clone();
        wrong["discovery"]["board"] = serde_json::json!(if board == DiscoveryBoard::Views {
            "latest"
        } else {
            "views"
        });
        assert!(decode_page(wrong, "staging", &filters).is_err());
        let mut future = value;
        future["discovery"]["windowStart"] = serde_json::json!("2099-01-01T00:00:00.000Z");
        assert!(decode_page(future, "staging", &filters).is_err());
    }
    assert!(
        serde_json::from_value::<ResourceQuery>(
            serde_json::json!({"kind":"discovery","board":"invalid","page":1})
        )
        .is_err()
    );
    assert!(
        serde_json::from_value::<ResourceQuery>(
            serde_json::json!({"kind":"videos","filters":{"discovery":"views"}})
        )
        .is_err()
    );
}

pub(super) fn page() -> Page {
    let fixture: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/resource-library.json"
    )))
    .unwrap();
    let mut value = fixture["videos"].clone();
    for (key,value_to_add) in serde_json::json!({"resourceCacheVersion":1,"requestId":"1fbd1bf9-a3ac-4bd0-a5f2-eb29d8609ed6","namespace":format!("v1:{}","a".repeat(64)),"pageVersion":"a".repeat(64),"catalogVersion":"99999999999999999999","freshForMs":60000,"maxStaleAgeMs":300000,"authorizationValidUntil":"2099-01-01T00:00:00.000Z"}).as_object().unwrap() {value[key]=value_to_add.clone();}
    decode_page(value, "staging", &CatalogQuery::default()).unwrap()
}
#[test]
fn cache_wire_rejects_unknown_fields_profiles_and_excessive_leases() {
    let page = page();
    for key in ["freshForMs", "maxStaleAgeMs", "resourceCacheVersion"] {
        let mut value = serde_json::to_value(&page).unwrap();
        value[key] = serde_json::json!(9999999);
        assert!(decode_page(value, "staging", &CatalogQuery::default()).is_err());
    }
    let mut unknown = serde_json::to_value(&page).unwrap();
    unknown["extra"] = Value::Null;
    assert!(decode_page(unknown, "staging", &CatalogQuery::default()).is_err());
    assert!(
        decode_page(
            serde_json::to_value(page).unwrap(),
            "production",
            &CatalogQuery::default()
        )
        .is_err()
    );
}
#[test]
fn monotonic_lease_bounds_freshness_staleness_auth_and_transport_time() {
    let page = page();
    let started = Instant::now() - Duration::from_secs(2);
    let lease = store::Lease::new(&page.metadata, started, vec![]).unwrap();
    assert_eq!(lease.fresh.duration_since(started), Duration::from_secs(60));
    assert_eq!(
        lease.expires.duration_since(started),
        Duration::from_secs(300)
    );
    assert!(lease.expires.duration_since(Instant::now()) < Duration::from_secs(299));
    let mut metadata = page.metadata;
    let timestamp = millis(&metadata.server_time).unwrap() + 90000;
    metadata.authorization_valid_until =
        time::OffsetDateTime::from_unix_timestamp_nanos(timestamp * 1_000_000)
            .unwrap()
            .format(&time::format_description::well_known::Rfc3339)
            .unwrap();
    assert_eq!(metadata.display_ms().unwrap(), 90000);
    metadata.valid_until = Some(metadata.authorization_valid_until.clone());
    assert_eq!(metadata.display_ms().unwrap(), 90000);
}
#[test]
fn check_must_partition_all_observed_ids_without_duplicates_or_unrequested_content() {
    let page = page();
    let id = page.data.items[0].id.clone();
    let mut value = serde_json::to_value(&page.metadata).unwrap();
    value["changed"] = serde_json::json!(false);
    value["unavailableIds"] = serde_json::json!([]);
    value["visibleItems"] =
        serde_json::json!([{"id":id,"expiresAt":page.data.items[0].expires_at}]);
    assert!(decode_check(value.clone(), "staging", std::slice::from_ref(&id)).is_ok());
    value["unavailableIds"] = serde_json::json!([id]);
    assert!(decode_check(value, "staging", std::slice::from_ref(&id)).is_err());
}

#[test]
fn platform_023_common_samples_are_independently_accepted() {
    let fixture: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/resource-library-cache-v1.json"
    )))
    .unwrap();
    let page = decode_page(fixture["page"].clone(), "staging", &CatalogQuery::default()).unwrap();
    let ids = page
        .data
        .items
        .iter()
        .map(|item| item.id.clone())
        .collect::<Vec<_>>();
    assert!(
        !decode_check(fixture["unchanged"].clone(), "staging", &ids)
            .unwrap()
            .changed
    );
    assert!(
        decode_check(fixture["changed"].clone(), "staging", &ids)
            .unwrap()
            .changed
    );
    assert_eq!(
        decode_check(fixture["unavailable"].clone(), "staging", &ids)
            .unwrap()
            .unavailable_ids,
        ids
    );
    assert!(
        decode_page(
            fixture["empty"].clone(),
            "staging",
            &CatalogQuery::default()
        )
        .unwrap()
        .data
        .items
        .is_empty()
    );
}
