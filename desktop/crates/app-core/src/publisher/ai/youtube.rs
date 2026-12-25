use super::{
    channels::{BoundAiKey, key_slot},
    *,
};
use crate::publisher::platform_account::AiSession;
use std::collections::BTreeMap;

pub(in crate::publisher) struct AiUse {
    pub connection: AiConnection,
    pub model: String,
    pub grant: Option<AiSession>,
    pub preset: Option<AiPreset>,
    pub vision: bool,
    pub format: ChatFormat,
    pub image: image::Options,
}

impl AiUse {
    pub(super) fn custom(&self) -> Option<AiPreset> {
        self.preset.filter(|preset| *preset != AiPreset::Platform)
    }
}

type Secrets = BTreeMap<String, Value>;

fn bound_key(secrets: &Secrets, channel: &AiChannel, role: AiRole) -> Result<Option<BoundAiKey>> {
    let key = secrets
        .get(key_slot(role))
        .cloned()
        .map(serde_json::from_value::<BoundAiKey>)
        .transpose()?;
    Ok(key.filter(|key| key.matches(channel)))
}

pub(in crate::publisher) fn channel_status(store: &Workspace) -> Result<AiChannelsStatus> {
    let (settings, secrets) = store.ai_configuration()?;
    settings_status(&settings, &secrets)
}

pub(in crate::publisher) fn settings_status(
    settings: &ServiceSettings,
    secrets: &Secrets,
) -> Result<AiChannelsStatus> {
    let channels = settings.ai_channels.clone().unwrap_or_default();
    let status = |role| -> Result<AiChannelStatus> {
        let channel = channels.channel(role);
        let (binding, slot) = channels.binding(role);
        let has_key = if channel.preset == AiPreset::Platform {
            managed_key(secrets).is_some()
        } else {
            bound_key(secrets, binding, slot)?.is_some()
        };
        Ok(AiChannelStatus {
            preset: channel.preset,
            has_key,
            vision: role == AiRole::Text && channel.vision(),
            structured_output: (role == AiRole::Text && channel.preset != AiPreset::Platform)
                .then(|| channel.format()),
        })
    };
    Ok(AiChannelsStatus {
        text: status(AiRole::Text)?,
        image: status(AiRole::Image)?,
    })
}

fn managed_key(secrets: &Secrets) -> Option<&str> {
    secrets
        .get("openai_key")
        .and_then(Value::as_str)
        .filter(|key| !key.is_empty())
}

// Runtime only. Neither vault bytes nor their hashes are part of IPC or receipt records.
fn revision(settings: &ServiceSettings, secrets: &Secrets) -> String {
    digest(
        json!([
            signature(settings),
            &settings.proxy,
            &settings.ai_channels,
            managed_key(secrets),
            secrets.get(key_slot(AiRole::Text)),
            secrets.get(key_slot(AiRole::Image)),
        ])
        .to_string()
        .as_bytes(),
    )
}

