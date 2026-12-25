use super::*;
use std::{
    sync::{atomic::AtomicUsize, mpsc},
    time::{Duration, Instant},
};
mod account_flow;
struct Callback(mpsc::Receiver<()>);
impl GoogleCallback for Callback {
    fn redirect_url(&self) -> String {
        "http://127.0.0.1:54321/callback".into()
    }
    fn receive(&mut self, _: &str, stop: &AtomicBool) -> Result<String> {
        loop {
            if stop.load(Ordering::SeqCst) {
                return Err(Error::business("cancelled", "已取消"));
            }
            match self.0.recv_timeout(Duration::from_millis(10)) {
                Ok(()) => return Ok("synthetic-code".into()),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(error) => return Err(Error::internal("synthetic callback", error)),
            }
        }
    }
}
#[derive(Default)]
struct AuthorizationGateway {
    callbacks: Mutex<Vec<mpsc::Sender<()>>>,
    opened: Mutex<Vec<String>>,
    hold: AtomicBool,
    exchanges: AtomicUsize,
    returned: AtomicUsize,
    no_channel: AtomicBool,
    fail_token: AtomicBool,
    missing_refresh: AtomicBool,
    missing_scope: AtomicBool,
    fail_channels: AtomicBool,
}
impl GoogleGateway for AuthorizationGateway {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        Ok(Some(GoogleClient {
            client_id: "synthetic.apps.googleusercontent.com".into(),
            client_secret: String::new(),
        }))
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        let (tx, rx) = mpsc::channel();
        self.callbacks.lock().unwrap().push(tx);
        Ok(Box::new(Callback(rx)))
    }
    fn open_browser(&self, url: &str) -> Result<()> {
        self.opened.lock().unwrap().push(url.into());
        Ok(())
    }
    fn token(
        &self,
        _: &str,
        fields: &BTreeMap<String, String>,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        self.exchanges.fetch_add(1, Ordering::SeqCst);
        if self.fail_token.load(Ordering::SeqCst) {
            return Err(Error::business(
                "step_timeout",
                "must-not-expose-authorisation-code",
            ));
        }
        // Deliberately ignore cancellation: emulate a token response already in flight.
        wait(|| !self.hold.load(Ordering::SeqCst));
        let opened = self.opened.lock().unwrap();
        use base64::Engine;
        use sha2::Digest;
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(sha2::Sha256::digest(fields["code_verifier"].as_bytes()));
        assert!(opened.iter().any(|url| {
            let url = url::Url::parse(url).unwrap();
            let query: BTreeMap<_, _> = url.query_pairs().into_owned().collect();
            query["code_challenge"] == challenge && query["client_id"] == fields["client_id"]
        }));
        self.returned.fetch_add(1, Ordering::SeqCst);
        let mut body = json!({"access_token":"new-synthetic-token","refresh_token":"new-synthetic-refresh","scope":"https://www.googleapis.com/auth/youtube.force-ssl"});
        if self.missing_refresh.load(Ordering::SeqCst) {
            body.as_object_mut().unwrap().remove("refresh_token");
        }
        if self.missing_scope.load(Ordering::SeqCst) {
            body["scope"] = json!("https://www.googleapis.com/auth/youtube.upload");
        }
        Ok(reply(200, body))
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        panic!("unexpected revoke")
    }
    fn perform(
        &self,
        _: &GoogleConnection,
        operation: GoogleOperation,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        assert!(matches!(operation, GoogleOperation::ChannelsMine { .. }));
        if self.fail_channels.load(Ordering::SeqCst) {
            return Err(Error::business(
                "network_error",
                "must-not-expose-access-token",
            ));
        }
        Ok(reply(
            200,
            if self.no_channel.load(Ordering::SeqCst) {
                json!({"items":[]})
            } else {
                json!({"items":[{"id":"UC-new","snippet":{"title":"新频道"}}]})
            },
        ))
    }
}
fn wait(mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(4);
    while !condition() {
        assert!(Instant::now() < deadline, "condition timed out");
        std::thread::sleep(Duration::from_millis(10));
    }
}
#[test]
fn cancelled_late_exchange_cannot_commit_or_clear_new_attempt() {
    let (_dir, store, _, _, _, first) = fixture();
    let gateway = Arc::new(AuthorizationGateway::default());
    gateway.hold.store(true, Ordering::SeqCst);
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    google
        .save_client(
            "new-authorization.apps.googleusercontent.com",
            "synthetic-secret",
        )
        .unwrap();
    let attempt = google
        .connect("", "new-authorization.apps.googleusercontent.com")
        .unwrap();
    wait(|| gateway.opened.lock().unwrap().len() == 1);
    assert_eq!(
        google
            .save_client("other.apps.googleusercontent.com", "synthetic-new-secret")
            .unwrap_err()
            .code,
        "google_authorizing"
    );
    assert_eq!(
        google.start_setup("my-project-123").err().unwrap().code,
        "google_authorizing"
    );
    let duplicate = google
        .connect("", "new-authorization.apps.googleusercontent.com")
        .unwrap();
    assert_eq!(attempt.attempt_id, duplicate.attempt_id);
    assert_eq!(gateway.opened.lock().unwrap().len(), 1);
    google.reopen_authorization().unwrap();
    {
        let opened = gateway.opened.lock().unwrap();
        assert_eq!(opened[0], opened[1]);
    }
    gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
    wait(|| gateway.exchanges.load(Ordering::SeqCst) == 1);
    assert!(google.cancel_authorization().unwrap());
    google
        .connect("", "new-authorization.apps.googleusercontent.com")
        .unwrap();
    wait(|| gateway.opened.lock().unwrap().len() == 3);
    let current = google.authorization_status().unwrap().attempt_id;
    assert!(
        !google
            .cancel_authorization_for(attempt.attempt_id.as_deref().unwrap())
            .unwrap()
    );
    assert_eq!(google.authorization_status().unwrap().attempt_id, current);
    {
        let opened = gateway.opened.lock().unwrap();
        assert_ne!(opened[0], opened[2]);
    }
    gateway.hold.store(false, Ordering::SeqCst);
    wait(|| gateway.returned.load(Ordering::SeqCst) == 1);
    std::thread::sleep(Duration::from_millis(30));
    assert!(google.authorization_status().unwrap().waiting);
    assert_eq!(GooglePool::new(&store).accounts().unwrap().len(), 1);
    assert!(store.settings().unwrap().google_notice.contains("等待你"));
    assert_eq!(
        store
            .secret::<GoogleToken>(&GooglePool::slot(&first))
            .unwrap()
            .unwrap()
            .access_token,
        "first-access"
    );
    google.cancel_authorization().unwrap();
}
#[test]
fn account_without_channel_retains_existing_accounts_without_saving_new_token() {
    let (_dir, store, _, _, _, _) = fixture();
    let gateway = Arc::new(AuthorizationGateway::default());
    gateway.no_channel.store(true, Ordering::SeqCst);
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    google
        .save_client(
            "new-authorization.apps.googleusercontent.com",
            "synthetic-secret",
        )
        .unwrap();
    google
        .connect("", "new-authorization.apps.googleusercontent.com")
        .unwrap();
    wait(|| gateway.opened.lock().unwrap().len() == 1);
    gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
    wait(|| !google.authorization_status().unwrap().waiting);
    let settings = store.settings().unwrap();
    assert!(settings.google_needs_channel);
    assert!(settings.google_notice.contains("创建频道"));
    assert_eq!(settings.google_accounts.len(), 1);
    let status = google.authorization_status().unwrap();
    assert!(matches!(
        status.result,
        Some(AuthorizationResult::Error { .. })
    ));
    assert!(matches!(
        status.failure,
        Some(AuthFailure {
            stage: AuthStage::Channels,
            kind: AuthFailureKind::Validation
        })
    ));
    assert!(
        store
            .secret::<GoogleToken>("google_token")
            .unwrap()
            .is_none()
    );
    assert_eq!(
        store
            .secret::<GoogleToken>(&GooglePool::slot(&settings.google_accounts[0].id))
            .unwrap()
            .unwrap()
            .access_token,
        "first-access"
    );
}

