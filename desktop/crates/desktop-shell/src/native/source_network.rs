// Fixed-site connectivity checks. No arbitrary URL, cookies, job IDs or
// source URLs. Never put transport errors, route addresses or the reply in logs.
use serde::{Deserialize, Serialize};
use std::{
    net::IpAddr,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{Error, Result, SourceNetworkContext};

#[derive(Serialize)]
pub(crate) struct Report {
    pub context: SourceNetworkContext,
    pub checks: Option<Checks>,
}

#[derive(Serialize)]
pub(crate) struct Checks {
    egress: Measurement,
    youtube: Measurement,
}

#[derive(Serialize)]
struct Measurement {
    route: &'static str,
    status: &'static str,
    elapsed_ms: u64,
    identity: Option<Identity>,
}

#[derive(Serialize, Deserialize)]
struct Identity {
    ip: IpAddr,
    country: Option<String>,
    org: Option<String>,
}

const MAX_REPLY: usize = 16 * 1024;
fn identity(bytes: &[u8]) -> Option<Identity> {
    if bytes.len() > MAX_REPLY {
        return None;
    }
    let mut data: Identity = serde_json::from_slice(bytes).ok()?;
    data.ip = data.ip.to_canonical();
    let ip = data.ip;
    if ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || match ip {
            IpAddr::V4(v) => {
                v.is_private()
                    || v.is_link_local()
                    || v.is_broadcast()
                    || v.is_documentation()
                    || v.octets()[0] == 0
                    || v.octets()[0] >= 240
                    || matches!(v.octets(), [100, 64..=127, _, _] | [198, 18..=19, _, _])
            }
            IpAddr::V6(v) => {
                v.is_unique_local()
                    || v.is_unicast_link_local()
                    || v.segments()[..2] == [0x2001, 0xdb8]
            }
        }
    {
        return None;
    }
    data.country = data
        .country
        .filter(|v| v.len() == 2 && v.bytes().all(|b| b.is_ascii_uppercase()));
    data.org = data.org.filter(|v| {
        !v.trim().is_empty()
            && v.len() <= 160
            && v.chars()
                .all(|c| c.is_alphanumeric() || " .,'&/()_-+".contains(c))
    });
    Some(data)
}

#[derive(Clone, Copy)]
enum Site {
    IpInfo,
    YouTube,
}
impl Site {
    fn url(self) -> &'static str {
        match self {
            Self::IpInfo => "https://ipinfo.io/json",
            Self::YouTube => "https://www.youtube.com/generate_204",
        }
    }
}

fn status(site: Site, code: u16) -> &'static str {
    match (site, code) {
        (Site::YouTube, 204) | (Site::IpInfo, 200) => "ok",
        (_, 300..=399) => "redirect",
        (_, 403) => "denied",
        (_, 407) => "proxy_auth",
        (_, 429) => "limited",
        _ => "unexpected",
    }
}

// Resolve each fixed destination individually. Per-host rules may differ.
// Do not silently retry an explicit proxy through the direct connection.
fn route(site: Site, proxy: &str) -> Option<(&'static str, Option<String>)> {
    if !proxy.is_empty() {
        return Some(("application", Some(proxy.into())));
    }
    for key in ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"] {
        if let Ok(value) = std::env::var(key)
            && !value.is_empty()
        {
            return Some(("environment", Some(value)));
        }
    }
    let url = url::Url::parse(site.url()).ok()?;
    let proxy = super::system_proxy::system_route(&url).ok()?;
    Some((if proxy.is_some() { "system" } else { "direct" }, proxy))
}

fn client(kind: &str, proxy: Option<String>) -> Option<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(8));
    if let Some(address) = proxy {
        let parsed = url::Url::parse(&address).ok()?;
        if !matches!(parsed.scheme(), "http" | "https")
            || parsed.host().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.path() != "/"
            || parsed.query().is_some()
            || parsed.fragment().is_some()
            || parsed.port() == Some(0)
        {
            return None;
        }
        let mut proxy = reqwest::Proxy::all(parsed).ok()?;
        if kind == "environment" {
            proxy = proxy.no_proxy(reqwest::NoProxy::from_env());
        }
        builder = builder.proxy(proxy);
    }
    builder.build().ok()
}

// CONNECT failures occur before an HTTP response exists. hyper-util's
// TunnelError is private. Match only the pinned transport's 407 cause.
fn connection_status(err: &reqwest::Error) -> &'static str {
    if err.is_timeout() {
        return "timeout";
    }
    let mut cause = std::error::Error::source(err);
    while let Some(e) = cause {
        if e.to_string() == "tunnel error: proxy authorization required" {
            return "proxy_auth";
        }
        cause = e.source();
    }
    "connection"
}

async fn measure(site: Site, proxy: String, output: &mut Measurement) -> &'static str {
    let Ok(Some((kind, address))) = tokio::task::spawn_blocking(move || route(site, &proxy)).await
    else {
        return "route_error";
    };
    output.route = kind;
    let Some(client) = client(kind, address) else {
        return "route_error";
    };
    let mut response = match client.get(site.url()).send().await {
        Ok(response) => response,
        Err(err) => return connection_status(&err),
    };
    let status = status(site, response.status().as_u16());
    if status != "ok" || matches!(site, Site::YouTube) {
        return status;
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_REPLY as u64)
    {
        return "unexpected";
    }
    let mut buf = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if buf.len() + chunk.len() <= MAX_REPLY => {
                buf.extend_from_slice(&chunk)
            }
            Ok(None) => break,
            Err(err) if err.is_timeout() => return "timeout",
            _ => return "unexpected",
        }
    }
    output.identity = identity(&buf);
    if output.identity.is_some() {
        "ok"
    } else {
        "unexpected"
    }
}

