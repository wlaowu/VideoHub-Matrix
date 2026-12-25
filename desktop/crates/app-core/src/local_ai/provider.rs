use super::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard, TryLockError, atomic::AtomicBool},
};
#[cfg(test)]
mod tests;

pub trait LocalVault: Send + Sync {
    fn read(&self) -> Result<Option<Value>>;
    fn write(&self, value: &Value) -> Result<()>;
}
pub trait Clock: Send + Sync {
    fn now(&self) -> f64;
}
pub struct SystemClock;
impl Clock for SystemClock {
    fn now(&self) -> f64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs_f64()
    }
}
pub enum SubscriptionOperation {
    Discovery,
    Jwks {
        url: String,
    },
    Token {
        fields: BTreeMap<String, String>,
    },
    Models {
        token: String,
    },
    Revoke {
        url: String,
        fields: BTreeMap<String, String>,
    },
}
pub struct SubscriptionReply {
    pub status: u16,
    pub body: Value,
    pub request_id: Option<String>,
}
pub trait SubscriptionGateway: Send + Sync {
    fn request(
        &self,
        operation: SubscriptionOperation,
        stop: &AtomicBool,
    ) -> Result<SubscriptionReply>;
    fn stream(
        &self,
        token: &str,
        request: &Value,
        stop: &AtomicBool,
        receive: &mut dyn FnMut(&[u8]) -> Result<bool>,
    ) -> Result<()>;
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Profile {
    pub client_id: String,
    pub subject: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refresh_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id_token: Option<String>,
    pub scopes: Vec<String>,
    pub expires_at: f64,
    #[serde(default)]
    pub earliest_refresh_at: Option<Value>,
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Record {
    pub version: u32,
    pub host_id: String,
    pub local_key: String,
    pub profiles: BTreeMap<String, Profile>,
    pub active: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_client: Option<String>,
}
pub(super) struct Pending {
    pub state: String,
    pub nonce: String,
    pub verifier: String,
    pub redirect_uri: String,
    pub expires: f64,
    pub client_id: Option<String>,
    pub subject: Option<String>,
}
pub(super) struct State {
    pub record: Record,
    pub pending: Option<Pending>,
    pub metadata: Option<Value>,
    pub catalog: Option<(Option<String>, f64, Vec<Value>)>,
    pub last_result: Option<Value>,
    pub busy: bool,
}
pub struct Provider {
    pub(super) state: Mutex<State>,
    pub(super) vault: Arc<dyn LocalVault>,
    pub(super) gateway: Arc<dyn SubscriptionGateway>,
    pub(super) clock: Arc<dyn Clock>,
    pub(super) inference: Mutex<()>,
}
impl Provider {
    pub fn new(
        vault: Arc<dyn LocalVault>,
        gateway: Arc<dyn SubscriptionGateway>,
        clock: Arc<dyn Clock>,
    ) -> Result<Self> {
        let record = match vault.read()? {
            Some(value) => serde_json::from_value::<Record>(value).map_err(|_| {
                Error::new(
                    "invalid_local_storage",
                    "本机安全存储格式无效，原记录已保留。",
                    500,
                )
            })?,
            None => {
                let record = Record {
                    version: 1,
                    host_id: format!("urn:uuid:{}", uuid::Uuid::new_v4()),
                    local_key: new_local_key()?,
                    profiles: BTreeMap::new(),
                    active: None,
                    pending_client: None,
                };
                vault.write(&serde_json::to_value(&record)?)?;
                record
            }
        };
        if record.version != 1 || record.local_key.is_empty() || record.host_id.is_empty() {
            return Err(Error::new(
                "invalid_local_storage",
                "本机安全存储格式或版本无效，原记录已保留。",
                500,
            ));
        }
        Ok(Self {
            state: Mutex::new(State {
                record,
                pending: None,
                metadata: None,
                catalog: None,
                last_result: None,
                busy: false,
            }),
            vault,
            gateway,
            clock,
            inference: Mutex::new(()),
        })
    }
    pub(super) fn lock(&self) -> Result<MutexGuard<'_, State>> {
        self.state.lock().map_err(|_| Error::internal())
    }
    pub(super) fn save(&self, state: &mut State, record: Record) -> Result<()> {
        self.vault.write(&serde_json::to_value(&record)?)?;
        state.record = record;
        Ok(())
    }
    pub fn authenticate_local(&self, bearer: &str) -> Result<bool> {
        Ok(constant_eq(bearer, &self.lock()?.record.local_key))
    }
    pub fn local_key(&self) -> Result<String> {
        Ok(self.lock()?.record.local_key.clone())
    }
    pub fn rotate_key(&self) -> Result<()> {
        let mut state = self.lock()?;
        let mut record = state.record.clone();
        record.local_key = new_local_key()?;
        self.save(&mut state, record)
    }
    pub fn status(&self) -> Result<Value> {
        let state = self.lock()?;
        let profile = state
            .record
            .active
            .as_ref()
            .and_then(|id| state.record.profiles.get(id));
        Ok(
            json!({"connected":profile.is_some_and(|p|p.access_token.as_ref().is_some_and(|s|!s.is_empty())),"plan_enabled":profile.is_some_and(|p|p.scopes.iter().any(|s|s==DIRECT_SCOPE)),"account_label":profile.map(|p|if !p.email.is_empty(){p.email.as_str()}else if !p.name.is_empty(){p.name.as_str()}else{"未连接"}).unwrap_or("未连接"),"connection_id":state.record.active,"busy":state.busy,"auth_pending":state.pending.as_ref().is_some_and(|p|p.expires>self.clock.now()),"billing_mode":"chatgpt_plan","paid_api_fallback":false,"image_generation":false,"last_result":state.last_result}),
        )
    }
    pub(super) fn active<'a>(&self, state: &'a State) -> Result<&'a Profile> {
        let profile = state
            .record
            .active
            .as_ref()
            .and_then(|id| state.record.profiles.get(id))
            .filter(|p| p.access_token.as_ref().is_some_and(|t| !t.is_empty()))
            .ok_or_else(|| {
                Error::new(
                    "authorization_required",
                    "请先在官方页面连接 ChatGPT 账号。",
                    401,
                )
            })?;
        if !profile.scopes.iter().any(|s| s == DIRECT_SCOPE) {
            return Err(Error::new(
                "plan_permission_required",
                "已登录，但尚未获准使用 ChatGPT 套餐。",
                403,
            ));
        }
        Ok(profile)
    }
    pub(super) fn json(
        &self,
        operation: SubscriptionOperation,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let reply = self.gateway.request(operation, stop)?;
        checked(&reply)?;
        if !reply.body.is_object() {
            return Err(Error::new(
                "invalid_upstream_response",
                "官方服务返回格式异常，操作未确认成功。",
                502,
            ));
        }
        Ok(reply.body)
    }
    pub fn access_token(&self, stop: &AtomicBool) -> Result<String> {
        self.access_locked(&mut *self.lock()?, stop)
    }
    pub fn models(&self, stop: &AtomicBool) -> Result<Vec<Value>> {
        let mut state = self.lock()?;
        self.models_locked(&mut state, stop)
    }
    fn models_locked(&self, state: &mut State, stop: &AtomicBool) -> Result<Vec<Value>> {
        self.active(state)?;
        if let Some((active, expires, rows)) = &state.catalog
            && active == &state.record.active
            && *expires > self.clock.now()
        {
            return Ok(rows.clone());
        }
        let token = self.access_locked(state, stop)?;
        let body = self.json(SubscriptionOperation::Models { token }, stop)?;
        let rows = body["models"].as_array().ok_or_else(|| {
            Error::new(
                "invalid_model_catalog",
                "无法读取该账号的订阅模型列表。",
                502,
            )
        })?;
        let models:Vec<_>=rows.iter().filter(|row|row["visibility"]=="list"&&row["slug"].is_string()).map(|row|json!({"id":row["slug"],"object":"model","owned_by":"openai","display_name":row.get("display_name").unwrap_or(&row["slug"])})).collect();
        state.catalog = Some((
            state.record.active.clone(),
            self.clock.now() + 300.,
            models.clone(),
        ));
        Ok(models)
    }
    pub fn generate(
        &self,
        body: &Value,
        stop: &AtomicBool,
        emit: &mut dyn FnMut(&Value) -> Result<()>,
    ) -> Result<Value> {
        let request = prepare_request(body)?;
        let _gate = match self.inference.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::WouldBlock) => {
                return Err(Error::new(
                    "local_busy",
                    "本机当前有一个生成任务，请等待完成。",
                    429,
                ));
            }
            Err(_) => return Err(Error::internal()),
        };
        self.lock()?.busy = true;
        struct Busy<'a>(&'a Provider);
        impl Drop for Busy<'_> {
            fn drop(&mut self) {
                if let Ok(mut state) = self.0.state.lock() {
                    state.busy = false;
                }
            }
        }
        let _busy = Busy(self);
        let started = self.clock.now();
        let token = {
            let mut state = self.lock()?;
            if !self
                .models_locked(&mut state, stop)?
                .iter()
                .any(|row| row["id"] == request["model"])
            {
                return Err(Error::new(
                    "model_unavailable",
                    "所选模型不在当前账号可用列表中。",
                    400,
                ));
            }
            self.access_locked(&mut state, stop)?
        };
        let mut stream = EventStream::new(started);
        let mut result = Value::Null;
        self.gateway.stream(&token,&request,stop,&mut|bytes|{
            stream.push(bytes,self.clock.now(),&mut|event|{
                if event["type"]=="response.completed"{result=event.get("response").cloned().unwrap_or_else(||json!({}));self.lock()?.last_result=Some(json!({"completed_at":self.clock.now() as i64,"model":request["model"],"response_id":result["id"],"usage":result["usage"],"billing_mode":"chatgpt_plan"}));}emit(&event)
            })?;Ok(!stream.completed())
        })?;
        stream.finish()?;
        Ok(result)
    }
}
pub(super) fn checked(reply: &SubscriptionReply) -> Result<()> {
    if (200..300).contains(&reply.status) {
        Ok(())
    } else {
        Err(upstream_failure(
            reply.status,
            &reply.body,
            reply.request_id.as_deref(),
        ))
    }
}
pub fn upstream_failure(status: u16, body: &Value, request_id: Option<&str>) -> Error {
    let raw = body["error"]
        .as_str()
        .or_else(|| body["error"]["code"].as_str())
        .unwrap_or("");
    let code = if super::stream::valid_code(raw) {
        raw
    } else {
        "upstream_error"
    };
    let message = if status == 429 || code.contains("usage_limit") {
        "当前账号或应用达到用量限制，请在 ChatGPT 用量设置中查看后再试。"
    } else if [401, 403].contains(&status) {
        "当前授权或账号不允许此操作，请检查授权、账号资格和服务可用地区。"
    } else {
        "官方服务拒绝或未能完成请求；未切换到付费 API。"
    };
    let mut error = Error::new(
        code,
        message,
        if (400..500).contains(&status) {
            status
        } else {
            502
        },
    );
    error.request_id = request_id
        .filter(|s| super::stream::valid_code(s))
        .map(str::to_owned);
    error
}
