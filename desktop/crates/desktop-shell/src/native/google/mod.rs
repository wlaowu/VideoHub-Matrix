mod callback;
mod distribution;
mod downloads;
#[cfg(test)]
mod live_upload_inspection;
mod network;
mod upload_progress;
use crate::diagnostics::{Event, emit, remember_secret, remember_secret_fields};
pub(crate) use distribution::configure_release;
use reqwest::{Client, RequestBuilder};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    ffi::OsStr,
    future::Future,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{
    Error, GoogleCallback, GoogleClient, GoogleConnection, GoogleGateway, GoogleOperation,
    GoogleReply, Result, VideoDetails,
};

// Diagnostic signal only. Other transports retain their own proxy resolution.
pub(super) fn has_static_system_proxy() -> bool {
    !network::effective_proxy("").is_empty()
}

pub(crate) struct GoogleHttp;
const API: &str = "https://www.googleapis.com/youtube/v3/";
const UPLOAD: &str = "https://www.googleapis.com/upload/youtube/v3/";
fn client(proxy: &str, metadata: bool) -> Result<Client> {
    let proxy = network::effective_proxy(proxy);
    client_for(&proxy, metadata)
}
fn client_for(proxy: &str, metadata: bool) -> Result<Client> {
    configured_client(
        proxy,
        if metadata {
            TimeoutPolicy::Metadata
        } else {
            TimeoutPolicy::Standard
        },
    )
}
enum TimeoutPolicy {
    Metadata,
    Standard,
    Transfer,
}
fn configured_client(proxy: &str, policy: TimeoutPolicy) -> Result<Client> {
    let metadata = matches!(policy, TimeoutPolicy::Metadata);
    let mut builder = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(if metadata { 30 } else { 20 }));
    // Streaming PUTs use the dual-counter watchdog, so a slow but moving body
    // keeps running. Metadata and status requests retain their existing bounds.
    if !matches!(policy, TimeoutPolicy::Transfer) {
        builder = builder.read_timeout(Duration::from_secs(if metadata { 30 } else { 180 }));
    }
    if !proxy.is_empty() {
        builder = builder.proxy(
            reqwest::Proxy::all(proxy)
                .map_err(|_| Error::business("invalid_proxy", "代理地址无效，请检查服务设置。"))?,
        );
    }
    if metadata {
        builder = builder.timeout(Duration::from_secs(30));
    }
    builder
        .build()
        .map_err(|_| Error::business("network_error", "无法初始化 Google 服务连接。"))
}

fn network(error: reqwest::Error) -> Error {
    if error.is_timeout() {
        Error::business(
            "step_timeout",
            "当前步骤等待超时，已保留完成的素材。请检查网络或服务后继续。",
        )
    } else {
        Error::business(
            "network_error",
            "网络连接中断，已保留完成的步骤。恢复网络后点击继续；上传会先查询服务端进度。",
        )
    }
}
fn request_deadline(operation: &GoogleOperation, write_limit: Duration) -> Option<Duration> {
    match operation {
        GoogleOperation::Thumbnail { .. } | GoogleOperation::Publish { .. } => Some(write_limit),
        GoogleOperation::Videos { .. }
        | GoogleOperation::Playlist { .. }
        | GoogleOperation::ChannelUploads { .. } => Some(Duration::from_secs(30)),
        // ChannelsMine has a client deadline. Keep resumable uploads on their own watchdog.
        _ => None,
    }
}
async fn receive(request: RequestBuilder) -> Result<GoogleReply> {
    let mut response = request.send().await.map_err(network)?;
    let status = response.status().as_u16();
    let location = response
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let range = response
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len().saturating_add(chunk.len()) > 4 * 1024 * 1024 {
            return Err(Error::business(
                "google_response_large",
                "Google 返回内容过大，已停止本次处理并保留检查点。",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Ok(GoogleReply {
        status,
        body,
        location,
        range,
    })
}
fn wait<T>(stop: &AtomicBool, future: impl Future<Output = Result<T>>) -> Result<T> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| Error::internal("Google runtime", e))?;
    runtime.block_on(async{
        let cancel=async{loop{if stop.load(Ordering::SeqCst){break;}tokio::time::sleep(Duration::from_millis(50)).await;}};
        tokio::select!{biased;_ = cancel=>Err(Error::business("cancelled","已暂停，可稍后继续")),result=future=>result}
    })
}
fn session(url: &str) -> Result<&str> {
    if url::Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https"
            && u.host_str() == Some("www.googleapis.com")
            && u.port_or_known_default() == Some(443)
            && u.username().is_empty()
            && u.password().is_none()
    }) {
        Ok(url)
    } else {
        Err(Error::business(
            "upload_session_invalid",
            "保存的上传会话地址无效。",
        ))
    }
}
struct UploadRequest {
    operation: &'static str,
    size: Option<u64>,
    offset: Option<u64>,
}

