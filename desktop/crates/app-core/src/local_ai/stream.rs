use super::*;
use serde_json::Value;
pub struct EventStream {
    buffer: Vec<u8>,
    lines: Vec<String>,
    total: usize,
    completed: bool,
    started: f64,
    skip_lf: bool,
}
impl EventStream {
    pub fn new(now: f64) -> Self {
        Self {
            buffer: Vec::new(),
            lines: Vec::new(),
            total: 0,
            completed: false,
            started: now,
            skip_lf: false,
        }
    }
    pub fn push(
        &mut self,
        chunk: &[u8],
        now: f64,
        emit: &mut dyn FnMut(Value) -> Result<()>,
    ) -> Result<()> {
        if self.completed {
            return Ok(());
        }
        if now - self.started > 600. {
            return Err(Error::new(
                "generation_timeout",
                "生成超过本机等待时间，结果未确认；不会自动重试。",
                504,
            ));
        }
        // requests.iter_lines() accepts CR, LF and CRLF, including split CRLF chunks.
        for byte in chunk {
            if self.skip_lf && *byte == b'\n' {
                self.skip_lf = false;
                continue;
            }
            self.skip_lf = false;
            if !b"\r\n".contains(byte) {
                self.buffer.push(*byte);
                if self.total + self.buffer.len() > 8 * 1024 * 1024 {
                    return Err(Error::new(
                        "response_too_large",
                        "生成结果超出本机接收上限。",
                        502,
                    ));
                }
                continue;
            }
            self.skip_lf = *byte == b'\r';
            let raw = std::mem::take(&mut self.buffer);
            self.total += raw.len();
            if self.total > 8 * 1024 * 1024 {
                return Err(Error::new(
                    "response_too_large",
                    "生成结果超出本机接收上限。",
                    502,
                ));
            }
            let line = std::str::from_utf8(&raw).map_err(|_| {
                Error::new("invalid_stream", "官方响应流编码异常，结果未确认。", 502)
            })?;
            if let Some(data) = line.strip_prefix("data:") {
                self.lines.push(data.trim_start().into());
            } else if line.is_empty() && !self.lines.is_empty() {
                let payload = self.lines.join("\n");
                self.lines.clear();
                if payload == "[DONE]" {
                    continue;
                }
                let event: Value = serde_json::from_str(&payload).map_err(|_| {
                    Error::new("invalid_stream", "官方响应流格式异常，结果未确认。", 502)
                })?;
                if !event.is_object() {
                    return Err(Error::new("invalid_stream", "官方响应流格式异常。", 502));
                }
                let kind = event["type"].as_str().unwrap_or("");
                if ["error", "response.failed", "response.incomplete"].contains(&kind) {
                    let code = event
                        .get("error")
                        .filter(|v| !v.is_null())
                        .unwrap_or(&event["response"]["error"])["code"]
                        .as_str()
                        .filter(|v| valid_code(v))
                        .unwrap_or("generation_incomplete");
                    return Err(Error::new(
                        code,
                        "官方未确认生成成功，请检查用量或稍后手动重试。",
                        502,
                    ));
                }
                self.completed = kind == "response.completed";
                emit(event)?;
                if self.completed {
                    self.buffer.clear();
                    break;
                }
            }
        }
        if self.total + self.buffer.len() > 8 * 1024 * 1024 {
            return Err(Error::new(
                "response_too_large",
                "生成结果超出本机接收上限。",
                502,
            ));
        }
        Ok(())
    }
    pub fn completed(&self) -> bool {
        self.completed
    }
    pub fn finish(&self) -> Result<()> {
        if self.completed {
            Ok(())
        } else {
            Err(Error::new(
                "stream_interrupted",
                "连接结束但没有收到完成确认；不会自动重试扣用量。",
                502,
            ))
        }
    }
}
pub(super) fn valid_code(value: &str) -> bool {
    (1..=100).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn completion_only_and_fragmented_utf8_errors_limits_and_timeout() {
        let mut events = Vec::new();
        let mut stream = EventStream::new(100.);
        let input = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"你好🌿\"}\r\n\r\ndata: [DONE]\n\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"done\"}}\n\n";
        for byte in input.as_bytes() {
            stream
                .push(&[*byte], 101., &mut |e| {
                    events.push(e);
                    Ok(())
                })
                .unwrap();
        }
        stream.finish().unwrap();
        assert_eq!(events.len(), 2);
        let mut cr = EventStream::new(0.);
        for byte in b"data: {\"type\":\"response.completed\",\"response\":{}}\r\r" {
            cr.push(&[*byte], 1., &mut |_| Ok(())).unwrap();
        }
        cr.finish().unwrap();
        let mut truncated = EventStream::new(0.);
        truncated
            .push(
                b"data: {\"type\":\"response.output_text.delta\"}\n\n",
                1.,
                &mut |_| Ok(()),
            )
            .unwrap();
        assert_eq!(truncated.finish().unwrap_err().code, "stream_interrupted");
        assert_eq!(
            truncated
                .push(b"", 601., &mut |_| Ok(()))
                .unwrap_err()
                .status,
            504
        );
        let mut failed = EventStream::new(0.);
        let error=failed.push(b"data: {\"type\":\"response.failed\",\"error\":{\"code\":\"secret with spaces\",\"message\":\"hidden\"}}\n\n",1.,&mut|_|Ok(())).unwrap_err();
        assert_eq!(error.code, "generation_incomplete");
        assert!(!error.public().to_string().contains("hidden"));
    }
}
