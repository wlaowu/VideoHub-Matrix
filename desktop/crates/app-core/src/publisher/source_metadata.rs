use super::{Error, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
mod keywords;
pub use keywords::SourceKeywordPlan;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceMode {
    #[default]
    ChannelRules,
    SourceWithChannel,
    SourceOriginal,
}
impl SourceMode {
    pub(crate) fn is_channel_rules(&self) -> bool {
        *self == Self::ChannelRules
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceMetadata {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity: Option<SourceIdentity>,
    pub source_id: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub thumbnail: Option<String>,
    pub tags: Option<Vec<String>>,
    pub channel: Option<String>,
    pub channel_url: Option<String>,
    pub fetched_at: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceIdentity {
    pub channel_id: Option<String>,
    pub uploader: Option<String>,
    pub uploader_id: Option<String>,
    pub uploader_url: Option<String>,
}
impl SourceMetadata {
    pub fn validate(&self, source: &str) -> Result<()> {
        if self.source_id != super::video_id(source)?
            || !self.fetched_at.is_finite()
            || self
                .title
                .as_ref()
                .is_some_and(|v| v.chars().count() > 20000)
            || self
                .description
                .as_ref()
                .is_some_and(|v| v.chars().count() > 20000)
            || self.thumbnail.as_ref().is_some_and(|v| v.len() > 8192)
            || self
                .channel
                .as_ref()
                .is_some_and(|v| v.chars().count() > 500)
            || self.channel_url.as_ref().is_some_and(|v| v.len() > 8192)
            || self.identity.as_ref().is_some_and(|identity| {
                [
                    &identity.channel_id,
                    &identity.uploader,
                    &identity.uploader_id,
                    &identity.uploader_url,
                ]
                .into_iter()
                .flatten()
                .any(|value| value.len() > 8192 || value.contains('\0'))
            })
            || self.tags.as_ref().is_some_and(|tags| {
                tags.len() > 1000 || tags.iter().any(|tag| tag.chars().count() > 1000)
            })
        {
            return Err(Error::business(
                "source_metadata_invalid",
                "原视频资料身份或内容无效，请重新读取。",
            ));
        }
        Ok(())
    }
    pub(crate) fn matches_downloaded(&self, other: &Self) -> bool {
        self.source_id == other.source_id
            && self.identity == other.identity
            && self.title == other.title
            && self.description == other.description
            && self.tags == other.tags
            && self.channel == other.channel
            && self.channel_url == other.channel_url
            && (self.thumbnail == other.thumbnail
                || (self.is_own_youtube_thumbnail() && other.is_own_youtube_thumbnail()))
    }

    fn is_own_youtube_thumbnail(&self) -> bool {
        self.thumbnail
            .as_deref()
            .filter(|thumbnail| {
                // The URL parser removes an explicit default port and empty userinfo.
                thumbnail.split_once("://").is_some_and(|(_, rest)| {
                    !rest
                        .split(['/', '?', '#'])
                        .next()
                        .unwrap_or_default()
                        .contains([':', '@'])
                })
            })
            .and_then(|thumbnail| url::Url::parse(thumbnail).ok())
            .is_some_and(|url| {
                if url.scheme() != "https"
                    || !url.username().is_empty()
                    || url.password().is_some()
                    || url.port().is_some()
                    || !super::youtube_thumbnail_host(url.host_str())
                    || matches!(
                        url.host_str(),
                        Some("yt3.ggpht.com" | "yt3.googleusercontent.com")
                    )
                {
                    return false;
                }
                let mut path = url.path().split('/').skip(1);
                matches!(path.next(), Some("vi" | "vi_webp"))
                    && path.next() == Some(self.source_id.as_str())
                    && path.next().is_some_and(|file| !file.is_empty())
                    && path.next().is_none()
            })
    }

    pub(crate) fn fingerprint(&self) -> Result<String> {
        if let Some(identity) = &self.identity {
            let mut legacy = self.clone();
            legacy.identity = None;
            return Ok(format!(
                "{:x}",
                Sha256::digest(serde_json::to_vec(&(2, legacy.fingerprint()?, identity))?)
            ));
        }
        // Read time is diagnostic information, not part of the approved publication content.
        Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                &self.source_id,
                &self.title,
                &self.description,
                &self.thumbnail,
                &self.tags,
                &self.channel,
                &self.channel_url,
            ))?)
        ))
    }
    pub(crate) fn keywords(&self) -> Vec<String> {
        let mut result = Vec::<String>::new();
        for tag in self.tags.iter().flatten() {
            let tag = tag.trim();
            if !tag.is_empty()
                && !tag.to_lowercase().starts_with("videobuddy-source-")
                && !result
                    .iter()
                    .any(|value| value.to_lowercase() == tag.to_lowercase())
            {
                result.push(tag.into());
            }
        }
        result
    }
}

