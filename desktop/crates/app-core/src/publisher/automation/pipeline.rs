use super::*;

/// Frozen policy for batches explicitly started with the automatic pipeline.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationPipeline {
    pub version: u8,
    pub settings_fingerprint: String,
    pub replacements: Vec<AutomationMember>,
    pub attempts: Vec<AutomationAttempt>,
    #[serde(default)]
    pub retries: std::collections::BTreeMap<String, u8>,
    #[serde(default)]
    pub retry_not_before: std::collections::BTreeMap<String, f64>,
    #[serde(default)]
    pub check_seconds: std::collections::BTreeMap<String, f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutomationAttempt {
    pub slot: String,
    pub resource: String,
    pub job: Option<String>,
    pub code: String,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::publisher) enum FailureScope {
    SourceChallenge,
    SourceOrigin,
    Resource,
    Item,
    Temporary,
    TemporaryService,
    Environment,
    Service,
    Upload,
    ChannelAccess,
    ThumbnailPermission,
    UploadQuota,
    Membership,
    AiAccess,
}

impl FailureScope {
    pub(in crate::publisher) fn pause_reason(self) -> Option<&'static str> {
        match self {
            Self::SourceOrigin => Some("请核对来源播放凭证要求与客户端版本，恢复访问"),
            Self::SourceChallenge => Some("请在「应用设置」核对网络与代理，恢复访问"),
            Self::ChannelAccess => Some("请到「发布频道」核对绑定并恢复 Google 授权"),
            Self::ThumbnailPermission => {
                Some("请到 YouTube Studio 完成该频道手机号验证以开启自定义缩略图权限")
            }
            Self::UploadQuota => Some("请等待频道上传名额或项目配额恢复"),
            Self::Membership => Some("请到「账号与授权」核对并恢复会员授权"),
            Self::AiAccess => Some("请核对模型授权并重新检测 AI 服务"),
            _ => None,
        }
    }
}

