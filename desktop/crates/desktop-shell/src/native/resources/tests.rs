use super::*;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::Arc,
};

struct Server {
    origin: String,
    calls: Arc<Mutex<Vec<String>>>,
    stop: Arc<AtomicBool>,
    worker: Option<std::thread::JoinHandle<()>>,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.worker.take().unwrap().join().unwrap();
    }
}
fn server(responses: Vec<String>) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let calls = Arc::new(Mutex::new(Vec::new()));
    let stop = Arc::new(AtomicBool::new(false));
    let (c, s) = (calls.clone(), stop.clone());
    let worker = std::thread::spawn(move || {
        let mut next = responses.into_iter();
        while !s.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((mut socket, _)) => {
                    // Windows inherits the listener's nonblocking mode on accepted sockets.
                    // Wait for the complete request instead of treating WouldBlock as EOF.
                    socket.set_nonblocking(false).unwrap();
                    socket
                        .set_read_timeout(Some(Duration::from_secs(1)))
                        .unwrap();
                    let mut bytes = Vec::new();
                    loop {
                        let mut b = [0u8; 1024];
                        let Ok(n) = socket.read(&mut b) else { break };
                        if n == 0 {
                            break;
                        }
                        bytes.extend_from_slice(&b[..n]);
                        if bytes.windows(4).any(|b| b == b"\r\n\r\n") {
                            break;
                        }
                    }
                    if !bytes.windows(4).any(|b| b == b"\r\n\r\n") {
                        continue;
                    }
                    c.lock()
                        .unwrap()
                        .push(String::from_utf8_lossy(&bytes).into_owned());
                    if let Some(reply) = next.next() {
                        let _ = socket.write_all(reply.as_bytes());
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(5))
                }
                Err(e) => panic!("{e}"),
            }
        }
    });
    Server {
        origin,
        calls,
        stop,
        worker: Some(worker),
    }
}
fn response(status: u16, headers: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}",
        body.len()
    )
}
fn read(s: &Server, token: Option<&str>) -> Result<ResourceHttpReply> {
    ResourceHttp.get(
        ResourceHttpRequest {
            origin: &s.origin,
            proxy: "",
            path: "/capabilities",
            token,
            deadline: Instant::now() + Duration::from_secs(25),
        },
        &AtomicBool::new(false),
    )
}

#[test]
fn resource_fixture_ignores_connections_closed_before_http_headers() {
    let s = server(vec![response(
        200,
        "Content-Type: application/json\r\n",
        "{}",
    )]);
    // A client may abandon a TCP connection before sending an HTTP request.
    // That connection must not consume the next scripted response.
    drop(std::net::TcpStream::connect(s.origin.trim_start_matches("http://")).unwrap());
    assert_eq!(read(&s, None).unwrap().status, 200);
    assert_eq!(s.calls.lock().unwrap().len(), 1);
}

#[test]
fn resource_fixture_waits_for_delayed_complete_http_headers() {
    let s = server(vec![response(
        200,
        "Content-Type: application/json\r\n",
        "{}",
    )]);
    let mut socket = std::net::TcpStream::connect(s.origin.trim_start_matches("http://")).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    std::thread::sleep(Duration::from_millis(50));
    socket
        .write_all(b"GET /api/v5/capabilities HTTP/1.1\r\n")
        .unwrap();
    std::thread::sleep(Duration::from_millis(50));
    socket.write_all(b"Host: localhost\r\n\r\n").unwrap();
    let mut reply = String::new();
    socket.read_to_string(&mut reply).unwrap();
    assert!(reply.starts_with("HTTP/1.1 200"));
    assert_eq!(s.calls.lock().unwrap().len(), 1);
}

