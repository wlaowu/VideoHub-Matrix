use super::*;
use std::sync::{
    Mutex,
    atomic::{AtomicUsize, Ordering},
};

#[derive(Default)]
pub(crate) struct Source {
    files: Mutex<BTreeMap<String, (GoogleDownloadFile, Vec<u8>)>>,
    reads: AtomicUsize,
}
impl Source {
    pub(crate) fn write(&self, name: &str, bytes: &[u8]) {
        let mut files = self.files.lock().unwrap();
        let modified = files.get(name).map(|v| v.0.modified + 1).unwrap_or(1);
        files.insert(
            name.into(),
            (
                GoogleDownloadFile {
                    name: name.into(),
                    identity: name.into(),
                    size: bytes.len() as u64,
                    modified,
                    created: 1,
                },
                bytes.to_vec(),
            ),
        );
    }
}
impl GoogleDownloadSource for Source {
    fn snapshot(&self) -> Result<Vec<GoogleDownloadFile>> {
        Ok(self
            .files
            .lock()
            .unwrap()
            .values()
            .map(|v| v.0.clone())
            .collect())
    }
    fn read(&self, file: &GoogleDownloadFile) -> Result<Vec<u8>> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        Ok(self.files.lock().unwrap()[&file.name].1.clone())
    }
}
const CONFIG:&[u8]=br#"{"installed":{"client_id":"synthetic.apps.googleusercontent.com","client_secret":"synthetic-secret"}}"#;

#[test]
fn previous_files_and_unrelated_names_never_have_content_read_even_after_metadata_change() {
    let source = Source::default();
    source.write("client_secret_old.json", CONFIG);
    let now = Instant::now();
    let mut receiver = DownloadReceiver::default();
    receiver.start(&source, now).unwrap();
    source.write("unrelated.json", CONFIG);
    source.write("client_secret_old.json", b"changed old file");
    for second in [1, 3, 5] {
        assert!(
            receiver
                .poll(&source, now + Duration::from_secs(second), true)
                .unwrap()
                .is_none()
        );
    }
    assert_eq!(source.reads.load(Ordering::SeqCst), 0);
}
#[test]
fn stable_download_submits_once_and_dto_contains_no_client_or_secret() {
    let source = Source::default();
    let now = Instant::now();
    let mut receiver = DownloadReceiver::default();
    receiver.start(&source, now).unwrap();
    source.write("client_secret_new.json", CONFIG);
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(1), true)
            .unwrap()
            .is_none()
    );
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(2), true)
            .unwrap()
            .is_none()
    );
    let config = receiver
        .poll(&source, now + Duration::from_secs(3), true)
        .unwrap()
        .unwrap();
    assert_eq!(config.client_secret, "synthetic-secret");
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(5), true)
            .unwrap()
            .is_none()
    );
    assert_eq!(source.reads.load(Ordering::SeqCst), 1);
    assert!(
        !serde_json::to_string(&receiver.status(now))
            .unwrap()
            .contains("synthetic")
    );
}
#[test]
fn changing_partial_invalid_web_and_oversized_files_never_submit() {
    let source = Source::default();
    let now = Instant::now();
    let mut receiver = DownloadReceiver::default();
    receiver.start(&source, now).unwrap();
    source.write("client_secret_new.json.crdownload", CONFIG);
    receiver
        .poll(&source, now + Duration::from_secs(1), true)
        .unwrap();
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(3), true)
            .unwrap()
            .is_none()
    );
    assert_eq!(source.reads.load(Ordering::SeqCst), 0);
    source.files.lock().unwrap().clear();
    for (index, bytes) in [
        b"{partial".as_slice(),
        br#"{"web":{"client_id":"synthetic"}}"#,
        &vec![b'x'; 32769],
    ]
    .into_iter()
    .enumerate()
    {
        source.write("client_secret_new.json", bytes);
        let at = now + Duration::from_secs(10 + index as u64 * 4);
        assert!(receiver.poll(&source, at, true).unwrap().is_none());
        let reads = source.reads.load(Ordering::SeqCst);
        assert!(
            receiver
                .poll(&source, at + Duration::from_secs(2), true)
                .unwrap()
                .is_none()
        );
        if bytes.len() > 32768 {
            assert_eq!(source.reads.load(Ordering::SeqCst), reads);
        }
    }
    source.write("client_secret_new.json", CONFIG);
    receiver
        .poll(&source, now + Duration::from_secs(30), true)
        .unwrap();
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(32), true)
            .unwrap()
            .is_some()
    );
}
#[test]
fn multiple_valid_candidates_are_ambiguous_and_partial_sibling_delays_single_candidate() {
    let source = Source::default();
    let now = Instant::now();
    let mut receiver = DownloadReceiver::default();
    receiver.start(&source, now).unwrap();
    source.write("client_secret_one.json", CONFIG);
    source.write("client_secret_two.json.crdownload", CONFIG);
    receiver
        .poll(&source, now + Duration::from_secs(1), true)
        .unwrap();
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(3), true)
            .unwrap()
            .is_none()
    );
    source
        .files
        .lock()
        .unwrap()
        .remove("client_secret_two.json.crdownload");
    source.write("client_secret_two.json", CONFIG);
    receiver
        .poll(&source, now + Duration::from_secs(4), true)
        .unwrap();
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(6), true)
            .unwrap()
            .is_none()
    );
    assert!(matches!(
        receiver.status(now).state,
        GoogleSetupState::Ambiguous
    ));
    assert!(
        !serde_json::to_string(&receiver.status(now))
            .unwrap()
            .contains("synthetic-secret")
    );
}
#[test]
fn cancellation_restart_and_busy_timeout_never_reuse_or_submit_files() {
    let source = Source::default();
    let now = Instant::now();
    let mut receiver = DownloadReceiver::default();
    receiver.start(&source, now).unwrap();
    source.write("client_secret_one.json", CONFIG);
    receiver
        .poll(&source, now + Duration::from_secs(1), true)
        .unwrap();
    receiver.cancel();
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(3), true)
            .unwrap()
            .is_none()
    );
    receiver
        .start(&source, now + Duration::from_secs(4))
        .unwrap();
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(8), true)
            .unwrap()
            .is_none()
    );
    source.write("client_secret_two.json", CONFIG);
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(10), false)
            .unwrap()
            .is_none()
    );
    assert!(
        receiver
            .poll(&source, now + Duration::from_secs(905), false)
            .unwrap()
            .is_none()
    );
    assert!(matches!(
        receiver.status(now).state,
        GoogleSetupState::Timeout
    ));
    assert_eq!(source.reads.load(Ordering::SeqCst), 0);
    assert!(matches!(
        DownloadReceiver::default().status(now).state,
        GoogleSetupState::Idle
    ));
}
#[test]
fn official_steps_validate_project_and_reject_untrusted_routes() {
    assert_eq!(
        google_step_url("audience", "my-project-123").unwrap(),
        "https://console.cloud.google.com/auth/audience?project=my-project-123"
    );
    for project in [
        "Project",
        "abc",
        "project&redirect=evil",
        "x_12345",
        "a12345-",
    ] {
        assert!(google_step_url("clients", project).is_err());
    }
    assert!(google_step_url("https://untrusted.invalid", "").is_err());
    assert!(google_step_url("account", "").is_ok());
}
