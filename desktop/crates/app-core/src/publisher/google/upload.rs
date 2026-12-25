use super::*;
use crate::publisher::store::RecoveryGuard;
use serde_json::json;
use std::{
    collections::VecDeque,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    sync::atomic::Ordering,
    time::{Duration, UNIX_EPOCH},
};

pub(super) struct RecoveryTicket {
    guard: RecoveryGuard,
    video: String,
    expires: f64,
}
#[derive(Serialize)]
pub struct RecoveryInspection {
    pub ticket: String,
    pub video_id: String,
    pub title: String,
    pub channel_id: String,
    pub visibility: Visibility,
    pub duration: String,
}
fn validation(message: &str) -> Error {
    Error::business("validation", message)
}
fn check_processing(item: &Value) -> Result<()> {
    let processing = item["processingDetails"]["processingStatus"]
        .as_str()
        .unwrap_or("");
    if ["failed", "terminated"].contains(&processing)
        || item["status"]["uploadStatus"]
            .as_str()
            .is_some_and(|s| ["failed", "rejected", "deleted"].contains(&s))
    {
        return Err(Error::business(
            "youtube_processing_rejected",
            "YouTube 处理或审核未通过，请到 Studio 查看原因。",
        ));
    }
    Ok(())
}

pub(super) fn valid_session(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|u| {
        u.scheme() == "https"
            && u.host_str() == Some("www.googleapis.com")
            && u.port_or_known_default() == Some(443)
            && u.username().is_empty()
            && u.password().is_none()
    })
}
fn offset(range: &str, size: u64) -> Result<u64> {
    if range.is_empty() {
        return Ok(0);
    }
    let end = range
        .strip_prefix("bytes=0-")
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|s| s.parse::<u64>().ok());
    match end {
        Some(end) if end < size => Ok(end + 1),
        _ => Err(validation("服务端返回了无效的上传进度。")),
    }
}
fn transfer_size(bytes: u64) -> String {
    if bytes < 1024 * 1024 {
        format!("{bytes} 字节")
    } else {
        let tenths = u128::from(bytes) * 10 / (1024 * 1024);
        format!("{}.{:01} MiB", tenths / 10, tenths % 10)
    }
}
#[derive(Default)]
struct SubmissionRate {
    submitted: u64,
    recent: VecDeque<(Duration, u64)>,
}
fn thumbnail_upload_error(mut error: Error) -> Error {
    if error.http_status == Some(403)
        && !matches!(
            error.code.as_str(),
            "quotaExceeded"
                | "dailyLimitExceeded"
                | "uploadRateLimitExceeded"
                | "rateLimitExceeded"
                | "userRateLimitExceeded"
        )
    {
        error.diagnostic.get_or_insert_with(|| error.code.clone());
        error.code = "youtube_thumbnail_permission".into();
        error.message = "视频已上传并保存为私享，但该频道尚未开启自定义缩略图权限。请到 YouTube Studio → 设置 → 频道 → 功能使用资格 完成手机号验证后，从原任务点击继续即可补传封面并发布。".into();
    }
    error
}

impl SubmissionRate {
    fn sample(&mut self, elapsed: Duration, submitted: u64) -> Option<f64> {
        let added = submitted.saturating_sub(self.submitted);
        self.submitted = submitted;
        if added > 0 {
            self.recent.push_back((elapsed, added));
        }
        let window = Duration::from_secs(5);
        while self
            .recent
            .front()
            .is_some_and(|(at, _)| elapsed.saturating_sub(*at) >= window)
        {
            self.recent.pop_front();
        }
        // Body submission is bursty. Empty timer callbacks must not replace the
        // recent observed rate with the delta from one otherwise empty interval.
        (submitted > 0 && elapsed >= Duration::from_millis(500)).then(|| {
            let bytes: u64 = self.recent.iter().map(|(_, bytes)| bytes).sum();
            bytes as f64 / elapsed.min(window).as_secs_f64()
        })
    }
}
fn confirmed_rate(initial: u64, received: u64, elapsed: std::time::Duration) -> Option<f64> {
    (received > initial && elapsed.as_secs_f64() >= 1.0)
        .then(|| (received - initial) as f64 / elapsed.as_secs_f64())
}