#[test]
fn resource_transport_keeps_bearer_off_public_requests_and_does_not_follow_redirects() {
    let s = server(vec![
        response(200, "Content-Type: application/json\r\n", "{}"),
        response(302, "Location: http://127.0.0.1:1/trap\r\n", ""),
    ]);
    assert_eq!(read(&s, None).unwrap().status, 200);
    assert_eq!(
        read(&s, Some("synthetic-token")).err().unwrap().code,
        "resource_redirect"
    );
    let calls = s.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert!(!calls[0].to_lowercase().contains("authorization"));
    assert!(calls[1].contains("Bearer synthetic-token"));
    assert!(!calls.iter().any(|v| v.to_lowercase().contains("cookie:")));
    assert!(calls[0].contains("cache-control: no-store"));
}
#[test]
fn resource_transport_retries_a_transient_server_failure_only_once() {
    let s = server(vec![
        response(500, "Content-Type: text/html\r\n", "temporary"),
        response(200, "Content-Type: application/json\r\n", "{}"),
    ]);
    assert_eq!(read(&s, None).unwrap().status, 200);
    assert_eq!(s.calls.lock().unwrap().len(), 2);
    let s = server(vec![
        response(503, "Content-Type: application/json\r\n", "{}"),
        response(503, "Content-Type: application/json\r\n", "{}"),
    ]);
    assert_eq!(read(&s, None).unwrap().status, 503);
    assert_eq!(s.calls.lock().unwrap().len(), 2);
}
#[test]
fn resource_transport_module_denial_is_not_retried_and_retry_after_is_bounded() {
    let s = server(vec![response(
        503,
        "Content-Type: application/json\r\n",
        "{\"code\":\"RESOURCE_DISABLED\"}",
    )]);
    assert_eq!(read(&s, None).unwrap().status, 503);
    assert_eq!(s.calls.lock().unwrap().len(), 1);
    let s = server(vec![response(
        429,
        "Content-Type: application/json\r\nRetry-After: 60\r\n",
        "{}",
    )]);
    assert_eq!(read(&s, None).unwrap().status, 429);
    assert_eq!(s.calls.lock().unwrap().len(), 1);
    let s = server(vec![
        response(
            429,
            "Content-Type: application/json\r\nRetry-After: 0\r\n",
            "{}",
        ),
        response(200, "Content-Type: application/json\r\n", "{}"),
    ]);
    assert_eq!(read(&s, None).unwrap().status, 200);
    assert_eq!(s.calls.lock().unwrap().len(), 2);
}
#[test]
fn resource_transport_rejects_non_json_and_oversized_declared_or_streamed_bodies() {
    for reply in [response(200,"Content-Type: text/html\r\n","{}"),"HTTP/1.1 200 Test\r\nContent-Type: application/json\r\nContent-Length: 8388609\r\nConnection: close\r\n\r\n".into(),format!("HTTP/1.1 200 Test\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}","x".repeat(MAX_BODY+1))] {
        let s=server(vec![reply]);assert_eq!(read(&s,None).err().unwrap().code,"resource_protocol");assert_eq!(s.calls.lock().unwrap().len(),1);
    }
}
#[test]
fn resource_transport_preserves_opaque_denial_status_without_retrying() {
    for status in [401, 403] {
        for (content_type, body) in [
            ("text/html", "<html>denied</html>"),
            ("application/json", "{broken"),
        ] {
            let s = server(vec![response(
                status,
                &format!(
                    "Content-Type: {content_type}\r\nx-videobuddy-request-id: gateway-safe\r\n"
                ),
                body,
            )]);
            let reply = read(&s, Some("synthetic-token")).unwrap();
            assert_eq!(reply.status, status);
            assert!(reply.body.is_null());
            assert_eq!(reply.request_id.as_deref(), Some("gateway-safe"));
            assert_eq!(s.calls.lock().unwrap().len(), 1);
        }
    }
    let s = server(vec!["HTTP/1.1 403 Test\r\nContent-Type: application/json\r\nContent-Length: 8388609\r\nConnection: close\r\n\r\n".into()]);
    assert_eq!(read(&s, None).unwrap().status, 403);
    assert_eq!(s.calls.lock().unwrap().len(), 1);
}
#[test]
fn resource_transport_bounds_opaque_rate_limit_retry_and_retains_its_status() {
    let reply = response(
        429,
        "Content-Type: application/json\r\nRetry-After: 0\r\n",
        "{broken",
    );
    let s = server(vec![reply.clone(), reply]);
    assert_eq!(read(&s, None).unwrap().status, 429);
    assert_eq!(s.calls.lock().unwrap().len(), 2);
}
#[test]
fn resource_transport_cancel_and_deadline_do_not_wait_for_a_reply() {
    let s = server(vec![]);
    let stop = AtomicBool::new(true);
    let request = || ResourceHttpRequest {
        origin: &s.origin,
        proxy: "",
        path: "/capabilities",
        token: None,
        deadline: Instant::now() + Duration::from_millis(80),
    };
    assert_eq!(
        ResourceHttp.get(request(), &stop).err().unwrap().code,
        "resource_cancelled"
    );
    assert!(s.calls.lock().unwrap().is_empty());
    stop.store(false, Ordering::SeqCst);
    assert_eq!(
        ResourceHttp.get(request(), &stop).err().unwrap().code,
        "resource_timeout"
    );
}
