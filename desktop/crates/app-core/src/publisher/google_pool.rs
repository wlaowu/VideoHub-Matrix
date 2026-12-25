use super::{
    Channel, Error, GoogleAccount, GoogleState, GoogleToken, Result, ServiceSettings, Workspace,
    new_id, now,
};

fn binding_error() -> Error {
    Error::business(
        "google_binding_invalid",
        "请先绑定 YouTube 频道。当前工作区需要一个已连接的账号和唯一匹配的发布频道。",
    )
}

pub(super) fn unique_channel(channels: &[Channel]) -> Result<&Channel> {
    match channels {
        [channel] if !channel.id.is_empty() => Ok(channel),
        [_, _, ..] => Err(Error::business(
            "google_multiple_channels",
            "本次授权返回了多个候选频道，当前工作区仅支持绑定唯一发布频道，请使用单频道授权或移除后重绑。",
        )),
        _ => Err(binding_error()),
    }
}

pub(crate) fn active_bound_channel(settings: &ServiceSettings) -> Result<&Channel> {
    let mut connected = settings
        .google_accounts
        .iter()
        .filter(|a| a.state == GoogleState::Connected);
    let account = connected.next().ok_or_else(binding_error)?;
    if connected.next().is_some()
        || account.id.is_empty()
        || account.id != settings.selected_google_account
    {
        return Err(binding_error());
    }
    let channel = unique_channel(&account.channels)?;
    let flattened = unique_channel(&settings.channels)?;
    if channel.id != settings.selected_channel
        || flattened.id != channel.id
        || flattened.account_id != account.id
    {
        return Err(binding_error());
    }
    Ok(flattened)
}

pub(super) fn initialize_channel_strategy(settings: &mut ServiceSettings) {
    let id = &settings.selected_channel;
    if settings
        .channel_theater
        .as_ref()
        .is_none_or(|saved| &saved.channel_id != id)
    {
        settings.channel_theater = Some(super::ChannelTheater {
            channel_id: id.clone(),
            theater: super::Theater::Zh,
        });
    }
    if settings
        .channel_audience
        .as_ref()
        .is_none_or(|saved| &saved.channel_id != id)
    {
        settings.channel_audience = Some(super::ChannelAudience {
            channel_id: id.clone(),
            audience: super::ChannelAudienceValue::General,
        });
    }
}

