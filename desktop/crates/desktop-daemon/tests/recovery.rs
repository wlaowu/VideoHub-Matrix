//! Only the debug binary can host the lab process. The non-debug entry is tested in entry.rs.
#![cfg(debug_assertions)]

use serde_json::json;
use std::process::{Child, Command};
use std::time::Duration;
use tokio::time::{sleep, timeout};
use videohub_matrix_core::simulation::Snapshot;
use videohub_matrix_daemon::Client;

const PROGRAM: &str = env!("CARGO_BIN_EXE_videohub-matrix-daemon");
#[cfg(unix)]
const SESSION_FILE: &str = "session.json";
#[cfg(windows)]
const SESSION_FILE: &str = "credentials.dpapi";

struct ChildGuard(Child);
impl Drop for ChildGuard {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
        }
        let _ = self.0.wait();
    }
}

fn spawn(dir: &std::path::Path) -> ChildGuard {
    ChildGuard(Command::new(PROGRAM).arg("--lab").arg(dir).spawn().unwrap())
}

async fn await_snapshot(client: &mut Client, accepts: impl Fn(&Snapshot) -> bool) -> Snapshot {
    timeout(Duration::from_secs(8), async {
        loop {
            if let Ok(s) = client.connect().await
                && accepts(&s)
            {
                return s;
            }
            sleep(Duration::from_millis(45)).await;
        }
    })
    .await
    .expect("expected a live daemon and committed progress")
}

