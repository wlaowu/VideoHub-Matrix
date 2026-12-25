use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Default, Serialize)]
pub struct BackgroundWork {
    pub tasks: bool,
    pub branding: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobState {
    #[default]
    Draft,
    Queued,
    Running,
    Waiting,
    Ready,
    Paused,
    Error,
    Done,
}

impl JobState {
    pub fn busy(self) -> bool {
        matches!(self, Self::Queued | Self::Running | Self::Waiting)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Download,
    Reference,
    Text,
    Cover,
    Prepare,
    Upload,
    ResourcePublish,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    #[default]
    #[serde(rename = "")]
    None,
    Download,
    Reference,
    Text,
    Cover,
    Creating,
    Uploading,
    Uploaded,
    Thumbnail,
    Processing,
    Publishing,
    Complete,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Visibility {
    #[default]
    Private,
    Unlisted,
    Public,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Audience {
    #[default]
    #[serde(rename = "")]
    Unknown,
    Kids,
    General,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChannelAudienceValue {
    Kids,
    General,
}

impl From<ChannelAudienceValue> for Audience {
    fn from(value: ChannelAudienceValue) -> Self {
        match value {
            ChannelAudienceValue::Kids => Self::Kids,
            ChannelAudienceValue::General => Self::General,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChannelAudience {
    pub channel_id: String,
    pub audience: ChannelAudienceValue,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theater {
    #[default]
    Zh,
    En,
}
impl Theater {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Zh => "zh",
            Self::En => "en",
        }
    }
    pub(crate) fn is_zh(&self) -> bool {
        *self == Self::Zh
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChannelTheater {
    pub channel_id: String,
    pub theater: Theater,
}
impl ServiceSettings {
    pub(crate) fn bound_theater(&self) -> super::Result<Theater> {
        let channel = super::google_pool::active_bound_channel(self)?;
        self.channel_theater
            .as_ref()
            .filter(|v| v.channel_id == channel.id)
            .map(|v| v.theater)
            .ok_or_else(|| {
                super::Error::business(
                    "channel_theater_required",
                    "请先到「发布频道」设置内容剧场。",
                )
            })
    }
    pub(crate) fn preview_theater(&self, requested: Theater) -> super::Result<Theater> {
        let reserved =
            !self.selected_channel.is_empty() && !self.selected_google_account.is_empty();
        let selected = self
            .channel_theater
            .as_ref()
            .filter(|bound| bound.channel_id == self.selected_channel)
            .map(|bound| bound.theater);
        if reserved && selected.unwrap_or_default() != requested {
            return Err(super::Error::business(
                "resource_scope",
                "资源库已锁定到绑定频道的剧场。",
            ));
        }
        Ok(requested)
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Owner {
    pub origin: String,
    pub product_id: String,
    pub account_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub at: f64,
    pub state: JobState,
    pub stage: Stage,
    pub message: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestState {
    #[default]
    Pending,
    Received,
    Failed,
    Complete,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GenerationRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_preset: Option<super::AiPreset>,
    #[serde(default, skip_serializing_if = "legacy_prompt_version")]
    pub prompt_version: u32,
    pub fingerprint: String,
    pub key: String,
    pub state: RequestState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<super::PaidOutcome>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supersedes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upstream_request_id: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub abandoned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sha256: Option<String>,
}
impl GenerationRequest {
    pub(super) fn can_continue(&self) -> bool {
        !self.abandoned
            && matches!(
                self.outcome,
                Some(
                    super::PaidOutcome::NotSent | super::PaidOutcome::ConfirmedPreExecutionRejected
                )
            )
    }
}
pub(super) fn legacy_prompt_version(value: &u32) -> bool {
    *value == 0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlatformAiOperation {
    Title,
    Cover,
    Avatar,
    Banner,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlatformRequestState {
    Prepared,
    Queued,
    Running,
    Succeeded,
    Failed,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlatformAiMode {
    Unpriced,
    Trial,
    Exempt,
    Live,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformAiReceipt {
    pub request_id: String,
    pub task_id: String,
    pub operation: PlatformAiOperation,
    pub state: PlatformRequestState,
    pub mode: PlatformAiMode,
    pub charged_credits: u64,
    // The source protocol validates the identity above and retains the complete receipt.
    // Keep additional server metadata without interpreting it as commands or credentials.
    #[serde(flatten)]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BannerSafeLayout {
    pub version: u32,
    pub safe_box: [i32; 4],
    pub text_box: Option<[i32; 4]>,
    pub avatar_box: Option<[i32; 4]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Job {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overlay_text: Option<String>,
    #[serde(default, skip_serializing_if = "Theater::is_zh")]
    pub theater: Theater,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material_mode: Option<super::publication::MaterialMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_policy: Option<super::publication::ResourceTextPolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cleanup_approval: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub publish_enqueue_nonce: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upload_reset_nonce: Option<String>,
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_mode: Option<super::SourceMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_publication: Option<super::OriginalPublication>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_metadata: Option<super::SourceMetadata>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub source_cover_path: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub source_download_mismatch: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub source_tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resource: Option<super::automation::ResourceSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub automation_member: Option<String>,
    pub id: String,
    pub name: String,
    pub state: JobState,
    pub message: String,
    pub progress: f64,
    pub title: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hashtags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub publication: Option<super::publication::PublicationBinding>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub publication_required: bool,
    pub facts: String,
    pub cover_prompt: String,
    pub source_url: String,
    pub source_title: String,
    pub video_path: String,
    pub cover_path: String,
    pub reference_path: String,
    pub channel_id: String,
    pub google_account_id: String,
    pub visibility: Visibility,
    pub audience: Audience,
    pub rights: bool,
    pub reviewed: bool,
    pub youtube_id: String,
    pub stage: Stage,
    pub created: f64,
    pub work_dir: String,
    pub resolution: String,
    pub duration: Option<f64>,
    pub views: Option<f64>,
    pub demo: bool,
    pub owner_id: Option<String>,
    pub product_id: Option<String>,
    pub history: Vec<HistoryEntry>,
    pub action: Option<Action>,
    pub error_code: String,
    pub run_started_at: f64,
    pub stage_started_at: f64,
    pub stage_timeout: u64,
    pub stage_index: usize,
    pub stage_count: usize,
    pub progress_known: bool,
    pub ai_requests: BTreeMap<String, GenerationRequest>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub platform_ai_requests: BTreeMap<String, PlatformAiReceipt>,
    pub actual_visibility: Option<Visibility>,
    pub cover_uploaded: bool,
}

impl Default for Job {
    fn default() -> Self {
        Self {
            material_mode: None,
            text_policy: None,
            cleanup_approval: None,
            publish_enqueue_nonce: None,
            upload_reset_nonce: None,
            overlay_text: None,
            theater: Theater::Zh,
            archived: false,
            source_mode: None,
            original_publication: None,
            source_metadata: None,
            source_cover_path: String::new(),
            source_download_mismatch: false,
            source_tags: Vec::new(),
            resource: None,
            automation_member: None,
            id: String::new(),
            name: "新的视频".into(),
            state: JobState::Draft,
            message: "等待准备".into(),
            progress: 0.0,
            title: String::new(),
            description: String::new(),
            hashtags: Vec::new(),
            publication: None,
            publication_required: false,
            facts: String::new(),
            cover_prompt: String::new(),
            source_url: String::new(),
            source_title: String::new(),
            video_path: String::new(),
            cover_path: String::new(),
            reference_path: String::new(),
            channel_id: String::new(),
            google_account_id: String::new(),
            visibility: Visibility::Private,
            audience: Audience::Unknown,
            rights: false,
            reviewed: false,
            youtube_id: String::new(),
            stage: Stage::None,
            created: 0.0,
            work_dir: String::new(),
            resolution: String::new(),
            duration: None,
            views: None,
            demo: false,
            owner_id: None,
            product_id: None,
            history: Vec::new(),
            action: None,
            error_code: String::new(),
            run_started_at: 0.0,
            stage_started_at: 0.0,
            stage_timeout: 0,
            stage_index: 0,
            stage_count: 0,
            progress_known: false,
            ai_requests: BTreeMap::new(),
            platform_ai_requests: BTreeMap::new(),
            actual_visibility: None,
            cover_uploaded: false,
        }
    }
}

impl Job {
    // Keep this checkpoint across enqueue, cancellation and process restart.
    // The failure code is replaced by a definitive result or cleared after download.
    pub(super) fn pending_source_recheck(&self) -> bool {
        use super::automation::{FailureScope, failure_scope};
        matches!(
            self.action,
            Some(Action::ResourcePublish | Action::Download | Action::Prepare)
        ) && failure_scope(&self.error_code) == FailureScope::SourceChallenge
    }

    pub(super) fn has_remote_video(&self) -> bool {
        super::rules::valid_video_id(&self.youtube_id)
    }

    pub(super) fn remote_publish_only(&self) -> bool {
        self.has_remote_video() && self.cover_uploaded
    }

    pub(super) fn can_import_remote_cover(&self) -> bool {
        self.has_remote_video()
            && !self.cover_uploaded
            && self.stage != Stage::Complete
            && !self.state.busy()
            && self.state != JobState::Done
            && !self.archived
            && !self.demo
    }

    pub(super) fn clear_source_poster_failure(&mut self, message: &str) {
        if self.state.busy()
            || matches!(self.state, JobState::Done)
            || !matches!(
                self.error_code.as_str(),
                "source_cover_missing"
                    | "source_image_timeout"
                    | "source_image_connection_failed"
                    | "source_image_temporary"
                    | "source_image_rate_limited"
                    | "source_image_access_denied"
                    | "source_proxy"
            )
        {
            return;
        }
        self.error_code.clear();
        if self.state == JobState::Error {
            self.state = JobState::Draft;
            self.action = None;
            self.stage = Stage::None;
            self.progress = 0.0;
            self.progress_known = false;
        }
        self.message = message.into();
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JobEdit {
    pub material_mode: Option<super::MaterialMode>,
    pub source_mode: Option<super::SourceMode>,
    pub source_tags: Option<Vec<String>>,
    pub publication_required: Option<bool>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub hashtags: Option<Vec<String>>,
    pub facts: Option<String>,
    pub cover_prompt: Option<String>,
    pub channel_id: Option<String>,
    pub google_account_id: Option<String>,
    pub visibility: Option<Visibility>,
    pub audience: Option<Audience>,
    pub rights: Option<bool>,
    pub reviewed: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Channel {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
    #[serde(default)]
    pub account_id: String,
    #[serde(default)]
    pub account_label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GoogleState {
    Connected,
    Expired,
    Disconnected,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GoogleAccount {
    pub id: String,
    pub label: String,
    pub channels: Vec<Channel>,
    pub state: GoogleState,
    pub updated_at: f64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextProvider {
    #[default]
    Local,
    Api,
    Platform,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct BrandingDraft {
    pub id: String,
    pub name: String,
    pub style: String,
    pub output_dir: String,
    pub requests: BTreeMap<String, GenerationRequest>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub platform_ai_requests: BTreeMap<String, PlatformAiReceipt>,
    pub state: String,
    pub asset: String,
    pub active_asset: String,
    pub started_at: f64,
    pub message: String,
    pub avatar_path: String,
    pub banner_path: String,
    pub banner_needs_refresh: bool,
    pub banner_safe_layout: Option<BannerSafeLayout>,
    pub banner_local_revision: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HealthPart {
    pub ok: bool,
    pub message: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiHealth {
    pub checked_at: f64,
    pub signature: Vec<String>,
    pub state: String,
    pub text: HealthPart,
    pub image: HealthPart,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastGeneration {
    pub step: String,
    pub state: String,
    #[serde(default)]
    pub code: String,
    pub at: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiagnosticCheck {
    pub name: String,
    pub ok: bool,
    pub message: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionReport {
    pub checked_at: f64,
    pub checks: Vec<DiagnosticCheck>,
    pub text_models: Vec<String>,
    pub image_models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ServiceSettings {
    #[serde(default)]
    pub local_video_dir: String,
    #[serde(default)]
    pub local_video_notice: String,
    pub output_dir: String,
    pub proxy: String,
    pub text_provider: TextProvider,
    pub text_model: String,
    pub image_model: String,
    pub ai_base_url: String,
    pub channels: Vec<Channel>,
    pub selected_channel: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_audience: Option<ChannelAudience>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_theater: Option<ChannelTheater>,
    pub google_accounts: Vec<GoogleAccount>,
    pub selected_google_account: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub google_binding_released: bool,
    pub selected_google_application: String,
    pub google_removals: Vec<String>,
    pub google_notice: String,
    pub ffmpeg_path: String,
    pub google_needs_channel: bool,
    pub channel_branding: Option<BrandingDraft>,
    pub ai_health: Option<AiHealth>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_channels: Option<super::AiChannels>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub ai_channel_status: Option<super::AiChannelsStatus>,
    pub ai_last_generation: Option<LastGeneration>,
    pub diagnostics: Option<ConnectionReport>,
    pub google_status_sync: bool,
    pub google_status_notice: String,
    pub google_status_synced_at: Option<f64>,
    pub google_status_attempted: bool,
    pub google_status_destination: String,
    pub google_status_key_fingerprint: String,
    pub publisher_installation_id: String,
    pub legacy_claim_fingerprint: String,
}
impl Default for ServiceSettings {
    fn default() -> Self {
        Self {
            local_video_dir: String::new(),
            local_video_notice: String::new(),
            output_dir: String::new(),
            proxy: String::new(),
            text_provider: TextProvider::Local,
            text_model: "gpt-6-luna".into(),
            image_model: "gpt-image-2.5-flare".into(),
            ai_base_url: "https://api.openai.com/v1".into(),
            channels: Vec::new(),
            selected_channel: String::new(),
            channel_audience: None,
            channel_theater: None,
            google_accounts: Vec::new(),
            selected_google_account: String::new(),
            google_binding_released: false,
            selected_google_application: String::new(),
            google_removals: Vec::new(),
            google_notice: "尚未连接".into(),
            ffmpeg_path: String::new(),
            google_needs_channel: false,
            channel_branding: None,
            ai_health: None,
            ai_channels: None,
            ai_channel_status: None,
            ai_last_generation: None,
            diagnostics: None,
            google_status_sync: false,
            google_status_notice: String::new(),
            google_status_synced_at: None,
            google_status_attempted: false,
            google_status_destination: String::new(),
            google_status_key_fingerprint: String::new(),
            publisher_installation_id: String::new(),
            legacy_claim_fingerprint: String::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServiceEdit {
    pub proxy: Option<String>,
    pub text_provider: Option<TextProvider>,
    pub text_model: Option<String>,
    pub image_model: Option<String>,
    pub selected_channel: Option<String>,
    pub channel_audience: Option<ChannelAudience>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub channel_theater: Option<ChannelTheater>,
    pub ai_base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_channels: Option<super::AiChannels>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleClient {
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleToken {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at: f64,
    #[serde(default)]
    pub expires_in: u64,
    #[serde(default)]
    pub scope: String,
    #[serde(default)]
    pub token_type: String,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct UploadSession {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) rejected_publish_baseline: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    pub creating: bool,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub google_account_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<String>,
}

pub fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}
pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
