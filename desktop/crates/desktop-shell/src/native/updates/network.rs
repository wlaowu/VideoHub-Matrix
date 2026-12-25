use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tokio::io::AsyncWriteExt;
use videobuddy_youtube_core::publisher::{Error, Result};
mod transfer;
pub(super) use transfer::Transfer;
#[cfg(test)]
mod tests;

#[derive(Default)]
pub(super) struct Cancellation {
    flag: AtomicBool,
    notify: tokio::sync::Notify,
}
impl Cancellation {
    pub(super) fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
    }
    pub(super) fn cancel(&self) {
        self.flag.store(true, Ordering::SeqCst);
        self.notify.notify_one();
    }
    pub(super) async fn wait(&self) {
        if !self.flag.load(Ordering::SeqCst) {
            self.notify.notified().await;
        }
    }
}

pub(super) async fn client(app: &tauri::AppHandle, url: &str) -> Result<reqwest::Client> {
    use tauri::Manager;

    let app = app.clone();
    let target = url.to_owned();
    // Neither the workspace lock nor Windows proxy discovery belongs on the async worker.
    let resolve = tauri::async_runtime::spawn_blocking(move || {
        let publisher = app.state::<super::PublisherState>();
        let saved = match &publisher.0 {
            Ok(desktop) => desktop.update_proxy()?,
            // A broken workspace must still be able to download a repair before login.
            Err(_) => None,
        };
        client_for(saved.as_deref(), || system_route(&target))
    });
    tokio::time::timeout(Duration::from_secs(15), resolve)
        .await
        .map_err(|_| Error::business("update_timeout", "读取更新网络配置超时，请稍后重试。"))?
        .map_err(|e| Error::internal("update network configuration", e))?
}

fn system_route(_target: &str) -> Result<Option<String>> {
    #[cfg(windows)]
    if !["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
        .iter()
        .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
    {
        let address = url::Url::parse(_target).map_err(|_| invalid_proxy())?;
        return crate::native::system_proxy::system_route(&address).map_err(|_| {
            Error::business("update_proxy", "无法读取系统代理，请检查网络设置后重试。")
        });
    }
    // Keep reqwest's existing environment proxy and NO_PROXY behavior.
    Ok(None)
}

fn invalid_proxy() -> Error {
    Error::business("update_proxy", "更新代理地址无效，请检查网络设置后重试。")
}

fn client_for(
    saved: Option<&str>,
    system: impl FnOnce() -> Result<Option<String>>,
) -> Result<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(12))
        .user_agent(concat!("VideoHub-Updates/", env!("CARGO_PKG_VERSION")));
    let route = match saved {
        Some(proxy) => Some(proxy.to_owned()),
        None => system()?,
    };
    if let Some(address) = route {
        let url = url::Url::parse(&address).map_err(|_| invalid_proxy())?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host().is_none()
            || url.port() == Some(0)
            || !url.username().is_empty()
            || url.password().is_some()
            || url.path() != "/"
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(invalid_proxy());
        }
        let mut proxy = reqwest::Proxy::all(url).map_err(|_| invalid_proxy())?;
        if saved.is_none() {
            proxy = proxy.no_proxy(reqwest::NoProxy::from_env());
        }
        builder = builder.proxy(proxy);
    }
    builder
        .build()
        .map_err(|e| Error::internal("update client", e))
}

pub(super) async fn metadata(
    client: &reqwest::Client,
    url: &str,
) -> Result<Option<serde_json::Value>> {
    tokio::time::timeout(Duration::from_secs(25), metadata_with_retry(client, url))
        .await
        .map_err(|_| Error::business("update_timeout", "更新检查超时，请稍后重试。"))?
}

async fn metadata_with_retry(
    client: &reqwest::Client,
    url: &str,
) -> Result<Option<serde_json::Value>> {
    let mut retried = false;
    let mut response = loop {
        let response = client
            .get(url)
            .timeout(Duration::from_secs(12))
            .send()
            .await;
        match response {
            Err(error) if !retried && (error.is_connect() || error.is_timeout()) => {
                retried = true;
                tokio::time::sleep(Duration::from_millis(400)).await;
            }
            Err(error) => return Err(network(error)),
            Ok(response)
                if !retried
                    && (response.status().is_server_error()
                        || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS) =>
            {
                let delay = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|h| h.to_str().ok())
                    .map(retry_after)
                    .unwrap_or(1);
                if delay > 12 {
                    return Err(Error::business(
                        "update_rate_limit",
                        "更新服务繁忙，请稍后重新检查。",
                    ));
                }
                retried = true;
                tokio::time::sleep(Duration::from_secs(delay)).await;
            }
            Ok(response) => break response,
        }
    };
    if response.status() == reqwest::StatusCode::NO_CONTENT {
        return Ok(None);
    }
    if response.status() != reqwest::StatusCode::OK {
        return Err(Error::business(
            "update_service",
            "更新服务暂不可用，请稍后重试。",
        ));
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    if !content_type
        .split(';')
        .next()
        .is_some_and(|t| t.trim() == "application/json")
        || response.content_length().is_some_and(|size| size > 131_072)
    {
        return Err(Error::business(
            "update_manifest",
            "更新服务返回的版本清单无效。",
        ));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if body.len() + chunk.len() > 131_072 {
            return Err(Error::business(
                "update_manifest",
                "更新版本清单超过允许大小。",
            ));
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|e| Error::internal("update metadata", e))
}

fn retry_after(value: &str) -> u64 {
    value.parse().unwrap_or_else(|_| {
        time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc2822)
            .map(|date| {
                (date.unix_timestamp() - time::OffsetDateTime::now_utc().unix_timestamp()).max(0)
                    as u64
            })
            .unwrap_or(13)
    })
}

