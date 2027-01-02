//! Sampling is local. A result is evidence only, never authority to turn
//! Matrix screening into PASSED. PowerTokens transport is owned separately.
use super::*;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub work_id: String,
    pub title: Option<String>,
    pub published_at: Option<String>,
    pub duration_ms: Option<i32>,
    pub episode: Option<i32>,
    pub mix_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggest_words: Option<Vec<String>>,
    #[serde(flatten)]
    pub details: std::collections::BTreeMap<String, Value>,
}

pub fn assessment_sample(input: impl IntoIterator<Item = Sample>) -> Vec<Sample> {
    let mut ids = HashSet::new();
    let mut samples: Vec<_> = input
        .into_iter()
        .filter(|s| ids.insert(s.work_id.clone()))
        .collect();
    samples.sort_by(|a, b| {
        b.published_at
            .cmp(&a.published_at)
            .then_with(|| a.work_id.cmp(&b.work_id))
    });
    samples.truncate(20);
    samples
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Screening {
    pub genre: String,
    pub rationale: String,
    pub supporting: Vec<String>,
    pub drama_count: u8,
    pub continuity: Option<bool>,
    pub uncertain: Vec<String>,
    pub priority: String,
}

impl Ledger {
    pub(super) fn require_owner(&self, uid: &str, assignment: &str) -> io::Result<()> {
        let ready:bool=self.db.query_row("SELECT EXISTS(SELECT 1 FROM assignments WHERE id=? AND creator=? AND platform='douyin' AND ready=1)",params![assignment,uid],|r|r.get(0)).map_err(storage)?;
        ready.then_some(()).ok_or_else(invalid)
    }
    /// Only include works re-established for this assignment by confirmed
    /// pages (including REUSE). Preserve the first canonical projection.
    pub fn history(
        &self,
        uid: &str,
        assignment: &str,
        offset: u32,
    ) -> io::Result<(u32, Vec<Sample>)> {
        self.require_owner(uid, assignment)?;
        let mut stmt=self.db.prepare("SELECT count(*) OVER(),w.item FROM catalog_works w
          WHERE w.creator=?1 AND w.work_id IN (SELECT json_extract(item.value,'$.workId') FROM jobs j,json_each(j.page,'$.items') AS item
          WHERE j.page IS NOT NULL AND j.evidence=0 AND json_extract(j.intent,'$.endpoint')='mock.catalog.page'
           AND json_extract(j.intent,'$.assignmentId')=?2 AND json_extract(j.intent,'$.params.creatorUid')=?1)
          ORDER BY json_extract(w.item,'$.publishedAt') DESC,w.work_id LIMIT 20 OFFSET ?3").map_err(storage)?;
        let mut rows = stmt
            .query(params![uid, assignment, offset])
            .map_err(storage)?;
        let mut items = vec![];
        let mut count = 0;
        while let Some(row) = rows.next().map_err(storage)? {
            count = row.get(0).map_err(storage)?;
            let row: Value = serde_json::from_str(&row.get::<_, String>(1).map_err(storage)?)?;
            if !super::super::valid_catalog_item(&row, true) {
                return Err(invalid());
            }
            items.push(serde_json::from_value(row)?);
        }
        if items.is_empty() && offset > 0 {
            return Err(invalid());
        }
        Ok((count, items))
    }
    pub fn assessment(
        &self,
        uid: &str,
        assignment: &str,
        config: &str,
        items: Vec<Sample>,
        record: Option<&Screening>,
    ) -> io::Result<Option<Screening>> {
        self.require_owner(uid, assignment)?;
        if !valid_id(config) || items.is_empty() {
            return Err(invalid());
        }
        let samples = assessment_sample(items);
        let digest = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&json!([
                uid, assignment, config, samples
            ]))?)
        );
        if let Some(result) = record {
            let valid_text = |s: &str| !s.trim().is_empty() && s.len() <= 2048 && !s.contains('\0');
            let mut ids = HashSet::new();
            if !valid_text(&result.genre)
                || !valid_text(&result.rationale)
                || result.supporting.is_empty()
                || result
                    .supporting
                    .iter()
                    .any(|w| !ids.insert(w) || !samples.iter().any(|s| s.work_id == *w))
                || result.uncertain.len() > 20
                || result.uncertain.iter().any(|s| !valid_text(s))
                || (result.continuity.is_none() && result.uncertain.is_empty())
                || usize::from(result.drama_count) > samples.len()
                || !matches!(
                    result.priority.as_str(),
                    "HIGH" | "NORMAL" | "LOW" | "PENDING"
                )
            {
                return Err(invalid());
            }
            self.db
                .execute(
                    "INSERT INTO screening_results VALUES(?,?) ON CONFLICT(digest) DO NOTHING",
                    params![digest, json!(result).to_string()],
                )
                .map_err(storage)?;
        }
        let raw: Option<String> = self
            .db
            .query_row(
                "SELECT decision FROM screening_results WHERE digest=?",
                [digest],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)?;
        raw.map(|s| serde_json::from_str(&s).map_err(|_| invalid()))
            .transpose()
    }
}