pub struct GooglePool<'a> {
    store: &'a Workspace,
}
impl<'a> GooglePool<'a> {
    pub(super) fn single_binding(&self) -> bool {
        self.store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
    }
    pub(super) fn check_capacity(&self, settings: &ServiceSettings) -> Result<()> {
        if self.single_binding() {
            let accounts = &settings.google_accounts;
            let released = settings.google_binding_released
                && accounts
                    .iter()
                    .all(|a| a.state == GoogleState::Disconnected);
            if settings.selected_channel.is_empty()
                && settings.selected_google_account.is_empty()
                && (accounts.is_empty() || released)
            {
                return Ok(());
            }
            return Err(Error::business(
                "google_pool_limit",
                "请重新授权原账号；如需换绑，请先移除原绑定。",
            ));
        }
        if settings.google_accounts.len() >= 3 {
            return Err(Error::business(
                "google_pool_limit",
                "最多保存3个Google发布账号，请先移除不使用的账号。",
            ));
        }
        Ok(())
    }
    pub fn new(store: &'a Workspace) -> Self {
        Self { store }
    }
    pub fn slot(id: &str) -> String {
        if id.is_empty() {
            "google_token".into()
        } else {
            format!("google_token_{id}")
        }
    }
    pub fn accounts(&self) -> Result<Vec<GoogleAccount>> {
        Ok(self.store.settings()?.google_accounts)
    }
    pub fn get(&self, id: &str) -> Result<GoogleAccount> {
        self.accounts()?
            .into_iter()
            .find(|a| a.id == id)
            .ok_or_else(|| {
                Error::business(
                    "google_account_missing",
                    "该 Google 授权账号不存在，请重新选择。",
                )
            })
    }
    pub fn resolve(&self, channel: &str, account: &str) -> Result<String> {
        super::rules::resolve_account(&self.store.settings()?, channel, account)
    }
    pub(super) fn ensure_application_available(
        &self,
        account: &str,
        client_id: &str,
    ) -> Result<()> {
        for saved in self.accounts()? {
            if self.single_binding() && saved.state == GoogleState::Disconnected {
                // A retained historical identity does not reserve the OAuth application.
                continue;
            }
            if saved.id != account
                && self
                    .store
                    .google_account_client(&saved.id)?
                    .is_some_and(|client| client.client_id == client_id)
            {
                return Err(Error::business(
                    "google_application_in_use",
                    format!(
                        "此应用已绑定「{}」。请在该账号行重新授权，或为新账号选择其他桌面应用。",
                        saved.label
                    ),
                ));
            }
        }
        Ok(())
    }
    fn rebuild_channels(settings: &mut ServiceSettings) {
        settings.channels = settings
            .google_accounts
            .iter()
            .filter(|a| a.state == GoogleState::Connected)
            .flat_map(|a| {
                a.channels.iter().map(|c| Channel {
                    id: c.id.clone(),
                    name: c.name.clone(),
                    thumbnail_url: c.thumbnail_url.clone(),
                    account_id: a.id.clone(),
                    account_label: a.label.clone(),
                })
            })
            .collect();
    }
    pub(super) fn flatten(settings: &mut ServiceSettings) {
        Self::rebuild_channels(settings);
        if !settings.channels.iter().any(|c| {
            c.id == settings.selected_channel && c.account_id == settings.selected_google_account
        }) {
            settings.selected_channel.clear();
            settings.selected_google_account.clear();
        }
    }
    pub(super) fn refresh_flattened(&self, settings: &mut ServiceSettings) {
        if self.single_binding() {
            // The selected pair identifies the binding even while it is disconnected.
            Self::rebuild_channels(settings);
        } else {
            Self::flatten(settings);
        }
    }
    pub fn migrate(&self) -> Result<()> {
        let Some(token) = self.store.secret::<GoogleToken>("google_token")? else {
            return Ok(());
        };
        let settings = self.store.settings()?;
        let mut accounts = settings.google_accounts.clone();
        if !accounts.iter().any(|a| a.id == "legacy-google") {
            accounts.push(GoogleAccount {
                id: "legacy-google".into(),
                label: settings
                    .channels
                    .first()
                    .map(|c| c.name.clone())
                    .unwrap_or_else(|| "原有 Google 授权".into()),
                channels: settings.channels.clone(),
                state: GoogleState::Connected,
                updated_at: now(),
            });
        }
        self.store
            .set_secret(&Self::slot("legacy-google"), Some(&token))?;
        let channels = accounts
            .iter()
            .find(|a| a.id == "legacy-google")
            .map(|a| a.channels.clone())
            .unwrap_or_default();
        self.store.update_settings(|s| {
            s.google_accounts = accounts;
            if s.selected_google_account.is_empty() {
                s.selected_google_account = "legacy-google".into();
            }
            self.refresh_flattened(s);
            Ok(())
        })?;
        for job in self.store.jobs()? {
            if job.google_account_id.is_empty() && channels.iter().any(|c| c.id == job.channel_id) {
                self.store.update(&job.id, |j| {
                    j.google_account_id = "legacy-google".into();
                    Ok(())
                })?;
            }
        }
        self.store.set_secret::<GoogleToken>("google_token", None)
    }
    pub fn register(
        &self,
        token: &GoogleToken,
        channels: Vec<Channel>,
        expected: &str,
    ) -> Result<String> {
        if self.single_binding() {
            let fixed = self.store.google_account_client(expected)?.ok_or_else(|| {
                Error::business(
                    "google_account_client_missing",
                    "缺少 Google 应用配置，请先配置后授权。",
                )
            })?;
            return self.register_with_client(token, channels, expected, &fixed);
        }
        self.register_inner(token, channels, expected, None)
    }
    pub(super) fn register_with_client(
        &self,
        token: &GoogleToken,
        channels: Vec<Channel>,
        expected: &str,
        client: &super::GoogleClient,
    ) -> Result<String> {
        self.register_inner(token, channels, expected, Some(client))
    }
    fn register_inner(
        &self,
        token: &GoogleToken,
        channels: Vec<Channel>,
        expected: &str,
        client: Option<&super::GoogleClient>,
    ) -> Result<String> {
        self.migrate()?;
        if channels.is_empty() {
            return Err(Error::business(
                "channel_missing",
                "该账号尚未创建 YouTube 频道，请先创建后重新授权。",
            ));
        }
        let settings = self.store.settings()?;
        let before = &settings.google_accounts;
        if self.single_binding() {
            let returned = unique_channel(&channels)?;
            if !expected.is_empty()
                && ((!settings.selected_google_account.is_empty()
                    && settings.selected_google_account != expected)
                    || (!settings.selected_channel.is_empty()
                        && settings.selected_channel != returned.id)
                    || before
                        .iter()
                        .any(|a| a.id != expected && a.state == GoogleState::Connected))
            {
                return Err(binding_error());
            }
        }
        let ids = |items: &[Channel]| {
            items
                .iter()
                .map(|c| c.id.clone())
                .collect::<std::collections::BTreeSet<_>>()
        };
        let desired = ids(&channels);
        let chosen = if !expected.is_empty() {
            let account = self.get(expected)?;
            if ids(&account.channels) != desired {
                return Err(Error::business(
                    "google_identity_mismatch",
                    "本次授权的频道与该账号原有频道不一致，旧授权未改变。请重新选择正确的 YouTube 身份。",
                ));
            }
            if let Some(client) = client
                && self
                    .store
                    .google_account_client(expected)?
                    .is_some_and(|fixed| fixed.client_id != client.client_id)
            {
                return Err(Error::business(
                    "google_account_client_mismatch",
                    "该账号已绑定其他应用，请从原账号行重新授权并使用原应用配置。",
                ));
            }
            Some(account.id)
        } else if self.single_binding() {
            // Starting a new authorization must never revive a historical task identity.
            None
        } else {
            let mut matches = Vec::new();
            for account in before {
                if ids(&account.channels) != desired {
                    continue;
                }
                if let Some(client) = client {
                    let fixed = self.store.google_account_client(&account.id)?;
                    if !fixed.is_some_and(|c| {
                        c.client_id == client.client_id && c.client_secret == client.client_secret
                    }) {
                        continue;
                    }
                }
                matches.push(account);
            }
            if matches.len() == 1 {
                Some(matches[0].id.clone())
            } else {
                None
            }
        };
        let mut accounts = before.clone();
        let id = if let Some(id) = chosen {
            id
        } else {
            self.check_capacity(&settings)?;
            let id = new_id();
            accounts.push(GoogleAccount {
                id: id.clone(),
                label: channels.first().ok_or_else(binding_error)?.name.clone(),
                channels: Vec::new(),
                state: GoogleState::Connected,
                updated_at: now(),
            });
            id
        };
        if let Some(account) = accounts.iter_mut().find(|a| a.id == id) {
            account.channels = channels;
            account.state = GoogleState::Connected;
            account.updated_at = now();
        }
        if let Some(client) = client {
            self.ensure_application_available(&id, &client.client_id)?;
            self.store
                .commit_google_account(&id, client, token, before, accounts)?;
        } else {
            self.store.set_secret(&Self::slot(&id), Some(token))?;
            self.store.update_settings(|s| {
                s.google_accounts = accounts;
                s.google_notice = "授权已保存，请选择并核对目标账号与频道。".into();
                self.refresh_flattened(s);
                Ok(())
            })?;
        }
        Ok(id)
    }
    pub fn unavailable(&self, id: &str, state: GoogleState) -> Result<()> {
        self.store.set_google_account_token(id, None)?;
        self.store.update_settings(|s| {
            if id.is_empty() {
                s.channels.clear();
                s.selected_channel.clear();
                s.google_notice = "授权已失效，请重新连接。".into();
            } else {
                for a in &mut s.google_accounts {
                    if a.id == id {
                        a.state = state;
                        a.updated_at = now();
                    }
                }
                self.refresh_flattened(s);
            }
            Ok(())
        })?;
        Ok(())
    }
    pub fn rename(&self, id: &str, label: &str) -> Result<()> {
        let label = label.trim();
        if label.is_empty() || label.chars().count() > 60 {
            return Err(Error::business(
                "invalid_google_label",
                "账号备注需为 1 至 60 个字。",
            ));
        }
        self.get(id)?;
        self.store.update_settings(|s| {
            for a in &mut s.google_accounts {
                if a.id == id {
                    a.label = label.into();
                }
            }
            self.refresh_flattened(s);
            Ok(())
        })?;
        Ok(())
    }
    pub fn select(&self, channel: &str, account: &str) -> Result<()> {
        if self.single_binding() {
            return Err(Error::business(
                "google_binding_invalid",
                "当前工作区使用绑定的唯一发布频道。如需换绑，请先移除原绑定。",
            ));
        }
        let settings = self.store.settings()?;
        if !settings.channels.iter().any(|c| c.id == channel) {
            return Err(Error::business(
                "channel_unavailable",
                "请选择已授权列表中的频道。",
            ));
        }
        let account = self.resolve(channel, account)?;
        self.store.update_settings(|s| {
            s.selected_channel = channel.into();
            s.selected_google_account = account;
            Ok(())
        })?;
        Ok(())
    }
    pub fn refresh_channels(&self, id: &str, channels: Vec<Channel>) -> Result<()> {
        if self.single_binding() {
            let mut mismatch = None;
            self.store.update_settings(|s| {
                let bound = active_bound_channel(s)?;
                if bound.account_id != id {
                    return Err(binding_error());
                }
                let verified = unique_channel(&channels).and_then(|returned| {
                    if returned.id == bound.id {
                        Ok(())
                    } else {
                        Err(Error::business(
                            "google_channel_mismatch",
                            "本次授权返回的频道与已绑定频道不一致，请重新授权原频道或移除后重绑。",
                        ))
                    }
                });
                let account = s
                    .google_accounts
                    .iter_mut()
                    .find(|a| a.id == id)
                    .ok_or_else(binding_error)?;
                match verified {
                    Ok(()) => account.channels = channels,
                    Err(err) => {
                        // Keep the original identity for reauthorization, but block new work.
                        account.state = GoogleState::Expired;
                        mismatch = Some(err);
                    }
                }
                account.updated_at = now();
                self.refresh_flattened(s);
                if mismatch.is_none() {
                    initialize_channel_strategy(s);
                }
                Ok(())
            })?;
            return mismatch.map_or(Ok(()), Err);
        }
        self.store.update_settings(|s| {
            for a in &mut s.google_accounts {
                if a.id == id {
                    a.channels = channels.clone();
                    a.updated_at = now();
                }
            }
            self.refresh_flattened(s);
            Ok(())
        })?;
        Ok(())
    }
    pub fn remove(&self, id: &str) -> Result<()> {
        self.store.remove_google_account(id)
    }
}
