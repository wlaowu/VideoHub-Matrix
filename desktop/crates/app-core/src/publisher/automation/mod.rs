mod pipeline;
mod policy;
use super::{Audience, Error, Result, Visibility};
pub use pipeline::{AutomationAttempt, AutomationPipeline};
pub(in crate::publisher) use pipeline::{
    FailureScope, failure_scope, pipeline_settings, pipeline_settings_match,
};
pub use policy::{SelectionEvidence, SelectionPolicy};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub(super) mod planning;
pub(super) mod selection;
use selection::{Candidate, select};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AutomationConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection_defaults: Option<SelectionPolicy>,
    pub channels: Vec<AutomationChannel>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AutomationChannel {
    #[serde(default, skip_serializing_if = "super::Theater::is_zh")]
    pub theater: super::Theater,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection_override: Option<SelectionPolicy>,
    pub account_id: String,
    pub channel_id: String,
    #[serde(default)]
    pub application_id: String,
    #[serde(default)]
    pub account_label: String,
    #[serde(default)]
    pub channel_name: String,
    pub target: u16,
    #[serde(
        default,
        deserialize_with = "super::resource_library::read_saved_genre"
    )]
    pub genre: Option<super::resource_library::ResourceGenre>,
    pub visibility: Visibility,
    pub audience: Audience,
}

pub(super) fn validate_bound_target(
    settings: &super::ServiceSettings,
    account_id: &str,
    channel_id: &str,
) -> Result<()> {
    let bound = super::google_pool::active_bound_channel(settings)?;
    if channel_id != bound.id || account_id != settings.selected_google_account {
        return Err(invalid(
            "任务目标与当前绑定频道不符，请重新选择当前频道后保存。",
        ));
    }
    Ok(())
}

pub(super) fn bound_audience(
    settings: &super::ServiceSettings,
    channel_id: &str,
) -> Result<Audience> {
    settings
        .channel_audience
        .as_ref()
        .filter(|saved| saved.channel_id == channel_id)
        .map(|saved| saved.audience.into())
        .ok_or_else(|| invalid("请先到「发布频道」设置该频道的儿童内容选项。"))
}

impl AutomationConfig {
    pub(super) fn selection_for(&self, channel: &AutomationChannel) -> SelectionPolicy {
        channel
            .selection_override
            .as_ref()
            .or(self.selection_defaults.as_ref())
            .cloned()
            .unwrap_or_default()
    }

