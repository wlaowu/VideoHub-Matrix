//! Native source boundaries. No independent network/authorization route.
use super::*;
use std::collections::BTreeSet;

/// Local eligibility only. The bools must come from a confirmed service
/// outage and a final no-send or no-charge disposition. There is no such
/// paired Matrix proof in v1, so never wire this to a generic HTTP failure.
pub fn web_first_page(
    intent: &Intent,
    service_outage: bool,
    settled_without_charge: bool,
) -> Option<Value> {
    if !service_outage
        || !settled_without_charge
        || intent.endpoint != CATALOG
        || !matches!(&intent.position,Position::App{cursor} if cursor=="0")
    {
        return None;
    }
    let sec = intent.params["secUserId"]
        .as_str()
        .filter(|s| valid_id(s))?;
    Some(json!({"sec_user_id":sec,"max_cursor":"0","count":20,"filter_type":0}))
}
#[derive(Serialize)]
pub struct Supplements {
    pub mixes: Vec<String>,
    pub standalone: usize,
}
/// Keep ordinary mix candidates separate from the native App page position.
pub fn supplements(rows: &[Sample]) -> Supplements {
    let mut mixes = BTreeSet::new();
    let mut ids = BTreeSet::new();
    let mut standalone = 0;
    for row in rows {
        if !ids.insert(&row.work_id) {
            continue;
        }
        match &row.mix_id {
            Some(id) if super::super::page::decimal(id) && id.bytes().any(|b| b != b'0') => {
                mixes.insert(id.clone());
            }
            _ => standalone += 1,
        }
    }
    Supplements {
        mixes: mixes.into_iter().collect(),
        standalone,
    }
}
impl Ledger {
    pub fn classification_counts(&self, uid: &str, assignment: &str) -> io::Result<Value> {
        self.require_owner(uid, assignment)?;
        let (excluded,review,unknown):(u32,u32,u32)=self.db.query_row("SELECT
           count(DISTINCT CASE WHEN json_extract(item.value,'$.kind')='PLATFORM' THEN json_extract(item.value,'$.workId') END),
           count(DISTINCT CASE WHEN json_extract(item.value,'$.kind')='REVIEW' THEN json_extract(item.value,'$.workId') END),
           count(DISTINCT CASE WHEN json_extract(item.value,'$.kind')='UNVERIFIED' THEN json_extract(item.value,'$.workId') END)
           FROM jobs j JOIN executions e ON e.job=j.id JOIN source_clues c ON c.execution=e.id,json_each(c.details,'$.types') item
           WHERE j.page IS NOT NULL AND e.reported=1 AND json_extract(j.intent,'$.params.creatorUid')=?1 AND json_extract(j.intent,'$.assignmentId')=?2",
           params![uid,assignment],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(storage)?;
        Ok(json!({"excluded":excluded,"review":review,"unknown":unknown}))
    }
}
