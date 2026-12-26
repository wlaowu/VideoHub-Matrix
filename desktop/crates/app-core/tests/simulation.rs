use std::fs;
use videohub_matrix_core::simulation::{Command, Snapshot, Status, Task, TaskStore};

#[test]
fn only_explicit_commands_and_parameters_cross_the_local_boundary() {
    let query = serde_json::from_str::<Command>(r#"{"type":"snapshot"}"#).unwrap();
    assert_eq!(query, Command::Snapshot);
    for raw in [
        r#"{"type":"snapshot","path":"other"}"#,
        r#"{"type":"start","id":"a","total":2,"completed":2}"#,
        r#"{"type":"pause","id":"a"}"#,
        r#"{"type":"resume","id":"a","revision":1,"force":true}"#,
        r#"{"type":"delete","id":"a"}"#,
    ] {
        assert!(serde_json::from_str::<Command>(raw).is_err(), "{raw}");
    }
}

fn start(id: &str, total: u32) -> Command {
    Command::Start {
        id: id.into(),
        total,
    }
}

fn snapshot(store: &mut TaskStore) -> Snapshot {
    store.execute(Command::Snapshot).unwrap()
}

#[test]
fn malformed_snapshots_cannot_replace_a_verified_view() {
    let task = Task {
        id: "local".into(),
        ahead: None,
        status: Status::Paused,
        completed: 1,
        total: 2,
        revision: 1,
    };
    let valid = Snapshot {
        version: 1,
        tasks: vec![task.clone()],
    };
    valid.validate().unwrap();
    for invalid in [
        Snapshot {
            version: 2,
            tasks: vec![],
        },
        Snapshot {
            version: 1,
            tasks: vec![task.clone(), task.clone()],
        },
        Snapshot {
            version: 1,
            tasks: vec![Task {
                completed: 2,
                ..task.clone()
            }],
        },
        Snapshot {
            version: 1,
            tasks: vec![Task {
                status: Status::Completed,
                ..task.clone()
            }],
        },
        Snapshot {
            version: 1,
            tasks: vec![Task {
                revision: 0,
                ..task
            }],
        },
    ] {
        assert_eq!(invalid.validate().unwrap_err().code(), "invalid");
    }
}

#[test]
fn opening_a_previous_workspace_never_creates_a_missing_checkpoint() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("removed.sqlite");
    assert!(TaskStore::open(&db).is_err());
    assert!(!db.exists());
}

#[test]
fn replayed_start_after_restart_keeps_the_original_checkpoint_and_input() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("工作站.sqlite");
    let mut store = TaskStore::create(&db).unwrap();
    assert!(snapshot(&mut store).tasks.is_empty());
    store.execute(start("demo_1", 2)).unwrap();
    store.tick().unwrap();
    drop(store);

    assert!(TaskStore::create(&db).is_err());
    let mut store = TaskStore::open(&db).unwrap();
    let restored = store.execute(start("demo_1", 2)).unwrap();
    assert_eq!(
        restored,
        Snapshot {
            version: 1,
            tasks: vec![Task {
                id: "demo_1".into(),
                ahead: None,
                status: Status::Running,
                completed: 1,
                total: 2,
                revision: 1,
            }],
        }
    );
    let mismatch = store.execute(start("demo_1", 3)).unwrap_err();
    assert_eq!(mismatch.code(), "conflict");
    store.tick().unwrap();
    store.tick().unwrap();
    let finished = store.execute(start("demo_1", 2)).unwrap();
    assert_eq!(finished.tasks[0].status, Status::Completed);
    assert_eq!(
        (finished.tasks[0].completed, finished.tasks[0].revision),
        (2, 2)
    );
    let pause = Command::Pause {
        id: "demo_1".into(),
        revision: 2,
    };
    assert_eq!(store.execute(pause).unwrap_err().code(), "conflict");
    assert_eq!(snapshot(&mut store), finished);
}