#[test]
fn explicit_application_choice_success_and_terminal_identity_never_reopen_automatically() {
    let (_dir, store, _, _, _, _) = fixture();
    let gateway = Arc::new(AuthorizationGateway::default());
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    google
        .save_client(
            "new-authorization.apps.googleusercontent.com",
            "synthetic-secret",
        )
        .unwrap();
    assert_eq!(
        google.connect("", "").err().unwrap().code,
        "google_application_choice_required"
    );
    assert!(gateway.opened.lock().unwrap().is_empty());
    let started = google
        .connect("", "new-authorization.apps.googleusercontent.com")
        .unwrap();
    let id = started.attempt_id.unwrap();
    assert_eq!(id.len(), 32);
    wait(|| gateway.opened.lock().unwrap().len() == 1);
    gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
    wait(|| !google.authorization_status().unwrap().waiting);
    let status = google.authorization_status().unwrap();
    let Some(AuthorizationResult::Connected {
        attempt_id,
        account_id,
    }) = status.result
    else {
        panic!("this attempt must connect");
    };
    assert_eq!(attempt_id, id);
    assert_eq!(
        store
            .google_account_token(&account_id)
            .unwrap()
            .unwrap()
            .access_token,
        "new-synthetic-token"
    );
    assert_eq!(
        store
            .google_account_client(&account_id)
            .unwrap()
            .unwrap()
            .client_secret,
        "synthetic-secret"
    );
    assert!(!google.cancel_authorization().unwrap());
    assert!(google.reopen_authorization().is_err());
    for _ in 0..3 {
        assert!(!google.authorization_status().unwrap().waiting);
    }
    assert_eq!(gateway.opened.lock().unwrap().len(), 1);
}

