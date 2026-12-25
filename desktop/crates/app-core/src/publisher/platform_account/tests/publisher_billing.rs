use super::*;
use crate::publisher::billing::{Generation, PublisherBillingCommand};
use crate::publisher::{AiConnection, PublisherBillingRequest};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

#[test]
fn material_validation_failures_expose_only_fixed_recovery_reasons() {
    let (_root, account, server, _vault, store, _connection) = setup();
    for (message, expected) in [
        (
            "发布名称为空、超长或含不支持字符。",
            "发布标题为空、超过100字或含不支持的字符，本次未扣积分。请检查标题后重新准备。",
        ),
        (
            "视频简介超出5000字节或含不支持字符。",
            "视频简介超过5000字节或含不支持的字符，本次未扣积分。请精简正文后重新准备。",
        ),
        (
            "synthetic private upstream details",
            "生成内容未通过发布校验，本次未结算积分。请重新生成或手动核对内容。",
        ),
    ] {
        *server.invalid_material_message.lock().unwrap() = Some(message);
        let error = account
            .publisher_exchange(&store, "GET", "config", None, None, &AtomicBool::new(false))
            .unwrap_err();
        assert_eq!(error.code, "PUBLISHER_RESULT_INVALID");
        assert_eq!(error.message, expected);
    }
}