fn with_proxy(settings: &ServiceSettings, base_url: String, key: String) -> AiConnection {
    let local = url::Url::parse(&base_url)
        .is_ok_and(|url| matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")));
    AiConnection {
        base_url,
        key,
        proxy: if local {
            String::new()
        } else {
            settings.proxy.clone()
        },
    }
}

struct ManagedListing {
    connection: AiConnection,
    models: BTreeMap<String, std::collections::BTreeSet<String>>,
    refreshed: bool,
}

struct Choice {
    connection: AiConnection,
    model: String,
    verified: bool,
}

fn report_part(choice: &Result<Choice>) -> HealthPart {
    match choice {
        Ok(choice) => HealthPart {
            ok: choice.verified,
            message: if choice.verified {
                "接口可连接，所选模型可见。"
            } else {
                "模型权限未验证，可在实际任务中使用已保存配置。"
            }
            .into(),
        },
        Err(error) => HealthPart {
            ok: false,
            message: error.message.clone(),
        },
    }
}

fn health_state(error: &Error) -> &str {
    match error.http_status {
        Some(401) => "unauthorized",
        Some(403) => "forbidden",
        Some(429) => "limited",
        Some(500..) => "service_error",
        _ => &error.code,
    }
}

impl AiPacking {
    pub(in crate::publisher) fn youtube_health(
        &self,
        store: &Workspace,
        role: Option<AiRole>,
        stop: &AtomicBool,
    ) -> Result<AiHealth> {
        self.youtube_probe(store, role, AiProbe::Connection, stop)
            .map(|(report, _)| report)
    }

    pub(in crate::publisher) fn ensure_role(
        &self,
        store: &Workspace,
        role: AiRole,
        stop: &AtomicBool,
    ) -> Result<AiUse> {
        if !store
            .owner()
            .is_some_and(platform_account::valid_youtube_owner)
        {
            let grant = self.ensure(store, role == AiRole::Image, stop)?;
            let settings = store.settings()?;
            return Ok(AiUse {
                connection: connection(store)?,
                model: if role == AiRole::Text {
                    settings.text_model
                } else {
                    settings.image_model
                },
                grant,
                preset: None,
                vision: true,
                format: ChatFormat::JsonObject,
                image: image::Options::legacy(),
            });
        }

        let (_, active) = self
            .youtube_probe(store, Some(role), AiProbe::Health, stop)
            .map_err(|error| {
                if error.code == "cancelled" {
                    return error;
                }
                let temporary = matches!(
                    error.code.as_str(),
                    "account_timeout" | "account_network" | "timeout" | "network_error"
                ) || matches!(error.http_status, Some(429 | 500..=599));
                Error::business(
                    if temporary {
                        "ai_health_temporary"
                    } else {
                        "ai_health_failed"
                    },
                    format!("AI 服务检测未通过：{}", error.message),
                )
            })?;
        active.ok_or_else(|| Error::internal("AI channel", "missing resolved channel"))
    }

    pub(super) fn youtube_probe(
        &self,
        store: &Workspace,
        role: Option<AiRole>,
        purpose: AiProbe,
        stop: &AtomicBool,
    ) -> Result<(AiHealth, Option<AiUse>)> {
        let _guard = self
            .health_lock
            .lock()
            .map_err(|e| Error::internal("AI health", e))?;
        let (mut settings, secrets) = store.ai_configuration()?;
        let baseline = revision(&settings, &secrets);
        let channels = settings.ai_channels.clone().unwrap_or_default();
        let grant = self.authorize_license(store, stop)?;
        let mut managed = None;
        let mut check = |part| {
            let channel = channels.channel(part);
            if channel.preset != AiPreset::Platform {
                return self.custom_probe(&settings, &secrets, &channels, part, purpose, stop);
            }
            let listing = managed.get_or_insert_with(|| {
                self.managed_probe(store, &settings, &secrets, grant.as_ref(), purpose, stop)
            });
            if let Ok(listing) = listing {
                let mut selected = settings.clone();
                if listing.refreshed {
                    services::apply_managed_models(
                        &mut selected,
                        &listing.connection,
                        &listing.models,
                    );
                }
                let model = if part == AiRole::Text {
                    selected.text_model
                } else {
                    selected.image_model
                };
                if !listing
                    .models
                    .get(part.name())
                    .is_some_and(|models| models.contains(&model))
                {
                    return Err(Error::business(
                        "model_unavailable",
                        "托管服务未提供所需模型。",
                    ));
                }
                return Ok(Choice {
                    connection: listing.connection.clone(),
                    model,
                    verified: true,
                });
            }
            Err(listing.as_ref().err().expect("failed listing").clone())
        };
        let text = (role != Some(AiRole::Image)).then(|| check(AiRole::Text));
        let image = (role != Some(AiRole::Text)).then(|| check(AiRole::Image));
        if stop.load(Ordering::SeqCst) {
            return Err(media::cancelled());
        }
        let selected = match (purpose, role) {
            (AiProbe::Health, Some(AiRole::Text)) => text.as_ref(),
            (AiProbe::Health, Some(AiRole::Image)) => image.as_ref(),
            _ => None,
        };
        let prior = settings.ai_health.take();
        let mut report = AiHealth {
            checked_at: now(),
            signature: Vec::new(),
            state: String::new(),
            text: text
                .as_ref()
                .map(report_part)
                .or_else(|| prior.as_ref().map(|p| p.text.clone()))
                .unwrap_or_default(),
            image: image
                .as_ref()
                .map(report_part)
                .or_else(|| prior.map(|p| p.image))
                .unwrap_or_default(),
        };
        let results = [text.as_ref(), image.as_ref()];
        let mut checked = results.into_iter().flatten();
        report.state = if checked
            .clone()
            .all(|result| result.as_ref().is_ok_and(|c| c.verified))
        {
            if role.is_none() || (report.text.ok && report.image.ok) {
                "ready"
            } else {
                "degraded"
            }
        } else if checked.clone().all(Result::is_err) {
            health_state(
                checked
                    .next()
                    .and_then(|r| r.as_ref().err())
                    .expect("checked channel"),
            )
        } else if checked.clone().all(Result::is_ok) && !report.text.ok && !report.image.ok {
            "unverified"
        } else {
            "degraded"
        }
        .into();
        let account = self.account.as_ref().ok_or_else(login_required)?;
        let session = grant.as_ref().ok_or_else(login_required)?;
        account.with_verified_ai_session(store, session, || {
            store
                .update_service_credentials(|current, current_secrets| {
                    if revision(current, current_secrets) != baseline {
                        return Err(Error::business(
                            "configuration_changed",
                            "检测期间配置已更换，请重新检测。",
                        ));
                    }
                    if let Some(Ok(listing)) = &managed
                        && listing.refreshed
                    {
                        services::apply_managed_models(
                            current,
                            &listing.connection,
                            &listing.models,
                        );
                        current_secrets.insert("openai_key".into(), json!(listing.connection.key));
                    }
                    report.signature = signature(current);
                    current.ai_health = Some(report.clone());
                    Ok(())
                })
                .map(|_| ())
        })?;
        let active = selected
            .map(|choice| -> Result<AiUse> {
                let choice = choice.as_ref().map_err(Clone::clone)?;
                let role = role.expect("selected channel");
                let channel = channels.channel(role);
                Ok(AiUse {
                    connection: choice.connection.clone(),
                    model: choice.model.clone(),
                    grant,
                    preset: Some(channel.preset),
                    vision: channel.vision(),
                    format: channel.format(),
                    image: channel.image_options(),
                })
            })
            .transpose()?;
        // Preserve the previous IPC failure for an explicitly failed initial managed lookup.
        if matches!(purpose, AiProbe::Connection)
            && managed_key(&secrets).is_none()
            && results.into_iter().flatten().all(Result::is_err)
            && let Some(Err(error)) = managed
        {
            return Err(error);
        }
        Ok((report, active))
    }

    fn managed_probe(
        &self,
        store: &Workspace,
        settings: &ServiceSettings,
        secrets: &Secrets,
        grant: Option<&AiSession>,
        purpose: AiProbe,
        stop: &AtomicBool,
    ) -> Result<ManagedListing> {
        if let Some(key) = managed_key(secrets).filter(|_| !settings.ai_base_url.is_empty()) {
            let connection = with_proxy(settings, ai_base_url(&settings.ai_base_url)?, key.into());
            match self.gateway.models(&connection, purpose, stop) {
                Ok(listing) => return managed_listing(connection, listing, false),
                Err(error) if matches!(error.http_status, Some(401 | 403)) => {}
                Err(error) => return Err(error),
            }
        }
        self.verify_license_session(store, grant)?;
        if stop.load(Ordering::SeqCst) {
            return Err(media::cancelled());
        }
        let account = self.account.as_ref().ok_or_else(login_required)?;
        let owner = store
            .owner()
            .ok_or_else(|| Error::internal("AI channel", "missing workspace owner"))?;
        let refreshed = account.managed_model_connection(owner)?;
        let connection = with_proxy(settings, ai_base_url(&refreshed.base_url)?, refreshed.key);
        self.verify_license_session(store, grant)?;
        if stop.load(Ordering::SeqCst) {
            return Err(media::cancelled());
        }
        let listing = self.gateway.models(&connection, purpose, stop)?;
        managed_listing(connection, listing, true)
    }

    pub(in crate::publisher) fn list_custom_models(
        &self,
        store: &Workspace,
        role: AiRole,
        stop: &AtomicBool,
    ) -> Result<Vec<String>> {
        let (settings, secrets) = store.ai_configuration()?;
        let channels = settings.ai_channels.clone().unwrap_or_default();
        let channel = channels.channel(role);
        if !store
            .owner()
            .is_some_and(platform_account::valid_youtube_owner)
            || channel.preset == AiPreset::Platform
            || !channel.lists_models()
        {
            return Err(Error::business(
                "model_listing_unavailable",
                "此通道支持直接填写模型名称。",
            ));
        }
        let grant = self.authorize_license(store, stop)?;
        let connection = self.custom_connection(&settings, &secrets, &channels, role)?;
        let result = self
            .gateway
            .models(&connection, AiProbe::Connection, stop)?;
        self.verify_license_session(store, grant.as_ref())?;
        let (current, current_secrets) = store.ai_configuration()?;
        if revision(&current, &current_secrets) != revision(&settings, &secrets) {
            return Err(Error::business(
                "configuration_changed",
                "模型配置已变化，请重新读取列表。",
            ));
        }
        let models = result["data"].as_array().ok_or_else(|| {
            Error::business(
                "model_listing_unavailable",
                "厂商未提供模型列表，请填写模型名称。",
            )
        })?;
        Ok(models
            .iter()
            .filter(|model| {
                !model["capabilities"].as_array().is_some_and(|caps| {
                    caps.iter().any(|cap| cap == "text" || cap == "image")
                        && !caps.iter().any(|cap| cap == role.name())
                })
            })
            .filter_map(|model| model["id"].as_str())
            .filter(|id| services::model_valid(id))
            .map(str::to_owned)
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .take(200)
            .collect())
    }

    fn custom_connection(
        &self,
        settings: &ServiceSettings,
        secrets: &Secrets,
        channels: &AiChannels,
        role: AiRole,
    ) -> Result<AiConnection> {
        let (binding, slot) = channels.binding(role);
        let key = bound_key(secrets, binding, slot)?
            .ok_or_else(|| Error::business("unconfigured", "请先保存此通道的 API Key。"))?;
        let connection = with_proxy(
            settings,
            normalize_ai_root(&binding.base_url, false)?,
            key.key,
        );
        self.account
            .as_ref()
            .ok_or_else(login_required)?
            .reject_legacy_ai_endpoint(&connection.base_url)?;
        Ok(connection)
    }

    fn custom_probe(
        &self,
        settings: &ServiceSettings,
        secrets: &Secrets,
        channels: &AiChannels,
        role: AiRole,
        purpose: AiProbe,
        stop: &AtomicBool,
    ) -> Result<Choice> {
        let channel = channels.channel(role);
        let connection = self.custom_connection(settings, secrets, channels, role)?;
        let verified = if channel.lists_models() {
            match self.gateway.models(&connection, purpose, stop) {
                Ok(models) => match models.get("data").and_then(Value::as_array) {
                    Some(models) => {
                        let model = models.iter().find(|model| model["id"] == channel.model);
                        if model
                            .and_then(|m| m["capabilities"].as_array())
                            .is_some_and(|caps| {
                                caps.iter().any(|cap| cap == "text" || cap == "image")
                                    && !caps.iter().any(|cap| cap == role.name())
                            })
                        {
                            return Err(Error::business(
                                "model_capability_mismatch",
                                "此模型与通道能力不匹配。",
                            ));
                        }
                        model.is_some()
                    }
                    None => false,
                },
                Err(error) if !definitive_probe_failure(&error) => false,
                Err(error) => return Err(error),
            }
        } else {
            false
        };
        Ok(Choice {
            connection,
            model: channel.model.clone(),
            verified,
        })
    }
}

fn managed_listing(
    connection: AiConnection,
    listing: Value,
    refreshed: bool,
) -> Result<ManagedListing> {
    if !listing["data"].is_array() {
        return Err(Error::business(
            "service_format",
            "托管服务未提供有效的模型列表。",
        ));
    }
    Ok(ManagedListing {
        connection,
        models: model_choices(&listing),
        refreshed,
    })
}

fn definitive_probe_failure(error: &Error) -> bool {
    let code = error.code.to_ascii_lowercase();
    if matches!(
        code.as_str(),
        "invalid_api_key"
            | "invalidapikey"
            | "invalid_key"
            | "invalid_token"
            | "license_inactive"
            | "authentication_error"
            | "unauthorized"
            | "account_disabled"
            | "ai_gateway_key_invalid"
            | "invalid_ai_address"
            | "invalid_base_url"
            | "service_redirect"
            | "invalid_proxy"
            | "cancelled"
    ) {
        return true;
    }
    error.http_status == Some(401)
        && !matches!(
            code.as_str(),
            "insufficient_scope" | "model_list_forbidden" | "insufficient_permissions",
        )
}

fn login_required() -> Error {
    Error::business("account_login_required", "请先登录软件账号。")
}
