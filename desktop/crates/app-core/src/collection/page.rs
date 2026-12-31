//! Versioned Matrix read scopes. No caller-supplied URL, provider or price.
use super::{invalid, valid_id};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io;

pub(super) const PROFILE: &str = "mock.creator.profile";
pub(super) const CATALOG: &str = "mock.catalog.page";

pub(super) fn decimal(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|b| b.is_ascii_digit())
}

fn catalog_text(text: &str) -> bool {
    !text.contains('\0') && text.chars().any(|c| !c.is_whitespace() && c != '\u{feff}')
}

pub(super) fn valid_query(query: &str) -> bool {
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
            ("discovery", PROFILE, None) => {
                i.params["secUserId"].as_str().is_some_and(valid_id)
                    && matches!(&i.position, Position::App { cursor } if cursor == "0")
            }
            ("assigned", CATALOG, Some(id)) => {
                valid_id(id)
                    && i.params["creatorUid"].as_str().is_some_and(decimal)
                    && i.params["secUserId"].as_str().is_some_and(valid_id)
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
            || i.params
                .as_object()
                .is_none_or(|p| p.len() != if i.endpoint == CATALOG { 3 } else { 2 })
            || !i.position.valid()
            || json!(i) != *input
        {
            return Err(invalid());
        }
        Ok(i)
    }
    pub fn matches_policy(&self, batch: &str, policy: &str) -> bool {
        self.batch_id == batch && self.policy_version == policy
    }
    pub fn is_catalog_read(&self) -> bool {
        matches!(self.endpoint.as_str(), PROFILE | CATALOG)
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
    Profile {
        platform: String,
        creator_uid: String,
        source: String,
        sec_user_id: String,
        display_name: String,
    },
    Catalog {
        work_id: String,
        title: String,
        episode: Option<u64>,
        published_at: String,
        duration_ms: u64,
        mix_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        suggest_words: Option<Vec<String>>,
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
            Self::Work { work_id } => intent.endpoint == "mock.creator.page" && decimal(work_id),
            Self::Profile {
                platform,
                creator_uid,
                source,
                sec_user_id,
                display_name,
            } => {
                intent.endpoint == PROFILE
                    && platform == "douyin"
                    && decimal(creator_uid)
                    && source == "IMPORT"
                    && intent.params["secUserId"] == *sec_user_id
                    && catalog_text(display_name)
            }
            Self::Catalog {
                work_id,
                title,
                episode,
                published_at,
                duration_ms,
                mix_id,
                suggest_words,
            } => {
                const POSITIVE: std::ops::RangeInclusive<u64> = 1..=i32::MAX as u64;
                intent.endpoint == CATALOG
                    && decimal(work_id)
                    && catalog_text(title)
                    && episode.is_none_or(|n| POSITIVE.contains(&n))
                    && POSITIVE.contains(duration_ms)
                    && mix_id.as_deref().is_none_or(decimal)
                    && suggest_words.as_ref().is_none_or(|words| {
                        words.len() <= 32 && words.iter().all(|word| catalog_text(word))
                    })
                    && valid_timestamp(published_at)
            }
            Self::Creator {
                platform,
                creator_uid,
                source,
            } => {
                intent.endpoint == "mock.discovery.page"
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
        Self::provider_page(v, intent, false)
    }
    pub fn paired_provider(v: &Value, intent: &Intent) -> io::Result<(Self, Option<Value>)> {
        Self::provider_page(v, intent, true)
    }
    fn provider_page(
        v: &Value,
        intent: &Intent,
        paired: bool,
    ) -> io::Result<(Self, Option<Value>)> {
        let raw = v.get("nextPosition").filter(|p| !p.is_null());
        if intent.is_catalog_read()
            && (v.get("nextPosition").is_none() || (intent.endpoint == PROFILE && raw.is_some()))
        {
            return Err(invalid());
        }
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
        Ok((Self::checked(&normalized, intent, paired)?, raw.cloned()))
    }

    pub fn parse(v: &Value, intent: &Intent) -> io::Result<Self> {
        Self::checked(v, intent, false)
    }
    /// Only the paired catalog protocol distinguishes an original, explicit
    /// empty list from a missing list or a page filtered down to zero items.
    pub fn paired(v: &Value, intent: &Intent) -> io::Result<Self> {
        Self::checked(v, intent, true)
    }
    pub fn empty_continuation(&self, intent: &Intent) -> bool {
        matches!(intent.endpoint.as_str(), CATALOG | "mock.creator.page")
            && self.has_more
            && self.items.is_empty()
    }
    fn checked(v: &Value, intent: &Intent, paired: bool) -> io::Result<Self> {
        let position = v.get("nextPosition").ok_or_else(invalid)?;
        let page: Self = serde_json::from_value(
            json!({"items":v["items"],"hasMore":v["hasMore"],"nextPosition":position}),
        )
        .map_err(|_| invalid())?;
        // Both nullable fields are mandatory on the wire. Never hash a page
        // with a missing field as though the provider had supplied null.
        if intent.is_catalog_read()
            && ((page.items.is_empty() && !(paired && intent.endpoint == CATALOG))
                || json!(page.items) != v["items"]
                || (intent.endpoint == PROFILE && (page.items.len() != 1 || page.has_more)))
        {
            return Err(invalid());
        }
        let max = match intent.position {
            Position::App { .. } if intent.endpoint == CATALOG => 20,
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

// The core crate has no date dependency. Require the exact UTC millisecond
// representation, including a calendar-valid day, before computing the digest.
pub fn valid_timestamp(text: &str) -> bool {
    let pattern = b"0000-00-00T00:00:00.000Z";
    if text.len() != pattern.len()
        || !text.bytes().zip(pattern).all(|(c, &p)| {
            if p == b'0' {
                c.is_ascii_digit()
            } else {
                c == p
            }
        })
    {
        return false;
    }
    let part = |range: std::ops::Range<usize>| text[range].parse::<u16>().unwrap_or_default();
    let year = part(0..4);
    let days = match part(5..7) {
        2 if year.is_multiple_of(400) || (year.is_multiple_of(4) && !year.is_multiple_of(100)) => {
            29
        }
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return false,
    };
    (1..=days).contains(&part(8..10)) && part(11..13) < 24 && part(14..16) < 60 && part(17..19) < 60
}
