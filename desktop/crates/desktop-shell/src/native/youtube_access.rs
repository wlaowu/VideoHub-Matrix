use crate::diagnostics::{CommandTrace, Event, emit, remember_secret, remember_secret_fields};
use std::sync::atomic::{AtomicU64, Ordering};
use std::{collections::BTreeMap, path::Path, time::Duration};

use reqwest::{Client, StatusCode, header::RETRY_AFTER};
use ring::{
    digest,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tokio::sync::Mutex;
use url::Url;
use videobuddy_youtube_core::publisher::{
    AiConnection, Error, ResourceGenre, Result as PublisherResult, SecretStorage, Theater,
    VerifiedYouTubeMember, YouTubeMembership,
};

use super::secure::DpapiVault;

const NOT_CONFIGURED: &str = "未配置 VideoHub 授权服务。";

pub(crate) struct AccessState {
    platform: Result<Platform, String>,
    device: Mutex<Device>,
    // Core verification may already hold its account lock. Never call back into
    // the core while holding the device mutex.
    session_revision: AtomicU64,
}

mod recovery;
struct Device {
    reserve: DpapiVault,
    app: std::path::PathBuf,
    origin_id: String,
    protected: bool,
    vault: DpapiVault,
    auth_revision: u64,
}

#[derive(Deserialize, Serialize)]
struct Identity {
    seed: [u8; 32],
    #[serde(default)]
    account_session: Option<String>,
}

struct Credential {
    seed: [u8; 32],
    session: String,
}

#[derive(Deserialize)]
struct SessionReply {
    session: String,
    session_expires_at: String,
}

#[derive(Deserialize)]
struct Model {
    api_key: String,
    base_url: String,
}

impl Model {
    fn valid(&self) -> bool {
        !self.api_key.is_empty() && valid_url(&self.base_url).is_some()
    }
}

#[derive(Deserialize, Serialize)]
struct EntriesPage {
    currency: String,
    next_cursor: String,
    entries: Vec<PointsEntry>,
}

#[derive(Deserialize, Serialize)]
struct PointsEntry {
    id: String,
    kind: String,
    created_at: String,
    amount_cny: String,
    rate: String,
    points: String,
}

#[derive(Deserialize, Serialize)]
struct ChannelReferencesPage {
    items: Vec<ChannelReference>,
    total: u32,
    page: u32,
    page_size: u32,
}

#[derive(Deserialize, Serialize)]
struct ChannelReference {
    channel_id: String,
    title: String,
    description: String,
    genre: Option<ResourceGenre>,
    subscriber_count: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ChannelReferencesQuery {
    theater: Theater,
    #[serde(skip_serializing_if = "Option::is_none")]
    genre: Option<ResourceGenre>,
    #[serde(skip_serializing_if = "Option::is_none")]
    page: Option<u32>,
}

#[derive(Deserialize)]
struct WorkspaceMembership {
    member_id: String,
    email: String,
    expires_at: String,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Command {
    Configured,
    Status {
        #[serde(default)]
        access_only: bool,
    },
    SendCode {
        email: String,
        purpose: String,
    },
    Register {
        email: String,
        password: String,
        code: String,
    },
    RecoverLogin {
        email: String,
        password: String,
    },
    Login {
        email: String,
        password: String,
    },
    Reset {
        email: String,
        password: String,
        code: String,
    },
    ActivateCard {
        code: String,
    },
    Logout,
    LogoutOthers,
    ChangePassword {
        current: String,
        next: String,
    },
    Entries {
        before: Option<String>,
    },
    ChannelReferences {
        query: ChannelReferencesQuery,
    },
    Resources {
        theater: videobuddy_youtube_core::publisher::Theater,
        page: u32,
        query: String,
    },
    ResourceQuery {
        scope: String,
        params: BTreeMap<String, String>,
    },
}

pub(crate) fn configured_origin() -> Option<String> {
    if !cfg!(debug_assertions)
        && option_env!("VIDEOBUDDY_YOUTUBE_UPDATE_PUBKEY").is_some_and(|key| !key.trim().is_empty())
    {
        return option_env!("VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN").map(str::to_owned);
    }
    std::env::var("VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN")
        .ok()
        .or_else(|| option_env!("VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN").map(str::to_owned))
        .filter(|value| !value.trim().is_empty())
}

impl AccessState {
    pub(crate) fn new(directory: &Path) -> Self {
        Self::from_origins(directory, configured_origin(), None)
    }

    fn from_origins(directory: &Path, runtime: Option<String>, compiled: Option<&str>) -> Self {
        let platform = runtime
            .or_else(|| compiled.map(str::to_owned))
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| NOT_CONFIGURED.to_owned())
            .and_then(|origin| Platform::new(&origin));
        let origin_id = platform
            .as_ref()
            .map(|platform| {
                let origin = platform.origin.origin().ascii_serialization();
                hex(digest::digest(&digest::SHA256, origin.as_bytes()).as_ref())
            })
            .unwrap_or_default();
        Self {
            platform,
            session_revision: AtomicU64::new(0),
            device: Mutex::new(Device {
                reserve: recovery::reserve(directory, &origin_id),
                app: directory.to_owned(),
                protected: false,
                origin_id: origin_id.clone(),
                vault: DpapiVault::new(
                    directory.join("youtube-access").join(origin_id),
                    "VideoBuddy-YouTube.Product.Device.v1",
                ),
                auth_revision: 0,
            }),
        }
    }

    pub(super) fn with_update_backup<T>(
        &self,
        backup: impl FnOnce() -> PublisherResult<T>,
    ) -> PublisherResult<T> {
        let _device = self.device.try_lock().map_err(|_| {
            Error::business(
                "update_authorization_busy",
                "账号信息正在保存，请稍后重试升级。",
            )
        })?;
        backup()
    }

    fn platform(&self) -> Result<&Platform, RemoteError> {
        self.platform
            .as_ref()
            .map_err(|message| local_error(message))
    }

    async fn credential(&self) -> Result<Option<Credential>, RemoteError> {
        Ok(self.device.lock().await.read()?.and_then(|identity| {
            identity.account_session.map(|session| Credential {
                seed: identity.seed,
                session,
            })
        }))
    }

    async fn require_credential(&self) -> Result<Credential, RemoteError> {
        self.credential()
            .await?
            .ok_or_else(|| local_error("请先登录账号。"))
    }

    async fn authenticate(
        &self,
        platform: &Platform,
        action: &str,
        recover: bool,
        mut data: Value,
    ) -> Result<Value, RemoteError> {
        let revision = {
            let mut device = self.device.lock().await;
            device.auth_revision += 1;
            device.auth_revision
        };
        data["device"] = json!("Windows 电脑");
        let reply: SessionReply = platform.account(action, &data, None).await?;
        remember_secret(&reply.session);
        if !valid_bearer_suffix(&reply.session) || reply.session_expires_at.trim().is_empty() {
            return Err(local_error("授权服务返回的登录凭据不完整。"));
        }
        let saved = {
            let mut device = self.device.lock().await;
            if device.auth_revision != revision {
                Err(session_changed())
            } else {
                device.commit_login(&reply.session, recover).map(|()| {
                    device.protected = false;
                    self.session_revision.fetch_add(1, Ordering::Release);
                })
            }
        };
        if let Err(error) = saved {
            // Never keep an orphan session if local installation was refused.
            let _logout: Result<Value, _> = platform
                .account("logout", &json!({}), Some(&reply.session))
                .await;
            return Err(error);
        }
        Ok(json!({ "ok": true }))
    }

    async fn logout(&self, platform: &Platform) -> Result<Value, RemoteError> {
        let token = {
            let mut device = self.device.lock().await;
            device.auth_revision += 1;
            match device.read()? {
                Some(mut identity) if identity.account_session.is_some() => {
                    let token = identity.account_session.take();
                    device.save(&identity)?;
                    self.session_revision.fetch_add(1, Ordering::Release);
                    token
                }
                _ => None,
            }
        };
        // Local sign-out is committed before any network I/O.
        if let Some(token) = token {
            let _remote: Result<Value, _> =
                platform.account("logout", &json!({}), Some(&token)).await;
        }
        Ok(json!({ "ok": true }))
    }

    async fn confirm_session<T>(
        &self,
        expected: &Credential,
        reply: Result<T, RemoteError>,
        access_granted: Option<bool>,
    ) -> Result<T, RemoteError> {
        let mut device = self.device.lock().await;
        let Some(mut current) = device.read()?.filter(|identity| {
            identity.account_session.as_deref() == Some(expected.session.as_str())
                && identity.seed == expected.seed
        }) else {
            return Err(session_changed());
        };
        let expired = reply.as_ref().is_err_and(|error| error.expired);
        if access_granted == Some(true) && !device.protected {
            device.protect_seed(&current.seed);
        }
        if expired || access_granted == Some(false) {
            self.session_revision.fetch_add(1, Ordering::Release);
        }
        if expired {
            current.account_session = None;
            device.save(&current)?;
        }
        reply
    }

    async fn call<T: DeserializeOwned>(
        &self,
        platform: &Platform,
        action: &str,
        data: Value,
    ) -> Result<T, RemoteError> {
        let credential = self.require_credential().await?;
        let reply = platform
            .account(action, &data, Some(&credential.session))
            .await;
        self.confirm_session(&credential, reply, None).await
    }

    async fn status(
        &self,
        platform: &Platform,
        credential: &Credential,
        access_only: bool,
        retry_transport: bool,
    ) -> Result<Value, RemoteError> {
        let key = Ed25519KeyPair::from_seed_unchecked(&credential.seed)
            .map_err(|_| local_error("设备签名密钥无效。"))?;
        let message = format!("videobuddy-device-v1:{}", credential.session);
        let proof = json!({
            "public_key": hex(key.public_key().as_ref()),
            "signature": hex(key.sign(message.as_bytes()).as_ref()),
            "access_only": access_only,
        });
        let read = || async {
            let reply = platform
                .account::<Value>("status", &proof, Some(&credential.session))
                .await;
            let granted = reply
                .as_ref()
                .ok()
                .map(|status| status["access"] == "active");
            self.confirm_session(credential, reply, granted).await
        };
        let mut status = if retry_transport {
            retry_membership_status(read).await?
        } else {
            read().await?
        };
        if let Some(code) = status["recovery_code"].as_str() {
            remember_secret(code);
        }
        if let Some(revision) = status.get_mut("review_contacts_revision") {
            stringify_revision(revision)?;
        }
        if let Some(revision) = status
            .get_mut("review_contacts")
            .and_then(|contacts| contacts.get_mut("revision"))
        {
            stringify_revision(revision)?;
        }
        Ok(status)
    }

    async fn verified_member(
        &self,
        platform: &Platform,
        credential: &Credential,
        retry_transport: bool,
    ) -> PublisherResult<VerifiedYouTubeMember> {
        let status = self
            .status(platform, credential, true, retry_transport)
            .await
            .map_err(RemoteError::membership)?;
        if status["access"] != "active" {
            let message = match status["access"].as_str() {
                Some("disabled") => "卡密已停用，请重新激活本机。",
                Some("expired") => "卡密已到期，请重新激活本机。",
                Some("other_device") => "卡密已绑定其他设备，请联系管理员解绑。",
                _ => "请先完成审核并激活本机。",
            };
            return Err(Error::business("youtube_access_required", message));
        }
        let status: WorkspaceMembership = serde_json::from_value(status)
            .map_err(|_| Error::business("youtube_membership", "无法读取账号授权状态。"))?;
        VerifiedYouTubeMember {
            origin: platform.origin.origin().ascii_serialization(),
            member_id: status.member_id,
            email: status.email,
            expires_at: status.expires_at,
        }
        .validated()
    }

    async fn scoped_credential(
        &self,
        platform: &Platform,
        origin: &str,
        member: &str,
    ) -> PublisherResult<Credential> {
        let credential = self
            .require_credential()
            .await
            .map_err(RemoteError::membership)?;
        let claim = self.verified_member(platform, &credential, false).await?;
        if claim.origin != origin || claim.member_id != member {
            return Err(Error::business(
                "workspace_owner_mismatch",
                "会员工作区已切换，请重新进入工作台。",
            ));
        }
        Ok(credential)
    }

    async fn model(&self, origin: &str, member: &str) -> PublisherResult<AiConnection> {
        let platform = self.platform().map_err(RemoteError::membership)?;
        let credential = self.scoped_credential(platform, origin, member).await?;
        let reply = platform
            .account("model-access", &json!({}), Some(&credential.session))
            .await;
        let model: Model = self
            .confirm_session(&credential, reply, None)
            .await
            .map_err(RemoteError::membership)?;
        remember_secret(&model.api_key);
        if !model.valid() {
            return Err(Error::business(
                "youtube_models_unavailable",
                "暂时无法获取模型权限，请重试。",
            ));
        }
        Ok(AiConnection {
            base_url: model.base_url,
            key: model.api_key,
            proxy: String::new(),
        })
    }

    async fn resources(
        &self,
        platform: &Platform,
        credential: &Credential,
        params: Value,
    ) -> Result<Value, RemoteError> {
        // IPC takes { params }. The resource HTTP endpoint reads the flat string map.
        let reply = platform
            .request(Route::Resources, &params, Some(&credential.session))
            .await;
        self.confirm_session(credential, reply, None).await
    }

    async fn catalog(
        &self,
        origin: &str,
        member: &str,
        params: BTreeMap<String, String>,
    ) -> PublisherResult<Value> {
        let platform = self.platform().map_err(RemoteError::membership)?;
        let credential = self
            .scoped_credential(platform, origin, member)
            .await
            .map_err(|error| {
                if error.code == "workspace_owner_mismatch" {
                    Error::business("resource_scope", "会员工作区已切换，请重新打开资源详情。")
                } else {
                    error
                }
            })?;
        self.resources(platform, &credential, json!(params))
            .await
            .map_err(|error| Error::business(error.resource_code, &error.message))
    }

    async fn execute(&self, command: Command) -> Result<Value, RemoteError> {
        if matches!(command, Command::Configured) {
            return match &self.platform {
                Ok(_) => Ok(json!(true)),
                Err(message) if message == NOT_CONFIGURED => Ok(json!(false)),
                Err(message) => Err(local_error(message)),
            };
        }
        let platform = self.platform()?;
        match command {
            Command::Configured => unreachable!("configuration is handled first"),
            Command::Status { access_only } => {
                let Some(credential) = self.credential().await? else {
                    return Ok(Value::Null);
                };
                match self.status(platform, &credential, access_only, false).await {
                    Err(error) if error.expired => Ok(Value::Null),
                    result => result,
                }
            }
            Command::SendCode { email, purpose } => {
                if !matches!(purpose.as_str(), "register" | "reset") {
                    return Err(local_error("无效的验证码用途。"));
                }
                platform
                    .account(
                        "send-code",
                        &json!({ "email": email.trim(), "purpose": purpose }),
                        None,
                    )
                    .await
            }
            Command::Register {
                email,
                password,
                code,
            } => {
                self.authenticate(
                    platform,
                    "register",
                    false,
                    json!({ "email": email.trim(), "password": password, "code": code.trim() }),
                )
                .await
            }
            Command::RecoverLogin { email, password } => {
                self.authenticate(
                    platform,
                    "login",
                    true,
                    json!({"email":email.trim(),"password":password}),
                )
                .await
            }
            Command::Login { email, password } => {
                self.authenticate(
                    platform,
                    "login",
                    false,
                    json!({ "email": email.trim(), "password": password }),
                )
                .await
            }
            Command::Reset {
                email,
                password,
                code,
            } => platform
                .account(
                    "reset",
                    &json!({ "email": email.trim(), "password": password, "code": code.trim() }),
                    None,
                )
                .await,
            Command::ActivateCard { code } => {
                let code = code.trim();
                if code.is_empty() || code.len() > 256 {
                    return Err(local_error("请输入有效的卡密。"));
                }
                self.call(platform, "activate-card", json!({ "code": code }))
                    .await
            }
            Command::Logout => self.logout(platform).await,
            Command::LogoutOthers => self.call(platform, "logout-others", json!({})).await,
            Command::ChangePassword { current, next } => {
                remember_secret(&current);
                remember_secret(&next);
                self.call(
                    platform,
                    "password",
                    json!({ "current": current, "next": next }),
                )
                .await
            }
            Command::Entries { before } => {
                let body = before.map_or_else(|| json!({}), |before| json!({ "before": before }));
                let page: EntriesPage = self.call(platform, "entries", body).await?;
                serde_json::to_value(page).map_err(|_| local_error("积分流水回执无法读取。"))
            }
            Command::ChannelReferences { query } => {
                if query
                    .page
                    .is_some_and(|page| !(1..=999_999).contains(&page))
                {
                    return Err(local_error("频道参考页码无效。"));
                }
                let reply: ChannelReferencesPage = self
                    .call(platform, "channel-references", json!(query))
                    .await?;
                serde_json::to_value(reply).map_err(|_| local_error("频道参考结果无法读取。"))
            }
            Command::Resources {
                page,
                query,
                theater,
            } => {
                let credential = self.require_credential().await?;
                self.resources(
                    platform,
                    &credential,
                    json!({
                        "theater":theater,"page": page.to_string(), "pageSize": "12", "q": query.trim()
                    }),
                )
                .await
            }
            Command::ResourceQuery { params, .. } => {
                let reply = match self.credential().await? {
                    Some(credential) => self.resources(platform, &credential, json!(params)).await,
                    None => return Ok(json!({ "error_code": "resource_session" })),
                };
                Ok(reply.unwrap_or_else(|error| json!({ "error_code": error.resource_code })))
            }
        }
    }
}

impl YouTubeMembership for AccessState {
    fn session_revision(&self) -> u64 {
        self.session_revision.load(Ordering::Acquire)
    }

    fn verify(&self) -> PublisherResult<VerifiedYouTubeMember> {
        // Core calls this synchronous trait from its blocking workspace command.
        tauri::async_runtime::block_on(async {
            let platform = self.platform().map_err(RemoteError::membership)?;
            let credential = self
                .require_credential()
                .await
                .map_err(RemoteError::membership)?;
            self.verified_member(platform, &credential, true).await
        })
    }

    fn model_connection(
        &self,
        origin: &str,
        member: &str,
    ) -> PublisherResult<Option<AiConnection>> {
        tauri::async_runtime::block_on(self.model(origin, member)).map(Some)
    }

    fn read_published_catalog(
        &self,
        origin: &str,
        member: &str,
        params: BTreeMap<String, String>,
    ) -> PublisherResult<Value> {
        tauri::async_runtime::block_on(self.catalog(origin, member, params))
    }
}

impl Device {
    fn save(&self, identity: &Identity) -> Result<(), RemoteError> {
        let bytes = serde_json::to_vec(identity).map_err(|_| local_error("设备凭据格式无效。"))?;
        self.vault
            .write(&bytes)
            .map_err(|_| local_error("无法保存 Windows 设备凭据。"))
    }
}

fn stringify_revision(revision: &mut Value) -> Result<(), RemoteError> {
    let number = revision
        .as_u64()
        .ok_or_else(|| local_error("无法读取审核联系方式版本。"))?;
    *revision = json!(number.to_string());
    Ok(())
}

fn valid_bearer_suffix(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

struct Platform {
    origin: Url,
    http: Client,
}

#[derive(Debug)]
struct RemoteError {
    expired: bool,
    recovery: bool,
    transient_transport: bool,
    message: String,
    retry_after_seconds: Option<u32>,
    resource_code: &'static str,
}

fn transport_error(error: &reqwest::Error, message: &str) -> RemoteError {
    use std::error::Error as _;
    use std::io::ErrorKind;
    let mut source = error.source();
    let mut transient_transport = error.is_timeout();
    while let Some(cause) = source {
        transient_transport |= cause.downcast_ref::<std::io::Error>().is_some_and(|io| {
            matches!(
                io.kind(),
                ErrorKind::ConnectionReset
                    | ErrorKind::ConnectionAborted
                    | ErrorKind::BrokenPipe
                    | ErrorKind::TimedOut
            )
        });
        source = cause.source();
    }
    RemoteError {
        transient_transport,
        ..local_error(message)
    }
}

async fn retry_membership_status<T, F, Fut>(mut verify: F) -> Result<T, RemoteError>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, RemoteError>>,
{
    let initial = match verify().await {
        Err(error) if error.transient_transport => error,
        result => return result,
    };
    let retry = async {
        for delay in [150, 350] {
            tokio::time::sleep(Duration::from_millis(delay)).await;
            match verify().await {
                Err(error) if error.transient_transport => {}
                result => return Some(result),
            }
        }
        None
    };
    tokio::time::timeout(Duration::from_millis(1500), retry)
        .await
        .ok()
        .flatten()
        .unwrap_or(Err(initial))
}

impl RemoteError {
    fn membership(self) -> Error {
        Error::business("youtube_membership", &self.message)
    }
}

enum Route<'a> {
    Account(&'a str),
    Resources,
}

fn local_error(message: &str) -> RemoteError {
    RemoteError {
        expired: false,
        recovery: false,
        transient_transport: false,
        message: message.to_owned(),
        retry_after_seconds: None,
        resource_code: "resource_unavailable",
    }
}

fn session_changed() -> RemoteError {
    RemoteError {
        resource_code: "resource_session",
        ..local_error("登录已改变，请重试。")
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum AccessFailure {
    Message(String),
    Recovery {
        code: &'static str,
        error: String,
    },
    CodeCooldown {
        error: String,
        retry_after_seconds: u32,
    },
}

impl crate::diagnostics::CommandFailure for AccessFailure {
    fn code(&self) -> &str {
        match self {
            Self::Message(_) => "access_rejected",
            Self::Recovery { code, .. } => code,
            Self::CodeCooldown { .. } => "access_code_cooldown",
        }
    }
}

impl From<RemoteError> for AccessFailure {
    fn from(failure: RemoteError) -> Self {
        if failure.recovery {
            return Self::Recovery {
                code: "device_recovery_required",
                error: failure.message,
            };
        }
        match failure.retry_after_seconds {
            Some(retry_after_seconds) => Self::CodeCooldown {
                error: failure.message,
                retry_after_seconds,
            },
            None => Self::Message(failure.message),
        }
    }
}

fn code_retry_after(status: StatusCode, header: Option<u32>, body: Option<&Value>) -> Option<u32> {
    if !matches!(
        status,
        StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE
    ) {
        return None;
    }
    let seconds = body
        .and_then(|body| body.get("retry_after_seconds"))
        .and_then(Value::as_u64)
        .and_then(|seconds| u32::try_from(seconds).ok());
    header
        .or(seconds)
        .or_else(|| (status == StatusCode::TOO_MANY_REQUESTS).then_some(60))
}

fn valid_url(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    (url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && (url.scheme() == "https" || (url.scheme() == "http" && loopback)))
        .then_some(url)
}

fn platform_url(value: &str) -> Option<Url> {
    valid_url(value).filter(|url| url.path() == "/")
}

impl Platform {
    fn new(origin: &str) -> Result<Self, String> {
        let origin =
            platform_url(origin).ok_or_else(|| "授权服务配置异常，请联系管理员。".to_owned())?;
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|_| "无法启动授权服务连接。".to_owned())?;
        Ok(Self { origin, http })
    }

    async fn account<T: DeserializeOwned>(
        &self,
        action: &str,
        data: &Value,
        session: Option<&str>,
    ) -> Result<T, RemoteError> {
        self.request(Route::Account(action), data, session).await
    }

    async fn request<T: DeserializeOwned>(
        &self,
        route: Route<'_>,
        data: &Value,
        session: Option<&str>,
    ) -> Result<T, RemoteError> {
        let started = std::time::Instant::now();
        let (prefix, action) = match route {
            Route::Account(action) => ("/api/account/v1/", action),
            Route::Resources => ("/api/youtube/v1/", "resources"),
        };
        let mut url = self.origin.clone();
        url.set_path(&format!("{prefix}{action}"));
        let outgoing_id = uuid::Uuid::new_v4().to_string();
        let mut event = Event::new("youtube_access", "access_http");
        event.correlation_id = Some(outgoing_id.clone());
        event.data = json!({ "action": action, "http_status": null, "server_error_code": null, "request_id": null });
        remember_secret_fields(data);
        let mut request = self
            .http
            .post(url)
            .header("X-Request-Id", &outgoing_id)
            .json(data);
        if action == "resources" {
            request = request.header("X-VideoHub-Catalog-Lease", "rolling-v1");
        }
        if action == "status" {
            request = request.header("X-VideoHub-Version", env!("CARGO_PKG_VERSION"));
        }
        if let Some(session) = session {
            remember_secret(session);
            request = request.bearer_auth(session);
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(error) => {
                event.elapsed(started);
                event.failure(
                    if error.is_timeout() {
                        "access_timeout"
                    } else {
                        "access_network"
                    },
                    None,
                );
                emit(event);
                return Err(transport_error(&error, "授权服务暂不可用，请重试。"));
            }
        };
        let status = response.status();
        let request_id = response
            .headers()
            .get("X-Request-Id")
            .and_then(|value| value.to_str().ok())
            .filter(|value| value.len() == 36 && uuid::Uuid::parse_str(value).is_ok());
        if let Some(request_id) = request_id {
            event.data["request_id"] = json!(request_id);
            event.correlation_id = Some(request_id.to_owned());
        }
        event.data["http_status"] = json!(status.as_u16());
        if !status.is_success() {
            let header = response
                .headers()
                .get(RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u32>().ok());
            let body = response.json::<Value>().await.ok();
            let code = body
                .as_ref()
                .and_then(|body| body["code"].as_str())
                .filter(|code| {
                    !code.is_empty()
                        && code.len() <= 80
                        && code
                            .bytes()
                            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
                });
            event.data["server_error_code"] = json!(code);
            event.failure(code.unwrap_or("access_http_error"), None);
            event.elapsed(started);
            emit(event);
            let message = body
                .as_ref()
                .and_then(|body| body.get("error"))
                .and_then(Value::as_str)
                .unwrap_or("授权请求失败，请重试。");
            return Err(RemoteError {
                expired: status == StatusCode::UNAUTHORIZED,
                recovery: false,
                transient_transport: false,
                message: public_access_message(action, message).to_owned(),
                resource_code: match (
                    status.as_u16(),
                    body.as_ref().and_then(|value| value["code"].as_str()),
                ) {
                    (_, Some("RESOURCE_SUMMARY_UNSUPPORTED")) => "resource_summary_unsupported",
                    (_, Some("RESOURCE_DISCOVERY_UNSUPPORTED")) => "resource_discovery_unsupported",
                    (400, _) => "resource_input",
                    (401, _) => "resource_session",
                    (403, _) => "resource_access",
                    (404, _) => "resource_not_found",
                    (429, _) => "resource_rate_limited",
                    _ => "resource_unavailable",
                },
                retry_after_seconds: if action == "send-code" {
                    code_retry_after(status, header, body.as_ref())
                } else {
                    None
                },
            });
        }
        let result = response.json::<T>().await;
        event.elapsed(started);
        if result.is_err() {
            event.failure("access_response_format", None);
        }
        emit(event);
        result.map_err(|error| transport_error(&error, "授权服务回执无法读取。"))
    }
}

fn public_access_message<'a>(action: &str, message: &'a str) -> &'a str {
    if action == "model-access" {
        return "暂时无法获取模型权限，请重试。";
    }
    let internal = ["中转", "PowerTokens", "回执", "前缀", "http://", "https://"];
    if message.len() <= 400
        && !message.chars().any(char::is_control)
        && !internal.iter().any(|term| message.contains(term))
    {
        return message;
    }
    match action {
        "entries" => "暂时无法读取积分明细，请重试。",
        "send-code" => "暂时无法发送验证码，请重试。",
        _ => "授权请求暂未完成，请重试。",
    }
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut result = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(&mut result, "{byte:02x}");
    }
    result
}

#[tauri::command]
pub(crate) async fn youtube_access(
    trace: CommandTrace,
    state: tauri::State<'_, std::sync::Arc<AccessState>>,
    app: tauri::AppHandle,
    command: Command,
) -> Result<Value, AccessFailure> {
    let trace = trace.enter();
    let catalog = match &command {
        Command::Resources { theater, .. } => Some((None, *theater)),
        Command::ResourceQuery { params, scope } => {
            let theater = match params.get("theater").map(String::as_str) {
                Some("zh") => videobuddy_youtube_core::publisher::Theater::Zh,
                Some("en") => videobuddy_youtube_core::publisher::Theater::En,
                _ => return Ok(json!({"error_code":"resource_input"})),
            };
            Some((Some(scope.clone()), theater))
        }
        _ => None,
    };
    let guard = if let Some((scope, theater)) = catalog {
        match crate::publisher_commands::run(app.clone(), move |d| {
            d.check_catalog_theater(scope.as_deref(), theater)
        })
        .await
        {
            Ok(owner) => Some((owner, theater)),
            Err(e) => return Ok(json!({"error_code":e.code})),
        }
    } else {
        None
    };
    let result = state.execute(command).await.map_err(AccessFailure::from);
    if let Some((owner, theater)) = guard
        && crate::publisher_commands::run(app, move |d| {
            d.check_catalog_theater(Some(&owner), theater)
        })
        .await
        .is_err()
    {
        return Ok(json!({"error_code":"resource_scope"}));
    }
    if let Ok(value) = &result
        && let Some(code) = value.get("error_code").and_then(Value::as_str)
    {
        trace.failed(code, None);
    } else {
        trace.finish(&result);
    }
    result
}

#[cfg(test)]
mod account_tests;

#[cfg(test)]
mod membership_retry_tests {
    use super::*;

    #[test]
    fn membership_retry_stops_on_first_permanent_response_and_caps_transient_attempts() {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        runtime.block_on(async {
            let transient = || RemoteError {
                transient_transport: true,
                ..local_error("synthetic transmission failure")
            };
            let mut calls = 0;
            let result = retry_membership_status(|| {
                calls += 1;
                std::future::ready(match calls {
                    1 => Err(transient()),
                    2 => Err(RemoteError {
                        expired: true,
                        ..local_error("revoked")
                    }),
                    _ => Ok(()),
                })
            })
            .await
            .unwrap_err();
            assert!(result.expired);
            assert_eq!(calls, 2);
            let mut calls = 0;
            let result = retry_membership_status::<(), _, _>(|| {
                calls += 1;
                std::future::ready(Err(transient()))
            })
            .await
            .unwrap_err();
            assert!(result.transient_transport);
            assert_eq!(calls, 3);
            let mut calls = 0;
            let result = retry_membership_status(|| {
                calls += 1;
                std::future::ready(match calls {
                    1 => Err(transient()),
                    _ => Ok("fresh grant"),
                })
            })
            .await
            .unwrap();
            assert_eq!(result, "fresh grant");
            assert_eq!(calls, 2);
        });
    }
}
