use super::*;
#[cfg(windows)]
use crate::native::system_proxy::system_route;
use std::io::Read;
use std::sync::atomic::Ordering;

#[cfg(windows)]
fn system_proxy(proxy: &str, bypass: Option<reqwest::NoProxy>) -> Result<reqwest::Proxy> {
    Ok(reqwest::Proxy::all(proxy)
        .map_err(|_| Error::business("source_proxy", "系统为海报选择的代理无效。"))?
        .no_proxy(bypass))
}

#[cfg(windows)]
fn poster_proxy_bypassed(host: &str, bypass: &str) -> bool {
    // The approved poster hosts are DNS names, so IP and CIDR entries cannot match them.
    bypass
        .to_ascii_lowercase()
        .split(',')
        .map(str::trim)
        .any(|entry| {
            let domain = entry.strip_prefix('.').unwrap_or(entry);
            !domain.is_empty()
                && (domain == "*"
                    || domain == host
                    || host
                        .strip_suffix(domain)
                        .is_some_and(|prefix| prefix.ends_with('.')))
        })
}

fn poster_client() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .https_only(true)
}

#[cfg(windows)]
fn system_proxy_connection_failed(error: &reqwest::Error) -> bool {
    use std::error::Error as _;
    use std::io::ErrorKind;

    // A rejected HTTP CONNECT is also a connect error. Only retry transport failures.
    error.is_connect()
        && (error.is_timeout()
            || std::iter::successors(error.source(), |&cause| cause.source()).any(|cause| {
                cause.downcast_ref::<std::io::Error>().is_some_and(|io| {
                    matches!(
                        io.kind(),
                        ErrorKind::ConnectionRefused
                            | ErrorKind::ConnectionReset
                            | ErrorKind::ConnectionAborted
                            | ErrorKind::HostUnreachable
                            | ErrorKind::NetworkUnreachable
                            | ErrorKind::NotConnected
                            | ErrorKind::TimedOut
                    )
                })
            }))
}

