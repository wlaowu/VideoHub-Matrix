//! Only the three reads whose transport is pinned in the API inventory.
//! Unsupported sources are stopped before authorization. No SDK retry or fallback URL.
use super::*;
use crate::receipt::http_error;
use reqwest::{Client, RequestBuilder, Url};
use serde_json::value::RawValue;

const SEARCH: &str = "https://api.tikhub.io/api/v1/douyin/search/fetch_video_search_v5";
const PROFILE: &str = "https://api.tikhub.io/api/v1/douyin/web/handler_user_profile";
const CATALOG: &str = "https://api.tikhub.io/api/v1/douyin/app/v3/fetch_user_post_videos";

pub(super) fn supported(intent: &Intent) -> bool {
    match (&*intent.endpoint, &intent.position) {
        ("mock.discovery.page", Position::V5 { .. }) => {
            intent.params["query"].as_str().is_some_and(|q| {
                !q.starts_with("HOT:") && !q.starts_with("SIMILAR:") && !q.starts_with("RELATED:")
            })
        }
        ("mock.creator.profile", Position::App { cursor }) => cursor == "0",
        ("mock.catalog.page", Position::App { cursor }) => cursor
            .parse::<u64>()
            .is_ok_and(|n| n.to_string() == *cursor),
        _ => false,
    }
}

fn build(client: &Client, i: &Intent) -> io::Result<RequestBuilder> {
    if !supported(i) {
        return Err(invalid());
    }
    if let Position::V5 {
        offset,
        search_id,
        backtrace,
        page,
    } = &i.position
    {
        // Preserve the provider's opaque decimal string when a JSON number
        // would change it. Page is the only counter.
        let offset = offset
            .parse::<u64>()
            .ok()
            .filter(|n| n.to_string() == *offset)
            .map_or_else(|| json!(offset), |n| json!(n));
        let params = json!({"keyword":i.params["query"],"offset":offset,"search_id":search_id,"backtrace":backtrace,"page":page});
        return Ok(client
            .post(SEARCH)
            .header("Content-Type", "application/json")
            .body(params.to_string()));
    }
    let mut url = Url::parse(if i.endpoint == "mock.catalog.page" {
        CATALOG
    } else {
        PROFILE
    })
    .map_err(|_| invalid())?;
    url.query_pairs_mut().append_pair(
        "sec_user_id",
        i.params["secUserId"].as_str().ok_or_else(invalid)?,
    );
    if i.endpoint == "mock.catalog.page"
        && let Position::App { cursor } = &i.position
    {
        url.query_pairs_mut()
            .append_pair("max_cursor", cursor)
            .append_pair("count", "20")
            .append_pair("sort_type", "0")
            .append_pair("channel", "normal");
    }
    Ok(client.get(url))
}

#[cfg(test)]
tokio::task_local! {static LOOPBACK: std::net::SocketAddr;}

