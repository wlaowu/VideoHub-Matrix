use super::{Error, GoogleClient, Result};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GoogleDownloadFile {
    pub name: String,
    pub identity: String,
    pub size: u64,
    pub modified: u128,
    pub created: u128,
}
pub trait GoogleDownloadSource: Send + Sync {
    fn snapshot(&self) -> Result<Vec<GoogleDownloadFile>>;
    fn read(&self, file: &GoogleDownloadFile) -> Result<Vec<u8>>;
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GoogleSetupState {
    Idle,
    Waiting,
    Received,
    Complete,
    Error,
    Cancelled,
    Timeout,
    Ambiguous,
}
#[derive(Clone, Serialize)]
pub struct GoogleSetupStatus {
    pub state: GoogleSetupState,
    pub message: String,
    pub seconds_left: u64,
    pub attempt_id: Option<String>,
    pub request_id: Option<String>,
}
pub(super) struct DownloadReceiver {
    state: GoogleSetupState,
    message: String,
    deadline: Option<Instant>,
    baseline: BTreeMap<String, GoogleDownloadFile>,
    observed: BTreeMap<String, GoogleDownloadFile>,
    unchanged_since: Option<Instant>,
    attempt: Option<String>,
    request: Option<String>,
}
impl Default for DownloadReceiver {
    fn default() -> Self {
        Self {
            state: GoogleSetupState::Idle,
            message: String::new(),
            deadline: None,
            baseline: BTreeMap::new(),
            observed: BTreeMap::new(),
            unchanged_since: None,
            attempt: None,
            request: None,
        }
    }
}
fn named(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.starts_with("client_secret")
        && !name.contains(['/', '\\', ':'])
        && (lower.ends_with(".json")
            || lower.ends_with(".json.crdownload")
            || lower.ends_with(".json.part"))
}
impl DownloadReceiver {
    pub(super) fn status(&self, now: Instant) -> GoogleSetupStatus {
        GoogleSetupStatus {
            state: self.state,
            message: self.message.clone(),
            seconds_left: if self.state == GoogleSetupState::Waiting {
                self.deadline
                    .map(|d| d.saturating_duration_since(now).as_secs())
                    .unwrap_or(0)
            } else {
                0
            },
            attempt_id: self.attempt.clone(),
            request_id: self.request.clone(),
        }
    }
    pub(super) fn start(&mut self, source: &dyn GoogleDownloadSource, now: Instant) -> Result<()> {
        let files = source.snapshot()?;
        self.baseline = files
            .into_iter()
            .filter(|file| named(&file.name))
            .map(|file| (file.name.clone(), file))
            .collect();
        self.observed.clear();
        self.unchanged_since = None;
        self.attempt = None;
        self.request = Some(super::new_id());
        self.deadline = Some(now + Duration::from_secs(900));
        self.state = GoogleSetupState::Waiting;
        self.message =
            "等待本次下载的桌面应用 JSON（15 分钟内）。可随时取消，或改用备份导入、手动填写。"
                .into();
        Ok(())
    }
    pub(super) fn finish(
        &mut self,
        state: GoogleSetupState,
        message: &str,
        attempt: Option<String>,
    ) {
        self.state = state;
        self.message = message.into();
        self.attempt = attempt;
        self.baseline.clear();
        self.observed.clear();
        self.unchanged_since = None;
    }
    pub(super) fn cancel(&mut self) {
        self.finish(
            GoogleSetupState::Cancelled,
            "已停止自动接回，可手动填写或重新开始。",
            None,
        );
    }
    pub(super) fn waiting(&self) -> bool {
        self.state == GoogleSetupState::Waiting
    }
    pub(super) fn poll(
        &mut self,
        source: &dyn GoogleDownloadSource,
        now: Instant,
        can_submit: bool,
    ) -> Result<Option<GoogleClient>> {
        if !self.waiting() {
            return Ok(None);
        }
        if self.deadline.is_none_or(|deadline| now >= deadline) {
            self.finish(
                GoogleSetupState::Timeout,
                "等待下载已超时，请重新开始或手动导入 JSON。",
                None,
            );
            return Ok(None);
        }
        if !can_submit {
            return Ok(None);
        }
        let fresh: BTreeMap<_, _> = source
            .snapshot()?
            .into_iter()
            .filter(|f| named(&f.name) && !self.baseline.contains_key(&f.name))
            .map(|f| (f.name.clone(), f))
            .collect();
        if fresh != self.observed {
            self.observed = fresh;
            self.unchanged_since = Some(now);
            return Ok(None);
        }
        if self.observed.is_empty()
            || self
                .unchanged_since
                .is_none_or(|at| now.saturating_duration_since(at) < Duration::from_secs(2))
        {
            return Ok(None);
        }
        // A still-visible browser partial blocks choosing a completed sibling. The quiet window
        // reduces concurrent-download ambiguity, but cannot prove a file's browser provenance.
        if self
            .observed
            .keys()
            .any(|name| !name.to_ascii_lowercase().ends_with(".json"))
        {
            return Ok(None);
        }
        let mut candidates = Vec::new();
        for file in self
            .observed
            .values()
            .filter(|f| f.size > 0 && f.size <= 32768)
        {
            let Ok(bytes) = source.read(file) else {
                continue;
            };
            let Ok(client) = super::google_applications::parse_client(&bytes) else {
                continue;
            };
            candidates.push(client);
        }
        let current: BTreeMap<_, _> = source
            .snapshot()?
            .into_iter()
            .filter(|f| named(&f.name) && !self.baseline.contains_key(&f.name))
            .map(|f| (f.name.clone(), f))
            .collect();
        if current != self.observed {
            self.observed = current;
            self.unchanged_since = Some(now);
            return Ok(None);
        }
        if candidates.len() > 1 {
            self.finish(
                GoogleSetupState::Ambiguous,
                "本次检测到多个应用配置，请使用「导入 JSON」明确选择，已有配置未更改。",
                None,
            );
            return Ok(None);
        }
        if let Some(client) = candidates.pop() {
            self.finish(
                GoogleSetupState::Received,
                "已收到本次配置，正在加密保存并发起授权。",
                None,
            );
            return Ok(Some(client));
        }
        Ok(None)
    }
}

pub fn google_step_url(step: &str, project: &str) -> Result<String> {
    let base = match step {
        "account" => "https://console.cloud.google.com/",
        "project" => "https://console.cloud.google.com/projectcreate",
        "api" => "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
        "branding" => "https://console.cloud.google.com/auth/overview",
        "audience" => "https://console.cloud.google.com/auth/audience",
        "clients" => "https://console.cloud.google.com/auth/clients",
        _ => {
            return Err(Error::business(
                "google_step_invalid",
                "请选择向导中的配置步骤。",
            ));
        }
    };
    if !project.is_empty()
        && (!(6..=30).contains(&project.len())
            || !project.as_bytes()[0].is_ascii_lowercase()
            || !project.as_bytes()[project.len() - 1].is_ascii_alphanumeric()
            || !project
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'))
    {
        return Err(Error::business(
            "google_project_invalid",
            "请填写 Google 项目 ID（6 至 30 位小写字母、数字或短横线），不是项目名称或邮箱。",
        ));
    }
    if project.is_empty() || matches!(step, "account" | "project") {
        Ok(base.into())
    } else {
        Ok(format!("{base}?project={project}"))
    }
}

#[cfg(test)]
pub(super) mod tests;
