use super::*;
use videobuddy_youtube_core::publisher::PublisherBillingRequest;
pub(super) fn exchange(
    request: PublisherBillingRequest<'_>,
    stop: &AtomicBool,
) -> Result<AccountReply> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| Error::internal("billing runtime", e))?;
    runtime.block_on(async{
 let operation=async{
  let mut builder=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(if request.path=="ai/execute"{620}else{25}));
  if !request.proxy.is_empty(){builder=builder.proxy(reqwest::Proxy::all(request.proxy).map_err(network)?);}
  let method=reqwest::Method::from_bytes(request.method.as_bytes()).map_err(|e|Error::internal("billing method",e))?;
  let mut outgoing=builder.build().map_err(network)?.request(method,format!("{}/api/v5/products/publisher/billing/{}",request.origin,request.path)).bearer_auth(request.token);
  if let Some(key)=request.key{outgoing=outgoing.header("X-Videobuddy-AI-Key",key);}
  if let Some(body)=request.body{outgoing=outgoing.json(body);}
  let mut response=outgoing.send().await.map_err(network)?;let status=response.status().as_u16();if (300..400).contains(&status){return Err(Error::business("account_redirect","平台返回了地址跳转，未向其他地址发送登录凭据。"));}
  let mut bytes=Vec::new();while let Some(part)=response.chunk().await.map_err(network)?{if bytes.len()+part.len()>50*1024*1024{return Err(Error::business("publisher_billing_protocol","平台响应过大，已保留原请求编号。"));}bytes.extend_from_slice(&part);}
  let body=serde_json::from_slice(&bytes).map_err(|_|invalid_reply(status))?;Ok(AccountReply{status,body})
 };
 let cancelled=async{loop{if stop.load(Ordering::SeqCst){break;}tokio::time::sleep(Duration::from_millis(25)).await;}};
 tokio::select!{biased;_=cancelled=>Err(Error::business("cancelled","已停止本机等待，原请求与积分状态已保留。")),result=operation=>result}
 })
}

fn invalid_reply(status: u16) -> Error {
    let (code, message) = match status {
        413 => (
            "publisher_billing_body_too_large",
            "平台未接收本次素材，上传内容超过服务入口限制。请保留原请求编号并联系服务提供方。",
        ),
        429 => (
            "AI_GATEWAY_BUSY",
            "AI 服务当前繁忙，已保留原请求编号，请稍后核对原请求并重试。",
        ),
        504 => (
            "account_timeout",
            "平台等待生成结果超时，已保留原请求编号，请稍后核对原结果。",
        ),
        500..=599 => (
            "account_network",
            "平台服务暂时不可用，已保留原请求编号，请稍后核对原结果。",
        ),
        _ => (
            "publisher_billing_protocol",
            "平台返回格式不兼容，请保留原请求编号。",
        ),
    };
    Error::business(code, message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };
    #[test]
    fn billing_transport_classifies_html_gateway_failures_without_losing_request_identity() {
        for (status, expected) in [
            (413, "publisher_billing_body_too_large"),
            (429, "AI_GATEWAY_BUSY"),
            (502, "account_network"),
            (503, "account_network"),
            (504, "account_timeout"),
            (200, "publisher_billing_protocol"),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let origin = format!("http://{}", listener.local_addr().unwrap());
            let worker = thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = [0; 8192];
                let received = socket.read(&mut request).unwrap();
                assert!(received > 0);
                let body = "<html>synthetic gateway error</html>";
                write!(socket, "HTTP/1.1 {status} Gateway\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            });
            let result = exchange(
                PublisherBillingRequest {
                    origin: &origin,
                    proxy: "",
                    token: "synthetic-software-token",
                    key: Some("synthetic-ai-key"),
                    method: "POST",
                    path: "ai/execute",
                    body: None,
                },
                &AtomicBool::new(false),
            );
            worker.join().unwrap();
            assert_eq!(result.err().unwrap().code, expected, "HTTP {status}");
        }
    }
    #[test]
    fn billing_transport_sends_only_scoped_headers_and_never_follows_a_redirect() {
        for path in ["wallet", "ai/quote"] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let origin = format!("http://{}", listener.local_addr().unwrap());
            let expected = path.to_string();
            let worker = thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = [0; 8192];
                let n = socket.read(&mut bytes).unwrap();
                let header = String::from_utf8_lossy(&bytes[..n]).to_ascii_lowercase();
                assert!(header.contains("authorization: bearer synthetic-software-token"));
                assert_eq!(
                    header.contains("x-videobuddy-ai-key: synthetic-ai-key"),
                    expected.starts_with("ai/")
                );
                socket.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: https://untrusted.example.test/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            });
            let result = exchange(
                PublisherBillingRequest {
                    origin: &origin,
                    proxy: "",
                    token: "synthetic-software-token",
                    key: if path.starts_with("ai/") {
                        Some("synthetic-ai-key")
                    } else {
                        None
                    },
                    method: "GET",
                    path,
                    body: None,
                },
                &AtomicBool::new(false),
            );
            worker.join().unwrap();
            assert_eq!(result.err().unwrap().code, "account_redirect");
        }
    }
}
