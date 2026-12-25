use super::{Error, Job, Result};
use serde::{Deserialize, Serialize};

pub(super) mod cleanup;
pub(crate) mod english;
pub(super) mod materials;
pub(super) mod replacement;
mod rules;
pub(super) mod title_prefix;
pub(super) mod youtube_materials;
mod youtube_templates;
pub(super) use cleanup::CleanupResult;
pub use cleanup::{CleanupReport, ResourceTextPolicy};
pub use materials::{DescriptionState, MaterialMode};
pub(super) use rules::{build, clean_title, normalize_tags, topic_budget_notice, validate_profile};
pub(crate) use rules::{render, validate_content};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct PublicationProfile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_badge_policy: Option<CoverBadgePolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material_mode: Option<MaterialMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation_notes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_policy: Option<ResourceTextPolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub append_template: Option<bool>,
    #[serde(
        default,
        skip_serializing_if = "crate::publisher::SourceMode::is_channel_rules"
    )]
    pub resource_mode: super::SourceMode,
    pub template: String,
    pub fixed_tags: Vec<String>,
    pub tag_target: u8,
    pub ai_title: bool,
    pub ai_intro: bool,
    pub ai_tags: bool,
}
impl Default for PublicationProfile {
    fn default() -> Self {
        Self {
            title_prefix: None,
            cover_badge_policy: None,
            material_mode: None,
            generation_notes: None,
            text_policy: None,
            append_template: None,
            resource_mode: super::SourceMode::ChannelRules,
            template: String::new(),
            fixed_tags: Vec::new(),
            tag_target: 15,
            ai_title: false,
            ai_intro: false,
            ai_tags: false,
        }
    }
}
impl PublicationProfile {
    pub(super) fn uses_ai(&self) -> bool {
        if self.text_policy.is_some() {
            return true;
        }
        match self.resource_mode {
            super::SourceMode::ChannelRules => self.ai_title || self.ai_intro || self.ai_tags,
            super::SourceMode::SourceWithChannel => true,
            super::SourceMode::SourceOriginal => false,
        }
    }
    pub(super) fn needs_ai(&self, input: &PublicationInput) -> bool {
        if let Some(mode) = self.material_mode {
            return mode == MaterialMode::AiRegenerate
                || input
                    .source_metadata
                    .as_ref()
                    .and_then(|source| source.description.as_deref())
                    .is_some_and(|description| !description.is_empty());
        }
        if self.text_policy.is_some() {
            return true;
        }
        match self.resource_mode {
            super::SourceMode::SourceWithChannel => input
                .source_metadata
                .as_ref()
                .and_then(|source| source.description.as_deref())
                .is_some_and(|value| !value.trim().is_empty()),
            _ => self.uses_ai(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationProfileRecord {
    pub scope: String,
    pub revision: u32,
    pub profile: Option<PublicationProfile>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PublicationSettings {
    pub version: u8,
    pub profiles: Vec<PublicationProfileRecord>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub migration_sources: std::collections::BTreeMap<String, super::SourceMode>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationInput {
    #[serde(default, skip_serializing_if = "super::Theater::is_zh")]
    pub theater: super::Theater,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub automation_policy: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material_mode: Option<MaterialMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_policy: Option<ResourceTextPolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_keywords_approval: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_mode: Option<super::SourceMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_metadata: Option<super::SourceMetadata>,
    #[serde(default)]
    pub source_id: String,
    pub title: String,
    pub facts: String,
    #[serde(
        default,
        deserialize_with = "super::resource_library::read_saved_genre"
    )]
    pub genre: Option<super::resource_library::ResourceGenre>,
    pub channel_id: String,
    pub channel_name: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PublicationState {
    Pending,
    Generating,
    Ready,
    Attention,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationContent {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keywords: Vec<String>,
    pub title: String,
    pub body: String,
    pub hashtags: Vec<String>,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CoverBadge {
    #[default]
    Hot,
    #[serde(rename = "TOP_1")]
    Top1,
    Full,
    FullEp,
    New,
    ViralZh,
    OngoingZh,
    CompleteZh,
    NewZh,
}

impl CoverBadge {
    pub(super) fn for_theater(theater: super::Theater) -> &'static [Self] {
        use CoverBadge::*;
        if theater.is_zh() {
            &[Hot, ViralZh, OngoingZh, CompleteZh, Top1, NewZh]
        } else {
            &[Hot, Full, FullEp, Top1, New]
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CoverBadgePolicy {
    #[default]
    Auto,
    None,
    Hot,
    #[serde(rename = "TOP_1")]
    Top1,
    Full,
    FullEp,
    New,
    ViralZh,
    OngoingZh,
    CompleteZh,
    NewZh,
}

impl CoverBadgePolicy {
    pub(super) fn fixed(self) -> Option<CoverBadge> {
        Some(match self {
            Self::Auto | Self::None => return None,
            Self::Hot => CoverBadge::Hot,
            Self::Top1 => CoverBadge::Top1,
            Self::Full => CoverBadge::Full,
            Self::FullEp => CoverBadge::FullEp,
            Self::New => CoverBadge::New,
            Self::ViralZh => CoverBadge::ViralZh,
            Self::OngoingZh => CoverBadge::OngoingZh,
            Self::CompleteZh => CoverBadge::CompleteZh,
            Self::NewZh => CoverBadge::NewZh,
        })
    }

    pub(in crate::publisher) fn valid_for(self, theater: super::Theater) -> bool {
        self.fixed()
            .is_none_or(|badge| CoverBadge::for_theater(theater).contains(&badge))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationDraft {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overlay_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_badge: Option<CoverBadge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poster_reference: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_request: Option<super::GenerationRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description_state: Option<DescriptionState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cleanup: Option<CleanupReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cleanup_reviewed: Option<String>,
    pub id: String,
    pub revision: u32,
    pub fingerprint: String,
    pub profile_revision: u32,
    pub profile: PublicationProfile,
    pub input: PublicationInput,
    pub state: PublicationState,
    pub content: PublicationContent,
    pub message: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationBinding {
    pub draft_id: String,
    pub revision: u32,
    pub channel_id: String,
    pub profile_revision: u32,
}
impl PublicationDraft {
    pub(super) fn binding(&self) -> PublicationBinding {
        PublicationBinding {
            draft_id: self.id.clone(),
            revision: self.revision,
            channel_id: self.input.channel_id.clone(),
            profile_revision: self.profile_revision,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct TextRequestReceipt {
    pub key: String,
    pub upstream_request_id: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct PublicationRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_preset: Option<super::AiPreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supersedes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upstream_request_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub prior_receipts: Vec<TextRequestReceipt>,
    #[serde(default)]
    pub abandoned: bool,
    #[serde(default)]
    pub confirmed_failure: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<super::PaidOutcome>,
    #[serde(default)]
    pub retry_reserved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cleanup_result: Option<CleanupResult>,
    #[serde(default, skip_serializing_if = "super::model::legacy_prompt_version")]
    pub prompt_version: u32,
    pub key: String,
    pub fingerprint: String,
    pub payload: serde_json::Value,
    pub complete: bool,
    pub response: Option<PublicationContent>,
}

impl PublicationRequest {
    pub(super) fn can_continue(&self, store: &super::Workspace) -> super::Result<bool> {
        Ok(!self.abandoned
            && (matches!(
                self.outcome,
                Some(
                    super::PaidOutcome::NotSent | super::PaidOutcome::ConfirmedPreExecutionRejected
                )
            ) || (self.confirmed_failure && store.billing_failed(&self.key)?)))
    }

    pub(in crate::publisher) fn pending(&self) -> bool {
        !self.complete
            || (!self.abandoned
                && !self.confirmed_failure
                && !matches!(
                    self.outcome,
                    Some(
                        super::PaidOutcome::NotSent | super::PaidOutcome::ReceivedLocalRuleRejected
                    )
                )
                && self.response.is_none()
                && self.cleanup_result.is_none())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaidTarget {
    DraftText,
    DraftCover,
    TaskText,
    TaskCover,
}

#[derive(Debug, Serialize)]
pub struct PaidRequestInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_fetch_state: Option<super::ImageFetchState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_preset: Option<super::AiPreset>,
    pub target: PaidTarget,
    pub key: String,
    pub upstream_request_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum PublicationCommand {
    Read,
    PaidStatus {
        job: String,
    },
    BatchResolvePaid {
        batch: String,
        revision: u64,
        member: String,
        job: String,
        target: PaidTarget,
        key: String,
        retry: bool,
    },
    ResolvePaid {
        job: String,
        target: PaidTarget,
        key: String,
        retry: bool,
    },
    PublishCleaned {
        job: String,
        fingerprint: String,
        visibility: super::Visibility,
        audience: super::Audience,
        rights: bool,
    },
    Inspect {
        job: String,
    },
    UseOriginal {
        job: String,
    },
    UseVideoFrame {
        job: String,
    },
    UseCoverAsReference {
        job: String,
    },
    ReviewCleanup {
        job: String,
        draft: String,
        revision: u32,
        fingerprint: String,
    },
    PreviewConversion {
        job: String,
    },
    Convert {
        job: String,
        fingerprint: String,
    },
    Cancel,
    Save {
        scope: String,
        revision: u32,
        profile: Option<PublicationProfile>,
    },
    Preview {
        input: Box<PublicationInput>,
        profile: PublicationProfile,
    },
    Render {
        content: PublicationContent,
    },
    Apply {
        job: String,
        regenerate: bool,
    },
    PreviewKeywords {
        job: String,
    },
    ApplyKeywords {
        job: String,
        regenerate: bool,
        fingerprint: String,
    },
    BatchGenerate {
        batch: String,
        revision: u64,
        member: String,
    },
    BatchCleanupReview {
        batch: String,
        revision: u64,
        member: String,
        fingerprint: String,
    },
    BatchReview {
        batch: String,
        revision: u64,
    },
    BatchEvidence {
        batch: String,
        revision: u64,
        member: String,
        facts: String,
    },
    BatchEdit {
        batch: String,
        revision: u64,
        member: String,
        content: PublicationContent,
    },
}
#[derive(Serialize)]
pub struct PublicationReply {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub paid_requests: Vec<PaidRequestInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_poster_available: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover_recovery_available: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keyword_adjustment: Option<super::source_metadata::SourceKeywordPlan>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conversion_fingerprint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation_receipt: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover_generation_receipt: Option<serde_json::Value>,
    pub settings: PublicationSettings,
    pub draft: Option<PublicationDraft>,
    pub job: Option<Job>,
    pub description: Option<String>,
}
pub(super) fn invalid(message: impl Into<String>) -> Error {
    Error::business("publication_validation", message)
}
pub(super) fn job_content(job: &Job) -> PublicationContent {
    PublicationContent {
        keywords: job.source_tags.clone(),
        title: job.title.clone(),
        body: job.description.clone(),
        hashtags: job.hashtags.clone(),
    }
}
pub(super) fn apply_content(job: &mut Job, draft: &PublicationDraft) -> Result<()> {
    if draft.state != PublicationState::Ready
        || job.theater != draft.input.theater
        || job.channel_id != draft.input.channel_id
    {
        return Err(invalid("发布文案尚未就绪或目标频道已变化，请重新核对。"));
    }
    if !draft.profile.resource_mode.is_channel_rules() && draft.input.source_metadata.is_none() {
        return Err(invalid("请先成功读取原资料，再核对本条文案。"));
    }
    validate_content(&draft.content)?;
    if draft.input.text_policy.is_some()
        && draft.description_state == Some(DescriptionState::Manual)
    {
        if draft.cleanup_reviewed.as_deref() != Some(&cleanup::review_fingerprint(draft)?) {
            return Err(invalid("请显式确认人工编辑的成品。"));
        }
    } else if draft.input.text_policy.is_some() {
        let report = draft
            .cleanup
            .as_ref()
            .ok_or_else(|| invalid("请先完成AI文字清理。"))?;
        if report.needs_review
            && draft.cleanup_reviewed.as_deref() != Some(&cleanup::review_fingerprint(draft)?)
        {
            return Err(invalid("请先检查疑似来源信息。"));
        }
    }
    job.text_policy = draft.input.text_policy;
    job.material_mode = draft.profile.material_mode;
    if let Some(path) = &draft.cover_path {
        job.cover_path = path.clone();
    }
    if let Some(path) = &draft.poster_reference
        && (job.reference_path.is_empty() || job.reference_path == job.source_cover_path)
    {
        job.reference_path = path.clone();
    }
    if let Some(prompt) = &draft.cover_prompt {
        job.overlay_text.clone_from(&draft.overlay_text);
        job.cover_prompt = prompt.clone();
    }
    job.title = draft.content.title.clone();
    job.description = draft.content.body.clone();
    job.hashtags = draft.content.hashtags.clone();
    if let Some(source) = &draft.input.source_metadata {
        job.source_metadata = Some(source.clone());
        job.source_mode = Some(draft.profile.resource_mode);
        job.source_tags = draft.content.keywords.clone();
    }
    job.publication = Some(draft.binding());
    job.publication_required = true;
    job.reviewed = false;
    if job.text_policy.is_some() {
        job.cleanup_approval = Some(cleanup::job_fingerprint(job)?);
    }
    Ok(())
}

#[cfg(test)]
pub(in crate::publisher) mod tests;
