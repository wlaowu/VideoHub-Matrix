use super::*;
use serde_json::Value;
use std::{collections::BTreeSet, path::Path, sync::atomic::AtomicBool};

// Diagnostics historically accepts string/slug entries and uses a case-sensitive name
// fallback. Keep it distinct from the stricter generation health capability probe.
fn models(body: &Value, kind: &str) -> Vec<String> {
    let mut names = BTreeSet::new();
    for item in body["data"].as_array().into_iter().flatten() {
        let selected = if item.is_object() && item["capabilities"].is_array() {
            item["capabilities"]
                .as_array()
                .is_some_and(|a| a.iter().any(|v| v == kind))
        } else {
            item.as_str()
                .or_else(|| item["id"].as_str())
                .unwrap_or("")
                .contains("image")
                == (kind == "image")
        };
        if selected
            && let Some(name) = item
                .as_str()
                .or_else(|| item["id"].as_str().filter(|s| !s.is_empty()))
                .or_else(|| item["slug"].as_str())
        {
            names.insert(name.to_string());
        }
    }
    names.into_iter().collect()
}
pub(super) fn check(
    store: &Workspace,
    ai: &AiPacking,
    google: impl FnOnce() -> Result<Vec<Channel>>,
    stop: &AtomicBool,
) -> Result<ConnectionReport> {
    let settings = store.settings()?;
    let mut report = ConnectionReport {
        checked_at: now(),
        checks: Vec::new(),
        text_models: Vec::new(),
        image_models: Vec::new(),
    };
    let mut cached = None;
    for (name, kind) in [("文字服务", "text"), ("图片服务", "image")] {
        let result = (|| {
            if settings.text_provider == TextProvider::Local {
                return Err(Error::business(
                    "local_provider_restricted",
                    if kind == "image" {
                        "当前订阅直连仅支持文字；自动生图可选择支持图片的统一 API 服务，也可导入封面。"
                    } else {
                        "软件账号模式请连接自己的 AI 服务，避免共用本机其他账号的个人订阅。"
                    },
                ));
            }
            if cached.is_none() {
                cached = Some(ai.models(store, AiProbe::Connection, stop)?);
            }
            let choices = models(cached.as_ref().expect("models loaded"), kind);
            let available = choices.contains(if kind == "text" {
                &settings.text_model
            } else {
                &settings.image_model
            });
            if kind == "text" {
                report.text_models = choices;
            } else {
                report.image_models = choices;
            }
            if !available {
                return Err(Error::business(
                    "model_unavailable",
                    if kind == "text" {
                        "服务可连接，但当前文字模型不可用，请从检测结果选择模型。"
                    } else {
                        "API 可连接，但所选图片模型不在该账户的可用模型列表。"
                    },
                ));
            }
            Ok(if kind == "text" {
                "授权有效，当前文字模型可用。"
            } else {
                "统一 AI 服务已连接，图片模型可见；实际生图与额度仍需首张图片验证。"
            }
            .to_string())
        })();
        report.checks.push(check_result(name, result));
    }
    report.checks.push(check_result(
        "YouTube 频道",
        google().and_then(|channels| {
            if channels.is_empty() {
                return Err(Error::business(
                    "channel_unavailable",
                    "还没有可用的授权账号和频道，请添加 Google 账号。",
                ));
            }
            Ok(format!(
                "授权有效，可用频道：{}",
                channels
                    .iter()
                    .map(|c| format!("{}（{}）", c.name, c.id))
                    .collect::<Vec<_>>()
                    .join("、")
            ))
        }),
    ));
    let path = Path::new(&settings.output_dir);
    report.checks.push(DiagnosticCheck {
        name: "保存位置".into(),
        ok: path.exists() || path.parent().is_some_and(Path::exists),
        message: settings.output_dir,
    });
    store.update_settings(|s| {
        s.diagnostics = Some(report.clone());
        Ok(())
    })?;
    Ok(report)
}
fn check_result(name: &str, result: Result<String>) -> DiagnosticCheck {
    match result {
        Ok(message) => DiagnosticCheck {
            name: name.into(),
            ok: true,
            message,
        },
        Err(e) => DiagnosticCheck {
            name: name.into(),
            ok: false,
            message: if matches!(
                e.code.as_str(),
                "operation_failed" | "network_error" | "timeout" | "cancelled"
            ) {
                "连接失败，请检查代理或网络。".into()
            } else {
                e.message
            },
        },
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Mutex, atomic::AtomicUsize};
    #[derive(Default)]
    struct Secrets(Mutex<Vec<u8>>);
    impl SecretStorage for Secrets {
        fn read(&self) -> Result<Vec<u8>> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn write(&self, b: &[u8]) -> Result<()> {
            *self.0.lock().unwrap() = b.to_vec();
            Ok(())
        }
    }
    struct Gateway {
        calls: AtomicUsize,
    }
    impl AiGateway for Gateway {
        fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
            self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(
                json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"poster","capabilities":["image"]}]}),
            )
        }
        fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
            panic!("no import")
        }
        fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
            panic!("diagnostics must not generate text")
        }
        fn image(
            &self,
            _: &AiConnection,
            _: &Value,
            _: Option<AiImageReference<'_>>,
            _: &str,
            _: &AtomicBool,
        ) -> Result<Value> {
            panic!("diagnostics must not generate images")
        }
    }
    #[test]
    fn metadata_diagnostics_share_one_read_keep_failures_and_never_claim_generation() {
        let temp = tempfile::tempdir().unwrap();
        let store = Workspace::open(
            &temp.path().join("db"),
            &temp.path().join("output"),
            None,
            Arc::new(Secrets::default()),
            true,
        )
        .unwrap();
        store
            .set_secret("openai_key", Some(&"synthetic-key"))
            .unwrap();
        store
            .update_settings(|s| {
                s.text_provider = TextProvider::Api;
                s.text_model = "writer".into();
                s.image_model = "poster".into();
                Ok(())
            })
            .unwrap();
        let gateway = Arc::new(Gateway {
            calls: AtomicUsize::new(0),
        });
        let ai = AiPacking::new(gateway.clone());
        let report = check(
            &store,
            &ai,
            || {
                Err(Error::business(
                    "google_not_configured",
                    "发行方尚未配置 Google 应用。",
                ))
            },
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(gateway.calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(report.text_models, ["writer"]);
        assert_eq!(report.image_models, ["poster"]);
        assert!(report.checks[0].ok && report.checks[1].ok);
        assert!(!report.checks[2].ok);
        assert!(report.checks[1].message.contains("实际生图"));
        assert!(store.settings().unwrap().ai_last_generation.is_none());
        assert!(store.settings().unwrap().diagnostics.is_some());
    }
    #[test]
    fn diagnostic_legacy_name_fallback_is_distinct_from_health_rules() {
        let body = json!({"data":["text",{"id":"gpt-image"},{"id":"IMAGE-upper"},{"slug":"slug-only"},{"id":"named","capabilities":["image"]},{"id":"text"}]});
        assert_eq!(models(&body, "text"), ["IMAGE-upper", "slug-only", "text"]);
        assert_eq!(models(&body, "image"), ["gpt-image", "named"]);
    }
}
