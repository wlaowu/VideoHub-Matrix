mod authorization;
mod distribution;
mod inventory;
mod setup;
#[cfg(test)]
mod tests;
pub(super) mod upload;

use super::*;
pub use authorization::{
    AuthFailure, AuthFailureKind, AuthStage, AuthorizationResult, AuthorizationStatus,
};
pub use distribution::{DistributionClient, distribution_client};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, atomic::AtomicBool},
};
pub use upload::RecoveryInspection;

pub struct GoogleConnection {
    pub token: String,
    pub proxy: String,
}
pub enum GoogleOperation {
    ChannelsMine {
        page: Option<String>,
    },
    ChannelUploads {
        channel: String,
    },
    Playlist {
        playlist: String,
        page: Option<String>,
    },
    Videos {
        ids: Vec<String>,
        details: VideoDetails,
    },
    CreateUpload {
        size: u64,
        metadata: Value,
    },
    UploadStatus {
        url: String,
        size: u64,
    },
    UploadChunk {
        url: String,
        size: u64,
        offset: u64,
        bytes: Vec<u8>,
    },
    Thumbnail {
        video: String,
        bytes: Vec<u8>,
    },
    Publish {
        metadata: Value,
    },
}
#[derive(Clone, Copy)]
pub enum VideoDetails {
    Inventory,
    Recovery,
    Processing,
    Visibility,
}
pub struct GoogleReply {
    pub status: u16,
    pub body: Value,
    pub location: String,
    pub range: String,
}
impl GoogleReply {
    pub fn checked(self) -> Result<Self> {
        if self.status >= 400 {
            Err(service_failure(self.status, &self.body))
        } else {
            Ok(self)
        }
    }
}
pub trait GoogleCallback: Send {
    fn redirect_url(&self) -> String;
    fn receive(&mut self, state: &str, stop: &AtomicBool) -> Result<String>;
}
pub trait GoogleGateway: Send + Sync {
    fn downloads(&self) -> Option<Arc<dyn GoogleDownloadSource>> {
        None
    }
    fn default_client(&self) -> Result<Option<GoogleClient>>;
    fn callback(&self) -> Result<Box<dyn GoogleCallback>>;
    fn open_browser(&self, url: &str) -> Result<()>;
    fn open_help(&self) -> Result<()> {
        Err(Error::business(
            "google_help_missing",
            "图文指南暂不可用，请按软件内步骤继续。",
        ))
    }
    fn token(
        &self,
        proxy: &str,
        fields: &BTreeMap<String, String>,
        stop: &AtomicBool,
    ) -> Result<GoogleReply>;
    fn revoke(&self, proxy: &str, token: &str) -> Result<bool>;
    fn perform(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
    ) -> Result<GoogleReply>;
    fn perform_with_progress(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
        _progress: &mut dyn FnMut(u64, bool) -> Result<()>,
    ) -> Result<GoogleReply> {
        self.perform(connection, operation, stop)
    }
}
pub(super) trait AuthorizationAuthority: Send + Sync {
    fn with_session(
        &self,
        owner: &Owner,
        commit: &mut dyn FnMut() -> Result<String>,
    ) -> Result<String>;
}
pub struct Google {
    store: Arc<Workspace>,
    gateway: Arc<dyn GoogleGateway>,
    token_lock: Mutex<()>,
    authorization: Mutex<authorization::State>,
    recovery: Mutex<BTreeMap<String, upload::RecoveryTicket>>,
    authority: Option<Arc<dyn AuthorizationAuthority>>,
    downloads: Option<Arc<dyn GoogleDownloadSource>>,
    setup: Mutex<super::google_setup::DownloadReceiver>,
}
impl Google {
    pub fn new(store: Arc<Workspace>, gateway: Arc<dyn GoogleGateway>) -> Self {
        let downloads = gateway.downloads();
        Self {
            store,
            gateway,
            token_lock: Mutex::new(()),
            authorization: Mutex::new(authorization::State::default()),
            recovery: Mutex::new(BTreeMap::new()),
            authority: None,
            downloads,
            setup: Mutex::new(super::google_setup::DownloadReceiver::default()),
        }
    }
    pub(super) fn with_authority(mut self, authority: Arc<dyn AuthorizationAuthority>) -> Self {
        self.authority = Some(authority);
        self
    }
    pub fn client_config(&self) -> Result<Option<GoogleClient>> {
        match self.store.google_account_client("")? {
            Some(client) => Ok(Some(client)),
            None => self.gateway.default_client(),
        }
    }
    pub fn configure(&self, bytes: &[u8]) -> Result<()> {
        if self.authorization_status()?.waiting {
            return Err(Error::business(
                "google_authorizing",
                "请等待当前任务或授权结束。",
            ));
        }
        let client = super::google_applications::parse_client(bytes)?;
        self.save_client(&client.client_id, &client.client_secret)
    }
    pub fn save_client(&self, id: &str, secret: &str) -> Result<()> {
        if self.authorization_status()?.waiting {
            return Err(Error::business(
                "google_authorizing",
                "请先完成或取消当前授权。",
            ));
        }
        let client = validate_google_client(id, secret)?;
        let mut save = || {
            self.migrate_applications()?;
            self.store.save_google_application(&client)?;
            Ok(String::new())
        };
        if let (Some(authority), Some(owner)) = (&self.authority, self.store.owner()) {
            authority.with_session(owner, &mut save)?;
        } else {
            save()?;
        }
        Ok(())
    }
    pub fn migrate_applications(&self) -> Result<()> {
        match self.store.migrate_google_applications() {
            Ok(()) => return Ok(()),
            Err(error) if error.code == "google_legacy_client_missing" => {
                let Some(client) = self.gateway.default_client()? else {
                    return Err(error);
                };
                validate_google_client(&client.client_id, &client.client_secret)?;
                self.store.set_secret("google_client", Some(&client))?;
            }
            Err(error) => return Err(error),
        }
        self.store.migrate_google_applications()
    }
    fn access_token(&self, account: &str, stop: &AtomicBool) -> Result<String> {
        let _lock = self
            .token_lock
            .lock()
            .map_err(|e| Error::internal("Google token", e))?;
        let pool = GooglePool::new(&self.store);
        if !account.is_empty() && pool.get(account)?.state != GoogleState::Connected {
            return Err(Error::business(
                "google_disconnected",
                "任务绑定的 Google 账号已断开或授权失效，请重新连接；不会自动换号。",
            ));
        }
        let token = self.store.google_account_token(account)?.ok_or_else(|| {
            Error::business("google_unconfigured", "请先连接 Google 并选择上传频道。")
        })?;
        if token.expires_at > now() + 90.0 {
            return Ok(token.access_token);
        }
        let config = match self.store.google_account_client(account)? {
            Some(client) => Some(client),
            None => self.gateway.default_client()?,
        }
        .ok_or_else(|| {
            Error::business(
                "google_client_missing",
                "发行方 Google 应用配置不可用，请联系软件提供方。",
            )
        })?;
        let mut fields = BTreeMap::from([
            ("client_id".into(), config.client_id),
            ("refresh_token".into(), token.refresh_token.clone()),
            ("grant_type".into(), "refresh_token".into()),
        ]);
        if !config.client_secret.is_empty() {
            fields.insert("client_secret".into(), config.client_secret);
        }
        let reply = self
            .gateway
            .token(&self.store.settings()?.proxy, &fields, stop)?;
        if reply.status == 400 && reply.body["error"] == "invalid_grant" {
            pool.unavailable(account, GoogleState::Expired)?;
        }
        let body = reply.checked()?.body;
        let mut updated = serde_json::to_value(token)?;
        let fields = body.as_object().ok_or_else(|| {
            Error::business("google_token_invalid", "Google 授权响应无效，请重新连接。")
        })?;
        for (key, value) in fields {
            updated[key] = value.clone();
        }
        let mut token: GoogleToken = serde_json::from_value(updated).map_err(|_| {
            Error::business("google_token_invalid", "Google 授权响应无效，请重新连接。")
        })?;
        token.expires_at = now() + body["expires_in"].as_f64().unwrap_or(3600.0);
        self.store.set_google_account_token(account, Some(&token))?;
        Ok(token.access_token)
    }
    fn request(
        &self,
        account: &str,
        operation: GoogleOperation,
        stop: &AtomicBool,
    ) -> Result<GoogleReply> {
        self.request_progress(account, operation, stop, &mut |_, _| Ok(()))
    }
    fn request_progress(
        &self,
        account: &str,
        operation: GoogleOperation,
        stop: &AtomicBool,
        progress: &mut dyn FnMut(u64, bool) -> Result<()>,
    ) -> Result<GoogleReply> {
        let connection = self.request_connection(account, stop)?;
        self.perform_connected(account, &connection, operation, stop, progress)
    }
    fn request_connection(&self, account: &str, stop: &AtomicBool) -> Result<GoogleConnection> {
        Ok(GoogleConnection {
            token: self.access_token(account, stop)?,
            proxy: self.store.settings()?.proxy,
        })
    }
    fn perform_connected(
        &self,
        account: &str,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
        progress: &mut dyn FnMut(u64, bool) -> Result<()>,
    ) -> Result<GoogleReply> {
        let reply = self
            .gateway
            .perform_with_progress(connection, operation, stop, progress)?;
        if reply.status == 401 {
            let _lock = self
                .token_lock
                .lock()
                .map_err(|e| Error::internal("Google token", e))?;
            if let Some(mut token) = self.store.google_account_token(account)? {
                token.expires_at = 0.0;
                self.store.set_google_account_token(account, Some(&token))?;
            }
        }
        Ok(reply)
    }
    fn channels(&self, token: String, stop: &AtomicBool) -> Result<Vec<Channel>> {
        let connection = GoogleConnection {
            token,
            proxy: self.store.settings()?.proxy,
        };
        let mut page = None;
        let mut seen = std::collections::HashSet::new();
        let mut channels: Vec<Channel> = Vec::new();
        for _ in 0..10 {
            let body = self
                .gateway
                .perform(
                    &connection,
                    GoogleOperation::ChannelsMine { page: page.clone() },
                    stop,
                )?
                .checked()?
                .body;
            for item in items(&body)? {
                let channel = Channel {
                    id: field(item, "id")?.into(),
                    name: field(&item["snippet"], "title")?.into(),
                    thumbnail_url: ["default", "medium", "high"].into_iter().find_map(|size| {
                        let image = item["snippet"]["thumbnails"][size]["url"]
                            .as_str()
                            .filter(|url| !url.is_empty() && url.len() <= 4096)
                            .map(str::to_owned);
                        image.filter(|url| super::resource_library::image_url(&Some(url.clone())))
                    }),
                    ..Channel::default()
                };
                if let Some(previous) = channels.iter_mut().find(|c| c.id == channel.id) {
                    *previous = channel;
                } else {
                    channels.push(channel);
                }
            }
            page = body["nextPageToken"]
                .as_str()
                .filter(|p| !p.is_empty())
                .map(str::to_owned);
            let Some(next) = &page else {
                return Ok(channels);
            };
            if !seen.insert(next.clone()) {
                return Err(Error::business(
                    "google_pagination",
                    "授权频道分页异常，请稍后重试。",
                ));
            }
        }
        Err(Error::business(
            "google_channel_limit",
            "授权频道数量超过本版读取范围，未保存不完整列表。",
        ))
    }
    pub(crate) fn verify_resource_binding(
        &self,
        account: &str,
        channel: &str,
        application: &str,
        stop: &AtomicBool,
    ) -> Result<()> {
        GooglePool::new(&self.store).resolve(channel, account)?;
        if !application.is_empty()
            && self
                .store
                .google_account_client(account)?
                .is_none_or(|c| c.client_id != application)
        {
            return Err(Error::business(
                "google_binding_invalid",
                "该任务绑定的Google应用已变化，请重新核对。",
            ));
        }
        self.assert_channel(channel, account, stop)
    }
    fn assert_channel(&self, channel: &str, account: &str, stop: &AtomicBool) -> Result<()> {
        let pool = GooglePool::new(&self.store);
        if pool.single_binding() {
            let settings = self.store.settings()?;
            let bound = super::google_pool::active_bound_channel(&settings)?;
            if bound.id == channel && bound.account_id == account {
                let returned = self.channels(self.access_token(account, stop)?, stop)?;
                // Check the live token response and re-check the stored binding after I/O.
                return pool.refresh_channels(account, returned);
            }
            return Err(Error::business(
                "google_channel_mismatch",
                "当前绑定与任务的账号或频道不一致，已停止上传。",
            ));
        }
        if channel.is_empty()
            || !self
                .channels(self.access_token(account, stop)?, stop)?
                .iter()
                .any(|c| c.id == channel)
        {
            return Err(Error::business(
                "google_channel_mismatch",
                "当前授权与任务绑定的频道不一致，已停止上传。请核对频道 ID。",
            ));
        }
        Ok(())
    }
    pub fn refresh_channels(&self) -> Result<Vec<Channel>> {
        let pool = GooglePool::new(&self.store);
        let accounts = pool.accounts()?;
        let stop = AtomicBool::new(false);
        if pool.single_binding() {
            let settings = self.store.settings()?;
            let bound = super::google_pool::active_bound_channel(&settings)?;
            let channels = self.channels(self.access_token(&bound.account_id, &stop)?, &stop)?;
            pool.refresh_channels(&bound.account_id, channels)?;
            return Ok(self.store.settings()?.channels);
        }
        if accounts.is_empty() {
            let channels = self.channels(self.access_token("", &stop)?, &stop)?;
            self.store.update_settings(|s| {
                s.channels = channels.clone();
                if !channels.iter().any(|c| c.id == s.selected_channel) {
                    s.selected_channel.clear();
                }
                Ok(())
            })?;
            return Ok(channels);
        }
        let mut failures = 0;
        for account in accounts
            .into_iter()
            .filter(|a| a.state == GoogleState::Connected)
        {
            let result = self
                .access_token(&account.id, &stop)
                .and_then(|token| self.channels(token, &stop));
            match result {
                Ok(channels) => pool.refresh_channels(&account.id, channels)?,
                Err(_) => failures += 1,
            }
        }
        let settings = self.store.update_settings(|s| {
            s.google_notice = if failures == 0 {
                "频道列表已刷新，请核对账号和频道 ID。".into()
            } else {
                format!("频道列表已刷新，{failures} 个账号刷新未完成。")
            };
            Ok(())
        })?;
        Ok(settings.channels)
    }
    pub fn disconnect(&self, account: Option<&str>, revoke: bool) -> Result<String> {
        if self.authorization_status()?.waiting {
            return Err(Error::business(
                "google_authorizing",
                "请先完成当前授权再断开连接。",
            ));
        }
        let selected = self.store.settings()?.selected_google_account;
        let account = account.unwrap_or(&selected);
        let pool = GooglePool::new(&self.store);
        if !account.is_empty() {
            pool.get(account)?;
        }
        let token = self.store.google_account_token(account)?;
        let revoked = if revoke && let Some(token) = token {
            let token = if token.refresh_token.is_empty() {
                token.access_token
            } else {
                token.refresh_token
            };
            self.gateway
                .revoke(&self.store.settings()?.proxy, &token)
                .unwrap_or(false)
        } else {
            false
        };
        pool.unavailable(account, GoogleState::Disconnected)?;
        let message = format!(
            "已清除本机授权。{}",
            if revoked {
                "Google 端也已撤销授权。"
            } else if revoke {
                "Google 端撤销未确认；可在 Google 账号权限页面管理。"
            } else {
                "Google 端授权保留。"
            }
        );
        self.store.update_settings(|s| {
            s.google_notice = message.clone();
            Ok(())
        })?;
        Ok(message)
    }
}
fn items(body: &Value) -> Result<&[Value]> {
    match body.get("items") {
        None => Ok(&[]),
        Some(Value::Array(items)) => Ok(items),
        _ => Err(Error::business(
            "google_response_invalid",
            "Google 返回内容格式不正确，请稍后继续。",
        )),
    }
}
fn field<'a>(body: &'a Value, name: &str) -> Result<&'a str> {
    body[name].as_str().ok_or_else(|| {
        Error::business(
            "google_response_invalid",
            "Google 返回内容格式不正确，请稍后继续。",
        )
    })
}
