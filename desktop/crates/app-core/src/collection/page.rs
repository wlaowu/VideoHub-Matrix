//! Only the two mock read scopes are valid. No caller-supplied URL or price.
use super::{invalid, valid_id};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io;

fn decimal(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|b| b.is_ascii_digit())
}

fn valid_query(query: &str) -> bool {
    // Match ECMAScript trim without changing the frozen request or its key.
    let whitespace = |c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}');
    !query.is_empty()
        && query.len() <= 256
        && query.trim_matches(whitespace) == query
        && !query.bytes().any(|b| b < 0x20)
}

#[derive(Deserialize, Serialize, Clone, PartialEq, Eq)]
#[serde(untagged, deny_unknown_fields)]
pub enum Position {
    App {
        cursor: String,
    },
    V5 {
        offset: String,
        search_id: String,
        backtrace: String,
        #[serde(with = "matrix_page")]
        page: u16,
    },
}
// The counter is numeric only inside the worker and at the provider boundary.
mod matrix_page {
    use serde::{Deserialize, Deserializer, Serializer, de::Error};
    pub fn serialize<S: Serializer>(page: &u16, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(page)
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<u16, D::Error> {
        let text = String::deserialize(d)?;
        text.parse::<u16>()
            .ok()
            .filter(|n| (1..=200).contains(n) && n.to_string() == text)
            .ok_or_else(|| D::Error::custom("invalid V5 page"))
    }
}

impl Position {
    fn valid(&self) -> bool {
        match self {
            Self::App { cursor } => decimal(cursor),
            Self::V5 {
                offset,
                search_id,
                backtrace,
                page,
            } => {
                decimal(offset)
                    && search_id.len() <= 1024
                    && backtrace.len() <= 4096
                    && (*page == 1 || (!search_id.is_empty() && !backtrace.is_empty()))
            }
        }
    }
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Intent {
    version: u8,
    pub request_id: String,
    scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assignment_id: Option<String>,
    pub(super) batch_id: String,
    policy_version: String,
    pub endpoint: String,
    pub params: Value,
    pub position: Position,
}

impl Intent {
    pub fn parse(input: &Value) -> io::Result<Self> {
        let i: Self = serde_json::from_value(input.clone()).map_err(|_| invalid())?;
        let ok = match (&*i.scope, &*i.endpoint, &i.assignment_id) {
            ("assigned", "mock.creator.page", Some(id)) => {
                valid_id(id)
                    && i.params["creatorUid"].as_str().is_some_and(decimal)
                    && matches!(i.position, Position::App { .. })
            }
            ("discovery", "mock.discovery.page", None) => {
                i.params["query"].as_str().is_some_and(valid_query)
            }
            _ => false,
        };
        if !ok
            || i.version != 1
            || !valid_id(&i.request_id)
            || !valid_id(&i.batch_id)
            || !valid_id(&i.policy_version)
            || i.params["platform"] != "douyin"
            || i.params.as_object().is_none_or(|p| p.len() != 2)
            || !i.position.valid()
            || json!(i) != *input
        {
            return Err(invalid());
        }
        Ok(i)
    }
    pub fn key(&self) -> String {
        self.key_at(&self.position)
    }
    pub(super) fn key_at(&self, position: &Position) -> String {
        let mut key = json!([self.endpoint, self.params, position]);
        key.sort_all_objects();
        key.to_string()
    }
    pub fn packet(&self, execution: &str) -> Value {
        let mut position = json!(self.position);
        if let Position::V5 { page, .. } = self.position {
            position["page"] = json!(page);
        }
        json!({"executionId":execution,"endpoint":self.endpoint,"params":self.params,"position":position})
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[serde(untagged, rename_all_fields = "camelCase")]
enum Item {
    Work {
        work_id: String,
    },
    Creator {
        platform: String,
        creator_uid: String,
        source: String,
    },
}
impl Item {
    fn valid(&self, intent: &Intent) -> bool {
        match self {
            Self::Work { work_id } => intent.scope == "assigned" && decimal(work_id),
            Self::Creator {
                platform,
                creator_uid,
                source,
            } => {
                intent.scope == "discovery"
                    && platform == "douyin"
                    && decimal(creator_uid)
                    && matches!(source.as_str(), "IMPORT" | "SEARCH" | "SIMILAR" | "HOT")
            }
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    items: Vec<Item>,
    has_more: bool,
    next_position: Option<Position>,
}
impl Page {
    /// Raw provider cursors stay in the workspace. Only Matrix pages are hashed.
    pub fn from_provider(v: &Value, intent: &Intent) -> io::Result<(Self, Option<Value>)> {
        let raw = v.get("nextPosition").filter(|p| !p.is_null());
        let mut next = raw.cloned().unwrap_or_default();
        if let Some(counter) = next.get("page").and_then(Value::as_u64) {
            next["page"] = json!(counter.to_string());
        }
        if v["hasMore"] == false {
            if !next.is_null() {
                let pos: Position = serde_json::from_value(next).map_err(|_| invalid())?;
                if !pos.valid()
                    || std::mem::discriminant(&pos) != std::mem::discriminant(&intent.position)
                {
                    return Err(invalid());
                }
            }
            next = Value::Null;
        }
        let normalized = json!({"hasMore":v["hasMore"],"items":v["items"],"nextPosition":next});
        Ok((Self::parse(&normalized, intent)?, raw.cloned()))
    }

    pub fn parse(v: &Value, intent: &Intent) -> io::Result<Self> {
        let position = v.get("nextPosition").ok_or_else(invalid)?;
        let page: Self = serde_json::from_value(
            json!({"items":v["items"],"hasMore":v["hasMore"],"nextPosition":position}),
        )
        .map_err(|_| invalid())?;
        let max = match intent.position {
            Position::V5 { .. } => 10,
            Position::App { .. } => 100,
        };
        if page.items.len() > max
            || !page.items.iter().all(|i| i.valid(intent))
            || page.has_more != page.next_position.is_some()
        {
            return Err(invalid());
        }
        if let Some(next) = &page.next_position {
            let advances = match (&intent.position, next) {
                (Position::App { cursor: a }, Position::App { cursor: b }) => a != b,
                (
                    Position::V5 {
                        page: p,
                        offset: a,
                        search_id: s,
                        backtrace: t,
                    },
                    Position::V5 {
                        page: q,
                        offset: b,
                        search_id: u,
                        backtrace: v,
                    },
                ) => *q == *p + 1 && (a, s, t) != (b, u, v),
                _ => false,
            };
            if !next.valid() || !advances {
                return Err(invalid());
            }
        }
        Ok(page)
    }
    pub fn digest(&self) -> String {
        let mut canonical = json!(self);
        canonical.sort_all_objects();
        format!("{:x}", Sha256::digest(canonical.to_string().as_bytes()))
    }
    pub fn next(&self) -> Option<&Position> {
        self.next_position.as_ref()
    }
}
