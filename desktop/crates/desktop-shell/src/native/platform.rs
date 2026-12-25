mod billing;
use serde_json::Value;
use std::{
    io::Read,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use videobuddy_youtube_core::publisher::{
    AccountGateway, AccountReply, Error, LicenseRequest, Result,
};

pub(crate) struct PlatformHttp;
impl AccountGateway for PlatformHttp {
    fn publisher_billing(
        &self,
        request: videobuddy_youtube_core::publisher::PublisherBillingRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<AccountReply> {
        billing::exchange(request, stop)
    }

    fn resource_get(
        &self,
        request: videobuddy_youtube_core::publisher::ResourceHttpRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<videobuddy_youtube_core::publisher::ResourceHttpReply> {
        use videobuddy_youtube_core::publisher::ResourceTransport;
        super::resources::ResourceHttp.get(request, stop)
    }

    fn check_license(
        &self,
        request: LicenseRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<AccountReply> {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| Error::internal("license runtime", e))?;
        runtime.block_on(async {
            let operation=async {
                let mut builder=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(20));
                if !request.proxy.is_empty(){builder=builder.proxy(reqwest::Proxy::all(request.proxy).map_err(network)?);}
                // The License contract accepts only the software session. No AI key or generation payload.
                let mut response=builder.build().map_err(network)?.get(format!("{}/api/v5/products/publisher/me",request.origin)).bearer_auth(request.token).send().await.map_err(network)?;
                let status=response.status().as_u16();
                if (300..400).contains(&status){return Ok(AccountReply{status,body:Value::Null});}
                let mut bytes=Vec::new();
                while let Some(part)=response.chunk().await.map_err(network)? {
                    if bytes.len()+part.len()>65536{return Err(Error::business("account_protocol_invalid","平台账号响应过大。"));}
                    bytes.extend_from_slice(&part);
                }
                let body=serde_json::from_slice(&bytes).map_err(|_|invalid_account_reply(status))?;
                Ok(AccountReply{status,body})
            };
            let cancelled=async {loop {if stop.load(Ordering::SeqCst){break;}tokio::time::sleep(Duration::from_millis(25)).await;}};
            tokio::select! {biased;_ = cancelled=>Err(Error::business("cancelled","已停止本机等待。")), result=operation=>result}
        })
    }
    fn request(
        &self,
        origin: &str,
        proxy: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
    ) -> Result<AccountReply> {
        let mut builder = reqwest::blocking::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20));
        if !proxy.is_empty() {
            builder = builder.proxy(reqwest::Proxy::all(proxy).map_err(network)?);
        }
        let client = builder.build().map_err(network)?;
        let method = reqwest::Method::from_bytes(method.as_bytes())
            .map_err(|e| Error::internal("account request method", e))?;
        let mut request = client.request(method, format!("{origin}/api/v5{path}"));
        if let Some(body) = body {
            request = request.json(body);
        }
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        let response = request.send().map_err(network)?;
        let status = response.status().as_u16();
        if (300..400).contains(&status) {
            return Ok(AccountReply {
                status,
                body: Value::Null,
            });
        }
        let mut bytes = Vec::new();
        response.take(65537).read_to_end(&mut bytes).map_err(|_| {
            Error::business(
                "account_network",
                "暂时无法连接账号服务，请检查网络后重试。",
            )
        })?;
        if bytes.len() > 65536 {
            return Err(Error::business(
                "account_protocol_invalid",
                "平台账号响应过大。",
            ));
        }
        let body = serde_json::from_slice(&bytes).map_err(|_| invalid_account_reply(status))?;
        Ok(AccountReply { status, body })
    }
}
fn invalid_account_reply(status: u16) -> Error {
    Error::business(
        if status == 429 {
            "AI_GATEWAY_BUSY"
        } else if status >= 500 {
            "account_network"
        } else {
            "account_protocol_invalid"
        },
        "账号服务暂时不可用，请稍后重试或联系服务提供方。",
    )
}
fn network(error: reqwest::Error) -> Error {
    // reqwest may embed a URL. Never propagate it into a user-visible error or diagnostic.
    if error.is_timeout() {
        Error::business(
            "account_timeout",
            "连接平台超时，已保留本机记录，请检查网络后重试。",
        )
    } else {
        Error::business(
            "account_network",
            "暂时无法连接账号服务，请检查网络后重试。",
        )
    }
}