pub(super) fn download(
    _media: &NativeMedia,
    url: &str,
    folder: &Path,
    options: &DownloadOptions,
    stop: &AtomicBool,
) -> Result<PathBuf> {
    let invalid = || Error::business("resource_image", "资源海报暂时无法读取，请检查后重试。");
    let address = url::Url::parse(url).map_err(|_| invalid())?;
    if address.scheme() != "https"
        || address.username() != ""
        || address.password().is_some()
        || address.port().is_some()
        || !videobuddy_youtube_core::publisher::youtube_thumbnail_host(address.host_str())
    {
        return Err(invalid());
    }
    if stop.load(Ordering::SeqCst) {
        return Err(Error::business("cancelled", "海报读取已暂停。"));
    }
    let mut builder = poster_client();
    #[cfg(windows)]
    let mut routed_through_system_proxy = false;
    if !options.proxy.trim().is_empty() {
        builder = builder.proxy(reqwest::Proxy::all(&options.proxy).map_err(|_| {
            Error::business(
                "source_proxy",
                "海报代理配置无效，请检查「应用设置」中的代理。",
            )
        })?);
    } else {
        #[cfg(windows)]
        if !["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
            .iter()
            .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
        {
            let route = system_route(&address).map_err(|_| {
                Error::business(
                    "source_image_connection_failed",
                    "无法确定海报的系统网络路由。",
                )
            })?;
            // Windows resolves the destination's bypass list and automatic proxy policy.
            builder = builder.no_proxy();
            if let Some(proxy) = route {
                let bypass = std::env::var("NO_PROXY")
                    .or_else(|_| std::env::var("no_proxy"))
                    .unwrap_or_default();
                routed_through_system_proxy =
                    !poster_proxy_bypassed(address.host_str().unwrap_or_default(), &bypass);
                builder = builder
                    .connect_timeout(Duration::from_secs(6))
                    .proxy(system_proxy(
                        &proxy,
                        reqwest::NoProxy::from_string(&bypass),
                    )?);
            }
        }
    }
    if stop.load(Ordering::SeqCst) {
        return Err(Error::business("cancelled", "海报读取已暂停。"));
    }
    let response = builder
        .build()
        .map_err(|_| invalid())?
        .get(address.clone())
        .send();
    #[cfg(windows)]
    let response = if routed_through_system_proxy
        && response.as_ref().is_err_and(system_proxy_connection_failed)
    {
        if stop.load(Ordering::SeqCst) {
            return Err(Error::business("cancelled", "海报读取已暂停。"));
        }
        poster_client()
            .no_proxy()
            .build()
            .map_err(|_| invalid())?
            .get(address)
            .send()
    } else {
        response
    };
    let mut response = response.map_err(|error| {
        Error::business(
            if error.is_timeout() {
                "source_image_timeout"
            } else {
                "source_image_connection_failed"
            },
            "海报连接未完成，请检查网络与代理后继续原任务。",
        )
    })?;
    if !response.status().is_success() {
        let retry_after = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(videobuddy_youtube_core::publisher::resource_retry_after);
        let error = match response.status().as_u16() {
            404 | 410 => Error::business("source_image_missing", "原海报不存在，请更换参考图。"),
            429 => Error::business(
                "source_image_rate_limited",
                "海报来源请求受限，请稍后继续原任务。",
            ),
            500..=599 => {
                Error::business("source_image_temporary", "海报来源暂时不可用，请稍后继续。")
            }
            _ => Error::business(
                "source_image_access_denied",
                "海报来源拒绝访问，请检查网络出口和代理。",
            ),
        };
        return Err(if let Some(delay) = retry_after {
            error.with_retry_after(delay)
        } else {
            error
        });
    }
    let too_large = || {
        Error::business(
            "source_image_size",
            "原海报数据过大，请改用较小的来源图片。",
        )
    };
    if response
        .content_length()
        .is_some_and(|n| n > 8 * 1024 * 1024)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    let mut buffer = [0; 32768];
    loop {
        if stop.load(Ordering::SeqCst) {
            return Err(Error::business("cancelled", "海报读取已暂停。"));
        }
        let count = response.read(&mut buffer).map_err(|_| {
            Error::business(
                "source_image_connection_failed",
                "海报传输中断，请检查网络后继续。",
            )
        })?;
        if count == 0 {
            break;
        }
        if bytes.len() + count > 8 * 1024 * 1024 {
            return Err(too_large());
        }
        bytes.extend_from_slice(&buffer[..count]);
    }
    save_poster(&bytes, folder, stop)
}
fn save_poster(bytes: &[u8], folder: &Path, stop: &AtomicBool) -> Result<PathBuf> {
    let dimensions = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()?
        .into_dimensions()
        .map_err(|_| Error::business("image_invalid", "资源海报不是有效图片。"))?;
    if u64::from(dimensions.0) * u64::from(dimensions.1) > 36_000_000 {
        return Err(Error::business("image_size", "资源海报尺寸过大。"));
    }
    let encoded = images::cover_jpeg(bytes)?;
    if encoded.len() > 2 * 1024 * 1024 {
        return Err(Error::business(
            "resource_image_size",
            "资源海报超过上传大小要求，请在任务中选择较小封面。",
        ));
    }
    if stop.load(Ordering::SeqCst) {
        return Err(Error::business("cancelled", "海报读取已暂停。"));
    }
    let path = folder.join("cover.jpg");
    save_bytes(&path, &encoded)?;
    Ok(path)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn media() -> NativeMedia {
        NativeMedia {
            previews: super::preview::PreviewCache::default(),
            yt_dlp: PathBuf::new(),
            ffmpeg: PathBuf::new(),
            node: PathBuf::new(),
        }
    }
    #[cfg(windows)]
    #[test]
    fn windows_proxy_retry_requires_a_transport_failure_not_an_http_refusal() {
        use std::{io::Write, net::TcpListener, thread};

        assert!(poster_proxy_bypassed(
            "i9.ytimg.com",
            "localhost, .YTIMG.COM"
        ));
        assert!(!poster_proxy_bypassed("i9.ytimg.com", "img.com, 127.0.0.1"));
        let send = |proxy| {
            poster_client()
                .no_proxy()
                .proxy(system_proxy(&format!("http://{proxy}"), None).unwrap())
                .build()
                .unwrap()
                .get("https://i9.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg")
                .send()
                .unwrap_err()
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        assert!(system_proxy_connection_failed(&send(address)));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let proxy = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut request = [0; 512];
            assert!(stream.read(&mut request).unwrap() > 0);
            assert!(request.starts_with(b"CONNECT i9.ytimg.com:443"));
            stream
                .write_all(
                    b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n",
                )
                .unwrap();
        });
        assert!(!system_proxy_connection_failed(&send(address)));
        proxy.join().unwrap();
    }
    #[test]
    fn explicit_proxy_receives_the_https_tunnel_and_a_refusal_stops_the_download() {
        use std::{io::Write, net::TcpListener, thread, time::Instant};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut options = DownloadOptions::from_settings(&Default::default());
        options.proxy = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let proxy = thread::spawn(move || {
            let started = Instant::now();
            let mut stream = loop {
                match listener.accept() {
                    Ok((stream, _)) => break stream,
                    Err(e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            && started.elapsed() < Duration::from_secs(5) =>
                    {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(e) => panic!("expected a CONNECT to the explicit proxy: {e}"),
                }
            };
            // On Windows, accept inherits nonblocking mode from the listener.
            // Wait for CONNECT bytes even if the TCP handshake finished first.
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut first_line = String::new();
            std::io::BufRead::read_line(&mut std::io::BufReader::new(&stream), &mut first_line)
                .unwrap();
            stream
                .write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
            first_line
        });
        let folder = tempfile::tempdir().unwrap();
        let result = download(
            &media(),
            "https://i.ytimg.com/synthetic.jpg",
            folder.path(),
            &options,
            &AtomicBool::new(false),
        );
        assert!(result.is_err());
        assert_eq!(
            proxy.join().unwrap(),
            "CONNECT i.ytimg.com:443 HTTP/1.1\r\n"
        );
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 0);
    }
    #[cfg(windows)]
    #[test]
    fn configured_no_proxy_bypasses_the_windows_selected_proxy() {
        use std::net::TcpListener;
        let origin = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        origin.set_nonblocking(true).unwrap();
        proxy.set_nonblocking(true).unwrap();
        let route = system_proxy(
            &format!("http://{}", proxy.local_addr().unwrap()),
            reqwest::NoProxy::from_string("127.0.0.1"),
        )
        .unwrap();
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .proxy(route)
            .timeout(Duration::from_secs(1))
            .build()
            .unwrap();
        // Neither listener sends a response. The accepted socket identifies the chosen route.
        assert!(
            client
                .get(format!("http://{}/", origin.local_addr().unwrap()))
                .send()
                .unwrap_err()
                .is_timeout()
        );
        assert!(origin.accept().is_ok());
        assert_eq!(
            proxy.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "requires VIDEOBUDDY_TEST_PUBLIC_COVER_URL and the current Windows network route"]
    fn live_public_webp_uses_windows_route_and_saves_decodable_jpeg() {
        let folder = tempfile::tempdir().unwrap();
        let url = std::env::var("VIDEOBUDDY_TEST_PUBLIC_COVER_URL")
            .expect("provide an approved public poster URL");
        let system_proxy = system_route(&url.parse().unwrap()).unwrap().is_some();
        let options = DownloadOptions::from_settings(&Default::default());
        let path = download(
            &media(),
            &url,
            folder.path(),
            &options,
            &AtomicBool::new(false),
        )
        .unwrap();
        let bytes = fs::read(path).unwrap();
        assert_eq!(
            image::guess_format(&bytes).unwrap(),
            image::ImageFormat::Jpeg
        );
        let decoded = image::load_from_memory(&bytes).unwrap();
        eprintln!(
            "windows_proxy={system_proxy} validated_jpeg={}x{} bytes={}",
            decoded.width(),
            decoded.height(),
            bytes.len()
        );
    }
    #[test]
    fn rejects_untrusted_addresses_before_any_network_or_disk_write() {
        let folder = tempfile::tempdir().unwrap();
        let options = DownloadOptions::from_settings(&Default::default());
        for url in [
            "http://i.ytimg.com/x",
            "https://evil.test/x",
            "https://i.ytimg.com.evil.test/x",
            "https://user:secret@i.ytimg.com/x",
            "https://i.ytimg.com:8443/x",
            "file:///C:/x",
        ] {
            assert_eq!(
                download(
                    &media(),
                    url,
                    folder.path(),
                    &options,
                    &AtomicBool::new(false)
                )
                .unwrap_err()
                .code,
                "resource_image"
            );
        }
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 0);
    }
    #[test]
    fn invalid_or_cancelled_poster_keeps_original_file_and_valid_poster_is_atomic_jpeg() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("cover.jpg");
        fs::write(&path, b"original").unwrap();
        assert!(save_poster(b"invalid", folder.path(), &AtomicBool::new(false)).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        let raw = images::jpeg(
            &image::RgbImage::from_pixel(32, 18, image::Rgb([30, 80, 140])),
            90,
            true,
        )
        .unwrap();
        assert_eq!(
            save_poster(&raw, folder.path(), &AtomicBool::new(true))
                .unwrap_err()
                .code,
            "cancelled"
        );
        assert_eq!(fs::read(&path).unwrap(), b"original");
        save_poster(&raw, folder.path(), &AtomicBool::new(false)).unwrap();
        let bytes = fs::read(path).unwrap();
        assert!(bytes.starts_with(&[0xff, 0xd8]));
        assert!(bytes.len() < 2 * 1024 * 1024);
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }
}
