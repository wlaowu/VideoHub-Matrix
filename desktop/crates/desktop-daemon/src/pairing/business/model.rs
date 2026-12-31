use super::{Outcome, valid_id};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use videohub_matrix_core::collection::discovery::{Plan, Tracking};
use videohub_matrix_core::collection::valid_timestamp;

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

pub(super) fn decimal(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|x| x.is_ascii_digit())
}

impl Action {
    pub fn valid(&self) -> bool {
        match self {
            Self::Snapshot {} | Self::Settings { .. } => true,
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
            Self::Search { source, query } => match source {
                Source::Search => {
                    !query.is_empty()
                        && query.len() <= 256
                        && query.trim() == query
                        && !query.contains(char::is_control)
                        && !query.to_ascii_uppercase().starts_with("HOT:")
                        && !query.to_ascii_uppercase().starts_with("SIMILAR:")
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

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Work {
    work_id: String,
    title: String,
    episode: Option<i32>,
    published_at: String,
    duration_ms: i32,
    mix_id: Option<String>,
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
    items: Vec<Work>,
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
    fn valid(&self, station: &str) -> bool {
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
                || c.items.iter().any(|w| {
                    !decimal(&w.work_id)
                        || !ids.insert(&w.work_id)
                        || !text(&w.title)
                        || w.duration_ms <= 0
                        || w.episode.is_some_and(|n| n <= 0)
                        || !valid_timestamp(&w.published_at)
                        || w.mix_id.as_deref().is_some_and(|s| !decimal(s))
                })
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
