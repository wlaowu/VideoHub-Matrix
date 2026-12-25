use super::*;
use serde_json::json;

#[test]
fn writer_scrubs_secrets_in_structured_fields_and_diagnostics() {
    let directory = tempfile::tempdir().unwrap();
    let logs = Diagnostics::new(directory.path().join("logs"));
    remember_secret("raw-card-registered-for-this-test");
    let mut event = Event::new("test", "redaction");
    event.diagnostic = Some(r#"Authorization: Bearer session-secret
        "api_key":"model secret", googleAccessToken=google-secret, refresh_token=refresh-secret
        emailCode=123456 memberPassword='member password' 设备私钥=key-material
        seed: [87, 24, 65]
        raw-card-registered-for-this-test member.name@example.com C:\Users\Alice Smith\Documents\work
        https://accounts.example.test/token?code=private-query#private-fragment"#.into());
    event.data = json!({
        "nested": [{ "card_code":"card-secret", "sessionBearer":"a-secret",
            "privateKey":"device-secret", "password":"raw-password", "apiKey":"raw-ai-key",
            "access_token": "raw-access", "refresh_token": "raw-refresh",
            "verificationCode": "raw-code", "email": "member.name@example.com" }],
        "home": "/home/alice/Documents"
    });
    logs.write(event).unwrap();
    let files = logs.files(Local::now().date_naive()).unwrap();
    let line = fs::read_to_string(&files[0].path).unwrap();
    for secret in [
        "session-secret",
        "model secret",
        "google-secret",
        "refresh-secret",
        "123456",
        "87, 24, 65",
        "member password",
        "key-material",
        "raw-card-registered-for-this-test",
        "member.name",
        "Alice Smith",
        "private-query",
        "private-fragment",
        "card-secret",
        "a-secret",
        "device-secret",
        "raw-password",
        "raw-ai-key",
        "raw-access",
        "raw-refresh",
        "raw-code",
        "/home/alice",
    ] {
        assert!(!line.contains(secret), "leaked {secret}");
    }
    let record: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(record["data"]["nested"][0]["email"], "m***@example.com");
    assert_eq!(record["data"]["home"], "/home/%USERNAME%/Documents");
    assert!(
        record["diagnostic"]
            .as_str()
            .unwrap()
            .contains(r"C:\Users\%USERNAME%\Documents")
    );
    assert!(
        record["diagnostic"]
            .as_str()
            .unwrap()
            .contains("https://accounts.example.test")
    );
    assert_eq!(record["session_id"], logs.session_id.to_string());
    assert!(chrono::DateTime::parse_from_rfc3339(record["time_local"].as_str().unwrap()).is_ok());
    assert!(record["time_utc"].as_str().unwrap().ends_with('Z'));
}

#[test]
fn rotation_applies_size_limit_and_removes_expired_files() {
    let directory = tempfile::tempdir().unwrap();
    let logs = Diagnostics::new(directory.path().join("logs"));
    logs.ensure_directory().unwrap();
    let today = Local::now().date_naive();
    let old = logs
        .directory
        .join(format!("runtime-{}.0000.jsonl", today - Days::new(14)));
    fs::write(&old, "expired").unwrap();
    let current = logs.directory.join(format!("runtime-{today}.0000.jsonl"));
    fs::File::create(&current)
        .unwrap()
        .set_len(FILE_LIMIT)
        .unwrap();
    logs.write(Event::new("test", "rotation")).unwrap();
    assert!(!old.exists());
    assert_eq!(logs.files(today).unwrap().len(), 2);
    assert_eq!(current.metadata().unwrap().len(), FILE_LIMIT);
}

#[test]
fn bundle_has_only_retained_logs_and_clean_support_data() {
    use std::io::Read;
    let directory = tempfile::tempdir().unwrap();
    let logs = Diagnostics::new(directory.path().join("logs"));
    logs.ensure_directory().unwrap();
    fs::write(logs.directory.join("app.log"), "previous-format-secret").unwrap();
    let mut header = Event::new("test", "session_start");
    header.data = json!({ "app_version": "test-version" });
    logs.write(header).unwrap();
    let destination = directory.path().join("diagnostics.zip");
    logs.export(
        &destination,
        json!({ "integration": { "api_key": "private-setting" } }),
        &[json!({ "task_id": "fixture-task", "stage": "text" })],
    )
    .unwrap();
    assert!(logs.export(&destination, Value::Null, &[]).is_err());
    let mut archive = zip::ZipArchive::new(File::open(destination).unwrap()).unwrap();
    assert_eq!(archive.len(), 4);
    assert!(archive.file_names().all(|name| !name.ends_with("app.log")));
    let mut read = |name| {
        let mut content = String::new();
        archive
            .by_name(name)
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        content
    };
    assert!(read("sessions.json").contains("test-version"));
    assert!(!read("settings.json").contains("private-setting"));
    assert!(read("task-history.json").contains("fixture-task"));
}

#[test]
fn rotation_caps_total_bytes_before_appending() {
    let directory = tempfile::tempdir().unwrap();
    let logs = Diagnostics::new(directory.path().join("logs"));
    logs.ensure_directory().unwrap();
    let today = Local::now().date_naive();
    for day in 1..=10 {
        let name = format!("runtime-{}.0000.jsonl", today - Days::new(day));
        File::create(logs.directory.join(name))
            .unwrap()
            .set_len(FILE_LIMIT)
            .unwrap();
    }
    logs.write(Event::new("test", "rotation")).unwrap();
    let files = logs.files(today).unwrap();
    assert_eq!(files.len(), 10);
    assert!(files.iter().map(|file| file.size).sum::<u64>() <= TOTAL_LIMIT);
    assert_eq!(files.first().unwrap().date, today - Days::new(9));
}

#[test]
fn panic_writes_a_redacted_backtrace_before_exiting() {
    const DIRECTORY: &str = "VB_TEST_DIAGNOSTIC_PANIC_DIRECTORY";
    if let Some(directory) = std::env::var_os(DIRECTORY) {
        Diagnostics::start(
            directory.into(),
            "test-version",
            Some("https://example.test/private-path?secret=hidden"),
        );
        panic!("fixture panic api_key=panic-secret");
    }
    let directory = tempfile::tempdir().unwrap();
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "diagnostics::tests::panic_writes_a_redacted_backtrace_before_exiting",
        ])
        .env(DIRECTORY, directory.path())
        .output()
        .unwrap();
    assert_eq!(child.status.code(), Some(1));
    let logs = Diagnostics::new(directory.path().into());
    let files = logs.files(Local::now().date_naive()).unwrap();
    let content = fs::read_to_string(&files[0].path).unwrap();
    let records: Vec<Value> = content
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(records[0]["event"], "session_start");
    assert_eq!(records[0]["data"]["access_origin"], "https://example.test");
    assert_eq!(records[1]["event"], "panic");
    assert_eq!(records[1]["level"], "error");
    let diagnostic = records[1]["diagnostic"].as_str().unwrap();
    assert!(diagnostic.contains("fixture panic"));
    assert!(diagnostic.contains("std::") || diagnostic.contains("0:"));
    assert!(!content.contains("panic-secret"));
    assert!(!content.contains("private-path"));
}
