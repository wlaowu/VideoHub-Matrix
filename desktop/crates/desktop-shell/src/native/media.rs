use super::{
    images,
    process::{self, ProcessRequest},
};
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::{
    DownloadOptions, DownloadProgress, DownloadedVideo, Error, ImageKind, MediaTools, Result,
    SourceMetadata,
};

const DOWNLOAD_PROJECTION: &str = "after_move:VP_RESULT:%(.{id,filepath,title,description,thumbnail,tags,channel,channel_id,channel_url,uploader,uploader_id,uploader_url,width,height,duration})j";
// 1,000 tags of 1,000 scalars each can grow to 6 MiB when JSON escapes control
// characters. Leave room for the bounded text, URLs, keys and Windows path.
const MAX_PROJECTED_RESULT: usize = 7 * 1024 * 1024;
mod download_feedback;
mod preview;
mod resource_cover;
mod source_metadata;
mod storage;

#[derive(Deserialize)]
struct Tool {
    file: String,
    sha256: String,
}
#[derive(Deserialize)]
struct Manifest {
    #[serde(rename = "ytDlp")]
    yt_dlp: Tool,
    ffmpeg: Tool,
}
pub(crate) struct NativeMedia {
    yt_dlp: PathBuf,
    ffmpeg: PathBuf,
    node: PathBuf,
    previews: preview::PreviewCache,
}
impl NativeMedia {
    pub(crate) fn open() -> Result<Self> {
        let root = super::installation::resources()?.join("tools");
        let manifest: Manifest = serde_json::from_slice(&fs::read(root.join("manifest.json"))?)?;
        let checked = |tool: Tool| -> Result<PathBuf> {
            let path = root.join("cache").join(&tool.file);
            if format!("{:x}", Sha256::digest(fs::read(&path)?)) != tool.sha256 {
                return Err(Error::business(
                    "tool_digest_invalid",
                    "第三方工具校验未通过，请重新准备开发依赖。",
                ));
            }
            Ok(path.canonicalize()?)
        };
        Ok(Self {
            previews: preview::PreviewCache::default(),
            yt_dlp: checked(manifest.yt_dlp)?,
            ffmpeg: checked(manifest.ffmpeg)?,
            node: super::installation::node().map_err(|_| {
                Error::business(
                    "node_runtime_missing",
                    "下载器运行依赖缺失或校验失败，请修复安装；开发环境请核对 Node。",
                )
            })?,
        })
    }
    fn ffmpeg(&self, options: &DownloadOptions) -> PathBuf {
        if Path::new(&options.ffmpeg_path).is_file() {
            PathBuf::from(&options.ffmpeg_path)
        } else {
            if cfg!(debug_assertions) {
                find_program("ffmpeg.exe").unwrap_or_else(|| self.ffmpeg.clone())
            } else {
                self.ffmpeg.clone()
            }
        }
    }
    // The manifest hash has already been checked on open. Only a numeric
    // release label from its filename may leave the native adapter.
    fn source_call(
        &self,
        options: &DownloadOptions,
        mode: &'static str,
        retry: u32,
    ) -> crate::diagnostics::Event {
        let version = self.downloader_version();
        let hint = if options.proxy.is_empty() {
            self.inherited_network_hint()
        } else {
            "应用代理"
        };
        let mut event = crate::diagnostics::Event::new("publisher", "source_call");
        event.data = serde_json::json!({
            "app_version":env!("CARGO_PKG_VERSION"),"downloader_version":version,
            "mode":mode, "network_hint":hint, "stall_retry":retry
        });
        event
    }
    fn arguments(&self, options: &DownloadOptions) -> Vec<OsString> {
        let mut arguments: Vec<OsString> = [
            "--ignore-config".into(),
            "--no-plugin-dirs".into(),
            "--no-cache-dir".into(),
            "--no-warnings".into(),
            "--socket-timeout".into(),
            options.socket_timeout.to_string().into(),
            "--retries".into(),
            options.retries.to_string().into(),
            "--fragment-retries".into(),
            options.fragment_retries.to_string().into(),
            "--no-playlist".into(),
            "--windows-filenames".into(),
            "--ffmpeg-location".into(),
            self.ffmpeg(options).into_os_string(),
            "--no-js-runtimes".into(),
            "--js-runtimes".into(),
            format!("node:{}", self.node.to_string_lossy()).into(),
        ]
        .into();
        // Match the source application's unset proxy: inherit system/environment defaults.
        // An explicit empty --proxy argument would instead force a direct connection.
        if !options.proxy.is_empty() {
            arguments.extend(["--proxy".into(), options.proxy.clone().into()]);
        }
        arguments
    }
}
fn find_program(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|p| p.join(name))
            .find(|p| p.is_file())
    })
}
fn save_bytes(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new_in(
        path.parent()
            .ok_or_else(|| Error::business("image_path_invalid", "图片保存位置无效。"))?,
    )?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)
        .map_err(|e| Error::internal("image replace", e.error))?;
    Ok(())
}

