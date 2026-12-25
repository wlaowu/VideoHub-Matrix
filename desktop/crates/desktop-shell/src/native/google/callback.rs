use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{Error, GoogleCallback, Result};

pub(super) struct Loopback {
    listener: TcpListener,
    port: u16,
}
impl Loopback {
    pub(super) fn bind() -> Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        Ok(Self { listener, port })
    }
    fn handle(
        &self,
        mut socket: TcpStream,
        state: &str,
        stop: &AtomicBool,
    ) -> Result<Option<String>> {
        socket.set_nonblocking(false)?;
        socket.set_read_timeout(Some(Duration::from_millis(100)))?;
        socket.set_write_timeout(Some(Duration::from_secs(2)))?;
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut bytes = Vec::new();
        while !bytes.windows(4).any(|b| b == b"\r\n\r\n") {
            if stop.load(Ordering::SeqCst) {
                respond(&mut socket, 410, "本次授权已取消。")?;
                return Ok(None);
            }
            if bytes.len() > 16384 || Instant::now() >= deadline {
                respond(&mut socket, 400, "授权请求无效。")?;
                return Ok(None);
            }
            let mut buffer = [0; 1024];
            match socket.read(&mut buffer) {
                Ok(0) => return Ok(None),
                Ok(count) => bytes.extend_from_slice(&buffer[..count]),
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) => {}
                Err(_) => return Ok(None),
            }
        }
        let text = String::from_utf8_lossy(&bytes);
        let mut lines = text.split("\r\n");
        let mut request = lines.next().unwrap_or("").split_whitespace();
        let method = request.next();
        let target = request.next().unwrap_or("");
        let host = lines
            .filter_map(|line| line.split_once(':'))
            .find(|(key, _)| key.eq_ignore_ascii_case("host"))
            .map(|(_, value)| value.trim());
        let address = format!("127.0.0.1:{}", self.port);
        let url = url::Url::parse(&format!("http://{address}{target}"));
        let mut result = None;
        if method == Some("GET")
            && target.starts_with('/')
            && host == Some(address.as_str())
            && let Ok(url) = url
            && url.path() == "/callback"
        {
            let supplied = url
                .query_pairs()
                .find(|(name, value)| name == "state" && !value.is_empty())
                .map(|(_, value)| value.into_owned())
                .unwrap_or_default();
            let equal = supplied.len() == state.len()
                && supplied
                    .bytes()
                    .zip(state.bytes())
                    .fold(0u8, |m, (a, b)| m | (a ^ b))
                    == 0;
            if equal {
                result = Some(
                    url.query_pairs()
                        .find(|(name, value)| name == "code" && !value.is_empty())
                        .map(|(_, value)| value.into_owned())
                        .unwrap_or_default(),
                );
            }
        }
        if stop.load(Ordering::SeqCst) {
            respond(&mut socket, 410, "本次授权已取消。")?;
            return Ok(None);
        }
        if result.is_some() {
            respond(
                &mut socket,
                200,
                "授权页面已返回，请回到 VideoHub 查看结果。",
            )?;
        } else {
            respond(&mut socket, 400, "授权请求无效。")?;
        }
        Ok(result)
    }
}
fn respond(socket: &mut TcpStream, status: u16, text: &str) -> Result<()> {
    let reason = match status {
        200 => "OK",
        410 => "Gone",
        _ => "Bad Request",
    };
    // Browser navigation may close the connection after delivering a valid code.
    // The callback identity check, not delivery of its informational page, owns acceptance.
    match socket.write_all(format!("HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",text.len()).as_bytes()) {
        Ok(()) => Ok(()),
        Err(error) if matches!(error.kind(),std::io::ErrorKind::BrokenPipe|std::io::ErrorKind::ConnectionReset|std::io::ErrorKind::ConnectionAborted|std::io::ErrorKind::TimedOut|std::io::ErrorKind::WouldBlock) => Ok(()),
        Err(error)=>Err(error.into()),
    }
}
impl GoogleCallback for Loopback {
    fn redirect_url(&self) -> String {
        format!("http://127.0.0.1:{}/callback", self.port)
    }
    fn receive(&mut self, state: &str, stop: &AtomicBool) -> Result<String> {
        let deadline = Instant::now() + Duration::from_secs(1800);
        while !stop.load(Ordering::SeqCst) && Instant::now() < deadline {
            match self.listener.accept() {
                Ok((socket, _)) => {
                    if let Some(code) = self.handle(socket, state, stop)? {
                        return Ok(code);
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(50))
                }
                Err(error) => return Err(error.into()),
            }
        }
        if stop.load(Ordering::SeqCst) {
            Err(Error::business("cancelled", "已取消本次授权。"))
        } else {
            Ok(String::new())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wrong_state_and_foreign_host_do_not_consume_owned_callback() {
        let mut callback = Loopback::bind().unwrap();
        let port = callback.port;
        let server = std::thread::spawn(move || {
            callback
                .receive("expected-state", &AtomicBool::new(false))
                .unwrap()
        });
        let request = |host: &str, state: &str| {
            let mut socket = TcpStream::connect(("127.0.0.1", port)).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            socket.write_all(format!("GET /callback?code=synthetic-code&state={state} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).unwrap();
            let mut reply = String::new();
            socket.read_to_string(&mut reply).unwrap();
            reply
        };
        assert!(request(&format!("127.0.0.1:{port}"), "wrong").starts_with("HTTP/1.1 400"));
        assert!(request("foreign.example", "expected-state").starts_with("HTTP/1.1 400"));
        assert!(
            request(&format!("127.0.0.1:{port}"), "expected-state").starts_with("HTTP/1.1 200")
        );
        assert_eq!(server.join().unwrap(), "synthetic-code");
    }
}