#[cfg(test)]
#[test]
fn confirmed_speed_uses_observed_growth_and_excludes_old_resumed_bytes() {
    use std::time::Duration;
    assert_eq!(
        confirmed_rate(1000, 1200, Duration::from_secs(2)),
        Some(100.0)
    );
    assert_eq!(confirmed_rate(1000, 1000, Duration::from_secs(2)), None);
    assert_eq!(confirmed_rate(1000, 900, Duration::from_secs(2)), None);
    assert_eq!(confirmed_rate(1000, 1200, Duration::from_millis(500)), None);
}
pub(in crate::publisher) fn transfer_file_identity(video: &Path) -> Result<(u64, String)> {
    let stat = video.metadata()?;
    let size = stat.len();
    if size == 0 {
        return Err(validation("视频文件为空，请重新确认本地视频。"));
    }
    let modified = stat
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map_err(|e| Error::internal("video modification time", e))?
        .as_nanos();
    let fingerprint = format!(
        "{}|{size}|{modified}",
        super::super::compatibility::stored_path(&video.canonicalize()?)
    );
    Ok((size, fingerprint))
}
fn probe_size(session: &UploadSession, video: &Path) -> Result<u64> {
    // Older sessions recorded path|length|mtime. Never substitute a replacement
    // file's size when the original length is available.
    let unknown = || validation("无法确认原上传的视频长度，请在 Studio 核对原视频。");
    let size = if let Some(size) = session.size {
        size
    } else if let Some(fingerprint) = &session.fingerprint {
        let mut parts = fingerprint.rsplitn(3, '|');
        parts
            .next()
            .and_then(|v| v.parse::<u128>().ok())
            .ok_or_else(unknown)?;
        let size = parts
            .next()
            .and_then(|v| v.parse::<u64>().ok())
            .ok_or_else(unknown)?;
        parts
            .next()
            .filter(|path| !path.is_empty())
            .ok_or_else(unknown)?;
        size
    } else {
        // Pre-fingerprint sessions can only be probed with the original file present.
        video.metadata().map_err(|_| unknown())?.len()
    };
    if size == 0 {
        return Err(unknown());
    }
    Ok(size)
}

pub(in crate::publisher) fn snippet(job: &Job) -> Value {
    let mut result = json!({"title":job.title,"description":super::super::publication::render(&super::super::publication::job_content(job)),"categoryId":"24"});
    let mut tags = job.source_tags.clone();
    if let Ok(source) = video_id(&job.source_url) {
        tags.push(format!("videobuddy-source-{source}"));
    }
    if !tags.is_empty() {
        result["tags"] = json!(tags);
    }
    result
}
fn metadata(job: &Job, initial: bool) -> Value {
    let mut data = json!({"snippet":snippet(job),"status":{"privacyStatus":if initial{Visibility::Private}else{job.visibility},"selfDeclaredMadeForKids":job.audience==Audience::Kids}});
    if !initial {
        data["id"] = json!(job.youtube_id);
    }
    data
}

fn publish_refused(reply: &GoogleReply) -> bool {
    let error = &reply.body["error"];
    error["code"].as_u64() == Some(u64::from(reply.status))
        && error["errors"].as_array().is_some_and(|errors| {
            !errors.is_empty()
                && errors.iter().all(|entry| {
                    matches!(
                        (reply.status, entry["reason"].as_str().unwrap_or("")),
                        (
                            400,
                            "invalidTitle"
                                | "invalidDescription"
                                | "invalidTags"
                                | "invalidCategoryId"
                                | "invalidVideoMetadata"
                                | "invalidPublishAt"
                        ) | (401, "authError" | "invalidCredentials")
                            | (
                                403,
                                "forbidden"
                                    | "insufficientPermissions"
                                    | "quotaExceeded"
                                    | "dailyLimitExceeded"
                                    | "forbiddenPrivacySetting"
                                    | "forbiddenLicenseSetting"
                            )
                    )
                })
        })
}

// Bind the refusal to the original request and writable remote parts. Thumbnail
// and processing changes are expected while a private upload finishes.
fn publish_baseline(job: &Job, account: &str, item: &Value) -> Result<Option<String>> {
    use sha2::{Digest, Sha256};
    let mut snippet = item["snippet"].clone();
    let mut status = item["status"].clone();
    if !["title", "description", "categoryId"]
        .iter()
        .all(|key| snippet[key].is_string())
        || !status["privacyStatus"].is_string()
        || !status["selfDeclaredMadeForKids"].is_boolean()
        || snippet.get("tags").is_some_and(|tags| {
            !tags
                .as_array()
                .is_some_and(|a| a.iter().all(Value::is_string))
        })
    {
        return Ok(None);
    }
    if let Some(fields) = snippet.as_object_mut() {
        fields.remove("thumbnails");
    }
    if let Some(fields) = status.as_object_mut() {
        fields.remove("uploadStatus");
    }
    let bytes = serde_json::to_vec(&(&job.id, account, metadata(job, false), snippet, status))?;
    Ok(Some(format!("{:x}", Sha256::digest(bytes))))
}