#[derive(Default)]
struct Server {
    invalid_material_message: Mutex<Option<&'static str>>,
    text_formats: AtomicBool,
    rejected_key: AtomicBool,
    rejected_execution: AtomicBool,
    busy: AtomicBool,
    retry_limit: AtomicBool,
    version: Mutex<String>,
    trial: AtomicBool,
    unknown: AtomicBool,
    quote_count: AtomicUsize,
    executions: Mutex<std::collections::BTreeMap<String, Value>>,
    quotes: Mutex<std::collections::BTreeMap<String, Value>>,
    calls: Mutex<Vec<String>>,
    rotate_session: Mutex<Option<std::sync::Weak<DesktopAccount>>>,
    suspended: AtomicBool,
    order_id: Mutex<String>,
}
impl Server {
    fn config(&self, origin: &str) -> Value {
        json!({"version":self.version.lock().unwrap().clone(),"mode":if self.trial.load(Ordering::SeqCst){"trial"}else{"live"},"prices":{"title":30,"cover":20,"avatar":10,"banner":10},"quoteTtlSeconds":120,"managedAiBase":format!("{origin}/ai/v1"),"billingBase":"/api/v5/products/publisher/billing","requiresDedicatedKey":!self.trial.load(Ordering::SeqCst),"giftFirst":true})
    }
}
impl AccountGateway for Server {
    fn request(
        &self,
        _: &str,
        _: &str,
        _: &str,
        path: &str,
        _: Option<&Value>,
        _: Option<&str>,
    ) -> Result<AccountReply> {
        assert!(path.ends_with("/login") || path.ends_with("/me"));
        Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":snapshot("one",true)}),
        })
    }
    fn publisher_billing(
        &self,
        r: PublisherBillingRequest<'_>,
        _: &AtomicBool,
    ) -> Result<AccountReply> {
        assert_eq!(r.origin, "https://platform.example.test");
        assert_eq!(r.token, "a".repeat(64));
        self.calls.lock().unwrap().push(r.path.into());
        if let Some(message) = *self.invalid_material_message.lock().unwrap() {
            return Ok(AccountReply {
                status: 502,
                body: json!({"code":"PUBLISHER_RESULT_INVALID","error":message}),
            });
        }
        if let Some(account) = self
            .rotate_session
            .lock()
            .unwrap()
            .take()
            .and_then(|a| a.upgrade())
        {
            account.lock().unwrap().session_generation = "new-session".into();
        }
        if self.suspended.load(Ordering::SeqCst) {
            return Ok(AccountReply {
                status: 403,
                body: json!({"code":"PRODUCT_SUSPENDED"}),
            });
        }
        if r.path.starts_with("ai/") {
            assert_eq!(r.key, Some("synthetic-publisher-key"));
        } else {
            assert!(r.key.is_none());
        }
        let body = r.body.cloned().unwrap_or(Value::Null);
        let data = match r.path {
            "formats?version=4" => {
                json!({"version":4,"cleanupProjectionVersion":1,"textFormats":if self.text_formats.load(Ordering::SeqCst){vec!["classic","publication","source_cleanup_v2","source_cleanup_v3"]}else{vec!["classic","publication"]}})
            }
            "formats?version=3" => {
                json!({"version":3,"textFormats":if self.text_formats.load(Ordering::SeqCst){vec!["classic","publication","source_cleanup_v2","source_cleanup_v3"]}else{vec!["classic","publication"]}})
            }
            "formats" => {
                json!({"version":1,"textFormats":if self.text_formats.load(Ordering::SeqCst){vec!["classic","publication","source_cleanup","channel_profile"]}else{vec!["classic","publication"]}})
            }
            "config" => self.config(r.origin),
            "wallet" => {
                json!({"availableCredits":120,"giftCredits":20,"paidCredits":100,"legacyCredits":0,"heldCredits":0,"spentCredits":0,"version":2,"fetchedAt":"2026-11-05T00:00:00Z"})
            }
            path if path.starts_with("ledger?")
                || path.starts_with("history?")
                || path.starts_with("orders?") =>
            {
                json!({"items":[],"nextCursor":null})
            }
            "packages" => {
                json!({"available":false,"reason":"未开放","priceVersion":"prices-v1","items":[]})
            }
            "orders/get" | "orders/refresh" | "orders/payment" => {
                let order = json!({"id":self.order_id.lock().unwrap().clone(),"optionId":"basic","priceVersion":"prices-v1","currency":"CNY","amountMinor":1000,"baseCredits":100,"bonusCredits":20,"totalCredits":120,"paymentState":"unpaid","creditState":"pending","createdAt":"2026-11-05T00:00:00Z","expiresAt":"2099-01-01T00:00:00Z","paidAt":null,"ledgerId":null,"diagnosticCode":null,"canPay":true});
                if r.path == "orders/payment" {
                    json!({"order":order,"url":"https://openapi.alipay.com/gateway.do"})
                } else {
                    order
                }
            }
            "ai/quote" => {
                if self.retry_limit.load(Ordering::SeqCst) {
                    return Ok(AccountReply {
                        status: 429,
                        body: json!({"code":"PUBLISHER_AI_RETRY_LIMIT"}),
                    });
                }
                if self.rejected_key.load(Ordering::SeqCst) {
                    return Ok(AccountReply {
                        status: 403,
                        body: json!({"code":"PUBLISHER_KEY_REQUIRED"}),
                    });
                }
                let n = self.quote_count.fetch_add(1, Ordering::SeqCst);
                let id = format!("quote-{n}");
                let price = if body["phase"] == "prompt" {
                    0
                } else {
                    match body["operation"].as_str().unwrap() {
                        "title" => 30,
                        "cover" => 20,
                        _ => 10,
                    }
                };
                let q = json!({"id":id,"priceVersion":self.version.lock().unwrap().clone(),"operation":body["operation"],"phase":body["phase"],"quotedCredits":price,"mode":if self.trial.load(Ordering::SeqCst){"trial"}else{"live"},"expiresAt":"2099-01-01T00:00:00.000Z"});
                self.quotes.lock().unwrap().insert(id, q.clone());
                q
            }
            "ai/execute" => {
                let command = &body["command"];
                let id = command["requestId"].as_str().unwrap().to_string();
                let q = self
                    .quotes
                    .lock()
                    .unwrap()
                    .get(body["quoteId"].as_str().unwrap())
                    .unwrap()
                    .clone();
                let mut records = self.executions.lock().unwrap();
                let v=records.entry(id.clone()).or_insert_with(||json!({"request":{"requestId":id,"taskId":command["taskId"],"operation":command["operation"],"phase":command["phase"],"priceVersion":q["priceVersion"],"state":"succeeded","mode":q["mode"],"quotedCredits":q["quotedCredits"],"chargedCredits":if q["mode"]=="live"{q["quotedCredits"].clone()}else{json!(0)},"resultAvailable":true,"errorCode":null,"usage":{"inputTokens":null,"outputTokens":null,"totalTokens":null}},"result":{"output_text":"synthetic result","data":[{"b64_json":"AA=="}]}})).clone();
                let v = if command["textFormat"] == "source_cleanup_v3" {
                    let mut v = v;
                    v["result"] = json!({"output_text":json!({"content":{"title":"林间故事","body":"小狐狸把书还给了猫头鹰。","hashtags":[],"keywords":["故事"]},"report":{"version":3,"needs_review":false,"findings":[]}}).to_string()});
                    v
                } else {
                    v
                };
                if self.rejected_execution.load(Ordering::SeqCst)
                    || self.busy.load(Ordering::SeqCst)
                {
                    let code = if self.busy.load(Ordering::SeqCst) {
                        "AI_GATEWAY_BUSY"
                    } else {
                        "AI_CODEX_RPC_REJECTED"
                    };
                    let mut failed = v;
                    failed["request"]["state"] = json!("failed");
                    failed["request"]["chargedCredits"] = json!(0);
                    failed["request"]["resultAvailable"] = json!(false);
                    failed["request"]["errorCode"] = json!(code);
                    records.insert(id, failed);
                    return Ok(AccountReply {
                        status: if self.busy.load(Ordering::SeqCst) {
                            429
                        } else {
                            503
                        },
                        body: json!({"code":code}),
                    });
                }
                if self.unknown.load(Ordering::SeqCst) {
                    return Ok(AccountReply {
                        status: 502,
                        body: json!({"code":"AI_GATEWAY_OUTCOME_UNKNOWN"}),
                    });
                }
                v
            }
            "ai/status" => {
                if !self.unknown.load(Ordering::SeqCst)
                    && (self.rejected_execution.load(Ordering::SeqCst)
                        || self.busy.load(Ordering::SeqCst))
                {
                    let records = self.executions.lock().unwrap();
                    let receipt =
                        records.get(body["requestId"].as_str().unwrap()).unwrap()["request"]
                            .clone();
                    return Ok(AccountReply {
                        status: 200,
                        body: json!({"protocolVersion":5,"publisherBillingVersion":1,"profile":"staging","requestId":"synthetic-reply","data":receipt}),
                    });
                }
                return Ok(AccountReply {
                    status: 502,
                    body: json!({"code":"AI_GATEWAY_OUTCOME_UNKNOWN"}),
                });
            }
            _ => panic!("unexpected billing path {}", r.path),
        };
        Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"publisherBillingVersion":1,"profile":"staging","requestId":"synthetic-reply","data":data}),
        })
    }
}
fn setup() -> (
    tempfile::TempDir,
    Arc<DesktopAccount>,
    Arc<Server>,
    Arc<MemorySecrets>,
    Workspace,
    AiConnection,
) {
    let root = tempfile::tempdir().unwrap();
    let server = Arc::new(Server::default());
    *server.version.lock().unwrap() = "prices-v1".into();
    let account = Arc::new(
        DesktopAccount::open(
            root.path(),
            Arc::new(MemorySecrets::default()),
            server.clone(),
        )
        .unwrap(),
    );
    account
        .configure("https://platform.example.test", "")
        .unwrap();
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let vault = Arc::new(MemorySecrets::default());
    let store = account
        .open_workspace(&root.path().join("output"), vault.clone())
        .unwrap();
    let c = AiConnection {
        base_url: "https://platform.example.test/ai/v1".into(),
        proxy: String::new(),
        key: "synthetic-publisher-key".into(),
    };
    (root, account, server, vault, store, c)
}
#[test]
fn confirmed_busy_cover_receipt_finishes_only_the_owned_intent_and_survives_reopen() {
    use crate::publisher::{Job, RequestState, ai::generation_key};
    for confirmed in [true, false] {
        let (root, account, server, vault, store, connection) = setup();
        server.busy.store(true, Ordering::SeqCst);
        server.unknown.store(!confirmed, Ordering::SeqCst);
        let job = store.add(Job::default()).unwrap();
        let key = generation_key(&store, &job.id, "cover", "synthetic-cover", 2).unwrap();
        let payload = json!({"model":"synthetic-image","prompt":"synthetic cover","n":1});
        let error = account
            .billed_generation(
                &store,
                &connection,
                Generation {
                    task: &job.id,
                    operation: "cover",
                    phase: "asset",
                    format: crate::publisher::billing::TextFormat::Classic,
                    payload: &payload,
                    reference: None,
                    request_id: &key,
                },
                &AtomicBool::new(false),
            )
            .unwrap_err();
        assert_eq!(error.code, "AI_GATEWAY_BUSY");
        assert_eq!(store.billing_failed(&key).unwrap(), confirmed);
        let expected = if confirmed {
            RequestState::Failed
        } else {
            RequestState::Pending
        };
        assert_eq!(
            store.get(&job.id).unwrap().ai_requests["cover"].state,
            expected
        );
        assert_eq!(store.get(&job.id).unwrap().ai_requests["cover"].key, key);
        assert_eq!(server.executions.lock().unwrap().len(), 1);
        let reopened = account
            .open_workspace(&root.path().join("output"), vault)
            .unwrap();
        assert_eq!(
            reopened.get(&job.id).unwrap().ai_requests["cover"].state,
            expected
        );
        if confirmed {
            let receipt = store.billing_request(&key).unwrap().unwrap();
            assert_eq!(receipt.receipt.as_ref().unwrap()["chargedCredits"], 0);
            store
                .update(&job.id, |current| {
                    current.ai_requests.get_mut("cover").unwrap().state = RequestState::Complete;
                    Ok(())
                })
                .unwrap();
            store.save_billing_request(&receipt).unwrap();
            assert_eq!(
                store.get(&job.id).unwrap().ai_requests["cover"].state,
                RequestState::Complete
            );
            let next = generation_key(&store, &job.id, "cover", "synthetic-cover", 2).unwrap();
            assert_ne!(next, key);
            store.save_billing_request(&receipt).unwrap();
            let current = store.get(&job.id).unwrap().ai_requests["cover"].clone();
            assert_eq!(current.key, next);
            assert_eq!(current.state, RequestState::Pending);
        }
    }
}

