use super::{Outcome, valid_id};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use videohub_matrix_core::collection::discovery::{Plan, Tracking};
use videohub_matrix_core::collection::valid_catalog_item;

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "UPPERCASE")]
pub(super) enum Source {
    Search,
    Import,
    Hot,
    Similar,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Action {
    Snapshot {},
    Directory {
        page: u32,
        page_size: u32,
        filter: String,
        source: String,
        query: String,
    },
    CreatorDetail {
        creator_uid: String,
        page: u32,
        page_size: u32,
    },
    DiscoveryPolicy {},
    KeywordPage {
        query: String,
        after: Option<String>,
    },
    History {
        uid: String,
        assignment_id: String,
        offset: u32,
    },
    Track {
        uid: String,
        assignment_id: String,
        mode: Tracking,
    },
    Plan {
        plan: Plan,
    },
    ImportBatch {
        batch_id: String,
        mode: String,
        format: String,
        rows: Vec<ImportRow>,
    },
    ResolveImport {
        batch_id: String,
        line: u32,
    },
    RelatedWork {
        work_id: String,
    },
    ConfirmImport {
        batch_id: String,
        line: u32,
        creator_uid: String,
    },
    FocusWork {
        creator_uid: String,
        work_id: String,
    },
    NextCreator {
        kind: String,
        request_id: String,
    },
    ReleaseAssignments {
        assignments: Vec<ReleaseAssignment>,
    },
    Assessment {
        creator_uid: String,
        assignment_id: String,
        work_ids: Vec<String>,
        revision: u32,
        outcome: String,
        topics: Vec<String>,
        content_types: Vec<String>,
        quality: String,
        fit: String,
        reason: String,
        order_id: Option<String>,
        model_revision: Option<String>,
    },
    Search {
        query: String,
        source: Source,
    },
    PreviewCreator {
        sec_user_id: String,
    },
    Claim {
        uid: String,
        source: Source,
    },
    CollectCreator {
        uid: String,
        assignment_id: String,
    },
    Settings {
        auto_collect: bool,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ImportRow {
    pub line: u32,
    pub raw: String,
    #[serde(rename = "type")]
    pub kind: String,
}
impl ImportRow {
    fn valid(&self) -> bool {
        self.line > 0
            && self.line <= 1_048_576
            && !self.raw.is_empty()
            && self.raw.len() <= 4096
            && matches!(
                self.kind.as_str(),
                "AUTO" | "HANDLE" | "NICKNAME" | "PROFILE" | "VIDEO" | "UID"
            )
    }
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ReleaseAssignment {
    pub creator_uid: String,
    pub assignment_id: String,
}
impl ReleaseAssignment {
    fn valid(&self) -> bool {
        decimal(&self.creator_uid) && valid_id(&self.assignment_id)
    }
}

pub(super) fn decimal(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|x| x.is_ascii_digit())
}

fn valid_page(page: u32, size: u32) -> bool {
    page > 0
        && (1..=100).contains(&size)
        && u64::from(page - 1) * u64::from(size) <= i32::MAX as u64
}
impl Action {
    pub(super) fn event_name(&self) -> &'static str {
        match self {
            Self::Snapshot {} => "snapshot",
            Self::KeywordPage { .. } => "keywordPage",
            Self::History { .. } => "history",
            Self::Track { .. } => "track",
            Self::Plan { .. } => "plan",
            Self::ImportBatch { .. } => "importBatch",
            Self::ResolveImport { .. } => "resolveImport",
            Self::RelatedWork { .. } => "relatedWork",
            Self::ConfirmImport { .. } => "confirmImport",
            Self::FocusWork { .. } => "focusWork",
            Self::NextCreator { .. } => "nextCreator",
            Self::ReleaseAssignments { .. } => "releaseAssignments",
            Self::Assessment { .. } => "assessment",
            Self::Search { .. } => "search",
            Self::PreviewCreator { .. } => "previewCreator",
            Self::Claim { .. } => "claim",
            Self::CollectCreator { .. } => "collectCreator",
            Self::Settings { .. } => "settings",
            Self::Directory { .. } => "directory",
            Self::CreatorDetail { .. } => "creatorDetail",
            Self::DiscoveryPolicy {} => "discoveryPolicy",
        }
    }

    pub fn valid(&self) -> bool {
        match self {
            Self::Snapshot {} | Self::Settings { .. } | Self::DiscoveryPolicy {} => true,
            Self::Directory {
                page,
                page_size,
                filter,
                source,
                query,
            } => {
                valid_page(*page, *page_size)
                    && matches!(
                        filter.as_str(),
                        "ALL" | "MINE" | "OTHER" | "AVAILABLE" | "FILTERED" | "REVIEW" | "PAUSED"
                    )
                    && matches!(
                        source.as_str(),
                        "ALL" | "IMPORT" | "SEARCH" | "SIMILAR" | "HOT"
                    )
                    && query.encode_utf16().count() <= 256
                    && !query.contains(char::is_control)
            }
            Self::CreatorDetail {
                creator_uid,
                page,
                page_size,
            } => decimal(creator_uid) && valid_page(*page, *page_size),
            Self::KeywordPage { query, after } => {
                after.as_deref().is_none_or(valid_id)
                    && Self::Search {
                        query: query.clone(),
                        source: Source::Search,
                    }
                    .valid()
            }
            Self::History {
                uid,
                assignment_id,
                offset,
            } => decimal(uid) && valid_id(assignment_id) && offset.is_multiple_of(20),
            Self::Track {
                uid, assignment_id, ..
            } => decimal(uid) && valid_id(assignment_id),
            Self::Plan { plan } => plan.valid(),
            Self::ImportBatch {
                batch_id,
                mode,
                format,
                rows,
            } => {
                valid_id(batch_id)
                    && matches!(mode.as_str(), "DISCOVER" | "DIRECT")
                    && format == "ROWS"
                    && !rows.is_empty()
                    && rows.len() <= 500
                    && serde_json::to_vec(&serde_json::json!({"version":1,"format":format,"batchId":batch_id,"mode":mode,"rows":rows})).is_ok_and(|bytes| bytes.len() < 100 * 1024)
                    && rows.iter().all(|r| r.valid())
            }
            Self::ResolveImport{batch_id,line}=>valid_id(batch_id) && (1..=1_048_576).contains(line),
            Self::RelatedWork{work_id}=>decimal(work_id) && work_id.len()<=248,
            Self::ConfirmImport {
                batch_id,
                line,
                creator_uid,
            } => valid_id(batch_id) && *line > 0 && *line <= 1_048_576 && decimal(creator_uid),
            Self::FocusWork {
                creator_uid,
                work_id,
            } => decimal(creator_uid) && decimal(work_id),
            Self::NextCreator { kind, request_id } => {
                matches!(kind.as_str(), "CREATOR" | "DISCOVERY") && valid_id(request_id)
            }
            Self::ReleaseAssignments { assignments } => {
                !assignments.is_empty()
                    && assignments.len() <= 100
                    && assignments.iter().all(|a| a.valid())
            }
            Self::Assessment {
                creator_uid,
                assignment_id,
                work_ids,
                revision,
                outcome,
                topics,
                content_types,
                quality,
                fit,
                reason,order_id,model_revision,
            } => {
                let evidence=match (order_id,model_revision){(None,None)=>true,(Some(id),Some(version))=>valid_id(id)&&!version.is_empty()&&version.len()<=256&&version.bytes().all(|b|b.is_ascii_alphanumeric()||b"._-".contains(&b)),_=>false};
                evidence && decimal(creator_uid)
                    && valid_id(assignment_id)
                    && !work_ids.is_empty()
                    && work_ids.len() <= 20
                    && work_ids.iter().collect::<HashSet<_>>().len()==work_ids.len()
                    && work_ids.iter().all(|id| decimal(id))
                    && *revision <= i32::MAX as u32
                    && matches!(
                        outcome.as_str(),
                        "PASSED" | "FILTERED" | "PENDING" | "REVIEW"
                    )
                    && topics.len() <= 20
                    && content_types.len() <= 20
                    && !quality.is_empty()
                    && quality.len() <= 32
                    && !fit.is_empty()
                    && fit.len() <= 32
                    && !reason.is_empty()
                    && reason.len() <= 2048
                    && !reason.contains('\0')
            }
            Self::Search { source, query } => match source {
                Source::Search => {
                    !query.is_empty()
                        && query.len() <= 256
                        && query.trim() == query
                        && !query.contains(char::is_control)
                        && !query.to_ascii_uppercase().starts_with("HOT:")
                        && !query.to_ascii_uppercase().starts_with("SIMILAR:")
                        && !query.to_ascii_uppercase().starts_with("RELATED:")
                }
                Source::Similar => decimal(query) && query.len() <= 248,
                Source::Hot => matches!(query.as_str(), "1002" | "1003" | "1004"),
                Source::Import => false,
            },
            Self::PreviewCreator { sec_user_id } => valid_id(sec_user_id),
            Self::Claim { uid, .. } => decimal(uid),
            Self::CollectCreator { uid, assignment_id } => decimal(uid) && valid_id(assignment_id),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Settings {
    pub auto_collect: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Preview {
    pub uid: String,
    pub sec_user_id: String,
    pub display_name: String,
    pub blocked: bool,
}

fn text(value: &str) -> bool {
    !value.contains('\0') && value.chars().any(|c| !c.is_whitespace() && c != '\u{feff}')
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Catalog {
    pub sec_user_id: String,
    pub display_name: String,
    pub blocked: bool,
    pub screening: String,
    pub status: String,
    pub pages: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manual_continue: Option<bool>,
    items: Vec<Value>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Cursor {
    pub cursor: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Creator {
    pub uid: String,
    owner: Option<String>,
    pub workstation_id: Option<String>,
    pub assignment_id: Option<String>,
    pub sources: Vec<Source>,
    last_seen: Option<u64>,
    completed: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog: Option<Catalog>,
    pub next_position: Option<Cursor>,
    // Local IPC projection only. The HTTP parser below rejects this field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deferred_request_id: Option<String>,
}

impl Creator {
    pub(super) fn valid(&self, station: &str) -> bool {
        let mine = self.workstation_id.as_deref() == Some(station);
        if self.deferred_request_id.is_some()
            || !decimal(&self.uid)
            || self.workstation_id.as_deref().is_some_and(|s| !valid_id(s))
            || (mine != self.assignment_id.is_some())
            || (self.owner.is_some() && self.workstation_id.is_none())
            || self.owner.as_deref().is_some_and(|n| !text(n))
            || self.assignment_id.as_deref().is_some_and(|s| !valid_id(s))
            || self.last_seen.is_some_and(|t| t > 8_640_000_000_000_000)
            || self
                .next_position
                .as_ref()
                .is_some_and(|p| !decimal(&p.cursor))
        {
            return false;
        }
        if let Some(c) = &self.catalog {
            let mut ids = HashSet::new();
            if !valid_id(&c.sec_user_id)
                || !text(&c.display_name)
                || !matches!(c.status.as_str(), "UNREAD" | "INCOMPLETE" | "COMPLETE")
                || (c.status == "UNREAD" && c.pages != 0)
                || (c.status == "COMPLETE" && c.pages == 0)
                || (c.pages == 0 && !c.items.is_empty())
                || !matches!(c.screening.as_str(), "PASSED" | "PENDING")
                || c.items.len() > 20
                || (!mine && !c.items.is_empty())
                || c.manual_continue
                    .is_some_and(|ok| !ok || !mine || c.blocked || c.screening != "PENDING")
                || c.items
                    .iter()
                    .any(|w| !valid_catalog_item(w, true) || !ids.insert(&w["workId"]))
            {
                return false;
            }
        }
        true
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Task {
    id: String,
    endpoint: String,
    uid: Option<String>,
    state: String,
    fault: Option<String>,
    created_at: u64,
    estimated_usd_micros: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CollectionView {
    version: u8,
    pub(crate) workstation_id: String,
    pub(super) provider: String,
    pub(super) policy_version: String,
    pub(super) batch_id: String,
    pub(super) key_version: String,
    pub(super) truncated: bool,
    pub(super) creators: Vec<Creator>,
    jobs: Vec<Task>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) settings: Option<Settings>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) preview: Option<Preview>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) local: Option<serde_json::Value>,
}

impl CollectionView {
    pub(super) fn parse(bytes: &[u8], station: &str) -> Outcome<Self> {
        let w: Self = serde_json::from_slice(bytes).map_err(|_| "invalid")?;
        let raw: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "invalid")?;
        let mut seen = HashSet::new();
        let mut job_ids = HashSet::new();
        if w.version != 1
            || w.workstation_id != station
            || w.local.is_some()
            || w.settings.is_some()
            || w.preview.is_some()
            || w.message.is_some()
            || serde_json::json!(w) != raw
            || !matches!(w.provider.as_str(), "mock" | "tikhub" | "disabled")
            || ![&w.key_version, &w.policy_version, &w.batch_id]
                .iter()
                .all(|s| valid_id(s))
            || w.jobs.len() > 100
            || w.creators.len() > 100
            || w.creators
                .iter()
                .any(|c| !seen.insert(&c.uid) || !c.valid(station))
            || w.jobs.iter().any(|j| {
                !job_ids.insert(&j.id)
                    || !valid_id(&j.id)
                    || j.uid.as_deref().is_some_and(|s| !decimal(s))
                    || !matches!(
                        j.state.as_str(),
                        "PENDING" | "REVIEW" | "CONFIRMED" | "FAILED"
                    )
                    || j.estimated_usd_micros
                        .as_deref()
                        .is_some_and(|s| !decimal(s))
                    || j.created_at > 8_640_000_000_000_000
                    || !matches!(
                        j.endpoint.as_str(),
                        "mock.discovery.page"
                            | "mock.creator.profile"
                            | "mock.creator.resolve"
                            | "mock.catalog.page"
                            | "mock.creator.page"
                    )
            })
        {
            return Err("invalid");
        }
        Ok(w)
    }
    pub(super) fn job_ids(&self) -> Vec<String> {
        self.jobs.iter().map(|j| j.id.clone()).collect()
    }
    pub(super) fn refused_job_unchanged(
        &self,
        id: &str,
        endpoint: &str,
        uid: Option<&str>,
    ) -> bool {
        self.jobs.iter().any(|j| {
            j.id == id
                && j.endpoint == endpoint
                && j.uid.as_deref() == uid
                && j.state == "PENDING"
                && j.fault.is_none()
                && j.estimated_usd_micros.is_none()
        })
    }
    pub(super) fn pending_matches(&self, id: &str, endpoint: &str, uid: Option<&str>) -> bool {
        if let Some(uid) = uid {
            return self.refused_job_unchanged(id, endpoint, Some(uid))
                && !self.jobs.iter().any(|j| {
                    j.uid.as_deref() == Some(uid) && j.id != id && j.state != "CONFIRMED"
                });
        }
        // A missing discovery row in a bounded window cannot substitute for
        // the live Matrix dispatch check. Known rows must match exactly.
        !self.jobs.iter().any(|j| j.id == id) || self.refused_job_unchanged(id, endpoint, None)
    }

    pub(super) fn blocked_except_gap(&self, uid: &str, confirmed: &[String]) -> bool {
        self.jobs.iter().any(|j| {
            j.uid.as_deref() == Some(uid)
                && j.state != "CONFIRMED"
                && !(j.endpoint == "mock.catalog.page"
                    && j.state == "REVIEW"
                    && j.fault.is_none()
                    && confirmed.contains(&j.id))
        })
    }
    pub(super) fn unresolved(&self, uid: &str) -> bool {
        self.jobs
            .iter()
            .any(|j| j.uid.as_deref() == Some(uid) && j.state != "CONFIRMED")
    }
    pub(super) fn row(&self, uid: &str) -> Option<&Creator> {
        self.creators.iter().find(|c| c.uid == uid)
    }
    pub(super) fn profile(&self, sec: &str) -> Option<Preview> {
        self.creators.iter().find_map(|c| {
            let p = c.catalog.as_ref()?;
            (p.sec_user_id == sec).then(|| Preview {
                uid: c.uid.clone(),
                sec_user_id: sec.into(),
                display_name: p.display_name.clone(),
                blocked: p.blocked,
            })
        })
    }
}

#[cfg(test)]
mod scope18_model_tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn import_batch_parses_and_validates() {
        let v = json!({"action":"importBatch","batchId":"file-A-1","mode":"DISCOVER","format":"ROWS","rows":[{"line":7,"raw":"@0007","type":"HANDLE"},{"line":10,"raw":"@0007","type":"HANDLE"},{"line":11,"raw":"街角茶社","type":"NICKNAME"}]});
        let a: Action = serde_json::from_value(v).unwrap();
        assert!(a.valid());
        let mut direct = json!({"action":"importBatch","batchId":"file-A-2","mode":"DIRECT","format":"ROWS","rows":[{"line":1,"raw":"主页","type":"AUTO"}]});
        assert!(
            serde_json::from_value::<Action>(direct.clone())
                .unwrap()
                .valid()
        );
        direct["rows"] = json!(
            (1..=501)
                .map(|line| json!({"line":line,"raw":format!("@{line}"),"type":"AUTO"}))
                .collect::<Vec<_>>()
        );
        assert!(!serde_json::from_value::<Action>(direct).unwrap().valid());
        let oversized = json!({"action":"importBatch","batchId":"file-A-3","mode":"DISCOVER","format":"ROWS","rows":(1..=40).map(|line| json!({"line":line,"raw":"x".repeat(4090),"type":"AUTO"})).collect::<Vec<_>>()});
        assert!(!serde_json::from_value::<Action>(oversized).unwrap().valid());
    }

    #[test]
    fn scope18_queue_and_assessment_values_follow_the_protocol() {
        let next = serde_json::from_value::<Action>(json!({
            "action":"nextCreator","kind":"DISCOVERY","requestId":"request-7"
        }))
        .unwrap();
        assert!(next.valid());
        for outcome in ["PASSED", "FILTERED", "PENDING", "REVIEW"] {
            let assessment = serde_json::from_value::<Action>(json!({
                "action":"assessment","creatorUid":"001","assignmentId":"assignment-7",
                "workIds":["0001"],"revision":2,"outcome":outcome,
                "topics":[],"contentTypes":[],"quality":"A","fit":"C","reason":"ok"
            }))
            .unwrap();
            assert!(assessment.valid(), "{outcome}");
        }
        let initial = serde_json::from_value::<Action>(json!({
            "action":"assessment","creatorUid":"001","assignmentId":"assignment-7",
            "workIds":["0001"],"revision":0,"outcome":"PENDING",
            "topics":[],"contentTypes":[],"quality":"PENDING","fit":"PENDING","reason":"初始样本"
        }))
        .unwrap();
        assert!(initial.valid());
        let mut signed = json!({"action":"assessment","creatorUid":"001","assignmentId":"assignment-7","workIds":["0001"],"revision":0,"outcome":"FILTERED","topics":["都市"],"contentTypes":[],"quality":"A","fit":"C","reason":"保留","orderId":"order-1","modelRevision":"v2"});
        assert!(serde_json::from_value::<Action>(signed.clone()).is_ok_and(|a| a.valid()));
        signed["modelRevision"] = serde_json::Value::Null;
        assert!(!serde_json::from_value::<Action>(signed.clone()).is_ok_and(|a| a.valid()));
        signed["orderId"] = serde_json::Value::Null;
        signed["workIds"] = json!(["001", "001"]);
        assert!(!serde_json::from_value::<Action>(signed).is_ok_and(|a| a.valid()));
        let invalid = serde_json::from_value::<Action>(json!({
            "action":"assessment","creatorUid":"001","assignmentId":"assignment-7",
            "workIds":["0001"],"revision":2,"outcome":"KEEP",
            "topics":[],"contentTypes":[],"quality":"A","fit":"C","reason":"ok"
        }))
        .unwrap();
        assert!(!invalid.valid());
    }
}
