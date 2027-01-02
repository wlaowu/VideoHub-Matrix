use super::{Phase, invalid};
use crate::foundation::{CircuitBreaker, RequestPolicy};
use reqwest::{Client, Response};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use std::{io, time::Duration};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

pub(super) enum Failure {
    Network,
    NotSent,
    BadInput,
    InvalidProfile,
    NameTaken,
    Revision,
    Unsupported,
    Denied,
    Stop(Phase),
    Retry(u64),
    Invalid,
    Storage,
}
impl From<io::Error> for Failure {
    fn from(_: io::Error) -> Self {
        Self::Storage
    }
}
pub(super) type Result<T> = std::result::Result<T, Failure>;

pub(super) fn date(s: &str) -> Result<OffsetDateTime> {
    if !s.ends_with('Z') {
        return Err(Failure::Invalid);
    }
    OffsetDateTime::parse(s, &Rfc3339).map_err(|_| Failure::Invalid)
}

#[derive(Clone)]
pub(super) struct Api {
    pub(super) client: Client,
    base: String,
    policy: RequestPolicy,
    breaker: Arc<Mutex<CircuitBreaker>>,
}

impl Api {
    pub fn new(root: &str) -> io::Result<Self> {
        let policy = RequestPolicy::default();
        let breaker = CircuitBreaker::new(&policy)?;
        let client = Client::builder()
            .no_proxy()
            .http1_only()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_millis(policy.connect_timeout_ms))
            .build()
            .map_err(|_| invalid())?;
        Ok(Self {
            client,
            base: format!("{root}/api/account/v1/workstations"),
            policy,
            breaker: Arc::new(Mutex::new(breaker)),
        })
    }

    fn allow_request(&self) -> bool {
        let now = OffsetDateTime::now_utc().unix_timestamp_nanos() as u64 / 1_000_000;
        self.breaker
            .lock()
            .is_ok_and(|mut breaker| breaker.allow(now))
    }

    fn request_failed(&self) {
        let now = OffsetDateTime::now_utc().unix_timestamp_nanos() as u64 / 1_000_000;
        if let Ok(mut breaker) = self.breaker.lock() {
            breaker.failure(now);
        }
    }

    fn request_succeeded(&self) {
        if let Ok(mut breaker) = self.breaker.lock() {
            breaker.success();
        }
    }

    pub async fn post<T: DeserializeOwned>(
        &self,
        path: &str,
        body: &Value,
        token: Option<&str>,
    ) -> Result<T> {
        if !self.allow_request() {
            return Err(Failure::Retry(self.policy.breaker_cooldown_ms / 1000));
        }
        let mut req = self
            .client
            .post(format!("{}/{path}", self.base))
            .timeout(self.policy.total_timeout())
            .header("Content-Type", "application/json")
            .body(serde_json::to_vec(body).map_err(|_| Failure::Invalid)?);
        if let Some(t) = token {
            req = req.bearer_auth(t);
        }
let response = match req.send().await {
                Ok(response) => {
                    self.request_succeeded();
                    response
                }
                Err(error) => {
                    self.request_failed();
                    if path == "pairing/apply" && error.is_connect() {
                        return Err(Failure::NotSent);
                    }
                    return Err(Failure::Network);
                }
            };
        let status = response.status().as_u16();
        if path == "profile" && matches!(status, 404 | 405 | 501) {
            return Err(Failure::Unsupported);
        }
        if matches!(path, "profile" | "pairing/apply") && matches!(status, 400 | 409) {
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct ErrorBody {
                version: u8,
                code: String,
            }
            let error: ErrorBody = read_json(response).await?;
            return Err(match (status, error.version, error.code.as_str()) {
                (400, 1, "INVALID_INPUT") => Failure::BadInput,
                (400, 1, "INVALID_PROFILE") => Failure::InvalidProfile,
                (409, 1, "DISPLAY_NAME_TAKEN") => Failure::NameTaken,
                (409, 1, "PROFILE_REVISION_CONFLICT") if path == "profile" => Failure::Revision,
                (409, 1, "PAIRING_CONFLICT") if path == "pairing/apply" => {
                    Failure::Stop(Phase::Conflict)
                }
                _ => Failure::Invalid,
            });
        }
        read_json(checked(response)?).await
    }

    pub async fn events(&self, token: &str) -> Result<Response> {
        if !self.allow_request() {
            return Err(Failure::Retry(self.policy.breaker_cooldown_ms / 1000));
        }
        let request = self
            .client
            .get(format!("{}/events", self.base))
            .header("Accept", "text/event-stream")
            .bearer_auth(token);
        let response = tokio::time::timeout(Duration::from_secs(12), request.send()).await;
        let response = match response {
            Ok(Ok(response)) => {
                self.request_succeeded();
                response
            }
            _ => {
                self.request_failed();
                return Err(Failure::Network);
            }
        };
        let response = checked(response)?;
        if !response
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .and_then(|s| s.split(';').next())
            .is_some_and(|s| s.trim().eq_ignore_ascii_case("text/event-stream"))
        {
            return Err(Failure::Invalid);
        }
        Ok(response)
    }
}

async fn read_json<T: DeserializeOwned>(mut response: Response) -> Result<T> {
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| Failure::Network)? {
        if data.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err(Failure::Invalid);
        }
        data.extend_from_slice(&chunk);
    }
    if !data.trim_ascii_start().starts_with(b"{") {
        return Err(Failure::Invalid);
    }
    serde_json::from_slice(&data).map_err(|_| Failure::Invalid)
}

fn checked(response: Response) -> Result<Response> {
    match response.status().as_u16() {
        200 => Ok(response),
        401 => Err(Failure::Stop(Phase::Invalid)),
        403 => Err(Failure::Denied),
        429 => {
            let seconds = response
                .headers()
                .get("retry-after")
                .and_then(|x| x.to_str().ok())
                .and_then(|x| x.parse::<u32>().ok())
                .unwrap_or(30)
                .max(1);
            Err(Failure::Retry(seconds.into()))
        }
        409 => Err(Failure::Stop(Phase::Conflict)),
        _ => Err(Failure::Network),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Application {
    pub version: u8,
    pub request_id: String,
    pub state: Phase,
    pub code: Value,
    pub expires_at: Value,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Challenge {
    pub version: u8,
    pub request_id: String,
    pub login_id: String,
    pub nonce: String,
    pub expires_at: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Login {
    pub version: u8,
    pub organization_id: String,
    pub workstation_id: String,
    pub session_id: String,
    pub access_token: String,
    pub expires_at: String,
}