async fn probe(site: Site, proxy: &str) -> Measurement {
    let started = Instant::now();
    let mut output = Measurement {
        route: "unknown",
        status: "timeout",
        identity: None,
        elapsed_ms: 0,
    };
    output.status = tokio::time::timeout(
        Duration::from_secs(12),
        measure(site, proxy.to_owned(), &mut output),
    )
    .await
    .unwrap_or("timeout");
    output.elapsed_ms = started.elapsed().as_millis() as u64;
    output
}

// Automatic catalog checks never look up the user's public address.
pub(crate) async fn catalog_site(
    proxy: &str,
    stop: &std::sync::atomic::AtomicBool,
) -> &'static str {
    let cancelled = async {
        while !stop.load(std::sync::atomic::Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    tokio::select! {
        biased;
        _ = cancelled => "cancelled",
        result = probe(Site::YouTube, proxy) => result.status,
    }
}

pub(crate) async fn checks(proxy: &str) -> Result<Checks> {
    static AVAILABLE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let _permit = AVAILABLE
        .try_acquire()
        .map_err(|_| Error::business("network_busy", "上一次检测尚未结束，请稍后重试。"))?;
    let (egress, youtube) = tokio::join!(probe(Site::IpInfo, proxy), probe(Site::YouTube, proxy));
    Ok(Checks { egress, youtube })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn source_network_parses_only_bounded_public_fields() {
        let good = br#"{"ip":"8.8.8.8","country":"US","org":"AS123 Example","city":"private","extra":"sensitive"}"#;
        let result = identity(good).unwrap();
        assert_eq!(result.ip.to_string(), "8.8.8.8");
        assert_eq!(result.country.as_deref(), Some("US"));
        let encoded = serde_json::to_string(&result).unwrap();
        assert!(!encoded.contains("private") && !encoded.contains("sensitive"));
        assert!(identity(br#"{"ip":"169.254.1.2"}"#).is_none());
        assert!(identity(br#"{"ip":"::ffff:127.0.0.1"}"#).is_none());
        assert!(identity(br#"{"ip":"bad"}"#).is_none());
        assert!(identity(br#"{"ip":"2606:4700:4700::1111"}"#).is_some());
        let mut oversized = good.to_vec();
        oversized.extend(vec![b' '; 16384]);
        assert!(identity(&oversized).is_none());
    }

    #[tokio::test]
    async fn source_network_explicit_proxy_is_used_without_redirect_or_credentials() {
        for (site, expected) in [
            (Site::YouTube, "www.youtube.com:443"),
            (Site::IpInfo, "ipinfo.io:443"),
        ] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let proxy = format!("http://{}", listener.local_addr().unwrap());
            let peer = tokio::task::spawn_blocking(move || {
                listener.set_nonblocking(true).unwrap();
                let start = std::time::Instant::now();
                let mut conn = loop {
                    if let Ok((c, _)) = listener.accept() {
                        break c;
                    }
                    assert!(start.elapsed().as_secs() < 6);
                    std::thread::sleep(Duration::from_millis(20));
                };
                // Windows can inherit the listener mode on accept. Read the CONNECT request with the timeout below.
                conn.set_nonblocking(false).unwrap();
                conn.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut buf = [0; 2048];
                let size = conn.read(&mut buf).unwrap();
                let request = String::from_utf8_lossy(&buf[..size]);
                assert!(request.starts_with(&format!("CONNECT {expected} ")));
                assert!(!request.to_lowercase().contains("authorization:"));
                conn.write_all(
                    b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n",
                )
                .unwrap();
            });
            let result = probe(site, &proxy).await;
            peer.await.unwrap();
            assert_eq!(result.route, "application");
            assert_eq!(result.status, "proxy_auth");
            assert!(result.identity.is_none());
            assert!(
                !serde_json::to_string(&result)
                    .unwrap()
                    .contains("127.0.0.1")
            );
        }
    }

    #[tokio::test]
    async fn catalog_probe_only_checks_youtube_and_cancels_stalled_proxy() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy = format!("http://{}", listener.local_addr().unwrap());
        let stop = AtomicBool::new(false);
        let check = catalog_site(&proxy, &stop);
        let cancel = async {
            let (mut client, _) = listener.accept().await.unwrap();
            let mut bytes = [0; 32];
            client.read_exact(&mut bytes).await.unwrap();
            assert!(bytes.starts_with(b"CONNECT www.youtube.com:443 "));
            stop.store(true, Ordering::SeqCst);
            let mut rest = Vec::new();
            let _ = client.read_to_end(&mut rest).await;
        };
        let (status, ()) = tokio::time::timeout(Duration::from_secs(5), async {
            tokio::join!(check, cancel)
        })
        .await
        .unwrap();
        assert_eq!(status, "cancelled");
    }

    #[test]
    fn source_network_distinguishes_html_intercept_rate_limit_and_timeout() {
        assert_eq!(status(Site::YouTube, 204), "ok");
        assert_eq!(status(Site::YouTube, 200), "unexpected");
        assert_eq!(status(Site::YouTube, 302), "redirect");
        assert_eq!(status(Site::YouTube, 429), "limited");
        assert_eq!(status(Site::IpInfo, 403), "denied");
        assert_eq!(status(Site::IpInfo, 200), "ok");
    }
}
