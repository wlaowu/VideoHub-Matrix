//! Opt-in workstation lab. Its queue, database format and commands are local to
//! simulated tasks and do not describe business receipts or production jobs.
mod domain;
mod infra;
mod ops;

pub use domain::{Command, Snapshot, Status, Task, TaskError};
pub use infra::TaskStore;