#[test]
fn paused_task_yields_its_slot_and_stale_controls_do_not_override_newer_state() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("queue.sqlite");
    let mut store = TaskStore::create(&db).unwrap();
    store.execute(start("z", 5)).unwrap();
    store.execute(start("a", 5)).unwrap();
    store.tick().unwrap();
    let pause = Command::Pause {
        id: "z".into(),
        revision: 1,
    };
    store.execute(pause.clone()).unwrap();
    drop(store);
    let mut store = TaskStore::open(&db).unwrap();
    store.tick().unwrap();
    let tasks = store.execute(start("z", 5)).unwrap().tasks;
    assert_eq!(tasks[0].status, Status::Paused);
    assert_eq!(tasks[0].revision, 2);
    assert_eq!((tasks[0].completed, tasks[1].completed), (1, 1));
    let resume = Command::Resume {
        id: "z".into(),
        revision: 2,
    };
    let resumed = store.execute(resume).unwrap();
    assert_eq!(resumed.tasks[0].status, Status::Queued);
    assert_eq!(resumed.tasks[1].status, Status::Running);
    assert_eq!(store.execute(pause).unwrap_err().code(), "conflict");
    drop(store);
    let mut store = TaskStore::open(&db).unwrap();
    assert_eq!(snapshot(&mut store), resumed);
    store.tick().unwrap();
    let tasks = snapshot(&mut store).tasks;
    assert_eq!(tasks[0].revision, 3);
    assert_eq!((tasks[0].completed, tasks[1].completed), (1, 2));
    for _ in 0..3 {
        store.tick().unwrap();
    }
    let promoted = snapshot(&mut store).tasks;
    assert_eq!(promoted[1].status, Status::Completed);
    assert_eq!(promoted[0].status, Status::Running);
    assert_eq!(promoted[0].completed, 1);
    store.tick().unwrap();
    assert_eq!(snapshot(&mut store).tasks[0].completed, 2);
}

#[test]
fn invalid_or_unknown_requests_cannot_create_or_replace_tasks() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = TaskStore::create(&dir.path().join("demo.sqlite")).unwrap();
    for command in [
        start("", 1),
        start("a/b", 2),
        start(&"a".repeat(65), 1),
        start("id", 0),
        start("id", 601),
        Command::Pause {
            id: "id".into(),
            revision: 0,
        },
        Command::Resume {
            id: "a/b".into(),
            revision: 1,
        },
    ] {
        assert_eq!(store.execute(command).unwrap_err().code(), "invalid");
    }
    let absent = Command::Resume {
        id: "id".into(),
        revision: 1,
    };
    assert_eq!(store.execute(absent).unwrap_err().code(), "notFound");
    assert!(snapshot(&mut store).tasks.is_empty());
    let id = "A_9-".repeat(16);
    for i in 1..100 {
        store.execute(start(&i.to_string(), 1)).unwrap();
    }
    let full = store.execute(start(&id, 600)).unwrap();
    assert_eq!(
        store.execute(start("extra", 1)).unwrap_err().code(),
        "capacity"
    );
    assert_eq!(store.execute(start(&id, 600)).unwrap(), full);
}

#[test]
fn unknown_corrupt_or_future_databases_are_never_reinitialized() {
    let dir = tempfile::tempdir().unwrap();
    let corrupt = dir.path().join("corrupt.sqlite");
    fs::write(&corrupt, b"broken").unwrap();
    let empty = dir.path().join("empty.sqlite");
    fs::write(&empty, b"").unwrap();
    let other = dir.path().join("other.sqlite");
    rusqlite::Connection::open(&other)
        .unwrap()
        .execute_batch("CREATE TABLE users(id)")
        .unwrap();
    let future = dir.path().join("future.sqlite");
    drop(TaskStore::create(&future).unwrap());
    rusqlite::Connection::open(&future)
        .unwrap()
        .execute_batch("PRAGMA user_version=99")
        .unwrap();
    for db in [corrupt, empty, other, future] {
        let before = fs::read(&db).unwrap();
        assert!(TaskStore::create(&db).is_err());
        let Err(error) = TaskStore::open(&db) else {
            panic!("an unknown database was opened");
        };
        assert_eq!(error.code(), "storage");
        assert_eq!(fs::read(db).unwrap(), before);
    }
}

