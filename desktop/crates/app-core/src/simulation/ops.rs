//! Only pure simulation steps are automatically resumable. External operations
//! require their own acknowledgement and recovery rules.
use super::{Command, Snapshot, Status, Task, TaskError, domain::MAX_TASKS};

impl Snapshot {
    pub(crate) fn apply(&mut self, command: Command) -> Result<Option<&Task>, TaskError> {
        command.validate()?;
        match command {
            Command::Snapshot => Ok(None),
            Command::Start { id, total } => {
                if let Some(task) = self.tasks.iter().find(|t| t.id == id) {
                    return if task.total == total {
                        Ok(None)
                    } else {
                        Err(TaskError::Conflict)
                    };
                }
                if self.tasks.len() >= MAX_TASKS {
                    return Err(TaskError::Capacity);
                }
                self.tasks.push(Task {
                    id,
                    status: self.available_slot(),
                    ahead: None,
                    completed: 0,
                    total,
                    revision: 1,
                });
                Ok(self.tasks.last())
            }
            Command::Pause { id, revision } => self.control(&id, revision, Status::Paused),
            Command::Resume { id, revision } => self.control(&id, revision, self.available_slot()),
        }
    }

    fn control(&mut self, id: &str, expected: u32, to: Status) -> Result<Option<&Task>, TaskError> {
        let task = self
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or(TaskError::NotFound)?;
        let allowed = match to {
            Status::Paused => matches!(task.status, Status::Queued | Status::Running),
            Status::Running | Status::Queued => task.status == Status::Paused,
            Status::Completed => false,
        };
        if task.revision != expected || !allowed {
            return Err(TaskError::Conflict);
        }
        task.transition(to)?;
        Ok(Some(task))
    }

    fn available_slot(&self) -> Status {
        if self.tasks.iter().any(|t| t.status == Status::Running) {
            Status::Queued
        } else {
            Status::Running
        }
    }

    // Keep the current owner until it pauses or finishes. Rejoining the queue
    // preserves original ordering among waiters, even after a restart.
    pub(crate) fn promote(&mut self) -> Option<&Task> {
        if self.available_slot() != Status::Running {
            return None;
        }
        let next = self.tasks.iter_mut().find(|t| t.status == Status::Queued)?;
        next.status = Status::Running;
        Some(next)
    }

    pub(crate) fn refresh_positions(&mut self) {
        let mut ahead = 0;
        for task in &mut self.tasks {
            task.ahead = (task.status == Status::Queued).then(|| {
                ahead += 1;
                ahead
            });
        }
    }

    pub(crate) fn step(&mut self) -> Result<Option<&Task>, TaskError> {
        let Some(task) = self.tasks.iter_mut().find(|t| t.status == Status::Running) else {
            return Ok(None);
        };
        task.completed += 1;
        if task.completed == task.total {
            task.transition(Status::Completed)?;
        }
        Ok(Some(task))
    }
}
