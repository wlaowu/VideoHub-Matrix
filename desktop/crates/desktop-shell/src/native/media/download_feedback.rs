use super::*;
use crate::native::process::OutputStream;
use std::time::Instant;

const MAX_LINE: usize = 2 * 1024 * 1024;
const RESULT_PREFIX: &[u8] = b"VP_RESULT:";
const SOURCE_PREFIX: &[u8] = b"VP_SOURCE:";
const ERROR_TAIL: usize = 16 * 1024;

struct SourceProbe<'a> {
    url: &'a str,
    receive: &'a mut dyn FnMut(SourceMetadata) -> Result<()>,
    started: Instant,
    received: bool,
}

/// Decode tool protocols in memory. Only known messages and numeric progress leave this adapter.
pub(super) struct DownloadFeedback<'a> {
    output: &'a mut dyn FnMut(DownloadProgress) -> Result<()>,
    probe: Option<SourceProbe<'a>>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    error_tail: Vec<u8>,
    phase: String,
    last_progress: Option<Instant>,
    info: Option<Value>,
    metrics: Option<videobuddy_youtube_core::publisher::TransferMetrics>,
    started: Instant,
    watch: videobuddy_youtube_core::publisher::TransferWatch,
    watching_download: bool,
    baseline: Option<(Instant, f64)>,
    recoveries: u32,
    stream_filename: Option<String>,
    stream_finished: bool,
}

impl<'a> DownloadFeedback<'a> {
    pub(super) fn new(output: &'a mut dyn FnMut(DownloadProgress) -> Result<()>) -> Self {
        Self {
            output,
            probe: None,
            stdout: Vec::new(),
            stderr: Vec::new(),
            error_tail: Vec::new(),
            phase: String::new(),
            last_progress: None,
            info: None,
            metrics: None,
            started: Instant::now(),
            watch: videobuddy_youtube_core::publisher::TransferWatch::new(0, 0),
            watching_download: false,
            baseline: None,
            recoveries: 0,
            stream_filename: None,
            stream_finished: false,
        }
    }

    pub(super) fn expect_source(
        &mut self,
        url: &'a str,
        receive: &'a mut dyn FnMut(SourceMetadata) -> Result<()>,
    ) {
        self.probe = Some(SourceProbe {
            url,
            receive,
            started: Instant::now(),
            received: false,
        });
    }

    fn pending_source(&self) -> bool {
        self.probe.as_ref().is_some_and(|p| !p.received)
    }

    pub(super) fn start(&mut self) -> Result<()> {
        self.download_phase("正在连接来源并读取视频信息…")
    }
    pub(super) fn set_recoveries(&mut self, recoveries: u32) {
        self.recoveries = recoveries;
    }

    pub(super) fn feed(&mut self, stream: OutputStream, bytes: &[u8]) -> Result<()> {
        if self
            .probe
            .as_ref()
            .is_some_and(|p| !p.received && p.started.elapsed() >= Duration::from_secs(60))
        {
            return Err(source_metadata::metadata_failure(Error::business(
                "tool_timeout",
                "读取原资料超时。",
            )));
        }
        if matches!(stream, OutputStream::Heartbeat) {
            return self.tick();
        }
        if matches!(stream, OutputStream::Stderr) {
            // Bounded and memory-only: raw stderr can contain signed URLs and private identifiers.
            self.error_tail.extend_from_slice(bytes);
            if self.error_tail.len() > ERROR_TAIL {
                self.error_tail.drain(..self.error_tail.len() - ERROR_TAIL);
            }
        }
        for chunk in bytes.split_inclusive(|byte| matches!(byte, b'\r' | b'\n')) {
            let pending = match stream {
                OutputStream::Stdout => &mut self.stdout,
                OutputStream::Stderr => &mut self.stderr,
                OutputStream::Heartbeat => unreachable!(),
            };
            let complete = chunk.ends_with(b"\r") || chunk.ends_with(b"\n");
            let body = &chunk[..chunk.len() - usize::from(complete)];
            let projected = matches!(stream, OutputStream::Stdout)
                && [RESULT_PREFIX, SOURCE_PREFIX].iter().any(|prefix| {
                    pending.starts_with(prefix)
                        || prefix
                            .strip_prefix(pending.as_slice())
                            .is_some_and(|rest| body.starts_with(rest))
                });
            let limit = if projected {
                MAX_PROJECTED_RESULT
            } else {
                MAX_LINE
            };
            if pending.len() + body.len() > limit {
                return Err(Error::business(
                    "tool_output_limit",
                    "下载工具返回的数据过大，已有文件保留，请重试。",
                ));
            }
            pending.extend_from_slice(body);
            if complete && !pending.is_empty() {
                let line = std::mem::take(pending);
                self.line(stream, String::from_utf8_lossy(&line).trim())?;
            }
        }
        Ok(())
    }

    // Waiting for the first byte or a network retry still needs a watchdog.
    // Merging and local postprocessing have no network byte counter.
    fn download_phase(&mut self, message: &str) -> Result<()> {
        if !self.watching_download {
            self.started = Instant::now();
            self.watch = videobuddy_youtube_core::publisher::TransferWatch::new(0, 0);
        }
        self.phase(message)?;
        self.watching_download = true;
        Ok(())
    }

    fn phase(&mut self, message: &str) -> Result<()> {
        self.watching_download = false;
        if let Some(metrics) = self.metrics.as_mut() {
            metrics.transfer_active = false;
            metrics.speed_bps = None;
            metrics.eta_seconds = None;
            metrics.warning = false;
        }
        if self.phase == message {
            return Ok(());
        }
        self.phase = message.into();
        (self.output)(DownloadProgress {
            percent: 0.0,
            known: false,
            message: message.into(),
            checkpoint: true,
            metrics: self.metrics.clone(),
        })
    }