#[test]
fn a_skipped_checkpoint_write_never_reports_uncommitted_progress() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("queue.sqlite");
    let mut store = TaskStore::create(&db).unwrap();
    let original = store.execute(start("task", 3)).unwrap();
    // Reproduce a zero-row update against the real connection without relying
    // on platform-specific disk quotas or file permissions.
    let other = rusqlite::Connection::open(&db).unwrap();
    other
        .execute_batch(
            "CREATE TRIGGER block_write BEFORE UPDATE ON tasks BEGIN SELECT RAISE(IGNORE); END",
        )
        .unwrap();
    assert_eq!(store.tick().unwrap_err().code(), "storage");
    assert_eq!(snapshot(&mut store), original);
    other.execute_batch("DROP TRIGGER block_write").unwrap();
    store.tick().unwrap();
    assert_eq!(snapshot(&mut store).tasks[0].completed, 1);
}

#[test]
fn a_busy_writer_returns_promptly_without_advancing_or_replaying_commands() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("queue.sqlite");
    let mut store = TaskStore::create(&db).unwrap();
    let original = store.execute(start("task", 3)).unwrap();
    let other = rusqlite::Connection::open(&db).unwrap();
    other.execute_batch("BEGIN IMMEDIATE").unwrap();
    let started = std::time::Instant::now();
    assert_eq!(store.tick().unwrap_err().code(), "storageBusy");
    let pause = Command::Pause {
        id: "task".into(),
        revision: 1,
    };
    assert_eq!(store.execute(pause).unwrap_err().code(), "storageBusy");
    assert!(started.elapsed() < std::time::Duration::from_secs(2));
    assert_eq!(snapshot(&mut store), original);
    other.execute_batch("ROLLBACK").unwrap();
    let saved = store.tick().unwrap();
    assert_eq!(saved.tasks[0].completed, 1);
    assert_eq!(saved.tasks[0].status, Status::Running);
    drop(store);
    assert_eq!(snapshot(&mut TaskStore::open(&db).unwrap()), saved);
}

#[test]
fn opening_an_exclusively_locked_workspace_preserves_the_original_database() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("existing.sqlite");
    let original = TaskStore::create(&db)
        .unwrap()
        .execute(start("first", 4))
        .unwrap();
    let bytes = fs::read(&db).unwrap();
    let owner = rusqlite::Connection::open(&db).unwrap();
    owner.execute_batch("BEGIN EXCLUSIVE").unwrap();
    let Err(error) = TaskStore::open(&db) else {
        panic!("a locked database must not be opened");
    };
    assert_eq!(error.code(), "storageBusy");
    assert!(TaskStore::create(&db).is_err());
    owner.execute_batch("ROLLBACK").unwrap();
    assert_eq!(fs::read(&db).unwrap(), bytes);
    assert_eq!(snapshot(&mut TaskStore::open(&db).unwrap()), original);
}

#[test]
fn a_busy_commit_rolls_back_and_only_the_next_tick_advances() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("queue.sqlite");
    let mut store = TaskStore::create(&db).unwrap();
    let original = store.execute(start("first", 2)).unwrap();
    let reader = rusqlite::Connection::open(&db).unwrap();
    // A SHARED lock permits BEGIN IMMEDIATE but prevents the final COMMIT.
    reader.execute_batch("BEGIN; SELECT * FROM tasks").unwrap();
    assert_eq!(store.tick().unwrap_err().code(), "storageBusy");
    reader.execute_batch("ROLLBACK").unwrap();
    assert_eq!(snapshot(&mut store), original);
    let saved = store.tick().unwrap();
    assert_eq!(saved.tasks[0].completed, 1);
    assert_eq!(snapshot(&mut store), saved);
}