pub(in crate::publisher) fn failure_scope(code: &str) -> FailureScope {
    match code {
        "google_disconnected"
        | "google_channel_mismatch"
        | "google_multiple_channels"
        | "google_binding_invalid"
        | "google_unconfigured"
        | "invalid_grant"
        | "google_account_missing"
        | "google_channel_missing"
        | "google_identity_mismatch"
        | "google_account_client_mismatch"
        | "google_account_client_missing"
        | "google_client_missing"
        | "google_token_invalid"
        | "google_scope_missing"
        | "google_permission" => FailureScope::ChannelAccess,
        "youtube_thumbnail_permission" => FailureScope::ThumbnailPermission,
        "uploadLimitExceeded"
        | "uploadRateLimitExceeded"
        | "rateLimitExceeded"
        | "userRateLimitExceeded"
        | "dailyLimitExceeded"
        | "quotaExceeded"
        | "automation_daily_limit" => FailureScope::UploadQuota,
        "license_inactive"
        | "youtube_membership"
        | "youtube_access_required"
        | "youtube_membership_unavailable"
        | "PRODUCT_ACCESS_REQUIRED" => FailureScope::Membership,
        "ai_health_failed" => FailureScope::AiAccess,
        "ai_pre_execution_rate_limited"
        | "model_cooldown"
        | "no_available_account"
        | "no_available_channel"
        | "AI_GATEWAY_NO_ACCOUNT"
        | "ai_health_temporary"
        | "account_network"
        | "account_timeout"
        | "network_error"
        | "step_timeout"
        | "network"
        | "timeout"
        | "AI_GATEWAY_BUSY"
        | "PUBLISHER_BILLING_UNAVAILABLE"
        | "source_image_connection_failed"
        | "source_metadata_connection_failed"
        | "source_metadata_dns_failed"
        | "download_connection_failed"
        | "download_dns_failed" => FailureScope::TemporaryService,
        "ai_local_rule_rejected"
        | "content_policy_violation"
        | "content_filter"
        | "safety_system"
        | "context_length_exceeded"
        | "string_above_max_length"
        | "publication_validation"
        | "publish_validation"
        | "text_approval_required"
        | "local_video_changed"
        | "source_cover_missing"
        | "youtube_video_pending"
        | "youtube_processing_rejected"
        | "PUBLISHER_AI_RETRY_LIMIT"
        | "PUBLISHER_RESULT_INVALID"
        | "PUBLISHER_GENERATION_FAILED"
        | "image_result_unknown"
        | "ai_request_pending"
        | "ai_timeout"
        | "ai_result_unknown"
        | "AI_GATEWAY_OUTCOME_UNKNOWN"
        | "AI_GATEWAY_REPLAY_UNAVAILABLE" => FailureScope::Item,
        "download_origin_required" | "source_metadata_origin_required" => {
            FailureScope::SourceOrigin
        }
        "source_metadata_bot_challenge" | "download_bot_challenge" | "source_recheck_failed" => {
            FailureScope::SourceChallenge
        }
        "source_metadata_region_restricted"
        | "source_metadata_content_blocked"
        | "download_content_blocked"
        | "source_metadata_source_unavailable"
        | "source_metadata_access_required"
        | "source_metadata_access_denied"
        | "source_metadata_format_unavailable"
        | "download_region_restricted"
        | "download_source_unavailable"
        | "download_access_required"
        | "download_access_denied"
        | "download_format_unavailable"
        | "source_geo_restricted"
        | "source_unavailable"
        | "source_private"
        | "source_login_required"
        | "source_no_formats"
        | "resource_not_found"
        | "resource_expired"
        | "resource_image_unavailable"
        | "resource_image"
        | "source_image_missing"
        | "source_image_size"
        | "image_invalid"
        | "image_size"
        | "resource_image_size"
        | "source_material_missing"
        | "source_metadata_changed"
        | "source_metadata_size"
        | "source_metadata_invalid"
        | "tool_output_limit"
        | "download_response_invalid"
        | "video_not_ready" => FailureScope::Resource,
        "automation_source_budget" => FailureScope::Resource,
        "source_image_rate_limited"
        | "source_image_temporary"
        | "source_image_timeout"
        | "source_metadata_connection_timeout"
        | "source_metadata_timeout"
        | "source_metadata_rate_limited"
        | "download_connection_timeout"
        | "download_rate_limited"
        | "automation_ai_decision_incomplete"
        | "automation_ai_result_invalid"
        | "source_network"
        | "source_timeout" => FailureScope::Temporary,
        "source_metadata_certificate_failed"
        | "download_certificate_failed"
        | "tool_missing"
        | "disk_full"
        | "storage_unavailable"
        | "tool_unavailable"
        | "source_tool_failed"
        | "source_proxy"
        | "source_tls" => FailureScope::Environment,
        "source_metadata_cookie_invalid"
        | "download_cookie_invalid"
        | "source_metadata_proxy_auth"
        | "download_proxy_auth" => FailureScope::Environment,
        code if code.starts_with("google_") || code.contains("upload") => FailureScope::Upload,
        _ => FailureScope::Service,
    }
}

pub(in crate::publisher) fn pipeline_settings(
    store: &crate::publisher::store::Workspace,
) -> Result<String> {
    let settings = store.settings()?;
    if !store
        .owner()
        .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
    {
        return legacy_pipeline_settings(&settings, &settings.ai_base_url);
    }
    let channels = settings.ai_channels.unwrap_or_default();
    fn custom(channel: &crate::publisher::AiChannel) -> Option<&crate::publisher::AiChannel> {
        (channel.preset != crate::publisher::AiPreset::Platform).then_some(channel)
    }
    let frozen = serde_json::to_vec(&(
        custom(&channels.text),
        custom(&channels.image),
        &settings.ffmpeg_path,
        &settings.output_dir,
    ))?;
    Ok(format!(
        "policy-v2:{}",
        crate::publisher::compatibility::digest(&frozen)
    ))
}

fn legacy_pipeline_settings(
    settings: &crate::publisher::ServiceSettings,
    base_url: &str,
) -> Result<String> {
    let existing = serde_json::to_string(&(
        base_url,
        &settings.text_model,
        &settings.image_model,
        &settings.ffmpeg_path,
        &settings.text_provider,
        &settings.output_dir,
    ))?;
    let binding = settings.ai_channels.as_ref().filter(|channels| {
        channels.text.preset != crate::publisher::AiPreset::Platform
            || channels.image.preset != crate::publisher::AiPreset::Platform
    });
    let fingerprint = if let Some(binding) = binding {
        serde_json::to_string(&(existing, binding))?
    } else {
        existing
    };
    Ok(crate::publisher::compatibility::digest(
        fingerprint.as_bytes(),
    ))
}

