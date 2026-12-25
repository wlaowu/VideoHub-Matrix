use super::compatibility::digest;
use super::{Error, Owner, Result, SecretStorage, Workspace, new_id, now};
use crate::legacy_json::python_json;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

const DEFAULT_ORIGIN: &str = "https://videokit.live";
const FORMER_ORIGIN: &str = "https://43.128.202.6";

pub(super) fn relocation_pair(from: &str, to: &str) -> bool {
    matches!(
        (from, to),
        ("https://127.0.0.1", FORMER_ORIGIN | DEFAULT_ORIGIN) | (FORMER_ORIGIN, DEFAULT_ORIGIN)
    )
}
const PRODUCT: &str = "publisher";
// Wire compatibility follows the migrated source, independently of the template's package version.
const CLIENT_COMPATIBILITY_VERSION: &str = "0.6.0";
mod billing;
mod import_license;
mod recovery;
pub use recovery::{
    LicenseStatus, RecoveryCode, RecoveryConfirmation, RecoveryCredentials, RecoveryResult,
};
mod license;
pub(crate) use license::AiSession;
mod epoch;
mod legacy;
mod records;
mod relocation;
mod resource_cache;
mod resources;
mod youtube_workspace;
pub use legacy::ClaimResult;
pub use records::{AccountRecords, BillingKind, CommerceKind};
pub use relocation::PlatformRelocationResult;
pub(super) use youtube_workspace::valid_youtube_owner;
pub use youtube_workspace::{VerifiedYouTubeMember, YouTubeMembership};

pub struct AccountReply {
    pub status: u16,
    pub body: Value,
}
pub struct LicenseRequest<'a> {
    pub origin: &'a str,
    pub proxy: &'a str,
    pub token: &'a str,
}
/// A transport exchanges bytes only; protocol versions, identity and permissions stay here.
pub struct PublisherBillingRequest<'a> {
    pub origin: &'a str,
    pub proxy: &'a str,
    pub token: &'a str,
    pub key: Option<&'a str>,
    pub method: &'a str,
    pub path: &'a str,
    pub body: Option<&'a Value>,
}
pub trait AccountGateway: Send + Sync {
    fn publisher_billing(
        &self,
        _request: PublisherBillingRequest<'_>,
        _stop: &std::sync::atomic::AtomicBool,
    ) -> Result<AccountReply> {
        Err(Error::business(
            "publisher_billing_unavailable",
            "平台尚未提供新版发布积分服务，请联系管理员升级。",
        ))
    }

