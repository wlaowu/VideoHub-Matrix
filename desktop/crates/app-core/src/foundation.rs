//! Small, business-neutral primitives shared by the Desktop layers.
//!
//! This module deliberately contains rules and durable projections only. It
//! does not know about Tauri, HTTP clients, credentials, or supplier URLs.
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, io};

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCategory {
    Invalid,
    Permission,
    Conflict,
    Timeout,
    RateLimited,
    Storage,
    Network,
    Protocol,
    Unavailable,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum UserState {
    Ready,
    Review,
    Paused,
    Offline,
    Denied,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FoundationError {
    pub category: ErrorCategory,
    pub code: String,
    pub retryable: bool,
    pub user_state: UserState,
}

impl FoundationError {
    pub fn from_code(code: &str) -> Self {
        let (category, retryable, user_state) = match code {
            "invalid" => (ErrorCategory::Invalid, false, UserState::Review),
            "denied" | "disabled" => (ErrorCategory::Permission, false, UserState::Denied),
            "stale" | "conflict" => (ErrorCategory::Conflict, false, UserState::Review),
            "busy" | "rate_limited" => (ErrorCategory::RateLimited, true, UserState::Paused),
            "timeout" | "READ_TIMEOUT" => (ErrorCategory::Timeout, true, UserState::Review),
            "storage" | "storageBusy" => (ErrorCategory::Storage, true, UserState::Review),
            "unavailable" | "offline" => (ErrorCategory::Network, true, UserState::Offline),
            "protocol" | "unknown_version" => (ErrorCategory::Protocol, false, UserState::Review),
            "paused" => (ErrorCategory::Permission, false, UserState::Paused),
            _ => (ErrorCategory::Unknown, false, UserState::Unknown),
        };
        Self {
            category,
            code: code.chars().take(96).collect(),
            retryable,
            user_state,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TaskEventKind {
    Created,
    Started,
    Progress,
    Waiting,
    Paused,
    Resumed,
    Completed,
    Failed,
    Reconciled,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TaskState {
    Queued,
    Running,
    Waiting,
    Paused,
    Completed,
    Failed,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskEvent {
    pub event_id: String,
    pub task_id: String,
    pub kind: TaskEventKind,
    pub state: TaskState,
    pub at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<FoundationError>,
}

impl TaskEvent {
    pub fn validate(&self) -> io::Result<()> {
        if !valid_id(&self.event_id)
            || !valid_id(&self.task_id)
            || self.request_id.as_deref().is_some_and(|v| !valid_id(v))
            || self.execution_id.as_deref().is_some_and(|v| !valid_id(v))
        {
            return Err(invalid());
        }
        if self.error.as_ref().is_some_and(|error| {
            error.code.is_empty() || error.code.len() > 96 || error.code.contains(['\0', '\n'])
        }) {
            return Err(invalid());
        }
        Ok(())
    }
}

/// Durable, bounded event projection. The original request and execution IDs
/// are kept as opaque IDs, never as URLs, headers, or response bodies.
pub struct TaskEventStore;

impl TaskEventStore {
    pub fn initialize(db: &Connection) -> io::Result<()> {
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS foundation_task_events(
               event_id TEXT PRIMARY KEY,
               task_id TEXT NOT NULL,
               at_ms INTEGER NOT NULL,
               payload TEXT NOT NULL
             ) STRICT;",
        )
        .map_err(|_| invalid())
    }

    pub fn append(db: &Connection, event: &TaskEvent) -> io::Result<()> {
        event.validate()?;
        let payload = serde_json::to_string(event).map_err(|_| invalid())?;
        db.execute(
            "INSERT INTO foundation_task_events(event_id,task_id,at_ms,payload)
             VALUES(?,?,?,?) ON CONFLICT(event_id) DO NOTHING",
            params![
                event.event_id,
                event.task_id,
                i64::try_from(event.at_ms).map_err(|_| invalid())?,
                payload
            ],
        )
        .map_err(|_| invalid())?;
        Ok(())
    }

    pub fn list(
        db: &Connection,
        task_id: Option<&str>,
        limit: usize,
    ) -> io::Result<Vec<TaskEvent>> {
        if limit == 0 || limit > 1000 || task_id.is_some_and(|value| !valid_id(value)) {
            return Err(invalid());
        }
        let mut statement = db
            .prepare(
                "SELECT payload FROM foundation_task_events
                 WHERE (?1 IS NULL OR task_id=?1)
                 ORDER BY at_ms,event_id LIMIT ?2",
            )
            .map_err(|_| invalid())?;
        let rows = statement
            .query_map(
                params![task_id, i64::try_from(limit).map_err(|_| invalid())?],
                |row| row.get::<_, String>(0),
            )
            .map_err(|_| invalid())?;
        rows.map(|row| {
            let payload = row.map_err(|_| invalid())?;
            let event: TaskEvent = serde_json::from_str(&payload).map_err(|_| invalid())?;
            event.validate()?;
            Ok(event)
        })
        .collect()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FeatureFlags {
    pub catalog_fallback: bool,
    pub source_classification: bool,
    pub foundation_health: bool,
}

impl Default for FeatureFlags {
    fn default() -> Self {
        Self {
            catalog_fallback: false,
            source_classification: true,
            foundation_health: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RuntimeEnvironment {
    Development,
    Production,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PolicySnapshot {
    pub schema_version: u32,
    pub revision: String,
    pub environment: RuntimeEnvironment,
    pub flags: FeatureFlags,
    pub captured_at_ms: u64,
}

impl PolicySnapshot {
    pub fn validate(&self) -> io::Result<()> {
        if self.schema_version != 1 || !valid_id(&self.revision) || self.captured_at_ms == 0 {
            return Err(invalid());
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum HealthState {
    Healthy,
    Degraded,
    Unavailable,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HealthCheck {
    pub state: HealthState,
    pub checked_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HealthSnapshot {
    pub version: u32,
    pub checked_at_ms: u64,
    pub components: BTreeMap<String, HealthCheck>,
}

impl HealthSnapshot {
    pub fn new(checked_at_ms: u64) -> Self {
        let mut components = BTreeMap::new();
        for name in [
            "desktop", "daemon", "sqlite", "network", "server", "supplier", "disk",
        ] {
            components.insert(
                name.to_owned(),
                HealthCheck {
                    state: HealthState::Unknown,
                    checked_at_ms,
                    code: None,
                },
            );
        }
        Self {
            version: 1,
            checked_at_ms,
            components,
        }
    }

    pub fn set(&mut self, name: &str, state: HealthState, code: Option<&str>) -> io::Result<()> {
        if !self.components.contains_key(name)
            || code.is_some_and(|value| value.contains(['\0', '\n']))
        {
            return Err(invalid());
        }
        self.components.get_mut(name).unwrap().state = state;
        self.components.get_mut(name).unwrap().code =
            code.map(|value| value.chars().take(96).collect());
        Ok(())
    }

    pub fn overall(&self) -> HealthState {
        if self
            .components
            .values()
            .any(|check| check.state == HealthState::Unavailable)
        {
            HealthState::Unavailable
        } else if self
            .components
            .values()
            .any(|check| check.state == HealthState::Degraded)
        {
            HealthState::Degraded
        } else if self
            .components
            .values()
            .any(|check| check.state == HealthState::Unknown)
        {
            HealthState::Unknown
        } else {
            HealthState::Healthy
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_map_to_stable_user_states() {
        assert_eq!(
            FoundationError::from_code("rate_limited").category,
            ErrorCategory::RateLimited
        );
        assert_eq!(
            FoundationError::from_code("rate_limited").user_state,
            UserState::Paused
        );
        assert!(!FoundationError::from_code("invalid").retryable);
    }

    #[test]
    fn task_events_are_bounded_and_durable() {
        let db = Connection::open_in_memory().unwrap();
        TaskEventStore::initialize(&db).unwrap();
        let event = TaskEvent {
            event_id: "event-1".into(),
            task_id: "task-1".into(),
            kind: TaskEventKind::Started,
            state: TaskState::Running,
            at_ms: 1,
            request_id: Some("request-1".into()),
            execution_id: None,
            error: None,
        };
        TaskEventStore::append(&db, &event).unwrap();
        assert_eq!(
            TaskEventStore::list(&db, Some("task-1"), 10).unwrap(),
            vec![event]
        );
        assert!(TaskEventStore::list(&db, Some("task-1"), 0).is_err());
    }

    #[test]
    fn health_overall_separates_unknown_and_unavailable() {
        let mut snapshot = HealthSnapshot::new(1);
        assert_eq!(snapshot.overall(), HealthState::Unknown);
        for name in [
            "desktop", "daemon", "sqlite", "network", "server", "supplier", "disk",
        ] {
            snapshot.set(name, HealthState::Healthy, None).unwrap();
        }
        assert_eq!(snapshot.overall(), HealthState::Healthy);
        snapshot
            .set("network", HealthState::Unavailable, Some("DNS_FAILED"))
            .unwrap();
        assert_eq!(snapshot.overall(), HealthState::Unavailable);
    }
}
