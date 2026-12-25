use super::*;
use crate::publisher::{GoogleAccount, GooglePool, GoogleToken};
use crate::publisher::{
    GoogleApplication, GoogleClient, google_application_entropy, validate_google_client,
};
use serde::Deserialize;

#[derive(Serialize, Deserialize)]
struct Credentials {
    #[serde(default)]
    account_id: String,
    client: GoogleClient,
    token: Option<GoogleToken>,
}

impl Workspace {
    fn credential_key(data: &Data, account: &str) -> Result<Option<String>> {
        Ok(data
            .connection
            .query_row(
                "SELECT credential_key FROM google_account_applications WHERE account_id=?1",
                [account],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .filter(|key| !key.is_empty()))
    }
    fn credentials(&self, data: &Data, key: &str) -> Result<Credentials> {
        self.read_secret(data, key)?.ok_or_else(|| {
            Error::business(
                "google_credentials_missing",
                "该账号的本机授权记录缺失，请重新授权；不会自动更换应用。",
            )
        })
    }
    pub fn google_account_token(&self, account: &str) -> Result<Option<GoogleToken>> {
        let data = self.lock()?;
        if let Some(key) = Self::credential_key(&data, account)? {
            Ok(self.credentials(&data, &key)?.token)
        } else {
            self.read_secret(&data, &GooglePool::slot(account))
        }
    }
    pub(in crate::publisher) fn set_google_account_token(
        &self,
        account: &str,
        token: Option<&GoogleToken>,
    ) -> Result<()> {
        let data = self.lock()?;
        let mut map = self.secret_map(&data)?;
        if let Some(key) = Self::credential_key(&data, account)? {
            let mut record = self.credentials(&data, &key)?;
            record.token = token.cloned();
            map.insert(key, serde_json::to_value(record)?);
        } else if let Some(token) = token {
            map.insert(GooglePool::slot(account), serde_json::to_value(token)?);
        } else {
            map.remove(&GooglePool::slot(account));
        }
        if token.is_none() {
            // Also clear unreachable prior generations and the legacy token slot on disconnect.
            for (key, value) in &mut map {
                if key.starts_with("google_credentials_") && value["account_id"] == account {
                    value["token"] = serde_json::Value::Null;
                }
            }
            map.remove(&GooglePool::slot(account));
        }
        data.secrets.write(&serde_json::to_vec(&map)?)
    }

    pub(in crate::publisher) fn commit_google_account(
        &self,
        id: &str,
        client: &GoogleClient,
        token: &GoogleToken,
        before: &[GoogleAccount],
        accounts: Vec<GoogleAccount>,
    ) -> Result<()> {
        let data = self.lock()?;
        let mut settings = self.read_settings(&data.connection)?;
        if settings.google_accounts != before {
            return Err(Error::business(
                "google_accounts_changed",
                "账号信息已经变化，请核对后重新授权。",
            ));
        }
        let pool = GooglePool::new(self);
        let single = pool.single_binding();
        if single {
            if !before.iter().any(|account| account.id == id) {
                pool.check_capacity(&settings)?;
            }
            let account = accounts
                .iter()
                .find(|a| a.id == id)
                .ok_or_else(|| Error::business("google_account_missing", "绑定账号缺失。"))?;
            let channel = crate::publisher::google_pool::unique_channel(&account.channels)?;
            if (!settings.selected_google_account.is_empty()
                && settings.selected_google_account != id)
                || (!settings.selected_channel.is_empty()
                    && settings.selected_channel != channel.id)
            {
                return Err(Error::business(
                    "google_binding_invalid",
                    "绑定已变化，请核对后重新授权。",
                ));
            }
            settings.selected_channel.clone_from(&channel.id);
            settings.selected_google_account = id.into();
            settings.google_binding_released = false;
            crate::publisher::google_pool::initialize_channel_strategy(&mut settings);
        }
        settings.google_accounts = accounts;
        settings.google_needs_channel = false;
        pool.refresh_flattened(&mut settings);
        settings.google_notice = if single {
            crate::publisher::google_pool::active_bound_channel(&settings)?;
            "已绑定唯一发布频道。"
        } else {
            "授权已保存，请选择并核对目标账号与频道。"
        }
        .into();
        let key = format!("google_credentials_{}", super::super::new_id());
        let mut secrets = self.secret_map(&data)?;
        secrets.insert(
            key.clone(),
            serde_json::to_value(Credentials {
                account_id: id.into(),
                client: client.clone(),
                token: Some(token.clone()),
            })?,
        );
        let transaction = data.connection.unchecked_transaction()?;
        self.write_google_application(&data, client, true)?;
        transaction.execute("INSERT INTO google_account_applications(account_id,client_id,credential_key) VALUES(?1,?2,?3) ON CONFLICT(account_id) DO UPDATE SET client_id=excluded.client_id,credential_key=excluded.credential_key",params![id,client.client_id,key])?;
        transaction.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        // Write a fresh immutable generation, then atomically publish only its reference in SQL.
        // A crash before commit leaves an unreachable encrypted record, never a changed old token.
        // A crash after commit has complete credentials and metadata; no recovery reruns OAuth.
        data.secrets.write(&serde_json::to_vec(&secrets)?)?;
        transaction.commit()?;
        Ok(())
    }
    pub fn google_applications(&self) -> Result<Vec<GoogleApplication>> {
        let data = self.lock()?;
        let mut query = data.connection.prepare("SELECT client_id,label,updated_at FROM google_applications ORDER BY updated_at DESC,client_id")?;
        query
            .query_map([], |row| {
                Ok(GoogleApplication {
                    client_id: row.get(0)?,
                    label: row.get(1)?,
                    updated_at: row.get(2)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Into::into)
    }

    fn read_google_application(&self, data: &Data, id: &str) -> Result<GoogleClient> {
        let encrypted: Option<Vec<u8>> = data
            .connection
            .query_row(
                "SELECT encrypted_secret FROM google_applications WHERE client_id=?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        let encrypted = encrypted.ok_or_else(|| {
            Error::business(
                "google_application_missing",
                "该应用尚未保存在当前软件账号中，请先导入或填写配置。",
            )
        })?;
        let plaintext = data
            .secrets
            .unseal(&encrypted, &google_application_entropy(id, self.owner()))?;
        let secret = String::from_utf8(plaintext).map_err(|_| {
            Error::business(
                "google_application_unreadable",
                "应用配置无法读取，请在原 Windows 用户和软件账号下打开，或重新导入。",
            )
        })?;
        validate_google_client(id, &secret)
    }

    pub fn google_application(&self, id: &str) -> Result<GoogleClient> {
        let data = self.lock()?;
        self.read_google_application(&data, id)
    }

    fn fixed_google_clients(&self, data: &Data) -> Result<BTreeMap<String, GoogleClient>> {
        let settings = self.read_settings(&data.connection)?;
        let mut secrets = self.secret_map(data)?;
        let fallback: Option<GoogleClient> = secrets
            .get("google_client")
            .cloned()
            .map(serde_json::from_value)
            .transpose()?;
        let mut clients = BTreeMap::new();
        let mut changed = false;
        for account in settings.google_accounts {
            let slot = format!("google_account_client_{}", account.id);
            let client = if let Some(key) = Self::credential_key(data, &account.id)? {
                self.credentials(data, &key)?.client
            } else if let Some(value) = secrets.get(&slot) {
                serde_json::from_value(value.clone())?
            } else {
                let bound: Option<String> = data
                    .connection
                    .query_row(
                        "SELECT client_id FROM google_account_applications WHERE account_id=?1",
                        [&account.id],
                        |r| r.get(0),
                    )
                    .optional()?;
                let config = if let Some(id) = bound {
                    Some(self.read_google_application(data, &id)?)
                } else {
                    fallback.clone()
                };
                let Some(client) = config else {
                    return Err(Error::business(
                        "google_legacy_client_missing",
                        "原有账号的应用配置缺失，无法安全更改应用；请先核对原应用配置。",
                    ));
                };
                secrets.insert(slot, serde_json::to_value(&client)?);
                changed = true;
                client
            };
            // A historical fixed version is authoritative even when the library has a newer secret.
            clients.insert(
                account.id,
                validate_google_client(&client.client_id, &client.client_secret)?,
            );
        }
        if changed {
            // Additive freezing happens before SQL writes. A crash here only preserves extra
            // copies of old credentials; library/default changes still roll back atomically.
            data.secrets.write(&serde_json::to_vec(&secrets)?)?;
        }
        Ok(clients)
    }

    fn write_google_application(
        &self,
        data: &Data,
        client: &GoogleClient,
        only_missing: bool,
    ) -> Result<()> {
        let exists: bool = data.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM google_applications WHERE client_id=?1)",
            [&client.client_id],
            |r| r.get(0),
        )?;
        if only_missing && exists {
            return Ok(());
        }
        let ciphertext = data.secrets.seal(
            client.client_secret.as_bytes(),
            &google_application_entropy(&client.client_id, self.owner()),
        )?;
        let prefix = client.client_id.split('.').next().unwrap_or_default();
        let tail = &prefix[prefix.len().saturating_sub(12)..];
        data.connection.execute("INSERT INTO google_applications VALUES(?1,?2,?3,?4,?4) ON CONFLICT(client_id) DO UPDATE SET encrypted_secret=excluded.encrypted_secret,updated_at=excluded.updated_at", params![client.client_id, format!("Google 应用 · {tail}"), ciphertext, super::super::now()])?;
        Ok(())
    }

    pub fn save_google_application(&self, client: &GoogleClient) -> Result<()> {
        let client = validate_google_client(&client.client_id, &client.client_secret)?;
        let data = self.lock()?;
        let fixed = self.fixed_google_clients(&data)?;
        let transaction = data.connection.unchecked_transaction()?;
        for (account, original) in fixed {
            self.write_google_application(&data, &original, true)?;
            transaction.execute("INSERT OR IGNORE INTO google_account_applications(account_id,client_id) VALUES(?1,?2)", params![account, original.client_id])?;
        }
        self.write_google_application(&data, &client, false)?;
        let mut settings = self.read_settings(&data.connection)?;
        settings.selected_google_application = client.client_id;
        transaction.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn select_google_application(&self, id: &str) -> Result<()> {
        let data = self.lock()?;
        // The choice must be available to this workspace and decryptable before persisting it.
        self.read_google_application(&data, id)?;
        let mut settings = self.read_settings(&data.connection)?;
        settings.selected_google_application = id.into();
        data.connection.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        Ok(())
    }

    pub fn google_account_client(&self, account: &str) -> Result<Option<GoogleClient>> {
        let data = self.lock()?;
        if !account.is_empty() {
            if self
                .read_settings(&data.connection)?
                .google_removals
                .iter()
                .any(|id| id == account)
            {
                return Err(Error::business(
                    "google_account_removing",
                    "本机授权清理尚未完成，请重试移除该账号。",
                ));
            }
            if let Some(key) = Self::credential_key(&data, account)? {
                return Ok(Some(self.credentials(&data, &key)?.client));
            }
            let slot = format!("google_account_client_{account}");
            if let Some(client) = self.read_secret(&data, &slot)? {
                return Ok(Some(client));
            }
            // Before the first migration only the original compatibility slot is authoritative.
            return self.read_secret(&data, "google_client");
        }
        let selected = self
            .read_settings(&data.connection)?
            .selected_google_application;
        if selected.is_empty() {
            self.read_secret(&data, "google_client")
        } else {
            self.read_google_application(&data, &selected).map(Some)
        }
    }

    pub fn migrate_google_applications(&self) -> Result<()> {
        let data = self.lock()?;
        let legacy: Option<GoogleClient> = self.read_secret(&data, "google_client")?;
        if legacy.is_none()
            && self
                .read_settings(&data.connection)?
                .google_accounts
                .is_empty()
        {
            return Ok(());
        }
        let fixed = self.fixed_google_clients(&data)?;
        let transaction = data.connection.unchecked_transaction()?;
        for (account, original) in fixed {
            self.write_google_application(&data, &original, true)?;
            transaction.execute("INSERT OR IGNORE INTO google_account_applications(account_id,client_id) VALUES(?1,?2)", params![account, original.client_id])?;
        }
        if let Some(client) = legacy {
            let client = validate_google_client(&client.client_id, &client.client_secret)?;
            self.write_google_application(&data, &client, true)?;
            let mut settings = self.read_settings(&data.connection)?;
            if settings.selected_google_application.is_empty() {
                settings.selected_google_application = client.client_id;
                transaction.execute(
                    "INSERT OR REPLACE INTO settings VALUES(1,?1)",
                    [serde_json::to_string(&settings)?],
                )?;
            }
        }
        transaction.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn remove_google_account(&self, id: &str) -> Result<()> {
        let data = self.lock()?;
        let mut settings = self.read_settings(&data.connection)?;
        if !settings.google_accounts.iter().any(|a| a.id == id) {
            return Err(Error::business(
                "google_account_missing",
                "该 Google 授权账号不存在。",
            ));
        }
        // Check both kinds of outstanding work under the same workspace lock as removal.
        for job in self.read_jobs(&data.connection)? {
            if job.google_account_id == id
                && job.stage != crate::publisher::Stage::Complete
                && (!job.youtube_id.is_empty()
                    || self
                        .read_secret::<serde_json::Value>(&data, &format!("upload_{}", job.id))?
                        .is_some())
            {
                return Err(Error::business(
                    "google_upload_pending",
                    "该账号仍有未完成的上传记录。请先完成或核对上传；可以暂时断开并保留账号以便重新授权。",
                ));
            }
        }
        let has_active_batch: bool = data.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM automation_batches
               WHERE json_extract(body, '$.state') NOT IN ('completed', 'ended')
               AND (EXISTS(SELECT 1 FROM json_each(body, '$.members')
                           WHERE json_extract(value, '$.target.account_id') = ?1)
                    OR EXISTS(SELECT 1 FROM json_each(body, '$.selection_config.channels')
                              WHERE json_extract(value, '$.account_id') = ?1)))",
            [id],
            |row| row.get(0),
        )?;
        if has_active_batch {
            return Err(Error::business(
                "google_batch_pending",
                "请先结束当前自动批次，再移除频道绑定。",
            ));
        }
        if !settings.google_removals.iter().any(|a| a == id) {
            settings.google_removals.push(id.into());
        }
        for account in &mut settings.google_accounts {
            if account.id == id {
                account.state = super::super::GoogleState::Disconnected;
            }
        }
        GooglePool::new(self).refresh_flattened(&mut settings);
        settings.google_notice = "正在清理本机授权；若清理未完成，可重试移除该账号。".into();
        // Persist intent before deleting secrets. A crash cannot leave a connected-looking row
        // whose credentials disappeared; startup resumes only this explicitly requested cleanup.
        data.connection.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        self.finish_google_removal(&data, id)
    }

    fn finish_google_removal(&self, data: &Data, id: &str) -> Result<()> {
        let mut secrets = self.secret_map(data)?;
        let active = Self::credential_key(data, id)?;
        secrets.retain(|key, value| {
            key != &GooglePool::slot(id)
                && key != &format!("google_account_client_{id}")
                && active.as_ref() != Some(key)
                && !(key.starts_with("google_credentials_") && value["account_id"] == id)
        });
        data.secrets.write(&serde_json::to_vec(&secrets)?)?;
        let transaction = data.connection.unchecked_transaction()?;
        let mut settings = self.read_settings(&data.connection)?;
        if settings.selected_google_account == id {
            if GooglePool::new(self).single_binding() {
                settings.google_binding_released = true;
            }
            settings.channel_audience = None;
            settings.channel_theater = None;
            settings.selected_google_account.clear();
            settings.selected_channel.clear();
        }
        settings.google_accounts.retain(|a| a.id != id);
        settings.google_removals.retain(|a| a != id);
        GooglePool::new(self).refresh_flattened(&mut settings);
        settings.google_notice = "已移除本机账号及其授权，历史任务保留。".into();
        transaction.execute(
            "DELETE FROM google_account_applications WHERE account_id=?1",
            [id],
        )?;
        transaction.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub(super) fn resume_google_removals(&self) -> Result<()> {
        let data = self.lock()?;
        for id in self.read_settings(&data.connection)?.google_removals {
            self.finish_google_removal(&data, &id)?;
        }
        Ok(())
    }
}