impl MediaTools for NativeMedia {
    fn downloader_version(&self) -> &str {
        self.yt_dlp
            .file_stem()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_prefix("yt-dlp-"))
            .filter(|s| {
                !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit() || b == b'.')
            })
            .unwrap_or("unknown")
    }
    fn inherited_network_hint(&self) -> &'static str {
        if ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
            .iter()
            .any(|key| std::env::var_os(key).is_some_and(|value| !value.is_empty()))
        {
            "沿用系统网络，检测到环境代理配置。"
        } else if super::google::has_static_system_proxy() {
            "沿用系统网络，检测到系统代理配置。"
        } else {
            "沿用系统网络，未检测到常规代理配置。"
        }
    }

    fn check_storage(&self, folder: &Path, minimum: u64) -> Result<()> {
        storage::check(folder, minimum)
    }
    fn source_metadata(
        &self,
        url: &str,
        options: &DownloadOptions,
        stop: &AtomicBool,
    ) -> Result<videobuddy_youtube_core::publisher::SourceMetadata> {
        crate::diagnostics::emit(self.source_call(options, "metadata", 0));
        source_metadata::read(self, url, options, stop)
    }
    fn validate_local_video(&self, path: &Path, stop: &AtomicBool) -> Result<()> {
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(1);
        }
        let file = options.open(path).map_err(|_| {
            Error::business(
                "video_not_ready",
                "视频正在复制或被其他程序占用，请完成后重试。",
            )
        })?;
        if file.metadata()?.len() == 0 {
            return Err(Error::business(
                "video_not_ready",
                "视频文件为空，请等待复制完成。",
            ));
        }
        process::run(
            ProcessRequest {
                program: self.ffmpeg.clone(),
                arguments: vec![
                    "-nostdin".into(),
                    "-v".into(),
                    "error".into(),
                    "-protocol_whitelist".into(),
                    "file,pipe".into(),
                    "-format_whitelist".into(),
                    "mov,matroska,webm,flv".into(),
                    "-i".into(),
                    path.as_os_str().to_owned(),
                    "-map".into(),
                    "0:v:0".into(),
                    "-frames:v".into(),
                    "1".into(),
                    "-f".into(),
                    "null".into(),
                    "-".into(),
                ],
                directory: self
                    .ffmpeg
                    .parent()
                    .ok_or_else(|| Error::business("tool_missing", "视频检测工具不可用。"))?
                    .to_path_buf(),
                timeout: Some(Duration::from_secs(10)),
            },
            stop,
            |_| Ok(()),
        )
        .map_err(|error| {
            if error.code != "tool_failed" {
                return error;
            }
            Error::business(
                "video_not_ready",
                "视频暂时无法读取，请等待复制完成或检查格式。",
            )
        })?;
        Ok(())
    }
    fn download_cover(
        &self,
        url: &str,
        folder: &Path,
        options: &DownloadOptions,
        stop: &AtomicBool,
    ) -> Result<PathBuf> {
        resource_cover::download(self, url, folder, options, stop)
    }
    fn scan(&self, url: &str, options: &DownloadOptions, stop: &AtomicBool) -> Result<Value> {
        let mut args = self.arguments(options);
        args.extend(
            [
                "--flat-playlist",
                "--skip-download",
                "--yes-playlist",
                "--playlist-end",
                "300",
                "--dump-single-json",
                "--",
                url,
            ]
            .into_iter()
            .map(OsString::from),
        );
        let mut bytes = Vec::new();
        process::run(
            ProcessRequest {
                program: self.yt_dlp.clone(),
                arguments: args,
                directory: std::env::temp_dir(),
                timeout: None,
            },
            stop,
            |chunk| {
                bytes.extend_from_slice(chunk);
                Ok(())
            },
        )?;
        serde_json::from_slice(&bytes).map_err(|_| {
            Error::business("scan_invalid", "频道列表格式无效，请检查网络或代理后重试。")
        })
    }
    fn download(
        &self,
        url: &str,
        folder: &Path,
        options: &DownloadOptions,
        stop: &AtomicBool,
        mut on_source: Option<&mut dyn FnMut(SourceMetadata) -> Result<()>>,
        progress: &mut dyn FnMut(DownloadProgress) -> Result<()>,
    ) -> Result<DownloadedVideo> {
        // Pre-existing final files have no new ownership proof. They can be reused
        // by the downloader while retaining their previous cleanup eligibility.
        let existing = fs::read_dir(folder)?
            .map(|entry| entry.and_then(|entry| entry.path().canonicalize()))
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let mut args = self.arguments(options);
        let _login = super::download_login::attach(options, url, &mut args).map_err(|error| {
            if on_source.is_some() {
                source_metadata::metadata_failure(error)
            } else {
                error
            }
        })?;
        if on_source.is_some() {
            args.extend([
                "--print".into(),
                source_metadata::download_projection().into(),
            ]);
        }
        args.extend([
            "--no-quiet".into(),
            OsString::from("--format"),
            options.format.clone().into(),
            "--format-sort".into(),
            options.format_sort.clone().into(),
            "--merge-output-format".into(),
            "mp4".into(),
            "--output".into(),
            folder.join("video.%(ext)s").into_os_string(),
            "--newline".into(),
            "--progress".into(),
            "--progress-template".into(),
            "download:VP_PROGRESS:%(progress)j".into(),
            "--progress-template".into(),
            "postprocess:VP_POSTPROCESS:%(progress)j".into(),
            "--print".into(),
            DOWNLOAD_PROJECTION.into(),
            "--no-simulate".into(),
            "--".into(),
            url.into(),
        ]);
        let mode = if on_source.is_some() {
            "combined"
        } else {
            "download"
        };
        let mut recoveries = 0;
        let info = loop {
            let mut feedback = download_feedback::DownloadFeedback::new(progress);
            if let Some(report) = on_source.as_deref_mut() {
                feedback.expect_source(url, report);
            }
            feedback.set_recoveries(recoveries);
            feedback.start()?;
            crate::diagnostics::emit(self.source_call(options, mode, recoveries));
            let mut storage_checked = Instant::now();
            let result = process::run_streams(
                ProcessRequest {
                    program: self.yt_dlp.clone(),
                    arguments: args.clone(),
                    directory: folder.to_path_buf(),
                    timeout: None,
                },
                stop,
                |stream, chunk| {
                    if storage_checked.elapsed() >= Duration::from_secs(1) {
                        storage::check(folder, 128 * 1024 * 1024)?;
                        storage_checked = Instant::now();
                    }
                    feedback.feed(stream, chunk)
                },
            );
            if let Err(error) = result {
                let mut error = feedback.failure(error);
                drop(feedback);
                if error.code != "download_stalled" {
                    return Err(error);
                }
                if recoveries >= 2 {
                    error.message = "下载连续 3 分钟没有数据增长，已尝试 2 次停滞恢复。原文件和分段已保留，请检查网络后继续原任务。".into();
                    return Err(error);
                }
                recoveries += 1;
                let mut event = crate::diagnostics::Event::new("publisher", "task_retry");
                event.warning = true;
                event.data = serde_json::json!({ "stage": "download", "attempt": recoveries });
                event.failure(&error.code, error.diagnostic);
                crate::diagnostics::emit(event);
                // The owned child and pipe readers have exited before restarting the same
                // output path. yt-dlp verifies and reuses its original .part/fragment files.
                progress(DownloadProgress {
                    percent: 0.0,
                    known: false,
                    message: format!("下载停滞，正在核对原分段并恢复（{recoveries}/2）。"),
                    checkpoint: true,
                    metrics: Some(videobuddy_youtube_core::publisher::TransferMetrics {
                        retry: recoveries,
                        ..Default::default()
                    }),
                })?;
                continue;
            }
            break feedback.finish()?.ok_or_else(|| {
                Error::business(
                    "download_incomplete",
                    "未找到完整的视频文件；分段文件已保留，可继续下载。",
                )
            })?;
        };
        let metadata = source_metadata::parse(&info, url)?;
        let folder_path = folder.canonicalize()?;
        let path_error =
            || Error::business("download_path_invalid", "下载结果不属于本次任务目录。");
        let complete = |path: &Path| {
            path.file_stem().is_some_and(|stem| stem == "video")
                && path
                    .extension()
                    .and_then(|extension| extension.to_str())
                    .is_some_and(|extension| {
                        ["mp4", "mkv", "webm", "flv"]
                            .iter()
                            .any(|supported| extension.eq_ignore_ascii_case(supported))
                    })
                && path.is_file()
        };
        let incomplete = || {
            Error::business(
                "download_incomplete",
                "未找到完整的视频文件；分段文件已保留，可继续下载。",
            )
        };
        let video = if let Some(path) = info["filepath"].as_str() {
            let path = PathBuf::from(path);
            if !path.is_absolute()
                || path.file_stem().is_none_or(|stem| stem != "video")
                || path
                    .parent()
                    .and_then(|parent| parent.canonicalize().ok())
                    .as_ref()
                    != Some(&folder_path)
            {
                return Err(path_error());
            }
            if !complete(&path) {
                return Err(incomplete());
            }
            path
        } else {
            // Older tool output may omit filepath. A single complete file in the
            // reserved namespace can still be matched without guessing between files.
            let mut files = fs::read_dir(folder)?.filter_map(|entry| match entry {
                Ok(entry) if complete(&entry.path()) => Some(Ok(entry.path())),
                Ok(_) => None,
                Err(error) => Some(Err(error)),
            });
            let path = files.next().transpose()?.ok_or_else(incomplete)?;
            if files.next().transpose()?.is_some() {
                return Err(Error::business(
                    "download_response_invalid",
                    "下载结果缺少唯一成品位置，请继续原任务。",
                ));
            }
            path
        };
        let canonical_video = video.canonicalize()?;
        if canonical_video.parent() != Some(folder_path.as_path())
            || video.symlink_metadata()?.is_symlink()
        {
            return Err(path_error());
        }
        Ok(DownloadedVideo {
            source_metadata: Some(metadata),
            created_by_download: !existing.contains(&canonical_video),
            path: video,
            title: info["title"].as_str().unwrap_or("").into(),
            description: info["description"]
                .as_str()
                .unwrap_or("")
                .chars()
                .take(18000)
                .collect(),
            width: info["width"].as_u64().and_then(|n| n.try_into().ok()),
            height: info["height"].as_u64().and_then(|n| n.try_into().ok()),
            duration: info["duration"].as_f64(),
        })
    }
    fn reference(
        &self,
        video: &Path,
        output: &Path,
        options: &DownloadOptions,
        stop: &AtomicBool,
    ) -> Result<()> {
        let directory = output.parent().unwrap_or(Path::new("."));
        for position in ["5", "0"] {
            let frame = tempfile::Builder::new()
                .suffix(".jpg")
                .tempfile_in(directory)?
                .into_temp_path();
            let result = process::run(
                ProcessRequest {
                    program: self.ffmpeg(options),
                    arguments: vec![
                        "-hide_banner".into(),
                        "-loglevel".into(),
                        "error".into(),
                        "-nostdin".into(),
                        "-y".into(),
                        "-ss".into(),
                        position.into(),
                        "-protocol_whitelist".into(),
                        "file,pipe".into(),
                        "-i".into(),
                        video.as_os_str().to_owned(),
                        "-map".into(),
                        "0:V:0".into(),
                        "-frames:v".into(),
                        "1".into(),
                        "-vf".into(),
                        "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2"
                            .into(),
                        frame.as_os_str().to_owned(),
                    ],
                    directory: directory.to_path_buf(),
                    timeout: Some(Duration::from_secs(45)),
                },
                stop,
                |_| Ok(()),
            );
            // Some FFmpeg versions return an error instead of an empty output past EOF.
            if position == "5"
                && result
                    .as_ref()
                    .is_err_and(|error| error.code == "tool_failed")
            {
                continue;
            }
            result.map_err(|error| match error.code.as_str() {
                "tool_timeout" => Error::business(
                    "step_timeout",
                    "当前步骤等待超时，已保留完成的素材。请检查网络或服务后继续。",
                ),
                "tool_failed" => frame_unavailable(),
                _ => error,
            })?;
            if fs::metadata(&frame)?.len() != 0 {
                frame.persist(output).map_err(|error| error.error)?;
                return Ok(());
            }
        }
        Err(frame_unavailable())
    }
    fn import_image(&self, input: &Path, output: &Path, kind: ImageKind) -> Result<()> {
        let bounds = match kind {
            ImageKind::Cover => (1920, 1080),
            ImageKind::Reference => (1536, 1536),
        };
        save_bytes(
            output,
            &images::thumbnail_jpeg(&fs::read(input)?, bounds, 88, true)?,
        )
    }
    fn preview(&self, input: &Path) -> Result<String> {
        self.previews.read(input)
    }
    fn preview_original(
        &self,
        input: &Path,
    ) -> Result<videobuddy_youtube_core::publisher::OriginalPreview> {
        preview::original(input)
    }
    fn ai_reference(&self, input: &Path) -> Result<Vec<u8>> {
        images::thumbnail_jpeg(&fs::read(input)?, (1536, 1536), 88, false)
    }
    fn save_badged_cover(
        &self,
        raw: &[u8],
        badge: Option<videobuddy_youtube_core::publisher::CoverBadge>,
        cover_version: u32,
        layout: &str,
        folder: &Path,
    ) -> Result<PathBuf> {
        let encoded = images::compose_cover(raw, badge, cover_version, layout)?;
        let output = folder.join("cover.jpg");
        save_bytes(&output, &encoded)?;
        Ok(output)
    }
    fn save_cover(&self, raw: &[u8], folder: &Path) -> Result<PathBuf> {
        save_bytes(&folder.join("cover-original.png"), raw)?;
        let output = folder.join("cover.jpg");
        save_bytes(&output, &images::cover_jpeg(raw)?)?;
        Ok(output)
    }
    fn save_branding(
        &self,
        raw: &[u8],
        folder: &Path,
        asset: videobuddy_youtube_core::publisher::BrandingImage,
    ) -> Result<PathBuf> {
        let output = folder.join(format!("{}.jpg", asset.name()));
        save_bytes(&output, &images::branding_jpeg(raw, asset)?)?;
        Ok(output)
    }
}