pub(in crate::publisher) fn pipeline_settings_match(
    store: &crate::publisher::Workspace,
    expected: &str,
) -> Result<bool> {
    if pipeline_settings(store)? == expected {
        return Ok(true);
    }
    if expected.starts_with("policy-v2:")
        || !store
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
    {
        return Ok(false);
    }
    let settings = store.settings()?;
    Ok(
        legacy_pipeline_settings(&settings, &settings.ai_base_url)? == expected
            || legacy_pipeline_settings(&settings, "")? == expected,
    )
}

impl AutomationBatch {
    pub(in crate::publisher) fn waits_for_dispatch_retry(&self, error: &Error) -> bool {
        let scope = failure_scope(&error.code);
        self.pipeline.as_ref().is_some_and(|p| p.version == 3)
            && self.manual_retry.is_none()
            && scope.pause_reason().is_none()
            && (scope == FailureScope::TemporaryService
                || (scope != FailureScope::Item
                    && matches!(error.http_status, Some(429 | 500..=599))))
    }

    pub(in crate::publisher) fn pause_for_blocker(&mut self, detail: &str, reason: &str) {
        if self.state != AutomationState::Running {
            return;
        }
        // Closing a selective retry of an ended batch must not reopen the original batch.
        if self
            .manual_retry
            .as_ref()
            .is_some_and(|retry| retry.return_state == AutomationState::Ended)
        {
            self.pause_manual_retry();
            self.message = format!("原批次保持结束。{detail} {reason}后，可在原批次重试选中项。");
        } else {
            self.manual_retry = None;
            self.state = AutomationState::Paused;
            self.message = format!(
                "本批已暂停，后续清单与已有结果已保留。{detail} {reason}后，点击“继续原批次”。"
            );
        }
    }

    pub(in crate::publisher) fn replacement_budget_exhausted(&self, slot: &str) -> bool {
        let Some(pipeline) = &self.pipeline else {
            return true;
        };
        if pipeline.version == 2 {
            return pipeline
                .attempts
                .iter()
                .filter(|attempt| attempt.slot == slot)
                .count()
                >= 2;
        }
        let Some(member) = self.members.iter().find(|member| member.id == slot) else {
            return true;
        };
        let slots: BTreeSet<_> = self
            .members
            .iter()
            .filter(|item| item.target.channel_id == member.target.channel_id)
            .map(|item| item.id.as_str())
            .collect();
        let attempts = pipeline
            .attempts
            .iter()
            .filter(|attempt| slots.contains(attempt.slot.as_str()))
            .count();
        let started = self
            .members
            .iter()
            .filter(|item| {
                slots.contains(item.id.as_str())
                    && item.lane != "resume"
                    && item.state != MemberState::Released
                    && item.job_id.is_some()
            })
            .count();
        attempts + started >= 100
            || pipeline.attempts.len() >= 1000
            || pipeline
                .check_seconds
                .get(&member.target.channel_id)
                .copied()
                .unwrap_or_default()
                >= 600.0
    }

