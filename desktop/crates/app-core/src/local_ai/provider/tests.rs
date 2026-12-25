use super::*;
use std::collections::VecDeque;
#[derive(Default)]
struct Vault(Mutex<Option<Value>>);
impl LocalVault for Vault {
    fn read(&self) -> Result<Option<Value>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &Value) -> Result<()> {
        *self.0.lock().unwrap() = Some(value.clone());
        Ok(())
    }
}
struct FixedClock(f64);
impl Clock for FixedClock {
    fn now(&self) -> f64 {
        self.0
    }
}
type StreamReply = Result<Vec<Vec<u8>>>;
#[derive(Default)]
struct Gateway {
    replies: Mutex<VecDeque<Result<SubscriptionReply>>>,
    streams: Mutex<VecDeque<StreamReply>>,
    calls: Mutex<Vec<Value>>,
}
impl Gateway {
    fn reply(&self, body: Value) {
        self.replies
            .lock()
            .unwrap()
            .push_back(Ok(SubscriptionReply {
                status: 200,
                body,
                request_id: None,
            }));
    }
}
impl SubscriptionGateway for Gateway {
    fn request(
        &self,
        operation: SubscriptionOperation,
        _: &AtomicBool,
    ) -> Result<SubscriptionReply> {
        let call = match operation {
            SubscriptionOperation::Discovery => json!({"method":"discovery"}),
            SubscriptionOperation::Jwks { url } => json!({"method":"jwks","url":url}),
            SubscriptionOperation::Token { fields } => json!({"method":"token","fields":fields}),
            SubscriptionOperation::Models { token } => json!({"method":"models","token":token}),
            SubscriptionOperation::Revoke { url, fields } => {
                json!({"method":"revoke","url":url,"fields":fields})
            }
        };
        self.calls.lock().unwrap().push(call);
        self.replies
            .lock()
            .unwrap()
            .pop_front()
            .expect("unexpected subscription request")
    }
    fn stream(
        &self,
        token: &str,
        request: &Value,
        _: &AtomicBool,
        receive: &mut dyn FnMut(&[u8]) -> Result<bool>,
    ) -> Result<()> {
        self.calls
            .lock()
            .unwrap()
            .push(json!({"method":"stream","token":token,"request":request}));
        for chunk in self
            .streams
            .lock()
            .unwrap()
            .pop_front()
            .expect("unexpected generation")?
        {
            if !receive(&chunk)? {
                break;
            }
        }
        Ok(())
    }
}
fn fixture() -> (Arc<Provider>, Arc<Vault>, Arc<Gateway>) {
    let vault = Arc::new(Vault::default());
    let gateway = Arc::new(Gateway::default());
    let provider = Arc::new(
        Provider::new(vault.clone(), gateway.clone(), Arc::new(FixedClock(200.))).unwrap(),
    );
    (provider, vault, gateway)
}
fn connect(provider: &Provider) {
    let mut state = provider.lock().unwrap();
    state.record.active = Some("synthetic-client".into());
    state.record.profiles.insert(
        "synthetic-client".into(),
        Profile {
            client_id: "synthetic-client".into(),
            subject: "person".into(),
            email: "person@example.test".into(),
            name: String::new(),
            access_token: Some("private-upstream".into()),
            refresh_token: Some("private-refresh".into()),
            id_token: Some("private-id".into()),
            scopes: vec![DIRECT_SCOPE.into()],
            expires_at: 1000.,
            earliest_refresh_at: None,
        },
    );
    state.catalog = Some((
        state.record.active.clone(),
        1000.,
        vec![json!({"id":"test-model","display_name":"Test"})],
    ));
    let record = state.record.clone();
    provider.save(&mut state, record).unwrap();
}
#[test]
fn authorization_pkce_one_use_identity_and_scope_are_preserved() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../contracts/fixtures/local-ai-compatibility.json"
    ))
    .unwrap();
    for scope in [DIRECT_SCOPE, "openid"] {
        let vault = Arc::new(Vault::default());
        let gateway = Arc::new(Gateway::default());
        let provider = Provider::new(
            vault.clone(),
            gateway.clone(),
            Arc::new(FixedClock(fixture["now"].as_f64().unwrap())),
        )
        .unwrap();
        let first = url::Url::parse(
            &provider
                .begin_authorization("http://127.0.0.1:18765/auth/callback", false)
                .unwrap(),
        )
        .unwrap();
        let second = url::Url::parse(
            &provider
                .begin_authorization("http://127.0.0.1:18765/auth/callback", false)
                .unwrap(),
        )
        .unwrap();
        let params: BTreeMap<_, _> = second
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        assert_ne!(first.query(), second.query());
        let first_params: BTreeMap<_, _> = first.query_pairs().collect();
        for key in ["state", "nonce", "code_challenge"] {
            assert_ne!(first_params[key], params[key]);
        }
        assert_eq!(
            first_params["ext_agent_host_id"],
            params["ext_agent_host_id"]
        );
        assert_eq!(params["client_id"], "dynamic_agent_client");
        assert!(!second.as_str().contains("id_token"));
        assert!(
            provider
                .finish_authorization(
                    &BTreeMap::from([("state".into(), "wrong".into())]),
                    &AtomicBool::new(false)
                )
                .is_err()
        );
        assert!(gateway.calls.lock().unwrap().is_empty());
        // The frozen signed fixture uses a fixed nonce; all other PKCE/state randomness remains real.
        provider.lock().unwrap().pending.as_mut().unwrap().nonce = "synthetic-nonce".into();
        gateway.reply(json!({"token_type":"Bearer","access_token":"synthetic-access","refresh_token":"synthetic-refresh","id_token":fixture["identities"][0]["token"],"expires_in":3600,"scope":scope}));
        gateway.reply(json!({"issuer":ISSUER,"jwks_uri":format!("{ISSUER}/keys"),"revocation_endpoint":format!("{ISSUER}/revoke")}));
        gateway.reply(fixture["jwks"].clone());
        let query = BTreeMap::from([
            ("state".into(), params["state"].clone()),
            ("code".into(), "one-use-code".into()),
            ("client_id".into(), "oaiapp_synthetic".into()),
        ]);
        assert_eq!(
            provider
                .finish_authorization(&query, &AtomicBool::new(false))
                .unwrap(),
            scope == DIRECT_SCOPE
        );
        assert!(
            provider
                .finish_authorization(&query, &AtomicBool::new(false))
                .is_err()
        );
        assert_eq!(
            provider.status().unwrap()["plan_enabled"],
            scope == DIRECT_SCOPE
        );
        assert!(
            !provider
                .status()
                .unwrap()
                .to_string()
                .contains("synthetic-access")
        );
        assert_eq!(
            vault.read().unwrap().unwrap()["profiles"]["oaiapp_synthetic"]["subject"],
            "synthetic-person"
        );
    }
}
#[test]
fn refresh_serializes_preserves_temporary_failures_and_clears_terminal_tokens() {
    let (provider, vault, gateway) = fixture();
    connect(&provider);
    provider
        .lock()
        .unwrap()
        .record
        .profiles
        .get_mut("synthetic-client")
        .unwrap()
        .expires_at = 0.;
    gateway.reply(json!({"token_type":"Bearer","access_token":"new-access","refresh_token":"new-refresh","expires_in":3600}));
    let joins: Vec<_> = (0..5)
        .map(|_| {
            let p = provider.clone();
            std::thread::spawn(move || p.access_token(&AtomicBool::new(false)).unwrap())
        })
        .collect();
    for thread in joins {
        assert_eq!(thread.join().unwrap(), "new-access");
    }
    assert_eq!(gateway.calls.lock().unwrap().len(), 1);
    assert_eq!(
        vault.read().unwrap().unwrap()["profiles"]["synthetic-client"]["refresh_token"],
        "new-refresh"
    );
    provider
        .lock()
        .unwrap()
        .record
        .profiles
        .get_mut("synthetic-client")
        .unwrap()
        .expires_at = 0.;
    gateway.replies.lock().unwrap().push_back(Err(Error::new(
        "connection_error",
        "无法连接官方服务",
        502,
    )));
    assert!(provider.access_token(&AtomicBool::new(false)).is_err());
    assert!(provider.status().unwrap()["connected"].as_bool().unwrap());
    gateway
        .replies
        .lock()
        .unwrap()
        .push_back(Ok(SubscriptionReply {
            status: 400,
            body: json!({"error":"invalid_grant"}),
            request_id: None,
        }));
    assert_eq!(
        provider
            .access_token(&AtomicBool::new(false))
            .unwrap_err()
            .code,
        "reauthorization_required"
    );
    assert_eq!(provider.status().unwrap()["connected"], false);
    assert!(
        vault.read().unwrap().unwrap()["profiles"]["synthetic-client"]
            .get("refresh_token")
            .is_none()
    );
}

