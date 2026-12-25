use super::{
    ai::{
        channels::{BoundAiKey, key_slot},
        model_choices,
    },
    *,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, sync::atomic::AtomicBool};

pub struct ServiceConfiguration<'a> {
    store: &'a Workspace,
    ai: &'a AiPacking,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ImportedConnection {
    base_url: String,
    api_key: String,
    text_model: Option<String>,
    image_model: Option<String>,
}
#[derive(Debug, Serialize)]
pub struct ImportedModels {
    pub text_provider: TextProvider,
    pub ai_base_url: String,
    pub text_model: String,
    pub image_model: String,
    pub text_models: Vec<String>,
    pub image_models: Vec<String>,
}
pub(super) fn model_valid(value: &str) -> bool {
    (1..=150).contains(&value.len())
        && value
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:-/".contains(&b))
}
pub(super) fn validate_proxy(value: &str) -> Result<()> {
    if value.is_empty() {
        return Ok(());
    }
    if url::Url::parse(value).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https")
            && u.host_str().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && matches!(u.path(), "" | "/")
            && u.query().is_none()
            && u.fragment().is_none()
    }) {
        Ok(())
    } else {
        Err(Error::business(
            "invalid_proxy",
            "代理应为不含用户名和密码的 HTTP 地址，例如 http://127.0.0.1:7890。",
        ))
    }
}
impl<'a> ServiceConfiguration<'a> {
    pub fn new(store: &'a Workspace, ai: &'a AiPacking) -> Self {
        Self { store, ai }
    }
    pub fn save(&self, fields: ServiceEdit, key: &str) -> Result<ServiceSettings> {
        self.save_with_channel_keys(fields, key, AiChannelKeys::default())
    }

