use super::super::{Audience, Error, Job, Result};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PublishTarget {
    Content,
    Publish,
    Account,
    Recovery,
}
#[derive(Debug, Serialize)]
pub struct PublishBlocker {
    pub code: String,
    pub message: String,
    pub target: PublishTarget,
}
#[derive(Debug, Serialize)]
pub struct PublishPreflight {
    pub ready: bool,
    pub blocker: Option<PublishBlocker>,
}
impl PublishPreflight {
    pub(crate) fn blocked(error: Error, target: PublishTarget) -> Result<Self> {
        if error.diagnostic.is_some() {
            return Err(error);
        }
        Ok(Self {
            ready: false,
            blocker: Some(PublishBlocker {
                code: error.code,
                message: error.message,
                target,
            }),
        })
    }
}
struct Failure {
    error: Box<Error>,
    target: PublishTarget,
}
impl Failure {
    fn content(error: Error) -> Self {
        Self {
            error: Box::new(error),
            target: PublishTarget::Content,
        }
    }
    fn settings(message: &str) -> Self {
        Self {
            error: Box::new(Error::business("publish_validation", message)),
            target: PublishTarget::Publish,
        }
    }
}
impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        Self::content(error)
    }
}
impl From<std::io::Error> for Failure {
    fn from(error: std::io::Error) -> Self {
        Self::content(error.into())
    }
}

pub(crate) fn text_approval_valid(job: &Job) -> Result<bool> {
    Ok(job.text_policy.is_none()
        || job.cleanup_approval.as_deref()
            == Some(&super::super::publication::cleanup::job_fingerprint(job)?))
}
pub fn validate_publish(job: &Job) -> Result<()> {
    check_publish(job).map_err(|failure| *failure.error)
}
pub(crate) fn preflight(job: &Job) -> Result<PublishPreflight> {
    match check_publish(job) {
        Ok(()) => Ok(PublishPreflight {
            ready: true,
            blocker: None,
        }),
        Err(failure) => PublishPreflight::blocked(*failure.error, failure.target),
    }
}

pub(in crate::publisher) fn require_settled_generation(
    job: &Job,
    draft: Option<&crate::publisher::publication::PublicationDraft>,
    text_pending: bool,
) -> Result<()> {
    use crate::publisher::{PlatformRequestState, RequestState, publication::PublicationState};
    let pending = |request: &crate::publisher::GenerationRequest| {
        matches!(
            request.state,
            RequestState::Pending | RequestState::Received
        )
    };
    if text_pending
        || job.ai_requests.values().any(pending)
        || job.platform_ai_requests.values().any(|receipt| {
            matches!(
                receipt.state,
                PlatformRequestState::Prepared
                    | PlatformRequestState::Queued
                    | PlatformRequestState::Running
                    | PlatformRequestState::Unknown
            )
        })
        || draft.is_some_and(|d| {
            matches!(
                d.state,
                PublicationState::Generating | PublicationState::Unknown
            ) || d.cover_request.as_ref().is_some_and(pending)
        })
    {
        return Err(Error::business(
            "ai_request_pending",
            "原生成请求尚未核对，请先恢复或核对结果。",
        ));
    }
    Ok(())
}

/// Project the effect of an explicit final confirmation onto a detached job. Callers
/// persist this copy only when the entire guarded selection can be enqueued.
pub(in crate::publisher) fn project_confirmation(
    job: &mut Job,
    draft: Option<&crate::publisher::publication::PublicationDraft>,
    text_pending: bool,
    upload_locked: bool,
) -> Result<()> {
    use crate::publisher::publication::*;
    require_settled_generation(job, draft, text_pending)?;
    if job.audience == Audience::Unknown {
        return Err(Error::business(
            "audience_required",
            "请先明确采用当前发布频道的儿童内容设置。",
        ));
    }
    if job.text_policy.is_some() {
        let review = || {
            Error::business(
                "text_approval_required",
                "请先到「内容与封面」核对并确认采用当前文字。",
            )
        };
        let d = draft.ok_or_else(review)?;
        if d.state != PublicationState::Ready
            || job.text_policy != d.input.text_policy
            || d.input.channel_id != job.channel_id
            || job
                .publication
                .as_ref()
                .is_none_or(|binding| binding.revision != d.revision)
            || d.content.title != job.title
            || d.content.body != job.description
            || d.content.hashtags != job.hashtags
            || d.content.keywords != job.source_tags
        {
            return Err(review());
        }
        let needs_manual_review = d.description_state == Some(DescriptionState::Manual)
            || d.cleanup.as_ref().is_some_and(|report| report.needs_review);
        if needs_manual_review
            && d.cleanup_reviewed.as_deref() != Some(&cleanup::review_fingerprint(d)?)
        {
            return Err(review());
        }
        if !text_approval_valid(job)? {
            if upload_locked || needs_manual_review {
                return Err(review());
            }
            job.cleanup_approval = Some(cleanup::job_fingerprint(job)?);
        }
    }
    if !upload_locked {
        job.rights = true;
        job.reviewed = true;
    }
    validate_publish(job)
}