#[test]
fn invalid_state_denial_and_foreign_client_do_not_exchange_or_change_active_account() {
    let (provider, vault, gateway) = fixture();
    connect(&provider);
    let before = vault.read().unwrap();
    provider
        .begin_authorization("http://127.0.0.1:18765/auth/callback", false)
        .unwrap();
    assert!(
        provider
            .finish_authorization(
                &BTreeMap::from([
                    ("state".into(), "wrong".into()),
                    ("code".into(), "secret".into())
                ]),
                &AtomicBool::new(false)
            )
            .is_err()
    );
    assert_eq!(vault.read().unwrap(), before);
    assert!(gateway.calls.lock().unwrap().is_empty());
    for extra in [
        BTreeMap::from([("error".into(), "access_denied".into())]),
        BTreeMap::from([
            ("code".into(), "one-use".into()),
            ("client_id".into(), "different-client".into()),
        ]),
    ] {
        let url = url::Url::parse(
            &provider
                .begin_authorization("http://127.0.0.1:18765/auth/callback", false)
                .unwrap(),
        )
        .unwrap();
        let mut query = extra;
        query.insert(
            "state".into(),
            url.query_pairs()
                .find(|(key, _)| key == "state")
                .unwrap()
                .1
                .into_owned(),
        );
        assert!(
            provider
                .finish_authorization(&query, &AtomicBool::new(false))
                .is_err()
        );
        assert!(provider.lock().unwrap().pending.is_none());
        assert_eq!(vault.read().unwrap(), before);
        assert!(gateway.calls.lock().unwrap().is_empty());
    }
}
#[test]
fn generation_requires_completed_stream_and_never_retries_or_uses_local_key_upstream() {
    let (provider, _vault, gateway) = fixture();
    connect(&provider);
    let key = provider.local_key().unwrap();
    let body = json!({"model":"test-model","input":"hi"});
    let result = json!({"id":"complete","usage":{"total_tokens":10}});
    gateway.streams.lock().unwrap().push_back(Ok(vec![
        format!("data: {{\"type\":\"response.completed\",\"response\":{result}}}\n\n").into_bytes(),
    ]));
    assert_eq!(
        provider
            .generate(&body, &AtomicBool::new(false), &mut |_| Ok(()))
            .unwrap(),
        result
    );
    let calls = gateway.calls.lock().unwrap();
    assert_eq!(calls[0]["token"], "private-upstream");
    assert_eq!(calls[0]["request"]["store"], false);
    assert_eq!(calls[0]["request"]["stream"], true);
    assert!(!serde_json::to_string(&*calls).unwrap().contains(&key));
    drop(calls);
    gateway.streams.lock().unwrap().push_back(Ok(vec![
        b"data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n\n".to_vec(),
    ]));
    assert_eq!(
        provider
            .generate(&body, &AtomicBool::new(false), &mut |_| Ok(()))
            .unwrap_err()
            .code,
        "stream_interrupted"
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 2);
    assert_eq!(provider.status().unwrap()["busy"], false);
    gateway.streams.lock().unwrap().push_back(Err(upstream_failure(429,&json!({"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"private detail"}}),Some("safe-id"))));
    let error = provider
        .generate(&body, &AtomicBool::new(false), &mut |_| Ok(()))
        .unwrap_err();
    assert_eq!(error.status, 429);
    assert!(!error.public().to_string().contains("private detail"));
    assert_eq!(gateway.calls.lock().unwrap().len(), 3);
    let _guard = provider.inference.lock().unwrap();
    assert_eq!(
        provider
            .generate(&body, &AtomicBool::new(false), &mut |_| Ok(()))
            .unwrap_err()
            .status,
        429
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), 3);
}
#[test]
fn revoked_scope_model_mismatch_disconnect_uncertainty_and_key_rotation_are_explicit() {
    let (provider, vault, gateway) = fixture();
    connect(&provider);
    let stop = AtomicBool::new(false);
    assert_eq!(
        provider
            .generate(
                &json!({"model":"unavailable","input":"hi"}),
                &stop,
                &mut |_| Ok(())
            )
            .unwrap_err()
            .code,
        "model_unavailable"
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
    provider
        .lock()
        .unwrap()
        .record
        .profiles
        .get_mut("synthetic-client")
        .unwrap()
        .scopes
        .clear();
    assert_eq!(
        provider.models(&stop).unwrap_err().code,
        "plan_permission_required"
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
    gateway.replies.lock().unwrap().push_back(Err(Error::new(
        "connection_error",
        "无法连接官方服务",
        502,
    )));
    let result = provider.disconnect(&stop).unwrap();
    assert_eq!(
        result,
        json!({"local_cleared":true,"remote_revocation_confirmed":false})
    );
    assert_eq!(provider.status().unwrap()["connected"], false);
    let old = provider.local_key().unwrap();
    provider.rotate_key().unwrap();
    assert!(!provider.authenticate_local(&old).unwrap());
    assert!(
        provider
            .authenticate_local(&provider.local_key().unwrap())
            .unwrap()
    );
    assert!(
        !vault
            .read()
            .unwrap()
            .unwrap()
            .to_string()
            .contains("private-refresh")
    );
}