    fn line(&mut self, stream: OutputStream, line: &str) -> Result<()> {
        if line.is_empty() {
            return Ok(());
        }
        if matches!(stream, OutputStream::Stdout) {
            if let Some(body) = line.strip_prefix("VP_SOURCE:") {
                let probe = self
                    .probe
                    .as_mut()
                    .filter(|p| !p.received)
                    .ok_or_else(source_metadata::invalid)?;
                let value = serde_json::from_str(body).map_err(|_| source_metadata::invalid())?;
                (probe.receive)(source_metadata::parse(&value, probe.url)?)?;
                probe.received = true;
                return Ok(());
            }
            if let Some(body) = line.strip_prefix("VP_RESULT:") {
                if self.pending_source() {
                    return Err(source_metadata::invalid());
                }
                let value: Value = serde_json::from_str(body).map_err(|_| {
                    Error::business(
                        "download_response_invalid",
                        "下载结果信息无法读取，已有文件保留，请重试。",
                    )
                })?;
                if !value.is_object() || self.info.is_some() {
                    return Err(Error::business(
                        "download_response_invalid",
                        "下载结果信息格式无效，请重试。",
                    ));
                }
                self.info = Some(value);
                return Ok(());
            }
            if let Some(body) = line.strip_prefix("VP_PROGRESS:") {
                // Progress is optional; a malformed progress line must not discard a valid result.
                if let Ok(value) = serde_json::from_str::<Value>(body) {
                    self.progress(&value)?;
                }
                return Ok(());
            }
            if let Some(body) = line.strip_prefix("VP_POSTPROCESS:") {
                if let Ok(value) = serde_json::from_str::<Value>(body) {
                    let processor = value["postprocessor"]
                        .as_str()
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    self.phase(if processor.contains("merg") {
                        "正在合并视频和音频"
                    } else {
                        "正在整理下载的视频文件"
                    })?;
                }
                return Ok(());
            }
        }
        let lower = line.to_ascii_lowercase();
        if matches!(stream, OutputStream::Stderr)
            && lower.starts_with("warning:")
            && (lower.contains("cookies are no longer valid")
                || lower.contains("cookies have been rotated")
                || lower.contains("cookies are likely no longer valid"))
        {
            return Err(super::super::download_login::invalid());
        }
        if lower.contains("retrying") {
            let attempt = lower
                .split("retrying (")
                .nth(1)
                .and_then(|tail| tail.split(')').next())
                .filter(|value| {
                    !value.is_empty()
                        && value.len() <= 9
                        && value.chars().all(|c| c.is_ascii_digit() || c == '/')
                });
            let message = attempt
                .map(|value| format!("连接未完成，正在重试（{value}）"))
                .unwrap_or_else(|| "连接未完成，正在重试…".into());
            return self.download_phase(&message);
        }
        if line.starts_with("[Merger]") {
            return self.phase("正在合并视频和音频");
        }
        if line.starts_with("[info]") && lower.contains("format") {
            return self.download_phase("视频信息已读取，准备下载媒体文件");
        }
        if line.starts_with("[download]") && lower.contains("destination:") {
            return self.download_phase("正在下载媒体文件");
        }
        if line.starts_with('[') && lower.contains("downloading webpage") {
            return self.download_phase("正在读取视频页面…");
        }
        if line.starts_with('[')
            && (lower.contains("downloading")
                && (lower.contains("json")
                    || lower.contains("player")
                    || lower.contains("manifest")))
        {
            return self.download_phase("正在解析视频信息与可用格式…");
        }
        // No arbitrary tool text is exposed, including unknown warnings, paths or URLs.
        Ok(())
    }

