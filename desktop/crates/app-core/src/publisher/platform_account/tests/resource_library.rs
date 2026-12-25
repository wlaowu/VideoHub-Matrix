use super::*;
use crate::publisher::{
    CatalogQuery, ResourceData, ResourceHttpReply, ResourceHttpRequest, ResourceQuery,
};
use std::sync::atomic::{AtomicBool, Ordering};

fn fixture_data() -> Value {
    serde_json::from_str(
        &fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../contracts/fixtures/resource-library.json"),
        )
        .unwrap(),
    )
    .unwrap()
}
#[derive(Default)]
struct Resources {
    calls: Mutex<Vec<(String, bool)>>,
    fault: Mutex<String>,
    summary_status: Mutex<Option<u16>>,
    started: Mutex<Option<std::sync::mpsc::Sender<()>>>,
    finish: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
}
impl AccountGateway for Resources {
    fn request(
        &self,
        _: &str,
        _: &str,
        _: &str,
        _: &str,
        _: Option<&Value>,
        _: Option<&str>,
    ) -> Result<AccountReply> {
        Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":snapshot("owner",true)}),
        })
    }
    fn resource_get(
        &self,
        r: ResourceHttpRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<ResourceHttpReply> {
        assert!(!stop.load(Ordering::SeqCst));
        self.calls
            .lock()
            .unwrap()
            .push((r.path.into(), r.token.is_some()));
        let fault = self.fault.lock().unwrap().clone();
        if r.path.ends_with("/summary") && fault.starts_with("summary:") {
            return Ok(ResourceHttpReply {
                status: self.summary_status.lock().unwrap().unwrap_or(403),
                body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","code":fault.trim_start_matches("summary:")}),
                request_id: Some("summary-admission-test".into()),
            });
        }
        let (mut body, status) = if r.path == "/capabilities" {
            (
                json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","requestId":"cap-test","data":{"productsVersion":1,"products":["publisher","transcription"],"minimumClientVersion":if fault=="version"{"0.4.2"}else{"0.1.0"},"creditsMode":"not-enabled"}}),
                200,
            )
        } else if r.path.ends_with("/me") {
            assert_eq!(r.token, Some("a".repeat(64).as_str()));
            (
                json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","requestId":"me-test","data":snapshot("owner",fault!="unlicensed")}),
                200,
            )
        } else {
            if let Some(tx) = self.started.lock().unwrap().take() {
                tx.send(()).unwrap();
            }
            if let Some(rx) = self.finish.lock().unwrap().take() {
                rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
            }
            let f = fixture_data();
            if r.path.contains("/catalog/") {
                if fault == "cache-unsupported" {
                    return Ok(ResourceHttpReply {
                        status: 404,
                        body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","code":"ROUTE_NOT_FOUND"}),
                        request_id: None,
                    });
                }
                if fault == "cache-disabled" || fault == "cache-denied" {
                    return Ok(ResourceHttpReply {
                        status: if fault == "cache-disabled" { 503 } else { 403 },
                        body: if fault == "cache-disabled" {
                            json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","code":"RESOURCE_DISABLED"})
                        } else {
                            Value::Null
                        },
                        request_id: None,
                    });
                }
                if fault == "network" {
                    return Err(Error::business("resource_network", "offline"));
                }
                let mut body = f["videos"].clone();
                for (key,value) in json!({"resourceCacheVersion":1,"requestId":"1fbd1bf9-a3ac-4bd0-a5f2-eb29d8609ed6","namespace":format!("v1:{}","a".repeat(64)),"pageVersion":if fault=="cache-change"{"b".repeat(64)}else{"a".repeat(64)},"catalogVersion":"1","freshForMs":60000,"maxStaleAgeMs":300000,"authorizationValidUntil":"2099-01-01T00:00:00.000Z"}).as_object().unwrap() {body[key]=value.clone();}
                if r.path.contains("/check?") {
                    let items = body["data"]["items"].as_array().unwrap().clone();
                    body.as_object_mut().unwrap().remove("data");
                    body["changed"] =
                        json!(fault == "cache-change" || fault == "cache-unavailable");
                    body["unavailableIds"] = if fault == "cache-unavailable" {
                        json!(
                            items
                                .iter()
                                .map(|item| item["id"].clone())
                                .collect::<Vec<_>>()
                        )
                    } else {
                        json!([])
                    };
                    body["visibleItems"] = if fault == "cache-unavailable" {
                        json!([])
                    } else {
                        json!(
                            items
                                .iter()
                                .map(|item| json!({"id":item["id"],"expiresAt":item["expiresAt"]}))
                                .collect::<Vec<_>>()
                        )
                    };
                    if fault == "cache-unavailable" {
                        body["validUntil"] = Value::Null;
                    }
                } else if fault == "cache-unavailable" {
                    body["data"]["items"] = json!([]);
                    body["data"]["total"] = json!(0);
                    body["validUntil"] = Value::Null;
                }
                return Ok(ResourceHttpReply {
                    status: 200,
                    body,
                    request_id: None,
                });
            }
            let key = if r.path.contains("/videos?") {
                "videos"
            } else if r.path.contains("/videos/") {
                "video"
            } else if r.path.contains("/channels?") {
                "channels"
            } else {
                "channel"
            };
            if let Some(status) = fault.strip_prefix("opaque:") {
                (Value::Null, status.parse().unwrap())
            } else if fault == "rate-error" {
                (
                    json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","code":"PROXY_RATE_LIMITED"}),
                    429,
                )
            } else if fault.starts_with("error:") {
                (
                    json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","requestId":"error-test","code":fault.trim_start_matches("error:")}),
                    401,
                )
            } else {
                (f[key].clone(), 200)
            }
        };
        if matches!(fault.as_str(), "profile" | "production") {
            body["profile"] = json!("production");
        }
        if fault == "expires-in-flight" && r.path.contains("/videos?") {
            body["serverTime"] = json!("2026-11-08T03:59:59.999Z");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if fault == "wrong-owner" && r.path.ends_with("/me") {
            body["data"]["account"]["id"] = json!("another");
        }
        Ok(ResourceHttpReply {
            status,
            body,
            request_id: Some("gateway-test".into()),
        })
    }
}
fn signed() -> (
    tempfile::TempDir,
    Arc<DesktopAccount>,
    Arc<Resources>,
    String,
) {
    let dir = tempfile::tempdir().unwrap();
    let gateway = Arc::new(Resources::default());
    let account = Arc::new(
        DesktopAccount::open(
            dir.path(),
            Arc::new(MemorySecrets::default()),
            gateway.clone(),
        )
        .unwrap(),
    );
    account.configure("https://127.0.0.1", "").unwrap();
    let scope = account
        .login("person@example.test", "synthetic")
        .unwrap()
        .session_scope
        .unwrap();
    (dir, account, gateway, scope)
}
#[test]
fn promoted_domain_accepts_only_the_pinned_production_catalogue() {
    let root = tempfile::tempdir().unwrap();
    let gateway = Arc::new(Resources::default());
    let account = DesktopAccount::open(
        root.path(),
        Arc::new(MemorySecrets::default()),
        gateway.clone(),
    )
    .unwrap();
    let scope = account
        .login("person@example.test", "synthetic")
        .unwrap()
        .session_scope
        .unwrap();
    // Even a well-formed stale environment must not trigger automatic fallback.
    assert_eq!(
        account
            .resource_query(&new_id(), &scope, query(), "0.1.13")
            .unwrap_err()
            .code,
        "resource_protocol"
    );
    *gateway.fault.lock().unwrap() = "production".into();
    let page = account
        .resource_query(&new_id(), &scope, query(), "0.1.13")
        .unwrap();
    assert!(matches!(page.result, ResourceData::Videos(ref data) if !data.items.is_empty()));
}
fn query() -> ResourceQuery {
    ResourceQuery::Videos {
        filters: CatalogQuery::default(),
    }
}
#[test]
fn summary_legacy_admission_cannot_revoke_a_separately_authorized_catalogue() {
    for status in [401, 403] {
        let (_dir, a, g, scope) = signed();
        *g.fault.lock().unwrap() = "summary:DEBUG_ACCESS_REQUIRED".into();
        *g.summary_status.lock().unwrap() = Some(status);
        let error = a
            .resource_query(
                &uuid::Uuid::new_v4().to_string(),
                &scope,
                ResourceQuery::Summary,
                "0.1.0",
            )
            .unwrap_err();
        assert_eq!(error.http_status, Some(status));
        assert_eq!(error.code, "resource_summary_unsupported");
        assert!(
            error
                .diagnostic
                .unwrap()
                .contains(&format!("status={status}"))
        );
        let page = a
            .resource_query(&uuid::Uuid::new_v4().to_string(), &scope, query(), "0.1.0")
            .unwrap();
        assert!(matches!(page.result, ResourceData::Videos(ref data) if !data.items.is_empty()));
    }
}
#[test]
fn summary_business_denials_preserve_the_original_authorization_protection() {
    for status in [401, 403] {
        for (wire, expected) in [
            ("SESSION_EXPIRED", "resource_session"),
            ("PRODUCT_ACCESS_REQUIRED", "resource_access"),
            ("RESOURCE_DISABLED", "resource_unavailable_denied"),
            ("UNRECOGNIZED_DENIAL", "resource_denied"),
        ] {
            let (_dir, a, g, scope) = signed();
            *g.fault.lock().unwrap() = format!("summary:{wire}");
            *g.summary_status.lock().unwrap() = Some(status);
            let error = a
                .resource_query(
                    &uuid::Uuid::new_v4().to_string(),
                    &scope,
                    ResourceQuery::Summary,
                    "0.1.0",
                )
                .unwrap_err();
            assert_eq!(error.code, expected);
            assert_eq!(error.http_status, Some(status));
        }
    }
}
#[test]
fn opaque_resource_denials_clear_the_view_without_revoking_the_software_session() {
    for status in [401, 403] {
        let (_dir, a, g, scope) = signed();
        *g.fault.lock().unwrap() = format!("opaque:{status}");
        let e = a
            .resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err();
        assert_eq!(e.code, "resource_denied");
        assert_eq!(e.http_status, Some(status));
        let diagnostic = e.diagnostic.unwrap();
        assert!(diagnostic.contains("route=/products/publisher/resource-library/videos"));
        assert!(diagnostic.contains("gateway_id=gateway-test"));
        assert!(diagnostic.contains("service_id=unknown"));
        assert!(diagnostic.contains("elapsed_ms="));
        assert!(!diagnostic.contains(&"a".repeat(64)));
        let state = a.lock().unwrap();
        assert!(state.record.as_ref().unwrap().snapshot.access.can_start);
        drop(state);
        *g.fault.lock().unwrap() = String::new();
        a.resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap();
    }
}
#[test]
fn resource_protocol_failure_has_safe_request_context() {
    let (_dir, a, g, scope) = signed();
    *g.fault.lock().unwrap() = "profile".into();
    let e = a
        .resource_query(&new_id(), &scope, query(), "0.1.0")
        .unwrap_err();
    assert_eq!(e.code, "resource_protocol");
    let diagnostic = e.diagnostic.unwrap();
    assert!(diagnostic.contains("route=/capabilities"));
    assert!(diagnostic.contains("status=200"));
    assert!(diagnostic.contains("gateway_id=gateway-test"));
}
#[test]
fn opaque_resource_rate_limit_keeps_http_status_and_gateway_correlation() {
    for fault in ["opaque:429", "rate-error"] {
        let (_dir, a, g, scope) = signed();
        *g.fault.lock().unwrap() = fault.into();
        let e = a
            .resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err();
        assert_eq!(e.code, "resource_rate_limited");
        assert_eq!(e.http_status, Some(429));
        let diagnostic = e.diagnostic.unwrap();
        assert!(diagnostic.contains("gateway_id=gateway-test"));
        assert!(diagnostic.contains("status=429"));
    }
}
#[test]
fn resource_authority_and_all_read_shapes_use_software_session_only() {
    let (_dir, a, g, scope) = signed();
    for q in [
        query(),
        ResourceQuery::Video {
            id: "AAAAAAAAAAA".into(),
        },
        ResourceQuery::Channels {
            page: 1,
            q: String::new(),
        },
        ResourceQuery::Channel {
            id: "UCAAAAAAAAAAAAAAAAAAAAAA".into(),
        },
    ] {
        let r = a.resource_query(&new_id(), &scope, q, "0.1.0").unwrap();
        assert_eq!(r.scope, scope);
        if let ResourceData::Videos(page) = r.result {
            assert_eq!(
                page.items[0].view_count.as_deref(),
                Some("12345678901234567890")
            );
        }
    }
    let calls = g.calls.lock().unwrap();
    assert_eq!(calls.len(), 12);
    for c in calls.chunks(3) {
        assert_eq!(c[0], ("/capabilities".into(), false));
        assert!(c[1].1 && c[2].1);
    }
    assert!(calls[2].0.ends_with("page=1&pageSize=20&q=&sort=listed"));
}
#[test]
fn resource_environment_version_and_permission_fail_before_catalog() {
    for (fault, code) in [
        ("profile", "resource_protocol"),
        ("version", "resource_version"),
        ("unlicensed", "resource_access"),
        ("wrong-owner", "resource_protocol"),
    ] {
        let (_dir, a, g, scope) = signed();
        *g.fault.lock().unwrap() = fault.into();
        assert_eq!(
            a.resource_query(&new_id(), &scope, query(), "0.1.0")
                .unwrap_err()
                .code,
            code
        );
        assert!(
            !g.calls
                .lock()
                .unwrap()
                .iter()
                .any(|(p, _)| p.contains("resource-library"))
        );
    }
}
#[test]
fn resource_scope_rejects_wrong_and_relogged_sessions_without_network() {
    let (_dir, a, g, scope) = signed();
    assert_eq!(
        a.resource_query(&new_id(), "other", query(), "0.1.0")
            .unwrap_err()
            .code,
        "resource_scope"
    );
    a.lock()
        .unwrap()
        .record
        .as_mut()
        .unwrap()
        .snapshot
        .session
        .id = "session-2".into();
    assert_eq!(
        a.resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err()
            .code,
        "resource_scope"
    );
    assert!(g.calls.lock().unwrap().is_empty());
}
#[test]
fn resource_late_response_is_discarded_and_account_lock_is_not_held() {
    let (_dir, a, g, scope) = signed();
    let (tx, rx) = std::sync::mpsc::channel();
    let (end_tx, end_rx) = std::sync::mpsc::channel();
    *g.started.lock().unwrap() = Some(tx);
    *g.finish.lock().unwrap() = Some(end_rx);
    let account = a.clone();
    let worker =
        std::thread::spawn(move || account.resource_query(&new_id(), &scope, query(), "0.1.0"));
    rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    // This lock would deadlock the test if the network owned the authority mutex.
    a.lock()
        .unwrap()
        .record
        .as_mut()
        .unwrap()
        .snapshot
        .session
        .id = "new-session".into();
    end_tx.send(()).unwrap();
    assert_eq!(worker.join().unwrap().unwrap_err().code, "resource_scope");
}
#[test]
fn debug_route_error_does_not_destroy_login_but_expired_session_hides_it() {
    for (fault, expected, logged) in [
        ("DEBUG_ACCESS_REQUIRED", "resource_unavailable_denied", true),
        ("SESSION_EXPIRED", "resource_session", false),
        ("PRODUCT_ACCESS_REQUIRED", "resource_access", true),
    ] {
        let (_dir, a, g, scope) = signed();
        *g.fault.lock().unwrap() = format!("error:{fault}");
        let e = a
            .resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err();
        assert_eq!(e.code, expected);
        assert_eq!(a.status().unwrap().logged_in, logged);
        assert!(!e.diagnostic.unwrap().contains(&"a".repeat(64)));
    }
}
#[test]
fn source_open_rechecks_session_at_commit() {
    let (_dir, a, _g, scope) = signed();
    a.resource_query(&new_id(), &scope, query(), "0.1.0")
        .unwrap();
    a.lock().unwrap().record = None;
    let called = AtomicBool::new(false);
    assert!(
        a.with_resource_source(&scope, || {
            called.store(true, Ordering::SeqCst);
            Ok(())
        })
        .is_err()
    );
    assert!(!called.load(Ordering::SeqCst));
}

#[test]
fn resource_identical_server_session_after_relogin_has_a_new_local_generation() {
    let (_dir, a, _g, scope) = signed();
    a.logout().unwrap();
    let next = a
        .login("person@example.test", "synthetic")
        .unwrap()
        .session_scope
        .unwrap();
    assert_ne!(scope, next);
    assert_eq!(
        a.resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err()
            .code,
        "resource_scope"
    );
}
#[test]
fn resource_source_is_canonical_and_cancellation_prevents_commit() {
    let (_dir, a, _g, scope) = signed();
    let q = ResourceQuery::Video {
        id: "AAAAAAAAAAA".into(),
    };
    let id = new_id();
    a.resource_cancel(&id).unwrap();
    assert_eq!(
        a.resource_open_source(&id, &scope, q.clone(), "0.1.0", |_| panic!("must not open"))
            .unwrap_err()
            .code,
        "resource_cancelled"
    );
    a.resource_open_source(&new_id(), &scope, q, "0.1.0", |url| {
        assert_eq!(url, "https://www.youtube.com/watch?v=AAAAAAAAAAA");
        Ok(())
    })
    .unwrap();
    a.lock().unwrap().preferences.resource_profile = "production".into();
    assert_eq!(
        a.resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err()
            .code,
        "resource_scope"
    );
}
#[test]
fn expired_in_flight_catalog_cannot_be_returned_or_open_a_source() {
    let (_dir, a, g, scope) = signed();
    *g.fault.lock().unwrap() = "expires-in-flight".into();
    assert_eq!(
        a.resource_query(&new_id(), &scope, query(), "0.1.0")
            .unwrap_err()
            .code,
        "resource_expired"
    );
    assert_eq!(
        a.resource_open_source(
            &new_id(),
            &scope,
            ResourceQuery::Video {
                id: "AAAAAAAAAAA".into()
            },
            "0.1.0",
            |_| panic!("expired source must not open")
        )
        .unwrap_err()
        .code,
        "resource_expired"
    );
}

fn cached(
    a: &DesktopAccount,
    scope: &str,
    action: crate::publisher::CacheAction,
) -> Result<crate::publisher::ResourceResult> {
    a.resource_cached_query(
        &new_id(),
        scope,
        query(),
        crate::publisher::ResourceCacheOptions {
            theater: Default::default(),
            action,
            detail_id: None,
        },
        "0.1.0",
    )
}
#[test]
fn catalog_cache_keeps_content_version_until_adopted_and_reduces_requests() {
    use crate::publisher::CacheAction::*;
    let (_dir, a, g, scope) = signed();
    let first = cached(&a, &scope, Load).unwrap();
    assert!(
        matches!(first.result,ResourceData::Videos(ref page) if page.cache.as_ref().unwrap().supported)
    );
    assert_eq!(g.calls.lock().unwrap().len(), 3);
    cached(&a, &scope, Load).unwrap();
    assert_eq!(g.calls.lock().unwrap().len(), 3);
    *g.fault.lock().unwrap() = "cache-change".into();
    let update = cached(&a, &scope, Check).unwrap();
    assert!(
        matches!(update.result,ResourceData::Videos(ref page) if page.cache.as_ref().unwrap().update_available)
    );
    assert_eq!(g.calls.lock().unwrap().len(), 4);
    let applied = cached(&a, &scope, Reload).unwrap();
    assert!(
        matches!(applied.result,ResourceData::Videos(ref page) if !page.cache.as_ref().unwrap().update_available)
    );
    assert_eq!(g.calls.lock().unwrap().len(), 5);
}
#[test]
fn catalog_cache_network_failure_does_not_renew_and_unavailable_reloads_real_total() {
    use crate::publisher::CacheAction::*;
    let (_dir, a, g, scope) = signed();
    let first = cached(&a, &scope, Load).unwrap();
    *g.fault.lock().unwrap() = "network".into();
    let stale = cached(&a, &scope, Check).unwrap();
    let ResourceData::Videos(first) = first.result else {
        panic!()
    };
    let ResourceData::Videos(stale) = stale.result else {
        panic!()
    };
    assert!(stale.valid_for_ms <= first.valid_for_ms);
    assert!(stale.cache.unwrap().stale);
    std::thread::sleep(std::time::Duration::from_millis(15010));
    *g.fault.lock().unwrap() = "cache-unavailable".into();
    let result = cached(&a, &scope, Check).unwrap();
    let ResourceData::Videos(page) = result.result else {
        panic!()
    };
    assert_eq!(page.total, first.total);
    assert!(page.items.is_empty());
    assert!(!page.cache.unwrap().unavailable_ids.is_empty());
    let result = cached(&a, &scope, Reload).unwrap();
    assert!(
        matches!(result.result,ResourceData::Videos(ref page) if page.total==0 && page.items.is_empty())
    );
}
#[test]
fn catalog_cache_restart_needs_online_check_before_disk_can_be_displayed() {
    use crate::publisher::CacheAction::*;
    let (dir, a, g, scope) = signed();
    let root = dir.path().join("cache");
    a.configure_resource_cache(&root).unwrap();
    cached(&a, &scope, Load).unwrap();
    assert!(root.join("resource-library/v1/catalog.sqlite").is_file());
    a.configure_resource_cache(&root).unwrap();
    *g.fault.lock().unwrap() = "network".into();
    assert_eq!(
        cached(&a, &scope, Load).unwrap_err().code,
        "resource_expired"
    );
    std::thread::sleep(std::time::Duration::from_millis(15010));
    *g.fault.lock().unwrap() = String::new();
    cached(&a, &scope, Load).unwrap();
    assert!(
        g.calls
            .lock()
            .unwrap()
            .iter()
            .any(|(path, _)| path.contains("/catalog/check?"))
    );
}

#[test]
fn catalog_cache_old_platform_fallback_is_explicit_and_terminal_denials_discard_leases() {
    use crate::publisher::CacheAction::*;
    let (_dir, a, g, scope) = signed();
    *g.fault.lock().unwrap() = "cache-unsupported".into();
    let legacy = cached(&a, &scope, Load).unwrap();
    assert!(
        matches!(legacy.result,ResourceData::Videos(ref page) if !page.cache.as_ref().unwrap().supported)
    );
    for failure in ["cache-disabled", "cache-denied"] {
        let (_dir, a, g, scope) = signed();
        cached(&a, &scope, Load).unwrap();
        *g.fault.lock().unwrap() = failure.into();
        assert!(cached(&a, &scope, Check).is_err());
        *g.fault.lock().unwrap() = "network".into();
        assert!(cached(&a, &scope, Load).is_err());
    }
}
