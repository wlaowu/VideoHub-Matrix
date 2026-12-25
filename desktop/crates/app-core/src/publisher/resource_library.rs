use super::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{sync::atomic::AtomicBool, time::Instant};
pub(crate) mod cache;
mod summary;
pub use cache::{CacheAction, CatalogCacheInfo, ResourceCacheOptions};
pub use summary::ResourceSummary;

pub struct ResourceHttpRequest<'a> {
    pub origin: &'a str,
    pub proxy: &'a str,
    pub path: &'a str,
    pub token: Option<&'a str>,
    pub deadline: Instant,
}
pub struct ResourceHttpReply {
    pub status: u16,
    pub body: Value,
    pub request_id: Option<String>,
}
pub trait ResourceTransport: Send + Sync {
    fn get(&self, request: ResourceHttpRequest<'_>, stop: &AtomicBool)
    -> Result<ResourceHttpReply>;
}

#[derive(Clone, Debug, Deserialize, Serialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ResourceSort {
    #[default]
    Listed,
    Newest,
    Views,
    Duration,
}
impl ResourceSort {
    fn wire(&self) -> &'static str {
        match self {
            Self::Listed => "listed",
            Self::Newest => "newest",
            Self::Views => "views",
            Self::Duration => "duration",
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ResourceGenre {
    LiveAction,
    Animation,
    AiAnimation,
}
pub(super) fn read_saved_genre<'de, D: serde::Deserializer<'de>>(
    input: D,
) -> std::result::Result<Option<ResourceGenre>, D::Error> {
    match Option::<String>::deserialize(input)?.as_deref() {
        None | Some("novel") => Ok(None),
        Some(value) => serde_json::from_value(serde_json::Value::String(value.to_owned()))
            .map(Some)
            .map_err(serde::de::Error::custom),
    }
}
impl ResourceGenre {
    fn wire(&self) -> &'static str {
        match self {
            Self::LiveAction => "live_action",
            Self::Animation => "animation",
            Self::AiAnimation => "ai_animation",
        }
    }
}
fn first_page() -> u32 {
    1
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogQuery {
    #[serde(skip)]
    pub discovery: Option<DiscoveryBoard>,
    pub page: u32,
    pub q: String,
    pub sort: ResourceSort,
    pub genre: Option<ResourceGenre>,
    pub channel_id: Option<String>,
    pub video_id: Option<String>,
    pub published_after: Option<String>,
    pub published_before: Option<String>,
    pub min_duration: Option<u32>,
    pub max_duration: Option<u32>,
    pub min_views: Option<String>,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum DiscoveryBoard {
    Latest,
    Views,
    Growth7d,
}
impl DiscoveryBoard {
    pub(crate) fn wire(self) -> &'static str {
        match self {
            Self::Latest => "latest",
            Self::Views => "views",
            Self::Growth7d => "growth7d",
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscoveryMetric {
    pub id: String,
    pub rank: u64,
    pub checked_at: Option<String>,
    pub growth: Option<String>,
    pub observed_from: Option<String>,
    pub observed_to: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscoveryContext {
    pub version: u32,
    pub board: DiscoveryBoard,
    pub as_of: String,
    pub window_start: String,
    pub metrics: Vec<DiscoveryMetric>,
}
impl Default for CatalogQuery {
    fn default() -> Self {
        Self {
            discovery: None,
            page: 1,
            q: String::new(),
            sort: ResourceSort::Listed,
            genre: None,
            channel_id: None,
            video_id: None,
            published_after: None,
            published_before: None,
            min_duration: None,
            max_duration: None,
            min_views: None,
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ResourceQuery {
    Summary,
    Discovery {
        board: DiscoveryBoard,
        page: u32,
    },
    Videos {
        filters: CatalogQuery,
    },
    Video {
        id: String,
    },
    Channels {
        #[serde(default = "first_page")]
        page: u32,
        #[serde(default)]
        q: String,
    },
    Channel {
        id: String,
    },
}
pub(super) fn valid_id(id: &str, channel: bool) -> bool {
    id.len() == if channel { 24 } else { 11 }
        && (!channel || id.starts_with("UC"))
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}
pub(super) fn date(value: &str) -> bool {
    value.ends_with('Z')
        && time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339)
            .is_ok()
}
pub(super) fn invalid() -> Error {
    Error::business(
        "resource_protocol",
        "资源库返回的资料格式不兼容，请联系服务提供方。",
    )
}
fn input() -> Error {
    Error::business(
        "resource_input",
        "请检查资源筛选条件，最小值不能超过最大值。",
    )
}
fn valid_page(page: u32, q: &str) -> bool {
    (1..=100000).contains(&page) && q.trim().chars().count() <= 100
}
impl ResourceQuery {
    pub(super) fn path(&self) -> Result<String> {
        let base = "/products/publisher/resource-library";
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        match self {
            Self::Summary => return Ok(format!("{base}/summary")),
            Self::Discovery { board, page } => {
                if !valid_page(*page, "") {
                    return Err(input());
                }
                return Ok(format!(
                    "{base}/discovery/pages?board={}&page={page}&pageSize=20",
                    board.wire()
                ));
            }
            Self::Video { id } | Self::Channel { id } => {
                let channel = matches!(self, Self::Channel { .. });
                if !valid_id(id, channel) {
                    return Err(input());
                }
                return Ok(format!(
                    "{base}/{}/{id}",
                    if channel { "channels" } else { "videos" }
                ));
            }
            Self::Channels { page, q } => {
                if !valid_page(*page, q) {
                    return Err(input());
                }
                query
                    .append_pair("page", &page.to_string())
                    .append_pair("pageSize", "20")
                    .append_pair("q", q.trim());
                return Ok(format!("{base}/channels?{}", query.finish()));
            }
            Self::Videos { filters: f } => {
                if let Some(board) = f.discovery {
                    return Self::Discovery {
                        board,
                        page: f.page,
                    }
                    .path();
                }
                if !valid_page(f.page, &f.q)
                    || f.channel_id.as_ref().is_some_and(|s| !valid_id(s, true))
                    || f.video_id.as_ref().is_some_and(|s| !valid_id(s, false))
                    || f.min_duration.is_some_and(|n| n > 86400)
                    || f.max_duration.is_some_and(|n| n > 86400)
                    || matches!((f.min_duration,f.max_duration),(Some(a),Some(b)) if a>b)
                    || f.min_views.as_ref().is_some_and(|s| {
                        s.is_empty() || s.len() > 15 || !s.bytes().all(|b| b.is_ascii_digit())
                    })
                    || [&f.published_after, &f.published_before]
                        .into_iter()
                        .flatten()
                        .any(|s| !date(s))
                {
                    return Err(input());
                }
                if let (Some(a), Some(b)) = (&f.published_after, &f.published_before) {
                    let parse = |s: &str| {
                        time::OffsetDateTime::parse(
                            s,
                            &time::format_description::well_known::Rfc3339,
                        )
                    };
                    if parse(a).map_err(|_| input())? > parse(b).map_err(|_| input())? {
                        return Err(input());
                    }
                }
                query
                    .append_pair("page", &f.page.to_string())
                    .append_pair("pageSize", "20")
                    .append_pair("q", f.q.trim())
                    .append_pair("sort", f.sort.wire());
                if let Some(v) = &f.genre {
                    query.append_pair("genre", v.wire());
                }
                for (key, v) in [
                    ("channelId", &f.channel_id),
                    ("videoId", &f.video_id),
                    ("publishedAfter", &f.published_after),
                    ("publishedBefore", &f.published_before),
                    ("minViews", &f.min_views),
                ] {
                    if let Some(v) = v {
                        query.append_pair(key, v);
                    }
                }
                for (key, v) in [
                    ("minDuration", f.min_duration),
                    ("maxDuration", f.max_duration),
                ] {
                    if let Some(v) = v {
                        query.append_pair(key, &v.to_string());
                    }
                }
            }
        }
        Ok(format!("{base}/videos?{}", query.finish()))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceVideo {
    pub id: String,
    pub channel_id: String,
    pub channel_title: String,
    pub title: String,
    pub description: String,
    pub thumbnail: Option<String>,
    pub url: String,
    pub duration_seconds: Option<u64>,
    pub view_count: Option<String>,
    pub published_at: String,
    pub language: Option<String>,
    pub fetched_at: String,
    pub curated_title: Option<String>,
    pub genre: ResourceGenre,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogVideo {
    pub id: String,
    pub channel_id: String,
    pub channel_title: String,
    pub title: String,
    pub description: String,
    pub thumbnail: Option<String>,
    pub url: String,
    pub duration_seconds: Option<u64>,
    pub view_count: Option<String>,
    pub published_at: String,
    pub language: Option<String>,
    pub fetched_at: String,
    pub curated_title: Option<String>,
    pub genre: ResourceGenre,
    pub catalog_published_at: Option<String>,
    pub first_ingested_at: String,
    pub expires_at: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceChannel {
    pub id: String,
    pub title: String,
    pub description: String,
    pub thumbnail: Option<String>,
    pub url: String,
    pub subscriber_count: Option<String>,
    pub video_count: Option<String>,
    pub fetched_at: String,
    pub published_count: u64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourcePage<T> {
    pub items: Vec<T>,
    pub page: u32,
    pub page_size: u32,
    pub total: u64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub discovery: Option<DiscoveryContext>,
    #[serde(flatten)]
    pub page: ResourcePage<CatalogVideo>,
    pub server_time: String,
    pub valid_until: String,
    pub valid_for_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache: Option<CatalogCacheInfo>,
}
impl std::ops::Deref for CatalogPage {
    type Target = ResourcePage<CatalogVideo>;
    fn deref(&self) -> &Self::Target {
        &self.page
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope<T> {
    protocol_version: u32,
    profile: String,
    resource_library_version: u32,
    data: ResourcePage<T>,
}
#[derive(Debug, Serialize)]
#[serde(tag = "kind", content = "data", rename_all = "snake_case")]
pub enum ResourceData {
    Summary(ResourceSummary),
    Videos(CatalogPage),
    Discovery(CatalogPage),
    Video(ResourcePage<ResourceVideo>),
    Channels(ResourcePage<ResourceChannel>),
    Channel(ResourcePage<ResourceChannel>),
}
#[derive(Debug, Serialize)]
pub struct ResourceResult {
    pub scope: String,
    pub request_id: String,
    pub result: ResourceData,
}

fn count(v: &Option<String>) -> bool {
    v.as_ref()
        .is_none_or(|s| !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit()))
}
pub fn youtube_thumbnail_host(host: Option<&str>) -> bool {
    matches!(
        host,
        Some("i.ytimg.com" | "img.youtube.com" | "yt3.ggpht.com" | "yt3.googleusercontent.com")
    ) || host
        .and_then(|host| host.strip_suffix(".ytimg.com"))
        .is_some_and(|host| matches!(host.as_bytes(), [b'i', b'1'..=b'9']))
}
pub(super) fn image_url(v: &Option<String>) -> bool {
    v.as_ref().is_none_or(|v| {
        url::Url::parse(v).is_ok_and(|u| {
            u.scheme() == "https"
                && u.username().is_empty()
                && u.password().is_none()
                && u.port().is_none()
                && youtube_thumbnail_host(u.host_str())
        })
    })
}
fn source_url(v: &str, id: &str, channel: bool) -> bool {
    url::Url::parse(v).is_ok_and(|u| {
        if u.scheme() != "https"
            || !u.username().is_empty()
            || u.password().is_some()
            || u.port().is_some()
            || u.fragment().is_some()
            || !matches!(u.host_str(), Some("www.youtube.com" | "youtube.com"))
        {
            return false;
        }
        if channel {
            u.path() == format!("/channel/{id}") && u.query().is_none()
        } else {
            u.path() == "/watch"
                && u.query_pairs().collect::<Vec<_>>() == vec![("v".into(), id.into())]
        }
    })
}
trait Checked {
    fn checked(&self) -> bool;
    fn id(&self) -> &str;
}
impl Checked for ResourceVideo {
    fn checked(&self) -> bool {
        valid_id(&self.id, false)
            && valid_id(&self.channel_id, true)
            && count(&self.view_count)
            && image_url(&self.thumbnail)
            && source_url(&self.url, &self.id, false)
            && date(&self.published_at)
            && date(&self.fetched_at)
            && self
                .duration_seconds
                .is_none_or(|n| n <= 9_007_199_254_740_991)
    }
    fn id(&self) -> &str {
        &self.id
    }
}
impl Checked for CatalogVideo {
    fn checked(&self) -> bool {
        valid_id(&self.id, false)
            && valid_id(&self.channel_id, true)
            && count(&self.view_count)
            && image_url(&self.thumbnail)
            && source_url(&self.url, &self.id, false)
            && date(&self.published_at)
            && date(&self.fetched_at)
            && self.catalog_published_at.as_ref().is_none_or(|s| date(s))
            && date(&self.first_ingested_at)
            && date(&self.expires_at)
            && self
                .duration_seconds
                .is_none_or(|n| n <= 9_007_199_254_740_991)
    }
    fn id(&self) -> &str {
        &self.id
    }
}
impl Checked for ResourceChannel {
    fn checked(&self) -> bool {
        valid_id(&self.id, true)
            && count(&self.subscriber_count)
            && count(&self.video_count)
            && image_url(&self.thumbnail)
            && source_url(&self.url, &self.id, true)
            && date(&self.fetched_at)
            && self.published_count <= 9_007_199_254_740_991
    }
    fn id(&self) -> &str {
        &self.id
    }
}
fn decode<T: for<'de> Deserialize<'de> + Checked>(
    body: Value,
    profile: &str,
    page: Option<u32>,
    id: Option<&str>,
) -> Result<ResourcePage<T>> {
    let e: Envelope<T> = serde_json::from_value(body).map_err(|_| invalid())?;
    let d = e.data;
    if e.protocol_version != 5
        || e.resource_library_version != 1
        || e.profile != profile
        || d.page == 0
        || d.page > 100000
        || d.page_size == 0
        || d.page_size > 100
        || d.items.len() > d.page_size as usize
        || d.total > 9_007_199_254_740_991
        || d.total < (d.items.len() as u64)
        || page.is_some_and(|p| d.page != p || d.page_size != 20)
        || d.items.iter().any(|v| !v.checked())
        || d.items
            .iter()
            .map(Checked::id)
            .collect::<std::collections::BTreeSet<_>>()
            .len()
            != d.items.len()
        || id.is_some_and(|id| d.items.len() != 1 || d.items[0].id() != id)
    {
        return Err(invalid());
    }
    Ok(d)
}
pub(super) fn decode_result(
    query: &ResourceQuery,
    mut body: Value,
    profile: &str,
) -> Result<ResourceData> {
    if matches!(query, ResourceQuery::Summary) {
        return summary::decode(body, profile).map(ResourceData::Summary);
    }
    let fields: &[&str] = match query {
        ResourceQuery::Video { .. } | ResourceQuery::Videos { .. } => &[
            "id",
            "channelId",
            "channelTitle",
            "title",
            "description",
            "thumbnail",
            "url",
            "durationSeconds",
            "viewCount",
            "publishedAt",
            "language",
            "fetchedAt",
            "curatedTitle",
            "genre",
        ],
        _ => &[
            "id",
            "title",
            "description",
            "thumbnail",
            "url",
            "subscriberCount",
            "videoCount",
            "fetchedAt",
            "publishedCount",
        ],
    };
    if body["data"]["items"].as_array().is_some_and(|items| {
        items
            .iter()
            .any(|v| fields.iter().any(|k| v.get(k).is_none()))
    }) {
        return Err(invalid());
    }
    Ok(match query {
        ResourceQuery::Videos { filters } => {
            let object = body.as_object_mut().ok_or_else(invalid)?;
            let server_time = object
                .remove("serverTime")
                .and_then(|v| v.as_str().map(str::to_owned))
                .ok_or_else(invalid)?;
            let valid_until = object
                .remove("validUntil")
                .and_then(|v| v.as_str().map(str::to_owned))
                .ok_or_else(invalid)?;
            let millis = |s: &str| -> Result<i128> {
                if !date(s) {
                    return Err(invalid());
                }
                Ok(
                    time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                        .map_err(|_| invalid())?
                        .unix_timestamp_nanos()
                        / 1_000_000,
                )
            };
            let server = millis(&server_time)?;
            let until = millis(&valid_until)?;
            // Missing is a contract mismatch, whereas explicit null is a valid historical date.
            if body["data"]["items"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v.get("catalogPublishedAt").is_none()))
            {
                return Err(invalid());
            }
            let page: ResourcePage<CatalogVideo> = decode(body, profile, Some(filters.page), None)?;
            let mut earliest = None;
            for item in &page.items {
                let first = millis(&item.first_ingested_at)?;
                let expires = millis(&item.expires_at)?;
                if first > server
                    || expires <= server
                    // Rolling display lease, or the exact legacy ingestion deadline.
                    || (expires - server != 300_000 && expires - first != 7 * 86_400_000)
                    || item
                        .catalog_published_at
                        .as_ref()
                        .is_some_and(|v| millis(v).map_or(true, |at| at > server))
                {
                    return Err(invalid());
                }
                earliest = Some(earliest.map_or(expires, |at: i128| at.min(expires)));
            }
            if until != earliest.unwrap_or(server) {
                return Err(invalid());
            }
            let valid_for_ms = u64::try_from(until - server).map_err(|_| invalid())?;
            if page.items.iter().any(|v| {
                filters.video_id.as_ref().is_some_and(|id| id != &v.id)
                    || filters
                        .channel_id
                        .as_ref()
                        .is_some_and(|id| id != &v.channel_id)
            }) {
                return Err(invalid());
            }
            ResourceData::Videos(CatalogPage {
                discovery: None,
                page,
                server_time,
                valid_until,
                valid_for_ms,
                cache: None,
            })
        }
        ResourceQuery::Discovery { .. } | ResourceQuery::Summary => return Err(input()),
        ResourceQuery::Video { id } => ResourceData::Video(decode(body, profile, None, Some(id))?),
        ResourceQuery::Channels { page, .. } => {
            ResourceData::Channels(decode(body, profile, Some(*page), None)?)
        }
        ResourceQuery::Channel { id } => {
            ResourceData::Channel(decode(body, profile, None, Some(id))?)
        }
    })
}

/// Retry-After seconds or IMF-fixdate; no response body or URL enters diagnostics.
pub fn resource_retry_after(value: &str) -> Option<std::time::Duration> {
    if let Ok(seconds) = value.trim().parse::<u64>() {
        return Some(std::time::Duration::from_secs(seconds));
    }
    let value = value.strip_suffix(" GMT")?;
    let format = time::format_description::parse_borrowed::<2>(
        "[weekday repr:short], [day] [month repr:short] [year] [hour]:[minute]:[second]",
    )
    .ok()?;
    let at = time::PrimitiveDateTime::parse(value, &format)
        .ok()?
        .assume_utc();
    let seconds = (at - time::OffsetDateTime::now_utc())
        .whole_seconds()
        .max(0);
    Some(std::time::Duration::from_secs(seconds as u64))
}

#[cfg(test)]
mod tests;