    pub(super) fn save_with_channel_keys(
        &self,
        mut fields: ServiceEdit,
        key: &str,
        channel_keys: AiChannelKeys,
    ) -> Result<ServiceSettings> {
        if fields.text_provider == Some(TextProvider::Platform) {
            return Err(Error::business(
                "historical_provider_restricted",
                "软件会话 AI 仅保留历史记录，请明确选择统一 API 并保存 Key。",
            ));
        }
        if fields.text_provider == Some(TextProvider::Local) {
            return Err(Error::business(
                "local_provider_restricted",
                "软件账号模式请连接自己的 AI 服务，避免共用本机其他账号的个人订阅。",
            ));
        }
        if let Some(proxy) = &fields.proxy {
            validate_proxy(proxy)?;
        }
        for model in [&fields.text_model, &fields.image_model]
            .into_iter()
            .flatten()
        {
            if !model_valid(model) {
                return Err(Error::business("invalid_model", "模型名称格式无效。"));
            }
        }
        if key.chars().count() > 1000 || key.chars().any(char::is_whitespace) {
            return Err(Error::business("invalid_key", "密钥格式无效。"));
        }
        let base = fields.ai_base_url.as_deref().map(ai_base_url).transpose()?;
        let youtube = self
            .store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner);
        let provided_key = (!key.is_empty()).then_some(key);
        let channels = fields
            .ai_channels
            .take()
            .map(AiChannels::normalize)
            .transpose()?;
        if (!youtube && channels.is_some())
            || (channels.is_none() && (channel_keys.text.is_some() || channel_keys.image.is_some()))
        {
            return Err(Error::business(
                "invalid_ai_channel",
                "请明确保存 2.0 AI 通道配置。",
            ));
        }
        let mut status = None;
        let mut saved = self.store.update_service_credentials(|s, secrets| {
            let previous_key = secrets.get("openai_key").and_then(Value::as_str);
            let previous_signature = super::ai::signature(s);
            let proxy_changed = fields.proxy.as_ref().is_some_and(|proxy| proxy != &s.proxy);
            if let Some(channel) = fields.selected_channel {
                if youtube && channel != s.selected_channel {
                    return Err(Error::business(
                        "resource_target_locked",
                        "发布频道由授权绑定确定。",
                    ));
                }
                if !channel.is_empty() && !s.channels.iter().any(|c| c.id == channel) {
                    return Err(Error::business(
                        "invalid_channel",
                        "请选择已授权列表中的默认频道。",
                    ));
                }
                s.selected_channel = channel;
            }
            if let Some(selection) = fields.channel_theater {
                if super::google_pool::active_bound_channel(s)?.id != selection.channel_id {
                    return Err(Error::business("google_channel_mismatch","绑定频道已变化，请刷新后再设置剧场。"));
                }
                s.channel_theater = Some(selection);
            }
            if let Some(audience) = fields.channel_audience {
                let bound = super::google_pool::active_bound_channel(s)?;
                if bound.id != audience.channel_id {
                    return Err(Error::business(
                        "google_channel_mismatch",
                        "绑定频道已变化，请刷新后再设置儿童内容。",
                    ));
                }
                s.channel_audience = Some(audience);
            }
            if let Some(base) = base {
                if base != ai_base_url(&s.ai_base_url)? {
                    if previous_key.is_some_and(|old| !old.is_empty()) && provided_key.is_none() {
                        return Err(Error::business(
                            "key_required_for_address",
                            "更换 AI 服务地址时，请重新填写该服务对应的密钥，避免把旧密钥发送到其他服务。",
                        ));
                    }
                    s.google_status_sync = false;
                    s.google_status_notice = "AI 服务地址已更换。请确认新的管理台后重新开启状态同步。".into();
                }
                s.ai_base_url = base;
            }
            if let Some(proxy) = fields.proxy {
                s.proxy = proxy;
            }
            if let Some(provider) = fields.text_provider {
                s.text_provider = provider;
            }
            if let Some(model) = fields.text_model {
                s.text_model = model;
            }
            if let Some(model) = fields.image_model {
                s.image_model = model;
            }
            let key_changed = provided_key.is_some() && provided_key != previous_key;
            if let Some(key) = provided_key {
                secrets.insert("openai_key".into(), Value::String(key.into()));
            }
            let channels_changed = channels.as_ref().is_some_and(|next| s.ai_channels.as_ref() != Some(next));
            let custom_key_changed = channel_keys.text.is_some() || channel_keys.image.is_some();
            if let Some(channels) = channels {
                save_custom_key(secrets, &channels, AiRole::Text, channel_keys.text)?;
                save_custom_key(secrets, &channels, AiRole::Image, channel_keys.image)?;
                s.ai_channels = Some(channels);
            }
            if proxy_changed || super::ai::signature(s) != previous_signature || key_changed
                || channels_changed || custom_key_changed
            {
                s.ai_health = None;
            }
            if youtube {
                status = Some(super::ai::settings_status(s, secrets)?);
            }
            Ok(())
        })?;
        saved.ai_channel_status = status;
        Ok(saved)
    }
    pub fn clear_key(&self) -> Result<()> {
        self.store.update_services(Some(None), |s, _| {
            s.ai_health = None;
            Ok(())
        })?;
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn save_managed_listing(
        &self,
        connection: &AiConnection,
        listing: &Value,
    ) -> Result<AiHealth> {
        let choices = model_choices(listing);
        let saved = self
            .store
            .update_services(Some(Some(&connection.key)), |settings, _| {
                apply_managed_models(settings, connection, &choices);
                Ok(())
            })?;
        let part = |role: &str, model: &str| HealthPart {
            ok: choices.get(role).is_some_and(|ids| ids.contains(model)),
            message: model.into(),
        };
        let report = AiHealth {
            checked_at: now(),
            signature: super::ai::signature(&saved),
            state: "ready".into(),
            text: part("text", &saved.text_model),
            image: part("image", &saved.image_model),
        };
        self.store.update_settings(|settings| {
            settings.ai_health = Some(report.clone());
            Ok(())
        })?;
        Ok(report)
    }

    pub fn import(&self, text: &str, stop: &AtomicBool) -> Result<ImportedModels> {
        if text.chars().count() > 16384 {
            return Err(Error::business(
                "invalid_connection",
                "请粘贴管理台复制的搬运软件配置。",
            ));
        }
        let data: ImportedConnection = serde_json::from_str(text).map_err(|_| {
            Error::business(
                "invalid_connection",
                "配置格式不正确，请使用管理台「复制搬运软件配置」。",
            )
        })?;
        let base = ai_base_url(&data.base_url)?;
        if !(8..=1000).contains(&data.api_key.chars().count())
            || data.api_key.chars().any(char::is_whitespace)
        {
            return Err(Error::business(
                "invalid_key",
                "配置中的访问密钥无效，请重新复制。",
            ));
        }
        let proxy = self.store.settings()?.proxy;
        let local = url::Url::parse(&base)
            .is_ok_and(|u| matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")));
        let connection = AiConnection {
            base_url: base.clone(),
            key: data.api_key.clone(),
            proxy: if local { String::new() } else { proxy },
        };
        let grant = self.ai.authorize_license(self.store, stop)?;
        let models = self
            .ai
            .gateway
            .models(&connection, AiProbe::Connection, stop)?;
        self.ai.verify_license_session(self.store, grant.as_ref())?;
        let capabilities = self.ai.gateway.capabilities(&connection, stop)?;
        if !models["data"].is_array() || capabilities["gatewayVersion"] != 1 {
            return Err(Error::business(
                "gateway_contract",
                "这个地址未返回搬运软件所需的模型能力。",
            ));
        }
        // Configuration import requires explicit capabilities; health probes retain the old name fallback.
        let declared = serde_json::json!({"data": models["data"].as_array().into_iter().flatten().filter(|m| m["capabilities"].is_array() && m["id"].as_str().is_some_and(model_valid)).collect::<Vec<_>>()});
        let choices = model_choices(&declared);
        let text_models: Vec<_> = choices.get("text").into_iter().flatten().cloned().collect();
        let image_models: Vec<_> = choices
            .get("image")
            .into_iter()
            .flatten()
            .cloned()
            .collect();
        if text_models.is_empty() || image_models.is_empty() {
            return Err(Error::business(
                "gateway_models_incomplete",
                "密钥尚未提供完整的文字和图片模型，请先在管理台检查号池授权和密钥的模型权限。",
            ));
        }
        let choose =
            |specified: Option<String>, kind: &str, choices: &[String]| -> Result<String> {
                let name = specified
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        capabilities["defaults"][format!("{kind}Model")]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .map(str::to_owned)
                    })
                    .unwrap_or_else(|| choices[0].clone());
                if choices.contains(&name) {
                    Ok(name)
                } else {
                    Err(Error::business(
                        "gateway_model_unavailable",
                        "配置中的模型不可用，请重新读取服务端配置。",
                    ))
                }
            };
        let fields = ServiceEdit {
            text_provider: Some(TextProvider::Api),
            ai_base_url: Some(base),
            text_model: Some(choose(data.text_model, "text", &text_models)?),
            image_model: Some(choose(data.image_model, "image", &image_models)?),
            ..ServiceEdit::default()
        };
        self.ai.verify_license_session(self.store, grant.as_ref())?;
        let saved = self.save(fields, &data.api_key)?;
        self.store.update_settings(|s| {
            s.diagnostics = Some(ConnectionReport {
                checked_at: now(),
                text_models: text_models.clone(),
                image_models: image_models.clone(),
                checks: vec![
                    DiagnosticCheck {
                        name: "文字服务".into(),
                        ok: true,
                        message: "AI 服务已连接，文字模型已自动选择。".into(),
                    },
                    DiagnosticCheck {
                        name: "图片服务".into(),
                        ok: true,
                        message: "图片模型已自动选择；首张封面生成后核验实际结果。".into(),
                    },
                ],
            });
            Ok(())
        })?;
        Ok(ImportedModels {
            text_provider: saved.text_provider,
            ai_base_url: saved.ai_base_url,
            text_model: saved.text_model,
            image_model: saved.image_model,
            text_models,
            image_models,
        })
    }
    pub fn read_models(&self, stop: &AtomicBool) -> Result<Value> {
        self.ai.models(self.store, AiProbe::Connection, stop)
    }
}