#[test]
fn token_and_channel_failures_are_staged_safe_and_never_publish_credentials() {
    for failure in ["network", "refresh", "scope", "channels"] {
        let (_dir, store, _, _, _, first) = fixture();
        let gateway = Arc::new(AuthorizationGateway::default());
        gateway
            .fail_token
            .store(failure == "network", Ordering::SeqCst);
        gateway
            .missing_refresh
            .store(failure == "refresh", Ordering::SeqCst);
        gateway
            .missing_scope
            .store(failure == "scope", Ordering::SeqCst);
        gateway
            .fail_channels
            .store(failure == "channels", Ordering::SeqCst);
        let google = Arc::new(Google::new(store.clone(), gateway.clone()));
        google
            .save_client(
                "new-authorization.apps.googleusercontent.com",
                "synthetic-secret",
            )
            .unwrap();
        let attempt = google
            .connect("", "new-authorization.apps.googleusercontent.com")
            .unwrap()
            .attempt_id
            .unwrap();
        wait(|| gateway.opened.lock().unwrap().len() == 1);
        gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
        wait(|| !google.authorization_status().unwrap().waiting);
        let status = google.authorization_status().unwrap();
        let Some(AuthorizationResult::Error { attempt_id, .. }) = &status.result else {
            panic!("must fail");
        };
        assert_eq!(attempt_id, &attempt);
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(
            json["failure"]["stage"],
            if failure == "channels" {
                "channels"
            } else {
                "token_exchange"
            }
        );
        assert_eq!(
            json["failure"]["kind"],
            if matches!(failure, "network" | "channels") {
                "network"
            } else {
                "validation"
            }
        );
        assert!(!json.to_string().contains("must-not-expose"));
        assert!(!json.to_string().contains("new-synthetic-token"));
        assert_eq!(store.settings().unwrap().google_accounts.len(), 1);
        assert_eq!(
            store
                .google_account_token(&first)
                .unwrap()
                .unwrap()
                .access_token,
            "first-access"
        );
    }
}

#[test]
fn wrong_channel_reauthorization_keeps_original_account_and_fixed_application() {
    let (_dir, store, _, _, _, first) = fixture();
    let gateway = Arc::new(AuthorizationGateway::default());
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    google
        .save_client("other.apps.googleusercontent.com", "different-secret")
        .unwrap();
    let started = google
        .connect(&first, "other.apps.googleusercontent.com")
        .unwrap();
    wait(|| gateway.opened.lock().unwrap().len() == 1);
    let opened = url::Url::parse(&gateway.opened.lock().unwrap()[0]).unwrap();
    assert!(
        opened
            .query_pairs()
            .any(|(key, value)| key == "client_id"
                && value == "synthetic.apps.googleusercontent.com")
    );
    gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
    wait(|| !google.authorization_status().unwrap().waiting);
    let status = google.authorization_status().unwrap();
    assert!(
        matches!(status.result,Some(AuthorizationResult::Error {ref attempt_id,..}) if Some(attempt_id.as_str())==started.attempt_id.as_deref())
    );
    assert_eq!(
        store
            .google_account_token(&first)
            .unwrap()
            .unwrap()
            .access_token,
        "first-access"
    );
    assert_eq!(
        store
            .google_account_client(&first)
            .unwrap()
            .unwrap()
            .client_id,
        "synthetic.apps.googleusercontent.com"
    );
}

