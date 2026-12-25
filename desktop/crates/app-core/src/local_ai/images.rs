use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::{Arc, TryLockError, atomic::AtomicBool};
pub const MAX_IMAGE_REQUEST: usize = 12 * 1024 * 1024;
const IMAGE_MODEL: &str = "codex-image";
pub trait ImageCache: Send + Sync {
    fn read(&self, key: &str) -> Result<Option<Value>>;
    fn write(&self, key: &str, value: &Value) -> Result<()>;
}
pub trait ImageSession {
    fn models(&mut self) -> Result<Vec<String>>;
    fn image(&mut self, model: &str, prompt: &str) -> Result<Vec<u8>>;
    fn close(&mut self) -> Result<()>;
}
pub trait ImageBackend: Send + Sync {
    fn open<'a>(
        &self,
        reference: Option<&[u8]>,
        stop: &'a AtomicBool,
    ) -> Result<Box<dyn ImageSession + 'a>>;
    fn verify(&self, bytes: &[u8], maximum_pixels: Option<u64>) -> Result<(u32, u32)>;
}
#[derive(Serialize, Deserialize)]
struct Saved {
    state: String,
    fingerprint: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
}
pub struct ImageService {
    provider: Arc<Provider>,
    cache: Arc<dyn ImageCache>,
    backend: Arc<dyn ImageBackend>,
}
impl ImageService {
    pub fn new(
        provider: Arc<Provider>,
        cache: Arc<dyn ImageCache>,
        backend: Arc<dyn ImageBackend>,
    ) -> Self {
        Self {
            provider,
            cache,
            backend,
        }
    }
    pub fn catalog(&self, stop: &AtomicBool) -> Result<Vec<Value>> {
        let result = (|| {
            let mut session = self.backend.open(None, stop)?;
            let models = session.models()?;
            session.close()?;
            if models.is_empty() {
                return Err(Error::new(
                    "image_model_unavailable",
                    "订阅没有返回可用的生图调度模型。",
                    503,
                ));
            }
            Ok(vec![
                json!({"id":IMAGE_MODEL,"object":"model","owned_by":"openai","capabilities":["image"],"display_name":"ChatGPT 订阅封面"}),
            ])
        })();
        result.map_err(|e| {
            if e.code == "codex_error" {
                Error::internal()
            } else {
                e
            }
        })
    }
    pub fn generate(
        &self,
        fields: &Value,
        reference: Option<&[u8]>,
        request_key: Option<&str>,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let request_key = request_key
            .filter(|s| {
                (8..=128).contains(&s.len())
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
            })
            .ok_or_else(|| {
                Error::new(
                    "image_request_key_required",
                    "生图需要有效的 Idempotency-Key，避免中断后重复生成。",
                    400,
                )
            })?;
        let object = fields
            .as_object()
            .ok_or_else(|| Error::new("invalid_json", "请求必须是 JSON 对象。", 400))?;
        if object.keys().any(|k| {
            !["model", "prompt", "size", "quality", "n", "response_format"].contains(&k.as_str())
        }) {
            return Err(Error::new(
                "unsupported_parameter",
                "图片请求含有不支持的参数。",
                400,
            ));
        }
        let count = object
            .get("n")
            .map(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| v.to_string())
            })
            .unwrap_or_else(|| "1".into());
        if fields["model"] != IMAGE_MODEL || count != "1" {
            return Err(Error::new(
                "invalid_image_model",
                "请选择订阅封面模型，每次只生成一张图片。",
                400,
            ));
        }
        let prompt = fields["prompt"]
            .as_str()
            .filter(|s| (1..=20000).contains(&s.trim().chars().count()))
            .ok_or_else(|| {
                Error::new(
                    "invalid_image_prompt",
                    "封面提示词需要 1 至 20000 字。",
                    400,
                )
            })?;
        if object
            .get("response_format")
            .is_some_and(|v| v != "b64_json")
        {
            return Err(Error::new(
                "unsupported_image_format",
                "图片接口只返回 b64_json。",
                400,
            ));
        }
        if object
            .get("quality")
            .is_some_and(|v| v != "high" && v != "auto")
        {
            return Err(Error::new(
                "unsupported_image_quality",
                "订阅封面仅接受 high 或 auto 质量。",
                400,
            ));
        }
        if object
            .get("size")
            .is_some_and(|v| v != "2048x1152" && v != "1920x1080" && v != "auto")
        {
            return Err(Error::new(
                "unsupported_image_size",
                "订阅封面只支持横版设计；返回尺寸以官方实际图片为准。",
                400,
            ));
        }
        if let Some(bytes) = reference {
            if bytes.len() > 10 * 1024 * 1024 {
                return Err(Error::new(
                    "invalid_reference",
                    "参考图超过 10MB 限制。",
                    413,
                ));
            }
            self.backend
                .verify(bytes, Some(25_000_000))
                .map_err(|_| Error::new("invalid_reference", "参考图格式或尺寸无效。", 400))?;
        }
        let mut hash = Sha256::new();
        hash.update(crate::legacy_json::python_json(fields, false).as_bytes());
        hash.update(reference.unwrap_or_default());
        let fingerprint = format!("{:x}", hash.finalize());
        let key = format!("{:x}", Sha256::digest(request_key.as_bytes()));
        let _gate = match self.provider.inference.try_lock() {
            Ok(lock) => lock,
            Err(TryLockError::WouldBlock) => {
                return Err(Error::new(
                    "local_busy",
                    "本机当前有一个生成任务，请等待完成。",
                    429,
                ));
            }
            Err(_) => return Err(Error::internal()),
        };
        if let Some(saved) = self.cache.read(&key)? {
            let saved: Saved = serde_json::from_value(saved)?;
            if saved.fingerprint != fingerprint {
                return Err(Error::new(
                    "idempotency_conflict",
                    "该请求编号已经用于其他封面。",
                    409,
                ));
            }
            if saved.state == "completed"
                && saved.expires.is_some_and(|t| t > self.provider.clock.now())
            {
                return saved.result.ok_or_else(Error::internal);
            }
            return Err(Error::new(
                "image_result_unknown",
                "此请求已发起但结果未确认或已过期，软件不会自动重复生成。",
                409,
            ));
        }
        self.cache.write(
            &key,
            &serde_json::to_value(Saved {
                state: "started".into(),
                fingerprint: fingerprint.clone(),
                at: Some(self.provider.clock.now()),
                expires: None,
                result: None,
            })?,
        )?;
        let result: Result<Value> = (|| {
            let mut session = self.backend.open(reference, stop)?;
            let models = session.models()?;
            let model = models
                .iter()
                .find(|s| *s == "gpt-6-luna")
                .or_else(|| models.first())
                .ok_or_else(|| Error::new("codex_error", "当前订阅没有可用的模型。", 502))?;
            let raw = session.image(
                model,
                &format!("生成一张16:9横版封面，完整保留文字。\n{prompt}"),
            )?;
            let (width, height) = self.backend.verify(&raw, None)?;
            let result = json!({"created":self.provider.clock.now() as i64,"data":[{"b64_json":STANDARD.encode(&raw)}],"model":IMAGE_MODEL,"actual_dimensions":[width,height],"billing_source":"chatgpt_subscription"});
            self.cache.write(
                &key,
                &serde_json::to_value(Saved {
                    state: "completed".into(),
                    fingerprint,
                    at: None,
                    expires: Some(self.provider.clock.now() + 86400.),
                    result: Some(result.clone()),
                })?,
            )?;
            // A completed billable image must be committed before closing the launcher/temp folder.
            session.close()?;
            Ok(result)
        })();
        result.map_err(|error| {
            if error.code == "codex_error" {
                Error::new("subscription_image_failed", error.message, 502)
            } else {
                error
            }
        })
    }
}
#[cfg(test)]
mod tests;
