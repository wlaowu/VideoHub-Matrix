use super::*;
use std::{
    io::{Read, Write},
    net::TcpListener,
};

fn server(responses: Vec<String>) -> (String, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let thread = std::thread::spawn(move || {
        for response in responses {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = [0u8; 4096];
            assert!(socket.read(&mut request).unwrap() > 0);
            socket.write_all(response.as_bytes()).unwrap();
        }
    });
    (url, thread)
}
fn test_client() -> reqwest::Client {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap()
}

#[tokio::test]
async fn update_proxy_routes_metadata_and_resumed_bytes_to_saved_proxy() {
    let (proxy, thread) = server(vec![
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".into(),
        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 2-3/4\r\nContent-Length: 2\r\nConnection: close\r\n\r\nta".into(),
    ]);
    let client = client_for(Some(&proxy), || panic!("saved proxy takes precedence")).unwrap();
    let url = "http://127.0.0.1:0/";
    assert_eq!(
        metadata(&client, url).await.unwrap(),
        Some(serde_json::json!({}))
    );
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("package.part");
    std::fs::write(&file, b"da").unwrap();
    download(
        &client,
        &Transfer::full(url, 4),
        &file,
        &Cancellation::default(),
        |_| {},
        || {},
    )
    .await
    .unwrap();
    thread.join().unwrap();
    assert_eq!(std::fs::read(file).unwrap(), b"data");
}

#[tokio::test]
async fn update_proxy_uses_system_route_when_signed_out_and_keeps_redirect_guard() {
    let (proxy, thread) = server(vec![
        "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".into(),
        "HTTP/1.1 302 Found\r\nLocation: /other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            .into(),
    ]);
    let client = client_for(None, || Ok(Some(proxy))).unwrap();
    let url = "http://updates.invalid/";
    assert!(metadata(&client, url).await.unwrap().is_none());
    assert_eq!(
        metadata(&client, url).await.unwrap_err().code,
        "update_service"
    );
    thread.join().unwrap();
}

#[test]
fn update_proxy_rejects_bad_addresses_without_logging_or_falling_back() {
    for bad in [
        "http://user:secret@localhost:80",
        "http://localhost:7891/private",
        "ftp://localhost:9",
    ] {
        let err = client_for(Some(bad), || panic!("no fallback")).unwrap_err();
        assert_eq!(err.code, "update_proxy");
        assert!(!format!("{err:?}").contains("secret"));
        assert!(err.diagnostic.is_none());
    }
}

