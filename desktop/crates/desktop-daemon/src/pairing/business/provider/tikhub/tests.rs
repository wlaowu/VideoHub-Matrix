use super::*;
use videohub_matrix_core::collection::Page;

fn sample(endpoint: &str) -> Intent {
    let mut intent = json!({"version":1,"scope":"discovery","batchId":"b","policyVersion":"p",
   "endpoint":endpoint,"requestId":"req","params":{"platform":"douyin","secUserId":"owner_a"},"position":{"cursor":"0"}});
    match endpoint {
        "mock.discovery.page" => {
            intent["params"] = json!({"platform":"douyin","query":"短剧"});
            intent["position"] = json!({"page":"1","offset":"0","search_id":"","backtrace":""});
        }
        "mock.catalog.page" => {
            intent["scope"] = json!("assigned");
            intent["assignmentId"] = json!("a");
            intent["params"]["creatorUid"] = json!("0000123")
        }
        _ => {}
    }
    Intent::parse(&intent).unwrap()
}

#[test]
fn fixed_https_reads_only_no_outgoing_request() {
    let client = Client::new();
    let mut search = sample("mock.discovery.page");
    let q = build(&client, &search).unwrap().build().unwrap();
    assert_eq!(q.method(), "POST");
    assert_eq!(
        q.url().as_str(),
        "https://api.tikhub.io/api/v1/douyin/search/fetch_video_search_v5"
    );
    let params: Value = serde_json::from_slice(q.body().unwrap().as_bytes().unwrap()).unwrap();
    assert_eq!(
        params,
        json!({"keyword":"短剧","page":1,"offset":0,"search_id":"","backtrace":""})
    );
    for bad in ["HOT:1002", "SIMILAR:010"] {
        search.params["query"] = json!(bad);
        assert!(build(&client, &search).is_err());
    }
    let p = sample("mock.creator.profile");
    let get = build(&client, &p).unwrap().build().unwrap();
    assert_eq!(get.method(), "GET");
    assert_eq!(
        get.url().as_str(),
        "https://api.tikhub.io/api/v1/douyin/web/handler_user_profile?sec_user_id=owner_a"
    );
    let c = sample("mock.catalog.page");
    let get = build(&client, &c).unwrap().build().unwrap();
    assert_eq!(get.method(), "GET");
    assert_eq!(
        get.url().as_str(),
        "https://api.tikhub.io/api/v1/douyin/app/v3/fetch_user_post_videos?sec_user_id=owner_a&max_cursor=0&count=20&sort_type=0&channel=normal"
    );
}

#[test]
fn profile_never_rounds_integer_and_rejects_ambiguous_identity() {
    let intent = sample("mock.creator.profile");
    let raw = r#"{"code":200,"request_id":"up","data":{"status_code":0,"user":{"uid":123456789012345678901234567890,"sec_uid":"owner_a","nickname":" 测试 "}}}"#;
    let page = normalize(raw.as_bytes(), &intent).unwrap();
    assert_eq!(
        page["items"][0]["creatorUid"],
        "123456789012345678901234567890"
    );
    assert_eq!(page["items"][0]["displayName"], " 测试 ");
    for bad in [
        raw.replace("owner_a", "owner_b"),
        raw.replace("\"uid\":", "\"uid\":\"0001\",\"uid\":"),
        raw.replace("123456789012345678901234567890", "1e6"),
        raw.replace("nickname", "name"),
        raw.replace("测试", "\u{85}\u{feff}"),
        raw.replace("200", "403"),
    ] {
        assert!(normalize(bad.as_bytes(), &intent).is_err());
    }
}

#[test]
fn pages_check_ownership_and_keep_opaque_position() {
    let i = sample("mock.catalog.page");
    let work = json!({"aweme_id":"00077","author":{"uid":"0000123","sec_uid":"owner_a"},"duration":1001,"desc":"作品","create_time":1609459200});
    let mut raw = json!({"code":200,"request_id":"up","data":{"status_code":0,"has_more":0,"max_cursor":879,"aweme_list":[work]}});
    let data = normalize(&serde_json::to_vec(&raw).unwrap(), &i).unwrap();
    assert_eq!(data["items"][0]["publishedAt"], "2021-01-01T00:00:00.000Z");
    let (p, evidence) = Page::from_provider(&data, &i).unwrap();
    assert!(p.next().is_none());
    assert_eq!(evidence, Some(json!({"cursor":"879"})));
    raw["data"]["aweme_list"][0]["author"]["uid"] = json!("123");
    let held = normalize(&serde_json::to_vec(&raw).unwrap(), &i).unwrap();
    assert!(held["items"][0].get("workId").is_none());
    assert!(held["items"][0].get("sourceDigest").is_some());
    assert!(Page::from_provider(&held, &i).is_err());
    let i = sample("mock.discovery.page");
    let hit = json!({"aweme_info":work});
    let mut raw = json!({"code":200,"request_id":"up","data":{"status_code":0,"has_more":1,"pagination":{"offset":10,"search_id":"0foo","backtrace":"00a"},"data":[hit,hit]}});
    let data = normalize(&serde_json::to_vec(&raw).unwrap(), &i).unwrap();
    assert_eq!(data["items"].as_array().unwrap().len(), 1);
    assert_eq!(data["nextPosition"]["page"], 2);
    raw["data"]["pagination"] = Value::Null;
    assert!(normalize(&serde_json::to_vec(&raw).unwrap(), &i).is_err());
}
mod stations;

