use super::*;

#[derive(Default)]
struct CountedResources(std::sync::atomic::AtomicU64);
struct VolatileSession(std::sync::Mutex<Vec<u8>>);

#[derive(Default)]
struct SummaryAdmissionProbe(std::sync::Mutex<Option<Value>>);
impl AccountGateway for SummaryAdmissionProbe {
    fn request(
        &self,
        origin: &str,
        proxy: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
    ) -> Result<AccountReply> {
        assert_eq!(
            method, "GET",
            "the diagnostic must not mutate the normal account"
        );
        PlatformHttp.request(origin, proxy, method, path, body, token)
    }
    fn resource_get(
        &self,
        request: videobuddy_youtube_core::publisher::ResourceHttpRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<videobuddy_youtube_core::publisher::ResourceHttpReply> {
        let summary = request.path == "/products/publisher/resource-library/summary";
        let authenticated = request.token.is_some();
        let reply = PlatformHttp.resource_get(request, stop)?;
        if summary {
            let safe_code = |value: &Value| {
                value
                    .as_str()
                    .filter(|text| {
                        text.len() <= 80
                            && text
                                .bytes()
                                .all(|c| c.is_ascii_uppercase() || c == b'_' || c.is_ascii_digit())
                    })
                    .map(str::to_owned)
            };
            *self.0.lock().unwrap() = Some(serde_json::json!({
                "status": reply.status,
                "authenticated": authenticated,
                "code": safe_code(&reply.body["code"]),
                "error": safe_code(&reply.body["error"]),
                "protocolVersion": reply.body["protocolVersion"].as_u64(),
                "productsVersion": reply.body["productsVersion"].as_u64(),
                "stagingProfile": reply.body["profile"] == "staging",
                "detailPresent": reply.body.get("detail").is_some(),
            }));
        }
        Ok(reply)
    }
}

#[test]
#[ignore = "explicit read-only opt-in to the current local desktop session; GET APIs only"]
fn local_desktop_summary_admission_preserves_catalog_readonly() {
    use std::sync::Arc;
    use videobuddy_youtube_core::publisher::{
        CatalogQuery, DesktopAccount, ResourceData, ResourceQuery, SecretStorage,
    };
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_LOCAL_RESOURCE_REUSE_DESKTOP_SESSION").as_deref(),
        Ok("1"),
        "read-only desktop session opt-in is required"
    );
    let desktop = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap())
        .join("com.example.VideoBuddy-YouTube/publisher");
    crate::native::secure::reject_link(&desktop).unwrap();
    let preferences = desktop.join("account-preferences.json");
    crate::native::secure::reject_link(&preferences).unwrap();
    let bytes = std::fs::read(&preferences).unwrap();
    let value: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(value["origin"], "https://127.0.0.1");
    assert_eq!(value["resource_profile"], "staging");
    let source = crate::native::secure::DpapiVault::new(
        desktop.join("accounts-secure"),
        "VideoPublisherDesktop.PlatformAccount.v1",
    );
    let session = source.read().unwrap();
    let temporary = tempfile::tempdir().unwrap();
    std::fs::write(temporary.path().join("account-preferences.json"), &bytes).unwrap();
    let gateway = Arc::new(SummaryAdmissionProbe::default());
    let account = DesktopAccount::open(
        temporary.path(),
        Arc::new(VolatileSession(std::sync::Mutex::new(session.clone()))),
        gateway.clone(),
    )
    .unwrap();
    // This GET validates the saved session. Any updated snapshot stays in the memory vault.
    let scope = account
        .refresh()
        .map_err(|error| error.code)
        .expect("read-only software session verification")
        .session_scope
        .expect("verified software session");
    let catalogue = || {
        account.resource_query(
            &uuid_request(),
            &scope,
            ResourceQuery::Videos {
                filters: CatalogQuery::default(),
            },
            "0.1.0",
        )
    };
    fn uuid_request() -> String {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQUENCE: AtomicU64 = AtomicU64::new(1);
        format!(
            "00000000-0000-4000-8000-{:012x}",
            SEQUENCE.fetch_add(1, Ordering::SeqCst)
        )
    }
    let before = catalogue()
        .map_err(|error| error.code)
        .expect("ordinary catalogue read");
    let ResourceData::Videos(before) = before.result else {
        panic!("catalogue shape")
    };
    let summary = account.resource_query(&uuid_request(), &scope, ResourceQuery::Summary, "0.1.0");
    let summary_error = summary.as_ref().err();
    let compatible = match &summary {
        Ok(value) => matches!(value.result, ResourceData::Summary(_)),
        Err(error) => error.code == "resource_summary_unsupported",
    };
    let after = catalogue()
        .map_err(|error| error.code)
        .expect("catalogue after summary");
    let ResourceData::Videos(after) = after.result else {
        panic!("catalogue shape")
    };
    assert!(
        source.read().unwrap() == session,
        "normal credentials must stay unchanged"
    );
    assert!(
        std::fs::read(&preferences).unwrap() == bytes,
        "normal preferences must stay unchanged"
    );
    println!(
        "SUMMARY_ADMISSION_RESULT {}",
        serde_json::json!({
            "beforeCount": before.items.len(), "beforeTotal": before.total,
            "afterCount": after.items.len(), "afterTotal": after.total,
            "summary": *gateway.0.lock().unwrap(),
            "summaryError": summary_error.map(|error| &error.code),
            "compatible": compatible, "normalSessionUnchanged": true,
        })
    );
    assert!(
        compatible,
        "optional summary admission must preserve an authorized catalogue"
    );
}