#[test]
fn gateway_busy_uses_a_specific_business_message() {
    let (_root, account, server, _vault, store, connection) = setup();
    server.busy.store(true, Ordering::SeqCst);
    let payload = json!({"model":"synthetic-image","prompt":"synthetic cover","n":1});
    let error = account
        .billed_generation(
            &store,
            &connection,
            Generation {
                task: "synthetic-cover-task",
                operation: "cover",
                phase: "asset",
                format: crate::publisher::billing::TextFormat::Classic,
                payload: &payload,
                reference: None,
                request_id: "synthetic-busy-cover",
            },
            &AtomicBool::new(false),
        )
        .unwrap_err();
    assert_eq!(error.code, "AI_GATEWAY_BUSY");
    assert!(error.message.contains("繁忙"));
}

#[test]
fn account_reads_survive_expired_license_and_missing_workspace_without_enabling_writes() {
    let (_root, a, s, _vault, _store, _c) = setup();
    {
        let mut state = a.lock().unwrap();
        let access = &mut state.record.as_mut().unwrap().snapshot.access;
        access.can_start = false;
        access.state = "expired".into();
        access.expires_at = Some("2000-01-01T00:00:00Z".into());
    }
    for (command, kind) in [
        (PublisherBillingCommand::Config, "config"),
        (PublisherBillingCommand::Wallet, "wallet"),
        (PublisherBillingCommand::Packages, "packages"),
        (PublisherBillingCommand::History { cursor: None }, "history"),
        (PublisherBillingCommand::Orders { cursor: None }, "orders"),
    ] {
        let reply = a.billing_command(None, command).unwrap();
        assert_eq!(reply["kind"], kind);
        assert_eq!(reply["owner"]["account_id"], "one");
    }
    let consent = a
        .billing_command(None, PublisherBillingCommand::Consent)
        .unwrap();
    assert_eq!(
        consent["data"],
        json!({"available":false,"confirmedVersion":null})
    );
    let calls = s.calls.lock().unwrap().len();
    assert!(
        a.billing_command(
            None,
            PublisherBillingCommand::Confirm {
                version: "prices-v1".into()
            }
        )
        .is_err()
    );
    assert_eq!(s.calls.lock().unwrap().len(), calls);
    s.suspended.store(true, Ordering::SeqCst);
    assert_eq!(
        a.billing_command(None, PublisherBillingCommand::Wallet)
            .unwrap_err()
            .code,
        "PRODUCT_SUSPENDED"
    );
}

