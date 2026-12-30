//! Launch policy is a property of the actual compiled binary, not its path.
use serde_json::Value;
use std::{
    path::Path,
    process::Command,
    thread::sleep,
    time::{Duration, Instant},
};
use videohub_matrix_core::simulation::Snapshot;
use videohub_matrix_daemon::parse_command;

#[test]
fn shared_contract_matches_the_window() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../tests/fixtures/workstation.json")).unwrap();
    for row in fixture["commands"].as_array().unwrap() {
        assert_eq!(
            parse_command(row["value"].clone()).is_ok(),
            row["valid"].as_bool().unwrap(),
            "{row}"
        );
    }
    for row in fixture["snapshots"].as_array().unwrap() {
        assert_eq!(
            serde_json::from_value::<Snapshot>(row["value"].clone())
                .is_ok_and(|s| s.validate().is_ok()),
            row["valid"].as_bool().unwrap(),
            "{row}"
        );
    }
}

fn assert_refused(arguments: &[&std::ffi::OsStr], forbidden_path: &Path) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_videohub-matrix-daemon"))
        .args(arguments)
        .spawn()
        .unwrap();
    let until = Instant::now() + Duration::from_secs(3);
    loop {
        if let Some(exit) = child.try_wait().unwrap() {
            assert_eq!(exit.code(), Some(2));
            break;
        }
        if forbidden_path.exists() || Instant::now() >= until {
            let _ = child.kill();
            let _ = child.wait();
            panic!("unexpected worker activation");
        }
        sleep(Duration::from_millis(15));
    }
    assert!(!forbidden_path.exists());
}

#[test]
fn without_explicit_debug_opt_in_the_binary_cannot_open_a_workspace() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("never-created");
    assert_refused(&[path.as_os_str()], &path);
    assert_refused(
        &["--lab".as_ref(), path.as_os_str(), "--extra".as_ref()],
        &path,
    );
}

#[cfg(not(debug_assertions))]
#[tokio::test]
async fn release_refuses_lab_launch_without_creating_or_changing_storage() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("never-created");
    assert_refused(&["--lab".as_ref(), path.as_os_str()], &path);
    assert_refused(&["--station-lab".as_ref(), path.as_os_str()], &path);
    let mut client = videohub_matrix_daemon::Client::new(path.clone());
    let result = client
        .connect_or_launch(env!("CARGO_BIN_EXE_videohub-matrix-daemon").as_ref())
        .await;
    assert_eq!(result.unwrap_err(), "startupFailed");
    assert!(client.stopped().unwrap());
    assert!(!path.exists());

    let existing = temp.path().join("existing");
    std::fs::create_dir(&existing).unwrap();
    let db = existing.join("simulation.sqlite3");
    std::fs::write(&db, b"preserve").unwrap();
    assert_refused(
        &["--lab".as_ref(), existing.as_os_str()],
        &existing.join("owner.lock"),
    );
    assert_eq!(std::fs::read(db).unwrap(), b"preserve");
    assert_eq!(std::fs::read_dir(existing).unwrap().count(), 1);
}