    fn request(
        &self,
        origin: &str,
        proxy: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
    ) -> Result<AccountReply>;
    fn resource_get(
        &self,
        _request: super::ResourceHttpRequest<'_>,
        _stop: &std::sync::atomic::AtomicBool,
    ) -> Result<super::ResourceHttpReply> {
        Err(Error::business(
            "resource_unavailable",
            "资源库服务尚未就绪。",
        ))
    }
    fn check_license(
        &self,
        request: LicenseRequest<'_>,
        stop: &std::sync::atomic::AtomicBool,
    ) -> Result<AccountReply> {
        if stop.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(super::media::cancelled());
        }
        self.request(
            request.origin,
            request.proxy,
            "GET",
            "/products/publisher/me",
            None,
            Some(request.token),
        )
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct PlatformIdentity {
    pub id: String,
    pub email: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformSession {
    pub id: String,
    pub expires_at: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformAccess {
    pub state: String,
    pub expires_at: Option<String>,
    pub operator_exempt: bool,
    pub can_start: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformSnapshot {
    pub product_id: String,
    pub account: PlatformIdentity,
    pub session: PlatformSession,
    pub access: PlatformAccess,
}
#[derive(Clone, Serialize, Deserialize)]
struct SessionRecord {
    origin: String,
    token: String,
    snapshot: PlatformSnapshot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    relocation: Option<relocation::RelocatedSession>,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AccountSecrets {
    session: Option<SessionRecord>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LegacyClaim {
    pub profile: String,
    pub state: String,
    pub fingerprint: String,
    #[serde(default)]
    pub source: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Preferences {
    origin: String,
    installation_id: String,
    proxy: String,
    legacy_claim: Option<LegacyClaim>,
    resource_profile: String,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            origin: DEFAULT_ORIGIN.into(),
            installation_id: new_id(),
            proxy: String::new(),
            legacy_claim: None,
            resource_profile: "staging".into(),
        }
    }
}
struct MembershipGrant {
    member: VerifiedYouTubeMember,
    revision: u64,
    verified: std::time::Instant,
}

struct State {
    session_generation: String,
    preferences: Preferences,
    record: Option<SessionRecord>,
    youtube: Option<MembershipGrant>,
    youtube_selected: Option<Owner>,
    verified_at: f64,
    online: bool,
    message: String,
}
#[derive(Serialize)]
pub struct AccountStatus {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_provider: Option<&'static str>,
    pub profile_key: Option<String>,
    pub session_scope: Option<String>,
    pub logged_in: bool,
    pub has_saved_session: bool,
    pub online: bool,
    pub message: String,
    pub account: Option<PlatformIdentity>,
    pub access: Option<PlatformAccess>,
    pub expires_at: Option<String>,
    pub legacy_available: bool,
    pub legacy_source_required: bool,
}
#[derive(Serialize)]
pub struct LogoutResult {
    pub local_cleared: bool,
    pub remote_revoked: bool,
    pub message: String,
}

pub struct DesktopAccount {
    pub(crate) update_gate: Arc<crate::updates::UpdateGate>,
    root: PathBuf,
    vault: Arc<dyn SecretStorage>,
    gateway: Arc<dyn AccountGateway>,
    youtube_membership: Option<Arc<dyn YouTubeMembership>>,
    youtube_only: bool,
    state: Mutex<State>,
    resource_requests: resources::ResourceRequests,
    catalog: Mutex<resource_cache::CatalogState>,
}
impl super::google::AuthorizationAuthority for DesktopAccount {
    fn with_session(
        &self,
        expected: &Owner,
        commit: &mut dyn FnMut() -> Result<String>,
    ) -> Result<String> {
        let mut state = self.lock()?;
        let owner = if state.record.is_none() && state.youtube_selected.is_some() {
            self.refresh_youtube_locked(&mut state)?;
            Self::live_youtube(&state)
                .ok_or_else(|| {
                    Error::business("youtube_access_required", "请先验证 YouTube 会员授权。")
                })?
                .owner()
        } else {
            let record = Self::session(&state)?;
            Owner {
                origin: record.origin.clone(),
                product_id: PRODUCT.into(),
                account_id: record.snapshot.account.id.clone(),
            }
        };
        if &owner != expected {
            return Err(Error::business(
                "workspace_owner_mismatch",
                "授权所属的软件账号已变化，本次结果未保存。",
            ));
        }
        // Keep the verified software identity stable through credential publication.
        // Login/refresh/logout use this same account lock, not a second authority flag.
        commit()
    }
}

pub fn account_origin(input: &str) -> Result<String> {
    let value = input.trim().trim_end_matches('/');
    let parsed = url::Url::parse(value).map_err(|_| {
        Error::business(
            "account_origin_invalid",
            "账号服务配置不可用，请联系服务提供方。",
        )
    })?;
    let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || !matches!(parsed.path(), "" | "/")
        || !(parsed.scheme() == "https" || (parsed.scheme() == "http" && local))
    {
        return Err(Error::business(
            "account_origin_invalid",
            "账号服务配置不可用，请联系服务提供方。",
        ));
    }
    Ok(value.into())
}
fn epoch(value: &str) -> Result<f64> {
    epoch::parse(value).ok_or_else(protocol_error)
}
fn protocol_error() -> Error {
    Error::business("account_protocol_invalid", "平台返回的账号或业务归属无效。")
}
fn checked_snapshot(value: Value) -> Result<PlatformSnapshot> {
    let s: PlatformSnapshot = serde_json::from_value(value).map_err(|_| protocol_error())?;
    let id = s.account.id.as_bytes();
    if s.product_id != PRODUCT
        || id.is_empty()
        || id.len() > 128
        || !id[0].is_ascii_alphanumeric()
        || !id
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(b))
        || !s.account.email.contains('@')
        || s.account.email.chars().count() > 254
        || s.session.id.is_empty()
        || s.session.id.chars().count() > 128
        || !matches!(
            s.access.state.as_str(),
            "registered" | "active" | "suspended"
        )
    {
        return Err(protocol_error());
    }
    epoch(&s.session.expires_at)?;
    if let Some(t) = &s.access.expires_at {
        epoch(t)?;
    }
    Ok(s)
}
fn exchange(
    gateway: &dyn AccountGateway,
    p: &Preferences,
    origin: &str,
    method: &str,
    path: &str,
    body: Option<&Value>,
    token: Option<&str>,
) -> Result<Value> {
    let mut reply = gateway.request(origin, &p.proxy, method, path, body, token)?;
    // Older v5 deployments alias duplicate registration to INPUT_INVALID while
    // retaining 409. Interpret that alias only at the public registration boundary.
    if method == "POST"
        && path == "/auth/register"
        && reply.status == 409
        && reply.body.get("code").and_then(Value::as_str) == Some("INPUT_INVALID")
    {
        reply.body["code"] = json!("ACCOUNT_EXISTS");
    }
    checked_reply(reply)
}
fn checked_reply(reply: AccountReply) -> Result<Value> {
    if (300..400).contains(&reply.status) {
        return Err(Error::business(
            "account_redirect",
            "账号服务暂时不可用，请稍后重试或联系服务提供方。",
        ));
    }
    if reply.status >= 400 {
        let code = reply.body.get("code").and_then(Value::as_str).unwrap_or("");
        let message = match code {
            "LOGIN_INVALID" => "邮箱或密码不正确。",
            "SESSION_EXPIRED" => "登录已失效，请重新登录。",
            "PRODUCT_DEVICE_LIMIT" => {
                "发布软件已在其他设备登录。重装或换机后，可选择“恢复此设备授权”。"
            }
            "PRODUCT_SUSPENDED" => "发布业务账号已停用。",
            "CODE_COOLDOWN" => "请稍后再申请验证码。",
            "CODE_INVALID" => "验证码无效或已过期。",
            "ACCOUNT_EXISTS" => "邮箱已经注册，请直接登录。",
            "LICENSE_FILE_INVALID" => "授权文件无效、已损坏或不属于当前平台，请重新选择。",
            "LICENSE_PRODUCT_MISMATCH" => "请选择 Publisher 的授权文件。",
            "LICENSE_BOUND_TO_OTHER_ACCOUNT" => "此授权文件已绑定其他账号，请核对当前登录账号。",
            "PRODUCT_LICENSE_DEVICE_MISMATCH" => {
                "原授权绑定在其他设备。重装或换机后，请选择“恢复此设备授权”。"
            }
            "LICENSE_REVOKED" => "此授权文件已撤销，请联系服务提供方。",
            "LICENSE_INVALID" => "当前授权已到期或不可用，请联系服务提供方续期。",
            "LICENSE_NOT_CURRENT" => "此文件已用于历史授权，请使用当前授权文件。",
            "LICENSE_ALREADY_ACTIVE" => {
                "当前账号已有有效发布授权，无需重复激活。重装或换机后，请选择“恢复此设备授权”。"
            }
            "LICENSE_RECOVERY_UNAVAILABLE" => {
                "当前账号没有可恢复的有效 Publisher 文件授权，请核对授权状态。"
            }
            "LICENSE_RECOVERY_CHANGED" => "授权状态已变化，请重新获取恢复验证码。",
            "LICENSE_FILE_CONFLICT" => "授权文件状态已变化，请使用原文件重新导入核对。",
            "PRODUCT_LICENSE_UNAVAILABLE" => "Publisher 授权文件服务尚未就绪，请联系服务提供方。",
            "INPUT_INVALID" => "提交的信息不符合要求，请检查输入后重试。",
            "MAIL_UNAVAILABLE" => "平台邮件服务尚未配置，请联系提供方。",
            "RESULT_UNKNOWN" => "邮件提交结果尚未确认，请先查看邮箱再重试。",
            "CLIENT_VERSION_UNSUPPORTED" => "请升级软件后重新登录。",
            "PRODUCT_ACCESS_DISABLED" => "平台尚未开启新版账号登录。",
            "PRODUCT_AI_DISABLED" => "平台尚未开启软件账号 AI 服务。",
            "PRODUCT_BILLING_DISABLED" => "平台尚未开启分业务账务查询。",
            "PRODUCT_COMMERCE_DISABLED" => "平台尚未开启业务订单查询，请联系提供方升级。",
            "ORDER_NOT_FOUND" => "当前软件账号中没有这笔发布业务订单。",
            "ROUTE_NOT_FOUND" => "平台尚未提供此功能，请联系提供方升级。",
            "PRODUCT_AI_REQUEST_NOT_FOUND" => "当前账号中没有此生成请求。",
            "PRODUCT_AI_PREDECESSOR_REQUIRED" => "上次生成尚未确认，请保留原编号，先检查生成记录。",
            "PRODUCT_AI_REQUEST_CLOSED" => "此请求已有后续生成，请继续最新请求。",
            "AI_GATEWAY_MODEL_FORBIDDEN" => "所选模型不可用，请先检测 AI 服务。",
            "AI_GATEWAY_OUTCOME_UNKNOWN" => {
                "生成结果尚未确认，已保留原请求编号；不会自动重复生成。"
            }
            "AI_GATEWAY_REPLAY_UNAVAILABLE" => {
                "请求仍在执行、结果未确认或缓存已过期，请先核对生成记录。"
            }
            "AI_GATEWAY_NO_ACCOUNT" => "平台暂无可用 AI 服务账号，请稍后按原编号继续。",
            "AI_GATEWAY_BUSY" => "AI 服务正在忙碌，请稍后按原编号继续。",
            "AI_GATEWAY_DISABLED" => "平台 AI 服务尚未启用。",
            "IDEMPOTENCY_CONFLICT" => "请求编号与原内容不一致，请先核对上次生成。",
            "RATE_LIMITED" => "操作过于频繁，请稍后重试。",
            _ => "账号请求未完成，请检查平台状态后重试。",
        };
        let known = message != "账号请求未完成，请检查平台状态后重试。";
        let mut error =
            Error::business(if known { code } else { "account_service_error" }, message);
        error.http_status = Some(reply.status);
        return Err(error);
    }
    if reply.body.get("protocolVersion") != Some(&json!(5))
        || reply.body.get("productsVersion") != Some(&json!(1))
        || !matches!(
            reply.body.get("profile").and_then(Value::as_str),
            Some("staging" | "production")
        )
        || !reply.body.get("data").is_some_and(Value::is_object)
    {
        return Err(protocol_error());
    }
    Ok(reply.body["data"].clone())
}

impl DesktopAccount {
    pub fn open(
        root: &Path,
        vault: Arc<dyn SecretStorage>,
        gateway: Arc<dyn AccountGateway>,
    ) -> Result<Self> {
        Self::open_mode(root, vault, gateway, false)
    }
    pub fn open_youtube(
        root: &Path,
        vault: Arc<dyn SecretStorage>,
        gateway: Arc<dyn AccountGateway>,
        authority: Arc<dyn YouTubeMembership>,
    ) -> Result<Self> {
        Self::open_mode(root, vault, gateway, true)?.with_youtube_membership(authority)
    }
    fn open_mode(
        root: &Path,
        vault: Arc<dyn SecretStorage>,
        gateway: Arc<dyn AccountGateway>,
        youtube_only: bool,
    ) -> Result<Self> {
        fs::create_dir_all(root)?;
        let mut preferences: Preferences = if youtube_only {
            Preferences::default()
        } else {
            match fs::read(root.join("account-preferences.json")) {
                Ok(b) => serde_json::from_slice(&b)?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Preferences::default(),
                Err(e) => return Err(e.into()),
            }
        };
        account_origin(&preferences.origin)?;
        let bytes = if youtube_only {
            Vec::new()
        } else {
            vault.read()?
        };
        let secrets: AccountSecrets = if bytes.is_empty() {
            AccountSecrets::default()
        } else {
            serde_json::from_slice(&bytes)?
        };
        if let Some(record) = &secrets.session {
            account_origin(&record.origin)?;
            checked_snapshot(serde_json::to_value(&record.snapshot)?)?;
            relocation::recover_preferences(&mut preferences, record)?;
        }
        let value = Self {
            update_gate: Arc::new(crate::updates::UpdateGate::new(false)),
            root: root.canonicalize()?,
            vault,
            gateway,
            youtube_membership: None,
            youtube_only,
            resource_requests: resources::ResourceRequests::default(),
            catalog: Mutex::new(resource_cache::CatalogState::default()),
            state: Mutex::new(State {
                session_generation: new_id(),
                preferences,
                record: secrets.session,
                youtube: None,
                youtube_selected: None,
                verified_at: 0.0,
                online: false,
                message: "请登录发布软件账号。".into(),
            }),
        };
        if !youtube_only {
            value.adopt_default_origin()?;
            relocation::adopt_production_resource_profile(&mut value.lock()?.preferences);
            value.save_preferences(&value.lock()?.preferences)?;
        }
        Ok(value)
    }
    pub fn with_update_gate(mut self, gate: Arc<crate::updates::UpdateGate>) -> Self {
        self.update_gate = gate;
        self
    }
    fn lock(&self) -> Result<MutexGuard<'_, State>> {
        let mut state = self
            .state
            .lock()
            .map_err(|e| Error::internal("account lock", e))?;
        self.invalidate_changed_youtube_session(&mut state)?;
        Ok(state)
    }
    fn save_preferences(&self, p: &Preferences) -> Result<()> {
        let mut temporary = tempfile::NamedTempFile::new_in(&self.root)?;
        temporary.write_all(&serde_json::to_vec(p)?)?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(self.root.join("account-preferences.json"))
            .map_err(|e| Error::internal("account preferences replace", e.error))?;
        Ok(())
    }
    fn save_session(&self, record: Option<SessionRecord>) -> Result<()> {
        self.vault
            .write(&serde_json::to_vec(&AccountSecrets { session: record })?)
    }
    fn session(state: &State) -> Result<&SessionRecord> {
        if state.record.is_none() && state.youtube_selected.is_some() {
            return Err(Error::business(
                "publisher_account_required",
                "此操作沿用原 Publisher 软件账号授权，当前 YouTube 会员无法使用。",
            ));
        }
        let record = state
            .record
            .as_ref()
            .filter(|_| state.verified_at != 0.0)
            .ok_or_else(|| Error::business("account_login_required", "请先登录发布软件账号。"))?;
        if epoch(&record.snapshot.session.expires_at)? <= now() {
            return Err(Error::business(
                "SESSION_EXPIRED",
                "账号会话已到期，请重新登录。",
            ));
        }
        Ok(record)
    }
    fn profile(record: &SessionRecord) -> String {
        digest(
            python_json(
                &json!([record.origin, PRODUCT, record.snapshot.account.id]),
                true,
            )
            .as_bytes(),
        )
    }
    fn status_of(&self, s: &State) -> Result<AccountStatus> {
        if self.youtube_only || (s.record.is_none() && s.youtube_selected.is_some()) {
            return self.youtube_status(s);
        }
        let live = s
            .record
            .as_ref()
            .filter(|_| s.verified_at != 0.0)
            .filter(|r| epoch(&r.snapshot.session.expires_at).is_ok_and(|t| t > now()));
        let authorization_until = live
            .filter(|r| s.online && Self::validate_work_access(&r.snapshot).is_ok())
            .map(|r| {
                let session = epoch(&r.snapshot.session.expires_at)?;
                let access = &r.snapshot.access;
                Ok::<f64, Error>(if access.operator_exempt {
                    session
                } else {
                    access
                        .expires_at
                        .as_deref()
                        .map(epoch)
                        .transpose()?
                        .unwrap_or(session)
                        .min(session)
                })
            })
            .transpose()?;
        self.update_gate
            .observe(live.map(|r| resources::scope(r, s)), authorization_until)?;
        Ok(AccountStatus {
            workspace_provider: None,
            profile_key: live.map(Self::profile),
            session_scope: live.map(|r| resources::scope(r, s)),
            logged_in: live.is_some(),
            has_saved_session: s.record.is_some(),
            online: s.online,
            message: s.message.clone(),
            account: live.map(|r| r.snapshot.account.clone()),
            access: live.map(|r| r.snapshot.access.clone()),
            expires_at: live.map(|r| r.snapshot.session.expires_at.clone()),
            legacy_available: live.is_some_and(|r| {
                self.root.join("workspace.sqlite3").is_file()
                    && s.preferences
                        .legacy_claim
                        .as_ref()
                        .is_none_or(|c| c.state != "done" && c.profile == Self::profile(r))
            }),
            legacy_source_required: live.is_some_and(|r| {
                (!self.root.join("workspace.sqlite3").is_file()
                    || s.preferences
                        .legacy_claim
                        .as_ref()
                        .is_some_and(|c| c.source.is_some()))
                    && s.preferences
                        .legacy_claim
                        .as_ref()
                        .is_none_or(|c| c.state != "done" && c.profile == Self::profile(r))
            }),
        })
    }
    pub fn status(&self) -> Result<AccountStatus> {
        let s = self.lock()?;
        self.status_of(&s)
    }
    pub fn configure(&self, origin: &str, proxy: &str) -> Result<AccountStatus> {
        if self.youtube_only {
            return Err(Error::business(
                "youtube_only",
                "此版本使用 VideoHub 会员授权。",
            ));
        }
        let mut s = self.lock()?;
        if s.record.is_some() || s.youtube_selected.is_some() {
            return Err(Error::business(
                "account_error",
                "请先退出当前账号，再修改平台连接。",
            ));
        }
        if !proxy.is_empty()
            && (!(proxy.starts_with("http://") || proxy.starts_with("https://"))
                || proxy
                    .split("://")
                    .nth(1)
                    .is_none_or(|v| v.is_empty() || v.chars().count() > 500)
                || proxy.chars().any(char::is_whitespace))
        {
            return Err(Error::business(
                "account_error",
                "账号服务配置不可用，请联系服务提供方。",
            ));
        }
        let mut next = s.preferences.clone();
        next.origin = account_origin(origin)?;
        if next.origin != s.preferences.origin {
            next.resource_profile = if next.origin == DEFAULT_ORIGIN {
                "production"
            } else {
                "staging"
            }
            .into();
        }
        next.proxy = proxy.into();
        self.save_preferences(&next)?;
        s.preferences = next;
        self.status_of(&s)
    }
    fn public_request(&self, path: &str, body: Value) -> Result<Value> {
        let s = self.lock()?;
        exchange(
            self.gateway.as_ref(),
            &s.preferences,
            &s.preferences.origin,
            "POST",
            path,
            Some(&body),
            None,
        )
    }
    pub fn verification(&self, email: &str, purpose: &str) -> Result<Value> {
        if !matches!(purpose, "register" | "password_reset") {
            return Err(Error::business("account_error", "验证码用途无效。"));
        }
        self.public_request(
            "/auth/verification-codes",
            json!({"email":email,"purpose":purpose}),
        )
    }
    pub fn register(&self, email: &str, password: &str, code: &str) -> Result<Value> {
        self.public_request(
            "/auth/register",
            json!({"email":email,"password":password,"code":code}),
        )
    }
    pub fn reset_password(&self, email: &str, password: &str, code: &str) -> Result<Value> {
        self.public_request(
            "/auth/password-reset",
            json!({"email":email,"password":password,"code":code}),
        )
    }
    pub fn login(&self, email: &str, password: &str) -> Result<AccountStatus> {
        if self.youtube_only {
            return Err(Error::business(
                "youtube_only",
                "请使用 VideoHub 卡密验证。",
            ));
        }
        let mut s = self.lock()?;
        if s.record.is_some() || s.youtube_selected.is_some() {
            return Err(Error::business(
                "account_error",
                "请先退出当前账号，再切换登录。",
            ));
        }
        let result = exchange(
            self.gateway.as_ref(),
            &s.preferences,
            &s.preferences.origin,
            "POST",
            "/products/publisher/auth/login",
            Some(
                &json!({"email":email,"password":password,"installationId":s.preferences.installation_id,"platform":"windows","appVersion":CLIENT_COMPATIBILITY_VERSION}),
            ),
            None,
        )?;
        let snapshot = checked_snapshot(result.clone())?;
        let token = result
            .get("sessionToken")
            .and_then(Value::as_str)
            .unwrap_or("");
        if token.len() != 64
            || !token
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || crate::legacy_unicode::casefold(&snapshot.account.email)
                != crate::legacy_unicode::casefold(email.trim())
        {
            return Err(protocol_error());
        }
        let record = SessionRecord {
            origin: s.preferences.origin.clone(),
            token: token.into(),
            snapshot,
            relocation: None,
        };
        self.save_session(Some(record.clone()))?;
        s.record = Some(record);
        s.session_generation = new_id();
        s.online = true;
        s.verified_at = now();
        s.message = "已登录发布业务。".into();
        self.status_of(&s)
    }
    fn refresh_locked(&self, s: &mut State) -> Result<()> {
        let Some(record) = &s.record else {
            return Ok(());
        };
        let result = (|| {
            let snapshot = checked_snapshot(exchange(
                self.gateway.as_ref(),
                &s.preferences,
                &record.origin,
                "GET",
                "/products/publisher/me",
                None,
                Some(&record.token),
            )?)?;
            if snapshot.account.id != record.snapshot.account.id
                || snapshot.session.id != record.snapshot.session.id
            {
                return Err(protocol_error());
            }
            let next = SessionRecord {
                snapshot,
                ..record.clone()
            };
            self.save_session(Some(next.clone()))?;
            Ok(next)
        })();
        match result {
            Ok(next) => {
                s.record = Some(next);
                s.online = true;
                s.verified_at = now();
                s.message = "账号状态已更新。".into();
                Ok(())
            }
            Err(error) => {
                s.online = false;
                s.message = error.message.clone();
                if matches!(error.http_status, Some(401 | 403)) {
                    self.save_session(None)?;
                    s.record = None;
                    s.verified_at = 0.0;
                }
                Err(error)
            }
        }
    }
    pub fn refresh(&self) -> Result<AccountStatus> {
        let mut s = self.lock()?;
        if s.record.is_none() && s.youtube_selected.is_some() {
            let opening = s.youtube.is_none();
            self.refresh_youtube_session(&mut s, opening)?;
        } else {
            self.refresh_locked(&mut s)?;
        }
        self.status_of(&s)
    }
    pub(crate) fn authorize_update(&self) -> Result<crate::updates::UpdatePermit> {
        let mut state = self.lock()?;
        let result = self.refresh_locked(&mut state);
        self.status_of(&state)?;
        result?;
        Self::validate_work_access(&Self::session(&state)?.snapshot)?;
        self.update_gate.permit()
    }
    pub fn require_work(&self) -> Result<()> {
        let mut s = self.lock()?;
        if s.record.is_none() && s.youtube_selected.is_some() {
            self.refresh_youtube_locked(&mut s)?;
            self.status_of(&s)?;
            return self.update_gate.require();
        }
        Self::session(&s)?;
        if now() - s.verified_at > 60.0 || !s.online {
            self.refresh_locked(&mut s)?;
        }
        self.status_of(&s)?;
        self.update_gate.require()?;
        let snapshot = &Self::session(&s)?.snapshot;
        Self::validate_work_access(snapshot)
    }
    // Preflight reads the current local authority without refreshing or mutating a session.
    pub(crate) fn preflight_access(&self, expected_owner: Option<&Owner>) -> Result<()> {
        let state = self.lock()?;
        self.status_of(&state)?;
        self.update_gate.require()?;
        let owner = if state.record.is_none() && state.youtube_selected.is_some() {
            Self::live_youtube(&state)
                .map(VerifiedYouTubeMember::owner)
                .ok_or_else(|| {
                    Error::business("youtube_access_required", "请刷新 YouTube 会员授权后重试。")
                })?
        } else {
            let session = Self::session(&state)?;
            Self::validate_work_access(&session.snapshot)?;
            Owner {
                origin: session.origin.clone(),
                product_id: PRODUCT.into(),
                account_id: session.snapshot.account.id.clone(),
            }
        };
        if expected_owner.is_some_and(|expected| expected != &owner) {
            return Err(Error::business(
                "workspace_owner_mismatch",
                "软件会话已切换，原工作区任务未执行。",
            ));
        }
        Ok(())
    }
    fn validate_work_access(snapshot: &PlatformSnapshot) -> Result<()> {
        let access = &snapshot.access;
        if !access.can_start
            || (!access.operator_exempt
                && access
                    .expires_at
                    .as_ref()
                    .map(|t| epoch(t))
                    .transpose()?
                    .is_some_and(|t| t <= now()))
        {
            return Err(Error::business(
                "PRODUCT_ACCESS_REQUIRED",
                "发布业务尚未开通或已到期，请联系提供方。",
            ));
        }
        Ok(())
    }
    pub fn owner(&self) -> Result<Owner> {
        let s = self.lock()?;
        if let Some(member) = Self::live_youtube(&s) {
            return Ok(member.owner());
        }
        let r = Self::session(&s)?;
        Ok(Owner {
            origin: r.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: r.snapshot.account.id.clone(),
        })
    }
    pub fn profile_key(&self) -> Result<String> {
        let s = self.lock()?;
        if let Some(member) = Self::live_youtube(&s) {
            return Ok(member.profile());
        }
        Ok(Self::profile(Self::session(&s)?))
    }
    pub fn workspace_path(&self) -> Result<PathBuf> {
        Ok(self.root.join("profiles").join(self.profile_key()?))
    }
    pub fn open_workspace(
        &self,
        output_root: &Path,
        vault: Arc<dyn SecretStorage>,
    ) -> Result<Workspace> {
        let s = self.lock()?;
        if let Some(member) = Self::live_youtube(&s) {
            let profile = member.profile();
            let workspace = Workspace::open(
                &self.root.join("profiles").join(&profile),
                &output_root.join(&profile[..16]),
                Some(member.owner()),
                vault,
                true,
            )?;
            workspace.initialize_platform_settings(None)?;
            return Ok(workspace);
        }
        let r = Self::session(&s)?;
        let profile = Self::profile(r);
        let store = Workspace::open(
            &self.root.join("profiles").join(&profile),
            &output_root.join(&profile[..16]),
            Some(Owner {
                origin: r.origin.clone(),
                product_id: PRODUCT.into(),
                account_id: r.snapshot.account.id.clone(),
            }),
            vault,
            true,
        )?;
        store.initialize_platform_settings(Some(&r.origin))?;
        Ok(store)
    }
    pub fn logout(&self) -> Result<LogoutResult> {
        let mut s = self.lock()?;
        if self.youtube_only || (s.record.is_none() && s.youtube_selected.is_some()) {
            return self.logout_youtube_locked(&mut s);
        }
        let confirmed = if let Some(r) = &s.record {
            match exchange(
                self.gateway.as_ref(),
                &s.preferences,
                &r.origin,
                "POST",
                "/products/publisher/auth/logout",
                Some(&json!({})),
                Some(&r.token),
            ) {
                Ok(value) => {
                    value.get("productId") == Some(&json!(PRODUCT))
                        && value.get("loggedOut") == Some(&json!(true))
                }
                Err(e) => matches!(e.http_status, Some(401 | 403)),
            }
        } else {
            false
        };
        self.save_session(None)?;
        s.record = None;
        s.online = false;
        s.verified_at = 0.0;
        self.update_gate.observe(None, None)?;
        s.message = if confirmed {
            "已退出账号。"
        } else {
            "本机已退出；服务端撤销未确认，会话将在到期后失效。"
        }
        .into();
        Ok(LogoutResult {
            local_cleared: true,
            remote_revoked: confirmed,
            message: s.message.clone(),
        })
    }
}

#[cfg(test)]
mod tests;
