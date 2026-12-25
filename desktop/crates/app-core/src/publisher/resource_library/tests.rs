use super::*;
use serde_json::json;

fn fixtures() -> Value {
    serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/resource-library.json"
    )))
    .unwrap()
}
fn query() -> ResourceQuery {
    ResourceQuery::Videos {
        filters: CatalogQuery::default(),
    }
}

#[test]
fn queries_are_bounded_and_encoded_without_a_general_http_escape() {
    let mut f = CatalogQuery {
        q: " 中文 &sort=views ".into(),
        ..Default::default()
    };
    let path = ResourceQuery::Videos { filters: f.clone() }.path().unwrap();
    assert!(path.contains("pageSize=20"));
    assert!(path.ends_with("&sort=listed"));
    assert!(path.contains("%26sort%3Dviews"));
    for (min, max) in [(800, 100), (0, 86401)] {
        f.min_duration = Some(min);
        f.max_duration = Some(max);
        assert!(ResourceQuery::Videos { filters: f.clone() }.path().is_err());
    }
    assert!(
        ResourceQuery::Video {
            id: "../accounts".into()
        }
        .path()
        .is_err()
    );
    assert!(
        ResourceQuery::Channels {
            page: 0,
            q: String::new()
        }
        .path()
        .is_err()
    );
    for bad in [
        json!({"kind":"videos","filters":{"page":1,"url":"https://evil.test"}}),
        json!({"kind":"videos","filters":{"sort":"random"}}),
        json!({"kind":"video","id":"AAAAAAAAAAA","headers":{}}),
    ] {
        assert!(serde_json::from_value::<ResourceQuery>(bad).is_err());
    }
}
#[test]
fn dates_and_decimal_filter_bounds_do_not_coerce_invalid_inputs() {
    for patch in [
        json!({"minViews":"1000000000000000"}),
        json!({"minViews":"1e3"}),
        json!({"minViews":"-1"}),
        json!({"publishedAfter":"2026-11-02T00:00:00Z","publishedBefore":"2026-11-01T00:00:00Z"}),
        json!({"publishedAfter":"2026-11-01T08:00:00+08:00"}),
    ] {
        let f: CatalogQuery = serde_json::from_value(patch).unwrap();
        assert!(ResourceQuery::Videos { filters: f }.path().is_err());
    }
    let f:CatalogQuery=serde_json::from_value(json!({"minDuration":0,"maxDuration":86400,"minViews":"999999999999999","publishedAfter":"2026-11-01T00:00:00Z","publishedBefore":"2026-11-01T00:00:00Z"})).unwrap();
    assert!(ResourceQuery::Videos { filters: f }.path().is_ok());
}
#[test]
fn global_contract_preserves_null_history_and_twenty_digit_statistics() {
    let mut raw = fixtures()["videos"].clone();
    raw["data"]["items"][0]["catalogPublishedAt"] = Value::Null;
    let ResourceData::Videos(page) = decode_result(&query(), raw, "staging").unwrap() else {
        panic!("wrong shape")
    };
    assert_eq!(
        page.items[0].view_count.as_deref(),
        Some("12345678901234567890")
    );
    assert!(page.items[0].catalog_published_at.is_none());
    let old = fixtures()["video"].clone();
    assert!(decode_result(&query(), old.clone(), "staging").is_err());
    assert!(
        decode_result(
            &ResourceQuery::Video {
                id: "AAAAAAAAAAA".into()
            },
            old,
            "staging"
        )
        .is_ok()
    );
}
#[test]
fn incompatible_envelopes_missing_nullable_keys_and_wrong_identity_fail_closed() {
    let original = fixtures()["videos"].clone();
    for (pointer, value) in [
        ("/resourceLibraryVersion", json!(2)),
        ("/profile", json!("production")),
        ("/data/pageSize", json!(10)),
        ("/data/total", json!(9007199254740992u64)),
        ("/data/items/0/viewCount", json!(123)),
        ("/data/items/0/viewCount", json!("123456789012345678901")),
        (
            "/data/items/0/thumbnail",
            json!("https://evil.test/image.png"),
        ),
        (
            "/data/items/0/url",
            json!("https://www.youtube.com/watch?v=BBBBBBBBBBB"),
        ),
        ("/data/items/0/genre", json!("other")),
    ] {
        let mut raw = original.clone();
        *raw.pointer_mut(pointer).unwrap() = value;
        assert!(
            decode_result(&query(), raw, "staging").is_err(),
            "{pointer}"
        );
    }
    for key in [
        "catalogPublishedAt",
        "firstIngestedAt",
        "expiresAt",
        "thumbnail",
        "viewCount",
        "language",
        "curatedTitle",
    ] {
        let mut raw = original.clone();
        raw["data"]["items"][0].as_object_mut().unwrap().remove(key);
        assert!(decode_result(&query(), raw, "staging").is_err(), "{key}");
    }
    let mut duplicate = original.clone();
    duplicate["data"]["items"]
        .as_array_mut()
        .unwrap()
        .push(original["data"]["items"][0].clone());
    duplicate["data"]["total"] = json!(2);
    assert!(decode_result(&query(), duplicate, "staging").is_err());
    let exact = ResourceQuery::Videos {
        filters: CatalogQuery {
            video_id: Some("BBBBBBBBBBB".into()),
            ..Default::default()
        },
    };
    assert!(decode_result(&exact, original, "staging").is_err());
}
#[test]
fn historical_catalog_uses_exact_rolling_display_lease() {
    let mut raw = fixtures()["videos"].clone();
    raw["data"]["items"][0]["firstIngestedAt"] = json!("2020-11-01T00:00:00.000Z");
    for (expiry, ok) in [
        ("2026-11-03T00:05:00.000Z", true),
        ("2026-11-03T00:05:00.001Z", false),
        ("2026-11-03T00:00:00.000Z", false),
    ] {
        raw["validUntil"] = json!(expiry);
        raw["data"]["items"][0]["expiresAt"] = json!(expiry);
        assert_eq!(decode_result(&query(), raw.clone(), "staging").is_ok(), ok);
    }
}