impl Google {
    fn record_upload_progress(
        &self,
        id: &str,
        received: u64,
        size: u64,
        average: Option<f64>,
    ) -> Result<()> {
        self.store.update(id, |job| {
            job.progress = (received as f64 / size as f64 * 100.0).floor();
            job.progress_known = true;
            job.stage = Stage::Uploading;
            job.message = format!(
                "正在上传视频 · YouTube 已确认 {} / {}",
                transfer_size(received),
                transfer_size(size),
            );
            Ok(())
        })?;
        let mut metrics = self
            .store
            .process_details(id)?
            .transfer
            .filter(|metrics| metrics.direction == TransferDirection::Upload)
            .unwrap_or_default();
        metrics.direction = TransferDirection::Upload;
        if metrics.measurement_version < 2 {
            metrics.average_bps = None;
            metrics.eta_seconds = None;
        }
        metrics.measurement_version = 2;
        metrics.transfer_active = received < size;
        metrics.received_bytes = Some(received.to_string());
        metrics.total_bytes = Some(size.to_string());
        metrics.total_estimated = false;
        metrics.local_bytes = Some(received.to_string());
        metrics.confirmed_at = Some(now());
        metrics.updated_at = now();
        metrics.warning = false;
        metrics.retry_at = None;
        if let Some(average) = average {
            metrics.average_bps = Some(average);
            metrics.eta_seconds = (received < size).then(|| (size - received) as f64 / average);
        }
        self.store.transfer_metrics(id, metrics)?;
        Ok(())
    }
    pub fn upload(&self, id: &str, stop: &AtomicBool) -> Result<bool> {
        let job = self.store.get(id)?;
        if job.stage == Stage::Complete {
            self.store.finish_verified_upload(&job)?;
            return Ok(true);
        }
        let account =
            GooglePool::new(&self.store).resolve(&job.channel_id, &job.google_account_id)?;
        if stop.load(Ordering::SeqCst) {
            return Err(super::super::media::cancelled());
        }
        self.assert_channel(&job.channel_id, &account, stop)?;
        let slot = format!("upload_{id}");
        let saved = self
            .store
            .secret::<UploadSession>(&slot)?
            .unwrap_or_default();
        if saved
            .google_account_id
            .as_ref()
            .is_some_and(|a| a != &account)
            || saved
                .channel_id
                .as_ref()
                .is_some_and(|c| c != &job.channel_id)
        {
            return Err(validation("上传会话绑定的账号或频道与任务不一致，已停止。"));
        }
        if !job.youtube_id.is_empty() {
            if !job.has_remote_video() {
                return Err(validation("原上传的视频编号无效，请先核对上传结果。"));
            }
            return self.finish_remote_publish(&job, &account, job.youtube_id.clone(), stop);
        }
        let video = Path::new(&job.video_path);
        let (size, fingerprint) = transfer_file_identity(video)?;
        if saved.size.is_some_and(|expected| expected != size)
            || saved
                .fingerprint
                .as_ref()
                .is_some_and(|f| f != &fingerprint)
        {
            return Err(validation(
                "上传会话绑定的本地视频已经改变，不能继续该会话。",
            ));
        }
        let mut video_id = job.youtube_id.clone();
        let mut url = saved.url;
        if video_id.is_empty() && saved.creating && url.is_empty() {
            return Err(validation(
                "上次创建上传的结果不确定。为避免重复上传，请先到频道检查；不要新建相同任务。",
            ));
        }
        if video_id.is_empty() && url.is_empty() {
            self.store.require_automation_upload_slot(&job)?;
            self.store.set_secret(
                &slot,
                Some(&UploadSession {
                    creating: true,
                    size: Some(size),
                    fingerprint: Some(fingerprint.clone()),
                    google_account_id: Some(account.clone()),
                    channel_id: Some(job.channel_id.clone()),
                    ..UploadSession::default()
                }),
            )?;
            self.store.update(id, |j| {
                j.stage = Stage::Creating;
                j.message = "创建上传会话".into();
                Ok(())
            })?;
            let reply = self.request(
                &account,
                GoogleOperation::CreateUpload {
                    size,
                    metadata: metadata(&job, true),
                },
                stop,
            )?;
            if [400, 401, 403, 404, 405, 413, 415, 422, 429].contains(&reply.status) {
                self.store.set_secret::<UploadSession>(&slot, None)?;
            }
            url = reply.checked()?.location;
            if !valid_session(&url) {
                return Err(validation("上传会话地址不符合官方地址要求，已停止。"));
            }
            self.store.set_secret(
                &slot,
                Some(&UploadSession {
                    url: url.clone(),
                    size: Some(size),
                    fingerprint: Some(fingerprint),
                    google_account_id: Some(account.clone()),
                    channel_id: Some(job.channel_id.clone()),
                    ..UploadSession::default()
                }),
            )?;
        }
        if video_id.is_empty() {
            if !valid_session(&url) {
                return Err(validation("保存的上传会话地址无效。"));
            }
            let reply = self.request(
                &account,
                GoogleOperation::UploadStatus {
                    url: url.clone(),
                    size,
                },
                stop,
            )?;
            match reply.status {
                200 | 201 => video_id = field(&reply.body, "id")?.into(),
                308 => {
                    let mut position = offset(&reply.range, size)?;
                    self.record_upload_progress(id, position, size, None)?;
                    let acknowledged_start = position;
                    let started = std::time::Instant::now();
                    let mut submitted_before = 0_u64;
                    let mut sample = (started, 0_u64);
                    let mut submission_rate = SubmissionRate::default();
                    let mut file = File::open(video)?;
                    while position < size {
                        if stop.load(Ordering::SeqCst) {
                            return Err(super::super::media::cancelled());
                        }
                        self.store.require_automation_upload_slot(&job)?;
                        file.seek(SeekFrom::Start(position))?;
                        let mut bytes = vec![0; (size - position).min(8 * 1024 * 1024) as usize];
                        file.read_exact(&mut bytes)?;
                        let length = bytes.len() as u64;
                        let reply = self.request_progress(
                            &account,
                            GoogleOperation::UploadChunk {
                                url: url.clone(),
                                size,
                                offset: position,
                                bytes,
                            },
                            stop,
                            &mut |submitted, warning| {
                                if stop.load(Ordering::SeqCst) {
                                    return Err(super::super::media::cancelled());
                                }
                                if submitted > length {
                                    return Err(validation(
                                        "本机传输计数异常，已停止并保留原上传会话。",
                                    ));
                                }
                                let current = std::time::Instant::now();
                                let sent = submitted_before + submitted;
                                let seconds = current.duration_since(sample.0).as_secs_f64();
                                if seconds < 0.5
                                    && !warning
                                    && !(submitted == length && sent > sample.1)
                                {
                                    return Ok(());
                                }
                                let speed =
                                    submission_rate.sample(current.duration_since(started), sent);
                                let mut metrics =
                                    self.store.process_details(id)?.transfer.unwrap_or_default();
                                metrics.local_bytes = Some((position + submitted).to_string());
                                metrics.speed_bps = if warning { None } else { speed };
                                metrics.eta_seconds = if warning {
                                    None
                                } else {
                                    metrics
                                        .average_bps
                                        .filter(|value| *value > 0.0)
                                        .map(|value| size.saturating_sub(position) as f64 / value)
                                };
                                metrics.warning = warning;
                                metrics.updated_at = now();
                                self.store.transfer_metrics(id, metrics)?;
                                sample = (current, sent);
                                Ok(())
                            },
                        )?;
                        submitted_before += length;
                        if matches!(reply.status, 200 | 201) {
                            video_id = field(&reply.body, "id")?.into();
                            self.record_upload_progress(
                                id,
                                size,
                                size,
                                confirmed_rate(acknowledged_start, size, started.elapsed()),
                            )?;
                            break;
                        }
                        if reply.status != 308 {
                            reply.checked()?;
                            return Err(validation("上传响应不完整，点击继续会先查询服务端进度。"));
                        }
                        let next = offset(&reply.range, size)?;
                        if next <= position || next > position + length {
                            return Err(validation("服务端上传进度异常，已停止；可稍后继续查询。"));
                        }
                        position = next;
                        self.record_upload_progress(
                            id,
                            position,
                            size,
                            confirmed_rate(acknowledged_start, position, started.elapsed()),
                        )?;
                    }
                }
                404 | 410 => {
                    return Err(validation(
                        "上传会话已过期。请在频道确认是否已有视频，软件不会自动重复创建。",
                    ));
                }
                _ => {
                    reply.checked()?;
                    return Err(validation("暂时无法确认上传进度，请稍后继续。"));
                }
            }
            if video_id.is_empty() {
                return Err(validation("上传完成状态尚未确认，请继续查询。"));
            }
            self.record_upload_progress(id, size, size, None)?;
            self.store.update(id, |j| {
                j.youtube_id = video_id.clone();
                j.stage = Stage::Uploaded;
                j.progress_known = false;
                j.message = "视频传输完成，正在核对上传结果".into();
                Ok(())
            })?;
        }
        self.finish_remote_publish(&job, &account, video_id, stop)
    }

