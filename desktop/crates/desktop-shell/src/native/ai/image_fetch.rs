use std::{
    io::Cursor,
    net::{IpAddr, SocketAddr},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use image::{ImageFormat, ImageReader, Limits};
use videobuddy_youtube_core::publisher::{AiImageUrl, Error, Result};

const MAX_BYTES: usize = 24 * 1024 * 1024;
const MAX_PIXELS: u64 = 24_000_000;

pub(super) fn download(receipt: &AiImageUrl, stop: &AtomicBool) -> Result<Vec<u8>> {
    fetch(&receipt.checked_url()?, stop, false)
}

fn fetch(url: &url::Url, stop: &AtomicBool, test_loopback: bool) -> Result<Vec<u8>> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| unavailable())?;
    runtime.block_on(async {
        let cancel = async {
            while !stop.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            Err(Error::business("cancelled", "图片续取已取消。"))
        };
        tokio::select! {
            biased;
            result = cancel => result,
            result = tokio::time::timeout(Duration::from_secs(30), read(url, test_loopback)) => {
                result.map_err(|_| unavailable())?
            }
        }
    })
}

async fn read(url: &url::Url, test_loopback: bool) -> Result<Vec<u8>> {
    let host = url.host_str().ok_or_else(blocked)?;
    let port = url.port_or_known_default().ok_or_else(blocked)?;
    let local_test = cfg!(test) && test_loopback && host == "127.0.0.1";
    if !local_test && url.scheme() != "https" {
        return Err(blocked());
    }
    let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| unavailable())?
        .collect();
    if addresses.is_empty() || !local_test && addresses.iter().any(|addr| !public_ip(addr.ip())) {
        return Err(blocked());
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .https_only(!local_test)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(8))
        // Attach the validated addresses to this request's own resolver/TLS client.
        .resolve_to_addrs(host, &addresses)
        .build()
        .map_err(|_| unavailable())?;
    let mut response = client
        .get(url.clone())
        .send()
        .await
        .map_err(|_| unavailable())?;
    let status = response.status();
    if status.is_redirection() {
        return Err(blocked());
    }
    if matches!(status.as_u16(), 401 | 403 | 404 | 410) {
        return Err(Error::business(
            "image_url_expired",
            "原图片地址已失效，请按请求编号向服务商核对。",
        ));
    }
    if !status.is_success() {
        return Err(unavailable());
    }
    if response
        .content_length()
        .is_some_and(|value| value > MAX_BYTES as u64)
    {
        return Err(invalid_image());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_BYTES {
            return Err(invalid_image());
        }
        bytes.extend_from_slice(&chunk);
    }
    validate_image(&bytes)?;
    Ok(bytes)
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !matches!(a, 0 | 10 | 127 | 224..=255)
                && !matches!(
                    (a, b),
                    (100, 64..=127) | (169, 254) | (172, 16..=31) | (192, 168) | (198, 18..=19)
                )
                && !matches!(
                    (a, b, c),
                    (192, 0, 0 | 2) | (192, 88, 99) | (198, 51, 100) | (203, 0, 113)
                )
        }
        IpAddr::V6(ip) => {
            let [first, second, ..] = ip.segments();
            (0x2000..0x4000).contains(&first)
                && !(first == 0x2001 && (second < 0x0200 || second == 0x0db8))
                && first != 0x2002
        }
    }
}

fn validate_image(bytes: &[u8]) -> Result<()> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| invalid_image())?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP)
    ) {
        return Err(invalid_image());
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let decoder = reader.into_decoder().map_err(|_| invalid_image())?;
    use image::ImageDecoder;
    let (width, height) = decoder.dimensions();
    if width < 64 || height < 64 || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(invalid_image());
    }
    image::DynamicImage::from_decoder(decoder).map_err(|_| invalid_image())?;
    Ok(())
}

fn blocked() -> Error {
    Error::business(
        "image_url_blocked",
        "图片下载地址不符合安全要求，请按原请求编号核对。",
    )
}

fn invalid_image() -> Error {
    Error::business("image_invalid", "图片服务返回的数据无效或超过允许尺寸。")
}

fn unavailable() -> Error {
    Error::business(
        "image_download_unavailable",
        "原图片暂未取回，可继续读取同一结果。",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn public_dns_boundary_rejects_internal_and_special_use_addresses() {
        for address in [
            "0.0.0.0",
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.0.1",
            "169.254.169.254",
            "100.100.100.200",
            "198.18.0.1",
            "::1",
            "fe80::1",
            "fd00:ec2::254",
            "::ffff:127.0.0.1",
            "2001:db8::4",
        ] {
            assert!(!public_ip(address.parse().unwrap()), "{address}");
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
        assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
    }

    fn reply(status: &str, body: Vec<u8>) -> (url::Url, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = url::Url::parse(&format!(
            "http://{}/results/a?signature=local",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let status = status.to_owned();
        let thread = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut request = String::new();
            while !request.ends_with("\r\n\r\n") {
                assert!(reader.read_line(&mut request).unwrap() > 0);
            }
            write!(
                socket,
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .unwrap();
            socket.write_all(&body).unwrap();
            request
        });
        (url, thread)
    }

    #[test]
    fn download_reads_only_get_and_rejects_redirects_and_non_images() {
        let mut raw = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(128, 72)
            .write_to(&mut raw, ImageFormat::Png)
            .unwrap();
        let stop = AtomicBool::new(false);
        for (status, body, expected) in [
            ("200 OK", raw.into_inner(), None),
            ("200 OK", b"<svg/>".to_vec(), Some("image_invalid")),
            ("403 Forbidden", Vec::new(), Some("image_url_expired")),
            (
                "302 Found\r\nLocation: http://169.254.169.254/metadata",
                Vec::new(),
                Some("image_url_blocked"),
            ),
        ] {
            let (url, server) = reply(status, body);
            let result = fetch(&url, &stop, true);
            assert_eq!(
                result.err().as_ref().map(|error| error.code.as_str()),
                expected
            );
            let request = server.join().unwrap().to_ascii_lowercase();
            assert!(request.starts_with("get /results/a?signature=local http/1.1"));
            assert!(!request.contains("authorization:") && !request.contains("cookie:"));
        }
    }
}