pub(super) fn apply_managed_models(
    settings: &mut ServiceSettings,
    connection: &AiConnection,
    models: &BTreeMap<String, std::collections::BTreeSet<String>>,
) {
    let select = |kind: &str, preferred: &str, current: &str| {
        models
            .get(kind)
            .and_then(|names| {
                names
                    .get(preferred)
                    .or_else(|| names.get(current))
                    .or_else(|| names.iter().find(|name| model_valid(name)))
            })
            .cloned()
    };
    let text = select("text", "gpt-6.2-sol", &settings.text_model);
    let image = select("image", "gpt-image", &settings.image_model);
    settings.text_model = text.unwrap_or_else(|| "gpt-6.2-sol".into());
    settings.image_model = image.unwrap_or_else(|| "gpt-image".into());
    settings.text_provider = TextProvider::Api;
    settings.ai_base_url.clone_from(&connection.base_url);
}

fn save_custom_key(
    secrets: &mut BTreeMap<String, Value>,
    channels: &AiChannels,
    role: AiRole,
    key: Option<String>,
) -> Result<()> {
    let binding = channels.binding(role);
    if binding.0.preset == AiPreset::Platform || binding.1 != role {
        if key.is_some() {
            return Err(Error::business(
                "invalid_ai_channel",
                "此通道不接受独立自定义密钥。",
            ));
        }
        return Ok(());
    }
    let slot = key_slot(role);
    let previous = secrets
        .get(slot)
        .cloned()
        .map(serde_json::from_value::<BoundAiKey>)
        .transpose()?;
    if let Some(key) = key {
        if previous
            .as_ref()
            .is_some_and(|old| !old.matches(binding.0) && old.key == key)
        {
            return Err(Error::business(
                "key_required_for_address",
                "新厂商或地址需要对应的新密钥。",
            ));
        }
        if key.is_empty() || key.len() > 1000 || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err(Error::business("invalid_key", "密钥格式无效。"));
        }
        secrets.insert(
            slot.into(),
            serde_json::to_value(BoundAiKey::new(binding.0, key))?,
        );
        return Ok(());
    }
    if previous.is_some_and(|previous| previous.matches(binding.0)) {
        Ok(())
    } else {
        Err(Error::business(
            "key_required_for_address",
            "请填写此厂商与服务地址对应的新密钥。",
        ))
    }
}

#[cfg(test)]
mod tests;
