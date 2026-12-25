use super::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiPreset {
    #[default]
    Platform,
    AliyunBailian,
    VolcengineArk,
    Deepseek,
    Siliconflow,
    OpenaiCompatible,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiRole {
    Text,
    Image,
}

impl AiRole {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Image => "image",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatFormat {
    #[default]
    JsonObject,
    JsonSchema,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageProtocol {
    #[default]
    Generations,
    Edits,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct AiChannel {
    pub preset: AiPreset,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub base_url: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub model: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub share_text_key: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vision: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub structured_output: Option<ChatFormat>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_protocol: Option<ImageProtocol>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_reference: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_download_host: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AiChannels {
    pub text: AiChannel,
    pub image: AiChannel,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AiChannelKeys {
    pub text: Option<String>,
    pub image: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiChannelsStatus {
    pub text: AiChannelStatus,
    pub image: AiChannelStatus,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiChannelStatus {
    pub preset: AiPreset,
    pub has_key: bool,
    pub vision: bool,
    pub structured_output: Option<ChatFormat>,
}

impl AiPreset {
    fn default_base(self) -> &'static str {
        match self {
            Self::AliyunBailian => "https://dashscope.aliyuncs.com/compatible-mode/v1",
            Self::VolcengineArk => "https://ark.cn-beijing.volces.com/api/v3",
            Self::Deepseek => "https://api.deepseek.com/v1",
            Self::Siliconflow => "https://api.siliconflow.cn/v1",
            Self::Platform | Self::OpenaiCompatible => "",
        }
    }
}

impl AiChannel {
    pub(super) fn vision(&self) -> bool {
        let model = self.model.to_ascii_lowercase();
        match self.preset {
            AiPreset::Platform => true,
            AiPreset::Deepseek => model == "deepseek-flash",
            AiPreset::AliyunBailian | AiPreset::Siliconflow => {
                model.rsplit('/').next().is_some_and(|id| {
                    id.starts_with("qwen-vl-")
                        || id.starts_with("qwen2.5-vl-")
                        || id.starts_with("qwen3-vl-")
                })
            }
            AiPreset::VolcengineArk | AiPreset::OpenaiCompatible => self.vision == Some(true),
        }
    }

    pub(super) fn format(&self) -> ChatFormat {
        match self.preset {
            AiPreset::OpenaiCompatible | AiPreset::VolcengineArk => {
                self.structured_output.unwrap_or_default()
            }
            _ => ChatFormat::JsonObject,
        }
    }

    pub(super) fn image_options(&self) -> super::image::Options {
        super::image::Options {
            protocol: if self.preset == AiPreset::Platform {
                ImageProtocol::Edits
            } else {
                self.image_protocol.unwrap_or_default()
            },
            reference: self.preset == AiPreset::Platform || self.image_reference == Some(true),
            download_host: self.image_download_host.clone(),
        }
    }

    pub(super) fn lists_models(&self) -> bool {
        self.preset != AiPreset::VolcengineArk || !self.model.starts_with("ep-")
    }
}

impl AiChannels {
    pub(super) fn channel(&self, role: AiRole) -> &AiChannel {
        match role {
            AiRole::Text => &self.text,
            AiRole::Image => &self.image,
        }
    }

    pub(in crate::publisher) fn normalize(mut self) -> Result<Self> {
        if self.image.share_text_key
            && (self.image.preset == AiPreset::Platform
                || self.image.preset != self.text.preset
                || !self.image.base_url.is_empty())
        {
            return Err(invalid_channel());
        }
        normalize(&mut self.text, AiRole::Text)?;
        normalize(&mut self.image, AiRole::Image)?;
        Ok(self)
    }

    pub(in crate::publisher) fn binding(&self, role: AiRole) -> (&AiChannel, AiRole) {
        if role == AiRole::Image && self.image.share_text_key {
            (&self.text, AiRole::Text)
        } else {
            (self.channel(role), role)
        }
    }
}

fn invalid_channel() -> Error {
    Error::business("invalid_ai_channel", "AI 通道的厂商、模型或共享配置无效。")
}

fn normalize(channel: &mut AiChannel, role: AiRole) -> Result<()> {
    if channel.preset == AiPreset::Platform {
        return if *channel == AiChannel::default() {
            Ok(())
        } else {
            Err(invalid_channel())
        };
    }
    if !services::model_valid(&channel.model)
        || (role == AiRole::Text && channel.share_text_key)
        || (role == AiRole::Image
            && (channel.preset == AiPreset::Deepseek
                || channel.vision.is_some()
                || channel.structured_output.is_some()))
        || ((channel.vision.is_some() || channel.structured_output.is_some())
            && !matches!(
                channel.preset,
                AiPreset::OpenaiCompatible | AiPreset::VolcengineArk
            ))
    {
        return Err(invalid_channel());
    }
    let image_fields = channel.image_protocol.is_some()
        || channel.image_reference.is_some()
        || channel.image_download_host.is_some();
    if role == AiRole::Text && image_fields
        || channel.preset != AiPreset::OpenaiCompatible
            && (channel.image_protocol.is_some() || channel.image_download_host.is_some())
    {
        return Err(invalid_channel());
    }
    if role == AiRole::Image {
        super::image::validate_model(channel)?;
    }
    if !channel.share_text_key {
        let input = channel.base_url.trim();
        let input = if input.is_empty() {
            channel.preset.default_base()
        } else {
            input
        };
        if input.is_empty() {
            return Err(invalid_channel());
        }
        channel.base_url = normalize_ai_root(input, false)?;
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::publisher) struct BoundAiKey {
    preset: AiPreset,
    base_url: String,
    pub(in crate::publisher) key: String,
}

impl BoundAiKey {
    pub(in crate::publisher) fn new(channel: &AiChannel, key: String) -> Self {
        Self {
            preset: channel.preset,
            base_url: channel.base_url.clone(),
            key,
        }
    }

    pub(in crate::publisher) fn matches(&self, channel: &AiChannel) -> bool {
        self.preset == channel.preset && self.base_url == channel.base_url && !self.key.is_empty()
    }
}

pub(in crate::publisher) fn key_slot(role: AiRole) -> &'static str {
    match role {
        AiRole::Text => "custom_text_ai_key",
        AiRole::Image => "custom_image_ai_key",
    }
}
