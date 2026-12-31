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
        ("mock.discovery.page", Position::V5 { .. }) => intent.params["query"]
            .as_str()
            .is_some_and(|q| !q.starts_with("HOT:") && !q.starts_with("SIMILAR:")),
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
        let offset = offset.parse::<u64>().map_err(|_| invalid())?;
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

pub(super) async fn send(client: &Client, key: &str, i: &Intent) -> io::Result<Response> {
    let request = build(client, i)?
        .timeout(Duration::from_secs(12))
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
    let mut res = client.execute(request).await.map_err(http_error)?;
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
    aweme_list: Vec<Post>,
}
#[derive(Deserialize)]
struct Post {
    aweme_id: Box<RawValue>,
    author: Author,
    desc: String,
    duration: i32,
    create_time: i64,
    mix_info: Option<Mix>,
}
#[derive(Deserialize)]
struct Mix {
    mix_id: Box<RawValue>,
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
            for Hit { aweme_info: v } in result.data {
                let uid = digits(&v.author.uid)?;
                if digits(&v.aweme_id).is_err() || !valid_id(&v.author.sec_uid) {
                    return Err(invalid());
                }
                if let Some(old) = seen.insert(uid.clone(), v.author.sec_uid.clone()) {
                    if old != v.author.sec_uid {
                        return Err(invalid());
                    }
                    continue;
                }
                items.push(json!({"platform":"douyin","source":"SEARCH","creatorUid":uid}));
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
            for work in posts.aweme_list {
                if digits(&work.author.uid)? != i.params["creatorUid"]
                    || work.author.sec_uid != i.params["secUserId"]
                {
                    return Err(invalid());
                }
                let published = OffsetDateTime::from_unix_timestamp(work.create_time)
                    .map_err(|_| invalid())?
                    .format(time::macros::format_description!(
                        "[year]-[month]-[day]T[hour]:[minute]:[second].000Z"
                    ))
                    .map_err(|_| invalid())?;
                let mix = work.mix_info.map(|m| digits(&m.mix_id)).transpose()?;
                items.push(json!({"workId":digits(&work.aweme_id)?,"title":work.desc,"publishedAt":published,
                 "episode":null,"durationMs":work.duration,"mixId":mix}));
            }
            next = json!({"cursor":digits(&posts.max_cursor)?});
            posts.has_more == 1
        }
        _ => return Err(invalid()),
    };
    let mut page = json!({"providerRequestId":root.request_id,"items":items,"hasMore":more,"nextPosition":next});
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
