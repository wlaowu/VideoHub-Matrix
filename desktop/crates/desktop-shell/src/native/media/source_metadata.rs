use super::*;
use videobuddy_youtube_core::publisher::source_url;

// --print emits one line per extracted item. Keep the extractor type in the
// projection so even a single-entry playlist object cannot pass as a video.
pub(super) const PROJECTION: &str = "%(.{id,title,description,thumbnail,tags,channel,channel_id,channel_url,uploader,uploader_id,uploader_url,_type})j";

pub(super) fn download_projection() -> String {
    format!("video:VP_SOURCE:{PROJECTION}")
}

pub(super) fn read(
    media: &NativeMedia,
    url: &str,
    options: &DownloadOptions,
    stop: &AtomicBool,
) -> Result<SourceMetadata> {
    let source = source_url(url)?;
    let mut arguments = media.arguments(options);
    let _login = super::super::download_login::attach(options, &source, &mut arguments)
        .map_err(metadata_failure)?;
    arguments.extend(
        [
            "--skip-download",
            "--print",
            PROJECTION,
            "--print",
            "playlist:{\"entries\":[]}",
            "--",
            &source,
        ]
        .into_iter()
        .map(OsString::from),
    );
    let bytes = read_output(
        ProcessRequest {
            program: media.yt_dlp.clone(),
            arguments,
            directory: media
                .yt_dlp
                .parent()
                .ok_or_else(|| Error::business("tool_missing", "原资料读取工具不可用。"))?
                .into(),
            timeout: Some(options.preflight_timeout.unwrap_or(Duration::from_secs(60))),
        },
        stop,
    )?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    parse(&value, &source)
}

fn read_output(request: ProcessRequest, stop: &AtomicBool) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    let mut ignore_progress = |_: DownloadProgress| Ok(());
    let mut feedback = download_feedback::DownloadFeedback::new(&mut ignore_progress);
    process::run_streams(request, stop, |stream, chunk| {
        if matches!(stream, process::OutputStream::Stderr) {
            return feedback.feed(stream, chunk);
        }
        if !matches!(stream, process::OutputStream::Stdout) {
            return Ok(());
        }
        if bytes.len() + chunk.len() > MAX_PROJECTED_RESULT {
            return Err(Error::business(
                "source_metadata_size",
                "原视频资料过大，读取已停止。",
            ));
        }
        bytes.extend_from_slice(chunk);
        Ok(())
    })
    .map_err(|error| metadata_failure(feedback.failure(error)))?;
    // A successful process can still end with an unterminated session warning.
    feedback.finish().map_err(metadata_failure)?;
    Ok(bytes)
}

pub(super) fn metadata_failure(mut error: Error) -> Error {
    let message = match error.code.as_str() {
        "download_origin_required" => {
            "读取原视频资料需要额外的播放凭证。请检查客户端更新或使用已授权的来源。"
        }
        "download_bot_challenge" => "读取原视频资料时来源服务要求人机验证，当前访问条件尚未通过。",
        "download_cookie_invalid" => {
            "下载登录不可用。请前往「应用设置」重新登录 Firefox、导入有效文件或切回匿名下载。"
        }
        "download_proxy_auth" => "代理要求身份验证，请核对网络与代理后重新读取。",
        "download_access_required" => "读取原视频资料需要登录。请核对来源访问条件后重新读取。",
        "download_connection_timeout" | "tool_timeout" => {
            "读取原视频资料连接超时。请检查系统网络与「应用设置」中的代理后重新读取。"
        }
        "download_connection_failed" | "download_dns_failed" => {
            "无法连接原视频资料来源。请检查网络、代理地址与端口后重新读取。"
        }
        "download_rate_limited" => "原视频资料来源限制了请求频率，请稍后重新读取。",
        "download_content_blocked" => "原视频因版权限制被屏蔽，请从资源库另选片源。",
        "download_region_restricted" => {
            "原视频限制了可访问地区，当前网络出口无法读取资料。请核对来源的可用地区及代理出口后重新读取。"
        }
        "download_access_denied" => {
            "原视频资料来源拒绝访问（403）。请核对视频访问条件和网络出口后重新读取。"
        }
        "download_source_unavailable" => {
            "原视频资料已不可用，可能已删除、设为私密或受地区限制。请核对来源。"
        }
        "download_certificate_failed" => {
            "读取原视频资料时证书校验失败。请检查网络、代理和系统时间后重试。"
        }
        "download_source_invalid" => "无法识别原视频资料链接，请核对来源地址。",
        "download_format_unavailable" => {
            "原视频资料未返回可用格式，请核对来源访问条件及下载器支持情况。"
        }
        "download_failed" => "原视频资料读取未完成。请核对来源访问条件与网络后重新读取。",
        "tool_output_limit" => "原视频资料工具返回的数据过大，读取已停止。请核对来源后重试。",
        _ => return error,
    };
    error.code = match error.code.as_str() {
        "tool_timeout" => "source_metadata_timeout".into(),
        "tool_output_limit" => "source_metadata_size".into(),
        code => code.replacen("download_", "source_metadata_", 1),
    };
    error.message = message.into();
    error
}

