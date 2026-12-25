use super::*;
use crate::publisher::publication::invalid;

impl SourceObservation {
    pub(in crate::publisher) fn reason_from(error: Option<&Error>) -> &'static str {
        match error {
            None => "ok",
            Some(e) => match e
                .code
                .strip_prefix("source_metadata_")
                .or_else(|| e.code.strip_prefix("download_"))
                .unwrap_or("")
            {
                "bot_challenge" => "bot_challenge",
                "access_denied" => "access_denied",
                "access_required" => "access_required",
                "cookie_invalid" => "cookie_invalid",
                "origin_required" => "origin_required",
                "region_restricted" => "region_restricted",
                "content_blocked" => "content_blocked",
                "rate_limited" => "rate_limited",
                "source_unavailable" => "unavailable",
                "proxy_auth" => "proxy_auth",
                "connection_timeout" => "connection_timeout",
                "timeout" => "timeout",
                "dns_failed" => "dns_failed",
                "certificate_failed" => "certificate_failed",
                "connection_failed" => "connection_failed",
                "format_unavailable" => "format_unavailable",
                _ => "other",
            },
        }
    }
}

impl Execution {
    // Diagnostics never affect admission or recovery. Ignore cancellation and
    // retain the preceding completed result if the user stops a batch.
    pub(super) fn observe_source(
        &self,
        options: &DownloadOptions,
        stage: &'static str,
        started: Instant,
        error: Option<&Error>,
    ) {
        if error.is_some_and(|e| e.code == "cancelled") {
            return;
        }
        let reason = SourceObservation::reason_from(error);
        if let Ok(mut last) = self.latest_source.lock() {
            *last = Some((
                options.proxy.clone(),
                SourceObservation {
                    stage,
                    reason,
                    elapsed_ms: started.elapsed().as_millis() as u64,
                    at: now(),
                },
            ));
        }
    }

    pub(in crate::publisher) fn last_source_for(&self, proxy: &str) -> Option<SourceObservation> {
        self.latest_source
            .lock()
            .ok()?
            .as_ref()
            .filter(|(route, _)| route == proxy)
            .map(|(_, entry)| entry.clone())
    }

    pub(super) fn source_access_error(&self, mut error: Error, options: &DownloadOptions) -> Error {
        use crate::publisher::automation::{FailureScope, failure_scope};
        if failure_scope(&error.code) == FailureScope::SourceChallenge {
            let route = if options.proxy.is_empty() {
                self.media.inherited_network_hint()
            } else {
                "下载器已指定应用代理。"
            };
            let stage = if error.code == "download_bot_challenge" {
                "下载视频"
            } else {
                "读取原视频资料"
            };
            let mut event = Event::new("publisher", "source_access_blocked");
            event.warning = true;
            event.data = json!({ "stage": stage, "network_hint": route });
            emit(event);
            error.message = format!("{stage}时来源网站要求人机验证。{route}继续时会先复核原片。");
        }
        error
    }

    pub(super) fn task_download_options(&self) -> Result<DownloadOptions> {
        let mut options = DownloadOptions::from_settings(&self.store.settings()?);
        if self.is_youtube_workspace() {
            options.login_workspace = Some(self.store.root().to_owned());
        }
        Ok(options)
    }

    pub(in crate::publisher) fn clear_source_observation(&self) {
        if let Ok(mut last) = self.latest_source.lock() {
            *last = None;
        }
    }

    pub(super) fn read_preview_metadata(
        &self,
        url: &str,
        stop: &AtomicBool,
    ) -> Result<SourceMetadata> {
        let options = DownloadOptions::from_settings(&self.store.settings()?);
        self.read_metadata_with_options(url, stop, &options)
    }

    fn read_source_metadata(&self, url: &str, stop: &AtomicBool) -> Result<SourceMetadata> {
        check_stop(stop)?;
        let options = self.task_download_options()?;
        self.read_metadata_with_options(url, stop, &options)
    }

    pub(super) fn read_metadata_with_options(
        &self,
        url: &str,
        stop: &AtomicBool,
        options: &DownloadOptions,
    ) -> Result<SourceMetadata> {
        check_stop(stop)?;
        let start = Instant::now();
        let result = self
            .media
            .source_metadata(&source_url(url)?, options, stop)
            .map_err(|error| self.source_access_error(error, options))
            .and_then(|metadata| {
                check_stop(stop)?;
                metadata.validate(url)?;
                Ok(metadata)
            });
        let stage = if options.preflight_timeout.is_some() {
            "preflight"
        } else {
            "metadata"
        };
        self.observe_source(options, stage, start, result.as_ref().err());
        result
    }

    // A refresh may replace an unconfirmed draft only through an explicit user operation.
    // Routine download/recovery compares stable fields and retains the original snapshot time.
    pub(super) fn ensure_source_metadata(
        &self,
        id: &str,
        refresh: bool,
        stop: &AtomicBool,
    ) -> Result<Job> {
        let job = self.store.get(id)?;
        if job.text_policy.is_none() && job.source_mode.unwrap_or_default().is_channel_rules() {
            return Ok(job);
        }
        if self.store.upload_locked(&job)? || !job.youtube_id.is_empty() {
            return Err(invalid("任务已绑定上传资料，请先核对上传结果。"));
        }
        if job.source_download_mismatch && !refresh {
            return Err(invalid(
                "下载资料与已准备内容不一致，请显式重新读取原资料并检查，再继续。",
            ));
        }
        let mut source = self.read_source_metadata(&job.source_url, stop)?;
        if job.text_policy.is_none() {
            source.identity = None;
        }
        if let Some(previous) = &job.source_metadata {
            if previous.matches_downloaded(&source) && !job.source_download_mismatch {
                return Ok(job);
            }
            if !refresh || job.reviewed {
                return Err(Error::business(
                    "source_metadata_changed",
                    "原视频资料已变化。请取消人工检查后显式重新读取原资料，再核对发布内容。",
                ));
            }
        }
        self.store.install_source_metadata(&job, source)
    }
}