#[tokio::test]
async fn metadata_retries_once_and_honors_retry_after() {
    let (url, thread) = server(vec!["HTTP/1.1 429 Too Many Requests\r\nRetry-After: 0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(), "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".into()]);
    assert_eq!(
        metadata(&test_client(), &url).await.unwrap(),
        Some(serde_json::json!({}))
    );
    thread.join().unwrap();
    assert_eq!(retry_after("500"), 500);
    assert_eq!(retry_after("invalid"), 13);
}

#[tokio::test]
async fn metadata_rejects_redirect_html_and_oversized_body() {
    for headers in [
        "302 Found\r\nLocation: https://example.test",
        "200 OK\r\nContent-Type: text/html",
        "200 OK\r\nContent-Type: application/json\r\nContent-Length: 999999",
    ] {
        let (url, thread) = server(vec![format!(
            "HTTP/1.1 {headers}\r\nConnection: close\r\n\r\n"
        )]);
        assert!(metadata(&test_client(), &url).await.is_err());
        thread.join().unwrap();
    }
}

#[tokio::test]
async fn download_reports_real_bytes_and_rejects_incomplete_data() {
    let temp = tempfile::tempdir().unwrap();
    let (url, thread) = server(vec![
        "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\ndata".into(),
    ]);
    let count = std::sync::atomic::AtomicU64::new(0);
    download(
        &test_client(),
        &Transfer::full(&url, 4),
        &temp.path().join("package"),
        &Cancellation::default(),
        |bytes| {
            count.store(bytes, Ordering::SeqCst);
        },
        || {},
    )
    .await
    .unwrap();
    thread.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 4);
    assert_eq!(std::fs::read(temp.path().join("package")).unwrap(), b"data");
    let (url, thread) = server(vec![
        "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nda".into(),
    ]);
    assert!(
        download(
            &test_client(),
            &Transfer::full(&url, 4),
            &temp.path().join("incomplete"),
            &Cancellation::default(),
            |_| {},
            || {}
        )
        .await
        .is_err()
    );
    thread.join().unwrap();
}

#[tokio::test]
async fn cancelled_download_never_creates_a_file() {
    let temp = tempfile::tempdir().unwrap();
    let cancellation = Cancellation::default();
    cancellation.cancel();
    let error = download(
        &test_client(),
        &Transfer::full("http://127.0.0.1:1", 4),
        &temp.path().join("cancelled"),
        &cancellation,
        |_| {},
        || {},
    )
    .await
    .unwrap_err();
    assert_eq!(error.code, "update_cancelled");
    assert!(!temp.path().join("cancelled").exists());
}

#[tokio::test]
async fn no_content_is_the_only_empty_manifest_response() {
    let (url, thread) = server(vec![
        "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".into(),
        "HTTP/1.1 206 Partial Content\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".into(),
    ]);
    assert!(metadata(&test_client(), &url).await.unwrap().is_none());
    assert!(metadata(&test_client(), &url).await.is_err());
    thread.join().unwrap();
}

#[tokio::test]
async fn resume_checks_the_exact_range_and_handles_full_responses() {
    for (response, ok) in [
        (
            "206 Partial Content\r\nContent-Range: bytes 2-3/4\r\nContent-Length: 2\r\n\r\nta",
            true,
        ),
        (
            "206 Partial Content\r\nContent-Range: bytes 1-2/4\r\nContent-Length: 2\r\n\r\nta",
            false,
        ),
        (
            "206 Partial Content\r\nContent-Range: bytes 2-3/5\r\nContent-Length: 2\r\n\r\nta",
            false,
        ),
        ("200 OK\r\nContent-Length: 4\r\n\r\ndata", true),
    ] {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("package.part");
        std::fs::write(&file, b"da").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            let mut byte = [0; 1];
            while !request.ends_with(b"\r\n\r\n") {
                stream.read_exact(&mut byte).unwrap();
                request.push(byte[0]);
            }
            assert!(
                String::from_utf8(request)
                    .unwrap()
                    .to_ascii_lowercase()
                    .contains("\r\nrange: bytes=2-\r\n")
            );
            write!(stream, "HTTP/1.1 {response}").unwrap();
        });
        let result = download(
            &test_client(),
            &Transfer::full(&url, 4),
            &file,
            &Cancellation::default(),
            |_| {},
            || {},
        )
        .await;
        thread.join().unwrap();
        assert_eq!(result.is_ok(), ok);
        assert_eq!(
            std::fs::read(file).unwrap(),
            if ok { &b"data"[..] } else { &b"da"[..] }
        );
    }
}

fn chunk_map(chunks: &[&[u8]]) -> (videobuddy_youtube_core::updates::Artifact, Vec<u8>) {
    use sha2::{Digest, Sha256};
    let data = chunks.concat();
    let mut map = b"VHB1".to_vec();
    map.extend_from_slice(&Sha256::digest(&data));
    for chunk in chunks {
        map.extend_from_slice(&(chunk.len() as u32).to_le_bytes());
        map.extend_from_slice(&Sha256::digest(chunk));
    }
    (
        videobuddy_youtube_core::updates::Artifact {
            url: String::new(),
            signature: String::new(),
            size: data.len() as u64,
            sha256: format!("{:x}", Sha256::digest(data)),
        },
        map,
    )
}

#[tokio::test]
async fn incremental_ranges_use_saved_proxy_and_resume_inside_remote_span() {
    use sha2::{Digest, Sha256};
    let temp = tempfile::tempdir().unwrap();
    let base = vec![7; 131072];
    let hash = format!("{:x}", Sha256::digest(&base));
    std::fs::write(temp.path().join(format!("{hash}.exe")), &base).unwrap();
    let gap = vec![18; 16384];
    let (mut artifact, map) = chunk_map(&[&base, &gap, &base, b"tail"]);
    artifact.url = "http://updater.invalid/file.exe".into();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let proxy = format!("http://{}", listener.local_addr().unwrap());
    let client = client_for(Some(&proxy), || panic!("explicit proxy")).unwrap();
    let part = temp.path().join("download.part");
    std::fs::write(&part, [&base[..], &gap[..13]].concat()).unwrap();
    let handle = std::thread::spawn(move || {
        for (range, bytes) in [
            (None, map),
            (Some((131085, 147455)), vec![18; 16371]),
            (Some((278528, 278531)), b"tail".to_vec()),
        ] {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                let mut byte = [0];
                socket.read_exact(&mut byte).unwrap();
                request.push(byte[0]);
            }
            let request = String::from_utf8(request).unwrap().to_ascii_lowercase();
            if let Some((start, end)) = range {
                assert!(request.starts_with("get http://updater.invalid/file.exe "));
                assert!(request.contains(&format!("\r\nrange: bytes={start}-{end}\r\n")));
                write!(
                    socket,
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {start}-{end}/278532\r\n"
                )
                .unwrap();
            } else {
                assert!(request.starts_with("get http://updater.invalid/file.exe.blocks "));
                write!(socket, "HTTP/1.1 200 OK\r\n").unwrap();
            }
            write!(socket,"Content-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",bytes.len()).unwrap();
            socket.write_all(&bytes).unwrap();
        }
    });
    let cancel = std::sync::Arc::new(Cancellation::default());
    let source = Transfer::select(&client, &artifact, temp.path(), &cancel)
        .await
        .unwrap();
    assert_eq!(source.total(), 16388);
    assert_eq!(source.transferred(131085), 13);
    let count = std::sync::atomic::AtomicU64::default();
    download(
        &client,
        &source,
        &part,
        &cancel,
        |n| count.store(n, Ordering::Relaxed),
        || {},
    )
    .await
    .unwrap();
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::Relaxed), 16388);
    assert_eq!(
        std::fs::read(part).unwrap(),
        [&base[..], &gap[..], &base[..], b"tail"].concat()
    );
}