#[tokio::test]
async fn one_writer_survives_reconnect_kill_pause_and_replay() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("隔离 workspace");
    let mut client = Client::new(path.clone());
    let mut process = spawn(&path);
    assert!(await_snapshot(&mut client, |_| true).await.tasks.is_empty());
    let mut contender = spawn(&path);
    timeout(Duration::from_secs(4), async {
        while contender.0.try_wait().unwrap().is_none() {
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .expect("another daemon took ownership");
    assert!(!contender.0.wait().unwrap().success());

    let start = json!({"type":"start","id":"a","total":6});
    let s = client.request(start.clone()).await.unwrap();
    assert_eq!(s.tasks[0].completed, 0);
    let mut second = Client::new(path.clone());
    let active = await_snapshot(&mut second, |s| s.tasks[0].completed > 0).await;
    process.0.kill().unwrap();
    process.0.wait().unwrap();
    let mut restarted = spawn(&path);
    let s = await_snapshot(&mut client, |s| {
        s.tasks[0].completed > active.tasks[0].completed
    })
    .await;
    let pause = json!({"type":"pause","id":"a","revision":s.tasks[0].revision});
    let paused = client.request(pause.clone()).await.unwrap();
    assert_eq!(
        client.request(json!({"type":"shutdown"})).await.unwrap(),
        paused
    );
    wait_exit(&mut restarted).await;
    let mut last = spawn(&path);
    assert_eq!(await_snapshot(&mut client, |_| true).await, paused);
    sleep(Duration::from_millis(700)).await;
    assert_eq!(client.request(start.clone()).await.unwrap(), paused);
    client
        .request(json!({"type":"resume","id":"a","revision":paused.tasks[0].revision}))
        .await
        .unwrap();
    assert_eq!(client.request(pause).await.unwrap_err(), "conflict");
    let completed = await_snapshot(&mut client, |s| s.tasks[0].completed == 6).await;
    assert_eq!(completed.tasks.len(), 1);
    assert_eq!(client.request(start).await.unwrap(), completed);
    client.request(json!({"type":"shutdown"})).await.unwrap();
    wait_exit(&mut last).await;
}

async fn wait_exit(child: &mut ChildGuard) {
    timeout(Duration::from_secs(4), async {
        loop {
            if let Some(status) = child.0.try_wait().unwrap() {
                assert!(status.success());
                return;
            }
            sleep(Duration::from_millis(35)).await;
        }
    })
    .await
    .expect("server did not release workspace");
}

#[tokio::test]
async fn opening_a_second_window_reuses_the_first_owned_worker() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("launch");
    let mut first = Client::new(path.clone());
    let mut other = Client::new(path.clone());
    // An unavailable worker must not be created by a write.
    assert!(
        first
            .request(json!({"type":"start","id":"ab","total":20}))
            .await
            .is_err()
    );
    assert!(!path.exists());
    let initial = first
        .connect_or_launch(std::path::Path::new(PROGRAM))
        .await
        .unwrap();
    assert!(initial.tasks.is_empty());
    first
        .request(json!({"type":"start","id":"ab","total":20}))
        .await
        .unwrap();
    drop(first);
    let reopened = other
        .connect_or_launch(std::path::Path::new("missing-program"))
        .await
        .unwrap();
    assert_eq!(reopened.tasks[0].id, "ab");
    let result = other.request(json!({"type":"shutdown"})).await.unwrap();
    assert_eq!(result.tasks.len(), 1);
    timeout(Duration::from_secs(4), async {
        while other.request(json!({"type":"snapshot"})).await.is_ok() {
            sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn previous_confirmation_cannot_control_a_replacement_and_shutdown_is_verified() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("instance");
    let mut original = Client::new(path.clone());
    original.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    let previous = original.instance_id().unwrap().to_owned();
    let workspace = original.workspace_id().unwrap().to_owned();
    assert_ne!(previous, workspace);
    let mut other = Client::new(path);
    other.connect().await.unwrap();
    assert_eq!(other.instance_id(), Some(previous.as_str()));
    other.shutdown_if_running().await.unwrap();
    other.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    assert_ne!(other.instance_id(), Some(previous.as_str()));
    assert_eq!(other.workspace_id(), Some(workspace.as_str()));
    for command in [
        json!({"type":"snapshot"}),
        json!({"type":"start","id":"stale","total":30}),
        json!({"type":"shutdown"}),
    ] {
        assert_eq!(
            original.request(command).await.unwrap_err(),
            "sessionChanged"
        );
    }
    assert_eq!(
        original.shutdown_if_running().await.unwrap_err(),
        "sessionChanged"
    );
    assert!(
        other
            .request(json!({"type":"snapshot"}))
            .await
            .unwrap()
            .tasks
            .is_empty()
    );
    other.shutdown_if_running().await.unwrap();
    assert!(other.stopped().unwrap());
    other.shutdown_if_running().await.unwrap();
}

#[tokio::test]
async fn launch_classifies_unavailable_program_missing_and_unreadable_stores() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("existing");
    let mut client = Client::new(path.clone());
    assert_eq!(
        client
            .connect_or_launch(&root.path().join("missing"))
            .await
            .unwrap_err(),
        "workerMissing"
    );
    assert!(!path.exists());
    client.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    client.shutdown_if_running().await.unwrap();
    let db = path.join("simulation.sqlite3");
    std::fs::rename(&db, root.path().join("original.sqlite")).unwrap();
    assert_eq!(
        client
            .connect_or_launch(PROGRAM.as_ref())
            .await
            .unwrap_err(),
        "storageMissing"
    );
    assert!(!db.exists());
    std::fs::write(&db, b"invalid test database").unwrap();
    assert_eq!(
        client
            .connect_or_launch(PROGRAM.as_ref())
            .await
            .unwrap_err(),
        "storage"
    );
    assert_eq!(std::fs::read(&db).unwrap(), b"invalid test database");
    client.shutdown_if_running().await.unwrap();
}

async fn create_paused_workspace(path: &std::path::Path) -> (String, serde_json::Value, Snapshot) {
    let mut client = Client::new(path.to_owned());
    client.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    let original = client.workspace_id().unwrap().to_owned();
    let start = json!({"type":"start","id":"pending","total":20});
    client.request(start.clone()).await.unwrap();
    let paused = client
        .request(json!({"type":"pause","id":"pending","revision":1}))
        .await
        .unwrap();
    client.shutdown_if_running().await.unwrap();
    (original, start, paused)
}

#[tokio::test]
async fn losing_both_identity_files_must_not_rekey_registered_tasks() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("registered");
    let (original_id, start, paused) = create_paused_workspace(&path).await;

    let marker = path.join("workspace.id");
    let session = path.join(SESSION_FILE);
    let database = path.join("simulation.sqlite3");
    let before = std::fs::read(&database).unwrap();
    let saved = root.path().join("saved-marker");
    std::fs::rename(&marker, &saved).unwrap();
    std::fs::rename(&session, root.path().join("saved-session")).unwrap();

    let mut reopened = Client::new(path);
    let result = reopened.connect_or_launch(PROGRAM.as_ref()).await;
    reopened.shutdown_if_running().await.unwrap();
    assert_eq!(result.unwrap_err(), "storage");
    assert!(!marker.exists());
    assert!(!session.exists());
    assert_eq!(std::fs::read(&database).unwrap(), before);

    // Recovering the original identity is sufficient, even after losing the session.
    std::fs::rename(saved, marker).unwrap();
    let restored = reopened.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    assert_eq!(reopened.workspace_id(), Some(original_id.as_str()));
    assert_eq!(restored, paused);
    assert_eq!(reopened.request(start).await.unwrap(), paused);
    reopened.shutdown_if_running().await.unwrap();
}

#[tokio::test]
async fn conflicting_workspace_marker_cannot_reassign_paused_tasks() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("original");
    let (original_id, start, paused) = create_paused_workspace(&path).await;

    let marker = path.join("workspace.id");
    let original = std::fs::read(&marker).unwrap();
    let session = path.join(SESSION_FILE);
    let session_bytes = std::fs::read(&session).unwrap();
    let db = path.join("simulation.sqlite3");
    let db_bytes = std::fs::read(&db).unwrap();
    let foreign = uuid::Uuid::new_v4();
    std::fs::write(&marker, foreign.as_bytes()).unwrap();

    let mut reopened = Client::new(path);
    let result = reopened.connect_or_launch(PROGRAM.as_ref()).await;
    reopened.shutdown_if_running().await.unwrap();
    assert_eq!(result.unwrap_err(), "storage");
    assert_eq!(std::fs::read(&marker).unwrap(), foreign.as_bytes());
    assert!(std::fs::read(&session).unwrap() == session_bytes);
    assert!(std::fs::read(&db).unwrap() == db_bytes);

    std::fs::write(marker, original).unwrap();
    let restored = reopened.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    assert_eq!(reopened.workspace_id(), Some(original_id.as_str()));
    assert_eq!(restored, paused);
    assert_eq!(reopened.request(start).await.unwrap(), paused);
    reopened.shutdown_if_running().await.unwrap();
}

#[tokio::test]
async fn intact_marker_does_not_authorize_overwriting_an_unreadable_session() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("unreadable");
    let mut client = Client::new(path.clone());
    client.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    client.shutdown_if_running().await.unwrap();
    let session = path.join(SESSION_FILE);
    std::fs::write(&session, b"{").unwrap();
    let result = client.connect_or_launch(PROGRAM.as_ref()).await;
    client.shutdown_if_running().await.unwrap();
    assert_eq!(result.unwrap_err(), "storage");
    assert!(std::fs::read(session).unwrap() == b"{");
}

