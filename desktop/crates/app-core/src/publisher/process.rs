use super::{Job, JobState, Stage};
use serde::{Deserialize, Serialize};
#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferDirection {
    #[default]
    Download,
    Upload,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupState {
    Scheduled,
    Retained,
    Cleaned,
}

/// Durable evidence. Display timers and estimates never establish completion.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProcessDetails {
    pub steps: Vec<ProcessStep>,
    pub transfer: Option<TransferMetrics>,
    pub cleanup: Option<CleanupStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProcessStep {
    pub stage: Stage,
    pub started_at: f64,
    pub ended_at: Option<f64>,
    pub state: StepState,
    pub message: String,
    pub transfer: Option<TransferMetrics>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    Running,
    Complete,
    Paused,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TransferMetrics {
    #[serde(default = "legacy_measurement_version")]
    pub measurement_version: u8,
    pub direction: TransferDirection,
    #[serde(default)]
    pub transfer_active: bool,
    /// Decimal strings preserve byte counts across the JavaScript boundary.
    pub received_bytes: Option<String>,
    pub total_bytes: Option<String>,
    #[serde(default)]
    pub total_estimated: bool,
    pub local_bytes: Option<String>,
    pub speed_bps: Option<f64>,
    pub average_bps: Option<f64>,
    pub eta_seconds: Option<f64>,
    pub updated_at: f64,
    pub confirmed_at: Option<f64>,
    pub retry: u32,
    pub retry_at: Option<f64>,
    pub warning: bool,
}
impl Default for TransferMetrics {
    fn default() -> Self {
        Self {
            measurement_version: 2,
            direction: TransferDirection::Download,
            transfer_active: false,
            received_bytes: None,
            total_bytes: None,
            total_estimated: false,
            local_bytes: None,
            speed_bps: None,
            average_bps: None,
            eta_seconds: None,
            updated_at: 0.0,
            confirmed_at: None,
            retry: 0,
            retry_at: None,
            warning: false,
        }
    }
}
fn legacy_measurement_version() -> u8 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CleanupStatus {
    pub state: CleanupState,
    pub due_at: Option<f64>,
    pub message: String,
    #[serde(default)]
    pub attempts: u32,
}

impl ProcessDetails {
    pub(super) fn observe(&mut self, before: &Job, job: &Job, at: f64) {
        if job.state == JobState::Queued || job.stage == Stage::None {
            return;
        }
        let active = matches!(job.state, JobState::Running | JobState::Waiting);
        if !active && job.state == before.state && job.stage == before.stage {
            return;
        }
        if active && job.run_started_at != before.run_started_at {
            self.transfer = None;
            return;
        }
        let changed = self
            .steps
            .last()
            .is_none_or(|step| step.stage != job.stage || step.state != StepState::Running);
        if changed && (active || before.stage != job.stage) && job.stage != Stage::Complete {
            if let Some(step) = self.steps.last_mut()
                && step.state == StepState::Running
            {
                step.state = StepState::Complete;
                step.ended_at = Some(at);
            }
            self.steps.push(ProcessStep {
                stage: job.stage,
                started_at: at,
                ended_at: None,
                state: StepState::Running,
                message: job.message.clone(),
                transfer: None,
            });
            if self.steps.len() > 80 {
                self.steps.remove(0);
            }
        }
        if active
            && !before.state.busy()
            && before.state != JobState::Queued
            && let Some(metrics) = self.transfer.as_mut()
        {
            metrics.speed_bps = None;
            metrics.average_bps = None;
            metrics.eta_seconds = None;
            metrics.warning = false;
            metrics.retry_at = None;
        }
        if let Some(step) = self.steps.last_mut() {
            step.message = job.message.chars().take(300).collect();
            step.state = match job.state {
                JobState::Paused => StepState::Paused,
                JobState::Error => StepState::Failed,
                JobState::Ready | JobState::Done => StepState::Complete,
                _ if active => StepState::Running,
                _ => step.state,
            };
            step.ended_at = if step.state == StepState::Running {
                None
            } else {
                Some(at)
            };
        }
    }
}

/// All callers use monotonic elapsed time. A status query cannot reset the stall budget.
pub struct TransferWatch {
    local: u64,
    confirmed: u64,
    changed_at: std::time::Duration,
}

impl TransferWatch {
    pub fn new(local: u64, confirmed: u64) -> Self {
        Self {
            local,
            confirmed,
            changed_at: std::time::Duration::ZERO,
        }
    }
    pub fn idle_for(
        &mut self,
        elapsed: std::time::Duration,
        local: u64,
        confirmed: u64,
    ) -> std::time::Duration {
        if local > self.local || confirmed > self.confirmed {
            self.changed_at = elapsed;
        }
        self.local = local;
        self.confirmed = confirmed;
        elapsed.saturating_sub(self.changed_at)
    }
}