fn cancelled() -> Error {
    Error::business("update_cancelled", "下载已取消，可稍后重新下载。")
}

pub(super) async fn download(
    client: &reqwest::Client,
    source: &Transfer<'_>,
    file: &Path,
    cancellation: &Cancellation,
    progress: impl Fn(u64),
    stalled: impl Fn(),
) -> Result<()> {
    let first = download_once(
        client,
        source,
        file,
        cancellation,
        source.restart,
        &progress,
        &stalled,
    )
    .await;
    if first.as_ref().is_err_and(|error| {
        matches!(
            error.code.as_str(),
            "update_network" | "update_timeout" | "update_stalled" | "update_incomplete"
        )
    }) {
        return download_once(client, source, file, cancellation, false, progress, stalled).await;
    }
    first
}

async fn request(
    client: &reqwest::Client,
    url: &str,
    range: std::ops::Range<u64>,
    size: u64,
    exact: bool,
    cancellation: &Cancellation,
) -> Result<(u64, reqwest::Response)> {
    let mut request = client
        .get(url)
        .timeout(Duration::from_secs(3600))
        .header(reqwest::header::ACCEPT_ENCODING, "identity");
    if exact {
        request = request.header(
            reqwest::header::RANGE,
            format!("bytes={}-{}", range.start, range.end - 1),
        );
    } else if range.start > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={}-", range.start));
    }
    let response = tokio::select! {
        biased;
        () = cancellation.wait() => return Err(cancelled()),
        response = tokio::time::timeout(Duration::from_secs(60),request.send()) =>
            response.map_err(|_|Error::business("update_timeout","更新服务响应超时，请恢复网络后重试。"))?.map_err(network)?,
    };
    let header = response.headers().get(reqwest::header::CONTENT_RANGE);
    let invalid = || Error::business("update_download", "更新包响应不符合已确认的版本清单。");
    let start = match response.status() {
        reqwest::StatusCode::OK if !exact && header.is_none() => 0,
        reqwest::StatusCode::PARTIAL_CONTENT
            if (exact || range.start > 0)
                && header.is_some_and(|h| {
                    h.as_bytes()
                        == format!("bytes {}-{}/{size}", range.start, range.end - 1).as_bytes()
                }) =>
        {
            range.start
        }
        _ => return Err(invalid()),
    };
    if response
        .content_length()
        .is_some_and(|len| len != range.end - start)
        || response
            .headers()
            .get(reqwest::header::CONTENT_ENCODING)
            .is_some_and(|v| v != "identity")
    {
        return Err(invalid());
    }
    Ok((start, response))
}

// Prefix bytes always correspond to the final artifact, even for an interrupted
// local copy. Never truncate or append through a pre-existing link.
async fn open_part(file: &Path, count: u64, cancel: &Cancellation) -> Result<tokio::fs::File> {
    let parent = file
        .parent()
        .ok_or_else(|| Error::business("update_path", "更新目录无效。"))?;
    let part = tempfile::NamedTempFile::new_in(parent)?;
    if count > 0 {
        use tokio::io::AsyncReadExt;
        let mut prefix = tokio::fs::File::open(file).await?.take(count);
        let mut output = tokio::fs::File::from_std(part.as_file().try_clone()?);
        tokio::select! {
            biased;
            () = cancel.wait() => return Err(cancelled()),
            copied = tokio::io::copy(&mut prefix, &mut output) => if copied? != count {
                return Err(Error::business("update_size", "更新分片已变化，请重试。"));
            },
        }
        output.flush().await?;
    }
    Ok(tokio::fs::File::from_std(part.persist(file).map_err(
        |error| Error::internal("update temporary", error.error),
    )?))
}