    pub(super) fn validate(&self) -> Result<()> {
        if let Some(policy) = &self.selection_defaults {
            policy.validate()?;
        }
        for channel in &self.channels {
            if let Some(policy) = &channel.selection_override {
                policy.validate()?;
            }
        }
        let mut channels = BTreeSet::new();
        if self.channels.len() > 50
            || self.channels.iter().any(|channel| {
                channel.account_id.is_empty()
                    || channel.channel_id.is_empty()
                    || !(1..=50).contains(&channel.target)
                    || !channels.insert(&channel.channel_id)
            })
        {
            return Err(invalid(
                "请选择不同的授权频道，每日目标为1至50条，最多50个频道。",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AutomationState {
    Preview,
    Countdown,
    Running,
    Paused,
    Attention,
    Completed,
    Ended,
}
impl AutomationState {
    pub(super) fn executing(&self) -> bool {
        matches!(self, Self::Countdown | Self::Running)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MemberState {
    Pending,
    Running,
    Done,
    Attention,
    Deferred,
    Released,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceSnapshot {
    #[serde(default, skip_serializing_if = "super::Theater::is_zh")]
    pub theater: super::Theater,
    pub id: String,
    pub url: String,
    pub title: String,
    pub description: String,
    pub thumbnail: String,
    pub published_at: String,
    pub fetched_at: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UploadRecovery {
    BoundVideo,
    RequiresApproval,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationMember {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upload_recovery: Option<UploadRecovery>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<SelectionEvidence>,
    pub id: String,
    pub target: AutomationChannel,
    pub resource: ResourceSnapshot,
    pub lane: String,
    pub reason: String,
    pub job_id: Option<String>,
    pub state: MemberState,
    pub message: String,
    pub cursor_advanced: bool,
    #[serde(default)]
    pub job_fingerprint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub publication: Option<super::publication::PublicationDraft>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "super::resource_library::read_saved_genre"
    )]
    pub publication_genre: Option<super::resource_library::ResourceGenre>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub publication_confirmed: bool,
}

impl AutomationMember {
    /// Explicit batch reapproval survives a stop between committing Retry and dispatch.
    pub(in crate::publisher) fn approved_upload(&self, job: &super::Job) -> bool {
        job.reviewed
            && job.action == Some(super::Action::Upload)
            && job.automation_member.as_deref() == Some(self.id.as_str())
            && self.job_id.as_deref() == Some(job.id.as_str())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationBatch {
    #[serde(default, skip_serializing_if = "super::Theater::is_zh")]
    pub theater: super::Theater,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection_config: Option<AutomationConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pipeline: Option<AutomationPipeline>,
    pub id: String,
    #[serde(default)]
    pub request_id: String,
    pub revision: u64,
    pub digest: String,
    pub state: AutomationState,
    pub created_at: f64,
    pub expires_at: f64,
    pub algorithm: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub publication_version: Option<u8>,
    pub seed: String,
    pub scope: String,
    pub members: Vec<AutomationMember>,
    pub blocked_accounts: BTreeSet<String>,
    pub message: String,
    pub requested: usize,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manual_retry: Option<AutomationRetry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationRetry {
    pub members: Vec<String>,
    pub return_state: AutomationState,
}

impl AutomationBatch {
    pub(super) fn next_pending_member(&self) -> Option<&AutomationMember> {
        let Some(retry) = &self.manual_retry else {
            return self
                .members
                .iter()
                .find(|member| member.state == MemberState::Pending);
        };
        if retry.return_state == AutomationState::Running
            && let Some(member) = self.members.iter().find(|member| {
                member.state == MemberState::Pending && !retry.members.contains(&member.id)
            })
        {
            return Some(member);
        }
        retry.members.iter().find_map(|id| {
            self.members
                .iter()
                .find(|member| member.id == *id && member.state == MemberState::Pending)
        })
    }
    pub(super) fn pause_manual_retry(&mut self) {
        if let Some(retry) = self.manual_retry.take() {
            if retry.return_state == AutomationState::Ended {
                self.state = AutomationState::Ended;
            }
            for member in &mut self.members {
                if retry.members.contains(&member.id) && member.state == MemberState::Pending {
                    member.state = MemberState::Attention;
                    member.message = "手动重试已暂停，可重新选择继续。".into();
                }
            }
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DailyBaseline {
    pub channel_id: String,
    pub count: u32,
    pub acknowledge_unknown: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct AutomationDaily {
    pub channel_id: String,
    pub target: u16,
    pub uploaded: usize,
    pub unknown: usize,
    pub reserved: usize,
    pub external: u32,
    pub remaining: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct ResourceUsage {
    #[serde(skip)]
    pub(super) duplicate_source: bool,
    #[serde(default, skip_serializing_if = "super::Theater::is_zh")]
    pub theater: super::Theater,
    pub resource_id: String,
    pub job_id: Option<String>,
    pub channel_id: String,
    pub state: String,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RecoveryStage {
    Platform,
    Channel,
    Service,
    Upload,
}

#[derive(Clone, Debug, Serialize)]
pub struct RecoveryWait {
    pub stage: RecoveryStage,
    pub seconds_left: u64,
    pub affected: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SkipMode {
    Replace,
    Release,
    Limit,
    Protected,
}

#[derive(Clone, Debug, Serialize)]
pub struct SourceSkip {
    pub job: String,
    pub mode: SkipMode,
}

#[derive(Clone, Debug, Serialize)]
pub struct SourceAccess {
    pub streak: usize,
    pub pinned: Option<String>,
    pub replacements: usize,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct AutomationSnapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_access: Option<SourceAccess>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_skip: Option<SourceSkip>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery_wait: Option<RecoveryWait>,
    pub config: AutomationConfig,
    pub batch: Option<AutomationBatch>,
    pub usage: Vec<ResourceUsage>,
    pub daily: Vec<AutomationDaily>,
    pub day: String,
    pub trusted_time: bool,
    pub preparing: bool,
    pub preparation_request: Option<String>,
    pub seconds_left: u32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceTarget {
    pub theater: super::Theater,
    pub request: String,
    pub scope: String,
    pub resource: String,
    pub account: String,
    pub channel: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum AutomationCommand {
    JobBatch {
        job: String,
    },
    PreparationProgress {
        request: String,
        scope: String,
    },
    DirectPublish(ResourceTarget),
    SaveStrategy {
        scope: String,
        expected: AutomationConfig,
        config: AutomationConfig,
        revision: u32,
        profile: Box<super::publication::PublicationProfile>,
    },
    Save {
        config: AutomationConfig,
    },
    Prepare {
        // Normal preparation is catalog-only. Origin screening requires an explicit request.
        #[serde(default)]
        screen_sources: bool,
        #[serde(default)]
        pipeline_version: Option<u8>,
        request: String,
        scope: String,
    },
    CancelPreparation {
        request: String,
    },
    Confirm {
        id: String,
        revision: u64,
        digest: String,
        rights: bool,
        reviewed: bool,
        baselines: Vec<DailyBaseline>,
    },
    Control {
        id: String,
        revision: u64,
        action: AutomationControl,
    },
    DeferSource {
        scope: String,
        id: String,
        revision: u64,
        job: String,
        release: bool,
    },
    SkipChallenged {
        scope: String,
        id: String,
        revision: u64,
        job: String,
        release: bool,
    },
    Retry {
        id: String,
        revision: u64,
        members: Vec<String>,
    },
    Manual {
        #[serde(default)]
        theater: crate::publisher::Theater,
        #[serde(default)]
        material_mode: Option<crate::publisher::MaterialMode>,
        request: String,
        scope: String,
        resource: String,
        account: String,
        channel: String,
        #[serde(default)]
        source_mode: Option<crate::publisher::SourceMode>,
    },
    PublishOriginal {
        request: String,
        scope: String,
        resource: String,
        account: String,
        channel: String,
        visibility: crate::publisher::Visibility,
        audience: crate::publisher::Audience,
        rights: bool,
        reviewed: bool,
    },
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutomationControl {
    Cancel,
    Pause,
    Resume,
    End,
}

#[derive(Serialize)]
pub struct AutomationReply {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publication_settings: Option<super::publication::PublicationSettings>,
    pub automation: AutomationSnapshot,
    pub job_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preparation_progress: Option<PreparationProgress>,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct ScreeningCounts {
    pub timed_out: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub probe_seconds: Option<u64>,
    pub high_restriction: bool,
    pub consecutive_blocked: usize,
    pub round: usize,
    pub skipped: usize,
    pub challenged: usize,
    pub denied: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct PreparationProgress {
    pub request: String,
    pub stage: PreparationStage,
    pub processed: usize,
    pub total: Option<usize>,
    pub catalog_pages: usize,
    pub catalog_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screening: Option<ScreeningCounts>,
    pub channel: Option<String>,
    pub resource: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PreparationStage {
    Checking,
    Catalog,
    SourceCheck,
    Metadata,
    Materials,
    Finalizing,
}

pub(super) fn invalid(message: &str) -> Error {
    Error::business("automation_input", message)
}

pub(super) fn day(timestamp: f64) -> String {
    time::OffsetDateTime::from_unix_timestamp((timestamp + 8.0 * 3600.0) as i64)
        .map(|value| value.date().to_string())
        .unwrap_or_default()
}

pub(super) fn timestamp(value: &str) -> Result<f64> {
    time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339)
        .map(|value| value.unix_timestamp() as f64)
        .map_err(|_| invalid("资源时间无法识别，请刷新资料。"))
}

pub(super) fn digest(batch: &AutomationBatch) -> Result<String> {
    use sha2::{Digest, Sha256};
    if batch.algorithm == 2 {
        return Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                2,
                &batch.id,
                &batch.seed,
                &batch.members,
                &batch.selection_config,
                &batch.pipeline
            ))?)
        ));
    }
    if let Some(pipeline) = &batch.pipeline {
        return Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                2,
                &batch.id,
                &batch.seed,
                batch.algorithm,
                &batch.members,
                pipeline
            ))?)
        ));
    }
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            &batch.id,
            &batch.seed,
            batch.algorithm,
            &batch.members,
        ))?)
    ))
}

pub(super) fn job_fingerprint(job: &crate::publisher::Job) -> Result<String> {
    use sha2::{Digest, Sha256};
    if job.source_mode.is_some() || job.source_metadata.is_some() || !job.source_tags.is_empty() {
        return Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                3,
                &job.title,
                &job.description,
                &job.hashtags,
                &job.publication,
                &job.channel_id,
                &job.google_account_id,
                job.visibility,
                job.audience,
                job.rights,
                job.reviewed,
                &job.cover_path,
                job.source_mode,
                &job.source_metadata,
                &job.source_tags,
                job.source_download_mismatch,
            ))?)
        ));
    }
    if job.publication.is_some() || !job.hashtags.is_empty() {
        return Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                2,
                &job.title,
                &job.description,
                &job.hashtags,
                &job.publication,
                &job.channel_id,
                &job.google_account_id,
                job.visibility,
                job.audience,
                job.rights,
                job.reviewed,
                &job.cover_path
            ))?)
        ));
    }
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            &job.title,
            &job.description,
            &job.channel_id,
            &job.google_account_id,
            job.visibility,
            job.audience,
            job.rights,
            job.reviewed,
            &job.cover_path,
        ))?)
    ))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod saved_genre_tests {
    use super::AutomationChannel;
    use serde_json::json;
    #[test]
    fn old_channel_category_can_be_opened_and_new_ai_category_roundtrips() {
        let mut value = json!({"account_id":"account","channel_id":"channel","target":1,"visibility":"private","audience":"general","genre":"novel"});
        let legacy: AutomationChannel = serde_json::from_value(value.clone()).unwrap();
        assert!(legacy.genre.is_none());
        value["genre"] = json!("ai_animation");
        let current: AutomationChannel = serde_json::from_value(value).unwrap();
        assert_eq!(
            serde_json::to_value(current).unwrap()["genre"],
            "ai_animation"
        );
    }
}