    fn uploaded_details(
        &self,
        job: &Job,
        account: &str,
        video_id: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        // The final chunk can be acknowledged before videos.list sees the video.
        // Only repeat this read. Never repeat the upload, thumbnail or publish PUT.
        const DELAYS: [u64; 3] = [2, 4, 8];
        let mut delays = DELAYS.into_iter().enumerate();
        let mismatch = || validation("无法确认该视频属于任务绑定的频道，已停止发布。");
        loop {
            if stop.load(Ordering::SeqCst) {
                return Err(super::super::media::cancelled());
            }
            let details = self
                .request(
                    account,
                    GoogleOperation::Videos {
                        ids: vec![video_id.to_owned()],
                        details: VideoDetails::Processing,
                    },
                    stop,
                )?
                .checked()?
                .body;
            if stop.load(Ordering::SeqCst) {
                return Err(super::super::media::cancelled());
            }
            match items(&details)? {
                [] => {}
                [video] if video["id"].as_str() == Some(video_id) => {
                    if let Some(channel) = video["snippet"]["channelId"]
                        .as_str()
                        .filter(|id| !id.is_empty())
                    {
                        if channel != job.channel_id {
                            return Err(mismatch());
                        }
                        return Ok(details);
                    }
                    // A terminal rejection can arrive before the snippet does.
                    check_processing(video)?;
                }
                _ => return Err(mismatch()),
            }
            let Some((attempt, seconds)) = delays.next() else {
                return Err(Error::business(
                    "youtube_video_pending",
                    "视频已上传，已补查 3 次，YouTube 仍未返回完整资料。请到 Studio 查看处理或限制提示，稍后重试原任务，无需重新上传。",
                ));
            };
            self.store.update(&job.id, |current| {
                if current.youtube_id != video_id || current.channel_id != job.channel_id {
                    return Err(validation("任务关联的视频或频道已变化，已停止核对。"));
                }
                current.message = format!(
                    "视频已上传，等待 YouTube 同步资料，{seconds} 秒后补查（第 {} / {} 次）",
                    attempt + 1,
                    DELAYS.len()
                );
                Ok(())
            })?;
            super::super::execution::interruptible_wait(stop, Duration::from_secs(seconds))?;
        }
    }

