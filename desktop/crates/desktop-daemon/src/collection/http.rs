//! One request per connection. No DNS, environment proxies, redirects or retries.
use reqwest::Client;
use serde_json::Value;
use std::{io, net::SocketAddr, time::Duration};
use videohub_matrix_core::collection::invalid;

pub struct Local {
    client: Client,
    address: SocketAddr,
    mock_key: Option<uuid::Uuid>,
}

pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
    pub retry_after: Option<String>,
    pub scope: Option<&'static str>,
}

impl Local {
    pub fn new(address: SocketAddr) -> io::Result<Self> {
        if !address.ip().is_loopback() || address.port() == 0 {
            return Err(invalid());
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .http1_only()
            .pool_max_idle_per_host(0)
            .timeout(Duration::from_secs(2))
            .build()
            .map_err(|_| invalid())?;
        Ok(Self {
            address,
            client,
            mock_key: None,
        })
    }
    pub fn provider(address: SocketAddr, key: &str) -> io::Result<Self> {
        let mut local = Self::new(address)?;
        let token = uuid::Uuid::try_parse(key).map_err(|_| invalid())?;
        if token.get_version_num() != 4 {
            return Err(invalid());
        }
        local.mock_key = Some(token);
        Ok(local)
    }

    pub async fn request(
        &self,
        path: &str,
        session: Option<&str>,
        data: Option<&Value>,
    ) -> io::Result<Response> {
        let url = format!("http://{}{path}", self.address);
        let mut req = match data {
            Some(value) => self
                .client
                .post(url)
                .header("Content-Type", "application/json")
                .body(serde_json::to_vec(value)?),
            None => self.client.get(url),
        };
        if let Some(token) = self.mock_key {
            req = req.bearer_auth(token);
        } else if let Some(session) = session {
            req = req.header("x-lab-session", session);
        }
        let mut res = req.send().await.map_err(http_error)?;
        let status = res.status().as_u16();
        let retry_after = res
            .headers()
            .get("retry-after")
            .and_then(|h| h.to_str().ok())
            .map(str::to_owned);
        let scope = match res
            .headers()
            .get("x-ratelimit-scope")
            .and_then(|h| h.to_str().ok())
        {
            Some("account") => Some("account"),
            Some("endpoint") => Some("endpoint"),
            _ => None,
        };
        // The provider status is authoritative even if its error body stalls.
        // Do not turn a known throttle or denial into a recoverable read timeout.
        if self.mock_key.is_some() && status != 200 {
            return Ok(Response {
                status,
                body: Vec::new(),
                retry_after,
                scope,
            });
        }
        let mut body = Vec::new();
        while let Some(bytes) = res.chunk().await.map_err(http_error)? {
            if body.len() + bytes.len() > 1024 * 1024 {
                return Err(invalid());
            }
            body.extend_from_slice(&bytes);
        }
        Ok(Response {
            status,
            body,
            retry_after,
            scope,
        })
    }
}
fn http_error(e: reqwest::Error) -> io::Error {
    if e.is_connect() {
        io::ErrorKind::NotConnected.into()
    } else if e.is_timeout() {
        io::ErrorKind::TimedOut.into()
    } else {
        io::ErrorKind::ConnectionAborted.into()
    }
}