    pub(in crate::publisher) fn validate_pipeline(&self) -> Result<()> {
        if !matches!(self.algorithm, 1 | 2) {
            return Err(invalid("选片算法来自新版本，请保留工作区并更新软件。"));
        }
        if self.algorithm == 2 {
            self.selection_config
                .as_ref()
                .ok_or_else(|| invalid("本批缺少冻结的频道选片配置。"))?
                .validate()?;
        }
        if self.selection_config.as_ref().is_some_and(|config| {
            config
                .channels
                .iter()
                .any(|channel| channel.theater != self.theater)
        }) {
            return Err(invalid("冻结的频道剧场与批次不一致。"));
        }
        for member in self.members.iter().chain(
            self.pipeline
                .iter()
                .flat_map(|pipeline| &pipeline.replacements),
        ) {
            if member.target.theater != self.theater
                || member.resource.theater != self.theater
                || member
                    .publication
                    .as_ref()
                    .is_some_and(|d| d.input.theater != self.theater)
            {
                return Err(invalid("批次的频道、资源或文案剧场不一致。"));
            }
            if let Some(selection) = &member.selection {
                selection.validate()?;
                if let Some(listed) = selection
                    .catalog_published_at
                    .as_ref()
                    .or(selection.first_ingested_at.as_ref())
                {
                    let listed = timestamp(listed)?;
                    if listed > self.created_at {
                        return Err(invalid("本批选片的上架或入库时间晚于批次创建时间。"));
                    }
                }
                let lane = if selection.policy.hot_at(u64::from(selection.phase)) {
                    "hot"
                } else {
                    "fresh"
                };
                if self.algorithm != 2 || member.lane != lane {
                    return Err(invalid("本批选片名额与冻结的比例记录不一致。"));
                }
                let config = self
                    .selection_config
                    .as_ref()
                    .ok_or_else(|| invalid("本批缺少冻结的选片配置。"))?;
                let channel = config
                    .channels
                    .iter()
                    .find(|channel| {
                        channel.channel_id == member.target.channel_id
                            && channel.account_id == member.target.account_id
                    })
                    .ok_or_else(|| invalid("选片记录不属于本批的授权频道。"))?;
                if config.selection_for(channel) != selection.policy
                    || selection.inherited != channel.selection_override.is_none()
                {
                    return Err(invalid("选片证据与本批生效规则不一致。"));
                }
            } else if self.algorithm == 2 && member.lane != "resume" {
                return Err(invalid("本批缺少冻结的选片规则，请保留工作区后核对。"));
            }
        }
        let Some(pipeline) = &self.pipeline else {
            return Ok(());
        };
        if !matches!(pipeline.version, 2 | 3)
            || pipeline.replacements.len() > 500
            || pipeline.attempts.len() > 1000
            || (pipeline.version == 2 && pipeline.retries.values().any(|count| *count > 2))
            || pipeline
                .retry_not_before
                .values()
                .any(|deadline| !deadline.is_finite() || *deadline < 0.0)
            || pipeline
                .check_seconds
                .values()
                .any(|seconds| !seconds.is_finite() || *seconds < 0.0)
            || pipeline
                .attempts
                .iter()
                .any(|attempt| !self.members.iter().any(|member| member.id == attempt.slot))
            || (pipeline.version == 2
                && self.members.iter().any(|member| {
                    pipeline
                        .attempts
                        .iter()
                        .filter(|attempt| attempt.slot == member.id)
                        .count()
                        > 2
                }))
        {
            return Err(invalid(
                "工作区自动流程记录无效或来自新版本，请保留数据并更新软件。",
            ));
        }
        Ok(())
    }
}

impl AutomationMember {
    // Discovery and runtime replacement preserve the slot's original cursor phase.
    pub(in crate::publisher) fn adopt_selection(
        &mut self,
        candidate: &Self,
        version: u8,
    ) -> Result<()> {
        let mixed = version == 3
            && self
                .selection
                .as_ref()
                .is_some_and(|selection| (1..100).contains(&selection.policy.hot_percent));
        if self.target != candidate.target || (self.lane != candidate.lane && !mixed) {
            return Err(invalid("替补不符合原名额的频道和选取范围。"));
        }
        match (&mut self.selection, &candidate.selection) {
            (Some(frozen), Some(replacement)) if frozen.policy == replacement.policy => {
                frozen.duration_seconds = replacement.duration_seconds;
                frozen.catalog_published_at = replacement.catalog_published_at.clone();
                frozen.first_ingested_at = replacement.first_ingested_at.clone();
                frozen.source_lane = replacement.source_lane.clone();
                frozen.validate()?;
            }
            (None, None) => {}
            _ => return Err(invalid("替补的选片规则已变化，请保留原批次并重新核对。")),
        }
        Ok(())
    }

