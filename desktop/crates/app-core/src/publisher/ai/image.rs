use super::*;
use serde::{Deserialize, Serialize};

pub(in crate::publisher) struct Options {
    pub protocol: ImageProtocol,
    pub reference: bool,
    pub download_host: Option<String>,
}

impl Options {
    pub(super) fn legacy() -> Self {
        Self {
            protocol: ImageProtocol::Edits,
            reference: true,
            download_host: None,
        }
    }
}

pub(in crate::publisher) fn uses_reference(store: &Workspace, role: AiRole) -> Result<bool> {
    if !store
        .owner()
        .is_some_and(platform_account::valid_youtube_owner)
    {
        return Ok(true);
    }
    let channels = store.settings()?.ai_channels.unwrap_or_default();
    Ok(match role {
        AiRole::Text => channels.text.vision(),
        AiRole::Image => channels.image.image_options().reference,
    })
}

pub(super) fn validate_model(channel: &mut AiChannel) -> Result<()> {
    let model = channel.model.to_ascii_lowercase();
    let unsupported = match channel.preset {
        AiPreset::AliyunBailian => !matches!(
            model.as_str(),
            "qwen-image-3.0" | "qwen-image-3.0-pro" | "qwen-image-2.1-pro" | "qwen-image-2.1-turbo"
        ),
        AiPreset::VolcengineArk => {
            !model.starts_with("doubao-seedream-") && !model.starts_with("ep-")
        }
        AiPreset::Siliconflow if channel.image_reference == Some(true) => !matches!(
            model.as_str(),
            "qwen/qwen-image-edit"
                | "qwen/qwen-image-edit-2509"
                | "black-forest-labs/flux.1-kontext-dev"
        ),
        _ => false,
    };
    if unsupported {
        return Err(Error::business(
            "image_model_unsupported",
            match channel.preset {
                AiPreset::AliyunBailian => {
                    "请选择百炼同步生图型号 qwen-image-3.0、3.0-pro、2.1-pro 或 2.1-turbo。旧万相异步型号不可用。"
                }
                AiPreset::VolcengineArk => "请选择方舟 Seedream 同步模型或填写推理接入点 ep-…。",
                _ => "此硅基流动型号未验证参考图能力，请关闭参考图或更换编辑模型。",
            },
        ));
    }
    if channel.preset == AiPreset::OpenaiCompatible {
        if channel.image_protocol.unwrap_or_default() == ImageProtocol::Edits
            && channel.image_reference != Some(true)
        {
            return Err(Error::business(
                "image_reference_required",
                "图片编辑协议需要启用原海报参考图。",
            ));
        }
        if let Some(host) = &mut channel.image_download_host {
            *host = host.trim().to_ascii_lowercase();
            if host.is_empty() {
                channel.image_download_host = None;
            } else if !valid_cdn_host(host) {
                return Err(Error::business(
                    "invalid_image_download_host",
                    "请填写公开静态图片域名。",
                ));
            }
        }
    }
    Ok(())
}

fn valid_cdn_host(host: &str) -> bool {
    host.len() <= 253
        && host.contains('.')
        && !host.ends_with('.')
        && url::Host::parse(host).is_ok_and(|parsed| parsed == url::Host::Domain(host.to_owned()))
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

pub(super) fn payload(
    active: &AiUse,
    mut source: Value,
    reference: Option<&[u8]>,
    high_quality_cover: bool,
) -> Value {
    let Some(preset) = active.custom() else {
        apply_youtube_image_contract(active.preset, &mut source, high_quality_cover);
        return source;
    };
    let mut request = json!({"model": active.model, "prompt": source["prompt"]});
    match preset {
        AiPreset::AliyunBailian => {
            request["size"] = json!("1920x1080");
            request["n"] = json!(1);
            request["response_format"] = json!("b64_json");
        }
        AiPreset::VolcengineArk => {
            request["size"] = json!("2K");
            request["stream"] = json!(false);
            request["response_format"] = json!("b64_json");
            if active.model.starts_with("doubao-seedream-4") {
                request["sequential_image_generation"] = json!("disabled");
            }
        }
        AiPreset::Siliconflow => {
            request["image_size"] = json!("1024x576");
            request["batch_size"] = json!(1);
        }
        AiPreset::OpenaiCompatible => {
            request["size"] = json!("1536x1024");
            request["n"] = json!(1);
        }
        AiPreset::Platform | AiPreset::Deepseek => unreachable!("validated image selection"),
    }
    if active.image.protocol == ImageProtocol::Generations
        && let Some(reference) = reference
    {
        request["image"] = json!(format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(reference)
        ));
    }
    request
}

