use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaidOutcome {
    NotSent,
    ConfirmedPreExecutionRejected,
    SentOutcomeUnknown,
    ReceivedPendingInstall,
    ReceivedLocalRuleRejected,
}

/// Reserved for the native direct-generation adapter. Remove before parsing provider content.
pub const AI_UPSTREAM_REQUEST_ID_FIELD: &str = "_videobuddy_upstream_request_id";

pub fn take_ai_upstream_request_id(body: &mut serde_json::Value) -> Option<String> {
    match body.as_object_mut()?.remove(AI_UPSTREAM_REQUEST_ID_FIELD)? {
        serde_json::Value::String(id) => Some(id),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub code: String,
    pub message: String,
    #[serde(skip)]
    pub diagnostic: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream_request_id: Option<String>,
    #[serde(skip)]
    pub(crate) http_status: Option<u16>,
    #[serde(skip)]
    pub(crate) paid_outcome: Option<PaidOutcome>,
    #[serde(skip)]
    pub(crate) retry_after: Option<std::time::Duration>,
    #[serde(skip)]
    pub(crate) resource_cache_terminal: bool,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn business(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            diagnostic: None,
            upstream_request_id: None,
            http_status: None,
            paid_outcome: None,
            retry_after: None,
            resource_cache_terminal: false,
        }
    }

    pub fn internal(operation: &str, cause: impl std::fmt::Display) -> Self {
        Self {
            code: "operation_failed".into(),
            message: "操作未完成，已保留原有记录，请重试。".into(),
            diagnostic: Some(format!("{operation}: {cause}")),
            upstream_request_id: None,
            http_status: None,
            paid_outcome: None,
            retry_after: None,
            resource_cache_terminal: false,
        }
    }

    pub fn with_paid_outcome(mut self, outcome: PaidOutcome) -> Self {
        self.paid_outcome = Some(outcome);
        self
    }

    pub fn with_retry_after(mut self, duration: std::time::Duration) -> Self {
        self.retry_after = Some(duration);
        self
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::StorageFull || e.raw_os_error() == Some(112) {
            Self::business("disk_full", "磁盘空间不足，请释放空间后继续。")
        } else {
            Self::internal("file", e)
        }
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::internal("database", e)
    }
}
impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Self::internal("data format", e)
    }
}