#[test]
fn new_text_formats_negotiate_before_quote_and_preserve_replay_command() {
    let (_root, account, server, _vault, store, connection) = setup();
    server.trial.store(true, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    let payload = json!({"model":"synthetic-text","input":"synthetic brief"});
    let request = Generation {
        task: "channel-test",
        operation: "title",
        phase: "asset",
        format: crate::publisher::billing::TextFormat::ChannelProfile { names: true },
        payload: &payload,
        reference: None,
        request_id: "channel-text-1",
    };
    let error = account
        .billed_generation(&store, &connection, request.clone(), &stop)
        .err()
        .unwrap();
    assert_eq!(error.code, "ai_format_unsupported");
    assert_eq!(server.quote_count.load(Ordering::SeqCst), 0);
    assert!(store.billing_request("channel-text-1").unwrap().is_none());
    server.text_formats.store(true, Ordering::SeqCst);
    assert!(
        account
            .billed_generation(&store, &connection, request.clone(), &stop)
            .unwrap()
            .is_some()
    );
    let record = store.billing_request("channel-text-1").unwrap().unwrap();
    assert_eq!(record.command["textFormat"], "channel_profile");
    assert_eq!(record.command["channelOptions"], json!({"names":true}));
    server.text_formats.store(false, Ordering::SeqCst);
    assert!(
        account
            .billed_generation(&store, &connection, request, &stop)
            .unwrap()
            .is_some()
    );
    assert_eq!(server.quote_count.load(Ordering::SeqCst), 1);
    assert_eq!(
        server
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|v| v.as_str() == "formats")
            .count(),
        2
    );
}
#[test]
fn ledger_dates_are_validated_before_network_and_encoded_with_page_size() {
    let (_root, a, s, _vault, _store, _c) = setup();
    let ledger = |from: &str, to: &str| PublisherBillingCommand::Ledger {
        category: Some("manual_gift".into()),
        cursor: None,
        limit: None,
        from: Some(from.into()),
        to: Some(to.into()),
    };
    assert!(
        a.billing_command(None, ledger("2026-11-06T00:00:00Z", "2026-11-05T23:59:59Z"))
            .is_err()
    );
    assert!(
        a.billing_command(None, ledger("invalid", "2026-11-05T23:59:59Z"))
            .is_err()
    );
    assert!(s.calls.lock().unwrap().is_empty());
    for limit in [0, 101] {
        assert!(
            a.billing_command(
                None,
                PublisherBillingCommand::Ledger {
                    category: None,
                    cursor: None,
                    from: None,
                    to: None,
                    limit: Some(limit),
                }
            )
            .is_err()
        );
    }
    assert!(s.calls.lock().unwrap().is_empty());
    a.billing_command(
        None,
        ledger("2026-11-05T00:00:00+08:00", "2026-11-05T23:59:59+08:00"),
    )
    .unwrap();
    let calls = s.calls.lock().unwrap();
    let query = calls.last().unwrap().strip_prefix("ledger?").unwrap();
    let values: std::collections::HashMap<_, _> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    assert_eq!(values["limit"], "20");
    assert_eq!(values["from"], "2026-11-05T00:00:00+08:00");
    assert_eq!(values["category"], "manual_gift");
    drop(calls);
    a.billing_command(
        None,
        PublisherBillingCommand::Ledger {
            category: None,
            cursor: None,
            from: None,
            to: None,
            limit: Some(100),
        },
    )
    .unwrap();
    assert!(
        s.calls
            .lock()
            .unwrap()
            .last()
            .unwrap()
            .contains("limit=100")
    );
}
#[test]
fn billing_checks_frozen_session_before_network_and_after_io_even_for_same_account() {
    let (_root, a, s, _vault, _store, _c) = setup();
    let frozen = a.billing_session(None).unwrap();
    a.lock().unwrap().session_generation = "replacement-session".into();
    let stop = AtomicBool::new(false);
    assert_eq!(
        a.publisher_account_exchange(&frozen, "GET", "wallet", None, None, &stop)
            .unwrap_err()
            .code,
        "account_owner_mismatch"
    );
    assert!(s.calls.lock().unwrap().is_empty());
    *s.rotate_session.lock().unwrap() = Some(Arc::downgrade(&a));
    assert_eq!(
        a.billing_command(None, PublisherBillingCommand::Wallet)
            .unwrap_err()
            .code,
        "account_owner_mismatch"
    );
    assert_eq!(s.calls.lock().unwrap().as_slice(), ["wallet"]);
}
#[test]
fn original_order_reads_and_payment_refuse_a_different_order_id() {
    let (_root, a, s, _vault, store, _c) = setup();
    *s.order_id.lock().unwrap() = "different-order".into();
    for command in [
        PublisherBillingCommand::Get {
            id: "original-order".into(),
        },
        PublisherBillingCommand::Refresh {
            id: "original-order".into(),
        },
        PublisherBillingCommand::Pay {
            id: "original-order".into(),
        },
    ] {
        assert_eq!(
            a.billing_command(Some(&store), command).unwrap_err().code,
            "publisher_billing_protocol"
        );
    }
    *s.order_id.lock().unwrap() = "original-order".into();
    let reply = a
        .billing_command(
            None,
            PublisherBillingCommand::Get {
                id: "original-order".into(),
            },
        )
        .unwrap();
    assert_eq!(reply["data"]["id"], "original-order");
    let reply = a
        .billing_command(
            Some(&store),
            PublisherBillingCommand::Pay {
                id: "original-order".into(),
            },
        )
        .unwrap();
    assert_eq!(reply["data"]["order"]["id"], "original-order");
}
#[test]
fn managed_prices_update_without_manual_consent_and_preserve_original_request_identity() {
    let (_root, a, s, _vault, store, c) = setup();
    let p = json!({"model":"synthetic","input":"剧情依据"});
    let stop = AtomicBool::new(false);
    let g = Generation {
        task: "job-one",
        operation: "title",
        phase: "asset",
        format: crate::publisher::billing::TextFormat::Classic,
        payload: &p,
        reference: None,
        request_id: "request-one",
    };
    assert!(
        a.billed_generation(&store, &c, g.clone(), &stop)
            .unwrap()
            .is_some()
    );
    assert_eq!(s.executions.lock().unwrap().len(), 1);
    assert!(
        a.billed_generation(&store, &c, g.clone(), &stop)
            .unwrap()
            .is_some()
    );
    assert_eq!(s.quote_count.load(Ordering::SeqCst), 1);
    let changed = json!({"model":"other","input":"剧情依据"});
    assert!(
        a.billed_generation(
            &store,
            &c,
            Generation {
                payload: &changed,
                ..g.clone()
            },
            &stop
        )
        .is_err()
    );
    *s.version.lock().unwrap() = "prices-v2".into();
    assert!(
        a.billed_generation(&store, &c, g.clone(), &stop)
            .unwrap()
            .is_some()
    );
    assert!(
        a.billed_generation(
            &store,
            &c,
            Generation {
                request_id: "new-request",
                ..g
            },
            &stop
        )
        .unwrap()
        .is_some()
    );
    assert_eq!(s.executions.lock().unwrap().len(), 2);
}
#[test]
fn unknown_result_reopen_preserves_quote_request_and_never_sends_a_second_generation() {
    let (root, a, s, vault, store, c) = setup();
    a.billing_command(
        Some(&store),
        PublisherBillingCommand::Confirm {
            version: "prices-v1".into(),
        },
    )
    .unwrap();
    let p = json!({"model":"synthetic","input":"合成剧情"});
    let stop = AtomicBool::new(false);
    let g = Generation {
        task: "job-one",
        operation: "title",
        phase: "asset",
        format: crate::publisher::billing::TextFormat::Classic,
        payload: &p,
        reference: None,
        request_id: "original-request",
    };
    s.unknown.store(true, Ordering::SeqCst);
    assert!(a.billed_generation(&store, &c, g.clone(), &stop).is_err());
    let frozen = store
        .billing_request("original-request")
        .unwrap()
        .unwrap()
        .quote
        .id;
    drop(store);
    let store = a
        .open_workspace(&root.path().join("output"), vault)
        .unwrap();
    s.unknown.store(false, Ordering::SeqCst);
    assert!(a.billed_generation(&store, &c, g, &stop).unwrap().is_some());
    assert_eq!(
        store
            .billing_request("original-request")
            .unwrap()
            .unwrap()
            .quote
            .id,
        frozen
    );
    assert_eq!(s.executions.lock().unwrap().len(), 1);
    assert_eq!(s.quote_count.load(Ordering::SeqCst), 1);
}
#[test]
fn four_operations_and_free_cover_prompt_share_the_correct_scoped_intent() {
    let (_r, a, s, _v, store, c) = setup();
    a.billing_command(
        Some(&store),
        PublisherBillingCommand::Confirm {
            version: "prices-v1".into(),
        },
    )
    .unwrap();
    let stop = AtomicBool::new(false);
    for operation in ["title", "cover", "avatar", "banner"] {
        let p = if operation == "title" {
            json!({"model":"synthetic","input":"剧情"})
        } else {
            json!({"model":"synthetic","prompt":"画面","n":"1"})
        };
        let key = format!("request-{operation}");
        let reference = [1, 2, 3];
        let g = Generation {
            task: "job-one",
            operation,
            phase: "asset",
            format: crate::publisher::billing::TextFormat::Classic,
            payload: &p,
            reference: if operation == "cover" {
                Some(crate::publisher::AiImageReference {
                    bytes: &reference,
                    filename: "reference.jpg",
                })
            } else {
                None
            },
            request_id: &key,
        };
        assert!(a.billed_generation(&store, &c, g, &stop).unwrap().is_some());
    }
    let p = json!({"model":"synthetic","input":"准备封面提示词"});
    a.billed_generation(
        &store,
        &c,
        Generation {
            task: "job-one",
            operation: "cover",
            phase: "prompt",
            format: crate::publisher::billing::TextFormat::Classic,
            payload: &p,
            reference: None,
            request_id: "prompt-request",
        },
        &stop,
    )
    .unwrap();
    let r = store.billing_request("prompt-request").unwrap().unwrap();
    assert_eq!(r.quote.quoted_credits, 0);
    assert_eq!(r.receipt.unwrap()["chargedCredits"], 0);
    assert_eq!(s.executions.lock().unwrap().len(), 5);
    let external = AiConnection {
        base_url: "https://external.example/v1".into(),
        ..c
    };
    assert!(!a.managed_ai(&store, &external).unwrap());
}
#[test]
fn schema_eight_requests_use_current_billing_without_legacy_quota_bypass() {
    let (root, a, s, vault, store, c) = setup();
    let job = store
        .add(crate::publisher::Job {
            ai_requests: std::collections::BTreeMap::from([(
                "text".into(),
                crate::publisher::GenerationRequest {
                    key: "old-pending-request".into(),
                    fingerprint: "old".into(),
                    ..Default::default()
                },
            )]),
            ..Default::default()
        })
        .unwrap();
    let path = store.root().join("workspace.sqlite3");
    drop(store);
    let db = rusqlite::Connection::open(path).unwrap();
    crate::publisher::store::legacy_claims_fixture(&db);
    db.execute_batch("DROP TABLE IF EXISTS retained_uploads; DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts; DROP TABLE publisher_billing_requests;DROP TABLE publisher_billing_state;DROP TABLE publisher_legacy_ai_requests;DROP TABLE local_video_candidates; DROP TABLE deleted_jobs; DROP TABLE generated_files; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; PRAGMA user_version=8").unwrap();
    drop(db);
    let store = a
        .open_workspace(&root.path().join("output"), vault)
        .unwrap();
    let p = json!({"model":"synthetic","input":"old"});
    assert!(
        a.billed_generation(
            &store,
            &c,
            Generation {
                task: &job.id,
                operation: "title",
                phase: "asset",
                format: crate::publisher::billing::TextFormat::Classic,
                payload: &p,
                reference: None,
                request_id: "old-pending-request"
            },
            &AtomicBool::new(false)
        )
        .unwrap()
        .is_some()
    );
    assert_eq!(s.quote_count.load(Ordering::SeqCst), 1);
}