#[tokio::test]
async fn incremental_never_appends_an_ignored_or_mismatched_range() {
    for headers in [
        "200 OK",
        "206 Partial Content\r\nContent-Range: bytes 1-3/8",
        "206 Partial Content\r\nContent-Range: bytes 0-3/8\r\nContent-Encoding: gzip",
    ] {
        let (url, handle) = server(vec![format!(
            "HTTP/1.1 {headers}\r\nContent-Length: 4\r\nConnection: close\r\n\r\ndata"
        )]);
        assert!(
            request(
                &test_client(),
                &url,
                0..4,
                8,
                true,
                &Cancellation::default()
            )
            .await
            .is_err()
        );
        handle.join().unwrap();
    }
}

#[tokio::test]
async fn incremental_supports_legacy_servers_and_never_uses_an_invalid_index() {
    use sha2::{Digest, Sha256};
    let temp = tempfile::tempdir().unwrap();
    let (mut artifact, _) = chunk_map(&[b"target"]);
    artifact.url = "http://127.0.0.1:0/".into();
    let cancel = std::sync::Arc::new(Cancellation::default());
    let client = test_client();
    std::fs::write(temp.path().join("other.exe"), b"unrelated").unwrap();
    let select = Transfer::select(&client, &artifact, temp.path(), &cancel)
        .await
        .unwrap();
    assert!(!select.is_delta());
    assert_eq!(select.total(), 6);
    let base = temp
        .path()
        .join(format!("{:x}.exe", Sha256::digest(b"base")));
    std::fs::write(&base, b"base").unwrap();
    for (status, length, legacy) in [
        ("404 Not Found", 0, true),
        ("200 OK", 1, false),
        ("200 OK", 72, false), // A truncated index must still offer a plain installer GET.
        ("200 OK", 999999999, false),
        ("302 Found", 0, false),
    ] {
        let (url, handle) = server(vec![format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/octet-stream\r\nContent-Length: {length}\r\nConnection: close\r\n\r\nx"
        )]);
        artifact.url = url;
        let result = Transfer::select(&client, &artifact, temp.path(), &cancel).await;
        handle.join().unwrap();
        if legacy {
            assert!(!result.unwrap().is_delta());
        } else {
            assert!(result.is_err_and(|e| e.code == "update_delta"));
        }
    }
    assert_eq!(std::fs::read(base).unwrap(), b"base");
}

#[tokio::test]
async fn explicit_full_fallback_replaces_partial_only_after_a_valid_plain_get() {
    let dir = tempfile::tempdir().unwrap();
    let part = dir.path().join("download.part");
    std::fs::write(&part, b"bad").unwrap();
    let (mut artifact, _) = chunk_map(&[b"good"]);
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    artifact.url = format!("http://{}/", listener.local_addr().unwrap());
    let thread = std::thread::spawn(move || {
        for response in ["503 Busy", "200 OK"] {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let n = socket.read(&mut request).unwrap();
            assert!(
                !String::from_utf8_lossy(&request[..n])
                    .to_ascii_lowercase()
                    .contains("range:")
            );
            write!(
                socket,
                "HTTP/1.1 {response}\r\nContent-Length: 4\r\nConnection: close\r\n\r\ngood"
            )
            .unwrap();
        }
    });
    let transfer = Transfer::restart(&artifact);
    for ok in [false, true] {
        let result = download(
            &test_client(),
            &transfer,
            &part,
            &Cancellation::default(),
            |_| {},
            || {},
        )
        .await;
        assert_eq!(result.is_ok(), ok);
        assert_eq!(
            std::fs::read(&part).unwrap(),
            if ok { &b"good"[..] } else { &b"bad"[..] }
        );
    }
    thread.join().unwrap();
}
