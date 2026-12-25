use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};
pub trait CodexTransport {
    fn send(&mut self, value: &Value) -> Result<()>;
    fn receive(&mut self, deadline: Instant) -> Result<Value>;
    fn saved_image(&self, path: &str) -> Result<Vec<u8>>;
    fn close(&mut self) -> Result<()>;
}
pub struct CodexClient<T: CodexTransport> {
    transport: T,
    pending: VecDeque<Value>,
    next_id: u64,
    cwd: String,
    reference: Option<String>,
    timeout: Duration,
}
fn failure(message: &str) -> Error {
    Error::new("codex_error", message, 502)
}
impl<T: CodexTransport> CodexClient<T> {
    pub fn new(
        transport: T,
        cwd: String,
        reference: Option<String>,
        timeout: Duration,
    ) -> Result<Self> {
        let mut client = Self {
            transport,
            pending: VecDeque::new(),
            next_id: 0,
            cwd,
            reference,
            timeout,
        };
        client.call("initialize",json!({"clientInfo":{"name":"VideoBuddy-YouTube-local-ai","title":"VideoHub Desktop Local AI","version":env!("CARGO_PKG_VERSION")}}))?;
        client.transport.send(&json!({"method":"initialized"}))?;
        if client.call("account/read", json!({"refreshToken":false}))?["account"]["type"]
            != "chatgpt"
        {
            return Err(failure(
                "此适配只允许已授权的 ChatGPT 订阅，不会切换为 API Key 计费。",
            ));
        }
        Ok(client)
    }
    fn next(&mut self, deadline: Instant) -> Result<Value> {
        let item = match self.pending.pop_front() {
            Some(item) => item,
            None => self.transport.receive(deadline)?,
        };
        if item.get("id").is_some() && item.get("method").is_some() {
            self.transport.send(&json!({"id":item["id"],"error":{"code":-32601,"message":"Tool request not supported by this image client"}}))?;
            return Err(failure("生成过程请求了额外工具，已停止。"));
        }
        Ok(item)
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.next_id += 1;
        let number = self.next_id;
        self.transport
            .send(&json!({"id":number,"method":method,"params":params}))?;
        let deadline = Instant::now() + self.timeout.min(Duration::from_secs(60));
        let mut deferred = Vec::new();
        let result = (|| loop {
            let item = self.next(deadline)?;
            if item["id"] == number {
                if item.get("error").is_some() {
                    return Err(failure(&format!("官方订阅接口未接受此操作：{method}")));
                }
                return Ok(item
                    .get("result")
                    .filter(|v| !v.is_null())
                    .cloned()
                    .unwrap_or_else(|| json!({})));
            }
            deferred.push(item);
        })();
        for item in deferred.into_iter().rev() {
            self.pending.push_front(item);
        }
        result
    }
    pub fn models(&mut self) -> Result<Vec<String>> {
        let body = self.call("model/list", json!({"limit":100,"includeHidden":false}))?;
        body["data"]
            .as_array()
            .map(|rows| {
                rows.iter()
                    .map(|row| {
                        row["model"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .or_else(|| row["id"].as_str())
                            .map(str::to_owned)
                            .ok_or_else(|| failure("订阅模型列表格式无效。"))
                    })
                    .collect()
            })
            .unwrap_or_else(|| Ok(Vec::new()))
    }
    fn configuration(&mut self) -> Result<Value> {
        let mut servers = serde_json::Map::new();
        let mut plugins = serde_json::Map::new();
        let mut cursor = None;
        for _ in 0..20 {
            let mut params = json!({"limit":100});
            if let Some(value) = cursor {
                params["cursor"] = value;
            }
            let body = self.call("mcpServerStatus/list", params)?;
            for server in body["data"].as_array().into_iter().flatten() {
                if let Some(plugin) = server["pluginId"].as_str().filter(|s| !s.is_empty()) {
                    plugins.insert(plugin.into(), json!({"enabled":false}));
                } else {
                    let name = server["name"]
                        .as_str()
                        .ok_or_else(|| failure("无法完整核对附加工具配置，未开始生图。"))?;
                    servers.insert(name.into(), json!({"enabled":false}));
                }
            }
            cursor = body
                .get("nextCursor")
                .filter(|v| !v.is_null() && v.as_str() != Some(""))
                .cloned();
            if cursor.is_none() {
                return Ok(
                    json!({"mcp_servers":servers,"plugins":plugins,"features":{"apps":false,"hooks":false,"multi_agent":false}}),
                );
            }
        }
        Err(failure("无法完整核对附加工具配置，未开始生图。"))
    }
    pub fn image(&mut self, model: &str, prompt: &str) -> Result<Vec<u8>> {
        if !self.models()?.iter().any(|s| s == model) {
            return Err(failure("所选模型不在当前订阅可用列表。"));
        }
        let configuration = self.configuration()?;
        let thread=self.call("thread/start",json!({"model":model,"cwd":self.cwd,"ephemeral":true,"approvalPolicy":"never","sandbox":"read-only","config":configuration,"baseInstructions":"You create exactly one image using the built-in image generation tool. Do not use shell, file editing, web search or other tools. Do not claim success without an actual generated image."}))?["thread"]["id"].as_str().ok_or_else(||failure("订阅服务没有返回有效的会话。"))?.to_string();
        let mut inputs = vec![json!({"type":"text","text":prompt})];
        if let Some(reference) = &self.reference {
            inputs.push(json!({"type":"localImage","path":reference}));
        }
        self.call("turn/start", json!({"threadId":thread,"input":inputs}))?;
        let deadline = Instant::now() + self.timeout;
        let mut generated: Option<Vec<u8>> = None;
        loop {
            let event = self.next(deadline)?;
            if event["method"] == "item/completed" {
                let item = &event["params"]["item"];
                if item["type"] == "imageGeneration" && item["status"] == "completed" {
                    if let Some(result) = item["result"].as_str().filter(|s| !s.is_empty()) {
                        generated = Some(
                            STANDARD
                                .decode(result.split_once(',').map_or(result, |(_, data)| data))
                                .map_err(|_| failure("订阅图片返回格式无效。"))?,
                        );
                    } else if let Some(path) = item["savedPath"].as_str().filter(|s| !s.is_empty())
                    {
                        generated = Some(self.transport.saved_image(path)?);
                    }
                    if generated
                        .as_ref()
                        .is_some_and(|bytes| bytes.len() > 32 * 1024 * 1024)
                    {
                        return Err(failure("生成图片超过大小限制。"));
                    }
                }
            }
            if event["method"] == "turn/completed" {
                if event["params"]["turn"]["status"] != "completed"
                    || generated.as_ref().is_none_or(Vec::is_empty)
                {
                    return Err(failure("此订阅调用未返回真实生成的图片。"));
                }
                return generated.ok_or_else(Error::internal);
            }
        }
    }
    pub fn close(&mut self) -> Result<()> {
        self.transport.close()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    struct Transport {
        sent: Vec<Value>,
        events: VecDeque<Value>,
    }
    impl CodexTransport for Transport {
        fn send(&mut self, value: &Value) -> Result<()> {
            self.sent.push(value.clone());
            Ok(())
        }
        fn receive(&mut self, _: Instant) -> Result<Value> {
            self.events
                .pop_front()
                .ok_or_else(|| failure("订阅服务已中断；不会自动再次生成。"))
        }
        fn saved_image(&self, _: &str) -> Result<Vec<u8>> {
            Err(failure("生成图片保存位置或大小无效。"))
        }
        fn close(&mut self) -> Result<()> {
            Ok(())
        }
    }
    fn client(events: Vec<Value>) -> CodexClient<Transport> {
        CodexClient {
            transport: Transport {
                sent: Vec::new(),
                events: events.into(),
            },
            pending: VecDeque::new(),
            next_id: 0,
            cwd: "C:\\synthetic".into(),
            reference: None,
            timeout: Duration::from_millis(100),
        }
    }
    #[test]
    fn early_image_events_survive_rpc_and_unexpected_tools_are_denied() {
        let event = json!({"method":"item/completed","params":{"item":{"type":"imageGeneration"}}});
        let mut c = client(vec![event.clone(), json!({"id":1,"result":{"ok":true}})]);
        assert_eq!(c.call("turn/start", json!({})).unwrap(), json!({"ok":true}));
        assert_eq!(c.next(Instant::now()).unwrap(), event);
        c.transport
            .events
            .push_back(json!({"id":"extra","method":"item/commandExecution/requestApproval"}));
        assert!(
            c.next(Instant::now())
                .unwrap_err()
                .message
                .contains("额外工具")
        );
        assert_eq!(c.transport.sent.last().unwrap()["error"]["code"], -32601);
        assert!(c.next(Instant::now()).unwrap_err().message.contains("中断"));
    }
    #[test]
    fn all_paginated_external_tools_disabled_before_read_only_ephemeral_thread() {
        let mut c = client(vec![
            json!({"id":1,"result":{"data":[{"name":"external"}],"nextCursor":"next"}}),
            json!({"id":2,"result":{"data":[{"name":"plugin","pluginId":"plugin@publisher"}]}}),
        ]);
        let config = c.configuration().unwrap();
        assert_eq!(config["mcp_servers"]["external"]["enabled"], false);
        assert_eq!(config["plugins"]["plugin@publisher"]["enabled"], false);
        assert_eq!(
            config["features"],
            json!({"apps":false,"hooks":false,"multi_agent":false})
        );
        assert_eq!(c.transport.sent[1]["params"]["cursor"], "next");
    }
    #[test]
    fn successful_text_or_failed_turn_never_counts_as_image_and_actual_image_requires_completion() {
        for (image, completed, success) in [
            (false, true, false),
            (true, false, false),
            (true, true, true),
        ] {
            let mut events = vec![
                json!({"id":1,"result":{"data":[{"id":"model"}]}}),
                json!({"id":2,"result":{"data":[]}}),
                json!({"id":3,"result":{"thread":{"id":"thread"}}}),
            ];
            if image {
                events.push(json!({"method":"item/completed","params":{"item":{"type":"imageGeneration","status":"completed","result":STANDARD.encode(b"image")}}}));
            }
            events.push(json!({"id":4,"result":{"turn":{"id":"turn"}}}));
            events.push(json!({"method":"turn/completed","params":{"turn":{"status":if completed{"completed"}else{"failed"}}}}));
            let mut c = client(events);
            let result = c.image("model", "cover");
            assert_eq!(result.is_ok(), success);
            if success {
                assert_eq!(result.unwrap(), b"image");
            }
            let params = &c.transport.sent[2]["params"];
            assert_eq!(params["approvalPolicy"], "never");
            assert_eq!(params["sandbox"], "read-only");
            assert_eq!(params["ephemeral"], true);
        }
    }
}