    fn progress(&mut self, value: &Value) -> Result<()> {
        let finished = value["status"] == "finished";
        let positive = |name: &str| value[name].as_f64().filter(|n| n.is_finite() && *n > 0.0);
        let received = value["downloaded_bytes"].as_u64();
        let valid_size =
            |bytes: &u64| *bytes > 0 && received.is_none_or(|received| received <= *bytes);
        let downloaded = received.unwrap_or(0) as f64;
        self.watching_download = true;
        let previous = self.metrics.as_ref().and_then(|metrics| {
            metrics
                .received_bytes
                .as_ref()
                .and_then(|bytes| bytes.parse::<u64>().ok())
        });
        let filename = value["filename"].as_str().filter(|name| !name.is_empty());
        let stream_changed = self.stream_finished
            || filename
                .zip(self.stream_filename.as_deref())
                .is_some_and(|(new, old)| new != old)
            || received.zip(previous).is_some_and(|(new, old)| new < old);
        if stream_changed {
            self.stream_filename = None;
        }
        if let Some(filename) = filename {
            self.stream_filename = Some(filename.to_owned());
        }
        self.stream_finished = finished;
        // yt-dlp may omit sizes on later fragment updates. Retain only a valid size
        // from this media stream, and never downgrade an exact size to an estimate.
        let previous_total =
            self.metrics
                .as_ref()
                .filter(|_| !stream_changed)
                .and_then(|metrics| {
                    metrics
                        .total_bytes
                        .as_ref()?
                        .parse::<u64>()
                        .ok()
                        .filter(valid_size)
                        .map(|bytes| (bytes, metrics.total_estimated))
                });
        let total = value["total_bytes"]
            .as_u64()
            .filter(valid_size)
            .map(|bytes| (bytes, false))
            .or_else(|| previous_total.filter(|(_, estimated)| !estimated))
            .or_else(|| {
                value["total_bytes_estimate"]
                    .as_u64()
                    // Fragment estimates use division and can be fractional. Keep
                    // them explicitly estimated and reject unsafe float counts.
                    .or_else(|| {
                        positive("total_bytes_estimate")
                            .filter(|bytes| *bytes < (1_u64 << 53) as f64)
                            .map(|bytes| bytes.ceil() as u64)
                    })
                    .filter(valid_size)
                    .map(|bytes| (bytes, true))
            })
            .or(previous_total);
        if self.baseline.is_none() || stream_changed {
            self.baseline = Some((Instant::now(), downloaded));
            self.watch =
                videobuddy_youtube_core::publisher::TransferWatch::new(downloaded as u64, 0);
            self.started = Instant::now();
        }
        let idle = self
            .watch
            .idle_for(self.started.elapsed(), downloaded as u64, 0);
        let average = self.baseline.and_then(|(at, bytes)| {
            let seconds = at.elapsed().as_secs_f64();
            (seconds >= 1.0 && downloaded > bytes).then(|| (downloaded - bytes) / seconds)
        });
        let at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs_f64();
        self.metrics = Some(videobuddy_youtube_core::publisher::TransferMetrics {
            direction: videobuddy_youtube_core::publisher::TransferDirection::Download,
            transfer_active: received.is_some(),
            received_bytes: received.map(|value| value.to_string()),
            total_bytes: total.map(|(bytes, _)| bytes.to_string()),
            total_estimated: total.is_some_and(|(_, estimated)| estimated),
            speed_bps: positive("speed"),
            average_bps: average,
            eta_seconds: value["eta"]
                .as_f64()
                .filter(|eta| eta.is_finite() && *eta >= 0.0),
            updated_at: at,
            retry: self.recoveries,
            warning: idle >= Duration::from_secs(60),
            ..Default::default()
        });
        // Throttle notifications after accepting metadata so a size reported only
        // between notifications remains available to the next visible update.
        if self.last_progress.is_some_and(|time| {
            !finished && !stream_changed && time.elapsed() < Duration::from_millis(500)
        }) {
            return Ok(());
        }
        self.last_progress = Some(Instant::now());
        if finished {
            return self.phase("媒体分段已接收，正在合并或整理视频文件");
        }
        let mut detail = received
            .map(|_| format!("正在下载视频 · 已接收 {:.1} MiB", downloaded / 1048576.0))
            .unwrap_or_else(|| "正在下载视频 · 接收量暂未提供".into());
        if let Some((total, _)) = total {
            detail.push_str(&format!(" / {:.1} MiB", total as f64 / 1048576.0));
        }
        if let Some(speed) = positive("speed") {
            detail.push_str(&format!(" · {:.1} MiB/s", speed / 1048576.0));
        }
        if let Some(eta) = positive("eta") {
            detail.push_str(&format!(" · 预计剩余 {:.0} 秒", eta));
        }
        (self.output)(DownloadProgress {
            percent: total
                .map(|(total, _)| (100.0 * downloaded / total as f64).floor().clamp(0.0, 99.0))
                .unwrap_or(0.0),
            known: total.is_some() && received.is_some(),
            message: detail,
            checkpoint: false,
            metrics: self.metrics.clone(),
        })
    }

    fn tick(&mut self) -> Result<()> {
        if !self.watching_download {
            return Ok(());
        }
        let bytes = self
            .metrics
            .as_ref()
            .and_then(|metrics| {
                metrics
                    .received_bytes
                    .as_ref()
                    .and_then(|bytes| bytes.parse().ok())
            })
            .unwrap_or(0);
        let idle = self.watch.idle_for(self.started.elapsed(), bytes, 0);
        if idle >= Duration::from_secs(180) {
            return Err(Error::business(
                "download_stalled",
                "下载连续 3 分钟没有数据增长，已保留原分段，准备核对并恢复。",
            ));
        }
        if idle >= Duration::from_secs(60) {
            if let Some(metrics) = self.metrics.as_mut() {
                metrics.warning = true;
                metrics.speed_bps = None;
                metrics.eta_seconds = None;
            }
            let total = self
                .metrics
                .as_ref()
                .and_then(|m| m.total_bytes.as_ref())
                .and_then(|value| value.parse::<u64>().ok());
            (self.output)(DownloadProgress {
                percent: total
                    .filter(|total| *total > 0)
                    .map(|total| (bytes as f64 / total as f64 * 100.0).floor().min(99.0))
                    .unwrap_or(0.0),
                known: total.is_some(),
                message: "下载 60 秒没有数据增长，正在等待原连接。".into(),
                checkpoint: true,
                metrics: self.metrics.clone(),
            })?;
        }
        Ok(())
    }

    pub(super) fn finish(mut self) -> Result<Option<Value>> {
        for stream in [OutputStream::Stdout, OutputStream::Stderr] {
            let pending = match stream {
                OutputStream::Stdout => &mut self.stdout,
                OutputStream::Stderr => &mut self.stderr,
                OutputStream::Heartbeat => unreachable!(),
            };
            let last = String::from_utf8_lossy(pending).trim().to_owned();
            self.line(stream, &last)?;
        }
        if self.pending_source() {
            return Err(source_metadata::invalid());
        }
        Ok(self.info)
    }

    pub(super) fn failure(&self, error: Error) -> Error {
        let error = self.classify_failure(error);
        if self.pending_source() {
            source_metadata::metadata_failure(error)
        } else {
            error
        }
    }

