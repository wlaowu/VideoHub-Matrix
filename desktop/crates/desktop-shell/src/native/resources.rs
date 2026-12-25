use std::{
    sync::{
        Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{
    Error, ResourceHttpReply, ResourceHttpRequest, ResourceTransport, Result,
};

pub(crate) struct ResourceHttp;
static LIMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
static NEXT: OnceLock<Mutex<Instant>> = OnceLock::new();
const MAX_BODY: usize = 8 * 1024 * 1024;

fn timeout() -> Error {
    Error::business("resource_timeout", "读取资源超时，请稍后重试。")
}
fn network(e: reqwest::Error) -> Error {
    if e.is_timeout() {
        timeout()
    } else {
        Error::business(
            "resource_network",
            "暂时无法连接资源服务，请检查网络后重试。",
        )
    }
}
async fn attempt(
    client: &reqwest::Client,
    r: &ResourceHttpRequest<'_>,
) -> Result<(ResourceHttpReply, Option<Duration>)> {
    let _permit = LIMIT
        .acquire()
        .await
        .map_err(|_| Error::business("resource_busy", "资源读取繁忙。"))?;
    let start = {
        let mut next = NEXT
            .get_or_init(|| Mutex::new(Instant::now()))
            .lock()
            .map_err(|e| Error::internal("resource rate limiter", e))?;
        let start = (*next).max(Instant::now());
        *next = start + Duration::from_millis(500);
        start
    };
    tokio::time::sleep_until(start.into()).await;
    let mut request = client
        .get(format!("{}/api/v5{}", r.origin, r.path))
        .header("Accept", "application/json")
        .header("Cache-Control", "no-store");
    if let Some(token) = r.token {
        request = request.bearer_auth(token);
    }
    let mut response = request.send().await.map_err(network)?;
    let status = response.status().as_u16();
    if (300..400).contains(&status) {
        return Err(Error::business(
            "resource_redirect",
            "资源服务发生重定向，请核对服务地址。",
        ));
    }
    let retry = response
        .headers()
        .get("retry-after")
        .and_then(|s| s.to_str().ok())
        .and_then(videobuddy_youtube_core::publisher::resource_retry_after);
    let request_id = response
        .headers()
        .get("x-videobuddy-request-id")
        .and_then(|s| s.to_str().ok())
        .filter(|s| {
            s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
        })
        .map(str::to_owned);
    let opaque = || {
        (
            ResourceHttpReply {
                status,
                body: serde_json::Value::Null,
                request_id: request_id.clone(),
            },
            retry,
        )
    };
    if !response
        .headers()
        .get("content-type")
        .and_then(|s| s.to_str().ok())
        .is_some_and(|s| {
            s.split(';')
                .next()
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json"))
        })
    {
        if status >= 500 {
            return Err(Error::business(
                "resource_network",
                "资源服务暂不可用，请稍后重试。",
            ));
        }
        if matches!(status, 401 | 403 | 429) {
            return Ok(opaque());
        }
        return Err(Error::business(
            "resource_protocol",
            "资源服务返回了非 JSON 内容，请联系服务提供方。",
        ));
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_BODY as u64)
    {
        if matches!(status, 401 | 403 | 429) {
            return Ok(opaque());
        }
        return Err(Error::business(
            "resource_protocol",
            "资源响应过大，请联系服务提供方。",
        ));
    }
    let mut bytes = Vec::new();
    loop {
        let chunk = match response.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(_) if matches!(status, 401 | 403 | 429) => return Ok(opaque()),
            Err(error) => return Err(network(error)),
        };
        if bytes.len() + chunk.len() > MAX_BODY {
            if matches!(status, 401 | 403 | 429) {
                return Ok(opaque());
            }
            return Err(Error::business(
                "resource_protocol",
                "资源响应过大，请联系服务提供方。",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = match serde_json::from_slice(&bytes) {
        Ok(body) => body,
        // A gateway denial remains authoritative even when its body is not the
        // platform envelope. Never retain protected content after such a denial.
        Err(_) if matches!(status, 401 | 403 | 429) => serde_json::Value::Null,
        Err(_) => {
            return Err(Error::business(
                "resource_protocol",
                "资源资料格式不兼容，请联系服务提供方。",
            ));
        }
    };
    Ok((
        ResourceHttpReply {
            status,
            body,
            request_id,
        },
        retry,
    ))
}
fn finish(
    result: Result<(ResourceHttpReply, Option<Duration>)>,
    path: &str,
) -> Result<ResourceHttpReply> {
    let (reply, retry) = result?;
    if path.contains("/catalog/") && reply.status == 429 {
        return Err(
            Error::business("resource_rate_limited", "读取过于频繁，请稍后重试。")
                .with_retry_after(retry.unwrap_or(Duration::from_secs(1))),
        );
    }
    Ok(reply)
}
impl ResourceTransport for ResourceHttp {
    fn get(&self, r: ResourceHttpRequest<'_>, stop: &AtomicBool) -> Result<ResourceHttpReply> {
        let origin = url::Url::parse(r.origin)
            .map_err(|_| Error::business("resource_protocol", "资源服务地址无效。"))?;
        let loopback_test = cfg!(any(test, feature = "native-verification"))
            && origin.scheme() == "http"
            && origin.host_str() == Some("127.0.0.1");
        if origin.scheme() != "https" && !loopback_test {
            return Err(Error::business(
                "resource_protocol",
                "资源服务必须使用 HTTPS。",
            ));
        }
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| Error::internal("resource runtime", e))?;
        runtime.block_on(async {
            let operation=async {
                let mut builder=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(12));
                if !r.proxy.is_empty(){builder=builder.proxy(reqwest::Proxy::all(r.proxy).map_err(network)?);}
                let client=builder.build().map_err(network)?;
                for n in 0..2 {
                    let result=attempt(&client,&r).await;
                    let delay=match &result {
                        Ok((reply,retry)) if n==0 && reply.status==429 => Some(retry.unwrap_or(Duration::from_secs(1))),
                        Ok((reply,_)) if n==0 && matches!(reply.status,500..=599) && !matches!(reply.body["code"].as_str(),Some("RESOURCE_DISABLED"|"RESOURCE_MIGRATION_REQUIRED"))=>Some(Duration::from_millis(350+(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().subsec_nanos()%150) as u64)),
                        Err(e) if n==0 && matches!(e.code.as_str(),"resource_network"|"resource_timeout")=>Some(Duration::from_millis(400)),
                        _=>None,
                    };
                    if let Some(delay)=delay {
                        if Instant::now().checked_add(delay).is_none_or(|t|t>=r.deadline){
                            if matches!(&result, Ok((reply,_)) if reply.status==429) {return finish(result,r.path);}
                            return Err(timeout());
                        }
                        tokio::time::sleep(delay).await;
                    } else {
                        return finish(result,r.path);
                    }
                }
                Err(timeout())
            };
            let cancelled=async {loop {if stop.load(Ordering::SeqCst){break;}tokio::time::sleep(Duration::from_millis(25)).await;}};
            tokio::select! {biased; _=cancelled=>Err(Error::business("resource_cancelled","已取消资源读取。")), _=tokio::time::sleep_until(r.deadline.into())=>Err(timeout()), result=operation=>result}
        })
    }
}

#[cfg(test)]
mod tests;
