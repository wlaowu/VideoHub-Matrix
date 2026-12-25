use super::*;
use crate::publisher::billing::Generation;

pub(super) fn payload(active: &AiUse, source: Value) -> Value {
    if active.custom().is_none() {
        return source;
    }
    let mut instructions = source["instructions"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    instructions.push_str("\nReturn exactly one JSON object.");
    let schema = source["text"]["format"]["schema"].as_object();
    let format = match (active.format, schema) {
        (ChatFormat::JsonSchema, Some(schema)) => json!({
            "type": "json_schema",
            "json_schema": {
                "name": source["text"]["format"]["name"],
                "strict": true,
                "schema": schema,
            },
        }),
        (_, schema) => {
            if let Some(schema) = schema {
                instructions.push_str("\nRequired JSON schema: ");
                instructions.push_str(&Value::Object(schema.clone()).to_string());
            }
            json!({"type":"json_object"})
        }
    };
    json!({
        "model": &active.model,
        "messages": [
            {"role":"system","content":instructions},
            {"role":"user","content":source["input"]},
        ],
        "max_tokens": source["max_output_tokens"].as_u64().unwrap_or(8000),
        "response_format": format,
        "stream": false,
    })
}

pub(super) fn route_identity(active: &AiUse) -> Value {
    json!([active.preset, &active.connection.base_url, &active.model])
}

fn invalid_format(upstream: &Option<String>) -> Error {
    let mut error = Error::business(
        "validation",
        "模型返回的文字格式不符合要求。可手动编辑，或明确重新生成。",
    );
    error.upstream_request_id.clone_from(upstream);
    error
}

fn decode(mut response: Value) -> Result<Value> {
    let upstream = take_ai_upstream_request_id(&mut response);
    let invalid = || {
        let mut error = Error::business(
            "ai_result_unknown",
            "自定义文字模型结果未确认，请按请求编号向该服务商核对。",
        );
        error.upstream_request_id.clone_from(&upstream);
        error
    };
    let choice = &response["choices"][0];
    if !matches!(
        choice["finish_reason"].as_str(),
        Some("stop" | "content_filter")
    ) || !response["error"].is_null()
    {
        return Err(invalid());
    }
    if choice["finish_reason"] == "content_filter" || !choice["message"]["refusal"].is_null() {
        let mut error =
            Error::business("validation", "模型拒绝生成这份素材，请手动编辑或更换模型。");
        error.upstream_request_id.clone_from(&upstream);
        return Err(local_rule_rejected(error));
    }
    let content = choice["message"]["content"]
        .as_str()
        .ok_or_else(|| local_rule_rejected(invalid_format(&upstream)))?
        .trim();
    let text = if let Some(fenced) = content.strip_prefix("```") {
        let fenced = fenced
            .strip_suffix("```")
            .ok_or_else(|| local_rule_rejected(invalid_format(&upstream)))?
            .trim();
        fenced.strip_prefix("json").unwrap_or(fenced).trim()
    } else {
        content
    };
    if !serde_json::from_str::<Value>(text).is_ok_and(|value| value.is_object()) {
        return Err(local_rule_rejected(invalid_format(&upstream)));
    }
    let mut normalized = json!({"output_text": text});
    if let Some(upstream) = upstream {
        normalized[AI_UPSTREAM_REQUEST_ID_FIELD] = json!(upstream);
    }
    Ok(normalized)
}

impl AiPacking {
    pub(super) fn call_channel(
        &self,
        store: &Workspace,
        active: &AiUse,
        generation: Generation<'_>,
        stop: &AtomicBool,
    ) -> Result<Value> {
        if stop.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(Error::business("cancelled", "已暂停，AI 请求尚未发出。")
                .with_paid_outcome(PaidOutcome::NotSent));
        }
        if active.custom().is_none() {
            return self.billed_call(store, &active.connection, generation, stop);
        }
        let text = generation.operation == "title" || generation.phase == "prompt";
        if !text {
            return self
                .gateway
                .direct_generation(
                    &active.connection,
                    DirectAiOperation::Image(generation.reference),
                    generation.payload,
                    generation.request_id,
                    &store.ai_header_receipt(generation.request_id),
                    stop,
                )
                .map_err(custom_failure);
        }
        let mut request = generation.payload.clone();
        if active.vision
            && let Some(reference) = generation.reference
        {
            let text = request["messages"][1]["content"].take();
            request["messages"][1]["content"] = json!([
                {"type":"text","text":text},
                {"type":"image_url","image_url":{"url":format!(
                    "data:image/jpeg;base64,{}",
                    base64::engine::general_purpose::STANDARD.encode(reference.bytes),
                )}},
            ]);
        }
        self.gateway
            .direct_generation(
                &active.connection,
                DirectAiOperation::Chat,
                &request,
                generation.request_id,
                &store.ai_header_receipt(generation.request_id),
                stop,
            )
            .map_err(custom_failure)
            .and_then(decode)
    }
}

fn custom_failure(mut error: Error) -> Error {
    if error.code == "ai_result_unknown"
        && error.http_status.is_none()
        && !error.diagnostic.as_deref().is_some_and(|detail| {
            matches!(
                detail.split_whitespace().next(),
                Some(
                    "cancelled"
                        | "timeout"
                        | "network_error"
                        | "incomplete_response"
                        | "service_format"
                        | "service_response_large"
                )
            )
        })
    {
        error.message = "生成结果未确认，请按请求编号向该服务商核对。".into();
    }
    error
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_decoder_accepts_a_single_json_object_and_preserves_unconfirmed_request_ids() {
        let response = |reason, message| {
            json!({
                "choices":[{"finish_reason":reason,"message":message}],
                AI_UPSTREAM_REQUEST_ID_FIELD:"request-chat-123"
            })
        };
        let valid = decode(response(
            "stop",
            json!({"content":"```json\n{\"title\":\"Name\"}\n```"}),
        ))
        .unwrap();
        assert_eq!(valid["output_text"], r#"{"title":"Name"}"#);
        assert_eq!(valid[AI_UPSTREAM_REQUEST_ID_FIELD], "request-chat-123");
        for (reason, message) in [
            ("stop", json!({"content":""})),
            ("stop", json!({"content":"{broken"})),
            ("stop", json!({"content":"{}","refusal":"refused"})),
            ("length", json!({"content":"{}"})),
        ] {
            let error = decode(response(reason, message)).unwrap_err();
            assert_eq!(
                error.code,
                if reason == "stop" {
                    "ai_local_rule_rejected"
                } else {
                    "ai_result_unknown"
                }
            );
            assert_eq!(
                error.upstream_request_id.as_deref(),
                Some("request-chat-123")
            );
        }
    }
}
