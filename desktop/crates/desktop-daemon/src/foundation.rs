//! Daemon-side adapters for the Desktop minimum foundation layer.
//!
//! These helpers are transport-neutral. Business code still owns original
//! orders, permissions, and unknown-result recovery.
use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path, process::Command, time::Duration};
use videohub_matrix_core::foundation::{HealthSnapshot, HealthState};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestPolicy {
    pub connect_timeout_ms: u64,
    pub read_timeout_ms: u64,
    pub write_timeout_ms: u64,
    pub total_timeout_ms: u64,
    pub max_attempts: u8,
    pub retry_after_cap_ms: u64,
    pub breaker_failures: u8,
    pub breaker_cooldown_ms: u64,
}

impl Default for RequestPolicy {
    fn default() -> Self {
        Self {
            connect_timeout_ms: 2_000,
            read_timeout_ms: 8_000,
            write_timeout_ms: 8_000,
            total_timeout_ms: 12_000,
            max_attempts: 1,
            retry_after_cap_ms: 300_000,
            breaker_failures: 3,
            breaker_cooldown_ms: 30_000,
        }
    }
}

impl RequestPolicy {
    pub fn validate(&self) -> io::Result<()> {
        if self.connect_timeout_ms == 0
            || self.read_timeout_ms == 0
            || self.write_timeout_ms == 0
            || self.total_timeout_ms == 0
            || self.max_attempts == 0
            || self.max_attempts > 3
            || self.breaker_failures == 0
            || self.breaker_cooldown_ms == 0
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        Ok(())
    }

    pub fn total_timeout(&self) -> Duration {
        Duration::from_millis(self.total_timeout_ms)
    }

    pub fn retry_after(&self, header_ms: Option<u64>) -> Option<Duration> {
        header_ms
            .map(|value| value.min(self.retry_after_cap_ms))
            .map(Duration::from_millis)
    }