impl UploadRequest {
    fn for_operation(operation: &GoogleOperation) -> Option<Self> {
        let (operation, size, offset) = match operation {
            GoogleOperation::CreateUpload { size, .. } => ("create", Some(*size), Some(0)),
            GoogleOperation::UploadStatus { size, .. } => ("status", Some(*size), None),
            GoogleOperation::UploadChunk { size, offset, .. } => {
                ("chunk", Some(*size), Some(*offset))
            }
            GoogleOperation::Thumbnail { .. } => ("thumbnail", None, None),
            GoogleOperation::Publish { .. } => ("publish", None, None),
            _ => return None,
        };
        Some(Self {
            operation,
            size,
            offset,
        })
    }

    fn record(self, started: Instant, result: &Result<GoogleReply>) {
        let mut event = Event::new("google", "google_upload_http");
        event.elapsed(started);
        let status = result.as_ref().ok().map(|reply| reply.status);
        let mut confirmed_offset = None;
        let mut quota_code = None;
        match result {
            Ok(reply) if reply.status == 308 => {
                confirmed_offset = if reply.range.is_empty() {
                    Some(0)
                } else {
                    reply
                        .range
                        .strip_prefix("bytes=0-")
                        .and_then(|end| end.parse::<u64>().ok())
                        .and_then(|end| end.checked_add(1))
                        .filter(|end| self.size.is_some_and(|size| *end <= size))
                };
            }
            Ok(reply) if reply.status >= 400 => {
                let error =
                    videobuddy_youtube_core::publisher::service_failure(reply.status, &reply.body);
                quota_code = match error.code.as_str() {
                    "quotaExceeded" => Some("quotaExceeded"),
                    "dailyLimitExceeded" => Some("dailyLimitExceeded"),
                    "uploadLimitExceeded" => Some("uploadLimitExceeded"),
                    "uploadRateLimitExceeded" => Some("uploadRateLimitExceeded"),
                    "rateLimitExceeded" => Some("rateLimitExceeded"),
                    "userRateLimitExceeded" => Some("userRateLimitExceeded"),
                    "RESOURCE_EXHAUSTED" => Some("RESOURCE_EXHAUSTED"),
                    _ => None,
                };
                event.failure(
                    quota_code.map_or_else(|| format!("http_{}", reply.status), str::to_owned),
                    None,
                );
            }
            Ok(reply)
                if matches!(self.operation, "status" | "chunk")
                    && matches!(reply.status, 200 | 201) =>
            {
                confirmed_offset = self.size;
            }
            Err(error) => {
                event.failure(&error.code, error.diagnostic.clone());
                event.warning = error.code == "cancelled";
            }
            _ => {}
        }
        event.data = serde_json::json!({
            "operation": self.operation, "http_status": status, "request_offset": self.offset,
            "confirmed_offset": confirmed_offset, "quota_code": quota_code,
        });
        emit(event);
    }
}