    fn classify_failure(&self, mut error: Error) -> Error {
        if error.code != "tool_failed" {
            return error;
        }
        let text = String::from_utf8_lossy(&self.error_tail).to_ascii_lowercase();
        // A recovered warning may mention a different failure (e.g. timeout before a final 403).
        let last_error = text
            .rsplit_once("\nerror:")
            .map(|(_, last)| last)
            .or_else(|| text.trim_start().strip_prefix("error:"));
        let text = last_error.unwrap_or(&text);
        let has = |patterns: &[&str]| patterns.iter().any(|pattern| text.contains(pattern));
        let (code, message) = if has(&["no space left", "not enough space", "winerror 112"]) {
            (
                "disk_full",
                "磁盘空间不足，请释放任务保存位置的空间后继续下载。",
            )
        } else if has(&[
            "http error 407",
            "tunnel connection failed: 407",
            "proxy authentication required",
            "proxy authentication failed",
        ]) {
            (
                "download_proxy_auth",
                "代理要求身份验证，请检查「应用设置」中的代理或联系网络管理员。",
            )
        } else if has(&["timed out", "timeout", "winerror 10060"]) {
            (
                "download_connection_timeout",
                "连接视频来源超时。请检查系统网络或「应用设置」中的代理，已有文件保留。",
            )
        } else if has(&[
            "unable to connect to proxy",
            "proxyerror",
            "tunnel connection failed",
            "connection refused",
            "winerror 10061",
            "winerror 10051",
            "winerror 10065",
            "winerror 10054",
            "connection reset by peer",
            "network is unreachable",
            "no route to host",
        ]) {
            (
                "download_connection_failed",
                "无法连接视频来源或代理。请检查代理是否运行、地址与端口是否正确，再继续下载。",
            )
        } else if has(&[
            "getaddrinfo",
            "name resolution",
            "name or service not known",
            "failed to resolve",
            "nodename nor servname provided",
        ]) {
            (
                "download_dns_failed",
                "无法解析视频来源地址，请检查网络与代理后继续下载。",
            )
        } else if has(&["certificate_verify_failed", "certificate verify failed"]) {
            (
                "download_certificate_failed",
                "视频来源的连接证书校验失败，请检查网络、代理与系统时间后重试。",
            )
        } else if has(&["http error 429", "too many requests"]) {
            (
                "download_rate_limited",
                "视频来源限制了当前网络的请求频率，请稍后重试或使用可用的网络出口。",
            )
        } else if has(&[
            "not made this video available in your country",
            "not available in your country",
            "this video is available in",
            "geo-restricted",
            "geographic restriction",
        ]) {
            (
                "download_region_restricted",
                "原视频限制了可访问地区，当前网络出口无法读取。请核对来源的可用地区及代理出口后重试。",
            )
        } else if has(&[
            "cookies are no longer valid",
            "cookies have been rotated",
            "expired cookies",
            "failed to load cookies",
            "failed to decrypt cookies",
            "cookies are likely no longer valid",
            "could not find firefox cookies",
            "could not copy firefox cookie",
            "failed to extract cookies",
            "does not look like a netscape format cookies file",
        ]) {
            (
                "download_cookie_invalid",
                "下载登录不可用。请前往「应用设置」重新登录 Firefox、导入有效文件或切回匿名下载。",
            )
        } else if has(&[
            "confirm you're not a bot",
            "confirm you’re not a bot",
            "confirm you are not a bot",
            // The Windows downloader can write the curly apostrophe in the ANSI code page.
            "confirm you\u{fffd}re not a bot",
            "confirm you\u{fffd}\u{fffd}re not a bot",
        ]) {
            (
                "download_bot_challenge",
                "来源服务要求人机验证，当前访问条件尚未通过。",
            )
        } else if has(&[
            "po token is required",
            "missing po token",
            "po token was not provided",
            "po token which was not provided",
        ]) && last_error.is_some()
        {
            (
                "download_origin_required",
                "来源要求额外的播放凭证，已停止读取。请检查客户端更新或使用已授权的来源。",
            )
        } else if has(&[
            "blocked due to the claimed content",
            "blocked it on copyright grounds",
            "blocked on copyright grounds",
            "taken down due to a copyright claim",
        ]) {
            (
                "download_content_blocked",
                "来源明确因版权限制屏蔽了该视频，请从资源库另选片源。",
            )
        } else if has(&[
            "private video",
            "has been removed",
            "deleted video",
            "http error 404",
        ]) {
            (
                "download_source_unavailable",
                "视频已下架或设为私密，请从资源库另选片源。",
            )
        } else if has(&[
            "sign in",
            "login required",
            "authentication required",
            "cookies required",
        ]) {
            (
                "download_access_required",
                "视频来源要求登录，当前无法下载。请核对访问权限或从资源库另选片源。",
            )
        } else if has(&["http error 403", "forbidden"]) {
            (
                "download_access_denied",
                "视频来源拒绝下载请求（403）。请检查视频访问条件与网络出口后重试。",
            )
        } else if has(&["requested format is not available"]) {
            (
                "download_format_unavailable",
                "未取得可用的视频格式，请检查来源访问条件与下载器支持情况后重试。",
            )
        } else if has(&["video unavailable", "this video is not available"]) {
            (
                "download_source_unavailable",
                "视频已下架、设为私密或不可用，请核对访问权限或从资源库另选片源。",
            )
        } else if has(&["unsupported url", "invalid url"]) {
            (
                "download_source_invalid",
                "下载器无法处理此来源链接，请核对视频地址后重试。",
            )
        } else if has(&[
            "permission denied",
            "access is denied",
            "being used by another process",
            "winerror 32",
        ]) {
            (
                "download_file_unavailable",
                "无法写入任务文件，请检查保存目录权限、磁盘及文件占用后重试。",
            )
        } else {
            (
                "download_failed",
                "视频下载未完成，已有文件保留。请检查来源访问条件、网络代理与任务保存位置后重试。",
            )
        };
        error.code = code.into();
        error.message = message.into();
        error.diagnostic = Some(format!(
            "download failure category={code}; {}",
            error
                .diagnostic
                .as_deref()
                .unwrap_or("tool exited without result")
        ));
        error
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_total_survives_missing_fields_in_the_same_stream() {
        let mut updates = Vec::new();
        let mut output = |progress| {
            updates.push(progress);
            Ok(())
        };
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback
            .feed(
                OutputStream::Stdout,
                b"VP_PROGRESS:{\"downloaded_bytes\":1024,\"total_bytes\":4096}\n",
            )
            .unwrap();
        feedback.last_progress = None;
        feedback
            .feed(
                OutputStream::Stdout,
                b"VP_PROGRESS:{\"downloaded_bytes\":2048}\n",
            )
            .unwrap();
        drop(feedback);
        let progress = updates.last().unwrap();
        assert_eq!(
            progress.metrics.as_ref().unwrap().total_bytes.as_deref(),
            Some("4096")
        );
        assert!(progress.known);
        assert_eq!(progress.percent, 50.0);
    }

    #[test]
    fn download_total_accepts_fractional_fragment_estimates() {
        let mut updates = Vec::new();
        let mut output = |progress| {
            updates.push(progress);
            Ok(())
        };
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback
            .feed(
                OutputStream::Stdout,
                b"VP_PROGRESS:{\"downloaded_bytes\":526,\"total_bytes_estimate\":1000.5}\n",
            )
            .unwrap();
        drop(feedback);
        let progress = updates.last().unwrap();
        let metrics = progress.metrics.as_ref().unwrap();
        assert_eq!(metrics.total_bytes.as_deref(), Some("1001"));
        assert!(metrics.total_estimated);
        assert!(progress.known);
        assert_eq!(progress.percent, 52.0);
    }

    #[test]
    fn download_total_retains_estimate_then_prefers_exact_size() {
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        for (event, expected, estimated) in [
            (
                serde_json::json!({"downloaded_bytes": 100, "total_bytes_estimate": 1000}),
                "1000",
                true,
            ),
            (
                serde_json::json!({"downloaded_bytes": 200, "total_bytes": null}),
                "1000",
                true,
            ),
            (
                serde_json::json!({"downloaded_bytes": 300, "total_bytes_estimate": 1200}),
                "1200",
                true,
            ),
            (
                serde_json::json!({"downloaded_bytes": 400, "total_bytes": 1100}),
                "1100",
                false,
            ),
            (
                serde_json::json!({"downloaded_bytes": 500, "total_bytes_estimate": 1300}),
                "1100",
                false,
            ),
            (
                serde_json::json!({"downloaded_bytes": 600, "total_bytes": 0, "total_bytes_estimate": 0}),
                "1100",
                false,
            ),
        ] {
            feedback.last_progress = None;
            feedback.progress(&event).unwrap();
            let metrics = feedback.metrics.as_ref().unwrap();
            assert_eq!(metrics.total_bytes.as_deref(), Some(expected));
            assert_eq!(metrics.total_estimated, estimated);
        }
    }

    #[test]
    fn download_total_updates_even_when_the_notification_is_throttled() {
        let mut updates = Vec::new();
        let mut output = |progress| {
            updates.push(progress);
            Ok(())
        };
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback
            .progress(&serde_json::json!({"downloaded_bytes": 100}))
            .unwrap();
        feedback.last_progress = Some(Instant::now());
        feedback
            .progress(&serde_json::json!({"downloaded_bytes": 200, "total_bytes": 1000}))
            .unwrap();
        feedback.last_progress = None;
        feedback
            .progress(&serde_json::json!({"downloaded_bytes": 300}))
            .unwrap();
        drop(feedback);
        assert_eq!(updates.len(), 2);
        let progress = updates.last().unwrap();
        assert_eq!(
            progress.metrics.as_ref().unwrap().total_bytes.as_deref(),
            Some("1000")
        );
        assert_eq!(progress.percent, 30.0);
    }

    #[test]
    fn download_total_does_not_cross_stream_or_invalid_size_boundaries() {
        for (first, second) in [
            (
                serde_json::json!({"filename": "video.f137.mp4", "downloaded_bytes": 100, "total_bytes": 1000}),
                serde_json::json!({"filename": "video.f140.m4a", "downloaded_bytes": 200}),
            ),
            (
                serde_json::json!({"downloaded_bytes": 200, "total_bytes": 1000}),
                serde_json::json!({"downloaded_bytes": 100}),
            ),
            (
                serde_json::json!({"status": "finished", "downloaded_bytes": 1000, "total_bytes": 1000}),
                serde_json::json!({"downloaded_bytes": 1000}),
            ),
            (
                serde_json::json!({"downloaded_bytes": 100, "total_bytes_estimate": 200}),
                serde_json::json!({"downloaded_bytes": 300}),
            ),
        ] {
            let mut output = |_| Ok(());
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback.progress(&first).unwrap();
            feedback.last_progress = None;
            feedback.progress(&second).unwrap();
            let metrics = feedback.metrics.as_ref().unwrap();
            assert!(metrics.total_bytes.is_none());
            assert!(!metrics.total_estimated);
        }
    }

    #[test]
    fn download_total_is_unknown_until_the_tool_reports_it() {
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback
            .progress(&serde_json::json!({"downloaded_bytes": 100}))
            .unwrap();
        assert!(feedback.metrics.as_ref().unwrap().total_bytes.is_none());
    }

    #[test]
    fn download_total_rejects_invalid_estimates_and_accepts_valid_revisions() {
        for estimate in [
            serde_json::json!(0),
            serde_json::json!(-1),
            serde_json::json!("1000"),
            serde_json::json!(f64::MAX),
        ] {
            let mut output = |_| Ok(());
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback
                .progress(&serde_json::json!({
                    "downloaded_bytes": 100, "total_bytes_estimate": estimate
                }))
                .unwrap();
            assert!(feedback.metrics.as_ref().unwrap().total_bytes.is_none());
        }
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        for (event, expected, estimated) in [
            (
                serde_json::json!({"downloaded_bytes": 100, "total_bytes_estimate": 1000.0}),
                "1000",
                true,
            ),
            (
                serde_json::json!({"downloaded_bytes": 200, "total_bytes": 900}),
                "900",
                false,
            ),
            (
                serde_json::json!({"downloaded_bytes": 300, "total_bytes": 800}),
                "800",
                false,
            ),
            (
                serde_json::json!({"downloaded_bytes": 850, "total_bytes_estimate": 1100.5}),
                "1101",
                true,
            ),
        ] {
            feedback.last_progress = None;
            feedback.progress(&event).unwrap();
            let metrics = feedback.metrics.as_ref().unwrap();
            assert_eq!(metrics.total_bytes.as_deref(), Some(expected));
            assert_eq!(metrics.total_estimated, estimated);
        }
    }

    #[test]
    fn uploader_country_restriction_is_actionable_and_keeps_source_details_private() {
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback.feed(OutputStream::Stderr, b"ERROR: [youtube] private-source: The uploader has not made this video available in your country. This video is available in Australia, Canada and other countries.\n").unwrap();
        let error = feedback.failure(Error::business("tool_failed", "generic failure"));
        assert_eq!(error.code, "download_region_restricted");
        assert!(error.message.contains("地区"));
        assert!(!format!("{error:?}").contains("private-source"));
        assert!(!error.message.contains("已有文件"));
    }

    #[test]
    fn estimated_total_is_explicit_and_missing_received_count_is_not_zero() {
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback
            .progress(&serde_json::json!({"total_bytes_estimate": 200}))
            .unwrap();
        let metrics = feedback.metrics.as_ref().unwrap();
        assert_eq!(metrics.total_bytes.as_deref(), Some("200"));
        assert!(metrics.total_estimated);
        assert!(metrics.received_bytes.is_none());
    }

    #[test]
    fn audit_no_first_byte_or_retry_output_cannot_disable_stall_detection() {
        for state in ["connecting", "retrying", "missing_count"] {
            let mut output = |_| Ok(());
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback.start().unwrap();
            if state != "connecting" {
                feedback
                    .progress(&serde_json::json!({"downloaded_bytes": 1024}))
                    .unwrap();
                if state == "retrying" {
                    feedback
                        .feed(OutputStream::Stderr, b"[download] Retrying (1/2)\n")
                        .unwrap();
                } else {
                    feedback
                        .progress(&serde_json::json!({"status": "downloading"}))
                        .unwrap();
                }
            }
            feedback.started = Instant::now() - Duration::from_secs(179);
            feedback.tick().unwrap();
            feedback.started = Instant::now() - Duration::from_secs(180);
            assert_eq!(
                feedback.tick().unwrap_err().code,
                "download_stalled",
                "{state}"
            );
        }
    }

    #[test]
    fn audit_final_downloader_error_wins_over_stale_warnings_and_has_current_actions() {
        for (line, code) in [
            (
                "WARNING: timed out. Retrying (1/2)\nERROR: HTTP Error 403: Forbidden",
                "download_access_denied",
            ),
            (
                "WARNING: Sign in to confirm\nERROR: HTTP Error 429: Too Many Requests",
                "download_rate_limited",
            ),
            (
                "WARNING: HTTP Error 403: Forbidden\nERROR: [Errno 13] Permission denied",
                "download_file_unavailable",
            ),
            ("ERROR: Connection timed out", "download_connection_timeout"),
            (
                "ERROR: HTTP Error 407: Proxy Authentication Required",
                "download_proxy_auth",
            ),
            (
                "ERROR: Tunnel connection failed: 407 Proxy Authentication Required",
                "download_proxy_auth",
            ),
            (
                "ERROR: [youtube] AAAAAAAAAAA: Video unavailable. It was blocked due to the claimed content by Example.",
                "download_content_blocked",
            ),
            (
                "ERROR: HTTP Error 403: The owner has blocked it on copyright grounds.",
                "download_content_blocked",
            ),
            ("ERROR: Video unavailable", "download_source_unavailable"),
            (
                "WARNING: Sign in to confirm you are not a bot\nERROR: [WinError 10051] A socket operation was attempted to an unreachable network",
                "download_connection_failed",
            ),
            ("ERROR: No route to host", "download_connection_failed"),
            (
                "ERROR: Failed to resolve 'example.invalid'",
                "download_dns_failed",
            ),
            ("ERROR: Private video", "download_source_unavailable"),
            (
                "ERROR: HTTP Error 403: Private video. Sign in if granted access",
                "download_source_unavailable",
            ),
            (
                "ERROR: HTTP Error 429: Too Many Requests. Sign in to confirm you are not a bot",
                "download_rate_limited",
            ),
            (
                "ERROR: Sign in to confirm your age. HTTP Error 403",
                "download_access_required",
            ),
            (
                "ERROR: HTTP Error 403: This video has been removed",
                "download_source_unavailable",
            ),
            ("ERROR: Sign in", "download_access_required"),
        ] {
            let mut output = |_| Ok(());
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback
                .feed(OutputStream::Stderr, line.as_bytes())
                .unwrap();
            let error = feedback.failure(Error::business("tool_failed", "generic"));
            assert_eq!(error.code, code);
            assert!(!error.message.contains("本地视频") && !error.message.contains("高级网络"));
        }
    }

    #[test]
    fn structured_transfer_warns_on_idle_retains_counts_and_growth_resets_recovery_clock() {
        let mut updates = Vec::new();
        let mut output = |value| {
            updates.push(value);
            Ok(())
        };
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback.feed(OutputStream::Stdout, b"VP_PROGRESS:{\"status\":\"downloading\",\"downloaded_bytes\":1024,\"total_bytes\":2048,\"speed\":1024,\"eta\":1}\n").unwrap();
        feedback.started = Instant::now() - Duration::from_secs(61);
        feedback.tick().unwrap();
        assert!(feedback.metrics.as_ref().unwrap().warning);
        assert_eq!(
            feedback.metrics.as_ref().unwrap().received_bytes.as_deref(),
            Some("1024")
        );
        feedback.started = Instant::now() - Duration::from_secs(181);
        assert_eq!(feedback.tick().unwrap_err().code, "download_stalled");
        feedback.last_progress = None;
        feedback.feed(OutputStream::Stdout, b"VP_PROGRESS:{\"status\":\"downloading\",\"downloaded_bytes\":1536,\"total_bytes\":2048}\n").unwrap();
        assert!(!feedback.metrics.as_ref().unwrap().warning);
        feedback.tick().unwrap();
        feedback.phase("正在合并视频和音频").unwrap();
        feedback.started = Instant::now() - Duration::from_secs(1000);
        feedback.tick().unwrap();
        assert!(!feedback.metrics.as_ref().unwrap().transfer_active);
        assert!(feedback.metrics.as_ref().unwrap().eta_seconds.is_none());
        drop(feedback);
        assert!(updates.iter().any(|p| p.known
            && p.percent == 50.0
            && p.metrics.as_ref().is_some_and(|m| m.warning)));
    }

    #[test]
    fn migration_feedback_decodes_split_streams_checkpoints_and_final_line_without_exposing_raw_data()
     {
        let mut updates = Vec::new();
        let mut output = |progress| {
            updates.push(progress);
            Ok(())
        };
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback.start().unwrap();
        feedback
            .feed(
                OutputStream::Stdout,
                b"[youtube] private-id: Downloading web",
            )
            .unwrap();
        feedback.feed(OutputStream::Stdout, b"page\r\nVP_PROGRESS:{\"downloaded_bytes\":1048576,\"total_bytes\":2097152,\"speed\":1048576,\"eta\":2}\n").unwrap();
        feedback
            .feed(
                OutputStream::Stderr,
                b"WARNING secret-token https://private.example/?key=secret Retrying (1/3)\n",
            )
            .unwrap();
        feedback.feed(OutputStream::Stdout, b"VP_POSTPROCESS:{\"postprocessor\":\"Merger\",\"status\":\"started\"}\nVP_RESULT:{\"title\":\"synthetic\"}").unwrap();
        assert!(feedback.finish().unwrap().is_some());
        assert!(updates.iter().any(|p| p.known
            && p.percent == 50.0
            && p.message.contains("1.0 MiB/s")
            && p.message.contains("2 秒")));
        assert!(
            updates
                .iter()
                .any(|p| p.checkpoint && p.message.contains("1/3"))
        );
        assert!(
            updates
                .iter()
                .any(|p| p.checkpoint && p.message.contains("合并"))
        );
        assert!(
            updates
                .iter()
                .all(|p| !p.message.contains("secret") && !p.message.contains("private"))
        );
    }

    #[test]
    fn migration_feedback_classifies_failures_without_persisting_raw_stderr_or_reclassifying_pause()
    {
        for (line, code) in [
            (
                "ERROR URL?key=secret Connection timed out",
                "download_connection_timeout",
            ),
            (
                "ERROR ProxyError connection refused",
                "download_connection_failed",
            ),
            (
                "ERROR Sign in to confirm you're not a bot",
                "download_bot_challenge",
            ),
            ("ERROR HTTP Error 403: Forbidden", "download_access_denied"),
            ("ERROR arbitrary secret payload", "download_failed"),
        ] {
            let mut output = |_| Ok(());
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback
                .feed(OutputStream::Stderr, line.as_bytes())
                .unwrap();
            let error = feedback.failure(Error::business("tool_failed", "generic"));
            assert_eq!(error.code, code);
            assert!(!serde_json::to_string(&error).unwrap().contains("secret"));
            assert!(!error.diagnostic.unwrap().contains("secret"));
            assert_eq!(
                feedback
                    .failure(Error::business("cancelled", "已暂停"))
                    .code,
                "cancelled"
            );
        }
    }

    #[test]
    fn projected_result_has_its_own_frame_limit_and_only_one_result_is_accepted() {
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        let large = format!(
            "VP_RESULT:{{\"description\":\"{}\"}}\r\n",
            "x".repeat(MAX_LINE)
        );
        for chunk in large.as_bytes().chunks(5_173) {
            feedback.feed(OutputStream::Stdout, chunk).unwrap();
        }
        assert_eq!(
            feedback
                .feed(OutputStream::Stdout, b"VP_RESULT:{}\n")
                .unwrap_err()
                .code,
            "download_response_invalid"
        );

        for (stream, prefix, limit) in [
            (OutputStream::Stdout, b"VP_PROGRESS:".as_slice(), MAX_LINE),
            (OutputStream::Stderr, RESULT_PREFIX, MAX_LINE),
            (OutputStream::Stdout, RESULT_PREFIX, MAX_PROJECTED_RESULT),
            (OutputStream::Stdout, SOURCE_PREFIX, MAX_PROJECTED_RESULT),
        ] {
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback.feed(stream, &prefix[..3]).unwrap();
            feedback.feed(stream, &prefix[3..]).unwrap();
            let line = vec![b'x'; limit - prefix.len()];
            feedback.feed(stream, &line).unwrap();
            assert_eq!(
                feedback.feed(stream, b"x\n").unwrap_err().code,
                "tool_output_limit"
            );
        }
    }

    #[test]
    fn single_extraction_requires_one_valid_snapshot_before_the_final_frame() {
        let url = "https://www.youtube.com/watch?v=ABCDEFGHIJK";
        let frame = b"VP_SOURCE:{\"id\":\"ABCDEFGHIJK\"}\n";
        for body in [
            b"VP_SOURCE:not-json\n".as_slice(),
            b"VP_SOURCE:{\"id\":\"AAAAAAAAAAA\"}\n",
            b"VP_SOURCE:{\"id\":\"ABCDEFGHIJK\",\"_type\":\"playlist\"}\n",
            b"VP_RESULT:{\"id\":\"ABCDEFGHIJK\"}\n",
        ] {
            let mut progress = |_| Ok(());
            let mut reject = |_| panic!("invalid source reached the workspace");
            let mut feedback = DownloadFeedback::new(&mut progress);
            feedback.expect_source(url, &mut reject);
            assert_eq!(
                feedback.feed(OutputStream::Stdout, body).unwrap_err().code,
                "source_metadata_invalid"
            );
        }
        let mut progress = |_| Ok(());
        let mut accept = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut progress);
        feedback.expect_source(url, &mut accept);
        feedback.feed(OutputStream::Stdout, frame).unwrap();
        assert_eq!(
            feedback.feed(OutputStream::Stdout, frame).unwrap_err().code,
            "source_metadata_invalid"
        );
    }

