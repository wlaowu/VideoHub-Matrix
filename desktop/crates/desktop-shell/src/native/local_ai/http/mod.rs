mod multipart;
mod request;
mod response;
#[cfg(test)]
mod tests;

use request::Request;
use serde_json::json;
use std::{
    collections::BTreeMap,
    io::{BufReader, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};
use videobuddy_youtube_core::local_ai::{
    Clock, ControlSessions, Error, ImageService, Provider, Result,
};

pub(super) struct Server {
    listener: TcpListener,
    origin: String,
    sessions: ControlSessions,
    provider: Arc<Provider>,
    images: Option<ImageService>,
    clock: Arc<dyn Clock>,
    assets: PathBuf,
}
impl Server {
    pub fn bind(
        port: u16,
        provider: Arc<Provider>,
        images: Option<ImageService>,
        clock: Arc<dyn Clock>,
        assets: PathBuf,
    ) -> Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|_| {
            Error::new(
                "port_unavailable",
                "本机 AI 端口不可用；没有连接或停止其他服务。",
                500,
            )
        })?;
        listener.set_nonblocking(true)?;
        Ok(Self {
            origin: format!("http://127.0.0.1:{}", listener.local_addr()?.port()),
            listener,
            sessions: ControlSessions::new(clock.now())?,
            provider,
            images,
            clock,
            assets,
        })
    }
    pub fn origin(&self) -> &str {
        &self.origin
    }
    pub fn launch_url(&self) -> Result<String> {
        Ok(format!(
            "{}/#launch={}",
            self.origin,
            self.sessions.launch_ticket()?.ok_or_else(Error::internal)?
        ))
    }
    pub fn run(self: Arc<Self>, stop: Arc<AtomicBool>) -> Result<()> {
        let mut workers: Vec<thread::JoinHandle<()>> = Vec::new();
        let result = (|| {
            while !stop.load(Ordering::SeqCst) {
                match self.listener.accept() {
                    Ok((socket, peer)) => {
                        if !peer.ip().is_loopback() {
                            continue;
                        }
                        let server = self.clone();
                        let stop = stop.clone();
                        workers.push(
                            thread::Builder::new()
                                .name("local-ai-http".into())
                                .spawn(move || server.handle(socket, &stop))?,
                        );
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(50))
                    }
                    Err(e) => return Err(e.into()),
                }
                let mut index = 0;
                while index < workers.len() {
                    if workers[index].is_finished() {
                        workers
                            .swap_remove(index)
                            .join()
                            .map_err(|_| Error::internal())?;
                    } else {
                        index += 1;
                    }
                }
            }
            Ok(())
        })();
        stop.store(true, Ordering::SeqCst);
        for worker in workers {
            worker.join().map_err(|_| Error::internal())?;
        }
        result
    }
    fn handle(&self, mut output: TcpStream, stop: &AtomicBool) {
        let result = (|| {
            // On Windows accept inherits the listener's nonblocking mode. This worker
            // uses bounded blocking reads; a packet boundary is not an invalid request.
            output.set_nonblocking(false)?;
            output.set_read_timeout(Some(Duration::from_secs(30)))?;
            output.set_write_timeout(Some(Duration::from_secs(30)))?;
            let mut reader = BufReader::new(output.try_clone()?);
            let request = Request::read(&mut reader)?;
            if request.method == "OPTIONS" {
                return Err(Error::new("cross_origin_denied", "不开放跨站访问。", 403));
            }
            request.guard(&self.origin)?;
            self.route(&request, &mut reader, &mut output, stop)
        })();
        if let Err(error) = result {
            let _delivery = response::json(&mut output, error.status, &error.public(), None);
        }
        // Finish the response before closing the last Winsock handle. A graceful send
        // shutdown lets clients consume the full body and EOF even during parallel work.
        let _shutdown = output.shutdown(std::net::Shutdown::Write);
    }
    fn route(
        &self,
        request: &Request,
        input: &mut BufReader<TcpStream>,
        output: &mut TcpStream,
        stop: &AtomicBool,
    ) -> Result<()> {
        let url = url::Url::parse(&format!("{}{}", self.origin, request.target))
            .map_err(|_| Error::new("invalid_request", "本机请求格式无效。", 400))?;
        let path = url.path();
        let method = request.method.as_str();
        if method == "GET" && (path == "/" || path == "/style.css" || path.starts_with("/assets/"))
        {
            return self.asset(path, output);
        }
        if method == "GET" && path == "/health" {
            return response::json(
                output,
                200,
                &json!({"service":"VideoPublisherDesktopLocalAI","version":env!("CARGO_PKG_VERSION"),"local_only":true}),
                None,
            );
        }
        if method == "POST" && path == "/local/bootstrap" {
            request.origin_required(&self.origin)?;
            let body = request.json(input)?;
            let (id, session) = self
                .sessions
                .bootstrap(body["ticket"].as_str().unwrap_or(""), self.clock.now())?;
            return response::json(
                output,
                200,
                &json!({"csrf":session.csrf}),
                Some(&format!(
                    "vb_ui={id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200"
                )),
            );
        }
        if method == "GET" && path == "/auth/callback" {
            let mut query = BTreeMap::new();
            for (key, value) in url.query_pairs() {
                if query.insert(key.into_owned(), value.into_owned()).is_some() {
                    return Err(Error::new("invalid_callback", "授权回调参数重复。", 400));
                }
            }
            let (status, message) = match self.provider.finish_authorization(&query, stop) {
                Ok(true) => (200, "ChatGPT 已连接，套餐使用权限已授予。".into()),
                Ok(false) => (200, "账号已连接，但没有授予套餐使用权限。".into()),
                Err(e) => (e.status, e.message),
            };
            let escaped = message
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
                .replace('\'', "&#39;");
            let html = format!(
                "<!doctype html><html lang='zh-CN'><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'><title>授权结果</title><link rel='stylesheet' href='/style.css'><main class='callback'><h1>{escaped}</h1><p>可以关闭此页，返回本机 AI 控制页。</p><a href='/'>返回控制页</a></main></html>"
            );
            return response::bytes(
                output,
                status,
                "text/html; charset=utf-8",
                html.as_bytes(),
                None,
            );
        }
        if path.starts_with("/local/") {
            let session = self
                .sessions
                .session(request.cookie(), None, self.clock.now())?;
            if method == "POST" {
                request.origin_required(&self.origin)?;
                self.sessions.session(
                    request.cookie(),
                    Some(request.single("x-local-csrf").unwrap_or("")),
                    self.clock.now(),
                )?;
            }
            if method == "GET" && path == "/local/status" {
                let mut value = self.provider.status()?;
                value["csrf"] = json!(session.csrf);
                value["base_url"] = json!(format!("{}/v1", self.origin));
                return response::json(output, 200, &value, None);
            }
            if method == "GET" && path == "/local/models" {
                return response::json(
                    output,
                    200,
                    &json!({"data":self.provider.models(stop)?}),
                    None,
                );
            }
            let body = if method == "POST" {
                request.json(input)?
            } else {
                json!({})
            };
            let result = match (method, path) {
                ("POST", "/local/authorize") => {
                    json!({"authorization_url":self.provider.begin_authorization(&format!("{}/auth/callback",self.origin),body["new_account"]==true)?})
                }
                ("POST", "/local/disconnect") => self.provider.disconnect(stop)?,
                ("POST", "/local/key") => json!({"key":self.provider.local_key()?}),
                ("POST", "/local/rotate-key") => {
                    self.provider.rotate_key()?;
                    json!({"rotated":true})
                }
                ("POST", "/local/generate") => {
                    self.provider.generate(&body, stop, &mut |_| Ok(()))?
                }
                _ => return Err(Error::new("not_found", "没有这个本机接口。", 404)),
            };
            return response::json(output, 200, &result, None);
        }
        if path.starts_with("/v1/") {
            let bearer = request
                .single("authorization")
                .and_then(|s| s.strip_prefix("Bearer "))
                .unwrap_or("");
            if !self.provider.authenticate_local(bearer)? {
                return Err(Error::new(
                    "invalid_local_key",
                    "需要有效的本机接口 Key。",
                    401,
                ));
            }
            match (method, path) {
                ("GET", "/v1/models") => {
                    let mut rows = self.provider.models(stop)?;
                    for row in &mut rows {
                        row["capabilities"] = json!(["text"]);
                    }
                    if let Some(images) = &self.images {
                        rows.extend(images.catalog(stop)?);
                    }
                    return response::json(
                        output,
                        200,
                        &json!({"object":"list","data":rows}),
                        None,
                    );
                }
                ("GET", "/v1/capabilities") => {
                    return response::json(
                        output,
                        200,
                        &json!({"text":true,"image":self.images.is_some(),"referenceImages":self.images.is_some(),"defaults":{"imageModel":self.images.as_ref().map(|_|"codex-image")},"imageDimensionsGuaranteed":false,"localOnly":true}),
                        None,
                    );
                }
                ("POST", "/v1/images/edits" | "/v1/images/generations") => {
                    let images = self.images.as_ref().ok_or_else(|| {
                        Error::new("image_not_enabled", "本机服务尚未启用订阅封面功能。", 503)
                    })?;
                    let (fields, reference) = if path.ends_with("/edits") {
                        let (fields, reference) = multipart::read(request, input)?;
                        (fields, Some(reference))
                    } else {
                        (request.json(input)?, None)
                    };
                    let result = images.generate(
                        &fields,
                        reference.as_deref(),
                        request.single("idempotency-key"),
                        stop,
                    )?;
                    return response::json(output, 200, &result, None);
                }
                ("POST", "/v1/responses") => {
                    let body = request.json(input)?;
                    if body["stream"] != true {
                        return response::json(
                            output,
                            200,
                            &self.provider.generate(&body, stop, &mut |_| Ok(()))?,
                            None,
                        );
                    }
                    let mut started = false;
                    let result = self.provider.generate(&body, stop, &mut |event| {
                        if !started {
                            response::headers(
                                output,
                                200,
                                "text/event-stream; charset=utf-8",
                                None,
                                None,
                            )?;
                            started = true;
                        }
                        response::event(output, event)
                    });
                    // Once SSE headers are sent, all errors remain SSE, never a second HTTP response.
                    return match result {
                        Ok(_) => Ok(()),
                        Err(e) if started => {
                            let mut event = e.public();
                            event["type"] = json!("error");
                            let _delivery = response::event(output, &event);
                            Ok(())
                        }
                        Err(e) => Err(e),
                    };
                }
                _ => {
                    return Err(Error::new(
                        "unsupported_endpoint",
                        "本机服务没有这个接口。",
                        404,
                    ));
                }
            }
        }
        Err(Error::new("not_found", "没有这个本机接口。", 404))
    }
    fn asset(&self, path: &str, output: &mut impl Write) -> Result<()> {
        let relative = if path == "/" {
            "index.html"
        } else {
            path.trim_start_matches('/')
        };
        if relative
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == ".." || p.contains(['\\', '%', ':']))
        {
            return Err(Error::new("not_found", "没有这个本机接口。", 404));
        }
        let base = self.assets.canonicalize().map_err(|_| {
            Error::new(
                "control_assets_missing",
                "控制页尚未构建，请通过本项目启动脚本重建。",
                503,
            )
        })?;
        let file = base
            .join(relative)
            .canonicalize()
            .map_err(|_| Error::new("not_found", "没有这个本机接口。", 404))?;
        if !file.starts_with(base) || !file.is_file() {
            return Err(Error::new("not_found", "没有这个本机接口。", 404));
        }
        let kind = match file.extension().and_then(|s| s.to_str()) {
            Some("html") => "text/html; charset=utf-8",
            Some("css") => "text/css; charset=utf-8",
            Some("js") => "text/javascript; charset=utf-8",
            Some("woff2") => "font/woff2",
            _ => return Err(Error::new("not_found", "没有这个本机接口。", 404)),
        };
        response::bytes(output, 200, kind, &std::fs::read(file)?, None)
    }
}
