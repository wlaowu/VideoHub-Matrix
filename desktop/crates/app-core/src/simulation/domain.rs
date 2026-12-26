//! Local simulation protocol. No operation accepts a path, URL or shell command.

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Command {
    #[serde(deserialize_with = "empty_query")]
    Snapshot,
    Start {
        id: String,
        total: u32,
    },
    Pause {
        id: String,
        revision: u32,
    },
    Resume {
        id: String,
        revision: u32,
    },
}

// Serde ignores surplus fields on internally tagged unit variants.
fn empty_query<'de, D: serde::Deserializer<'de>>(data: D) -> Result<(), D::Error> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Empty {}
    Empty::deserialize(data).map(|_| ())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub version: u32,
    pub tasks: Vec<Task>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Task {
    pub id: String,
    pub status: Status,
    /// Derived from the committed queue, never persisted as a checkpoint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ahead: Option<usize>,
    pub completed: u32,
    pub total: u32,
    /// Controls compare this number. Progress alone does not invalidate a click.
    pub revision: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Running,
    Queued,
    Paused,
    Completed,
}

pub(crate) const MAX_TASKS: usize = 100;

impl Snapshot {
    pub fn validate(&self) -> Result<(), TaskError> {
        if self.version != 1 || self.tasks.len() > MAX_TASKS {
            return Err(TaskError::Invalid);
        }
        let mut ids = std::collections::HashSet::with_capacity(self.tasks.len());
        let mut running = 0;
        let mut queued = 0;
        for task in &self.tasks {
            let expected = match task.status {
                Status::Running => {
                    running += 1;
                    None
                }
                Status::Queued => {
                    queued += 1;
                    Some(queued)
                }
                _ => None,
            };
            if !task.valid_progress() || task.ahead != expected || !ids.insert(task.id.as_str()) {
                return Err(TaskError::Invalid);
            }
        }
        if running > 1 || (queued > 0 && running == 0) {
            return Err(TaskError::Invalid);
        }
        Ok(())
    }
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

impl Command {
    pub fn validate(&self) -> Result<(), TaskError> {
        match self {
            Self::Snapshot => Ok(()),
            Self::Start { id, total: 1..=600 } if valid_id(id) => Ok(()),
            Self::Pause { id, revision } | Self::Resume { id, revision }
                if valid_id(id) && *revision > 0 =>
            {
                Ok(())
            }
            _ => Err(TaskError::Invalid),
        }
    }
}

impl Task {
    fn valid_progress(&self) -> bool {
        valid_id(&self.id)
            && (1..=600).contains(&self.total)
            && self.revision > 0
            && match self.status {
                Status::Running | Status::Queued | Status::Paused => self.completed < self.total,
                Status::Completed => self.completed == self.total,
            }
    }

    pub(crate) fn valid_checkpoint(&self) -> bool {
        // Promotion does not change the allowed control (pause) or its revision.
        self.ahead.is_none()
            && self.valid_progress()
            && (self.revision % 2 == 1) == matches!(self.status, Status::Running | Status::Queued)
    }

    pub(crate) fn transition(&mut self, next: Status) -> Result<(), TaskError> {
        self.revision = self.revision.checked_add(1).ok_or(TaskError::Conflict)?;
        self.status = next;
        Ok(())
    }
}

#[derive(Debug, Error)]
pub enum TaskError {
    #[error("任务参数无效")]
    Invalid,
    #[error("任务已变化，请刷新后重试")]
    Conflict,
    #[error("未找到任务")]
    NotFound,
    #[error("无法读写当前任务库")]
    Storage,
    #[error("当前任务库正在使用中，请稍后重试")]
    StorageBusy,
    #[error("当前模拟任务已满")]
    Capacity,
}

impl TaskError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Invalid => "invalid",
            Self::Conflict => "conflict",
            Self::NotFound => "notFound",
            Self::Storage => "storage",
            Self::StorageBusy => "storageBusy",
            Self::Capacity => "capacity",
        }
    }
}