    pub fn retryable_status(&self, status: u16, result_known: bool) -> bool {
        if result_known {
            return false;
        }
        matches!(status, 408 | 425 | 429 | 500 | 502 | 503 | 504)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BreakerState {
    Closed { failures: u8 },
    Open { until_ms: u64 },
    HalfOpen,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CircuitBreaker {
    state: BreakerState,
    threshold: u8,
    cooldown_ms: u64,
}

impl CircuitBreaker {
    pub fn new(policy: &RequestPolicy) -> io::Result<Self> {
        policy.validate()?;
        Ok(Self {
            state: BreakerState::Closed { failures: 0 },
            threshold: policy.breaker_failures,
            cooldown_ms: policy.breaker_cooldown_ms,
        })
    }

    pub fn allow(&mut self, now_ms: u64) -> bool {
        match self.state {
            BreakerState::Open { until_ms } if now_ms < until_ms => false,
            BreakerState::Open { .. } => {
                self.state = BreakerState::HalfOpen;
                true
            }
            BreakerState::Closed { .. } | BreakerState::HalfOpen => true,
        }
    }

    pub fn success(&mut self) {
        self.state = BreakerState::Closed { failures: 0 };
    }

    pub fn failure(&mut self, now_ms: u64) {
        self.state = match self.state {
            BreakerState::HalfOpen => BreakerState::Open {
                until_ms: now_ms.saturating_add(self.cooldown_ms),
            },
            BreakerState::Closed { failures } => {
                let next = failures.saturating_add(1);
                if next >= self.threshold {
                    BreakerState::Open {
                        until_ms: now_ms.saturating_add(self.cooldown_ms),
                    }
                } else {
                    BreakerState::Closed { failures: next }
                }
            }
            BreakerState::Open { until_ms } => BreakerState::Open { until_ms },
        };
    }

    pub fn is_open(&self, now_ms: u64) -> bool {
        matches!(self.state, BreakerState::Open { until_ms } if now_ms < until_ms)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiskHealth {
    pub writable: bool,
    pub temp_writable: bool,
    pub free_bytes: Option<u64>,
    pub required_bytes: u64,
    pub state: HealthState,
}

impl DiskHealth {
    pub fn from_probe(
        writable: bool,
        temp_writable: bool,
        free_bytes: Option<u64>,
        required_bytes: u64,
    ) -> Self {
        let state = if !writable || !temp_writable {
            HealthState::Unavailable
        } else if free_bytes.is_some_and(|free| free < required_bytes) {
            HealthState::Degraded
        } else if free_bytes.is_none() {
            HealthState::Unknown
        } else {
            HealthState::Healthy
        };
        Self {
            writable,
            temp_writable,
            free_bytes,
            required_bytes,
            state,
        }
    }
}

fn writable_directory(path: &Path) -> io::Result<bool> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_dir() {
        return Ok(false);
    }
    let probe = path.join(format!(".vhm-resource-{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe);
    match result {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(probe);
            Ok(true)
        }
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem
            ) =>
        {
            Ok(false)
        }
        Err(error) => Err(error),
    }
}

pub fn probe_disk(root: &Path, temp: &Path, required_bytes: u64) -> io::Result<DiskHealth> {
    let writable = writable_directory(root)?;
    let temp_writable = writable_directory(temp)?;
    let free_bytes = available_bytes(root);
    Ok(DiskHealth::from_probe(
        writable,
        temp_writable,
        free_bytes,
        required_bytes,
    ))
}

#[cfg(unix)]
fn available_bytes(path: &Path) -> Option<u64> {
    let output = Command::new("df")
        .args(["-Pk", path.to_str()?])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout).ok()?;
    let line = text.lines().last()?;
    let available_kib = line.split_whitespace().nth(3)?.parse::<u64>().ok()?;
    available_kib.checked_mul(1024)
}

#[cfg(not(unix))]
fn available_bytes(_: &Path) -> Option<u64> {
    None
}

pub fn sanitize_diagnostic(value: &str) -> String {
    let lower = value.to_ascii_lowercase();
    if lower.contains("authorization")
        || lower.contains("bearer ")
        || lower.contains("token")
        || lower.contains("api_key")
        || lower.contains("apikey")
        || lower.contains("secret")
        || lower.contains("password")
    {
        return "[REDACTED]".into();
    }
    value
        .chars()
        .filter(|ch| !ch.is_control())
        .take(512)
        .collect()
}

pub fn health_snapshot(
    checked_at_ms: u64,
    disk: &DiskHealth,
    sqlite_ok: bool,
    network_ok: bool,
    server_ok: bool,
    supplier_ok: Option<bool>,
) -> HealthSnapshot {
    let mut snapshot = HealthSnapshot::new(checked_at_ms);
    let _ = snapshot.set("desktop", HealthState::Healthy, None);
    let _ = snapshot.set("daemon", HealthState::Healthy, None);
    let _ = snapshot.set(
        "sqlite",
        if sqlite_ok {
            HealthState::Healthy
        } else {
            HealthState::Unavailable
        },
        (!sqlite_ok).then_some("SQLITE_UNAVAILABLE"),
    );
    let _ = snapshot.set(
        "network",
        if network_ok {
            HealthState::Healthy
        } else {
            HealthState::Unavailable
        },
        (!network_ok).then_some("NETWORK_UNAVAILABLE"),
    );
    let _ = snapshot.set(
        "server",
        if server_ok {
            HealthState::Healthy
        } else {
            HealthState::Unavailable
        },
        (!server_ok).then_some("SERVER_UNAVAILABLE"),
    );
    let supplier_state = supplier_ok.map_or(HealthState::Unknown, |ok| {
        if ok {
            HealthState::Healthy
        } else {
            HealthState::Unavailable
        }
    });
    let _ = snapshot.set(
        "supplier",
        supplier_state,
        supplier_ok.and_then(|ok| (!ok).then_some("SUPPLIER_UNAVAILABLE")),
    );
    let _ = snapshot.set("disk", disk.state, None);
    snapshot
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn policy_caps_retry_after_and_never_retries_known_results() {
        let policy = RequestPolicy::default();
        assert_eq!(
            policy.retry_after(Some(999_999)).unwrap().as_millis(),
            300_000
        );
        assert!(policy.retryable_status(503, false));
        assert!(!policy.retryable_status(503, true));
    }

    #[test]
    fn breaker_opens_after_failures_and_recovers_after_cooldown() {
        let mut breaker = CircuitBreaker::new(&RequestPolicy::default()).unwrap();
        assert!(breaker.allow(0));
        breaker.failure(1);
        breaker.failure(2);
        assert!(breaker.allow(3));
        breaker.failure(4);
        assert!(breaker.is_open(5));
        assert!(!breaker.allow(5));
        assert!(breaker.allow(30_004));
        breaker.success();
        assert!(breaker.allow(30_005));
    }

    #[test]
    fn disk_probe_is_bounded_and_does_not_emit_paths() {
        let root = tempdir().unwrap();
        let disk = probe_disk(root.path(), root.path(), 1).unwrap();
        assert!(disk.writable && disk.temp_writable);
        #[cfg(unix)]
        assert!(disk.free_bytes.is_some());
        let text = serde_json::to_string(&disk).unwrap();
        assert!(!text.contains(root.path().to_str().unwrap()));
    }

    #[test]
    fn diagnostics_redact_credentials_and_control_bytes() {
        assert_eq!(
            sanitize_diagnostic("Authorization: Bearer abc"),
            "[REDACTED]"
        );
        assert_eq!(sanitize_diagnostic("safe\nmessage"), "safemessage");
    }

    #[test]
    fn health_snapshot_keeps_supplier_unknown_separate_from_network() {
        let disk = DiskHealth::from_probe(true, true, Some(10), 1);
        let snapshot = health_snapshot(1, &disk, true, true, true, None);
        assert_eq!(snapshot.overall(), HealthState::Unknown);
        assert_eq!(snapshot.components["network"].state, HealthState::Healthy);
        assert_eq!(snapshot.components["supplier"].state, HealthState::Unknown);
    }
}