    fn finish_remote_publish(
        &self,
        job: &Job,
        account: &str,
        video_id: String,
        stop: &AtomicBool,
    ) -> Result<bool> {
        let id = job.id.as_str();
        let details = self.uploaded_details(job, account, &video_id, stop)?;
        let item = &details["items"][0];
        let current = self.store.get(id)?;
        if current.youtube_id != video_id || current.channel_id != job.channel_id {
            return Err(validation("任务关联的视频或频道已变化，已停止核对。"));
        }
        self.store.record_uploaded(&current)?;
        check_processing(item)?;
        // Publishing is persisted before the PUT. A lost reply, interrupted
        // readback or failed local commit must only reconcile the original video.
        let mut retry = None;
        if job.stage == Stage::Publishing {
            let expected = metadata(job, false);
            let remote = &item["snippet"];
            let target = &expected["snippet"];
            let tags_match = remote["tags"] == target["tags"]
                || (target.get("tags").is_none()
                    && remote["tags"].as_array().is_some_and(Vec::is_empty));
            if !job.cover_uploaded
                || !tags_match
                || ["title", "description", "categoryId"]
                    .iter()
                    .any(|&key| remote[key] != target[key])
                || ["privacyStatus", "selfDeclaredMadeForKids"]
                    .iter()
                    .any(|&key| item["status"][key] != expected["status"][key])
            {
                retry = self
                    .store
                    .secret::<UploadSession>(&format!("upload_{id}"))?
                    .and_then(|session| session.rejected_publish_baseline);
                if !job.cover_uploaded
                    || retry.is_none()
                    || retry != publish_baseline(job, account, item)?
                {
                    return Err(validation(
                        "上次发布结果与已确认的设置不一致或资料不完整，请在 Studio 核对。未重复提交发布设置。",
                    ));
                }
            } else {
                self.store.finish_verified_upload(job)?;
                return Ok(true);
            }
        }
        if !self.store.get(id)?.cover_uploaded {
            self.store.update(id, |j| {
                j.stage = Stage::Thumbnail;
                j.progress_known = false;
                j.message = "视频已上传，正在设置封面".into();
                j.progress = 94.0;
                Ok(())
            })?;
            self.request(
                account,
                GoogleOperation::Thumbnail {
                    video: video_id.clone(),
                    bytes: std::fs::read(&job.cover_path)?,
                },
                stop,
            )?
            .checked()
            .map_err(thumbnail_upload_error)?;
            self.store.update(id, |j| {
                j.cover_uploaded = true;
                Ok(())
            })?;
        }
        if stop.load(Ordering::SeqCst) {
            return Err(super::super::media::cancelled());
        }
        self.assert_channel(&job.channel_id, account, stop)?;
        let connection = self.request_connection(account, stop)?;
        if let Some(digest) = retry.as_deref() {
            self.store
                .change_publish_rejection(job, Some(digest), None)?;
        }
        let publishing = self.store.update(id, |j| {
            if j.youtube_id != video_id
                || j.channel_id != job.channel_id
                || !j.cover_uploaded
                || (j.stage == Stage::Publishing) != retry.is_some()
                || snippet(j) != snippet(job)
                || j.visibility != job.visibility
                || j.audience != job.audience
            {
                return Err(validation("发布任务已变化，请重新核对。"));
            }
            j.stage = Stage::Publishing;
            j.progress_known = false;
            j.message = "正在应用已确认的发布设置".into();
            j.progress = 98.0;
            Ok(())
        })?;

        let reply = self.perform_connected(
            account,
            &connection,
            GoogleOperation::Publish {
                metadata: metadata(&publishing, false),
            },
            stop,
            &mut |_, _| Ok(()),
        )?;
        if publish_refused(&reply)
            && let Some(digest) = publish_baseline(&publishing, account, item)?
        {
            self.store
                .change_publish_rejection(&publishing, None, Some(digest))?;
        }
        reply.checked()?;
        let actual = self
            .request(
                account,
                GoogleOperation::Videos {
                    ids: vec![video_id.clone()],
                    details: VideoDetails::Visibility,
                },
                stop,
            )?
            .checked()?
            .body;
        let visibility = items(&actual)?
            .first()
            .and_then(|item| item["status"]["privacyStatus"].as_str())
            .ok_or_else(|| validation("YouTube 未返回最终可见性，请稍后继续核对。"))?;
        let parsed = serde_json::from_value::<Visibility>(json!(visibility)).ok();
        if parsed != Some(job.visibility) {
            return Err(validation(&format!(
                "YouTube 实际可见性为 {visibility}，与所选设置不一致；可能存在 API 项目限制。请到 Studio 查看。"
            )));
        }
        self.store.finish_verified_upload(&publishing)?;
        Ok(true)
    }
    fn recovery_account(&self, guard: &RecoveryGuard) -> Result<String> {
        let account = GooglePool::new(&self.store)
            .resolve(&guard.job.channel_id, &guard.job.google_account_id)?;
        if let Some(session) = guard.session()?
            && (session
                .google_account_id
                .as_ref()
                .is_some_and(|a| a != &account)
                || session
                    .channel_id
                    .as_ref()
                    .is_some_and(|c| c != &guard.job.channel_id))
        {
            return Err(validation("上传记录的账号或频道与任务不一致。"));
        }
        Ok(account)
    }
    fn recovery_video(&self, guard: &RecoveryGuard, video: &str) -> Result<Value> {
        let job = &guard.job;
        let account = self.recovery_account(guard)?;
        let stop = AtomicBool::new(false);
        self.assert_channel(&job.channel_id, &account, &stop)?;
        let body = self
            .request(
                &account,
                GoogleOperation::Videos {
                    ids: vec![video.into()],
                    details: VideoDetails::Recovery,
                },
                &stop,
            )?
            .checked()?
            .body;
        let item = items(&body)?
            .first()
            .filter(|i| i["id"] == video && i["snippet"]["channelId"] == job.channel_id)
            .ok_or_else(|| validation("该视频不存在，或不属于任务绑定的频道。"))?;
        if item["snippet"]["title"] != job.title {
            return Err(validation(
                "该视频标题与上传任务不一致，不能自动绑定。请先在 Studio 核对。",
            ));
        }
        if item["status"]["privacyStatus"] != "private" {
            return Err(validation(
                "恢复绑定只支持私享视频；已公开的视频请直接在 Studio 管理，避免误修改。",
            ));
        }
        if self
            .store
            .jobs()?
            .iter()
            .any(|j| j.id != job.id && j.youtube_id == video)
        {
            return Err(validation("该 YouTube 视频已绑定另一个任务。"));
        }
        Ok(item.clone())
    }
    pub fn inspect_recovery(&self, id: &str, value: &str) -> Result<RecoveryInspection> {
        let guard = self.store.recovery_guard(id)?;
        let video = video_id(value)?;
        if !guard.job.youtube_id.is_empty() {
            return Err(validation("此任务已有视频 ID，直接点击继续即可。"));
        }
        let item = self.recovery_video(&guard, &video)?;
        self.store.verify_recovery(&guard)?;
        let title = guard.job.title.clone();
        let channel_id = guard.job.channel_id.clone();
        let ticket = new_id();
        let mut tickets = self
            .recovery
            .lock()
            .map_err(|e| Error::internal("recovery tickets", e))?;
        tickets.retain(|_, t| t.expires > now());
        tickets.insert(
            ticket.clone(),
            RecoveryTicket {
                guard,
                video: video.clone(),
                expires: now() + 300.0,
            },
        );
        Ok(RecoveryInspection {
            ticket,
            video_id: video,
            title,
            channel_id,
            visibility: Visibility::Private,
            duration: item["contentDetails"]["duration"]
                .as_str()
                .unwrap_or("未知")
                .into(),
        })
    }
    pub fn bind_recovery(&self, id: &str, ticket: &str) -> Result<String> {
        let inspected = self
            .recovery
            .lock()
            .map_err(|e| Error::internal("recovery tickets", e))?
            .remove(ticket)
            .filter(|t| t.guard.job.id == id && t.expires >= now())
            .ok_or_else(|| validation("核对结果已过期，请重新检查视频。"))?;
        self.store.verify_recovery(&inspected.guard)?;
        self.recovery_video(&inspected.guard, &inspected.video)?;
        self.store
            .bind_uploaded_video(&inspected.guard, &inspected.video)?;
        Ok(inspected.video)
    }
    pub fn reset_upload(
        &self,
        id: &str,
        confirmed_title: &str,
        confirmed_absent: bool,
    ) -> Result<String> {
        if !confirmed_absent {
            return Err(validation("必须先人工核对 Studio，确认该视频不存在。"));
        }
        let guard = self.store.recovery_guard(id)?;
        let job = &guard.job;
        if job.title.is_empty() || job.title != confirmed_title {
            return Err(validation("必须输入完整任务标题确认，未解除上传记录。"));
        }
        let account = self.recovery_account(&guard)?;
        let stop = AtomicBool::new(false);
        self.assert_channel(&job.channel_id, &account, &stop)?;
        if !job.youtube_id.is_empty() {
            let details = self
                .request(
                    &account,
                    GoogleOperation::Videos {
                        ids: vec![job.youtube_id.clone()],
                        details: VideoDetails::Processing,
                    },
                    &stop,
                )?
                .checked()?
                .body;
            if !items(&details)?.is_empty() {
                return Err(validation(
                    "原视频仍有返回资料，不能解除关联或重复上传。请从原任务继续核对，或先在Studio处理。",
                ));
            }
            self.store.release_missing_upload(&guard)?;
            return Ok(
                "旧视频关联已解除。素材和原上传账本保留；可删除本机任务，或重新审核后上传。".into(),
            );
        }
        let record = guard
            .session()?
            .ok_or_else(|| validation("此任务没有需要重置的上传记录。"))?;
        if !record.url.is_empty() {
            if !valid_session(&record.url) {
                return Err(validation("会话地址无效，不能自动重置。"));
            }
            let reply = self.request(
                &account,
                GoogleOperation::UploadStatus {
                    size: probe_size(&record, Path::new(&job.video_path))?,
                    url: record.url,
                },
                &stop,
            )?;
            if matches!(reply.status, 200 | 201) {
                let video = field(&reply.body, "id")?.to_string();
                self.store.bind_uploaded_video(&guard, &video)?;
                return Ok("已发现并恢复现有视频，没有创建新上传。".into());
            }
            if !matches!(reply.status, 404 | 410) {
                return Err(validation(
                    "原上传会话仍存在或状态无法确认，请使用继续上传，不能重新创建。",
                ));
            }
        } else if !record.creating {
            return Err(validation("没有可重置的未确认上传。"));
        }
        self.store.reset_empty_upload(&guard)?;
        Ok("旧会话已解除，素材和操作记录已保留。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_bytes_match_detail_tenths_without_float_precision_loss() {
        assert_eq!(transfer_size(1_784_338_031), "1701.6 MiB");
        assert_eq!(transfer_size(u64::MAX), "17592186044415.9 MiB");
        assert_eq!(transfer_size(1_048_575), "1048575 字节");
    }

    #[test]
    fn submission_rate_spans_chunk_boundaries_and_expires_idle_samples() {
        let mut rate = SubmissionRate::default();
        assert_eq!(rate.sample(Duration::ZERO, 0), None);
        assert_eq!(rate.sample(Duration::from_millis(100), 100), None);
        assert_eq!(
            rate.sample(Duration::from_millis(600), 100),
            Some(100.0 / 0.6)
        );
        assert_eq!(rate.sample(Duration::from_secs(1), 200), Some(200.0));
        assert_eq!(rate.sample(Duration::from_secs(2), 200), Some(100.0));
        assert_eq!(rate.sample(Duration::from_secs(5), 300), Some(60.0));
        assert_eq!(rate.sample(Duration::from_millis(5100), 300), Some(40.0));
        assert_eq!(rate.sample(Duration::from_secs(6), 300), Some(20.0));
        assert_eq!(rate.sample(Duration::from_secs(10), 300), Some(0.0));

        let mut resumed = SubmissionRate::default();
        assert_eq!(resumed.sample(Duration::from_secs(1), 0), None);
        assert_eq!(resumed.sample(Duration::from_secs(2), 50), Some(25.0));
    }

    #[test]
    fn source_marker_survives_title_change_in_upload_metadata() {
        let mut job = Job {
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            title: "before".into(),
            ..Default::default()
        };
        let before = snippet(&job);
        job.title = "after".into();
        let after = snippet(&job);
        assert_eq!(before["tags"], json!(["videobuddy-source-ABCDEFGHIJK"]));
        assert_eq!(before["tags"], after["tags"]);
        assert_eq!(after["title"], "after");
    }

    #[test]
    fn source_keywords_are_separate_from_public_hashtags_and_keep_our_marker() {
        let job = Job {
            title: "原标题 #原话题".into(),
            description: "完整简介 #剧情".into(),
            source_tags: vec!["two words".into(), "剧情".into()],
            source_url: "https://youtu.be/ABCDEFGHIJK".into(),
            ..Default::default()
        };
        let snippet = snippet(&job);
        assert_eq!(
            snippet["tags"],
            json!(["two words", "剧情", "videobuddy-source-ABCDEFGHIJK"])
        );
        assert_eq!(snippet["description"], "完整简介 #剧情");
    }

    #[test]
    fn recovery_expiry_and_duplicate_video_never_bind_or_write_remote_state() {
        let (_dir, store, gateway, google, job, _) = super::super::tests::fixture();
        store
            .set_secret(
                &format!("upload_{}", job.id),
                Some(&UploadSession {
                    creating: true,
                    ..Default::default()
                }),
            )
            .unwrap();
        google.recovery.lock().unwrap().insert(
            "expired".into(),
            RecoveryTicket {
                guard: store.recovery_guard(&job.id).unwrap(),
                video: "ABCDEFGHIJK".into(),
                expires: now() - 1.0,
            },
        );
        assert!(google.bind_recovery(&job.id, "expired").is_err());
        assert!(!google.recovery.lock().unwrap().contains_key("expired"));
        assert!(gateway.calls.lock().unwrap().is_empty());
        store
            .add(Job {
                youtube_id: "ABCDEFGHIJK".into(),
                ..Default::default()
            })
            .unwrap();
        gateway.channels();
        gateway.push(
            "recovery",
            super::super::tests::recovery(&job.title, "private"),
        );
        assert!(
            google
                .inspect_recovery(&job.id, "ABCDEFGHIJK")
                .err()
                .unwrap()
                .message
                .contains("另一个任务")
        );
        assert!(store.get(&job.id).unwrap().youtube_id.is_empty());
        gateway.done();
    }
}
