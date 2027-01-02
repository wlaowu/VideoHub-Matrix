//! Bounded, best-effort diagnostics. Never use the log for task recovery.
//! Only static labels, the public worker ID and numeric progress are permitted.
use super::transport::checked_metadata;
use serde::Serialize;
use std::{
    fs, io,
    io::{Read, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use videohub_matrix_core::simulation::{Snapshot, Status};

const LIMIT: usize = 64 * 1024;
const NAME: &str = "diagnostics.jsonl";

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Checkpoint {
    task_number: usize,
    completed: u32,
    total: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Event<'a> {
    source: &'static str,
    timestamp_ms: u128,
    instance: &'a str,
    operation: String,
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    checkpoint: Option<Checkpoint>,
}

pub(super) struct Log<'a> {
    root: &'a Path,
    instance: &'a str,
    current: Option<Checkpoint>,
    previous: Option<(String, String, Option<Checkpoint>)>,
}

impl<'a> Log<'a> {
    pub(super) fn new(root: &'a Path, instance: &'a str) -> Self {
        Self {
            root,
            instance,
            current: None,
            previous: None,
        }
    }

    // Use the stable task number displayed in this append-only lab queue.
    // Commands may target other tasks, so only tick events carry this context.
    pub(super) fn observe(&mut self, snapshot: &Snapshot) {
        self.current = snapshot
            .tasks
            .iter()
            .enumerate()
            .find(|(_, task)| task.status == Status::Running)
            .map(|(index, task)| Checkpoint {
                task_number: index + 1,
                completed: task.completed,
                total: task.total,
            });
    }

    pub(super) fn record(&mut self, operation: &'static str, code: &'static str) {
        let checkpoint = if operation == "tick" {
            self.current
        } else {
            None
        };
        let operation = crate::foundation::sanitize_diagnostic(operation);
        let code = crate::foundation::sanitize_diagnostic(code);
        let key = (operation.clone(), code.clone(), checkpoint);
        if self.previous == Some(key.clone()) {
            return;
        }
        let event = Event {
            source: "videohub-lab-v1",
            timestamp_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
            instance: self.instance,
            operation,
            code,
            checkpoint,
        };
        if self.save(&event).is_err() {
            tracing::warn!(event = "diagnostics_unavailable");
        } else {
            self.previous = Some(key);
        }
    }

    fn save(&self, event: &Event<'_>) -> io::Result<()> {
        let path = self.root.join(NAME);
        let mut data = Vec::new();
        if !checked_metadata(self.root)?.is_dir() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        match checked_metadata(&path) {
            Ok(m) if m.is_file() && m.len() <= LIMIT as u64 => {
                fs::File::open(&path)?
                    .take(LIMIT as u64 + 1)
                    .read_to_end(&mut data)?;
                if data.len() > LIMIT
                    || !data.ends_with(b"\n")
                    || !data
                        .split_inclusive(|&c| c == b'\n')
                        .all(|line| line.starts_with(br#"{"source":"videohub-lab-v1","#))
                {
                    return Err(io::ErrorKind::InvalidData.into());
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            _ => return Err(io::ErrorKind::InvalidData.into()),
        }
        serde_json::to_writer(&mut data, event)?;
        data.push(b'\n');
        if data.len() > LIMIT {
            // Drop old records only at line boundaries.
            let cut = data
                .iter()
                .take(LIMIT / 2)
                .rposition(|&b| b == b'\n')
                .ok_or(io::ErrorKind::InvalidData)?;
            data.drain(..=cut);
        }
        // Never open an existing file for writing, even if it's a hard link.
        let temp = self.root.join(format!("{}.tmp", uuid::Uuid::new_v4()));
        let mut file = fs::File::create_new(&temp)?;
        let saved = file.write_all(&data);
        drop(file);
        if let Err(error) = saved.and_then(|()| fs::rename(&temp, &path)) {
            let _ = fs::remove_file(&temp);
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn step_error_identifies_the_displayed_task_without_its_private_id() {
        let temp = tempfile::tempdir().unwrap();
        let mut log = Log::new(temp.path(), "worker");
        let snapshot = serde_json::from_str(
            r#"{"version":1,"tasks":[
          {"id":"first","status":"queued","ahead":1,"total":6,"completed":2,"revision":3},
          {"id":"sensitive","status":"running","total":9,"completed":4,"revision":1}
        ]}"#,
        )
        .unwrap();
        log.observe(&snapshot);
        log.record("tick", "storageBusy");
        let line = fs::read_to_string(temp.path().join(NAME)).unwrap();
        assert!(!line.contains("sensitive"));
        let entry: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(
            entry["checkpoint"],
            serde_json::json!({"taskNumber":2,"completed":4,"total":9})
        );
    }

    #[test]
    fn rotation_retains_complete_recent_events() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = Log::new(dir.path(), "worker");
        log.record("startup", "ready");
        let path = dir.path().join(NAME);
        let entry = fs::read(&path).unwrap();
        fs::write(&path, entry.repeat(LIMIT / entry.len())).unwrap();
        log.record("tick", "storageBusy");
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.len() <= LIMIT);
        let recent: Vec<serde_json::Value> = text
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert!(recent.len() > 1);
        assert_eq!(recent.last().unwrap()["code"], "storageBusy");
    }

    #[cfg(unix)]
    #[test]
    fn never_follows_or_replaces_a_link() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join(NAME);
        let outside = tempfile::tempdir().unwrap();
        let mut first = Log::new(outside.path(), "other");
        first.record("startup", "ready");
        let linked = outside.path().join(NAME);
        let before = fs::read(&linked).unwrap();
        std::os::unix::fs::symlink(&linked, &output).unwrap();
        Log::new(dir.path(), "worker").record("tick", "storageBusy");
        assert_eq!(fs::read_link(&output).unwrap(), linked);
        assert_eq!(fs::read(&linked).unwrap(), before);
    }
}