    pub(in crate::publisher) fn replacement_input(
        &self,
        candidate: &Self,
    ) -> Result<(
        &crate::publisher::publication::PublicationDraft,
        crate::publisher::publication::PublicationInput,
    )> {
        let previous = self
            .publication
            .as_ref()
            .ok_or_else(|| invalid("原文案配置缺失。"))?;
        let mut input = previous.input.clone();
        input.source_id = candidate.resource.id.clone();
        input.title = candidate.resource.title.clone();
        input.facts = candidate.resource.description.clone();
        input.source_metadata = None;
        input.genre = candidate.publication_genre.clone();
        Ok((previous, input))
    }
}

impl AutomationBatch {
    // A batch-wide ceiling survives resume/restart without extending the saved schema.
    pub(in crate::publisher) fn challenge_skip_allowed(&self) -> bool {
        self.state == AutomationState::Paused
            && self.manual_retry.is_none()
            && self.pipeline.as_ref().is_some_and(|p| {
                p.version == 3
                    && p.attempts.len() < 1000
                    && p.attempts
                        .iter()
                        .filter(|a| failure_scope(&a.code) == FailureScope::SourceChallenge)
                        .count()
                        < 2
            })
    }
}

impl AutomationMember {
    pub(in crate::publisher) fn skippable_source(
        &self,
        job: &crate::publisher::Job,
        pinned: bool,
    ) -> Result<bool> {
        Ok(self.state == MemberState::Attention
            && self.lane != "resume"
            && self.upload_recovery.is_none()
            && self.job_id.as_deref() == Some(&job.id)
            && job.automation_member.as_deref() == Some(&self.id)
            && self.resource.theater == job.theater
            && job
                .resource
                .as_ref()
                .is_some_and(|r| r.id == self.resource.id)
            && job.channel_id == self.target.channel_id
            && job.google_account_id == self.target.account_id
            && !job.archived
            && job.state == crate::publisher::JobState::Error
            && job.pending_source_recheck()
            && (matches!(
                job.error_code.as_str(),
                "source_metadata_bot_challenge" | "download_bot_challenge"
            ) || (pinned && job.error_code == "source_recheck_failed"))
            && !job.source_download_mismatch
            && job.cover_path.is_empty()
            && job.youtube_id.is_empty()
            && job.video_path.is_empty()
            && !job.reviewed
            && self.job_fingerprint.as_deref() == Some(&job_fingerprint(job)?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn global_failures_do_not_consume_resource_replacements() {
        for code in [
            "tool_output_limit",
            "source_metadata_size",
            "source_metadata_invalid",
            "download_response_invalid",
            "source_image_missing",
        ] {
            assert_eq!(failure_scope(code), FailureScope::Resource, "{code}");
        }
        for code in ["download_path_invalid", "frame_unavailable"] {
            assert_ne!(failure_scope(code), FailureScope::Resource, "{code}");
        }
        assert_eq!(
            failure_scope("source_geo_restricted"),
            FailureScope::Resource
        );
        for code in [
            "ai_result_unknown",
            "ai_request_pending",
            "image_result_unknown",
            "ai_timeout",
        ] {
            assert_eq!(failure_scope(code), FailureScope::Item);
        }
        assert_eq!(failure_scope("timeout"), FailureScope::TemporaryService);
        assert_eq!(failure_scope("disk_full"), FailureScope::Environment);
        assert_eq!(failure_scope("source_network"), FailureScope::Temporary);
        assert_eq!(
            failure_scope("network_error"),
            FailureScope::TemporaryService
        );
        assert_eq!(
            failure_scope("step_timeout"),
            FailureScope::TemporaryService
        );
        assert_eq!(failure_scope("ai_key_missing"), FailureScope::Service);
        for code in [
            "google_disconnected",
            "google_channel_mismatch",
            "google_multiple_channels",
            "google_binding_invalid",
            "google_unconfigured",
            "invalid_grant",
            "google_permission",
        ] {
            assert_eq!(failure_scope(code), FailureScope::ChannelAccess, "{code}");
        }
        for code in [
            "uploadLimitExceeded",
            "quotaExceeded",
            "dailyLimitExceeded",
            "automation_daily_limit",
        ] {
            assert_eq!(failure_scope(code), FailureScope::UploadQuota, "{code}");
        }
    }
}