pub(super) async fn send(
    client: &Client,
    key: &str,
    i: &Intent,
    policy: &crate::foundation::RequestPolicy,
    breaker: &mut crate::foundation::CircuitBreaker,
) -> io::Result<Response> {
    let now = time::OffsetDateTime::now_utc().unix_timestamp_nanos() as u64 / 1_000_000;
    if !breaker.allow(now) {
        return Err(io::ErrorKind::WouldBlock.into());
    }
    let request = build(client, i)?
        .timeout(policy.total_timeout())
        .bearer_auth(key)
        .build()
        .map_err(http_error)?;
    // Unit-test binaries can never contact the public provider. The only test
    // transport rewrites the origin after the actual request was built.
    #[cfg(test)]
    let request = {
        let address = LOOPBACK.try_with(|a| *a).map_err(|_| invalid())?;
        if !address.ip().is_loopback() {
            return Err(invalid());
        }
        let mut req = request;
        let mut url = Url::parse(&format!("http://{address}")).map_err(|_| invalid())?;
        url.set_path(req.url().path());
        url.set_query(req.url().query());
        *req.url_mut() = url;
        req
    };
    let mut res = match client.execute(request).await {
        Ok(response) => {
            breaker.success();
            response
        }
        Err(error) => {
            breaker.failure(now);
            return Err(http_error(error));
        }
    };
    let status = res.status().as_u16();
    let retry_after = res
        .headers()
        .get("retry-after")
        .and_then(|h| h.to_str().ok())
        .map(str::to_owned);
    let scope = match res
        .headers()
        .get("x-ratelimit-scope")
        .and_then(|value| value.to_str().ok())
    {
        Some("endpoint") => Some("endpoint"),
        Some("account") => Some("account"),
        _ => None,
    };
    // Never read an error body or follow an upstream link.
    let mut body = Vec::new();
    if status == 200 {
        while let Some(chunk) = res.chunk().await.map_err(http_error)? {
            if body.len() + chunk.len() > 8 * 1024 * 1024 {
                return Err(invalid());
            }
            body.extend_from_slice(&chunk);
        }
        body = serde_json::to_vec(&normalize(&body, i)?)?;
    }
    Ok(Response {
        status,
        body,
        retry_after,
        scope,
    })
}

// Deserialize identities before any JSON-number conversion. Duplicate typed
// fields, exponents, signed numbers and fractional identifiers fail closed.
#[derive(Deserialize)]
struct Envelope {
    code: u16,
    request_id: String,
    cache_url: Option<String>,
    data: Box<RawValue>,
}
#[derive(Deserialize)]
struct Author {
    uid: Box<RawValue>,
    sec_uid: String,
    nickname: Option<String>,
    unique_id: Option<String>,
}
#[derive(Deserialize)]
struct User {
    status_code: i32,
    user: Author,
}
#[derive(Deserialize)]
struct Search {
    status_code: i32,
    has_more: u8,
    pagination: Option<Pagination>,
    data: Vec<Hit>,
}
#[derive(Deserialize)]
struct Hit {
    aweme_info: Video,
}
#[derive(Deserialize)]
struct Video {
    series_info: Option<Series>,
    aweme_id: Box<RawValue>,
    author: Author,
}
#[derive(Deserialize)]
struct Pagination {
    offset: Box<RawValue>,
    search_id: String,
    backtrace: String,
}
#[derive(Deserialize)]
struct Posts {
    status_code: i32,
    has_more: u8,
    max_cursor: Box<RawValue>,
    aweme_list: Vec<Box<RawValue>>,
}
#[derive(Deserialize)]
struct Post {
    series_info: Option<Series>,
    aweme_id: Box<RawValue>,
    author: Author,
    desc: Option<String>,
    duration: Option<i32>,
    create_time: Option<i64>,
    is_top: Option<Value>,
    mix_info: Option<Mix>,
}
#[derive(Deserialize)]
struct Mix {
    mix_id: Option<Box<RawValue>>,
    mix_name: Option<String>,
}

#[derive(Deserialize)]
struct Series {
    series_id: Option<Box<RawValue>>,
}

