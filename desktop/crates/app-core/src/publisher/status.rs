use super::{ai::connection, compatibility::digest, *};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex, TryLockError, atomic::AtomicBool};

pub enum StatusOperation {
    Capabilities,
    Send(Value),
    Remove(Value),
}
pub trait StatusGateway: Send + Sync {
    fn perform(
        &self,
        connection: &AiConnection,
        operation: StatusOperation,
        stop: &AtomicBool,
    ) -> Result<Value>;
}
pub(super) struct StatusReporter {
    store: Arc<Workspace>,
    gateway: Arc<dyn StatusGateway>,
    lock: Mutex<()>,
}
impl StatusReporter {
    pub(super) fn new(store: Arc<Workspace>, gateway: Arc<dyn StatusGateway>) -> Self {
        Self {
            store,
            gateway,
            lock: Mutex::new(()),
        }
    }
    fn connection(&self, stop: &AtomicBool) -> Result<AiConnection> {
        let connection = connection(&self.store)?;
        let body = self
            .gateway
            .perform(&connection, StatusOperation::Capabilities, stop)?;
        if body["gatewayVersion"] != 1 || body["features"]["publisherStatus"] != 1 {
            return Err(Error::business(
                "status_unsupported",
                "当前 AI 服务不支持发布状态同步；Google 账号仍可在本机正常使用。",
            ));
        }
        Ok(connection)
    }
    pub(super) fn sync(&self, stop: &AtomicBool) -> Result<String> {
        let _guard = match self.lock.try_lock() {
            Ok(lock) => lock,
            Err(TryLockError::WouldBlock) => return Ok("正在同步，请稍候。".into()),
            Err(error) => return Err(Error::internal("status lock", error)),
        };
        let attempt = (|| {
            if !self.store.settings()?.google_status_sync {
                return Ok("状态同步未开启。".into());
            }
            let connection = self.connection(stop)?;
            if !self.store.settings()?.google_status_sync {
                return Ok("状态同步已关闭。".into());
            }
            let payload = collect(&self.store)?;
            self.store.update_settings(|s| {
                s.google_status_attempted = true;
                s.google_status_destination = connection.base_url.clone();
                s.google_status_key_fingerprint = key_fingerprint(&connection);
                Ok(())
            })?;
            let body = self
                .gateway
                .perform(&connection, StatusOperation::Send(payload), stop)?;
            if body["version"] != 1 || !body["receivedAt"].is_number() {
                return Err(Error::business(
                    "status_unconfirmed",
                    "管理台没有确认接收状态，请稍后重试。",
                ));
            }
            let message = "状态已同步到管理台，未发送密码、授权令牌、文件路径或视频。".to_string();
            self.store.update_settings(|s| {
                s.google_status_synced_at = Some(now());
                s.google_status_notice = message.clone();
                Ok(())
            })?;
            Ok(message)
        })();
        match attempt {
            Ok(message) => Ok(message),
            Err(error) => {
                let message: String = if matches!(
                    error.code.as_str(),
                    "operation_failed" | "network_error" | "timeout" | "cancelled"
                ) {
                    "状态同步未完成，请检查网络或管理台连接；本机任务不受影响。".into()
                } else {
                    error.message.chars().take(300).collect()
                };
                self.store.update_settings(|s| {
                    s.google_status_notice = message.clone();
                    Ok(())
                })?;
                Ok(message)
            }
        }
    }
    pub(super) fn set_enabled(&self, enabled: bool, stop: &AtomicBool) -> Result<String> {
        {
            let _guard = self
                .lock
                .lock()
                .map_err(|e| Error::internal("status lock", e))?;
            self.store.update_settings(|s| {
                s.google_status_sync = enabled;
                Ok(())
            })?;
            if !enabled {
                let mut message = "已停止状态同步。".to_string();
                let settings = self.store.settings()?;
                if settings.google_status_attempted || settings.google_status_synced_at.is_some() {
                    let removed = (|| {
                        let connection = self.connection(stop)?;
                        if settings.google_status_destination != connection.base_url
                            || settings.google_status_key_fingerprint
                                != key_fingerprint(&connection)
                        {
                            return Ok(false);
                        }
                        let body = self.gateway.perform(
                            &connection,
                            StatusOperation::Remove(
                                json!({"installationId":settings.publisher_installation_id}),
                            ),
                            stop,
                        )?;
                        Ok::<_, Error>(body["version"] == 1 && body["removed"] == true)
                    })();
                    if matches!(removed, Ok(true)) {
                        message.push_str("管理台上的本工作台状态已清除。");
                        self.store.update_settings(|s| {
                            s.google_status_attempted = false;
                            s.google_status_synced_at = None;
                            Ok(())
                        })?;
                    } else {
                        message.push_str(
                            "管理台旧记录清除未确认，最多保留 30 天后失效；本机不会再发送状态。",
                        );
                    }
                }
                self.store.update_settings(|s| {
                    s.google_status_notice = message.clone();
                    Ok(())
                })?;
                return Ok(message);
            }
        }
        self.sync(stop)
    }
}
fn key_fingerprint(connection: &AiConnection) -> String {
    digest(format!("Bearer {}", connection.key).as_bytes())
}
fn collect(store: &Workspace) -> Result<Value> {
    let settings = store.update_settings(|s| {
        if s.publisher_installation_id.is_empty() {
            s.publisher_installation_id = uuid::Uuid::new_v4().to_string();
        }
        Ok(())
    })?;
    let jobs = store.jobs()?;
    let mut remaining = 500usize;
    let mut accounts = Vec::new();
    for account in settings.google_accounts.iter().take(50) {
        let mut counts = json!({"queued":0,"running":0,"ready":0,"error":0,"paused":0,"done":0});
        for job in jobs.iter().filter(|j| j.google_account_id == account.id) {
            let state = match job.state {
                JobState::Queued => "queued",
                JobState::Running | JobState::Waiting => "running",
                JobState::Ready => "ready",
                JobState::Error => "error",
                JobState::Paused => "paused",
                JobState::Done => "done",
                JobState::Draft => continue,
            };
            counts[state] = json!(counts[state].as_u64().unwrap_or_default() + 1);
        }
        let channels: Vec<_> = account
            .channels
            .iter()
            .filter(|c| {
                c.id.len() == 24
                    && c.id.starts_with("UC")
                    && c.id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            })
            .take(50.min(remaining))
            .map(|c| json!({"id":c.id,"name":c.name.chars().take(100).collect::<String>()}))
            .collect();
        remaining -= channels.len();
        accounts.push(json!({"id":account.id,"state":account.state,"channelCount":account.channels.len(),"channels":channels,"jobs":counts}));
    }
    // This is the source status protocol's literal version, not the new desktop package version.
    Ok(
        json!({"version":1,"installationId":settings.publisher_installation_id,"appVersion":"0.4.1","accounts":accounts}),
    )
}
#[cfg(test)]
mod tests;