pub(crate) fn validate_keywords(tags: &[String], source: &str) -> Result<()> {
    if keywords::upload_length(tags, source) > keywords::KEYWORD_LIMIT
        || tags
            .iter()
            .any(|tag| tag.trim().to_lowercase().starts_with("videobuddy-source-"))
        || tags
            .iter()
            .any(|tag| tag.trim().is_empty() || tag.contains(['\0', '\r', '\n']))
    {
        return Err(Error::business(
            "source_tags_limit",
            "原视频后台关键词超过上传限制或含无效内容，请在任务详情调整。",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downloaded_metadata_ignores_only_own_official_thumbnail_churn() {
        let expected = SourceMetadata {
            identity: None,
            source_id: "AAAAAAAAAAA".into(),
            title: Some("original title".into()),
            description: Some("original description".into()),
            thumbnail: Some(
                "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg?sqp=one&rs=two".into(),
            ),
            tags: Some(vec!["original".into()]),
            channel: Some("original channel".into()),
            channel_url: Some("https://www.youtube.com/channel/one".into()),
            fetched_at: 1.0,
        };
        let mut downloaded = expected.clone();
        downloaded.thumbnail = Some(
            "https://i9.ytimg.com/vi_webp/AAAAAAAAAAA/maxresdefault.webp?sqp=three&rs=four".into(),
        );
        downloaded.fetched_at = 2.0;
        assert!(expected.matches_downloaded(&downloaded));
        assert_ne!(
            expected.fingerprint().unwrap(),
            downloaded.fingerprint().unwrap()
        );

        for thumbnail in [
            "https://img.example/a.jpg",
            "https://i.ytimg.com/vi/BBBBBBBBBBB/hqdefault.jpg",
            "https://yt3.ggpht.com/vi/AAAAAAAAAAA/hqdefault.jpg",
            "https://yt3.googleusercontent.com/vi/AAAAAAAAAAA/hqdefault.jpg",
            "http://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg",
            "https://user@i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg",
            "https://i.ytimg.com:443/vi/AAAAAAAAAAA/hqdefault.jpg",
            "https://i.ytimg.com/vi/AAAAAAAAAAA/",
        ] {
            let mut changed = downloaded.clone();
            changed.thumbnail = Some(thumbnail.into());
            assert!(!expected.matches_downloaded(&changed), "{thumbnail}");
        }
        let mut changed = downloaded.clone();
        changed.title = None;
        assert!(!expected.matches_downloaded(&changed));
        let mut changed = downloaded.clone();
        changed.description = None;
        assert!(!expected.matches_downloaded(&changed));
        let mut changed = downloaded.clone();
        changed.channel = None;
        assert!(!expected.matches_downloaded(&changed));
        let mut changed = downloaded.clone();
        changed.tags = None;
        assert!(!expected.matches_downloaded(&changed));
        let mut changed = downloaded.clone();
        changed.channel_url = None;
        assert!(!expected.matches_downloaded(&changed));
        let mut changed = downloaded;
        changed.identity = Some(SourceIdentity {
            channel_id: Some("changed".into()),
            uploader: None,
            uploader_id: None,
            uploader_url: None,
        });
        assert!(!expected.matches_downloaded(&changed));
        let mut external = expected.clone();
        external.thumbnail = Some("https://img.example/a.jpg".into());
        let mut changed = external.clone();
        changed.thumbnail = Some("https://img.example/b.jpg".into());
        assert!(!external.matches_downloaded(&changed));
    }
}