#[test]
fn software_session_revoked_during_exchange_never_commits_received_google_credentials() {
    struct Authority(AtomicBool);
    impl super::super::AuthorizationAuthority for Authority {
        fn with_session(
            &self,
            _: &Owner,
            commit: &mut dyn FnMut() -> Result<String>,
        ) -> Result<String> {
            if !self.0.load(Ordering::SeqCst) {
                return Err(Error::business(
                    "session_expired",
                    "软件登录已失效，请重新登录。",
                ));
            }
            commit()
        }
    }
    let root = tempfile::tempdir().unwrap();
    let owner = Owner {
        origin: "https://accounts.example.invalid".into(),
        product_id: "publisher".into(),
        account_id: "synthetic-owner".into(),
    };
    let store = Arc::new(
        Workspace::open(
            root.path(),
            root.path(),
            Some(owner),
            Arc::new(Secrets::default()),
            false,
        )
        .unwrap(),
    );
    let authority = Arc::new(Authority(AtomicBool::new(true)));
    let gateway = Arc::new(AuthorizationGateway::default());
    gateway.hold.store(true, Ordering::SeqCst);
    let google =
        Arc::new(Google::new(store.clone(), gateway.clone()).with_authority(authority.clone()));
    google
        .save_client(
            "new-authorization.apps.googleusercontent.com",
            "synthetic-secret",
        )
        .unwrap();
    google
        .connect("", "new-authorization.apps.googleusercontent.com")
        .unwrap();
    wait(|| gateway.opened.lock().unwrap().len() == 1);
    gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
    wait(|| gateway.exchanges.load(Ordering::SeqCst) == 1);
    authority.0.store(false, Ordering::SeqCst);
    gateway.hold.store(false, Ordering::SeqCst);
    wait(|| !google.authorization_status().unwrap().waiting);
    assert!(store.settings().unwrap().google_accounts.is_empty());
    assert!(matches!(
        google.authorization_status().unwrap().result,
        Some(AuthorizationResult::Error { .. })
    ));
}

#[test]
fn released_binding_allows_fresh_oauth_with_retained_disconnected_identities() {
    let (_dir, store, _, _, _, selected) = youtube_fixture();
    let pool = GooglePool::new(&store);
    let client = store.google_account_client(&selected).unwrap().unwrap();
    store.select_google_application(&client.client_id).unwrap();
    let template = pool.get(&selected).unwrap();
    let history: Vec<_> = (0..3)
        .map(|index| {
            let mut account = template.clone();
            account.id = format!("historical-{index}");
            account.state = GoogleState::Disconnected;
            // Exactly one historical row matches the channel and credentials returned by OAuth.
            account.channels[0].id = if index == 0 {
                "UC-new".into()
            } else {
                format!("UC-history-{index}")
            };
            account
        })
        .collect();
    store
        .update_settings(|s| {
            s.google_accounts.extend(history.clone());
            Ok(())
        })
        .unwrap();
    pool.remove(&selected).unwrap();
    let released = store.settings().unwrap();
    assert!(released.google_binding_released);
    assert_eq!(released.google_accounts, history);

    let gateway = Arc::new(AuthorizationGateway::default());
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    google.connect("", &client.client_id).unwrap();
    wait(|| !gateway.opened.lock().unwrap().is_empty());
    gateway.callbacks.lock().unwrap()[0].send(()).unwrap();
    wait(|| !google.authorization_status().unwrap().waiting);

    let bound = store.settings().unwrap();
    assert!(!bound.google_binding_released);
    assert_eq!(bound.selected_channel, "UC-new");
    assert_ne!(bound.selected_google_account, selected);
    assert_eq!(bound.google_accounts.len(), history.len() + 1);
    for account in &history {
        assert_ne!(account.id, bound.selected_google_account);
        assert_eq!(pool.get(&account.id).unwrap(), *account);
        assert!(store.google_account_token(&account.id).unwrap().is_none());
    }
    assert_eq!(
        store
            .google_account_token(&bound.selected_google_account)
            .unwrap()
            .unwrap()
            .access_token,
        "new-synthetic-token"
    );
    assert_eq!(
        google.connect("", &client.client_id).err().unwrap().code,
        "google_pool_limit"
    );
}

#[test]
fn only_explicit_release_of_selected_identity_allows_nonempty_history() {
    let (_dir, store, _, _, _, selected) = youtube_fixture();
    let pool = GooglePool::new(&store);
    let mut history = pool.get(&selected).unwrap();
    history.id = "history".into();
    history.state = GoogleState::Disconnected;
    store
        .update_settings(|s| {
            s.google_accounts.push(history.clone());
            Ok(())
        })
        .unwrap();
    pool.remove(&history.id).unwrap();
    assert!(!store.settings().unwrap().google_binding_released);
    pool.unavailable(&selected, GoogleState::Disconnected)
        .unwrap();
    let mut old = store.settings().unwrap();
    old.selected_google_account.clear();
    old.selected_channel.clear();
    assert!(pool.check_capacity(&old).is_err());
    old.google_binding_released = true;
    assert!(pool.check_capacity(&old).is_ok());
    old.google_accounts[0].state = GoogleState::Expired;
    assert!(pool.check_capacity(&old).is_err());
    old.google_accounts[0].state = GoogleState::Connected;
    assert!(pool.check_capacity(&old).is_err());
    old.google_accounts[0].state = GoogleState::Disconnected;
    old.selected_channel = "UC-one".into();
    assert!(pool.check_capacity(&old).is_err());
    old.selected_channel.clear();
    old.selected_google_account = selected;
    assert!(pool.check_capacity(&old).is_err());
}