impl videobuddy_youtube_core::publisher::SecretStorage for VolatileSession {
    fn read(&self) -> videobuddy_youtube_core::publisher::Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &[u8]) -> videobuddy_youtube_core::publisher::Result<()> {
        *self.0.lock().unwrap() = value.to_vec();
        Ok(())
    }
}
impl videobuddy_youtube_core::publisher::AccountGateway for CountedResources {
    fn request(
        &self,
        origin: &str,
        proxy: &str,
        method: &str,
        path: &str,
        body: Option<&serde_json::Value>,
        token: Option<&str>,
    ) -> videobuddy_youtube_core::publisher::Result<videobuddy_youtube_core::publisher::AccountReply>
    {
        PlatformHttp.request(origin, proxy, method, path, body, token)
    }
    fn resource_get(
        &self,
        request: videobuddy_youtube_core::publisher::ResourceHttpRequest<'_>,
        stop: &std::sync::atomic::AtomicBool,
    ) -> videobuddy_youtube_core::publisher::Result<
        videobuddy_youtube_core::publisher::ResourceHttpReply,
    > {
        self.0.fetch_add(1, Ordering::SeqCst);
        PlatformHttp.resource_get(request, stop)
    }
}

#[test]
#[ignore = "requires explicit local credentials or read-only desktop session opt-in; reads public APIs only"]
fn local_wsl_provisioned_publisher_reads_legacy_resource_routes() {
    use std::sync::Arc;
    use videobuddy_youtube_core::publisher::{
        CatalogQuery, DesktopAccount, ResourceData, ResourceQuery, SecretStorage,
    };

    let reuse_desktop =
        std::env::var("VIDEO_PUBLISHER_LOCAL_RESOURCE_REUSE_DESKTOP_SESSION").as_deref() == Ok("1");
    let directory = tempfile::tempdir().unwrap();
    let vault: Arc<dyn SecretStorage> = if reuse_desktop {
        let desktop = std::path::PathBuf::from(
            std::env::var_os("LOCALAPPDATA").expect("Windows local app data"),
        )
        .join("com.example.VideoBuddy-YouTube/publisher");
        crate::native::secure::reject_link(&desktop).unwrap();
        let preferences = desktop.join("account-preferences.json");
        crate::native::secure::reject_link(&preferences).unwrap();
        let bytes = std::fs::read(preferences).unwrap();
        let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(value["origin"], "https://127.0.0.1");
        assert_eq!(value["resource_profile"], "staging");
        std::fs::write(directory.path().join("account-preferences.json"), bytes).unwrap();
        let source = crate::native::secure::DpapiVault::new(
            desktop.join("accounts-secure"),
            "VideoPublisherDesktop.PlatformAccount.v1",
        );
        // The source is read once. Refreshes write to this memory overlay only.
        // This mode never logs in, logs out or changes the normal application's vault.
        Arc::new(VolatileSession(std::sync::Mutex::new(
            source.read().unwrap(),
        )))
    } else {
        Arc::new(crate::native::secure::DpapiVault::new(
            directory.path().join("vault"),
            "local-resource-verification-v1",
        ))
    };
    let gateway = Arc::new(CountedResources::default());
    let account = DesktopAccount::open(directory.path(), vault.clone(), gateway.clone()).unwrap();
    if !reuse_desktop {
        account.configure("https://127.0.0.1", "").unwrap();
    }
    let outcome = (|| -> std::result::Result<serde_json::Value, String> {
        let logged = if reuse_desktop {
            account.refresh().map_err(|e| e.code)?
        } else {
            let email = std::env::var("VIDEO_PUBLISHER_LOCAL_RESOURCE_TEST_EMAIL")
                .expect("dedicated local test email");
            let password = std::env::var("VIDEO_PUBLISHER_LOCAL_RESOURCE_TEST_PASSWORD")
                .expect("dedicated local test password");
            account.login(&email, &password).map_err(|e| e.code)?
        };
        if !logged
            .access
            .is_some_and(|a| a.can_start && !a.operator_exempt)
        {
            return Err("ordinary publisher access required".into());
        }
        // Reopen the isolated account store without acquiring another device session.
        let reopened = DesktopAccount::open(directory.path(), vault.clone(), gateway.clone())
            .map_err(|e| e.code)?;
        let scope = reopened
            .refresh()
            .map_err(|e| e.code)?
            .session_scope
            .ok_or("reopened session scope missing")?;
        let sequence = std::sync::atomic::AtomicU64::new(1);
        let query = |query| {
            let request = format!(
                "00000000-0000-4000-8000-{:012x}",
                sequence.fetch_add(1, Ordering::SeqCst)
            );
            reopened
                .resource_query(&request, &scope, query, "0.1.0")
                .map(|reply| reply.result)
                .map_err(|e| e.code)
        };
        let ResourceData::Channels(channels) = query(ResourceQuery::Channels {
            page: 1,
            q: String::new(),
        })?
        else {
            return Err("unexpected channel response".into());
        };
        let channel = channels.items.first().ok_or("visible channel required")?;
        let ResourceData::Channel(detail) = query(ResourceQuery::Channel {
            id: channel.id.clone(),
        })?
        else {
            return Err("unexpected channel detail".into());
        };
        if detail.items.len() != 1 || detail.items[0].id != channel.id {
            return Err("channel detail identity mismatch".into());
        }
        let global_ready = match query(ResourceQuery::Videos {
            filters: CatalogQuery::default(),
        }) {
            Ok(ResourceData::Videos(_)) => true,
            Err(code)
                if matches!(
                    code.as_str(),
                    "resource_unavailable" | "resource_unavailable_denied"
                ) =>
            {
                false
            }
            Err(code) => return Err(code),
            _ => return Err("unexpected global response".into()),
        };
        let cache_root = directory.path().join("product-cache");
        reopened
            .configure_resource_cache(&cache_root)
            .map_err(|e| e.code)?;
        let before = gateway.0.load(Ordering::SeqCst);
        let read_cache = |action| {
            reopened
                .resource_cached_query(
                    &format!(
                        "00000000-0000-4000-8000-{:012x}",
                        sequence.fetch_add(1, Ordering::SeqCst)
                    ),
                    &scope,
                    ResourceQuery::Videos {
                        filters: CatalogQuery::default(),
                    },
                    videobuddy_youtube_core::publisher::ResourceCacheOptions {
                        theater: Default::default(),
                        action,
                        detail_id: None,
                    },
                    "0.1.0",
                )
                .map_err(|e| e.code)
        };
        let first = read_cache(videobuddy_youtube_core::publisher::CacheAction::Load)?;
        let ResourceData::Videos(first) = first.result else {
            return Err("cache page kind".into());
        };
        if !first.cache.as_ref().is_some_and(|cache| cache.supported) {
            return Err("cache protocol required".into());
        }
        let after_load = gateway.0.load(Ordering::SeqCst);
        read_cache(videobuddy_youtube_core::publisher::CacheAction::Load)?;
        if gateway.0.load(Ordering::SeqCst) != after_load {
            return Err("fresh page made an HTTP request".into());
        }
        let checked = read_cache(videobuddy_youtube_core::publisher::CacheAction::Check)?;
        if !matches!(checked.result,ResourceData::Videos(ref page) if page.cache.as_ref().is_some_and(|cache|cache.supported&&!cache.update_available))
        {
            return Err("unchanged check mismatch".into());
        }
        if gateway.0.load(Ordering::SeqCst) != after_load + 1 {
            return Err("check did not use one HTTP request".into());
        }
        drop(reopened);
        let restarted = DesktopAccount::open(directory.path(), vault.clone(), gateway.clone())
            .map_err(|e| e.code)?;
        restarted
            .configure_resource_cache(&cache_root)
            .map_err(|e| e.code)?;
        let restart_scope = restarted
            .refresh()
            .map_err(|e| e.code)?
            .session_scope
            .ok_or("restart scope")?;
        let before_restart = gateway.0.load(Ordering::SeqCst);
        let restored = restarted
            .resource_cached_query(
                &format!(
                    "00000000-0000-4000-8000-{:012x}",
                    sequence.fetch_add(1, Ordering::SeqCst)
                ),
                &restart_scope,
                ResourceQuery::Videos {
                    filters: CatalogQuery::default(),
                },
                videobuddy_youtube_core::publisher::ResourceCacheOptions::default(),
                "0.1.0",
            )
            .map_err(|e| e.code)?;
        if !matches!(restored.result,ResourceData::Videos(ref page) if page.total==first.total && page.cache.as_ref().is_some_and(|cache|cache.content_at==first.cache.as_ref().unwrap().content_at))
        {
            return Err("persistent restart did not retain original content".into());
        }
        if gateway.0.load(Ordering::SeqCst) != before_restart + 3 {
            return Err("restart did not reauthorize and check".into());
        }
        let mut cache_sorts = 0;
        for sort in ["newest", "views", "duration"] {
            let query = serde_json::from_value(
                serde_json::json!({"kind":"videos","filters":{"sort":sort}}),
            )
            .map_err(|_| "sort fixture")?;
            let reply = restarted
                .resource_cached_query(
                    &format!(
                        "00000000-0000-4000-8000-{:012x}",
                        sequence.fetch_add(1, Ordering::SeqCst)
                    ),
                    &restart_scope,
                    query,
                    videobuddy_youtube_core::publisher::ResourceCacheOptions::default(),
                    "0.1.0",
                )
                .map_err(|e| e.code)?;
            if !matches!(reply.result,ResourceData::Videos(ref page) if page.total==first.total && page.cache.as_ref().is_some_and(|cache|cache.supported))
            {
                return Err("cache sort mismatch".into());
            }
            cache_sorts += 1;
        }
        let mut discovery_boards = 0;
        for board in ["latest", "views", "growth7d"] {
            let query = serde_json::from_value(
                serde_json::json!({"kind":"discovery","board":board,"page":1}),
            )
            .map_err(|_| "discovery fixture")?;
            let response = restarted
                .resource_cached_query(
                    &format!(
                        "00000000-0000-4000-8000-{:012x}",
                        sequence.fetch_add(1, Ordering::SeqCst)
                    ),
                    &restart_scope,
                    query,
                    videobuddy_youtube_core::publisher::ResourceCacheOptions::default(),
                    "0.1.0",
                )
                .map_err(|error| error.code)?;
            if !matches!(response.result,ResourceData::Discovery(ref page) if page.page_size==20 && page.items.len()<=20 && page.discovery.is_some() && page.cache.as_ref().is_some_and(|cache|cache.supported))
            {
                return Err("discovery response mismatch".into());
            }
            discovery_boards += 1;
        }
        Ok(serde_json::json!({
            "licensed": true,
            "dpapiReopened": !reuse_desktop,
            "desktopDpapiRead":reuse_desktop,
            "normalSessionReadOnly":reuse_desktop,
            "testLoginCreated":!reuse_desktop,
            "channelList": true,
            "channelDetail": true,
            "channelCount": channels.total,
            "globalReady": global_ready,
            "cacheSupported":true,"cacheColdRequests":after_load-before,"freshLoadRequests":0,"checkRequests":1,
            "persistentRestartOnlineRequests":3,"persistentContentReused":true,
            "cacheSorts":cache_sorts+1,"discoveryBoards":discovery_boards
        }))
    })();
    if !reuse_desktop {
        let revoked = account
            .logout()
            .is_ok_and(|r| r.remote_revoked && r.local_cleared);
        assert!(
            revoked,
            "release only this verification session's device slot"
        );
    }
    match outcome {
        Ok(receipt) => println!("LOCAL_RESOURCE_RESULT {receipt}"),
        Err(code) => panic!("local resource contract check failed: {code}"),
    }
}