#[tokio::test]
async fn unknown_worker_with_a_held_lock_is_never_reported_as_stopped() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("in-use");
    let mut client = Client::new(path.clone());
    client.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    client.shutdown_if_running().await.unwrap();
    let held = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path.join("owner.lock"))
        .unwrap();
    held.try_lock().unwrap();
    assert_eq!(
        client.shutdown_if_running().await.unwrap_err(),
        "shutdownPending"
    );
    assert!(!client.stopped().unwrap());
    drop(held);
    client.shutdown_if_running().await.unwrap();
}

#[tokio::test]
async fn exit_can_be_verified_while_the_last_handle_is_being_released() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("last-handle");
    let mut client = Client::new(path.clone());
    client.connect_or_launch(PROGRAM.as_ref()).await.unwrap();
    client.shutdown_if_running().await.unwrap();
    let held = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path.join("owner.lock"))
        .unwrap();
    held.try_lock().unwrap();
    assert!(!client.stopped().unwrap());
    let (result, ()) = tokio::join!(client.shutdown_if_running(), async {
        sleep(Duration::from_millis(35)).await;
        held.unlock().unwrap();
    });
    result.unwrap();
    assert!(client.stopped().unwrap());
}

// The opt-in cross-end probe supplies public sample IDs and captures the restored
// snapshot. Standalone desktop tests need no repository documentation or server.
#[tokio::test]
async fn decimal_ids_survive_daemon_ipc_and_sqlite_reopen() {
    let input = std::env::var("MATRIX_TEST_WORK_IDS").ok();
    let ids: Vec<String> = match &input {
        Some(raw) => serde_json::from_str(raw).unwrap(),
        None => ["00123", "9007199254740992", "9007199254740993"]
            .map(str::to_owned)
            .to_vec(),
    };
    assert!(!ids.is_empty() && ids.len() <= 100);
    assert!(
        ids.iter()
            .all(|id| (1..=64).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_digit()))
    );
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("decimal-ids");
    let mut client = Client::new(path.clone());
    let mut process = spawn(&path);
    let initial = await_snapshot(&mut client, |_| true).await;
    assert!(initial.tasks.is_empty());
    for id in &ids {
        let command = json!({"type":"start","id":id,"total":600});
        client.request(command).await.unwrap();
    }
    let before = client.instance_id().unwrap().to_owned();
    let workspace = client.workspace_id().unwrap().to_owned();
    client.shutdown_if_running().await.unwrap();
    wait_exit(&mut process).await;

    let mut next = spawn(&path);
    let restored = await_snapshot(&mut client, |_| true).await;
    assert_ne!(client.instance_id(), Some(before.as_str()));
    assert_eq!(client.workspace_id(), Some(workspace.as_str()));
    let actual: Vec<_> = restored.tasks.iter().map(|task| &task.id).collect();
    assert_eq!(actual, ids.iter().collect::<Vec<_>>());
    client.shutdown_if_running().await.unwrap();
    wait_exit(&mut next).await;
    if input.is_some() {
        println!(
            "MATRIX_TEST_SNAPSHOT={}",
            serde_json::to_string(&restored).unwrap()
        );
    }
}