fn check_publish(job: &Job) -> std::result::Result<(), Failure> {
    if (job.text_policy.is_some() || !job.source_mode.unwrap_or_default().is_channel_rules())
        && job.source_download_mismatch
    {
        return Err(Failure::content(Error::business(
            "source_metadata_changed",
            "下载资料尚未重新核对，请显式重新读取原资料并检查后上传。",
        )));
    }
    super::super::source_metadata::validate_keywords(&job.source_tags, &job.source_url)?;
    let fail = |m| Err(Failure::content(Error::business("publish_validation", m)));
    let settings = |m| Err(Failure::settings(m));
    if !text_approval_valid(job)? {
        if job.reviewed {
            return Err(Failure {
                target: PublishTarget::Publish,
                error: Box::new(Error::business(
                    "review_required",
                    "文案尚未确认。请先取消勾选「已检查，可上传」，再到「内容与封面」准备素材。",
                )),
            });
        }
        let message = if job.material_mode == Some(super::super::MaterialMode::ReuseSource) {
            "发布文案尚未确认。请在「内容与封面」选择「直接采用原素材」，或完成 AI 检查。"
        } else {
            "发布文案尚未确认。请在「内容与封面」生成素材，或确认采用已编辑的成品。"
        };
        return Err(Failure::content(Error::business(
            "text_approval_required",
            message,
        )));
    }
    if !job.rights {
        return Err(Failure {
            target: PublishTarget::Publish,
            error: Box::new(Error::business(
                "rights_required",
                "请在「发布设置」确认你已获得内容发布授权。",
            )),
        });
    }
    if !job.reviewed {
        return Err(Failure {
            target: PublishTarget::Publish,
            error: Box::new(Error::business(
                "review_required",
                "请核对标题、简介与封面，再在「发布设置」勾选「已检查，可上传」。",
            )),
        });
    }
    if job.channel_id.is_empty() {
        return settings("请选择目标频道。");
    }
    if job.title.trim().is_empty()
        || job.title.chars().count() > 100
        || job.title.contains(['<', '>'])
    {
        return fail("标题不能为空，最多 100 字，不能包含尖括号。");
    }
    super::super::publication::validate_content(&super::super::publication::job_content(job))?;
    if job.publication_required
        && (job
            .publication
            .as_ref()
            .is_none_or(|p| p.channel_id != job.channel_id))
    {
        return fail("请先应用目标频道的发布文案并核对。");
    }
    if job.description.len() > 5000 {
        return fail("简介超过 YouTube 长度限制。");
    }
    if job.audience == Audience::Unknown {
        return settings("请设置可见性和儿童内容选项。");
    }
    if !job.youtube_id.is_empty() && !job.has_remote_video() {
        return Err(Failure {
            target: PublishTarget::Recovery,
            error: Box::new(Error::business(
                "upload_recovery_required",
                "原上传的视频编号无效，请先核对上传结果。",
            )),
        });
    }
    if job.remote_publish_only() {
        return Ok(());
    }
    if !job.has_remote_video() {
        if !Path::new(&job.video_path).is_file() {
            return fail("本地视频尚未就绪或文件不可用，请先完成下载或重新选择视频后上传。");
        }
        if std::fs::metadata(&job.video_path)?.len() == 0 {
            return fail("本地视频文件为空，请补齐完整视频后上传。");
        }
    }
    if !Path::new(&job.cover_path).is_file() || std::fs::metadata(&job.cover_path)?.len() == 0 {
        return fail("发布封面尚未就绪或文件不可用，请先导入或生成封面后上传。");
    }
    if std::fs::metadata(&job.cover_path)?.len() > 2 * 1024 * 1024 {
        return fail("上传封面必须不超过 2 MB，请选择较小的图片。");
    }
    Ok(())
}

#[cfg(test)]
mod tests;
