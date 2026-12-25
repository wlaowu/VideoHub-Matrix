use super::*;
use std::{
    collections::BTreeMap,
    sync::{
        Mutex,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
};
#[derive(Default)]
struct Vault(Mutex<Option<Value>>);
impl LocalVault for Vault {
    fn read(&self) -> Result<Option<Value>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, v: &Value) -> Result<()> {
        *self.0.lock().unwrap() = Some(v.clone());
        Ok(())
    }
}
#[derive(Default)]
struct Cache(Mutex<BTreeMap<String, Value>>);
impl ImageCache for Cache {
    fn read(&self, key: &str) -> Result<Option<Value>> {
        Ok(self.0.lock().unwrap().get(key).cloned())
    }
    fn write(&self, key: &str, value: &Value) -> Result<()> {
        self.0.lock().unwrap().insert(key.into(), value.clone());
        Ok(())
    }
}
struct Time(AtomicU64);
impl Clock for Time {
    fn now(&self) -> f64 {
        self.0.load(Ordering::SeqCst) as f64
    }
}
struct Gateway;
impl SubscriptionGateway for Gateway {
    fn request(&self, _: SubscriptionOperation, _: &AtomicBool) -> Result<SubscriptionReply> {
        panic!("Codex does not use direct subscription authorization")
    }
    fn stream(
        &self,
        _: &str,
        _: &Value,
        _: &AtomicBool,
        _: &mut dyn FnMut(&[u8]) -> Result<bool>,
    ) -> Result<()> {
        panic!("images never use text API")
    }
}
#[derive(Default)]
struct Backend {
    generated: Arc<AtomicUsize>,
    fail: Arc<AtomicBool>,
    cleanup: Arc<AtomicBool>,
}
struct Session {
    generated: Arc<AtomicUsize>,
    fail: Arc<AtomicBool>,
    cleanup: Arc<AtomicBool>,
}
impl ImageSession for Session {
    fn models(&mut self) -> Result<Vec<String>> {
        Ok(vec!["other".into(), "gpt-6-luna".into()])
    }
    fn image(&mut self, model: &str, prompt: &str) -> Result<Vec<u8>> {
        assert_eq!(model, "gpt-6-luna");
        assert!(prompt.starts_with("生成一张16:9横版封面，完整保留文字。\n"));
        self.generated.fetch_add(1, Ordering::SeqCst);
        if self.fail.load(Ordering::SeqCst) {
            return Err(Error::new(
                "codex_error",
                "订阅服务已中断；不会自动再次生成。",
                502,
            ));
        }
        Ok(b"synthetic-image".to_vec())
    }
    fn close(&mut self) -> Result<()> {
        if self.cleanup.load(Ordering::SeqCst) {
            Err(Error::internal())
        } else {
            Ok(())
        }
    }
}
impl ImageBackend for Backend {
    fn open<'a>(&self, _: Option<&[u8]>, _: &'a AtomicBool) -> Result<Box<dyn ImageSession + 'a>> {
        Ok(Box::new(Session {
            generated: self.generated.clone(),
            fail: self.fail.clone(),
            cleanup: self.cleanup.clone(),
        }))
    }
    fn verify(&self, b: &[u8], _: Option<u64>) -> Result<(u32, u32)> {
        if b.starts_with(b"synthetic") {
            Ok((64, 36))
        } else {
            Err(Error::internal())
        }
    }
}
struct Fixture {
    service: ImageService,
    provider: Arc<Provider>,
    cache: Arc<Cache>,
    backend: Arc<Backend>,
    clock: Arc<Time>,
}
fn fixture() -> Fixture {
    let clock = Arc::new(Time(AtomicU64::new(100)));
    let provider = Arc::new(
        Provider::new(Arc::new(Vault::default()), Arc::new(Gateway), clock.clone()).unwrap(),
    );
    let cache = Arc::new(Cache::default());
    let backend = Arc::new(Backend::default());
    Fixture {
        service: ImageService::new(provider.clone(), cache.clone(), backend.clone()),
        provider,
        cache,
        backend,
        clock,
    }
}
fn fields() -> Value {
    json!({"model":"codex-image","prompt":"剧情封面 🌿","n":"1","size":"2048x1152"})
}
#[test]
fn replay_conflict_expiry_and_cleanup_preserve_completed_billable_image() {
    let f = fixture();
    let stop = AtomicBool::new(false);
    let payload = fields();
    f.backend.cleanup.store(true, Ordering::SeqCst);
    assert!(
        f.service
            .generate(
                &payload,
                Some(b"synthetic-reference"),
                Some("request-one"),
                &stop
            )
            .is_err()
    );
    let result = f
        .service
        .generate(
            &payload,
            Some(b"synthetic-reference"),
            Some("request-one"),
            &stop,
        )
        .unwrap();
    assert_eq!(result["actual_dimensions"], json!([64, 36]));
    assert_eq!(
        STANDARD
            .decode(result["data"][0]["b64_json"].as_str().unwrap())
            .unwrap(),
        b"synthetic-image"
    );
    assert_eq!(f.backend.generated.load(Ordering::SeqCst), 1);
    let mut changed = payload.clone();
    changed["prompt"] = json!("changed");
    assert_eq!(
        f.service
            .generate(
                &changed,
                Some(b"synthetic-reference"),
                Some("request-one"),
                &stop
            )
            .unwrap_err()
            .code,
        "idempotency_conflict"
    );
    f.clock.0.store(86500, Ordering::SeqCst);
    assert_eq!(
        f.service
            .generate(
                &payload,
                Some(b"synthetic-reference"),
                Some("request-one"),
                &stop
            )
            .unwrap_err()
            .code,
        "image_result_unknown"
    );
    assert_eq!(f.backend.generated.load(Ordering::SeqCst), 1);
}
#[test]
fn restart_preserves_unknown_request_and_invalid_or_concurrent_input_never_generates() {
    let f = fixture();
    let stop = AtomicBool::new(false);
    f.backend.fail.store(true, Ordering::SeqCst);
    assert_eq!(
        f.service
            .generate(&fields(), None, Some("request-error"), &stop)
            .unwrap_err()
            .code,
        "subscription_image_failed"
    );
    let reopened = ImageService::new(f.provider.clone(), f.cache.clone(), f.backend.clone());
    assert_eq!(
        reopened
            .generate(&fields(), None, Some("request-error"), &stop)
            .unwrap_err()
            .code,
        "image_result_unknown"
    );
    for (field, value) in [
        ("n", json!(2)),
        ("n", json!(1.0)),
        ("size", json!("1024x1024")),
        ("quality", json!("low")),
        ("response_format", json!("url")),
    ] {
        let mut payload = fields();
        payload[field] = value;
        assert!(
            reopened
                .generate(&payload, None, Some("request-valid"), &stop)
                .is_err()
        );
    }
    assert!(
        reopened
            .generate(&fields(), Some(b"invalid"), Some("request-valid"), &stop)
            .is_err()
    );
    assert!(reopened.generate(&fields(), None, None, &stop).is_err());
    let _guard = f.provider.inference.lock().unwrap();
    assert_eq!(
        reopened
            .generate(&fields(), None, Some("request-valid"), &stop)
            .unwrap_err()
            .status,
        429
    );
    assert_eq!(f.backend.generated.load(Ordering::SeqCst), 1);
}
