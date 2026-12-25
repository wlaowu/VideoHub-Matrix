use super::*;
use serde_json::{Value, json};
pub fn prepare_request(body: &Value) -> Result<Value> {
    let body = body
        .as_object()
        .ok_or_else(|| Error::new("invalid_request", "请求必须是 JSON 对象。", 400))?;
    if body
        .keys()
        .any(|key| !["model", "input", "instructions", "stream", "store"].contains(&key.as_str()))
    {
        return Err(Error::new(
            "unsupported_parameter",
            "此版本只支持 model、input、instructions、stream 和 store。",
            400,
        ));
    }
    // Python equality treats numeric zero as False; preserve this existing input rule.
    if body
        .get("store")
        .is_some_and(|v| !v.is_null() && v != false && v.as_f64() != Some(0.0))
    {
        return Err(Error::new(
            "storage_not_supported",
            "订阅通道不支持保存远端会话。",
            400,
        ));
    }
    if body.get("stream").is_some_and(|v| !v.is_boolean()) {
        return Err(Error::new("invalid_stream", "stream 必须为布尔值。", 400));
    }
    let model = body
        .get("model")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.chars().count() <= 200)
        .ok_or_else(|| Error::new("model_required", "请从当前账号可用的模型中选择一个。", 400))?;
    let instructions = match body.get("instructions") {
        None => "",
        Some(v) => v
            .as_str()
            .filter(|s| s.chars().count() <= 10000)
            .ok_or_else(|| {
                Error::new(
                    "invalid_instructions",
                    "instructions 必须是长度不超过 10000 的文字。",
                    400,
                )
            })?,
    };
    let content = match body.get("input") {
        Some(Value::String(text)) => vec![json!({"role":"user","content":text})],
        Some(Value::Array(items)) if (1..=100).contains(&items.len()) => items.clone(),
        _ => {
            return Err(Error::new(
                "invalid_input",
                "input 需要文字或 1 至 100 条文字消息。",
                400,
            ));
        }
    };
    let mut normalized = Vec::new();
    let mut count = 0;
    for item in content {
        let object = item.as_object();
        let role = item["role"].as_str();
        let text = item["content"].as_str();
        if object.is_none_or(|o| {
            o.keys()
                .any(|key| !["role", "content", "type"].contains(&key.as_str()))
        }) || !role.is_some_and(|r| ["user", "assistant", "developer"].contains(&r))
            || object
                .and_then(|o| o.get("type"))
                .is_some_and(|v| v != "message")
            || text.is_none()
        {
            return Err(Error::new(
                "text_only",
                "本人本机首版只接收文字消息，不执行工具或读取远端文件。",
                400,
            ));
        }
        count += text.unwrap_or_default().chars().count();
        normalized.push(json!({"role":role,"content":text}));
    }
    if count > 40000 {
        return Err(Error::new(
            "input_too_large",
            "本机首版单次输入上限为 40000 字符。",
            413,
        ));
    }
    Ok(
        json!({"model":model,"input":normalized,"instructions":instructions,"stream":true,"store":false}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_text_subset_and_unicode_limits_remain_fixed() {
        assert_eq!(
            prepare_request(&json!({"model":"m","input":"hi","store":0})).unwrap(),
            json!({"model":"m","input":[{"role":"user","content":"hi"}],"instructions":"","stream":true,"store":false})
        );
        for body in [
            json!({"model":"m","input":"hi","tools":[]}),
            json!({"model":"m","input":"hi","store":true}),
            json!({"model":"m","input":"hi","stream":1}),
            json!({"model":"m","input":[{"role":"system","content":"hi"}]}),
            json!({"model":"m","input":[{"role":"user","content":[{"type":"input_image"}]}]}),
        ] {
            assert!(prepare_request(&body).is_err());
        }
        assert!(prepare_request(&json!({"model":"m","input":"🌿".repeat(40000)})).is_ok());
        assert_eq!(
            prepare_request(&json!({"model":"m","input":"🌿".repeat(40001)}))
                .unwrap_err()
                .status,
            413
        );
    }
}