impl GoogleGateway for GoogleHttp {
    fn perform_with_progress(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
        progress: &mut dyn FnMut(u64, bool) -> Result<()>,
    ) -> Result<GoogleReply> {
        match operation {
            GoogleOperation::UploadChunk {
                url,
                size,
                offset,
                bytes,
            } => {
                let started = Instant::now();
                remember_secret(&connection.token);
                let result =
                    upload_progress::send(connection, &url, size, offset, bytes, stop, progress);
                UploadRequest {
                    operation: "chunk",
                    size: Some(size),
                    offset: Some(offset),
                }
                .record(started, &result);
                result
            }
            other => self.perform(connection, other, stop),
        }
    }
    fn downloads(
        &self,
    ) -> Option<std::sync::Arc<dyn videobuddy_youtube_core::publisher::GoogleDownloadSource>> {
        Some(std::sync::Arc::new(downloads::Downloads::default()))
    }
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        let path = super::installation::google_configuration()?;
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        if bytes.len() > 32768 {
            return Err(Error::business(
                "google_configuration_large",
                "发行方应用配置文件过大。",
            ));
        }
        let body: Value = serde_json::from_slice(&bytes)?;
        if body["google_desktop_client"]["client_id"]
            .as_str()
            .is_some_and(|id| id.ends_with(".apps.googleusercontent.com"))
        {
            serde_json::from_value(body["google_desktop_client"].clone())
                .map(Some)
                .map_err(Into::into)
        } else {
            Ok(None)
        }
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        Ok(Box::new(callback::Loopback::bind()?))
    }
    fn open_browser(&self, url: &str) -> Result<()> {
        super::open::open(OsStr::new(url)).map_err(|_| {
            Error::business(
                "browser_unavailable",
                "无法打开系统浏览器，请检查默认浏览器设置后再次打开。",
            )
        })
    }
    fn open_help(&self) -> Result<()> {
        let path = super::installation::google_help()?;
        super::secure::reject_link(&path)?;
        if !path.is_file() {
            return Err(Error::business(
                "google_help_missing",
                "图文指南文件缺失，请修复安装或核对开发资源后重试。",
            ));
        }
        super::open::open(path.as_os_str())
    }
    fn token(
        &self,
        proxy: &str,
        fields: &BTreeMap<String, String>,
        stop: &AtomicBool,
    ) -> Result<GoogleReply> {
        wait(stop, async {
            let reply = receive(
                client(proxy, true)?
                    .post("https://oauth2.googleapis.com/token")
                    .form(fields),
            )
            .await?;
            remember_secret_fields(&reply.body);
            Ok(reply)
        })
    }
    fn revoke(&self, proxy: &str, token: &str) -> Result<bool> {
        wait(&AtomicBool::new(false), async {
            Ok(receive(
                client(proxy, true)?
                    .post("https://oauth2.googleapis.com/revoke")
                    .form(&[("token", token)]),
            )
            .await?
            .status
                == 200)
        })
    }
    fn perform(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
    ) -> Result<GoogleReply> {
        let started = Instant::now();
        let upload = UploadRequest::for_operation(&operation);
        remember_secret(&connection.token);
        let result = wait(stop, async {
            let client = client(
                &connection.proxy,
                matches!(operation, GoogleOperation::ChannelsMine { .. }),
            )?;
            let deadline = request_deadline(&operation, Duration::from_secs(90));
            let request = match operation {
                GoogleOperation::ChannelsMine { page } => {
                    let mut request = client.get(format!("{API}channels")).query(&[
                        ("part", "snippet"),
                        ("mine", "true"),
                        ("maxResults", "50"),
                    ]);
                    if let Some(page) = page {
                        request = request.query(&[("pageToken", page)]);
                    }
                    request
                }
                GoogleOperation::ChannelUploads { channel } => client
                    .get(format!("{API}channels"))
                    .query(&[("part", "contentDetails"), ("id", &channel)]),
                GoogleOperation::Playlist { playlist, page } => {
                    let mut request = client.get(format!("{API}playlistItems")).query(&[
                        ("part", "contentDetails"),
                        ("playlistId", &playlist),
                        ("maxResults", "50"),
                    ]);
                    if let Some(page) = page {
                        request = request.query(&[("pageToken", page)]);
                    }
                    request
                }
                GoogleOperation::Videos { ids, details } => {
                    let part = match details {
                        VideoDetails::Inventory => "snippet,status",
                        VideoDetails::Recovery => "snippet,status,contentDetails",
                        VideoDetails::Processing => "snippet,status,processingDetails",
                        VideoDetails::Visibility => "status",
                    };
                    client
                        .get(format!("{API}videos"))
                        .query(&[("part", part), ("id", &ids.join(","))])
                }
                GoogleOperation::CreateUpload { size, metadata } => client
                    .post(format!("{UPLOAD}videos"))
                    .query(&[("part", "snippet,status"), ("uploadType", "resumable")])
                    .header("X-Upload-Content-Length", size)
                    .header("X-Upload-Content-Type", "video/mp4")
                    .json(&metadata),
                GoogleOperation::UploadStatus { url, size } => client
                    .put(session(&url)?)
                    .header("Content-Length", 0)
                    .header("Content-Range", format!("bytes */{size}"))
                    .body(Vec::new()),
                GoogleOperation::UploadChunk {
                    url,
                    size,
                    offset,
                    bytes,
                } => client
                    .put(session(&url)?)
                    .header("Content-Length", bytes.len())
                    .header(
                        "Content-Range",
                        format!("bytes {offset}-{}/{size}", offset + bytes.len() as u64 - 1),
                    )
                    .body(bytes),
                GoogleOperation::Thumbnail { video, bytes } => client
                    .post(format!("{UPLOAD}thumbnails/set"))
                    .query(&[("videoId", video.as_str()), ("uploadType", "media")])
                    .header("Content-Type", "image/jpeg")
                    .body(bytes),
                GoogleOperation::Publish { metadata } => client
                    .put(format!("{API}videos"))
                    .query(&[("part", "snippet,status")])
                    .json(&metadata),
            };
            let request = if let Some(limit) = deadline {
                request.timeout(limit)
            } else {
                request
            };
            receive(request.bearer_auth(&connection.token)).await
        });
        if let Some(upload) = upload {
            upload.record(started, &result);
        }
        result
    }
}