fn frame_unavailable() -> Error {
    Error::business(
        "reference_failed",
        "无法从该视频取得有效画面，请手动选择图片。",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_video_probe_reads_real_media_and_rejects_incomplete_or_locked_files() {
        let directory = tempfile::tempdir().unwrap();
        let media = NativeMedia::open().unwrap();
        let path = directory.path().join("local.mp4");
        let stop = AtomicBool::new(false);
        process::run(
            ProcessRequest {
                program: media.ffmpeg.clone(),
                arguments: vec![
                    "-nostdin".into(),
                    "-v".into(),
                    "error".into(),
                    "-f".into(),
                    "lavfi".into(),
                    "-i".into(),
                    "color=c=blue:s=64x64:d=0.2".into(),
                    "-c:v".into(),
                    "mpeg4".into(),
                    path.as_os_str().to_owned(),
                ],
                directory: directory.path().to_path_buf(),
                timeout: Some(Duration::from_secs(10)),
            },
            &stop,
            |_| Ok(()),
        )
        .unwrap();
        media.validate_local_video(&path, &stop).unwrap();
        assert_eq!(
            media
                .validate_local_video(&path, &AtomicBool::new(true))
                .unwrap_err()
                .code,
            "cancelled"
        );
        let partial = directory.path().join("partial.mp4");
        fs::write(&partial, b"incomplete").unwrap();
        assert_eq!(
            media
                .validate_local_video(&partial, &stop)
                .unwrap_err()
                .code,
            "video_not_ready"
        );
        let playlist = directory.path().join("playlist.mp4");
        fs::write(&playlist, b"ffconcat version 1.0\nfile 'local.mp4'\n").unwrap();
        assert_eq!(
            media
                .validate_local_video(&playlist, &stop)
                .unwrap_err()
                .code,
            "video_not_ready"
        );
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let writer = fs::OpenOptions::new()
                .write(true)
                .share_mode(1)
                .open(&path)
                .unwrap();
            assert_eq!(
                media.validate_local_video(&path, &stop).unwrap_err().code,
                "video_not_ready"
            );
            drop(writer);
            media.validate_local_video(&path, &stop).unwrap();
        }
    }

    #[test]
    fn repeated_preview_reuses_local_image_processing() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("cover.jpg");
        let image = image::RgbImage::from_fn(1920, 1080, |x, y| {
            image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x + y) % 239) as u8])
        });
        fs::write(&source, images::jpeg(&image, 90, false).unwrap()).unwrap();
        let media = NativeMedia::open().unwrap();
        let started = std::time::Instant::now();
        let first = media.preview(&source).unwrap();
        let first_elapsed = started.elapsed();
        let repeated = std::time::Instant::now();
        for _ in 0..3 {
            assert_eq!(media.preview(&source).unwrap(), first);
        }
        let repeated_elapsed = repeated.elapsed();
        eprintln!(
            "preview baseline: first_ms={:.3}, repeated_three_ms={:.3}, data_url_bytes={}",
            first_elapsed.as_secs_f64() * 1000.0,
            repeated_elapsed.as_secs_f64() * 1000.0,
            first.len()
        );
        assert!(
            repeated_elapsed < first_elapsed.mul_f64(1.5),
            "Repeated local previews should reuse completed image processing"
        );
    }
    #[test]
    fn migration_feedback_preserves_system_proxy_when_unset() {
        let tools = NativeMedia::open().unwrap();
        let mut options = DownloadOptions::from_settings(&Default::default());
        assert!(!tools.arguments(&options).iter().any(|arg| arg == "--proxy"));
        options.proxy = "http://127.0.0.1:7891".into();
        options.login_workspace = Some("synthetic-owner".into());
        let args = tools.arguments(&options);
        // These arguments are shared with anonymous channel scanning.
        assert!(
            !args
                .iter()
                .any(|arg| arg == "--cookies" || arg == "--cookies-from-browser")
        );
        let position = args.iter().position(|arg| arg == "--proxy").unwrap();
        assert_eq!(args[position + 1], "http://127.0.0.1:7891");
        let event = tools.source_call(&options, "combined", 0);
        assert_eq!(event.data["mode"], "combined");
        assert_eq!(event.data["network_hint"], "应用代理");
        assert!(!event.data.to_string().contains("7891"));
        let manifest: Value = serde_json::from_slice(
            &fs::read(
                super::super::installation::resources()
                    .unwrap()
                    .join("tools/manifest.json"),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(
            event.data["downloader_version"],
            manifest["ytDlp"]["version"]
        );
    }

    #[test]
    fn migration_feedback_reports_real_downloader_connection_timeout() {
        use std::{io::ErrorKind, net::TcpListener, sync::Arc, thread};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let finished = Arc::new(AtomicBool::new(false));
        let worker_stop = finished.clone();
        let server = thread::spawn(move || {
            let mut connections = Vec::new();
            while !worker_stop.load(std::sync::atomic::Ordering::SeqCst) {
                match listener.accept() {
                    Ok((connection, _)) => connections.push(connection),
                    Err(error) if error.kind() == ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(error) => panic!("synthetic server: {error}"),
                }
            }
        });
        let tools = NativeMedia::open().unwrap();
        let mut options = DownloadOptions::from_settings(&Default::default());
        options.socket_timeout = 1;
        options.retries = 0;
        // Keep the stalled request entirely on loopback, independent of Windows proxy settings.
        options.proxy = format!("http://{address}");
        let folder = tempfile::tempdir().unwrap();
        let result = tools.download(
            &format!("http://{address}/synthetic.html"),
            folder.path(),
            &options,
            &AtomicBool::new(false),
            None,
            &mut |_| Ok(()),
        );
        finished.store(true, std::sync::atomic::Ordering::SeqCst);
        server.join().unwrap();
        let error = result.err().expect("stalled source must fail");
        assert_eq!(error.code, "download_connection_timeout");
        assert!(error.message.contains("超时"));
        assert!(!error.message.contains(&address.to_string()));
        assert!(folder.path().read_dir().unwrap().next().is_none());
    }
    #[test]
    fn pinned_downloader_prefers_original_1080_short_side_without_network() {
        let tools = NativeMedia::open().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let options = DownloadOptions::from_settings(&Default::default());
        let simulate = |formats: Vec<Value>| {
            let input = folder.path().join("synthetic.info.json");
            fs::write(
                &input,
                serde_json::to_vec(
                    &serde_json::json!({"id":"quality-test","title":"quality","formats":formats}),
                )
                .unwrap(),
            )
            .unwrap();
            let mut args = tools.arguments(&options);
            args.extend([
                "--format".into(),
                options.format.clone().into(),
                "--format-sort".into(),
                options.format_sort.clone().into(),
                "--simulate".into(),
                "--dump-single-json".into(),
                "--load-info-json".into(),
                input.into_os_string(),
            ]);
            let mut raw = Vec::new();
            process::run(
                ProcessRequest {
                    program: tools.yt_dlp.clone(),
                    arguments: args,
                    directory: folder.path().into(),
                    timeout: Some(Duration::from_secs(30)),
                },
                &AtomicBool::new(false),
                |chunk| {
                    raw.extend_from_slice(chunk);
                    Ok(())
                },
            )
            .unwrap();
            serde_json::from_slice::<Value>(&raw).unwrap()
        };
        for (dimensions, expected) in [
            (vec![(1280, 720), (1920, 1080), (3840, 2160)], (1920, 1080)),
            (vec![(720, 1280), (1080, 1920), (2160, 3840)], (1080, 1920)),
            (vec![(480, 854), (720, 1280)], (720, 1280)),
        ] {
            let formats = dimensions.into_iter().enumerate().map(|(i,(width,height))|serde_json::json!({"format_id":i.to_string(),"url":format!("https://media.example.test/{i}"),"ext":"mp4","vcodec":"avc1","acodec":"mp4a","width":width,"height":height})).collect();
            let result = simulate(formats);
            assert_eq!(
                (
                    result["width"].as_u64().unwrap(),
                    result["height"].as_u64().unwrap()
                ),
                expected
            );
        }

        let audio = |id: &str, language: &str, preference: i32, bitrate: u32| {
            serde_json::json!({
                "format_id": id, "url": format!("https://media.example.test/{id}"),
                "ext": "m4a", "vcodec": "none", "acodec": "mp4a.40.2",
                "language": language, "language_preference": preference, "abr": bitrate,
            })
        };
        let result = simulate(vec![
            serde_json::json!({
                "format_id": "hls", "url": "https://media.example.test/playlist.m3u8",
                "protocol": "m3u8_native", "ext": "webm", "vcodec": "vp9", "acodec": "none",
                "width": 1920, "height": 1080, "preference": 0,
            }),
            serde_json::json!({
                "format_id": "direct", "url": "https://media.example.test/direct.mp4",
                "protocol": "https", "ext": "mp4", "vcodec": "avc1.640028", "acodec": "none",
                "width": 1920, "height": 1080, "preference": -10,
            }),
            audio("original", "en", 10, 128),
            audio("dub", "es", -1, 160),
        ]);
        let video = &result["requested_formats"][0];
        let audio = &result["requested_formats"][1];
        assert_eq!(video["format_id"], "hls");
        assert_eq!(video["preference"], 0);
        assert_eq!(result["height"], 1080);
        assert_eq!(audio["format_id"], "original");
        assert_eq!(audio["language_preference"], 10);
        assert_eq!(options.format_sort, "res:1080");
        assert!(!folder.path().join("video.mp4").exists());
    }

    #[test]
    fn pinned_downloader_projects_after_move_and_preflight_with_windows_spaced_paths() {
        let tools = NativeMedia::open().unwrap();
        let folder = tempfile::Builder::new()
            .prefix("synthetic projection ")
            .tempdir()
            .unwrap();
        let video = folder.path().join("video.mp4");
        fs::write(&video, b"synthetic existing after_move output").unwrap();
        let input = folder.path().join("synthetic saved.info.json");
        let subtitles = (0..160).map(|index| (format!("lang-{index}"), vec![
            serde_json::json!({"ext":"vtt","url": format!("https://media.example.test/{}", "x".repeat(20000))}),
        ])).collect::<std::collections::BTreeMap<_, _>>();
        fs::write(&input, serde_json::to_vec(&serde_json::json!({
            "id":"ABCDEFGHIJK", "title":"Metadata projection", "description":"原始说明",
            "url":"https://media.example.test/video.mp4", "ext":"mp4", "vcodec":"avc1", "acodec":"mp4a",
            "width":1920, "height":1080, "duration":90, "subtitles":subtitles,
        })).unwrap()).unwrap();
        let run = |arguments: &[&str]| {
            let mut args = tools.arguments(&DownloadOptions::from_settings(&Default::default()));
            args.extend(arguments.iter().map(OsString::from));
            args.extend([
                "--output".into(),
                folder.path().join("video.%(ext)s").into_os_string(),
                "--load-info-json".into(),
                input.clone().into_os_string(),
            ]);
            let mut bytes = Vec::new();
            process::run(
                ProcessRequest {
                    program: tools.yt_dlp.clone(),
                    arguments: args,
                    directory: folder.path().into(),
                    timeout: Some(Duration::from_secs(30)),
                },
                &AtomicBool::new(false),
                |chunk| {
                    bytes.extend_from_slice(chunk);
                    Ok(())
                },
            )
            .unwrap();
            bytes
        };
        let full = run(&["--simulate", "--dump-single-json"]);
        let preflight = run(&["--skip-download", "--print", source_metadata::PROJECTION]);
        let projected = run(&[
            "--no-simulate",
            "--print",
            &source_metadata::download_projection(),
            "--print",
            DOWNLOAD_PROJECTION,
        ]);
        assert!(full.len() > 2 * 1024 * 1024);
        assert!(preflight.len() < 1024 && projected.len() < 1024);
        let mut output = |_| Ok(());
        let mut feedback = download_feedback::DownloadFeedback::new(&mut output);
        let source = "https://www.youtube.com/watch?v=ABCDEFGHIJK";
        let mut received = Vec::new();
        let mut report = |metadata| {
            received.push(metadata);
            Ok(())
        };
        feedback.expect_source(source, &mut report);
        for packet in projected.chunks(3) {
            feedback
                .feed(process::OutputStream::Stdout, packet)
                .unwrap();
        }
        let final_info = feedback.finish().unwrap().unwrap();
        assert_eq!(
            Path::new(final_info["filepath"].as_str().unwrap())
                .canonicalize()
                .unwrap(),
            video.canonicalize().unwrap()
        );
        assert!(final_info.get("subtitles").is_none() && final_info.get("thumbnail").is_none());
        assert_eq!(received.len(), 1);
        let mut before =
            source_metadata::parse(&serde_json::from_slice(&preflight).unwrap(), source).unwrap();
        let mut after = source_metadata::parse(&final_info, source).unwrap();
        before.fetched_at = 0.0;
        after.fetched_at = 0.0;
        assert_eq!(before, after);
        received[0].fetched_at = 0.0;
        assert_eq!(before, received[0]);
        eprintln!(
            "fixed yt-dlp fixture: full={} preflight={} after_move={} bytes",
            full.len(),
            preflight.len(),
            projected.len()
        );
    }
    #[test]
    fn short_video_reference_keeps_imported_image_and_original_guidance() {
        let tools = NativeMedia::open().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let video = folder.path().join("short.mp4");
        let options = DownloadOptions::from_settings(&Default::default());
        process::run(
            ProcessRequest {
                program: tools.ffmpeg(&options),
                arguments: [
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=green:s=320x180:r=10",
                    "-t",
                    "1",
                    "-c:v",
                    "libx264",
                ]
                .into_iter()
                .map(OsString::from)
                .chain([video.clone().into_os_string()])
                .collect(),
                directory: folder.path().into(),
                timeout: Some(Duration::from_secs(30)),
            },
            &AtomicBool::new(false),
            |_| Ok(()),
        )
        .unwrap();
        let imported = folder.path().join("reference-imported.jpg");
        image::RgbImage::from_pixel(17, 13, image::Rgb([10, 20, 30]))
            .save(&imported)
            .unwrap();
        let original = fs::read(&imported).unwrap();
        let output = folder.path().join("reference.jpg");
        tools
            .reference(&video, &output, &options, &AtomicBool::new(false))
            .unwrap();
        assert!(image::open(&output).unwrap().width() > 0);
        let invalid = folder.path().join("invalid.mp4");
        fs::write(&invalid, b"invalid video").unwrap();
        let missing_frame = folder.path().join("missing-frame.jpg");
        let failure = tools
            .reference(&invalid, &missing_frame, &options, &AtomicBool::new(false))
            .unwrap_err();
        assert_eq!(failure.code, "reference_failed");
        assert_eq!(
            failure.message,
            "无法从该视频取得有效画面，请手动选择图片。"
        );
        assert!(!missing_frame.exists());
        assert_eq!(fs::read(&imported).unwrap(), original);
        assert_eq!(
            tools
                .reference(&video, &output, &options, &AtomicBool::new(true))
                .unwrap_err()
                .code,
            "cancelled"
        );
    }
    #[test]
    fn actual_ffmpeg_reference_and_image_import_remain_bounded() {
        let tools = NativeMedia::open().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let video = folder.path().join("synthetic.mp4");
        let options = DownloadOptions::from_settings(&Default::default());
        process::run(
            ProcessRequest {
                program: tools.ffmpeg(&options),
                arguments: vec![
                    "-hide_banner".into(),
                    "-loglevel".into(),
                    "error".into(),
                    "-f".into(),
                    "lavfi".into(),
                    "-i".into(),
                    "color=c=blue:s=320x180:r=1".into(),
                    "-t".into(),
                    "2".into(),
                    "-c:v".into(),
                    "libx264".into(),
                    video.clone().into_os_string(),
                ],
                directory: folder.path().into(),
                timeout: Some(Duration::from_secs(30)),
            },
            &AtomicBool::new(false),
            |_| Ok(()),
        )
        .unwrap();
        let reference = folder.path().join("reference.jpg");
        tools
            .reference(&video, &reference, &options, &AtomicBool::new(false))
            .unwrap();
        let frame = image::open(&reference).unwrap();
        assert_eq!((frame.width(), frame.height()), (1280, 720));
        let portrait = folder.path().join("portrait.png");
        image::RgbImage::from_pixel(1200, 2400, image::Rgb([10, 20, 30]))
            .save(&portrait)
            .unwrap();
        let cover = folder.path().join("cover-imported.jpg");
        tools
            .import_image(&portrait, &cover, ImageKind::Cover)
            .unwrap();
        let imported = image::open(&cover).unwrap();
        assert_eq!((imported.width(), imported.height()), (540, 1080));
        assert!(
            tools
                .preview(&cover)
                .unwrap()
                .starts_with("data:image/jpeg;base64,")
        );
    }
}