async fn download_once(
    client: &reqwest::Client,
    source: &Transfer<'_>,
    file: &Path,
    cancellation: &Cancellation,
    restart: bool,
    progress: impl Fn(u64),
    stalled: impl Fn(),
) -> Result<()> {
    if cancellation.is_cancelled() {
        return Err(cancelled());
    }
    crate::native::secure::reject_link(file)?;
    let offset = match std::fs::metadata(file) {
        Ok(meta) if meta.is_file() && restart => 0,
        Ok(meta) if meta.is_file() && meta.len() == source.size => {
            progress(source.total());
            return Ok(());
        }
        Ok(meta) if meta.is_file() && meta.len() < source.size => meta.len(),
        Ok(_) => {
            return Err(Error::business(
                "update_size",
                "更新分片大小异常，请重新检查。",
            ));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
        Err(error) => return Err(error.into()),
    };
    let mut output;
    if let Some((plan, base)) = &source.delta {
        use tokio::io::{AsyncReadExt, AsyncSeekExt};
        output = open_part(file, offset, cancellation).await?;
        let mut input = tokio::fs::File::from_std(base.try_clone()?);
        progress(plan.transferred(offset));
        for span in plan.spans().iter().filter(|s| s.end > offset) {
            let start = offset.max(span.start);
            if cancellation.is_cancelled() {
                return Err(cancelled());
            }
            if let Some(local) = span.source {
                let len = span.end - start;
                let copy = async {
                    input
                        .seek(std::io::SeekFrom::Start(local + (start - span.start)))
                        .await?;
                    tokio::io::copy(&mut (&mut input).take(len), &mut output).await
                };
                tokio::select! {
                    biased;
                    () = cancellation.wait() => return Err(cancelled()),
                    bytes = copy => if !matches!(bytes, Ok(n) if n == len) {
                        return Err(Error::business("update_delta", "本地安装包已变化。"));
                    },
                }
            } else {
                let (_, response) = request(
                    client,
                    source.url,
                    start..span.end,
                    source.size,
                    true,
                    cancellation,
                )
                .await?;
                let before = plan.transferred(start);
                receive(
                    response,
                    &mut output,
                    start..span.end,
                    cancellation,
                    |n| progress(before + (n - start)),
                    &stalled,
                )
                .await?;
            }
        }
    } else {
        let (start, response) = request(
            client,
            source.url,
            offset..source.size,
            source.size,
            false,
            cancellation,
        )
        .await?;
        output = open_part(file, start, cancellation).await?;
        progress(start);
        receive(
            response,
            &mut output,
            start..source.size,
            cancellation,
            progress,
            stalled,
        )
        .await?;
    }
    output.flush().await?;
    output
        .sync_all()
        .await
        .map_err(|e| Error::internal("update flush", e))?;
    Ok(())
}

async fn receive(
    mut response: reqwest::Response,
    output: &mut tokio::fs::File,
    range: std::ops::Range<u64>,
    cancellation: &Cancellation,
    progress: impl Fn(u64),
    stalled: impl Fn(),
) -> Result<()> {
    let mut count = range.start;
    let expected = range.end;
    loop {
        let next = response.chunk();
        tokio::pin!(next);
        let deadline = tokio::time::sleep(Duration::from_secs(180));
        tokio::pin!(deadline);
        let mut warning = tokio::time::interval_at(
            tokio::time::Instant::now() + Duration::from_secs(60),
            Duration::from_secs(60),
        );
        let next = loop {
            tokio::select! {
                biased;
                () = cancellation.wait() => return Err(cancelled()),
                response = &mut next => break response.map_err(network)?,
                () = &mut deadline => return Err(Error::business("update_stalled", "更新下载长时间没有数据，请恢复网络后重试。")),
                _ = warning.tick() => stalled(),
            }
        };
        let Some(chunk) = next else {
            break;
        };
        count += chunk.len() as u64;
        if count > expected {
            return Err(Error::business(
                "update_size",
                "更新包大小与版本清单不一致。",
            ));
        }
        output
            .write_all(&chunk)
            .await
            .map_err(|e| Error::internal("update write", e))?;
        progress(count);
    }
    if count != expected {
        return Err(Error::business(
            "update_incomplete",
            "更新包尚未下载完整，请重试。",
        ));
    }
    Ok(())
}

fn network(error: reqwest::Error) -> Error {
    let description = format!("{error:?}").to_ascii_lowercase();
    let (code, message) = if error.is_timeout() {
        ("update_timeout", "更新连接超时，请恢复网络后重试。")
    } else if description.contains("certificate") {
        (
            "update_certificate",
            "更新服务证书校验未通过，请核对系统日期、时间及系统证书后重试。",
        )
    } else {
        ("update_network", "更新连接未完成，请检查网络或代理后重试。")
    };
    let mut result = Error::business(code, message);
    result.diagnostic = Some(format!("update transport category={code}"));
    result
}