#[test]
fn promotion_is_atomic_and_waiting_tasks_can_pause_without_preempting_the_owner() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("slots.sqlite");
    let mut store = TaskStore::create(&db).unwrap();
    for id in ["a", "b", "c"] {
        store.execute(start(id, 1)).unwrap();
    }
    let original = snapshot(&mut store);
    assert_eq!(original.tasks[1].ahead, Some(1));
    assert_eq!(original.tasks[2].ahead, Some(2));
    let other = rusqlite::Connection::open(&db).unwrap();
    other.execute_batch("CREATE TRIGGER fail_promotion BEFORE UPDATE ON tasks WHEN NEW.id='b' BEGIN SELECT RAISE(IGNORE); END").unwrap();
    assert_eq!(store.tick().unwrap_err().code(), "storage");
    assert_eq!(snapshot(&mut store), original);
    other.execute_batch("DROP TRIGGER fail_promotion").unwrap();
    let paused = store
        .execute(Command::Pause {
            id: "b".into(),
            revision: 1,
        })
        .unwrap();
    assert_eq!(paused.tasks[0].status, Status::Running);
    assert_eq!(paused.tasks[1].ahead, None);
    assert_eq!(paused.tasks[2].ahead, Some(1));
    let next = store.tick().unwrap();
    assert_eq!(next.tasks[2].status, Status::Running);
    let resumed = store
        .execute(Command::Resume {
            id: "b".into(),
            revision: 2,
        })
        .unwrap();
    assert_eq!(resumed.tasks[1].status, Status::Queued);
    assert_eq!(resumed.tasks[1].ahead, Some(1));
    assert_eq!(resumed.tasks[2].status, Status::Running);
    drop(store);
    let mut store = TaskStore::open(&db).unwrap();
    assert_eq!(snapshot(&mut store), resumed);
    let promoted = store.tick().unwrap();
    assert_eq!(promoted.tasks[1].status, Status::Running);
    assert_eq!(promoted.tasks[1].ahead, None);
    assert_eq!(promoted.tasks[2].status, Status::Completed);
    assert_eq!(snapshot(&mut store), promoted);
}

#[test]
fn existing_simulation_rows_keep_their_order_and_progress_without_a_rewrite() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("previous.sqlite");
    drop(TaskStore::create(&db).unwrap());
    let old = rusqlite::Connection::open(&db).unwrap();
    for (id, completed) in [("z", 3), ("a", 2), ("m", 1)] {
        let task = serde_json::json!({"id":id,"status":"running","revision":1,"total":6,"completed":completed});
        old.execute(
            "INSERT INTO tasks(id,state) VALUES (?1,?2)",
            [id, &task.to_string()],
        )
        .unwrap();
    }
    drop(old);
    let before = fs::read(&db).unwrap();
    let mut store = TaskStore::open(&db).unwrap();
    let s = snapshot(&mut store);
    assert_eq!(s.tasks[0].id, "z");
    assert_eq!(s.tasks[1].status, Status::Queued);
    assert_eq!(s.tasks[2].ahead, Some(2));
    assert_eq!(fs::read(&db).unwrap(), before);
    let paused = store
        .execute(Command::Pause {
            id: "z".into(),
            revision: 1,
        })
        .unwrap();
    assert_eq!(paused.tasks[1].status, Status::Running);
    assert_eq!(paused.tasks[2].ahead, Some(1));
    assert_eq!(store.tick().unwrap().tasks[1].completed, 3);
    drop(store);
    let mut store = TaskStore::open(&db).unwrap();
    let restored = snapshot(&mut store);
    assert_eq!(restored.tasks[0].completed, 3);
    assert_eq!(restored.tasks[1].completed, 3);
    assert_eq!(restored.tasks[2].completed, 1);
    restored.validate().unwrap();
}