pub(super) fn invalid() -> Error {
    Error::business(
        "source_metadata_invalid",
        "原视频资料无法识别，请检查来源后重新读取。",
    )
}
fn string(value: &Value, key: &str) -> Result<Option<String>> {
    match value.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.clone())),
        _ => Err(invalid()),
    }
}
pub(super) fn parse(value: &Value, source: &str) -> Result<SourceMetadata> {
    if !value.is_object()
        || value.get("entries").is_some()
        || !matches!(value.get("_type"), None | Some(Value::Null)) && value["_type"] != "video"
    {
        return Err(invalid());
    }
    let tags = match value.get("tags") {
        None | Some(Value::Null) => None,
        Some(Value::Array(tags)) => Some(
            tags.iter()
                .map(|tag| tag.as_str().map(str::to_string).ok_or_else(invalid))
                .collect::<Result<Vec<_>>>()?,
        ),
        _ => return Err(invalid()),
    };
    let metadata = SourceMetadata {
        identity: Some(videobuddy_youtube_core::publisher::SourceIdentity {
            channel_id: string(value, "channel_id")?,
            uploader: string(value, "uploader")?,
            uploader_id: string(value, "uploader_id")?,
            uploader_url: string(value, "uploader_url")?,
        }),
        source_id: string(value, "id")?.ok_or_else(invalid)?,
        title: string(value, "title")?,
        description: string(value, "description")?,
        thumbnail: string(value, "thumbnail")?,
        tags,
        channel: string(value, "channel")?.or(string(value, "uploader")?),
        channel_url: string(value, "channel_url")?,
        fetched_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| Error::internal("source metadata clock", error))?
            .as_secs_f64(),
    };
    metadata.validate(source)?;
    Ok(metadata)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn screening_latency_native_stalled_local_proxy_obeys_preflight_deadline() {
        use std::net::TcpListener;
        // The local proxy accepts the TCP handshake but never answers CONNECT.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut options = DownloadOptions::from_settings(&Default::default());
        options.proxy = format!("http://{}", listener.local_addr().unwrap());
        options.preflight_timeout = Some(Duration::from_secs(4));
        let media = NativeMedia::open().unwrap();
        let started = Instant::now();
        let stop = AtomicBool::new(false);
        let result = std::thread::scope(|scope| {
            let probe = scope.spawn(|| {
                read(
                    &media,
                    "https://www.youtube.com/watch?v=T0000000000",
                    &options,
                    &stop,
                )
            });
            while !probe.is_finished() && started.elapsed() < Duration::from_secs(12) {
                std::thread::sleep(Duration::from_millis(50));
            }
            stop.store(true, std::sync::atomic::Ordering::SeqCst);
            probe.join().unwrap()
        });
        assert!(
            listener.accept().is_ok(),
            "the pinned tool did not reach the loopback proxy"
        );
        assert_eq!(result.unwrap_err().code, "source_metadata_timeout");
        assert!(started.elapsed() < Duration::from_secs(12));
    }

    #[test]
    #[ignore = "explicit read-only diagnosis of current automatic batch metadata; no AI or upload"]
    fn authorized_automatic_metadata_diagnosis() {
        let input: Value = serde_json::from_str(
            &std::env::var("VIDEO_PUBLISHER_METADATA_DIAG_INPUT")
                .expect("explicit diagnostic input"),
        )
        .expect("valid diagnostic input");
        let samples = input["samples"].as_array().expect("bounded samples");
        assert!(!samples.is_empty() && samples.len() <= 5);
        let media = NativeMedia::open().expect("verified native tools");
        let settings = videobuddy_youtube_core::publisher::ServiceSettings {
            proxy: input["proxy"].as_str().unwrap_or_default().into(),
            ffmpeg_path: input["ffmpeg_path"].as_str().unwrap_or_default().into(),
            ..Default::default()
        };
        let options = DownloadOptions::from_settings(&settings);
        let mut reports = Vec::new();
        for sample in samples {
            let started = std::time::Instant::now();
            let result = read(
                &media,
                sample["url"].as_str().expect("source URL"),
                &options,
                &AtomicBool::new(false),
            );
            let report = match result {
                Ok(_) => {
                    serde_json::json!({"ref":sample["ref"],"ok":true,"elapsed_ms":started.elapsed().as_millis()})
                }
                Err(error) => {
                    serde_json::json!({"ref":sample["ref"],"ok":false,"code":error.code,"message":error.message,"elapsed_ms":started.elapsed().as_millis()})
                }
            };
            reports.push(report);
        }
        let output = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../artifacts/automation-feedback-20261106/live-metadata-status.json");
        std::fs::write(output, serde_json::to_vec_pretty(&reports).unwrap()).unwrap();
        println!(
            "metadata diagnosis completed for {} samples; no AI, upload or workspace writes",
            reports.len()
        );
    }
    #[test]
    fn metadata_failures_preserve_categories_without_download_wording() {
        for (code, expected, message) in [
            (
                "download_origin_required",
                "source_metadata_origin_required",
                "播放凭证",
            ),
            ("tool_timeout", "source_metadata_timeout", "超时"),
            ("download_dns_failed", "source_metadata_dns_failed", "网络"),
            (
                "download_access_denied",
                "source_metadata_access_denied",
                "403",
            ),
            (
                "download_content_blocked",
                "source_metadata_content_blocked",
                "版权",
            ),
            (
                "download_region_restricted",
                "source_metadata_region_restricted",
                "地区",
            ),
            (
                "download_rate_limited",
                "source_metadata_rate_limited",
                "频率",
            ),
            ("tool_output_limit", "source_metadata_size", "数据过大"),
            ("download_failed", "source_metadata_failed", "访问条件"),
        ] {
            let error = metadata_failure(Error::business(code, "synthetic"));
            assert_eq!(error.code, expected);
            assert!(error.message.contains(message));
            assert!(!error.message.contains("已有文件"));
        }
        let cancelled = metadata_failure(Error::business("cancelled", "已取消"));
        assert_eq!(cancelled.code, "cancelled");
        assert_eq!(cancelled.message, "已取消");
    }
    #[test]
    fn download_login_recheck_final_expiry_warning_without_newline_is_not_metadata_success() {
        let result = read_output(
            ProcessRequest {
                program: crate::native::installation::node().unwrap(),
                arguments: ["-e", "process.stdout.write('{}'); process.stderr.write('WARNING: YouTube account cookies are no longer valid')"].into_iter().map(OsString::from).collect(),
                directory: std::env::temp_dir(),
                timeout: Some(Duration::from_secs(15)),
            },
            &AtomicBool::new(false),
        );
        assert_eq!(result.unwrap_err().code, "source_metadata_cookie_invalid");
    }

    #[test]
    fn metadata_failure_explains_access_requirement_and_keeps_stderr_private() {
        let error = read_output(
            ProcessRequest {
                program: PathBuf::from(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"),
                arguments: [
                    "-NoProfile", "-NonInteractive", "-Command",
                    "[Console]::Error.WriteLine('ERROR: Sign in to confirm you are not a bot. Authorization=synthetic-private-value'); exit 1",
                ].into_iter().map(OsString::from).collect(),
                directory: std::env::temp_dir(),
                timeout: Some(Duration::from_secs(15)),
            },
            &AtomicBool::new(false),
        ).unwrap_err();
        assert_eq!(error.code, "source_metadata_bot_challenge");
        assert!(error.message.contains("原视频资料"));
        assert!(error.message.contains("人机验证"));
        assert!(!format!("{error:?}").contains("synthetic-private-value"));
        assert!(!error.message.contains("已有文件"));
    }
    #[test]
    fn metadata_failure_recognizes_the_extractor_unavailable_message() {
        let mut no_progress = |_: DownloadProgress| Ok(());
        let mut feedback = download_feedback::DownloadFeedback::new(&mut no_progress);
        feedback
            .feed(
                process::OutputStream::Stderr,
                b"ERROR: [youtube] AAAAAAAAAAA: This video is not available\r\n",
            )
            .unwrap();
        let failure = metadata_failure(feedback.failure(Error::business("tool_failed", "")));
        assert_eq!(failure.code, "source_metadata_source_unavailable");
        assert!(failure.message.contains("原视频资料已不可用"));
    }
    #[test]
    fn metadata_failure_distinguishes_windows_bot_challenge_from_sign_in() {
        for (stderr, code) in [
            (
                &b"ERROR: Sign in to confirm you\xa1\xafre not a bot.\r\n"[..],
                "source_metadata_bot_challenge",
            ),
            (
                &b"ERROR: Sign in to confirm your age.\r\n"[..],
                "source_metadata_access_required",
            ),
        ] {
            let mut no_progress = |_: DownloadProgress| Ok(());
            let mut feedback = download_feedback::DownloadFeedback::new(&mut no_progress);
            feedback
                .feed(process::OutputStream::Stderr, stderr)
                .unwrap();
            let failure = metadata_failure(feedback.failure(Error::business("tool_failed", "")));
            assert_eq!(failure.code, code);
        }
    }
    #[test]
    fn retains_original_text_and_keywords_and_distinguishes_absent_values() {
        let source = "https://www.youtube.com/watch?v=ABCDEFGHIJK";
        let value = serde_json::json!({"id":"ABCDEFGHIJK","title":"原标题 #原话题","description":"剧情\n欢迎原频道 https://youtube.com/@old","thumbnail":"https://i.ytimg.com/vi/ABCDEFGHIJK/hqdefault.jpg","tags":["原关键词","two words"],"channel":"原频道","http_headers":{"Authorization":"synthetic-not-persisted"}});
        let parsed = parse(&value, source).unwrap();
        assert_eq!(
            parsed.description.as_ref(),
            value["description"].as_str().map(str::to_string).as_ref()
        );
        assert_eq!(parsed.tags.unwrap(), vec!["原关键词", "two words"]);
        assert!(
            !serde_json::to_string(&parse(&value, source).unwrap())
                .unwrap()
                .contains("Authorization")
        );
        let absent = parse(&serde_json::json!({"id":"ABCDEFGHIJK"}), source).unwrap();
        assert!(absent.description.is_none());
        let empty = parse(
            &serde_json::json!({"id":"ABCDEFGHIJK","description":""}),
            source,
        )
        .unwrap();
        assert_eq!(empty.description, Some(String::new()));
    }
    #[test]
    fn rejects_other_video_and_malformed_metadata() {
        let source = "https://www.youtube.com/watch?v=ABCDEFGHIJK";
        assert!(parse(&serde_json::json!({"id":"ZYXWVUTSRQP"}), source).is_err());
        assert!(parse(&serde_json::json!({"id":"ABCDEFGHIJK","tags":[42]}), source).is_err());
        assert!(
            parse(
                &serde_json::json!({"id":"ABCDEFGHIJK","entries":[]}),
                source
            )
            .is_err()
        );
    }
}
