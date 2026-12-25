use super::*;
#[derive(Default)]
struct Secrets(Mutex<Vec<u8>>);
impl SecretStorage for Secrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, b: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = b.to_vec();
        Ok(())
    }
}
struct Gateway {
    calls: Mutex<Vec<Value>>,
    supported: AtomicBool,
    removed: AtomicBool,
    received: AtomicBool,
}
impl Default for Gateway {
    fn default() -> Self {
        Self {
            calls: Mutex::new(Vec::new()),
            supported: AtomicBool::new(true),
            removed: AtomicBool::new(true),
            received: AtomicBool::new(true),
        }
    }
}
impl StatusGateway for Gateway {
    fn perform(&self, _: &AiConnection, op: StatusOperation, _: &AtomicBool) -> Result<Value> {
        use std::sync::atomic::Ordering::SeqCst;
        let (name, payload, response) = match op {
            StatusOperation::Capabilities => (
                "capabilities",
                Value::Null,
                json!({"gatewayVersion":1,"features":{"publisherStatus":if self.supported.load(SeqCst){1}else{0}}}),
            ),
            StatusOperation::Send(payload) => (
                "send",
                payload,
                if self.received.load(SeqCst) {
                    json!({"version":1,"receivedAt":123})
                } else {
                    json!({"version":1})
                },
            ),
            StatusOperation::Remove(payload) => (
                "remove",
                payload,
                json!({"version":1,"removed":self.removed.load(SeqCst)}),
            ),
        };
        self.calls
            .lock()
            .unwrap()
            .push(json!({"method":name,"payload":payload}));
        Ok(response)
    }
}
fn fixture() -> (
    tempfile::TempDir,
    Arc<Workspace>,
    Arc<Gateway>,
    StatusReporter,
) {
    let temp = tempfile::tempdir().unwrap();
    let store = Arc::new(
        Workspace::open(
            &temp.path().join("db"),
            &temp.path().join("output"),
            None,
            Arc::new(Secrets::default()),
            true,
        )
        .unwrap(),
    );
    store
        .set_secret("openai_key", Some(&"synthetic-status-key"))
        .unwrap();
    store
        .update_settings(|s| {
            s.text_provider = TextProvider::Api;
            s.ai_base_url = "https://relay.example/v1".into();
            Ok(())
        })
        .unwrap();
    let gateway = Arc::new(Gateway::default());
    let reporter = StatusReporter::new(store.clone(), gateway.clone());
    (temp, store, gateway, reporter)
}
#[test]
fn opt_in_whitelist_support_and_confirmed_deletion_preserve_original_protocol() {
    let (_temp, store, gateway, reporter) = fixture();
    let stop = AtomicBool::new(false);
    reporter.sync(&stop).unwrap();
    assert!(gateway.calls.lock().unwrap().is_empty());
    store
        .add(Job {
            title: "private drama title".into(),
            video_path: "C:\\private\\video.mp4".into(),
            google_account_id: "one".into(),
            state: JobState::Waiting,
            ..Job::default()
        })
        .unwrap();
    store
        .update_settings(|s| {
            s.google_accounts.push(GoogleAccount {
                id: "one".into(),
                label: "private label".into(),
                state: GoogleState::Connected,
                updated_at: 1.,
                channels: vec![Channel {
                    thumbnail_url: Some("https://yt3.googleusercontent.com/private-avatar".into()),
                    id: format!("UC{}", "a".repeat(22)),
                    name: "公开频道".into(),
                    account_id: "one".into(),
                    account_label: "private label".into(),
                }],
            });
            Ok(())
        })
        .unwrap();
    assert!(
        reporter
            .set_enabled(true, &stop)
            .unwrap()
            .contains("已同步")
    );
    let calls = gateway.calls.lock().unwrap();
    let payload = &calls[1]["payload"];
    assert_eq!(payload["appVersion"], "0.4.1");
    assert_eq!(payload["accounts"][0]["channels"][0]["name"], "公开频道");
    assert!(!payload.to_string().contains("private"));
    assert_eq!(payload["accounts"][0]["jobs"]["running"], 1);
    assert!(!payload.to_string().contains("synthetic-status-key"));
    let installation = payload["installationId"].as_str().unwrap();
    assert_eq!(installation.len(), 36);
    drop(calls);
    assert!(
        reporter
            .set_enabled(false, &stop)
            .unwrap()
            .contains("已清除")
    );
    assert!(!store.settings().unwrap().google_status_attempted);
    gateway
        .supported
        .store(false, std::sync::atomic::Ordering::SeqCst);
    let count = gateway.calls.lock().unwrap().len();
    assert!(
        reporter
            .set_enabled(true, &stop)
            .unwrap()
            .contains("不支持")
    );
    assert_eq!(gateway.calls.lock().unwrap().len(), count + 1);
}
#[test]
fn unconfirmed_post_key_rotation_and_failed_delete_never_claim_remote_cleanup() {
    let (_temp, store, gateway, reporter) = fixture();
    let stop = AtomicBool::new(false);
    gateway
        .received
        .store(false, std::sync::atomic::Ordering::SeqCst);
    assert!(
        reporter
            .set_enabled(true, &stop)
            .unwrap()
            .contains("没有确认")
    );
    assert!(store.settings().unwrap().google_status_attempted);
    gateway
        .removed
        .store(false, std::sync::atomic::Ordering::SeqCst);
    assert!(
        reporter
            .set_enabled(false, &stop)
            .unwrap()
            .contains("清除未确认")
    );
    assert!(store.settings().unwrap().google_status_attempted);
    let removed = gateway
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c["method"] == "remove")
        .count();
    store
        .set_secret("openai_key", Some(&"rotated-key"))
        .unwrap();
    assert!(
        reporter
            .set_enabled(false, &stop)
            .unwrap()
            .contains("清除未确认")
    );
    assert_eq!(
        gateway
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|c| c["method"] == "remove")
            .count(),
        removed
    );
    assert!(!store.settings().unwrap().google_status_sync);
}