    #[test]
    fn single_extraction_distinguishes_blocked_metadata_from_transfer_and_bounds_the_wait() {
        let mut progress = |_| Ok(());
        let mut accept = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut progress);
        feedback.expect_source("https://www.youtube.com/watch?v=ABCDEFGHIJK", &mut accept);
        feedback
            .feed(
                OutputStream::Stderr,
                b"ERROR: Sign in to confirm you're not a bot\n",
            )
            .unwrap();
        let failure = || Error::business("tool_failed", "synthetic");
        assert_eq!(
            feedback.failure(failure()).code,
            "source_metadata_bot_challenge"
        );
        assert_eq!(
            feedback
                .failure(Error::business("cancelled", "paused"))
                .code,
            "cancelled"
        );
        feedback.probe.as_mut().unwrap().started -= Duration::from_secs(61);
        assert_eq!(
            feedback
                .feed(OutputStream::Heartbeat, &[])
                .unwrap_err()
                .code,
            "source_metadata_timeout"
        );
        feedback.probe.as_mut().unwrap().started = Instant::now();
        feedback
            .feed(
                OutputStream::Stdout,
                b"VP_SOURCE:{\"id\":\"ABCDEFGHIJK\"}\n",
            )
            .unwrap();
        assert_eq!(feedback.failure(failure()).code, "download_bot_challenge");
    }

    #[test]
    fn explicit_login_expiry_stops_before_public_fallback() {
        let mut output = |_| Ok(());
        let mut feedback = DownloadFeedback::new(&mut output);
        feedback
            .feed(
                OutputStream::Stderr,
                b"WARNING: [youtube] The provided YouTube account cookies are no ",
            )
            .unwrap();
        let error = feedback
            .feed(OutputStream::Stderr, b"longer valid. synthetic-private\n")
            .unwrap_err();
        assert_eq!(error.code, "download_cookie_invalid");
        assert!(!format!("{error:?}").contains("synthetic-private"));
    }

    #[test]
    fn source_access_failures_separate_region_login_challenge_and_invalid_cookies() {
        for (line, expected) in [
            (
                "ERROR This video is not available in your country. Try passing cookies.",
                "download_region_restricted",
            ),
            (
                "ERROR Sign in to confirm your age. Use --cookies.",
                "download_access_required",
            ),
            (
                "ERROR Sign in to confirm you're not a bot. Use --cookies-from-browser.",
                "download_bot_challenge",
            ),
            (
                "ERROR: A PO Token is required for this client",
                "download_origin_required",
            ),
            (
                "WARNING: Missing PO Token\nERROR: HTTP Error 403: Forbidden",
                "download_access_denied",
            ),
            (
                "ERROR: Sign in to confirm you're not a bot. Missing PO Token",
                "download_bot_challenge",
            ),
            (
                "ERROR cookies are no longer valid",
                "download_cookie_invalid",
            ),
            (
                "ERROR does not look like a Netscape format cookies file",
                "download_cookie_invalid",
            ),
            (
                "ERROR HTTP Error 403: Forbidden. Try cookies.",
                "download_access_denied",
            ),
        ] {
            let mut output = |_| Ok(());
            let mut feedback = DownloadFeedback::new(&mut output);
            feedback
                .feed(OutputStream::Stderr, line.as_bytes())
                .unwrap();
            assert_eq!(
                feedback
                    .failure(Error::business("tool_failed", "合成失败"))
                    .code,
                expected,
                "{line}"
            );
        }
    }
}
