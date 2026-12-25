use super::*;
use std::os::windows::process::CommandExt;
use std::{
    collections::BTreeMap,
    fs,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    thread,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{
    AuthorizationResult, Google, GoogleCallback, GoogleClient, GoogleConnection, GoogleGateway,
    GoogleOperation, GooglePool, GoogleReply, Job, JobState, Workspace,
};

const CHILD_ROOT: &str = "VIDEO_PUBLISHER_CLAIM_CRASH_TEST_ROOT";
const TEST: &str = "native::publisher::crash_tests::killed_claim_after_dpapi_write_resumes_without_rebinding_or_changing_source";
const OAUTH_CHILD_ROOT: &str = "VIDEO_PUBLISHER_OAUTH_CRASH_TEST_ROOT";
const OAUTH_TEST: &str = "native::publisher::crash_tests::killed_oauth_after_dpapi_write_preserves_old_binding_and_never_publishes_orphan";
const CLIENT_ID: &str = "synthetic-crash.apps.googleusercontent.com";
const OTHER_CLIENT_ID: &str = "synthetic-other-crash.apps.googleusercontent.com";
const CLIENT_SECRET: &str = "synthetic-crash-client-secret";
const ORIGINAL_CHANNEL: &str = "UC-synthetic-original";
const OTHER_CHANNEL: &str = "UC-synthetic-other";
const ORIGINAL_TOKEN: &str = "synthetic-original-access-token";
const INTERRUPTED_TOKEN: &str = "synthetic-interrupted-access-token";
const RETRIED_TOKEN: &str = "synthetic-retried-access-token";

struct CheckpointVault {
    inner: DpapiVault,
    marker: PathBuf,
    stop_at_token: Option<&'static str>,
}
impl SecretStorage for CheckpointVault {
    fn read(&self) -> Result<Vec<u8>> {
        self.inner.read()
    }
    fn seal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        self.inner.seal(value, entropy)
    }
    fn unseal(&self, value: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        self.inner.unseal(value, entropy)
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        self.inner.write(value)?;
        let checkpoint = self.stop_at_token.is_none_or(|token| {
            let records: serde_json::Value = serde_json::from_slice(value).unwrap();
            records.as_object().unwrap().iter().any(|(key, entry)| {
                key.starts_with("google_credentials_") && entry["token"]["access_token"] == token
            })
        });
        if checkpoint {
            // Persist the actual encrypted file, then stop before the caller can commit SQL.
            // Publish only a complete checkpoint to the parent polling is_file().
            let pending = self.marker.with_extension("pending");
            fs::write(&pending, b"vault-file-committed")?;
            fs::rename(pending, &self.marker)?;
            loop {
                thread::park();
            }
        }
        Ok(())
    }
}
struct OwnedChild(Child);
impl Drop for OwnedChild {
    fn drop(&mut self) {
        // This exact child handle belongs to this test; never search or kill by process name.
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn account(root: &Path) -> DesktopAccount {
    let account = DesktopAccount::open(
        &root.join("new"),
        Arc::new(DpapiVault::new(
            root.join("new/account"),
            "synthetic-crash-login",
        )),
        Arc::new(super::legacy_tests::LocalAccount),
    )
    .unwrap();
    if account.status().unwrap().has_saved_session {
        account.refresh().unwrap();
    } else {
        account
            .login("test@example.test", "synthetic-password")
            .unwrap();
    }
    account
}
fn target_vault(root: &Path, account: &DesktopAccount) -> DpapiVault {
    DpapiVault::new(
        root.join("new/profiles")
            .join(account.profile_key().unwrap())
            .join("secure"),
        "VideoPublisherDesktop.Workspace.v1",
    )
}
fn source_vault(root: &Path) -> DpapiVault {
    DpapiVault::new(root.join("old/secure"), "VideoPublisher.PersonalLocalAI.v1")
}
fn spawn_child(root: &Path, variable: &str, test: &str) -> OwnedChild {
    let executable = std::env::current_exe().unwrap().canonicalize().unwrap();
    assert!(
        executable.starts_with(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../target")
                .canonicalize()
                .unwrap()
        )
    );
    OwnedChild(
        Command::new(executable)
            .args(["--exact", test, "--nocapture"])
            .env(variable, root)
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .creation_flags(0x08000000)
            .spawn()
            .unwrap(),
    )
}
fn kill_after_secure_checkpoint(root: &Path, child: &mut OwnedChild) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !root.join("checkpoint").is_file() {
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "owned child exited before the checkpoint"
        );
        assert!(
            Instant::now() < deadline,
            "owned child did not reach the checkpoint"
        );
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(
        fs::read(root.join("checkpoint")).unwrap(),
        b"vault-file-committed"
    );
    child.0.kill().unwrap();
    assert!(!child.0.wait().unwrap().success());
}

#[test]
fn killed_claim_after_dpapi_write_resumes_without_rebinding_or_changing_source() {
    if let Some(supplied) = std::env::var_os(CHILD_ROOT) {
        let root = PathBuf::from(supplied).canonicalize().unwrap();
        assert_eq!(
            root.parent(),
            Some(std::env::temp_dir().canonicalize().unwrap().as_path())
        );
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("vp-claim-crash-")
        );
        let account = account(&root);
        let target = account
            .open_workspace(
                &root.join("output"),
                Arc::new(CheckpointVault {
                    inner: target_vault(&root, &account),
                    marker: root.join("checkpoint"),
                    stop_at_token: None,
                }),
            )
            .unwrap();
        account
            .claim_legacy_from(
                &target,
                true,
                &source_vault(&root),
                &root.join("output"),
                &root.join("old"),
            )
            .unwrap();
        panic!("child must remain at the secure-write checkpoint until its owner terminates it");
    }
    let temporary = tempfile::Builder::new()
        .prefix("vp-claim-crash-")
        .tempdir()
        .unwrap();
    let root = temporary.path().canonicalize().unwrap();
    let source = Workspace::open(
        &root.join("old"),
        &root.join("output"),
        None,
        Arc::new(source_vault(&root)),
        false,
    )
    .unwrap();
    let client = GoogleClient {
        client_id: "synthetic-crash.apps.googleusercontent.com".into(),
        client_secret: "synthetic-crash-client-secret".into(),
    };
    source.set_secret("google_client", Some(&client)).unwrap();
    source.save_google_application(&client).unwrap();
    let job = source
        .add(Job {
            state: JobState::Waiting,
            ..Default::default()
        })
        .unwrap();
    drop(source);
    let original = fs::read(root.join("old/workspace.sqlite3")).unwrap();
    let original_cipher = fs::read(root.join("old/secure/credentials.dpapi")).unwrap();
    let mut child = spawn_child(&root, CHILD_ROOT, TEST);
    kill_after_secure_checkpoint(&root, &mut child);
    let account = account(&root);
    let target = account
        .open_workspace(
            &root.join("output"),
            Arc::new(target_vault(&root, &account)),
        )
        .unwrap();
    assert!(target.jobs().unwrap().is_empty());
    assert!(target.google_applications().unwrap().is_empty());
    assert!(
        target
            .secret::<GoogleClient>("google_client")
            .unwrap()
            .is_some()
    );
    account
        .claim_legacy_from(
            &target,
            true,
            &source_vault(&root),
            &root.join("output"),
            &root.join("old"),
        )
        .unwrap();
    assert_eq!(target.get(&job.id).unwrap().state, JobState::Paused);
    assert_eq!(target.jobs().unwrap().len(), 1);
    assert_eq!(
        target
            .google_application(&client.client_id)
            .unwrap()
            .client_secret,
        client.client_secret
    );
    assert!(
        account
            .claim_legacy_from(
                &target,
                true,
                &source_vault(&root),
                &root.join("output"),
                &root.join("old")
            )
            .unwrap()
            .already_claimed
    );
    assert_eq!(
        fs::read(root.join("old/workspace.sqlite3")).unwrap(),
        original
    );
    assert_eq!(
        fs::read(root.join("old/secure/credentials.dpapi")).unwrap(),
        original_cipher
    );
}

