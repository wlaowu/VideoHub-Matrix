mod image_fetch;
use crate::diagnostics::{Event, emit, remember_secret};
use reqwest::{Client, RequestBuilder, multipart};
use serde_json::Value;
use std::{
    cell::Cell,
    future::Future,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{
    AI_UPSTREAM_REQUEST_ID_FIELD, AiConnection, AiGateway, AiHeaderReceipt, AiImageReference,
    AiProbe, DirectAiOperation, Error, PaidOutcome, Result, StatusGateway, StatusOperation,
    generation_http_failure, safe_ai_request_id, service_failure,
};

pub(crate) struct AiHttp;
fn client(connection: &AiConnection, generation: bool, read_seconds: u64) -> Result<Client> {
    let mut builder = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(if generation { 15 } else { 5 }))
        .read_timeout(Duration::from_secs(read_seconds));
    if generation {
        builder = builder.retry(reqwest::retry::never());
    }
    if !connection.proxy.is_empty() {
        builder = builder.proxy(
            reqwest::Proxy::all(&connection.proxy)
                .map_err(|_| Error::business("invalid_proxy", "代理地址无效，请检查服务设置。"))?,
        );
    }
    builder
        .build()
        .map_err(|_| Error::business("network_error", "无法初始化 AI 服务连接，请检查网络配置。"))
}
fn unknown_generation(reason: &str) -> Error {
    let message = match reason {
        "timeout" => "AI 服务响应超时，结果未确认，请先核对原请求。",
        "network_error" => "连接 AI 服务时网络中断，结果未确认。请检查代理并核对原请求。",
        "incomplete_response" => "AI 服务尚未返回完整结果，请先核对原请求。",
        "service_format" => "AI 服务返回的数据格式异常，结果未确认，请先核对原请求。",
        "service_response_large" => "AI 服务返回内容超出本机读取上限，请先核对原请求。",
        "cancelled" => "已暂停等待。AI 请求已进入发送流程，结果未确认，请先核对原请求。",
        _ => "AI 服务调用中断，结果未确认，请先核对原请求。",
    };
    let mut error = Error::business("ai_result_unknown", message);
    error.diagnostic = Some(reason.to_owned());
    error.with_paid_outcome(PaidOutcome::SentOutcomeUnknown)
}
fn network(error: reqwest::Error, generation: bool) -> Error {
    let reason = if error.is_timeout() {
        "timeout"
    } else {
        "network_error"
    };
    if generation {
        unknown_generation(reason)
    } else {
        Error::business(reason, "检测连接失败，请检查地址、网络或代理。")
    }
}
async fn receive(
    request: RequestBuilder,
    maximum: usize,
    generation: bool,
    trace: &AiTrace<'_>,
) -> Result<Value> {
    let (client, request) = request.build_split();
    let request = request.map_err(|_| {
        Error::business("invalid_request", "AI 请求参数无效，请检查服务地址和配置。")
    })?;
    trace.sending.set(true);
    let mut response = client
        .execute(request)
        .await
        .map_err(|e| network(e, generation))?;
    let status = response.status();
    trace.status.set(Some(status.as_u16()));
    trace.capture_request_id(response.headers())?;
    let retry_after = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
        .map(Duration::from_secs);
    if status.is_redirection() {
        let error = Error::business(
            "service_redirect",
            "服务返回了地址跳转，请核对并保存正确的 AI 基础地址。",
        );
        return Err(if generation {
            error.with_paid_outcome(PaidOutcome::SentOutcomeUnknown)
        } else {
            error
        });
    }
    let oversized = || {
        if generation {
            return unknown_generation("service_response_large");
        }
        Error::business(
            "service_response_large",
            "服务返回内容超过可处理范围，已保留请求编号，请核对服务结果。",
        )
    };
    if response
        .content_length()
        .is_some_and(|size| size > maximum as u64)
    {
        return Err(oversized());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| network(e, generation))? {
        if bytes.len().saturating_add(chunk.len()) > maximum {
            return Err(oversized());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = serde_json::from_slice(&bytes);
    if status.is_client_error() || status.is_server_error() {
        let classify = if generation {
            generation_http_failure
        } else {
            service_failure
        };
        let body = body.unwrap_or(Value::Null);
        let raw = service_failure(status.as_u16(), &body);
        let mut failure = classify(
            status.as_u16(),
            if trace.is_sensitive(&raw.code) {
                &Value::Null
            } else {
                &body
            },
        );
        if let Some(delay) = retry_after {
            failure = failure.with_retry_after(delay);
        }
        return Err(failure);
    }
    if generation && body.is_err() {
        return Err(unknown_generation("service_format"));
    }
    if generation
        && let Ok(body) = &body
        && (body.get("error").is_some_and(|value| !value.is_null())
            || matches!(
                body["status"].as_str(),
                Some("incomplete" | "failed" | "queued" | "in_progress" | "cancelled")
            ))
    {
        return Err(unknown_generation("incomplete_response"));
    }
    body.map_err(|_| {
        Error::business(
            "service_format",
            "服务响应格式不正确，请检查服务地址和配置。",
        )
    })
}
struct AiTrace<'a> {
    operation: &'static str,
    provider: &'static str,
    model: Option<&'a str>,
    payload: Option<&'a Value>,
    key: &'a str,
    local_request_id: Option<&'a str>,
    receipt: Option<&'a AiHeaderReceipt<'a>>,
    sending: Cell<bool>,
    status: Cell<Option<u16>>,
    upstream_request_id: Cell<Option<String>>,
}

impl<'a> AiTrace<'a> {
    fn new(
        connection: &'a AiConnection,
        operation: &'static str,
        payload: Option<&'a Value>,
        local_request_id: Option<&'a str>,
    ) -> Self {
        remember_secret(&connection.key);
        Self {
            operation,
            provider: if url::Url::parse(&connection.base_url)
                .is_ok_and(|url| url.host_str() == Some("powertokens.one"))
            {
                "powertokens"
            } else {
                "ai"
            },
            model: payload
                .and_then(|payload| payload.get("model"))
                .and_then(Value::as_str),
            payload,
            key: &connection.key,
            local_request_id,
            receipt: None,
            sending: Cell::new(false),
            status: Cell::new(None),
            upstream_request_id: Cell::new(None),
        }
    }

    fn is_sensitive(&self, value: &str) -> bool {
        let contains = |text: &Value| {
            text.as_str().is_some_and(|s| {
                !s.is_empty() && (value.contains(s) || (!value.is_empty() && s.contains(value)))
            })
        };
        let chat_text = |text: &Value| {
            contains(text)
                || text.as_str().is_some_and(|text| {
                    let code: String = text
                        .chars()
                        .filter(|c| c.is_ascii_alphanumeric() || "_.-".contains(*c))
                        .take(80)
                        .collect();
                    !value.is_empty()
                        && !code.is_empty()
                        && (value.contains(&code) || code.contains(value))
                })
        };
        (!self.key.is_empty() && value.contains(self.key))
            || self.payload.is_some_and(|p| {
                contains(&p["prompt"])
                    || p["image"]
                        .as_str()
                        .and_then(|url| url.split_once(";base64,"))
                        .is_some_and(|(_, bytes)| !value.is_empty() && bytes.contains(value))
                    || contains(&p["input"])
                    || p["input"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|item| item["content"].as_array())
                        .flatten()
                        .any(|part| contains(&part["text"]))
                    || p["messages"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|message| {
                            let content = &message["content"];
                            chat_text(content)
                                || content.as_array().into_iter().flatten().any(|part| {
                                    let url = &part["image_url"]["url"];
                                    chat_text(&part["text"])
                                        || contains(url)
                                        || url
                                            .as_str()
                                            .and_then(|url| url.split_once(";base64,"))
                                            .is_some_and(|(_, bytes)| {
                                                !value.is_empty() && bytes.contains(value)
                                            })
                                })
                        })
            })
    }
    fn safe_id(&self, value: &str) -> bool {
        safe_ai_request_id(value) && !self.is_sensitive(value)
    }

    fn capture_request_id(&self, headers: &reqwest::header::HeaderMap) -> Result<()> {
        let request_id = ["x-request-id", "x-oneapi-request-id"]
            .into_iter()
            .filter_map(|name| headers.get(name)?.to_str().ok())
            .find(|value| self.safe_id(value));
        self.upstream_request_id.set(request_id.map(str::to_owned));
        if let (Some(id), Some(receipt)) = (request_id, self.receipt) {
            receipt
                .record(id)
                .map_err(|_| unknown_generation("ai_header_receipt_write_failed"))?;
        }
        Ok(())
    }
}

fn wait(
    stop: &AtomicBool,
    generation: bool,
    trace: &AiTrace<'_>,
    operation: impl Future<Output = Result<Value>>,
) -> Result<Value> {
    wait_with_timeout(
        stop,
        generation,
        trace,
        Duration::from_secs(if generation { 600 } else { 25 }),
        operation,
    )
}

fn wait_with_timeout(
    stop: &AtomicBool,
    generation: bool,
    trace: &AiTrace<'_>,
    timeout: Duration,
    operation: impl Future<Output = Result<Value>>,
) -> Result<Value> {
    let started = Instant::now();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| Error::internal("AI runtime", e));
    let mut result = runtime.and_then(|runtime| {
        runtime.block_on(async {
            let cancel = async {
                loop {
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            };
            tokio::select! {
                biased;
                _ = cancel => Err(if generation && trace.sending.get() {
                    unknown_generation("cancelled")
                } else {
                    Error::business("cancelled", "已暂停")
                }),
                _ = tokio::time::sleep(timeout) => Err(if generation && trace.sending.get() {
                    unknown_generation("timeout")
                } else {
                    Error::business("timeout", "检测连接超时，请检查网络或代理。")
                }),
                result = operation => result,
            }
        })
    });
    let request_id = trace.upstream_request_id.take();
    let local_request_id = trace.local_request_id.filter(|id| trace.safe_id(id));
    if generation && let Ok(body) = &mut result {
        if let Some(fields) = body.as_object_mut() {
            fields.remove(AI_UPSTREAM_REQUEST_ID_FIELD);
            if let Some(id) = &request_id {
                fields.insert(
                    AI_UPSTREAM_REQUEST_ID_FIELD.into(),
                    Value::String(id.clone()),
                );
            }
        } else {
            result = Err(unknown_generation("service_format"));
        }
    }
    if let Err(error) = &mut result {
        if generation && !trace.sending.get() {
            *error = error.clone().with_paid_outcome(PaidOutcome::NotSent);
            if error.code == "cancelled" {
                error.message = "已暂停，AI 请求尚未发出。".into();
            }
        }
        error.upstream_request_id.clone_from(&request_id);
        for (label, id) in [
            ("local_request_id", local_request_id),
            ("upstream_request_id", request_id.as_deref()),
        ] {
            if let Some(id) = id {
                let diagnostic = error.diagnostic.get_or_insert_with(|| error.code.clone());
                diagnostic.push_str(&format!(" {label}={id}"));
            }
        }
    }
    let mut event = Event::new("ai", "ai_http");
    event.elapsed(started);
    event.data = serde_json::json!({
        "operation": trace.operation,
        "provider": trace.provider,
        "model": trace.model.filter(|model| !trace.is_sensitive(model)),
        "http_status": trace.status.get(),
        "upstream_request_id": request_id,
        "local_request_id": local_request_id,
    });
    event.correlation_id = request_id;
    if let Err(error) = &result {
        event.failure(&error.code, error.diagnostic.clone());
        event.warning = error.code == "cancelled";
    }
    emit(event);
    result
}
impl AiGateway for AiHttp {
    fn models(
        &self,
        connection: &AiConnection,
        purpose: AiProbe,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let trace = AiTrace::new(connection, "models", None, None);
        wait(stop, false, &trace, async {
            receive(
                client(
                    connection,
                    false,
                    match purpose {
                        AiProbe::Health => 15,
                        AiProbe::Connection => 20,
                    },
                )?
                .get(format!("{}/models", connection.base_url))
                .bearer_auth(&connection.key),
                2 * 1024 * 1024,
                false,
                &trace,
            )
            .await
        })
    }
    fn download_image(
        &self,
        receipt: &videobuddy_youtube_core::publisher::AiImageUrl,
        stop: &AtomicBool,
    ) -> Result<Vec<u8>> {
        image_fetch::download(receipt, stop)
    }
    fn capabilities(&self, connection: &AiConnection, stop: &AtomicBool) -> Result<Value> {
        let trace = AiTrace::new(connection, "capabilities", None, None);
        wait(stop, false, &trace, async {
            receive(
                client(connection, false, 20)?
                    .get(format!("{}/capabilities", connection.base_url))
                    .bearer_auth(&connection.key),
                2 * 1024 * 1024,
                false,
                &trace,
            )
            .await
        })
    }
    fn response(
        &self,
        connection: &AiConnection,
        payload: &Value,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        send_generation(
            connection,
            DirectAiOperation::Text,
            payload,
            key,
            None,
            stop,
        )
    }
    fn image(
        &self,
        connection: &AiConnection,
        payload: &Value,
        reference: Option<AiImageReference<'_>>,
        key: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        send_generation(
            connection,
            DirectAiOperation::Image(reference),
            payload,
            key,
            None,
            stop,
        )
    }
    fn direct_generation(
        &self,
        connection: &AiConnection,
        operation: DirectAiOperation<'_>,
        payload: &Value,
        key: &str,
        receipt: &AiHeaderReceipt<'_>,
        stop: &AtomicBool,
    ) -> Result<Value> {
        send_generation(connection, operation, payload, key, Some(receipt), stop)
    }
}

fn send_generation(
    connection: &AiConnection,
    operation: DirectAiOperation<'_>,
    payload: &Value,
    key: &str,
    receipt: Option<&AiHeaderReceipt<'_>>,
    stop: &AtomicBool,
) -> Result<Value> {
    let name = match operation {
        DirectAiOperation::Text => "responses",
        DirectAiOperation::Chat => "chat/completions",
        DirectAiOperation::Image(_) => "images",
    };
    let mut trace = AiTrace::new(connection, name, Some(payload), Some(key));
    trace.receipt = receipt;
    wait(stop, true, &trace, async {
        let client = client(connection, true, 600)?;
        let (request, limit) = match operation {
            DirectAiOperation::Text | DirectAiOperation::Chat => (
                client
                    .post(format!("{}/{name}", connection.base_url))
                    .json(payload),
                2 * 1024 * 1024,
            ),
            DirectAiOperation::Image(reference) => {
                let suffix = if reference.is_some() {
                    "edits"
                } else {
                    "generations"
                };
                let mut request = client.post(format!("{}/images/{suffix}", connection.base_url));
                if let Some(reference) = reference {
                    let part = multipart::Part::bytes(reference.bytes.to_vec())
                        .file_name(reference.filename)
                        .mime_str("image/jpeg")
                        .map_err(|e| Error::internal("image MIME", e))?;
                    let mut form = multipart::Form::new().part("image", part);
                    for (name, value) in payload
                        .as_object()
                        .ok_or_else(|| Error::internal("image payload", "not an object"))?
                    {
                        form = form.text(
                            name.clone(),
                            value
                                .as_str()
                                .map_or_else(|| value.to_string(), str::to_owned),
                        );
                    }
                    request = request.multipart(form);
                } else {
                    request = request.json(payload);
                }
                (request, 48 * 1024 * 1024)
            }
        };
        receive(
            request
                .bearer_auth(&connection.key)
                .header("Idempotency-Key", key),
            limit,
            true,
            &trace,
        )
        .await
    })
}

impl StatusGateway for AiHttp {
    fn perform(
        &self,
        connection: &AiConnection,
        operation: StatusOperation,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let trace = AiTrace::new(connection, "publisher_status", None, None);
        wait(stop, false, &trace, async {
            let client = client(connection, false, 15)?;
            let request = match operation {
                StatusOperation::Capabilities => {
                    client.get(format!("{}/capabilities", connection.base_url))
                }
                StatusOperation::Send(payload) => client
                    .post(format!("{}/publisher/status", connection.base_url))
                    .json(&payload),
                StatusOperation::Remove(payload) => client
                    .delete(format!("{}/publisher/status", connection.base_url))
                    .json(&payload),
            };
            receive(
                request.bearer_auth(&connection.key),
                2 * 1024 * 1024,
                false,
                &trace,
            )
            .await
        })
    }
}

#[cfg(test)]
mod header_receipt_tests;
#[cfg(test)]
mod packing_tests;
#[cfg(test)]
mod pending_cover_tests;
#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };
    #[test]
    fn retains_upstream_request_id_from_headers_after_generation_disconnects() {
        use std::io::{BufRead, BufReader};

        for headers in [
            "X-Request-ID: power-request_123\r\nX-Oneapi-Request-Id: other-id\r\n",
            "X-Oneapi-Request-Id: power-request_123\r\n",
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let connection = AiConnection {
                base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
                proxy: String::new(),
                key: "synthetic-private-key".into(),
            };
            let server = thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(4)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut request = String::new();
                while !request.ends_with("\r\n\r\n") {
                    assert!(reader.read_line(&mut request).unwrap() > 0);
                }
                let length = request
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length: ")?
                            .parse::<usize>()
                            .ok()
                    })
                    .unwrap();
                reader.read_exact(&mut vec![0; length]).unwrap();
                write!(socket, "HTTP/1.1 200 OK\r\n{headers}Content-Length: 128\r\nConnection: close\r\n\r\n{{\"output\":").unwrap();
            });
            let error = AiHttp
                .response(
                    &connection,
                    &serde_json::json!({"input":"synthetic-private-prompt"}),
                    "generation-id",
                    &AtomicBool::new(false),
                )
                .unwrap_err();
            assert_eq!(error.code, "ai_result_unknown");
            assert_eq!(
                error.upstream_request_id.as_deref(),
                Some("power-request_123")
            );
            let diagnostic = error.diagnostic.unwrap();
            assert!(diagnostic.contains("upstream_request_id=power-request_123"));
            assert!(diagnostic.contains("local_request_id=generation-id"));
            assert!(diagnostic.contains("network_error"));
            assert!(!diagnostic.contains("other-id"));
            assert!(!diagnostic.contains("synthetic-private"));
            server.join().unwrap();
        }
    }

    #[test]
    fn youtube_image_contract_sends_one_jpeg_and_exact_edit_fields() {
        for quality in ["auto", "high"] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
            let server = thread::spawn(move || {
                use std::io::{BufRead, BufReader};
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(4)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut headers = String::new();
                while !headers.ends_with("\r\n\r\n") {
                    assert!(reader.read_line(&mut headers).unwrap() > 0);
                }
                let headers = headers.to_lowercase();
                assert!(headers.starts_with("post /v1/images/edits "));
                assert!(headers.contains("idempotency-key: new-cover"));
                assert!(headers.contains("content-type: multipart/form-data;"));
                let length: usize = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes).unwrap();
                let body = String::from_utf8_lossy(&bytes);
                assert_eq!(body.matches("Content-Disposition: form-data;").count(), 7);
                assert!(body.contains(
                    "name=\"image\"; filename=\"source-poster.jpg\"\r\nContent-Type: image/jpeg"
                ));
                assert!(
                    bytes
                        .windows(6)
                        .any(|part| part == [255, 216, 255, 224, 255, 217])
                );
                for (key, value) in [
                    ("model", "gpt-image"),
                    ("size", "1536x1024"),
                    ("quality", quality),
                    ("n", "1"),
                    ("response_format", "b64_json"),
                    ("prompt", "cover"),
                ] {
                    assert!(
                        body.contains(&format!("name=\"{key}\"\r\n\r\n{value}\r\n")),
                        "{key}"
                    );
                }
                socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"data\":[]}").unwrap();
            });
            let connection = AiConnection {
                base_url,
                proxy: String::new(),
                key: "synthetic".into(),
            };
            let payload = serde_json::json!({"model":"gpt-image","prompt":"cover","size":"1536x1024","quality":quality,"n":1,"response_format":"b64_json"});
            AiHttp
                .image(
                    &connection,
                    &payload,
                    Some(AiImageReference {
                        filename: "source-poster.jpg",
                        bytes: &[255, 216, 255, 224, 255, 217],
                    }),
                    "new-cover",
                    &AtomicBool::new(false),
                )
                .unwrap();
            server.join().unwrap();
        }
    }
    #[test]
    fn real_http_keeps_key_and_payload_and_never_follows_redirect() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut bytes = Vec::new();
            loop {
                let mut chunk = [0; 2048];
                let count = socket.read(&mut chunk).unwrap();
                bytes.extend_from_slice(&chunk[..count]);
                if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&bytes[..end]).to_lowercase();
                    let length = header
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length: "))
                        .unwrap()
                        .parse::<usize>()
                        .unwrap();
                    if bytes.len() >= end + 4 + length {
                        break;
                    }
                }
            }
            let request = String::from_utf8(bytes).unwrap();
            assert!(
                request
                    .to_lowercase()
                    .contains("idempotency-key: unchanged-key")
            );
            assert!(request.contains("\"store\":false"));
            socket.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:1/forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        let connection = AiConnection {
            base_url,
            proxy: String::new(),
            key: "synthetic".into(),
        };
        assert_eq!(
            AiHttp
                .response(
                    &connection,
                    &serde_json::json!({"store":false}),
                    "unchanged-key",
                    &AtomicBool::new(false)
                )
                .unwrap_err()
                .code,
            "service_redirect"
        );
        server.join().unwrap();
    }
    pub(super) fn loopback_reply(
        body: &'static str,
        header: &'static str,
        hold_body: bool,
    ) -> (AiConnection, thread::JoinHandle<()>) {
        use std::io::{BufRead, BufReader};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let connection = AiConnection {
            base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
            proxy: String::new(),
            key: "synthetic-secret".into(),
        };
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&socket);
            let mut request = String::new();
            while !request.ends_with("\r\n\r\n") {
                assert!(reader.read_line(&mut request).unwrap() > 0);
            }
            if request.starts_with("POST") {
                assert!(
                    request
                        .to_ascii_lowercase()
                        .contains("idempotency-key: local-test")
                );
            } else {
                assert!(request.starts_with("GET /v1/models"));
            }
            drop(reader);
            write!(
                socket,
                "HTTP/1.1 200 OK\r\n{header}Content-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .unwrap();
            if hold_body {
                // The client drops the stream on timeout or cancellation.
                socket
                    .set_read_timeout(Some(Duration::from_secs(4)))
                    .unwrap();
                let _ = std::io::copy(&mut socket, &mut std::io::sink());
            } else {
                socket.write_all(body.as_bytes()).unwrap();
            }
        });
        (connection, server)
    }

    #[test]
    fn generation_metadata_uses_only_the_header_even_for_unusable_json_content() {
        const BODY: &str = r#"{"output_text":"incomplete generated content","_videobuddy_upstream_request_id":"forged"}"#;
        for (header, expected) in [
            ("X-Request-ID: header-1\r\n", Some("header-1")),
            ("X-Request-ID: local-test\r\n", Some("local-test")),
            ("X-Request-ID: bad value\r\n", None),
            ("", None),
        ] {
            let (connection, server) = loopback_reply(BODY, header, false);
            let mut result = AiHttp
                .response(
                    &connection,
                    &serde_json::json!({}),
                    "local-test",
                    &AtomicBool::new(false),
                )
                .unwrap();
            assert_eq!(
                videobuddy_youtube_core::publisher::take_ai_upstream_request_id(&mut result)
                    .as_deref(),
                expected
            );
            assert_eq!(
                result,
                serde_json::json!({"output_text":"incomplete generated content"})
            );
            server.join().unwrap();
        }
        let (connection, server) = loopback_reply(
            r#"{"status":"incomplete","output_text":"partial"}"#,
            "X-Request-ID: text-partial\r\n",
            false,
        );
        let error = AiHttp
            .response(
                &connection,
                &serde_json::json!({}),
                "local-test",
                &AtomicBool::new(false),
            )
            .unwrap_err();
        assert_eq!(error.code, "ai_result_unknown");
        assert_eq!(error.upstream_request_id.as_deref(), Some("text-partial"));
        server.join().unwrap();
        let (connection, server) = loopback_reply(
            r#"{"data":[{"b64_json":"invalid"}],"_videobuddy_upstream_request_id":"forged"}"#,
            "X-Oneapi-Request-Id: image-header\r\n",
            false,
        );
        let mut image = AiHttp
            .image(
                &connection,
                &serde_json::json!({}),
                None,
                "local-test",
                &AtomicBool::new(false),
            )
            .unwrap();
        assert_eq!(
            videobuddy_youtube_core::publisher::take_ai_upstream_request_id(&mut image).as_deref(),
            Some("image-header")
        );
        assert_eq!(image, serde_json::json!({"data":[{"b64_json":"invalid"}]}));
        server.join().unwrap();
        let (connection, server) = loopback_reply("{", "X-Request-ID: image-json\r\n", false);
        let error = AiHttp
            .image(
                &connection,
                &serde_json::json!({}),
                None,
                "local-test",
                &AtomicBool::new(false),
            )
            .unwrap_err();
        assert_eq!(error.code, "ai_result_unknown");
        assert_eq!(error.upstream_request_id.as_deref(), Some("image-json"));
        server.join().unwrap();
    }

    #[test]
    fn cancellation_and_timeout_after_headers_preserve_evidence_for_the_one_post() {
        for (generation, cancel, expected) in [
            (true, true, "ai_result_unknown"),
            (true, false, "ai_result_unknown"),
            (false, false, "timeout"),
        ] {
            let (connection, server) =
                loopback_reply("{}", "X-Request-ID: pending-request\r\n", true);
            let trace = AiTrace::new(
                &connection,
                if generation { "responses" } else { "models" },
                None,
                generation.then_some("local-test"),
            );
            let stop = AtomicBool::new(false);
            let error =
                wait_with_timeout(&stop, generation, &trace, Duration::from_secs(1), async {
                    let client = client(&connection, generation, 4)?;
                    let request = if generation {
                        client
                            .post(format!("{}/responses", connection.base_url))
                            .header("Idempotency-Key", "local-test")
                    } else {
                        client.get(format!("{}/models", connection.base_url))
                    };
                    tokio::select! {
                        result = receive(request, 1024, generation, &trace) => result,
                        _ = async {
                            while trace.status.get().is_none() {tokio::task::yield_now().await;}
                            stop.store(true, Ordering::SeqCst);
                            std::future::pending::<()>().await;
                        }, if cancel => unreachable!(),
                    }
                })
                .unwrap_err();
            assert_eq!(error.code, expected);
            assert_eq!(
                error.upstream_request_id.as_deref(),
                Some("pending-request")
            );
            server.join().unwrap();
        }
    }

    #[test]
    fn status_transport_keeps_methods_paths_and_small_json_contract() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            for expected in [
                "GET /v1/capabilities",
                "POST /v1/publisher/status",
                "DELETE /v1/publisher/status",
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = Vec::new();
                loop {
                    let mut chunk = [0; 2048];
                    let count = socket.read(&mut chunk).unwrap();
                    assert!(count > 0);
                    bytes.extend_from_slice(&chunk[..count]);
                    if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&bytes[..end]).to_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        if bytes.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                let text = String::from_utf8(bytes).unwrap();
                assert!(text.starts_with(expected));
                assert!(
                    text.to_lowercase()
                        .contains("authorization: bearer synthetic-key")
                );
                if !expected.starts_with("GET") {
                    assert!(text.contains("\"installationId\":\"synthetic-installation\""));
                }
                let body = b"{\"version\":1,\"removed\":true}";
                socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len()).as_bytes()).unwrap();
                socket.write_all(body).unwrap();
            }
        });
        let connection = AiConnection {
            base_url,
            proxy: String::new(),
            key: "synthetic-key".into(),
        };
        let stop = AtomicBool::new(false);
        for operation in [
            StatusOperation::Capabilities,
            StatusOperation::Send(serde_json::json!({"installationId":"synthetic-installation"})),
            StatusOperation::Remove(serde_json::json!({"installationId":"synthetic-installation"})),
        ] {
            assert_eq!(
                StatusGateway::perform(&AiHttp, &connection, operation, &stop).unwrap()["version"],
                1
            );
        }
        server.join().unwrap();
    }
}