#[test]
fn catalog_server_deadline_and_first_ingestion_are_required_and_consistent() {
    let original = fixtures()["videos"].clone();
    for (pointer, value) in [
        ("/serverTime", json!("2026-11-08T04:00:00.000Z")),
        ("/validUntil", json!("2026-11-09T04:00:00.000Z")),
        (
            "/data/items/0/firstIngestedAt",
            json!("2026-11-02T04:00:00.000Z"),
        ),
        ("/data/items/0/expiresAt", json!("2026-11-08T03:59:59.999Z")),
    ] {
        let mut raw = original.clone();
        *raw.pointer_mut(pointer).unwrap() = value;
        assert!(
            decode_result(&query(), raw, "staging").is_err(),
            "{pointer}"
        );
    }
    for key in ["serverTime", "validUntil"] {
        let mut raw = original.clone();
        raw.as_object_mut().unwrap().remove(key);
        assert!(decode_result(&query(), raw, "staging").is_err());
    }
    let mut empty = original;
    empty["data"]["items"] = json!([]);
    empty["data"]["total"] = json!(0);
    empty["validUntil"] = empty["serverTime"].clone();
    let ResourceData::Videos(page) = decode_result(&query(), empty, "staging").unwrap() else {
        panic!("wrong shape")
    };
    assert_eq!(page.valid_for_ms, 0);
}
#[test]
fn images_and_retry_headers_have_explicit_boundaries() {
    for host in ["i.ytimg.com", "yt3.ggpht.com", "yt3.googleusercontent.com"] {
        assert!(image_url(&Some(format!("https://{host}/image.png"))));
    }
    for url in [
        "http://i.ytimg.com/a",
        "https://i.ytimg.com.evil.test/a",
        "https://user@i.ytimg.com/a",
        "https://i.ytimg.com:8000/a",
        "file:///C:/secret",
    ] {
        assert!(!image_url(&Some(url.into())));
    }
    assert_eq!(
        resource_retry_after("3"),
        Some(std::time::Duration::from_secs(3))
    );
    assert_eq!(
        resource_retry_after("Thu, 01 Jan 1970 00:00:00 GMT"),
        Some(std::time::Duration::ZERO)
    );
    assert_eq!(resource_retry_after("bad"), None);
}