struct ImmediateCallback;
impl GoogleCallback for ImmediateCallback {
    fn redirect_url(&self) -> String {
        "http://127.0.0.1:54321/callback".into()
    }
    fn receive(&mut self, state: &str, stop: &AtomicBool) -> Result<String> {
        assert!(!state.is_empty());
        assert!(!stop.load(Ordering::SeqCst));
        Ok("synthetic-crash-authorization-code".into())
    }
}
struct LocalGoogle {
    client_id: &'static str,
    token: &'static str,
    channel: &'static str,
    opened: AtomicUsize,
    exchanges: AtomicUsize,
}
impl LocalGoogle {
    fn new(token: &'static str, channel: &'static str) -> Arc<Self> {
        Arc::new(Self {
            client_id: if channel == OTHER_CHANNEL {
                OTHER_CLIENT_ID
            } else {
                CLIENT_ID
            },
            token,
            channel,
            opened: AtomicUsize::new(0),
            exchanges: AtomicUsize::new(0),
        })
    }
}
fn google_reply(body: serde_json::Value) -> GoogleReply {
    GoogleReply {
        status: 200,
        body,
        location: String::new(),
        range: String::new(),
    }
}
impl GoogleGateway for LocalGoogle {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        panic!("the explicit or account-bound application must be used")
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        Ok(Box::new(ImmediateCallback))
    }
    fn open_browser(&self, url: &str) -> Result<()> {
        let url = url::Url::parse(url).unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        assert!(
            url.query_pairs()
                .any(|(key, value)| key == "client_id" && value == self.client_id)
        );
        self.opened.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
    fn token(
        &self,
        _: &str,
        fields: &BTreeMap<String, String>,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        assert_eq!(fields["grant_type"], "authorization_code");
        assert_eq!(fields["code"], "synthetic-crash-authorization-code");
        assert_eq!(fields["client_id"], self.client_id);
        assert_eq!(fields["client_secret"], CLIENT_SECRET);
        self.exchanges.fetch_add(1, Ordering::SeqCst);
        Ok(google_reply(serde_json::json!({
            "access_token":self.token,"refresh_token":"synthetic-crash-refresh",
            "scope":"https://www.googleapis.com/auth/youtube.force-ssl","expires_in":3600
        })))
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        panic!("the crash test must never revoke an account")
    }
    fn perform(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        assert!(matches!(
            operation,
            GoogleOperation::ChannelsMine { page: None }
        ));
        assert_eq!(connection.token, self.token);
        Ok(google_reply(serde_json::json!({"items":[{
            "id":self.channel,"snippet":{"title":"synthetic crash channel"}
        }]})))
    }
}
fn complete_authorization(google: &Arc<Google>, gateway: &LocalGoogle, expected: &str) -> String {
    let attempt = google
        .connect(
            expected,
            if expected.is_empty() {
                gateway.client_id
            } else {
                ""
            },
        )
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let id = loop {
        if let Some(result) = google.authorization_status().unwrap().result {
            match result {
                AuthorizationResult::Connected {
                    attempt_id,
                    account_id,
                } => {
                    assert_eq!(Some(attempt_id), attempt.attempt_id);
                    break account_id;
                }
                _ => panic!("synthetic authorization did not commit"),
            }
        }
        assert!(
            Instant::now() < deadline,
            "synthetic authorization timed out"
        );
        thread::sleep(Duration::from_millis(10));
    };
    while Arc::strong_count(google) > 1 {
        assert!(
            Instant::now() < deadline,
            "authorization worker did not exit"
        );
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(gateway.opened.load(Ordering::SeqCst), 1);
    assert_eq!(gateway.exchanges.load(Ordering::SeqCst), 1);
    id
}

#[test]
fn killed_oauth_after_dpapi_write_preserves_old_binding_and_never_publishes_orphan() {
    if let Some(supplied) = std::env::var_os(OAUTH_CHILD_ROOT) {
        let root = PathBuf::from(supplied).canonicalize().unwrap();
        assert_eq!(
            root.parent(),
            Some(std::env::temp_dir().canonicalize().unwrap().as_path())
        );
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("vp-google-crash-")
        );
        let expected = fs::read_to_string(root.join("expected-account")).unwrap();
        let account = account(&root);
        let store = Arc::new(
            account
                .open_workspace(
                    &root.join("output"),
                    Arc::new(CheckpointVault {
                        inner: target_vault(&root, &account),
                        marker: root.join("checkpoint"),
                        stop_at_token: Some(INTERRUPTED_TOKEN),
                    }),
                )
                .unwrap(),
        );
        let channel = if expected.is_empty() {
            OTHER_CHANNEL
        } else {
            ORIGINAL_CHANNEL
        };
        let gateway = LocalGoogle::new(INTERRUPTED_TOKEN, channel);
        let google = Arc::new(Google::new(store, gateway.clone()));
        google
            .connect(
                &expected,
                if expected.is_empty() {
                    gateway.client_id
                } else {
                    ""
                },
            )
            .unwrap();
        // The authorization worker stops in CheckpointVault. Keep this exact child alive.
        loop {
            thread::park();
        }
    }
    for reauthorize in [true, false] {
        let temporary = tempfile::Builder::new()
            .prefix("vp-google-crash-")
            .tempdir()
            .unwrap();
        let root = temporary.path().canonicalize().unwrap();
        let (original, job_id, cipher) = {
            let account = account(&root);
            let store = Arc::new(
                account
                    .open_workspace(
                        &root.join("output"),
                        Arc::new(target_vault(&root, &account)),
                    )
                    .unwrap(),
            );
            let gateway = LocalGoogle::new(ORIGINAL_TOKEN, ORIGINAL_CHANNEL);
            let google = Arc::new(Google::new(store.clone(), gateway.clone()));
            google.save_client(CLIENT_ID, CLIENT_SECRET).unwrap();
            let original = complete_authorization(&google, &gateway, "");
            if !reauthorize {
                google.save_client(OTHER_CLIENT_ID, CLIENT_SECRET).unwrap();
            }
            GooglePool::new(&store)
                .select(ORIGINAL_CHANNEL, &original)
                .unwrap();
            let job = store
                .add(Job {
                    google_account_id: original.clone(),
                    channel_id: ORIGINAL_CHANNEL.into(),
                    ..Default::default()
                })
                .unwrap();
            let cipher = fs::read(
                root.join("new/profiles")
                    .join(account.profile_key().unwrap())
                    .join("secure/credentials.dpapi"),
            )
            .unwrap();
            (original, job.id, cipher)
        };
        fs::write(
            root.join("expected-account"),
            if reauthorize { original.as_str() } else { "" },
        )
        .unwrap();
        let mut child = spawn_child(&root, OAUTH_CHILD_ROOT, OAUTH_TEST);
        kill_after_secure_checkpoint(&root, &mut child);
        let account = account(&root);
        let vault = Arc::new(target_vault(&root, &account));
        let new_cipher = fs::read(
            root.join("new/profiles")
                .join(account.profile_key().unwrap())
                .join("secure/credentials.dpapi"),
        )
        .unwrap();
        assert_ne!(cipher, new_cipher);
        assert!(
            !new_cipher
                .windows(INTERRUPTED_TOKEN.len())
                .any(|v| v == INTERRUPTED_TOKEN.as_bytes())
        );
        let records: serde_json::Value = serde_json::from_slice(&vault.read().unwrap()).unwrap();
        assert!(records.as_object().unwrap().iter().any(|(key, record)| {
            key.starts_with("google_credentials_")
                && record["token"]["access_token"] == INTERRUPTED_TOKEN
        }));
        let store = Arc::new(account.open_workspace(&root.join("output"), vault).unwrap());
        let settings = store.settings().unwrap();
        assert_eq!(settings.google_accounts.len(), 1);
        assert_eq!(settings.google_accounts[0].id, original);
        assert_eq!(settings.selected_google_account, original);
        assert_eq!(settings.selected_channel, ORIGINAL_CHANNEL);
        assert_eq!(
            store
                .google_account_token(&original)
                .unwrap()
                .unwrap()
                .access_token,
            ORIGINAL_TOKEN
        );
        assert_eq!(
            store
                .google_account_client(&original)
                .unwrap()
                .unwrap()
                .client_secret,
            CLIENT_SECRET
        );
        assert_eq!(store.get(&job_id).unwrap().google_account_id, original);
        assert_eq!(store.get(&job_id).unwrap().channel_id, ORIGINAL_CHANNEL);
        let channel = if reauthorize {
            ORIGINAL_CHANNEL
        } else {
            OTHER_CHANNEL
        };
        let gateway = LocalGoogle::new(RETRIED_TOKEN, channel);
        let google = Arc::new(Google::new(store.clone(), gateway.clone()));
        let status = google.authorization_status().unwrap();
        assert!(!status.waiting);
        assert!(status.result.is_none());
        assert_eq!(gateway.opened.load(Ordering::SeqCst), 0);
        assert_eq!(gateway.exchanges.load(Ordering::SeqCst), 0);
        let retried =
            complete_authorization(&google, &gateway, if reauthorize { &original } else { "" });
        assert_eq!(retried == original, reauthorize);
        assert_eq!(
            store
                .google_account_client(&original)
                .unwrap()
                .unwrap()
                .client_id,
            CLIENT_ID
        );
        assert_eq!(
            store
                .google_account_client(&retried)
                .unwrap()
                .unwrap()
                .client_id,
            gateway.client_id
        );
        assert_eq!(
            store
                .google_account_token(&retried)
                .unwrap()
                .unwrap()
                .access_token,
            RETRIED_TOKEN
        );
        drop(google);
        drop(store);
        let reopened = account
            .open_workspace(
                &root.join("output"),
                Arc::new(target_vault(&root, &account)),
            )
            .unwrap();
        let settings = reopened.settings().unwrap();
        assert_eq!(
            settings.google_accounts.len(),
            if reauthorize { 1 } else { 2 }
        );
        assert_eq!(settings.selected_google_account, original);
        assert_eq!(settings.selected_channel, ORIGINAL_CHANNEL);
        assert_eq!(reopened.get(&job_id).unwrap().google_account_id, original);
        assert_eq!(
            reopened
                .google_account_token(&retried)
                .unwrap()
                .unwrap()
                .access_token,
            RETRIED_TOKEN
        );
        if !reauthorize {
            assert_eq!(
                reopened
                    .google_account_token(&original)
                    .unwrap()
                    .unwrap()
                    .access_token,
                ORIGINAL_TOKEN
            );
        }
    }
}