#[test]
fn replacement_format_negotiates_v3_before_quote_and_reuses_the_original_billing_record() {
    let (_root, account, server, _vault, store, connection) = setup();
    server.trial.store(true, Ordering::SeqCst);
    let stop = AtomicBool::new(false);
    let payload = json!({"model":"synthetic-text","input":"synthetic replacement"});
    let request = Generation {
        task: "replacement-test",
        operation: "title",
        phase: "asset",
        format: crate::publisher::billing::TextFormat::SourceCleanupV3(
            json!({"title":false,"intro":false,"tags":false}),
        ),
        payload: &payload,
        reference: None,
        request_id: "replacement-1",
    };
    assert_eq!(
        account
            .billed_generation(&store, &connection, request.clone(), &stop)
            .unwrap_err()
            .code,
        "ai_format_unsupported"
    );
    assert_eq!(server.quote_count.load(Ordering::SeqCst), 0);
    server.text_formats.store(true, Ordering::SeqCst);
    assert!(
        account
            .billed_generation(&store, &connection, request.clone(), &stop)
            .unwrap()
            .is_some()
    );
    let formats = server
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|p| p.as_str() == "formats?version=3")
        .count();
    assert!(
        account
            .billed_generation(&store, &connection, request, &stop)
            .unwrap()
            .is_some()
    );
    assert_eq!(server.quote_count.load(Ordering::SeqCst), 1);
    assert_eq!(
        server
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|p| p.as_str() == "formats?version=3")
            .count(),
        formats
    );
    assert_eq!(
        store
            .billing_request("replacement-1")
            .unwrap()
            .unwrap()
            .command["textFormat"],
        "source_cleanup_v3"
    );
}

