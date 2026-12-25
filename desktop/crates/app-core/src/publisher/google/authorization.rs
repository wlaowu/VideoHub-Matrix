use super::*;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::sync::atomic::Ordering;

const SCOPE: &str = "https://www.googleapis.com/auth/youtube.force-ssl";
struct Attempt {
    id: String,
    account: String,
    application: String,
    url: String,
    phase: String,
    expires_at: f64,
    stop: Arc<AtomicBool>,
}
#[derive(Default)]
pub(super) struct State {
    attempt: Option<Attempt>,
    result: Option<AuthorizationResult>,
    failure: Option<AuthFailure>,
}
#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum AuthorizationResult {
    Connected {
        attempt_id: String,
        account_id: String,
    },
    Error {
        attempt_id: String,
        message: String,
    },
    Cancelled {
        attempt_id: String,
    },
}
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthStage {
    Callback,
    TokenExchange,
    Channels,
    SaveAccount,
}
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthFailureKind {
    Network,
    Service,
    Validation,
    Local,
}
#[derive(Clone, Serialize)]
pub struct AuthFailure {
    pub stage: AuthStage,
    pub kind: AuthFailureKind,
}
#[derive(Serialize)]
pub struct AuthorizationStatus {
    pub waiting: bool,
    pub phase: String,
    pub expires_at: f64,
    pub attempt_id: Option<String>,
    pub result: Option<AuthorizationResult>,
    pub failure: Option<AuthFailure>,
}
impl State {
    fn status(&self) -> AuthorizationStatus {
        AuthorizationStatus {
            waiting: self.attempt.is_some(),
            phase: self
                .attempt
                .as_ref()
                .map(|a| a.phase.clone())
                .unwrap_or_default(),
            expires_at: self.attempt.as_ref().map(|a| a.expires_at).unwrap_or(0.0),
            attempt_id: self.attempt.as_ref().map(|a| a.id.clone()),
            result: self.result.clone(),
            failure: self.failure.clone(),
        }
    }
}
fn random(length: usize) -> Result<String> {
    let mut bytes = vec![0; length];
    getrandom::fill(&mut bytes).map_err(|e| Error::internal("secure random", e))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}