#[cfg(test)]
mod security_tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    #[test]
    fn slow_thumbnail_has_total_deadline_and_never_replays_the_post() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/fixture", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut b = [0; 512];
            assert!(socket.read(&mut b).unwrap() > 0);
            let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 12\r\n\r\n");
            for _ in 0..12 {
                std::thread::sleep(Duration::from_millis(50));
                if socket.write_all(b" ").is_err() {
                    break;
                }
            }
            listener.set_nonblocking(true).unwrap();
            assert!(listener.accept().is_err());
        });
        let operation = GoogleOperation::Thumbnail {
            video: "ABCDEFGHIJK".into(),
            bytes: vec![1],
        };
        let result = wait(&AtomicBool::new(false), async {
            let client = client_for("", false)?;
            receive(
                client
                    .post(url)
                    .timeout(request_deadline(&operation, Duration::from_millis(200)).unwrap()),
            )
            .await
        });
        server.join().unwrap();
        assert!(result.is_err_and(|e| e.code == "step_timeout"));
    }
    #[test]
    fn credential_post_never_follows_http_redirects() {
        let redirect = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = redirect.local_addr().unwrap();
        let destination = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        destination.set_nonblocking(true).unwrap();
        let target = destination.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = redirect.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut body = Vec::new();
            loop {
                let mut bytes = [0; 1024];
                let count = socket.read(&mut bytes).unwrap();
                assert!(count > 0);
                body.extend_from_slice(&bytes[..count]);
                assert!(body.len() < 8192);
                if let Some(header) = body.windows(4).position(|v| v == b"\r\n\r\n") {
                    let text = String::from_utf8_lossy(&body[..header]);
                    let length: usize = text
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(str::trim)
                                .and_then(|v| v.parse().ok())
                        })
                        .unwrap_or(0);
                    if body.len() >= header + 4 + length {
                        break;
                    }
                }
            }
            assert!(String::from_utf8_lossy(&body).contains("synthetic-secret"));
            socket.write_all(format!("HTTP/1.1 302 Found\r\nLocation: http://{target}/must-not-receive\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).unwrap();
        });
        let reply = wait(&AtomicBool::new(false), async {
            receive(
                client_for("", true)?
                    .post(format!("http://{address}/token"))
                    .form(&[("client_secret", "synthetic-secret")]),
            )
            .await
        })
        .unwrap();
        server.join().unwrap();
        assert_eq!(reply.status, 302);
        assert!(
            matches!(destination.accept(),Err(error) if error.kind()==std::io::ErrorKind::WouldBlock)
        );
    }
}
