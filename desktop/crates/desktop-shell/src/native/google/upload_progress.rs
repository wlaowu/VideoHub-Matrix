use super::*;
use std::{
    pin::Pin,
    sync::{Arc, atomic::AtomicU64},
    task::{Context, Poll},
    time::Instant,
};
use videobuddy_youtube_core::publisher::TransferWatch;

/// Counts bytes accepted from the request body by HTTP. This is local submission,
/// separate from the remote Range acknowledgement and from bytes on the physical wire.
struct UploadBody {
    bytes: Vec<u8>,
    position: usize,
    submitted: Arc<AtomicU64>,
}
impl futures_core::Stream for UploadBody {
    type Item = std::io::Result<Vec<u8>>;
    fn poll_next(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.position == self.bytes.len() {
            return Poll::Ready(None);
        }
        let end = (self.position + 64 * 1024).min(self.bytes.len());
        let part = self.bytes[self.position..end].to_vec();
        self.position = end;
        self.submitted.store(end as u64, Ordering::SeqCst);
        Poll::Ready(Some(Ok(part)))
    }
}
pub(super) fn send(
    connection: &GoogleConnection,
    url: &str,
    size: u64,
    offset: u64,
    bytes: Vec<u8>,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(u64, bool) -> Result<()>,
) -> Result<GoogleReply> {
    let length = bytes.len() as u64;
    if length == 0 || offset.checked_add(length).is_none_or(|end| end > size) {
        return Err(Error::business(
            "upload_range_invalid",
            "上传分块范围无效，已停止。",
        ));
    }
    let submitted = Arc::new(AtomicU64::new(0));
    let body = UploadBody {
        bytes,
        position: 0,
        submitted: submitted.clone(),
    };
    let request = configured_client(
        &network::effective_proxy(&connection.proxy),
        TimeoutPolicy::Transfer,
    )?
    .put(session(url)?)
    .bearer_auth(&connection.token)
    .header("Content-Length", length)
    .header(
        "Content-Range",
        format!("bytes {offset}-{}/{size}", offset + length - 1),
    )
    .body(reqwest::Body::wrap_stream(body));
    transmit(
        request,
        stop,
        &submitted,
        progress,
        Duration::from_secs(60),
        Duration::from_secs(180),
    )
}
fn transmit(
    request: RequestBuilder,
    stop: &AtomicBool,
    submitted: &AtomicU64,
    progress: &mut dyn FnMut(u64, bool) -> Result<()>,
    warning_after: Duration,
    recover_after: Duration,
) -> Result<GoogleReply> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| Error::internal("upload runtime", e))?;
    runtime.block_on(async {
        let response = receive(request);
        tokio::pin!(response);
        let started = Instant::now();
        let mut watch = TransferWatch::new(0, 0);
        let mut ticker = tokio::time::interval(Duration::from_millis(250).min(warning_after / 4));
        loop {
            if stop.load(Ordering::SeqCst) { return Err(Error::business("cancelled", "已暂停，可稍后继续")); }
            tokio::select! {
                result = &mut response => {
                    progress(submitted.load(Ordering::SeqCst), false)?;
                    return result;
                }
                _ = ticker.tick() => {
                    let bytes = submitted.load(Ordering::SeqCst);
                    let idle = watch.idle_for(started.elapsed(), bytes, 0);
                    progress(bytes, idle >= warning_after)?;
                    if idle >= recover_after {
                        // Dropping the future closes this request before the caller probes the
                        // same resumable session. No parallel status query races a live PUT.
                        return Err(Error::business("upload_stalled", "上传连续 3 分钟没有数据增长，准备核对原断点。"));
                    }
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    fn server(status: bool) -> (String, std::thread::JoinHandle<usize>) {
        let server = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut received = Vec::new();
            loop {
                let mut chunk = [0; 4096];
                let n = socket.read(&mut chunk).unwrap();
                assert!(n > 0);
                received.extend_from_slice(&chunk[..n]);
                if let Some(header) = received.windows(4).position(|bytes| bytes == b"\r\n\r\n")
                    && received.len() >= header + 4 + 65536
                {
                    if status {
                        socket.write_all(b"HTTP/1.1 308 Resume Incomplete\r\nRange: bytes=0-65535\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                    } else {
                        std::thread::sleep(Duration::from_millis(250));
                    }
                    return received.len() - header - 4;
                }
            }
        });
        (url, worker)
    }
    #[test]
    fn request_body_submission_and_server_acknowledgement_are_separate_and_payload_is_complete() {
        let (url, server) = server(true);
        let submitted = Arc::new(AtomicU64::new(0));
        let body = UploadBody {
            bytes: vec![7; 65536],
            position: 0,
            submitted: submitted.clone(),
        };
        let request = client_for("", false)
            .unwrap()
            .put(url)
            .header("Content-Length", 65536)
            .body(reqwest::Body::wrap_stream(body));
        let mut samples = Vec::new();
        let reply = transmit(
            request,
            &AtomicBool::new(false),
            &submitted,
            &mut |bytes, warning| {
                samples.push((bytes, warning));
                Ok(())
            },
            Duration::from_secs(1),
            Duration::from_secs(2),
        )
        .unwrap();
        assert_eq!(reply.status, 308);
        assert_eq!(reply.range, "bytes=0-65535");
        assert_eq!(server.join().unwrap(), 65536);
        assert_eq!(samples.last(), Some(&(65536, false)));
    }
    #[test]
    fn unchanged_counters_warn_and_end_request_before_recovery_and_user_cancel_stays_cancelled() {
        let (url, server) = server(false);
        let submitted = Arc::new(AtomicU64::new(0));
        let body = UploadBody {
            bytes: vec![7; 65536],
            position: 0,
            submitted: submitted.clone(),
        };
        let request = client_for("", false)
            .unwrap()
            .put(url)
            .header("Content-Length", 65536)
            .body(reqwest::Body::wrap_stream(body));
        let mut warned = false;
        let error = transmit(
            request,
            &AtomicBool::new(false),
            &submitted,
            &mut |_, warning| {
                warned |= warning;
                Ok(())
            },
            Duration::from_millis(30),
            Duration::from_millis(90),
        )
        .err()
        .unwrap();
        assert!(warned);
        assert_eq!(error.code, "upload_stalled");
        assert_eq!(server.join().unwrap(), 65536);
        let request = client_for("", false).unwrap().put("http://127.0.0.1:1");
        let error = transmit(
            request,
            &AtomicBool::new(true),
            &AtomicU64::new(0),
            &mut |_, _| Ok(()),
            Duration::from_secs(60),
            Duration::from_secs(180),
        )
        .err()
        .unwrap();
        assert_eq!(error.code, "cancelled");
    }
}