// An empty or zero-valued structure is not platform evidence. Never
// classify from series_paid_info, a name present even on ordinary posts.
fn series_id(info: &Option<Series>) -> io::Result<Option<String>> {
    info.as_ref()
        .and_then(|s| s.series_id.as_ref())
        .filter(|v| v.get() != r#""""#)
        .map(|raw| digits(raw))
        .transpose()
        .map(|id| id.filter(|s| s.bytes().any(|b| b != b'0')))
}

fn episode(title: &str) -> Option<i32> {
    let mut markers = title.match_indices('第').filter_map(|(index, _)| {
        let candidate = title[index..].strip_prefix('第')?;
        let digits = candidate
            .get(..candidate.floor_char_boundary(48.min(candidate.len())))?
            .split_once('集')?
            .0
            .trim();
        digits
            .bytes()
            .all(|c| c.is_ascii_digit())
            .then(|| digits.parse::<i32>().ok())
            .flatten()
            .filter(|n| *n > 0)
    });
    let value = markers.next()?;
    markers.all(|n| n == value).then_some(value)
}

fn digits(raw: &RawValue) -> io::Result<String> {
    let s = if raw.get().starts_with('"') {
        serde_json::from_str::<String>(raw.get()).map_err(|_| invalid())?
    } else {
        raw.get().to_owned()
    };
    if !model::decimal(&s) {
        return Err(invalid());
    }
    Ok(s)
}

fn normalize(bytes: &[u8], i: &Intent) -> io::Result<Value> {
    let root: Envelope = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    if root.code != 200 || !valid_id(&root.request_id) || !supported(i) {
        return Err(invalid());
    }
    let data = root.data.get();
    let mut next = Value::Null;
    let mut items = Vec::new();
    let mut leads = Vec::new();
    let mut types = Vec::new();
    let more = match (&*i.endpoint, &i.position) {
        ("mock.creator.profile", _) => {
            let User { status_code, user } = serde_json::from_str(data).map_err(|_| invalid())?;
            if status_code != 0 || i.params["secUserId"] != user.sec_uid {
                return Err(invalid());
            }
            items.push(
                json!({"platform":"douyin","source":"IMPORT","creatorUid":digits(&user.uid)?,
             "secUserId":user.sec_uid,"displayName":user.nickname.ok_or_else(invalid)?}),
            );
            false
        }
        ("mock.discovery.page", Position::V5 { page, .. }) => {
            let result: Search = serde_json::from_str(data).map_err(|_| invalid())?;
            if result.status_code != 0 || result.has_more > 1 || result.data.len() > 10 {
                return Err(invalid());
            }
            let mut seen = std::collections::HashMap::new();
            let mut authors = std::collections::HashMap::new();
            let nonempty = !result.data.is_empty();
            for Hit { aweme_info: v } in result.data {
                if series_id(&v.series_info)?.is_some() {
                    continue;
                }
                let uid = digits(&v.author.uid)?;
                let work = digits(&v.aweme_id)?;
                if !valid_id(&v.author.sec_uid) {
                    return Err(invalid());
                }
                if let Some(old) = authors.insert(work.clone(), uid.clone()) {
                    if old != uid {
                        return Err(invalid());
                    }
                } else {
                    let mut lead = json!({"uid":uid,"secUserId":v.author.sec_uid,"workId":work});
                    if let Some(account) = v.author.unique_id.filter(|s| {
                        !s.is_empty()
                            && s.len() <= 256
                            && s.bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
                    }) {
                        lead["account"] = json!(account);
                    }
                    if let Some(name) = v.author.nickname.filter(|s| {
                        !s.trim().is_empty() && s.len() <= 256 && !s.contains(char::is_control)
                    }) {
                        lead["name"] = json!(name);
                    }
                    leads.push(lead);
                }
                if let Some(old) = seen.insert(uid.clone(), v.author.sec_uid.clone()) {
                    if old != v.author.sec_uid {
                        return Err(invalid());
                    }
                    continue;
                }
                items.push(json!({"platform":"douyin","source":"SEARCH","creatorUid":uid}));
            }
            if nonempty && items.is_empty() {
                return Err(invalid());
            }
            if result.has_more == 1 {
                let p = result.pagination.ok_or_else(invalid)?;
                next = json!({"offset":digits(&p.offset)?,"search_id":p.search_id,"backtrace":p.backtrace,"page":page+1});
            }
            result.has_more == 1
        }
        ("mock.catalog.page", _) => {
            let posts: Posts = serde_json::from_str(data).map_err(|_| invalid())?;
            if posts.status_code != 0 || posts.has_more > 1 || posts.aweme_list.len() > 20 {
                return Err(invalid());
            }
            let nonempty = !posts.aweme_list.is_empty();
            for (index, raw) in posts.aweme_list.into_iter().enumerate() {
                let work = serde_json::from_str::<Post>(raw.get())
                    .ok()
                    .and_then(|work| {
                        let id = digits(&work.aweme_id).ok()?;
                        (digits(&work.author.uid).ok().as_deref()
                            == i.params["creatorUid"].as_str()
                            && work.author.sec_uid == i.params["secUserId"])
                            .then_some((work, id))
                    });
                let Some((work, id)) = work else {
                    // Keep the original index and a bounded digest only. No
                    // arbitrary supplier payload enters Matrix or the catalog.
                    let hash = ring::digest::digest(&ring::digest::SHA256, raw.get().as_bytes());
                    let hex = hash
                        .as_ref()
                        .iter()
                        .map(|v| format!("{v:02x}"))
                        .collect::<String>();
                    items.push(json!({"sourceDigest":format!("sha256:{hex}")}));
                    continue;
                };
                let published = work
                    .create_time
                    .and_then(|t| OffsetDateTime::from_unix_timestamp(t).ok())
                    .and_then(|t| {
                        t.format(time::macros::format_description!(
                            "[year]-[month]-[day]T[hour]:[minute]:[second].000Z"
                        ))
                        .ok()
                    })
                    .filter(|t| videohub_matrix_core::collection::valid_timestamp(t));
                let mix = work
                    .mix_info
                    .as_ref()
                    .and_then(|m| m.mix_id.as_ref())
                    .and_then(|v| digits(v).ok());
                let series = series_id(&work.series_info)?;
                let kind = match (&series, &mix) {
                    (Some(_), None) => "PLATFORM",
                    (Some(_), Some(_)) => "REVIEW",
                    (None, Some(_)) => "MIX",
                    (None, None) => "UNVERIFIED",
                };
                types.push(
                    json!({"workId":id,"kind":kind,"index":index,"seriesId":series,"mixId":mix}),
                );
                if series.is_some() {
                    continue;
                }
                let desc = work.desc.filter(|t| {
                    !t.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                        .is_empty()
                        && !t.contains('\0')
                });
                let mut item = json!({"workId":id,"title":desc,"publishedAt":published,"episode":desc.as_deref().and_then(episode),"durationMs":work.duration.filter(|v|*v>0),"mixId":mix});
                if let Some(mix_name) = work
                    .mix_info
                    .and_then(|m| m.mix_name)
                    .map(|s| s.trim().to_owned())
                    .filter(|s| !s.is_empty() && s.len() <= 256 && !s.contains(char::is_control))
                {
                    item["mixName"] = json!(mix_name);
                }
                if let Some(v) = work.is_top.and_then(|v| match v.as_u64() {
                    Some(0) => Some(false),
                    Some(1) => Some(true),
                    _ => v.as_bool(),
                }) {
                    item["pinned"] = json!(v);
                }
                items.push(item);
            }
            // A page filtered to zero must never trigger empty-page retry or completion.
            if nonempty && items.is_empty() {
                return Err(invalid());
            }
            next = json!({"cursor":digits(&posts.max_cursor)?});
            posts.has_more == 1
        }
        _ => return Err(invalid()),
    };
    let mut page = json!({"providerRequestId":root.request_id,"items":items,"hasMore":more,"nextPosition":next});
    if !leads.is_empty() {
        page["localLeads"] = json!(leads);
    }
    if !types.is_empty() {
        page["localTypes"] = json!(types);
    }
    // Never copy a signed URL into a receipt. An unverified cache prevents
    // claiming cacheMissing even after a crash and restart.
    if root.cache_url.is_some_and(|s| !s.is_empty()) {
        page["cachePresent"] = json!(true);
    }
    videohub_matrix_core::collection::Page::paired_provider(&page, i)?;
    Ok(page)
}

#[cfg(test)]
mod tests;