#[cfg(test)]
mod tests {
    mod local_resource;
    mod recovery;
    use super::*;
    use std::{io::Write, net::TcpListener, thread};
    #[test]
    #[ignore = "explicit credential-free probe of the configured remote account entry"]
    fn remote_account_connectivity_probe() {
        let origin =
            std::env::var("VIDEO_PUBLISHER_ACCOUNT_PROBE_ORIGIN").expect("explicit probe origin");
        let proxy = std::env::var("VIDEO_PUBLISHER_ACCOUNT_PROBE_PROXY").unwrap_or_default();
        for (method, path, body, expected) in [
            ("GET", "/capabilities", None, 200),
            ("GET", "/products/publisher/me", None, 401),
            (
                "POST",
                "/products/publisher/auth/login",
                Some(serde_json::json!({})),
                400,
            ),
        ] {
            let result = PlatformHttp.request(&origin, &proxy, method, path, body.as_ref(), None);
            match &result {
                Ok(reply) => println!(
                    "account probe method={method} path={path} status={}",
                    reply.status
                ),
                Err(error) => println!(
                    "account probe method={method} path={path} code={}",
                    error.code
                ),
            }
            let reply = result.expect("same account transport must reach the remote service");
            assert_eq!(reply.status, expected);
        }
    }

    #[test]
    #[ignore = "requires the user's local WSL HTTPS platform; run explicitly for local integration"]
    fn local_wsl_https_uses_system_trust_for_both_platform_transports() {
        use videobuddy_youtube_core::publisher::{ResourceHttpRequest, ResourceTransport};
        let origin = "https://127.0.0.1";
        let reply = PlatformHttp
            .request(origin, "", "GET", "/capabilities", None, None)
            .expect("local platform must validate under normal TLS trust");
        assert_eq!(reply.status, 200);
        assert_eq!(reply.body["protocolVersion"], 5);
        assert_eq!(reply.body["productsVersion"], 1);
        assert_eq!(reply.body["profile"], "staging");
        assert_eq!(reply.body["data"]["minimumClientVersion"], "0.1.0");
        let resource_reply = super::super::resources::ResourceHttp
            .get(
                ResourceHttpRequest {
                    origin,
                    proxy: "",
                    path: "/capabilities",
                    token: None,
                    deadline: std::time::Instant::now() + Duration::from_secs(25),
                },
                &AtomicBool::new(false),
            )
            .expect("resource transport must use the same trusted HTTPS entry");
        assert_eq!(resource_reply.status, 200);
        assert_eq!(resource_reply.body["protocolVersion"], 5);
        let denied = PlatformHttp
            .request(origin, "", "GET", "/products/publisher/me", None, None)
            .unwrap();
        assert_eq!(
            denied.status, 401,
            "anonymous requests must stay unauthorized"
        );
    }
    #[test]
    fn license_wait_is_cancelable_and_sends_only_software_token() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        let (finish_tx, finish_rx) = std::sync::mpsc::channel();
        let worker = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut bytes = [0; 8192];
            let n = socket.read(&mut bytes).unwrap();
            let header = String::from_utf8_lossy(&bytes[..n]).to_ascii_lowercase();
            assert!(header.starts_with("get /api/v5/products/publisher/me "));
            assert!(header.contains("authorization: bearer synthetic-software-token"));
            assert!(!header.contains("synthetic-api-key"));
            tx.send(()).unwrap();
            finish_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        });
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let signal = stop.clone();
        let check = thread::spawn(move || {
            PlatformHttp.check_license(
                LicenseRequest {
                    origin: &origin,
                    proxy: "",
                    token: "synthetic-software-token",
                },
                &signal,
            )
        });
        rx.recv_timeout(Duration::from_secs(3)).unwrap();
        let start = std::time::Instant::now();
        stop.store(true, Ordering::SeqCst);
        let result = check.join().unwrap();
        finish_tx.send(()).unwrap();
        worker.join().unwrap();
        assert_eq!(result.err().unwrap().code, "cancelled");
        assert!(start.elapsed() < Duration::from_secs(1));
    }
    #[test]
    fn transport_does_not_follow_redirect_or_read_unbounded_body() {
        for (body, status, expected) in [
            ("".to_string(), 307, "redirect"),
            ("x".repeat(65537), 200, "limit"),
        ] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = server.local_addr().unwrap();
            let worker = thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                let mut buffer = [0; 8192];
                let size = socket.read(&mut buffer).unwrap();
                assert!(
                    String::from_utf8_lossy(&buffer[..size])
                        .starts_with("GET /api/v5/products/publisher/me ")
                );
                write!(socket,"HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nLocation: http://127.0.0.1:1/never\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            });
            let reply = PlatformHttp.request(
                &format!("http://{addr}"),
                "",
                "GET",
                "/products/publisher/me",
                None,
                Some("synthetic-token"),
            );
            if expected == "redirect" {
                assert_eq!(reply.unwrap().status, 307);
            } else {
                assert_eq!(reply.err().unwrap().code, "account_protocol_invalid");
            }
            worker.join().unwrap();
        }
    }
}
