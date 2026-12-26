use serde_json::{Value, json};
use std::{fs, path::Path, time::Duration};
use tokio::time::{sleep, timeout};
use videohub_matrix_daemon::{Client, serve};

async fn exercise(directory: &Path) -> String {
    let root = directory.to_owned();
    let worker = tokio::spawn(async move { serve(&root).await });
    let mut client = Client::new(directory.to_owned());
    timeout(Duration::from_secs(5), async {
        while client.connect().await.is_err() {
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .unwrap();
    let instance = client.instance_id().unwrap().to_owned();
    let command = json!({"type":"start", "id":"not_a_log_field", "total":40});
    assert_eq!(client.request(command).await.unwrap().tasks.len(), 1);
    for _ in 0..3 {
        let mismatch = json!({"type":"start","id":"not_a_log_field","total":30});
        assert_eq!(client.request(mismatch).await.unwrap_err(), "conflict");
    }
    client.shutdown_if_running().await.unwrap();
    worker.await.unwrap().unwrap();
    instance
}

#[tokio::test]
async fn records_only_sanitized_transitions_across_restarts() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("private_workstation_name");
    let first = exercise(&root).await;
    let second = exercise(&root).await;
    let log = fs::read_to_string(root.join("diagnostics.jsonl")).unwrap();
    assert!(!log.contains("private_workstation_name"));
    assert!(!log.contains("not_a_log_field"));
    let events: Vec<Value> = log
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    for instance in [first, second] {
        let run: Vec<_> = events
            .iter()
            .filter(|event| event["instance"] == instance)
            .collect();
        assert_eq!(run.first().unwrap()["code"], "ready");
        assert_eq!(run.last().unwrap()["operation"], "shutdown");
        assert_eq!(
            run.iter()
                .filter(|e| e["operation"] == "start" && e["code"] == "conflict")
                .count(),
            1
        );
        for event in run {
            assert!(event["timestampMs"].as_u64().unwrap() > 0);
            assert_eq!(event.as_object().unwrap().len(), 5);
        }
    }
}

#[tokio::test]
async fn an_unrelated_diagnostic_file_is_untouched_and_cannot_block_recovery() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("workspace");
    exercise(&root).await;
    let log = root.join("diagnostics.jsonl");
    fs::write(&log, b"unknown").unwrap();
    exercise(&root).await;
    assert_eq!(fs::read(&log).unwrap(), b"unknown");
}

#[tokio::test]
async fn rotation_preserves_whole_events_and_the_latest_shutdown() {
    const LIMIT: usize = 64 * 1024;
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("private_workstation_name");
    exercise(&root).await;
    let log = root.join("diagnostics.jsonl");
    let previous = fs::read_to_string(&log).unwrap();
    let first = previous.split_inclusive('\n').next().unwrap();
    // The next ready event must cross the real file limit, without a slow write loop.
    fs::write(&log, first.repeat(LIMIT / first.len())).unwrap();
    let latest = exercise(&root).await;
    let text = fs::read_to_string(&log).unwrap();
    assert!(text.len() <= LIMIT && text.ends_with('\n'));
    assert!(!text.contains("not_a_log_field") && !text.contains("private_workstation_name"));
    let events: Vec<Value> = text
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let last = events.last().unwrap();
    assert_eq!(last["instance"], latest);
    assert_eq!(last["operation"], "shutdown");
    assert!(events.iter().any(|e| e["instance"] != latest));
}
