use super::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Records the user's approval of a complete original-source publication workflow.
/// The content itself is frozen separately when the original metadata is read.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OriginalPublication {
    pub(super) request: String,
    pub(super) settings_fingerprint: String,
}
impl OriginalPublication {
    // New tasks use unified cleanup. This constructor only builds historical recovery fixtures.
    #[cfg(test)]
    pub(crate) fn approve(job: &Job, request: String) -> Result<Self> {
        if uuid::Uuid::parse_str(&request).is_err()
            || job.source_mode != Some(SourceMode::SourceOriginal)
            || job.resource.is_none()
            || !job.rights
            || job.channel_id.is_empty()
            || job.google_account_id.is_empty()
            || job.audience == Audience::Unknown
        {
            return Err(Error::business(
                "publish_validation",
                "请确认目标频道、受众和内容授权后开始发布。",
            ));
        }
        Ok(Self {
            request,
            settings_fingerprint: Self::fingerprint(job)?,
        })
    }
    pub(crate) fn validate(&self, job: &Job) -> Result<()> {
        if job.source_mode != Some(SourceMode::SourceOriginal)
            || !job.rights
            || self.settings_fingerprint != Self::fingerprint(job)?
        {
            return Err(Error::business(
                "original_publication_changed",
                "本次发布设置已变化，请重新检查并确认上传。",
            ));
        }
        Ok(())
    }
    fn fingerprint(job: &Job) -> Result<String> {
        Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                &job.source_url,
                job.resource.as_ref().map(|source| &source.id),
                job.source_mode,
                &job.channel_id,
                &job.google_account_id,
                job.visibility,
                job.audience,
                job.rights,
            ))?)
        ))
    }
}