#[test]
fn rejected_cleanup_preflight_is_retryable_while_accepted_unknown_keeps_original_intent() {
    use crate::publisher::publication::{PublicationInput, PublicationState};
    use crate::publisher::{
        AiGateway, AiImageReference, AiPacking, AiProbe, PublicationProfile, ResourceTextPolicy,
        SourceMetadata, TextProvider,
    };
    struct Models;
    impl AiGateway for Models {
        fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
            Ok(json!({"data":[{"id":"synthetic-text"},{"id":"synthetic-image"}]}))
        }
        fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
            panic!("no capabilities")
        }
        fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
            panic!("no unbilled response")
        }
        fn image(
            &self,
            _: &AiConnection,
            _: &Value,
            _: Option<AiImageReference<'_>>,
            _: &str,
            _: &AtomicBool,
        ) -> Result<Value> {
            panic!("no images")
        }
    }
    let (_root, account, server, _vault, store, connection) = setup();
    server.text_formats.store(true, Ordering::SeqCst);
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.ai_base_url = connection.base_url.clone();
            s.text_model = "synthetic-text".into();
            s.image_model = "synthetic-image".into();
            Ok(())
        })
        .unwrap();
    store
        .set_secret("openai_key", Some(&connection.key))
        .unwrap();
    store
        .save_publication_profile(
            "",
            store.publication_profile("").unwrap().revision,
            Some(PublicationProfile {
                text_policy: Some(ResourceTextPolicy::AiSourceCleanupV1),
                append_template: Some(false),
                ..Default::default()
            }),
        )
        .unwrap();
    let mut input: PublicationInput = serde_json::from_value(
        serde_json::from_str::<Value>(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../contracts/fixtures/publication-copy-v1.json"
        )))
        .unwrap()["input"]
            .clone(),
    )
    .unwrap();
    input.text_policy = Some(ResourceTextPolicy::AiSourceCleanupV1);
    input.source_metadata = Some(SourceMetadata {
        identity: None,
        source_id: "AAAAAAAAAAA".into(),
        title: Some("林间故事".into()),
        description: Some("小狐狸把书还给了猫头鹰。".into()),
        thumbnail: None,
        tags: Some(vec!["故事".into()]),
        channel: Some("来源故事屋".into()),
        channel_url: None,
        fetched_at: 1.0,
    });
    let draft = store.prepare_publication(input).unwrap();
    let ai = AiPacking::new(Arc::new(Models)).with_account(account);
    server.rejected_key.store(true, Ordering::SeqCst);
    let error = ai
        .generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
        .unwrap_err();
    assert_eq!(error.code, "PUBLISHER_KEY_REQUIRED");
    let rejected = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(rejected.complete);
    assert!(store.billing_request(&rejected.key).unwrap().is_none());
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Attention
    );
    server.rejected_key.store(false, Ordering::SeqCst);
    server.retry_limit.store(true, Ordering::SeqCst);
    let error = ai
        .generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
        .unwrap_err();
    assert_eq!(error.code, "PUBLISHER_AI_RETRY_LIMIT");
    let limited = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(limited.complete);
    assert!(store.billing_request(&limited.key).unwrap().is_none());
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Attention
    );
    server.retry_limit.store(false, Ordering::SeqCst);
    let ready = ai
        .generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(ready.state, PublicationState::Ready);
    server.unknown.store(true, Ordering::SeqCst);
    assert!(
        ai.generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
            .is_err()
    );
    let pending = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(!pending.complete);
    assert!(store.billing_request(&pending.key).unwrap().is_some());
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Unknown
    );
    server.unknown.store(false, Ordering::SeqCst);
    let posts = || {
        server
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|path| *path == "ai/execute")
            .count()
    };
    let before = posts();
    assert!(
        ai.generate_publication(&store, &draft.id, false, &AtomicBool::new(false))
            .is_err()
    );
    assert_eq!(posts(), before);
    crate::publisher::publication::tests::retry_unknown_text(&store, &ai, &draft, None);
    assert_eq!(posts(), before + 1);
    server.rejected_execution.store(true, Ordering::SeqCst);
    let refused = ai
        .generate_publication(&store, &draft.id, true, &AtomicBool::new(false))
        .unwrap_err();
    assert_eq!(refused.code, "AI_CODEX_RPC_REJECTED");
    let terminal = store.publication_request(&draft.id).unwrap().unwrap();
    assert!(store.billing_failed(&terminal.key).unwrap());
    assert!(
        terminal.complete,
        "confirmed failed receipt must finish the local request immediately"
    );
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().state,
        PublicationState::Attention
    );
}
