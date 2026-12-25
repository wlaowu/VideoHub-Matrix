use super::*;
use std::collections::HashSet;
#[cfg(test)]
mod tests;

pub(crate) const KEYWORD_LIMIT: usize = 500;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum KeywordRemovalReason {
    Empty,
    Duplicate,
    Invalid,
    Reserved,
    Limit,
}
#[derive(Clone, Debug, Serialize)]
pub struct KeywordRemoval {
    pub keyword: String,
    pub reason: KeywordRemovalReason,
}
#[derive(Clone, Debug, Serialize)]
pub struct SourceKeywordPlan {
    pub fingerprint: String,
    pub original_count: usize,
    pub original_length: usize,
    pub upload_length: usize,
    pub limit: usize,
    pub kept: Vec<String>,
    pub removed: Vec<KeywordRemoval>,
    #[serde(skip)]
    pub(crate) approval: String,
}

pub(crate) fn upload_length(tags: &[String], source: &str) -> usize {
    let marker = super::super::video_id(source)
        .ok()
        .map(|id| format!("videobuddy-source-{id}"));
    let count = tags.len() + usize::from(marker.is_some());
    tags.iter()
        .chain(marker.iter())
        .map(|tag| tag.chars().count() + usize::from(tag.contains(' ')) * 2)
        .sum::<usize>()
        + count.saturating_sub(1)
}

impl SourceMetadata {
    pub(crate) fn keyword_plan(&self, channel: &str, guard: &str) -> Result<SourceKeywordPlan> {
        let source = format!("https://youtube.com/watch?v={}", self.source_id);
        self.validate(&source)?;
        let mut kept = Vec::new();
        let mut removed = Vec::new();
        let mut seen = HashSet::new();
        for raw in self.tags.iter().flatten() {
            let keyword = raw.trim();
            let lower = keyword.to_lowercase();
            let reason = if keyword.is_empty() {
                Some(KeywordRemovalReason::Empty)
            } else if keyword.contains(['\0', '\r', '\n']) {
                Some(KeywordRemovalReason::Invalid)
            } else if lower.starts_with("videobuddy-source-") {
                Some(KeywordRemovalReason::Reserved)
            } else if !seen.insert(lower) {
                Some(KeywordRemovalReason::Duplicate)
            } else {
                kept.push(keyword.to_string());
                if upload_length(&kept, &source) > KEYWORD_LIMIT {
                    kept.pop();
                    Some(KeywordRemovalReason::Limit)
                } else {
                    None
                }
            };
            if let Some(reason) = reason {
                removed.push(KeywordRemoval {
                    keyword: raw.clone(),
                    reason,
                });
            }
        }
        validate_keywords(&kept, &source)?;
        // Only this deterministic result is approved; raw source data stays intact.
        let approval = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                "source-keywords-v1",
                self.fingerprint()?,
                channel,
                &kept,
                KEYWORD_LIMIT,
            ))?)
        );
        let fingerprint = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(&approval, guard))?)
        );
        Ok(SourceKeywordPlan {
            fingerprint,
            original_count: self.tags.as_ref().map_or(0, Vec::len),
            original_length: upload_length(&self.keywords(), &source),
            upload_length: upload_length(&kept, &source),
            limit: KEYWORD_LIMIT,
            kept,
            removed,
            approval,
        })
    }

    pub(crate) fn publication_keywords(
        &self,
        channel: &str,
        approval: Option<&str>,
    ) -> Result<Vec<String>> {
        let Some(approval) = approval else {
            return Ok(self.keywords());
        };
        let plan = self.keyword_plan(channel, "")?;
        if plan.approval != approval {
            return Err(Error::business(
                "source_keywords_changed",
                "原资料或目标频道已变化，请重新预览关键词整理结果。",
            ));
        }
        Ok(plan.kept)
    }
}