impl Google {
    pub fn authorization_status(&self) -> Result<AuthorizationStatus> {
        let mut state = self
            .authorization
            .lock()
            .map_err(|e| Error::internal("Google authorization", e))?;
        if state
            .attempt
            .as_ref()
            .is_some_and(|a| now() >= a.expires_at)
            && let Some(attempt) = state.attempt.take()
        {
            attempt.stop.store(true, Ordering::SeqCst);
            state.result = Some(AuthorizationResult::Error {
                attempt_id: attempt.id,
                message: "授权已过期，请重新选择应用后授权。".into(),
            });
            state.failure = Some(AuthFailure {
                stage: AuthStage::Callback,
                kind: AuthFailureKind::Validation,
            });
        }
        Ok(state.status())
    }
    pub fn reopen_authorization(&self) -> Result<()> {
        let current = self
            .authorization
            .lock()
            .map_err(|e| Error::internal("Google authorization", e))?;
        let attempt = current
            .attempt
            .as_ref()
            .filter(|a| !a.stop.load(Ordering::SeqCst))
            .ok_or_else(|| {
                Error::business(
                    "google_authorization_missing",
                    "当前没有等待中的授权，请点击添加 Google 账号。",
                )
            })?;
        if attempt.phase != "waiting" || attempt.url.is_empty() {
            return Err(Error::business(
                "google_authorization_verifying",
                "正在接收并验证授权结果，请稍候。",
            ));
        }
        if now() >= attempt.expires_at {
            return Err(Error::business(
                "google_authorization_expired",
                "授权已过期，请先取消，再重新添加账号。",
            ));
        }
        self.gateway.open_browser(&attempt.url)
    }
    pub fn cancel_authorization(&self) -> Result<bool> {
        self.cancel_matching_authorization(None, true)
    }
    pub fn cancel_authorization_for(&self, attempt: &str) -> Result<bool> {
        self.cancel_matching_authorization(Some(attempt), true)
    }
    pub(in crate::publisher) fn invalidate_authorization(&self) -> Result<bool> {
        self.cancel_matching_authorization(None, false)
    }
    fn cancel_matching_authorization(&self, expected: Option<&str>, notice: bool) -> Result<bool> {
        let mut state = self
            .authorization
            .lock()
            .map_err(|e| Error::internal("Google authorization", e))?;
        if expected.is_some_and(|id| state.attempt.as_ref().is_none_or(|a| a.id != id)) {
            return Ok(false);
        }
        let Some(attempt) = state.attempt.take() else {
            return Ok(false);
        };
        attempt.stop.store(true, Ordering::SeqCst);
        state.result = Some(AuthorizationResult::Cancelled {
            attempt_id: attempt.id,
        });
        state.failure = None;
        if notice {
            self.store.update_settings(|s| {
                s.google_notice =
                    "已取消本次授权，可以重新添加账号。已有账号及任务不受影响。".into();
                Ok(())
            })?;
        }
        Ok(true)
    }
    pub fn connect(
        self: &Arc<Self>,
        account: &str,
        application: &str,
    ) -> Result<AuthorizationStatus> {
        let mut state = self
            .authorization
            .lock()
            .map_err(|e| Error::internal("Google authorization", e))?;
        if let Some(attempt) = &state.attempt {
            if attempt.account == account
                && (!account.is_empty() || attempt.application == application)
            {
                // An IPC retry returns the existing identity. Only the explicit reopen opens again.
                return Ok(state.status());
            }
            return Err(Error::business(
                "google_authorization_busy",
                "另一个账号正在授权，请先完成或取消当前授权。",
            ));
        }
        if let (Some(authority), Some(owner)) = (&self.authority, self.store.owner()) {
            authority.with_session(owner, &mut || Ok(String::new()))?;
        }
        let config = if account.is_empty() {
            let settings = self.store.settings()?;
            GooglePool::new(&self.store).check_capacity(&settings)?;
            if application.is_empty() || settings.selected_google_application != application {
                return Err(Error::business(
                    "google_application_choice_required",
                    "请明确选择本次使用的 Google 应用，即使本机只有一个应用。",
                ));
            }
            self.store.google_application(application)?
        } else {
            GooglePool::new(&self.store).get(account)?;
            self.store.google_account_client(account)?.ok_or_else(|| {
                Error::business(
                    "google_account_client_missing",
                    "原账号的应用配置缺失，请核对原配置；不会自动换绑。",
                )
            })?
        };
        let config = validate_google_client(&config.client_id, &config.client_secret)?;
        GooglePool::new(&self.store).ensure_application_available(account, &config.client_id)?;
        let id = new_id();
        let stop = Arc::new(AtomicBool::new(false));
        state.result = None;
        state.failure = None;
        state.attempt = Some(Attempt {
            id: id.clone(),
            account: account.into(),
            application: config.client_id.clone(),
            url: String::new(),
            phase: "opening".into(),
            expires_at: now() + 1800.0,
            stop: stop.clone(),
        });
        let status = state.status();
        let this = self.clone();
        let account = account.to_owned();
        let spawned = std::thread::Builder::new()
            .name("google-authorization".into())
            .spawn(move || {
                let result = this.authorize(config, &account, &id, &stop);
                if let Ok(mut state) = this.authorization.lock()
                    && state.attempt.as_ref().is_some_and(|a| a.id == id)
                {
                    state.result = Some(match result {
                        Ok(account_id) => AuthorizationResult::Connected {
                            attempt_id: id,
                            account_id,
                        },
                        Err(mut error) => {
                            if let Err(save_error) = this.store.update_settings(|s| {
                                s.google_notice = error.message.clone();
                                Ok(())
                            }) {
                                state.failure = Some(AuthFailure {
                                    stage: AuthStage::SaveAccount,
                                    kind: AuthFailureKind::Local,
                                });
                                error = save_error;
                            }
                            AuthorizationResult::Error {
                                attempt_id: id,
                                message: error.message,
                            }
                        }
                    });
                    state.attempt = None;
                }
            });
        if let Err(error) = spawned {
            state.attempt = None;
            return Err(Error::internal("start Google authorization", error));
        }
        Ok(status)
    }
    fn stage<T>(
        &self,
        id: &str,
        stage: AuthStage,
        operation: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        operation().map_err(|mut error| {
            let kind = if matches!(error.code.as_str(), "network_error" | "step_timeout") {
                AuthFailureKind::Network
            } else if error.http_status.is_some() {
                AuthFailureKind::Service
            } else if matches!(
                error.code.as_str(),
                "google_identity_mismatch"
                    | "google_accounts_changed"
                    | "google_pool_limit"
                    | "session_expired"
                    | "session_required"
                    | "workspace_owner_mismatch"
            ) {
                AuthFailureKind::Validation
            } else if error.code == "operation_failed" || matches!(stage, AuthStage::SaveAccount) {
                AuthFailureKind::Local
            } else {
                AuthFailureKind::Validation
            };
            if matches!(kind, AuthFailureKind::Network) {
                let phase = match stage {
                    AuthStage::Callback => "等待授权返回",
                    AuthStage::TokenExchange => "交换授权令牌",
                    AuthStage::Channels => "验证授权频道",
                    AuthStage::SaveAccount => "保存本机授权",
                };
                error.message =
                    format!("Google {phase}时网络连接未完成，请检查网络和代理后重新授权。");
            }
            if let Ok(mut state) = self.authorization.lock()
                && state.attempt.as_ref().is_some_and(|a| a.id == id)
            {
                state.failure = Some(AuthFailure { stage, kind });
            }
            error
        })
    }
    fn authorize(
        &self,
        config: GoogleClient,
        account: &str,
        id: &str,
        stop: &AtomicBool,
    ) -> Result<String> {
        let state = random(32)?;
        let verifier = random(64)?;
        let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(Sha256::digest(verifier.as_bytes()));
        let mut callback = self.stage(id, AuthStage::Callback, || self.gateway.callback())?;
        let redirect = callback.redirect_url();
        let mut url = url::Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
            .map_err(|e| Error::internal("Google authorization URL", e))?;
        url.query_pairs_mut().extend_pairs([
            ("client_id", config.client_id.as_str()),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("state", &state),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("access_type", "offline"),
            ("prompt", "consent select_account"),
        ]);
        {
            let mut current = self
                .authorization
                .lock()
                .map_err(|e| Error::internal("Google authorization", e))?;
            let Some(attempt) = current
                .attempt
                .as_mut()
                .filter(|a| a.id == id && !stop.load(Ordering::SeqCst))
            else {
                return Err(Error::business("cancelled", "已取消本次授权。"));
            };
            attempt.url = url.to_string();
            attempt.phase = "waiting".into();
            self.store.update_settings(|s| {
                s.google_notice = "等待你在 Google 页面授权（30 分钟内有效）".into();
                s.google_needs_channel = false;
                Ok(())
            })?;
            if let Err(error) = self.gateway.open_browser(url.as_str()) {
                current.failure = Some(AuthFailure {
                    stage: AuthStage::Callback,
                    kind: AuthFailureKind::Local,
                });
                return Err(error);
            }
        }
        let code = self.stage(id, AuthStage::Callback, || callback.receive(&state, stop))?;
        if let (Some(authority), Some(owner)) = (&self.authority, self.store.owner()) {
            self.stage(id, AuthStage::Callback, || {
                authority.with_session(owner, &mut || Ok(String::new()))
            })?;
        }
        {
            let mut current = self
                .authorization
                .lock()
                .map_err(|e| Error::internal("Google authorization", e))?;
            let Some(attempt) = current
                .attempt
                .as_mut()
                .filter(|a| a.id == id && !stop.load(Ordering::SeqCst))
            else {
                return Err(Error::business("cancelled", "已取消本次授权。"));
            };
            if now() >= attempt.expires_at {
                return Err(Error::business(
                    "google_authorization_expired",
                    "授权已超时，请重新授权。",
                ));
            }
            attempt.url.clear();
            attempt.phase = "verifying".into();
            self.store.update_settings(|s| {
                s.google_notice = "已收到 Google 返回，正在验证频道，请稍候。".into();
                Ok(())
            })?;
        }
        if code.is_empty() {
            return Err(Error::business(
                "google_authorization_incomplete",
                "授权未完成或已超时，可以重新连接。",
            ));
        }
        let token = self.stage(id, AuthStage::TokenExchange, || {
            let fields = BTreeMap::from([
                ("client_id".into(), config.client_id.clone()),
                ("client_secret".into(), config.client_secret.clone()),
                ("code".into(), code),
                ("code_verifier".into(), verifier),
                ("grant_type".into(), "authorization_code".into()),
                ("redirect_uri".into(), redirect),
            ]);
            let body = self
                .gateway
                .token(&self.store.settings()?.proxy, &fields, stop)?
                .checked()?
                .body;
            let mut token: GoogleToken = serde_json::from_value(body.clone()).map_err(|_| {
                Error::business(
                    "google_token_invalid",
                    "没有获得完整上传权限，请重新连接并允许所需权限。",
                )
            })?;
            if token.refresh_token.is_empty()
                || token.access_token.is_empty()
                || !token.scope.split_whitespace().any(|s| s == SCOPE)
            {
                return Err(Error::business(
                    "google_scope_missing",
                    "没有获得完整上传权限，请重新连接并允许所需权限。",
                ));
            }
            token.expires_at = now() + body["expires_in"].as_f64().unwrap_or(3600.0);
            Ok(token)
        })?;
        let channels = self.stage(id, AuthStage::Channels, || {
            match self.channels(token.access_token.clone(), stop) {
                Ok(channels) => Ok(channels),
                Err(error) if error.code == "youtubeSignupRequired" => Ok(Vec::new()),
                Err(error) => Err(error),
            }
        })?;
        // Hold the lifecycle lock through publication. Cancellation cannot race a late save.
        let mut current = self
            .authorization
            .lock()
            .map_err(|e| Error::internal("Google authorization", e))?;
        let Some(attempt) = current
            .attempt
            .as_ref()
            .filter(|a| a.id == id && !stop.load(Ordering::SeqCst))
        else {
            return Err(Error::business("cancelled", "已取消本次授权。"));
        };
        if now() >= attempt.expires_at {
            return Err(Error::business(
                "google_authorization_expired",
                "授权已超时，请重新授权。",
            ));
        }
        if channels.is_empty() {
            current.failure = Some(AuthFailure {
                stage: AuthStage::Channels,
                kind: AuthFailureKind::Validation,
            });
            self.store.update_settings(|s| {
                s.google_needs_channel = true;
                Ok(())
            })?;
            return Err(Error::business(
                "google_channel_missing",
                "该账号尚未创建 YouTube 频道。点击「创建频道」，完成后再添加此账号；本次令牌未保存。",
            ));
        }
        let mut publish = || {
            GooglePool::new(&self.store).register_with_client(
                &token,
                channels.clone(),
                account,
                &config,
            )
        };
        let result = if let (Some(authority), Some(owner)) = (&self.authority, self.store.owner()) {
            authority.with_session(owner, &mut publish)
        } else {
            publish()
        };
        if let Ok(account_id) = &result {
            current.result = Some(AuthorizationResult::Connected {
                attempt_id: id.into(),
                account_id: account_id.clone(),
            });
            current.failure = None;
            current.attempt = None;
        }
        drop(current);
        self.stage(id, AuthStage::SaveAccount, || result)
    }
}
