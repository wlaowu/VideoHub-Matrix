use super::{Error, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ChannelBrief {
    pub positioning: String,
    pub content_type: String,
    pub audience: String,
    pub language: String,
    pub style: String,
    pub keep_name: bool,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChannelProfileDraft {
    pub scope: String,
    pub revision: u64,
    pub brief: ChannelBrief,
    pub name: String,
    pub description: String,
    pub candidates: Vec<String>,
    pub generated_description: String,
    pub request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upstream_request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supersedes: Option<String>,
    pub generation_state: String,
    pub message: String,
    pub prompt_version: u32,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ChannelProfileCommand {
    Read {
        scope: String,
    },
    Save {
        scope: String,
        revision: u64,
        brief: ChannelBrief,
        name: String,
        description: String,
    },
    Generate {
        scope: String,
        revision: u64,
        regenerate: bool,
    },
    RetryUnknown {
        scope: String,
        revision: u64,
        request_id: String,
    },
    UseManual {
        scope: String,
        revision: u64,
        request_id: String,
    },
    Cancel,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ChannelProfileRecord {
    pub draft: ChannelProfileDraft,
    pub request: Option<ChannelTextRequest>,
    pub history: Vec<ChannelTextRequest>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ChannelTextRequest {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upstream_request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supersedes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision: Option<TextDecision>,
    #[serde(default)]
    pub prompt_version: u32,
    pub payload: serde_json::Value,
    pub base_url: String,
    pub key_fingerprint: String,
    pub input_fingerprint: String,
    pub names: bool,
    pub complete: bool,
    pub response: Option<ChannelTextOutput>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum TextDecision {
    Superseded,
    Manual,
}

#[derive(Clone, Copy)]
pub(super) enum TextAttempt<'a> {
    Generate,
    Regenerate,
    RetryUnknown(&'a str),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ChannelTextOutput {
    pub names: Vec<String>,
    pub description: String,
}
pub(super) fn invalid(message: &str) -> Error {
    Error::business("channel_profile_invalid", message)
}
pub(super) fn scope(value: &str) -> Result<()> {
    let (kind, id) = value
        .split_once(':')
        .ok_or_else(|| invalid("请选择频道或独立设计草稿。"))?;
    if !["channel", "draft"].contains(&kind)
        || id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        return Err(invalid("频道草稿标识无效。"));
    }
    Ok(())
}
pub(super) fn validate(
    brief: &ChannelBrief,
    name: &str,
    description: &str,
    generation: bool,
) -> Result<()> {
    for value in [
        &brief.positioning,
        &brief.content_type,
        &brief.audience,
        &brief.language,
        &brief.style,
    ] {
        if value.chars().count() > 1000 || (generation && value.trim().is_empty()) {
            return Err(invalid(
                "请填写频道定位、内容类型、目标观众、语言和风格，每项最多1000字。",
            ));
        }
    }
    if name.chars().count() > 80
        || description.chars().count() > 1000
        || name.contains(['\n', '\r', '<', '>'])
        || description.contains(['<', '>'])
    {
        return Err(invalid(
            "频道名称最多80字且不能换行，介绍最多1000字，均不能包含尖括号。",
        ));
    }
    if generation && brief.keep_name && name.trim().is_empty() {
        return Err(invalid("仅生成介绍时，请先保存要保留的频道名称。"));
    }
    Ok(())
}
pub(super) fn validate_output(output: &ChannelTextOutput, names: bool) -> Result<()> {
    if output.names.len() != if names { 3 } else { 0 }
        || output.description.trim().is_empty()
        || output.description.chars().count() > 1000
    {
        return Err(invalid("AI未返回完整的频道文字草稿，请核对后重新生成。"));
    }
    let mut unique = std::collections::BTreeSet::new();
    for name in &output.names {
        if name.trim().is_empty()
            || name.chars().count() > 80
            || name.contains(['\n', '\r', '<', '>'])
            || !unique.insert(name.trim().to_lowercase())
        {
            return Err(invalid("AI返回的名称为空、重复或过长，请重新生成。"));
        }
    }
    let text = format!("{}\n{}", output.names.join("\n"), output.description).to_lowercase();
    if [
        "http://",
        "https://",
        "www.",
        "youtube.com",
        "youtu.be",
        "官方授权",
        "正版授权",
        "独家授权",
        "official license",
    ]
    .iter()
    .any(|p| text.contains(p))
        || output.description.contains(['<', '>'])
    {
        return Err(invalid(
            "AI草稿含链接或无依据的授权声明，请重新生成或手动编辑。",
        ));
    }
    Ok(())
}