#[test]
fn cache_hint_on_empty_response_blocks_missing_proof_without_leaking_url() {
    let intent = sample("mock.catalog.page");
    let upstream = json!({"code":200,"request_id":"example","cache_url":"https://invalid.example/redacted", "data":{"status_code":0,"has_more":1,"max_cursor":5,"aweme_list":[]}});
    let normalized = normalize(upstream.to_string().as_bytes(), &intent).unwrap();
    assert_eq!(normalized["cachePresent"], true);
    assert!(!normalized.to_string().contains("redacted"));
}

#[test]
fn v5_preserves_distinct_work_leads_but_reports_one_creator() {
    let i = sample("mock.discovery.page");
    let hit = |id: &str| json!({"aweme_info":{"aweme_id":id,"author":{"uid":"0000123","sec_uid":"owner_a"}}});
    let response = json!({"code":200,"request_id":"hit-1","data":{"status_code":0,"has_more":1,"pagination":{"offset":"0010","search_id":"0foo","backtrace":"00a"},"data":[hit("00077"),hit("00078"),hit("00077")]}});
    let page = normalize(response.to_string().as_bytes(), &i).unwrap();
    assert_eq!(
        page["items"],
        json!([{"platform":"douyin","source":"SEARCH","creatorUid":"0000123"}])
    );
    assert_eq!(page["nextPosition"]["offset"], "0010");
    assert_eq!(
        page["localLeads"],
        json!([{"uid":"0000123","secUserId":"owner_a","workId":"00077"},{"uid":"0000123","secUserId":"owner_a","workId":"00078"}])
    );
}
#[test]
fn native_cursor_and_catalog_classification_are_not_guessed_from_default_paid_fields() {
    let mut i = sample("mock.discovery.page");
    i.position = Position::V5 {
        page: 2,
        offset: "00010".into(),
        search_id: "a".into(),
        backtrace: "b".into(),
    };
    let r = build(&Client::new(), &i).unwrap().build().unwrap();
    let value: Value = serde_json::from_slice(r.body().unwrap().as_bytes().unwrap()).unwrap();
    assert_eq!(
        value,
        json!({"offset":"00010","search_id":"a","backtrace":"b","keyword":"短剧","page":2})
    );
    let post = |id: &str| json!({"aweme_id":id,"author":{"uid":"0000123","sec_uid":"owner_a"},"duration":1011,"desc":"新剧 第18集","create_time":1609459200,"series_paid_info":{}});
    let mut raw = json!({"code":200,"request_id":"r","data":{"status_code":0,"has_more":0,"max_cursor":0,"aweme_list":[post("1"),post("2"),post("3")]}});
    raw["data"]["aweme_list"][0]["series_info"] = json!({"series_id":"55"});
    raw["data"]["aweme_list"][1]["mix_info"] = json!({"mix_id":"03"});
    raw["data"]["aweme_list"][2]["series_info"] = json!({"series_id":55});
    raw["data"]["aweme_list"][2]["mix_info"] = json!({"mix_id":"03"});
    let i = sample("mock.catalog.page");
    let page = normalize(raw.to_string().as_bytes(), &i).unwrap();
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["items"][0]["episode"], 18);
    assert_eq!(page["items"][0]["mixId"], "03");
    assert_eq!(page["localTypes"][0]["kind"], "PLATFORM");
    assert_eq!(page["localTypes"][2]["kind"], "REVIEW");
    raw["data"]["aweme_list"].as_array_mut().unwrap().remove(1);
    assert!(normalize(raw.to_string().as_bytes(), &i).is_err());
}
#[test]
fn text_account_number_and_name_are_local_clues_only() {
    let i = sample("mock.discovery.page");
    let raw = json!({"code":200,"request_id":"h","data":{"status_code":0,"has_more":0,"data":[{"aweme_info":{"aweme_id":"00023","author":{"uid":"0005","sec_uid":"a5","unique_id":"0009","nickname":"小剧"}}}]}});
    let page = normalize(raw.to_string().as_bytes(), &i).unwrap();
    assert_eq!(page["localLeads"][0]["account"], "0009");
    assert_eq!(page["localLeads"][0]["name"], "小剧");
    let (matrix, _) = Page::paired_provider(&page, &i).unwrap();
    assert!(!json!(matrix).to_string().contains("0009"));
}

#[test]
fn scope18_keeps_valid_rows_and_original_positions_for_invalid_identities() {
    let i = sample("mock.catalog.page");
    let raw = r#"{"code":200,"request_id":"r","data":{"status_code":0,"has_more":0,"max_cursor":0,"aweme_list":[{"aweme_id":"00077","author":{"uid":"0000123","sec_uid":"owner_a"}},{"author":{"uid":"0000123","sec_uid":"owner_a"},"url":"do-not-forward"},{"aweme_id":"24","aweme_id":"25","author":{"uid":"0000123","sec_uid":"owner_a"}},{"aweme_id":"0098","author":{"uid":"123","sec_uid":"owner_a"}}]}}"#;
    let page = normalize(raw.as_bytes(), &i).unwrap();
    assert_eq!(page["items"].as_array().unwrap().len(), 4);
    assert_eq!(page["items"][0]["workId"], "00077");
    assert_eq!(page["items"][0].get("title"), Some(&Value::Null));
    for idx in 1..4 {
        let evidence = &page["items"][idx];
        assert_eq!(evidence.as_object().unwrap().len(), 1);
        assert!(
            evidence["sourceDigest"]
                .as_str()
                .unwrap()
                .starts_with("sha256:")
        );
    }
    assert!(!page.to_string().contains("do-not-forward"));
    assert!(Page::paired_provider(&page, &i).is_ok());
}