pub(super) fn prompt_without_reference(scene: &str, headline: &str) -> String {
    if let Some(prompt) =
        crate::publisher::publication::youtube_materials::text_only_cover_prompt(scene, headline)
    {
        return prompt;
    }
    format!(
        "Create a single landscape 16:9 poster for a drama. Visual scene: {scene}\nUse the requested headline exactly as written: {headline}\nKeep the focal point and headline inside the central safe area. Leave the upper corner clear for the local badge."
    )
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AiImageUrl {
    url: String,
    preset: AiPreset,
    origin: String,
    host: Option<String>,
    #[serde(default)]
    terminal: Option<String>,
}

impl AiImageUrl {
    pub fn checked_url(&self) -> Result<url::Url> {
        let bad = || Error::business("image_url_blocked", "图片服务返回了不允许的下载地址。");
        let url = url::Url::parse(&self.url).map_err(|_| bad())?;
        let host = url.host_str().ok_or_else(bad)?;
        #[cfg(test)]
        if url.scheme() == "http"
            && url::Url::parse(&self.origin).is_ok_and(|origin| origin.origin() == url.origin())
            && matches!(host, "127.0.0.1" | "[::1]")
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
        {
            return Ok(url);
        }
        if url.scheme() != "https"
            || !valid_cdn_host(host)
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
        {
            return Err(bad());
        }
        let same_host =
            url::Url::parse(&self.origin).is_ok_and(|origin| origin.origin() == url.origin());
        let named = match self.preset {
            AiPreset::AliyunBailian => {
                host.starts_with("dashscope-result")
                    && host.split_once('.').is_some_and(|(_, domain)| {
                        domain.starts_with("oss-") && domain.ends_with(".aliyuncs.com")
                    })
            }
            AiPreset::VolcengineArk => {
                host.starts_with("ark-")
                    && host.split_once('.').is_some_and(|(_, domain)| {
                        domain.starts_with("tos-") && domain.ends_with(".volces.com")
                    })
            }
            AiPreset::Siliconflow => {
                ["siliconflow.cn", "siliconflow.com"].iter().any(|domain| {
                    host == *domain
                        || host
                            .strip_suffix(domain)
                            .is_some_and(|label| label.ends_with('.'))
                }) || host.split_once('.').is_some_and(|(bucket, domain)| {
                    (bucket.starts_with("sf-") || bucket.starts_with("siliconflow-"))
                        && domain.starts_with("oss-")
                        && domain.ends_with(".aliyuncs.com")
                })
            }
            AiPreset::OpenaiCompatible => {
                self.host.as_deref() == Some(host)
                    || host.starts_with("oaidalleapiprod")
                        && host.ends_with(".blob.core.windows.net")
            }
            _ => false,
        };
        if !same_host && (!named || url.port().is_some()) {
            return Err(bad());
        }
        Ok(url)
    }
}

fn slot(key: &str) -> String {
    format!("ai-image-result-{}", digest(key.as_bytes()))
}

pub(in crate::publisher) fn has_url(store: &Workspace, key: &str) -> Result<bool> {
    Ok(store.secret::<AiImageUrl>(&slot(key))?.is_some())
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageFetchState {
    Available,
    Unavailable,
}

pub(in crate::publisher) fn fetch_state(
    store: &Workspace,
    key: &str,
) -> Result<Option<ImageFetchState>> {
    Ok(store.secret::<AiImageUrl>(&slot(key))?.map(|receipt| {
        if receipt.terminal.is_none() {
            ImageFetchState::Available
        } else {
            ImageFetchState::Unavailable
        }
    }))
}

pub(in crate::publisher) fn discard_url(store: &Workspace, key: &str) {
    if has_url(store, key).unwrap_or(false) {
        let _ = store.set_secret::<AiImageUrl>(&slot(key), None);
    }
}

impl AiPacking {
    pub(super) fn receive_image(
        &self,
        store: &Workspace,
        active: &AiUse,
        key: &str,
        response: &Value,
        stop: &AtomicBool,
    ) -> Result<Vec<u8>> {
        let data = &response["data"][0];
        let images = &response["images"][0];
        if let Some(bytes) = data["b64_json"]
            .as_str()
            .or_else(|| images["b64_json"].as_str())
            .and_then(|encoded| {
                base64::engine::general_purpose::STANDARD
                    .decode(encoded)
                    .ok()
            })
            .filter(|raw| !raw.is_empty() && raw.len() <= 32 * 1024 * 1024)
        {
            return Ok(bytes);
        }
        let url = data["url"]
            .as_str()
            .or_else(|| images["url"].as_str())
            .ok_or_else(|| {
                if data.get("b64_json").is_some() || images.get("b64_json").is_some() {
                    local_rule_rejected(Error::business(
                        "validation",
                        "模型返回的封面数据不符合图片格式，请手动导入或明确付费重绘。",
                    ))
                } else {
                    invalid_image()
                }
            })?;
        let preset = active.custom().ok_or_else(invalid_image)?;
        let credential = active.connection.key.as_str();
        let mut receipt = AiImageUrl {
            url: url.to_owned(),
            preset,
            origin: active.connection.base_url.clone(),
            host: active.image.download_host.clone(),
            terminal: None,
        };
        let blocked = url.len() > 16384
            || receipt.checked_url().is_err()
            || !credential.is_empty()
                && (url.contains(credential)
                    || url::Url::parse(url).is_ok_and(|url| {
                        url.query_pairs().any(|(name, value)| {
                            name.contains(credential) || value.contains(credential)
                        })
                    }));
        if blocked {
            receipt.url.clear();
            receipt.terminal = Some("image_url_blocked".into());
        }
        // Record the provider result before attempting the download. Blocked addresses
        // keep only a marker so retry cannot resubmit the completed generation.
        store.set_secret(&slot(key), Some(&receipt))?;
        self.verify_license_session(store, active.grant.as_ref())?;
        self.resume_image(store, key, stop)?
            .ok_or_else(invalid_image)
    }

    pub(super) fn resume_image(
        &self,
        store: &Workspace,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Option<Vec<u8>>> {
        let Some(mut receipt) = store.secret::<AiImageUrl>(&slot(key))? else {
            return Ok(None);
        };
        if receipt.terminal.is_some() {
            return Err(Error::business(
                "ai_result_unknown",
                "原图片地址已失效或不可用，请按请求编号向服务商核对。",
            ));
        }
        match self.gateway.download_image(&receipt, stop) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(mut error) => {
                if matches!(
                    error.code.as_str(),
                    "image_url_expired" | "image_url_blocked" | "image_invalid"
                ) {
                    receipt.terminal = Some(error.code.clone());
                    store.set_secret(&slot(key), Some(&receipt))?;
                }
                if error.code != "cancelled" {
                    error.code = "ai_result_unknown".into();
                }
                Err(error)
            }
        }
    }
}

fn invalid_image() -> Error {
    Error::business(
        "ai_result_unknown",
        "图片服务未返回可用成品，请按原请求编号核对。",
    )
}
