use reqwest::{Client, Response};
use serde_json::Value;
use std::{
    future::Future,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use videobuddy_youtube_core::local_ai::{
    Error, ISSUER, RESOURCE, Result, SubscriptionGateway, SubscriptionOperation, SubscriptionReply,
    TOKEN_ENDPOINT, upstream_failure,
};

pub(crate) struct SubscriptionHttp {
    proxy: String,
}
impl SubscriptionHttp {
    pub(crate) fn new(proxy: &str) -> Result<Self> {
        if !proxy.is_empty()
            && !url::Url::parse(proxy).is_ok_and(|u| {
                matches!(u.scheme(), "http" | "https")
                    && u.username().is_empty()
                    && u.password().is_none()
            })
        {
            return Err(Error::new("invalid_proxy", "代理地址格式不支持。", 400));
        }
        Ok(Self {
            proxy: proxy.into(),
        })
    }
    fn client(&self) -> Result<Client> {
        let mut builder = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(90));
        if !self.proxy.is_empty() {
            builder = builder.proxy(
                reqwest::Proxy::all(&self.proxy)
                    .map_err(|_| Error::new("invalid_proxy", "代理地址格式不支持。", 400))?,
            );
        }
        builder.build().map_err(|_| connection_error())
    }
}
fn connection_error() -> Error {
    Error::new(
        "connection_error",
        "无法连接官方服务，请检查网络或代理后重试。",
        502,
    )
}
fn stream_error() -> Error {
    Error::new(
        "stream_connection_error",
        "生成连接中断，结果未确认；没有自动重试。",
        502,
    )
}
fn official(url: &str) -> Result<&str> {
    if url::Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https"
            && u.host_str() == Some("auth.openai.com")
            && u.port_or_known_default() == Some(443)
            && u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
    }) {
        Ok(url)
    } else {
        Err(Error::new(
            "invalid_discovery",
            "官方授权服务配置未通过校验。",
            502,
        ))
    }
}
async fn reply(mut response: Response) -> Result<SubscriptionReply> {
    let status = response.status().as_u16();
    let request_id = response
        .headers()
        .get("x-request-id")
        .and_then(|s| s.to_str().ok())
        .map(str::to_owned);
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| connection_error())? {
        if bytes.len().saturating_add(chunk.len()) > 8 * 1024 * 1024 {
            return Err(Error::new(
                "invalid_upstream_response",
                "官方服务返回内容过大，操作未确认成功。",
                502,
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(SubscriptionReply {
        status,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        request_id,
    })
}
fn wait<T>(
    stop: &AtomicBool,
    generation: bool,
    operation: impl Future<Output = Result<T>>,
) -> Result<T> {
    tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|_|Error::internal())?.block_on(async{
        let cancel=async{loop{if stop.load(Ordering::SeqCst){break;}tokio::time::sleep(Duration::from_millis(50)).await;}};
        tokio::select!{biased;_ = cancel=>Err(Error::new("local_stopped","本机服务正在停止，结果未确认；不会自动重试。",503)),_ = tokio::time::sleep(Duration::from_secs(if generation{600}else{105}))=>Err(if generation{Error::new("generation_timeout","生成超过本机等待时间，结果未确认；不会自动重试。",504)}else{connection_error()}),result=operation=>result}
    })
}
impl SubscriptionGateway for SubscriptionHttp {
    fn request(
        &self,
        operation: SubscriptionOperation,
        stop: &AtomicBool,
    ) -> Result<SubscriptionReply> {
        wait(stop, false, async {
            let client = self.client()?;
            let request = match operation {
                SubscriptionOperation::Discovery => {
                    client.get(format!("{ISSUER}/.well-known/openid-configuration"))
                }
                SubscriptionOperation::Jwks { url } => client.get(official(&url)?),
                SubscriptionOperation::Token { fields } => {
                    client.post(TOKEN_ENDPOINT).form(&fields)
                }
                SubscriptionOperation::Models { token } => {
                    client.get(format!("{RESOURCE}/models")).bearer_auth(token)
                }
                SubscriptionOperation::Revoke { url, fields } => {
                    client.post(official(&url)?).form(&fields)
                }
            };
            reply(request.send().await.map_err(|_| connection_error())?).await
        })
    }
    fn stream(
        &self,
        token: &str,
        request: &Value,
        stop: &AtomicBool,
        receive: &mut dyn FnMut(&[u8]) -> Result<bool>,
    ) -> Result<()> {
        wait(stop, true, async {
            let mut response = self
                .client()?
                .post(format!("{RESOURCE}/responses"))
                .bearer_auth(token)
                .json(request)
                .send()
                .await
                .map_err(|_| connection_error())?;
            if !response.status().is_success() {
                let response = reply(response).await?;
                return Err(upstream_failure(
                    response.status,
                    &response.body,
                    response.request_id.as_deref(),
                ));
            }
            while let Some(chunk) = response.chunk().await.map_err(|_| stream_error())? {
                if !receive(&chunk)? {
                    break;
                }
            }
            Ok(())
        })
    }
}
