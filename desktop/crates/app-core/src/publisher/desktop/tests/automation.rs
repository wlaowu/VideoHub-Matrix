use super::*;
mod admission;
mod manual_isolation;
mod pipeline;
mod retry;
mod source_modes;
use crate::publisher::automation::*;

#[test]
fn configured_policy_is_frozen_through_the_normal_prepare_command_before_media_work() {
    let (_temp, desktop, media, scope) = fixture();
    let snapshot = desktop.snapshot().unwrap();
    assert!(
        snapshot
            .workspace_features
            .contains(&"automation_selection_policy_v1")
    );
    let mut config = snapshot.automation.unwrap().config;
    config.selection_defaults = Some(SelectionPolicy {
        hot_percent: 40,
        min_duration_seconds: Some(600),
        max_duration_seconds: Some(1800),
    });
    desktop
        .automation_command(AutomationCommand::Save {
            config: config.clone(),
        })
        .unwrap();
    desktop
        .publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 1,
            profile: Some(PublicationProfile {
                template: "自己的频道说明".into(),
                material_mode: Some(MaterialMode::ReuseSource),
                append_template: Some(false),
                ..Default::default()
            }),
        })
        .unwrap();
    let result = desktop
        .automation_command(AutomationCommand::Prepare {
            screen_sources: false,
            pipeline_version: Some(2),
            request: new_id(),
            scope,
        })
        .unwrap();
    let batch = result.automation.batch.unwrap();
    assert_eq!(batch.algorithm, 2);
    assert_eq!(batch.selection_config.as_ref().unwrap(), &config);
    let evidence = batch.members[0].selection.as_ref().unwrap();
    assert_eq!(evidence.policy.hot_percent, 40);
    assert_eq!(evidence.duration_seconds, Some(1200));
    assert_eq!(batch.members[0].lane, "fresh");
    assert!(media.calls.lock().unwrap().is_empty());
}

struct Catalog(Accounts, Option<Arc<Pipeline>>);
impl AccountGateway for Catalog {
    fn request(
        &self,
        o: &str,
        p: &str,
        m: &str,
        path: &str,
        b: Option<&Value>,
        t: Option<&str>,
    ) -> Result<AccountReply> {
        self.0.request(o, p, m, path, b, t)
    }
    fn resource_get(
        &self,
        r: ResourceHttpRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<ResourceHttpReply> {
        assert!(!stop.load(Ordering::SeqCst));
        if let Some(gate) = self
            .1
            .as_ref()
            .and_then(|p| p.hold_next_catalog.lock().unwrap().take())
        {
            gate.started.send(()).unwrap();
            gate.release.recv_timeout(Duration::from_secs(10)).unwrap();
        }
        let mut body = if r.path == "/capabilities" {
            json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":{"productsVersion":1,"products":["publisher"],"minimumClientVersion":"0.1.0","creditsMode":"not-enabled"}})
        } else if r.path.ends_with("/me") {
            self.0.request("", "", "GET", r.path, None, None)?.body
        } else if r.path.contains("/catalog/") || r.path.contains("/discovery/") {
            return Ok(ResourceHttpReply {
                status: 404,
                body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","code":"ROUTE_NOT_FOUND"}),
                request_id: None,
            });
        } else {
            let fixture: Value = serde_json::from_str(include_str!(
                "../../../../../../contracts/fixtures/resource-library.json"
            ))
            .unwrap();
            let mut body = fixture["videos"].clone();
            if self
                .1
                .as_ref()
                .is_some_and(|pipeline| pipeline.catalog_unpublished.load(Ordering::SeqCst))
            {
                body["data"]["items"] = json!([]);
                body["data"]["total"] = json!(0);
                body["validUntil"] = body["serverTime"].clone();
                return Ok(ResourceHttpReply {
                    status: 200,
                    body,
                    request_id: None,
                });
            }
            body["data"]["items"][0]["thumbnail"] =
                json!("https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg");
            body["data"]["items"][0]["description"] = json!("对应资源简介");
            // The frozen replacements in these tests use synthetic IDs B through K.
            // Each must also be addressable through the catalogue preflight.
            if let Some(id) = ('B'..='K')
                .map(|c| c.to_string().repeat(11))
                .find(|id| r.path.contains(&format!("videoId={id}")))
            {
                body["data"]["items"][0]["id"] = json!(id);
                body["data"]["items"][0]["url"] =
                    json!(format!("https://www.youtube.com/watch?v={id}"));
            } else if !r.path.contains("videoId=")
                && self.1.as_ref().is_some_and(|pipeline| {
                    pipeline.catalog_lists_second_source.load(Ordering::SeqCst)
                })
            {
                let mut second = body["data"]["items"][0].clone();
                second["id"] = json!("BBBBBBBBBBB");
                second["url"] = json!("https://www.youtube.com/watch?v=BBBBBBBBBBB");
                body["data"]["items"].as_array_mut().unwrap().push(second);
                body["data"]["total"] = json!(2);
            }
            body
        };
        if r.path == "/capabilities" || r.path.ends_with("/me") {
            body["requestId"] = json!("automation-test");
        }
        Ok(ResourceHttpReply {
            status: 200,
            body,
            request_id: None,
        })
    }
}
struct CatalogPause {
    started: std::sync::mpsc::Sender<()>,
    release: std::sync::mpsc::Receiver<()>,
}
#[derive(Default)]
struct Pipeline {
    calls: Mutex<Vec<&'static str>>,
    bound_channel: Option<&'static str>,
    channels_network_failure: AtomicBool,
    channels_denial: Mutex<Option<(u16, &'static str)>>,
    hold_download: AtomicBool,
    download_started: AtomicBool,
    completed_session: AtomicBool,
    raw_download: AtomicBool,
    download_access_failure: AtomicBool,
    cleaned_publication: AtomicBool,
    generated_publication: AtomicBool,
    metadata_failure: AtomicBool,
    hold_next_catalog: Mutex<Option<CatalogPause>>,
    catalog_unpublished: AtomicBool,
    catalog_lists_second_source: AtomicBool,
    poster_failure: AtomicBool,
    frame_failure: AtomicBool,
    access_failure: AtomicBool,
    region_failure: AtomicBool,
    source_checks: Mutex<Vec<(String, bool)>>,
    download_challenge: AtomicBool,
    reuse_existing_video: AtomicBool,
    source_failures: Mutex<std::collections::VecDeque<&'static str>>,
    storage_failure: AtomicBool,
    upload_failure: Mutex<Option<&'static str>>,
    thumbnail_forbidden: AtomicBool,
    processing_replies: Mutex<std::collections::VecDeque<&'static str>>,
    download_thumbnail_changed: AtomicBool,
    temporary_failure: AtomicBool,
    metadata_times: Mutex<Vec<Instant>>,
    blocked_source: Mutex<Option<String>>,
    expected_source: Mutex<Option<String>>,
    expected_upload_sources: Mutex<std::collections::VecDeque<String>>,
    metadata_changed: AtomicBool,
    metadata_empty: AtomicBool,
    metadata_hold: AtomicBool,
    metadata_started: AtomicBool,
    download_metadata_changed: AtomicBool,
}
impl GoogleGateway for Pipeline {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        Ok(None)
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        panic!("no authorization")
    }
    fn open_browser(&self, _: &str) -> Result<()> {
        panic!("no browser")
    }
    fn token(&self, _: &str, _: &BTreeMap<String, String>, _: &AtomicBool) -> Result<GoogleReply> {
        panic!("no refresh")
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        Ok(false)
    }
    fn perform(
        &self,
        _: &GoogleConnection,
        op: GoogleOperation,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        let mut reply = GoogleReply {
            status: 200,
            body: json!({}),
            location: String::new(),
            range: String::new(),
        };
        let name = match op {
            GoogleOperation::ChannelsMine { .. } => {
                if let Some((status, reason)) = *self.channels_denial.lock().unwrap() {
                    reply.status = status;
                    reply.body = json!({"error": {"errors": [{"reason": reason}]}});
                    self.calls.lock().unwrap().push("denied_channels");
                    return Ok(reply);
                }
                if self.channels_network_failure.load(Ordering::SeqCst) {
                    return Err(Error::business("network_error", "合成频道校验网络中断"));
                }
                reply.body = json!({"items":[{"id":self.bound_channel.unwrap_or("UC-one"),"snippet":{"title":"频道一"}}]});
                "channels"
            }
            GoogleOperation::CreateUpload { metadata, .. } => {
                if let Some(code) = *self.upload_failure.lock().unwrap() {
                    return Err(Error::business(code, "合成上传条件错误"));
                }
                if self.generated_publication.load(Ordering::SeqCst) {
                    assert_eq!(
                        metadata["snippet"]["title"],
                        "【全集搶先看】她撕開了失蹤的真相"
                    );
                    let description = metadata["snippet"]["description"].as_str().unwrap();
                    for layer in ["她循著舊信", "歡迎來到", "Latest Short Drama", "#閃婚"]
                    {
                        assert!(description.contains(layer), "missing copy layer: {layer}");
                    }
                } else if self.cleaned_publication.load(Ordering::SeqCst) {
                    assert_eq!(metadata["snippet"]["title"], "已清理的剧情标题");
                    assert_eq!(metadata["snippet"]["description"], "仅保留视频剧情资料");
                    assert_eq!(
                        metadata["snippet"]["tags"],
                        json!(["原关键词", "videobuddy-source-AAAAAAAAAAA"])
                    );
                } else if self.raw_download.load(Ordering::SeqCst) {
                    let expected_source = self
                        .expected_upload_sources
                        .lock()
                        .unwrap()
                        .pop_front()
                        .or_else(|| self.expected_source.lock().unwrap().clone())
                        .unwrap_or_else(|| "AAAAAAAAAAA".into());
                    assert_eq!(metadata["snippet"]["title"], "原标题 #原话题");
                    if self.metadata_empty.load(Ordering::SeqCst) {
                        assert_eq!(metadata["snippet"]["description"], "");
                    } else {
                        assert_eq!(
                            metadata["snippet"]["description"],
                            "剧情介绍\n欢迎原频道 https://youtube.com/@original"
                        );
                    }
                    assert_eq!(
                        metadata["snippet"]["tags"],
                        json!([
                            "原关键词",
                            "two words",
                            format!("videobuddy-source-{expected_source}")
                        ])
                    );
                } else {
                    assert_eq!(metadata["snippet"]["title"], "山野影像 · 合成资源");
                    assert_eq!(
                        metadata["snippet"]["description"],
                        "山野影像 · 合成资源\n\n这是自己的频道说明\n\n#短剧 #真人短剧"
                    );
                    assert_eq!(
                        metadata["snippet"]["tags"][0],
                        "videobuddy-source-AAAAAAAAAAA"
                    );
                }
                assert_eq!(metadata["status"]["privacyStatus"], "private");
                reply.location =
                    "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=synthetic"
                        .into();
                "create"
            }
            GoogleOperation::UploadStatus { url, .. } if url.ends_with("expired-session") => {
                reply.status = 410;
                "expired_session"
            }
            GoogleOperation::UploadStatus { .. } => {
                if self.completed_session.load(Ordering::SeqCst) {
                    reply.body = json!({"id":"REMOTE00001"});
                } else {
                    reply.status = 308;
                }
                "status"
            }
            GoogleOperation::UploadChunk { bytes, .. } => {
                assert_eq!(bytes, b"synthetic-video");
                reply.body = json!({"id":"REMOTE00001"});
                "chunk"
            }
            GoogleOperation::Videos {
                ids,
                details: VideoDetails::Recovery,
            } => {
                assert_eq!(ids, ["REMOTE00001"]);
                reply.body = json!({"items":[{"id":"REMOTE00001",
                    "snippet":{"channelId":"UC-one","title":"山野影像 · 合成资源"},
                    "status":{"privacyStatus":"private"},"contentDetails":{"duration":"PT1M"}}]});
                "inspect_private"
            }
            GoogleOperation::Videos {
                ids,
                details: VideoDetails::Processing,
            } if ids == ["GONEVIDEO01"] => {
                reply.body = json!({"items":[]});
                "missing_video"
            }
            GoogleOperation::Videos {
                details: VideoDetails::Processing,
                ids,
            } => {
                let status = self
                    .processing_replies
                    .lock()
                    .unwrap()
                    .pop_front()
                    .unwrap_or("processing");
                reply.body = if status == "not_visible" {
                    json!({"items":[]})
                } else {
                    json!({"items":[{"id":ids[0],"snippet":{"channelId":self.bound_channel.unwrap_or("UC-one")},"processingDetails":{"processingStatus":status}}]})
                };
                "processing"
            }
            GoogleOperation::Thumbnail { bytes, .. } => {
                if self.thumbnail_forbidden.load(Ordering::SeqCst) {
                    reply.status = 403;
                    reply.body = json!({"error":{"errors":[{"reason":"forbidden"}]}});
                }
                let expected = if self.generated_publication.load(Ordering::SeqCst) {
                    b"synthetic 16:9 cover with badge".as_slice()
                } else if self.poster_failure.load(Ordering::SeqCst) {
                    b"synthetic-frame".as_slice()
                } else {
                    b"synthetic-cover".as_slice()
                };
                assert_eq!(bytes, expected);
                "thumbnail"
            }
            GoogleOperation::Publish { metadata } => {
                assert_eq!(metadata["id"], "REMOTE00001");
                assert_eq!(metadata["status"]["privacyStatus"], "private");
                "publish"
            }
            GoogleOperation::Videos {
                details: VideoDetails::Visibility,
                ..
            } => {
                reply.body = json!({"items":[{"status":{"privacyStatus":"private"}}]});
                "visibility"
            }
            _ => panic!("unexpected operation"),
        };
        self.calls.lock().unwrap().push(name);
        Ok(reply)
    }
}
impl MediaTools for Pipeline {
    fn check_storage(&self, _: &Path, _: u64) -> Result<()> {
        if self.storage_failure.load(Ordering::SeqCst) {
            Err(Error::business("disk_full", "合成空间不足"))
        } else {
            Ok(())
        }
    }
    fn source_metadata(
        &self,
        url: &str,
        options: &DownloadOptions,
        stop: &AtomicBool,
    ) -> Result<SourceMetadata> {
        self.source_checks
            .lock()
            .unwrap()
            .push((crate::publisher::video_id(url)?, !options.proxy.is_empty()));
        self.calls.lock().unwrap().push("metadata");
        self.metadata_times.lock().unwrap().push(Instant::now());
        if self.temporary_failure.swap(false, Ordering::SeqCst) {
            return Err(Error::business("source_metadata_rate_limited", "合成限流")
                .with_retry_after(Duration::from_secs(3)));
        }
        self.metadata_started.store(true, Ordering::SeqCst);
        while self.metadata_hold.load(Ordering::SeqCst) && !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(2));
        }
        if stop.load(Ordering::SeqCst) {
            return Err(crate::publisher::media::cancelled());
        }
        if let Some(code) = self.source_failures.lock().unwrap().pop_front()
            && !code.is_empty()
        {
            return Err(Error::business(code, "合成来源访问失败"));
        }
        if self.region_failure.load(Ordering::SeqCst)
            || self.blocked_source.lock().unwrap().as_deref()
                == Some(crate::publisher::video_id(url)?.as_str())
        {
            return Err(Error::business(
                "source_metadata_region_restricted",
                "合成地区限制",
            ));
        }
        if self.access_failure.load(Ordering::SeqCst) {
            return Err(Error::business(
                "source_metadata_access_required",
                "合成访问验证",
            ));
        }
        if self.metadata_failure.load(Ordering::SeqCst) {
            return Err(Error::business(
                "source_unavailable",
                "合成资料读取失败，请重试。",
            ));
        }
        let mut source = source_modes::metadata();
        if self.metadata_empty.load(Ordering::SeqCst) {
            source.description = Some(String::new());
        }
        if self.metadata_changed.load(Ordering::SeqCst) {
            source.description = Some("已变化的原简介".into());
        }
        source.source_id = crate::publisher::video_id(url)?;
        source.validate(url)?;
        Ok(source)
    }
    fn download_cover(
        &self,
        url: &str,
        folder: &Path,
        _: &DownloadOptions,
        _: &AtomicBool,
    ) -> Result<PathBuf> {
        assert_eq!(url, "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg");
        self.calls.lock().unwrap().push("poster");
        if self.poster_failure.load(Ordering::SeqCst) {
            return Err(Error::business(
                "source_image_connection_failed",
                "海报连接未完成，请检查网络与代理后继续原任务。",
            ));
        }
        let path = folder.join("cover.jpg");
        std::fs::write(&path, b"synthetic-cover")?;
        Ok(path)
    }
    fn scan(&self, _: &str, _: &DownloadOptions, _: &AtomicBool) -> Result<Value> {
        panic!("no scan")
    }
    fn download(
        &self,
        url: &str,
        folder: &Path,
        _: &DownloadOptions,
        stop: &AtomicBool,
        on_source: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
        progress: &mut dyn FnMut(DownloadProgress) -> Result<()>,
    ) -> Result<DownloadedVideo> {
        if let Some(report) = on_source {
            self.calls.lock().unwrap().push("inline");
            if let Some(code) = self.source_failures.lock().unwrap().pop_front() {
                return Err(Error::business(code, "合成解析失败"));
            }
            let mut snapshot = source_modes::metadata();
            snapshot.source_id = crate::publisher::video_id(url)?;
            if self.metadata_empty.load(Ordering::SeqCst) {
                snapshot.description = Some(String::new());
            }
            report(snapshot)?;
        }
        let expected_source = self
            .expected_upload_sources
            .lock()
            .unwrap()
            .front()
            .cloned()
            .or_else(|| self.expected_source.lock().unwrap().clone())
            .unwrap_or_else(|| "AAAAAAAAAAA".into());
        assert_eq!(
            url,
            format!("https://www.youtube.com/watch?v={expected_source}")
        );
        self.calls.lock().unwrap().push("download");
        if self.download_challenge.swap(false, Ordering::SeqCst) {
            return Err(Error::business(
                "download_bot_challenge",
                "合成下载人机验证",
            ));
        }
        if self.download_access_failure.load(Ordering::SeqCst) {
            return Err(Error::business(
                "download_access_required",
                "合成下载访问验证",
            ));
        }
        std::fs::write(folder.join("video.part"), b"partial")?;
        self.download_started.store(true, Ordering::SeqCst);
        while self.hold_download.load(Ordering::SeqCst) && !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(2));
        }
        if stop.load(Ordering::SeqCst) {
            return Err(crate::publisher::media::cancelled());
        }

        progress(DownloadProgress {
            metrics: None,
            percent: 100.0,
            known: true,
            message: "已下载".into(),
            checkpoint: true,
        })?;
        let path = folder.join("video.mp4");
        std::fs::write(&path, b"synthetic-video")?;
        let mut downloaded_metadata = self
            .raw_download
            .load(Ordering::SeqCst)
            .then(source_modes::metadata);
        if self.metadata_empty.load(Ordering::SeqCst)
            && let Some(source) = &mut downloaded_metadata
        {
            source.description = Some(String::new());
        }
        if let Some(source) = &mut downloaded_metadata {
            source.source_id = crate::publisher::video_id(url)?;
        }
        if self.download_thumbnail_changed.load(Ordering::SeqCst)
            && let Some(source) = &mut downloaded_metadata
        {
            source.thumbnail = Some(format!(
                "https://i9.ytimg.com/vi_webp/{}/maxresdefault.webp?sqp=rotated&rs=new",
                source.source_id
            ));
        }
        if self.download_metadata_changed.load(Ordering::SeqCst)
            && let Some(source) = &mut downloaded_metadata
        {
            source.description = Some("下载时发现资料变化".into());
        }
        Ok(DownloadedVideo {
            source_metadata: downloaded_metadata,
            created_by_download: !self.reuse_existing_video.load(Ordering::SeqCst),
            path,
            title: "不可覆盖冻结标题".into(),
            description: "不可覆盖冻结简介".into(),
            width: Some(1920),
            height: Some(1080),
            duration: Some(1200.0),
        })
    }
    fn reference(
        &self,
        video: &Path,
        output: &Path,
        _: &DownloadOptions,
        _: &AtomicBool,
    ) -> Result<()> {
        assert!(video.is_file());
        self.calls.lock().unwrap().push("frame");
        if self.frame_failure.load(Ordering::SeqCst) {
            return Err(Error::business("reference_failed", "合成取帧失败"));
        }
        std::fs::write(output, b"synthetic-frame")?;
        Ok(())
    }
    fn import_image(&self, source: &Path, target: &Path, _: ImageKind) -> Result<()> {
        self.calls.lock().unwrap().push("import");
        std::fs::copy(source, target)?;
        Ok(())
    }
    fn preview(&self, _: &Path) -> Result<String> {
        Ok(String::new())
    }
    fn ai_reference(&self, path: &Path) -> Result<Vec<u8>> {
        Ok(std::fs::read(path)?)
    }
    fn save_cover(&self, _: &[u8], _: &Path) -> Result<PathBuf> {
        panic!("separate native adapter")
    }
    fn save_badged_cover(
        &self,
        raw: &[u8],
        badge: Option<crate::publisher::CoverBadge>,
        cover_version: u32,
        layout: &str,
        folder: &Path,
    ) -> Result<PathBuf> {
        assert!(self.generated_publication.load(Ordering::SeqCst));
        assert_eq!(raw, b"f");
        assert_eq!(badge, Some(crate::publisher::CoverBadge::Hot));
        assert_eq!(cover_version, 8);
        assert_eq!(layout, "split");
        self.calls.lock().unwrap().push("badge");
        let cover = folder.join("cover.jpg");
        std::fs::write(&cover, b"synthetic 16:9 cover with badge")?;
        Ok(cover)
    }
    fn save_branding(&self, _: &[u8], _: &Path, _: BrandingImage) -> Result<PathBuf> {
        panic!("no branding")
    }
}
fn fixture() -> (tempfile::TempDir, PublisherDesktop, Arc<Pipeline>, String) {
    let temp = tempfile::tempdir().unwrap();
    let pipeline = Arc::new(Pipeline::default());
    let account = DesktopAccount::open(
        &temp.path().join("account"),
        Arc::new(Secrets::default()),
        Arc::new(Catalog(
            Accounts(Mutex::new("one".into())),
            Some(pipeline.clone()),
        )),
    )
    .unwrap();
    account
        .configure("https://platform.example.test", "")
        .unwrap();
    let other = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("out"),
        pipeline.clone(),
        other.clone(),
        pipeline.clone(),
        other,
    );
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .set_secret(
            "google_client",
            Some(&GoogleClient {
                client_id: "synthetic.apps.googleusercontent.com".into(),
                client_secret: "synthetic-secret".into(),
            }),
        )
        .unwrap();
    let account = GooglePool::new(&store)
        .register(
            &GoogleToken {
                access_token: "synthetic".into(),
                refresh_token: "synthetic".into(),
                expires_at: now() + 3600.0,
                expires_in: 3600,
                scope: String::new(),
                token_type: "Bearer".into(),
            },
            vec![Channel {
                id: "UC-one".into(),
                name: "频道一".into(),
                ..Default::default()
            }],
            "",
        )
        .unwrap();
    desktop
        .automation_command(AutomationCommand::Save {
            config: AutomationConfig {
                selection_defaults: None,
                channels: vec![AutomationChannel {
                    theater: Default::default(),
                    selection_override: None,
                    account_id: account,
                    channel_id: "UC-one".into(),
                    application_id: String::new(),
                    account_label: String::new(),
                    channel_name: String::new(),
                    target: 1,
                    genre: None,
                    visibility: Visibility::Private,
                    audience: Audience::General,
                }],
            },
        })
        .unwrap();
    desktop
        .publication_command(crate::publisher::PublicationCommand::Save {
            scope: String::new(),
            revision: 0,
            profile: Some(crate::publisher::PublicationProfile {
                template: "这是自己的频道说明".into(),
                ..Default::default()
            }),
        })
        .unwrap();
    let scope = desktop.snapshot().unwrap().account.session_scope.unwrap();
    (temp, desktop, pipeline, scope)
}
fn prepare(desktop: &PublisherDesktop, scope: &str) -> AutomationBatch {
    desktop
        .automation_command(AutomationCommand::Prepare {
            screen_sources: false,
            pipeline_version: None,
            request: new_id(),
            scope: scope.into(),
        })
        .unwrap()
        .automation
        .batch
        .unwrap()
}
// Simulate a saved v3 preview created before the source recovery policy existed.
fn legacy_source_policy(desktop: &PublisherDesktop, batch: &AutomationBatch) {
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    assert_eq!(
        db.execute(
            "DELETE FROM automation_settings WHERE id<0 AND json_extract(body,'$.batch')=?1",
            [&batch.id]
        )
        .unwrap(),
        1
    );
}
fn confirm(desktop: &PublisherDesktop, batch: &AutomationBatch) {
    desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id.clone(),
            revision: batch.revision,
            digest: batch.digest.clone(),
            rights: true,
            reviewed: true,
            baselines: vec![DailyBaseline {
                channel_id: "UC-one".into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        })
        .unwrap();
}
#[test]
fn cancelled_after_preview_commit_releases_claim_without_starting_a_job() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let batch = prepare(&desktop, &scope);
    desktop
        .automation_command(AutomationCommand::CancelPreparation {
            request: batch.request_id,
        })
        .unwrap();
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(
        snapshot.automation.unwrap().batch.unwrap().state,
        AutomationState::Ended
    );
    assert!(snapshot.jobs.is_empty());
    assert!(pipeline.calls.lock().unwrap().is_empty());
}
#[test]
fn countdown_cancel_creates_no_job_and_safe_exit_is_available() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let batch = prepare(&desktop, &scope);
    confirm(&desktop, &batch);
    assert!(desktop.snapshot().unwrap().background_work.tasks);
    assert!(desktop.snapshot().unwrap().automation.unwrap().seconds_left >= 9);
    desktop
        .automation_command(AutomationCommand::Control {
            id: batch.id,
            revision: batch.revision,
            action: AutomationControl::Cancel,
        })
        .unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    assert!(pipeline.calls.lock().unwrap().is_empty());
}
#[test]
fn real_ten_second_countdown_drives_frozen_download_upload_and_single_daily_count() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let batch = prepare(&desktop, &scope);
    let at = Instant::now();
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(16);
    loop {
        let snapshot = desktop.snapshot().unwrap();
        if !snapshot.background_work.tasks {
            break;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(at.elapsed() >= Duration::from_secs(10));
    let snapshot = desktop.snapshot().unwrap();
    let automation = snapshot.automation.unwrap();
    assert_eq!(
        automation.batch.as_ref().unwrap().state,
        AutomationState::Completed,
        "{:?}",
        automation.batch
    );
    assert_eq!(snapshot.jobs.len(), 1);
    let job = &snapshot.jobs[0].job;
    assert_eq!(job.state, JobState::Done);
    assert_eq!(job.title, batch.members[0].resource.title);
    assert!(job.description.ends_with("这是自己的频道说明"));
    assert_eq!(job.resource.as_ref().unwrap().description, "对应资源简介");
    assert!(!job.description.contains("对应资源简介"));
    assert_eq!(job.channel_id, "UC-one");
    assert_eq!(job.actual_visibility, Some(Visibility::Private));
    assert_eq!(automation.daily[0].uploaded, 1);
    assert_eq!(automation.daily[0].remaining, 0);
    let calls = pipeline.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|n| **n == "download").count(), 1);
    assert_eq!(calls.iter().filter(|n| **n == "create").count(), 1);
    assert_eq!(calls.iter().filter(|n| **n == "thumbnail").count(), 1);
    drop(calls);
    let next = prepare(&desktop, &scope);
    assert!(next.members.is_empty());
}

#[test]
fn executing_cancel_safely_pauses_retains_partial_and_requires_explicit_resume() {
    let (_temp, desktop, pipeline, scope) = fixture();
    pipeline.hold_download.store(true, Ordering::SeqCst);
    let batch = prepare(&desktop, &scope);
    confirm(&desktop, &batch);
    let deadline = Instant::now() + Duration::from_secs(15);
    while !pipeline.download_started.load(Ordering::SeqCst) {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    desktop
        .automation_command(AutomationCommand::Control {
            id: batch.id.clone(),
            revision: batch.revision,
            action: AutomationControl::Cancel,
        })
        .unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let snapshot = desktop.snapshot().unwrap();
    assert!(snapshot.account.logged_in);
    assert_eq!(snapshot.jobs.len(), 1);
    let id = snapshot.jobs[0].job.id.clone();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let folder = store.folder(&id).unwrap();
    assert_eq!(
        std::fs::read(
            folder
                .read_dir()
                .unwrap()
                .map(|entry| entry.unwrap().path().join("video.part"))
                .find(|path| path.is_file())
                .expect("the owned staging fragment")
        )
        .unwrap(),
        b"partial"
    );
    assert!(folder.join("cover.jpg").is_file());
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
    pipeline.hold_download.store(false, Ordering::SeqCst);
    let batch = snapshot.automation.unwrap().batch.unwrap();
    assert_eq!(batch.state, AutomationState::Paused);
    desktop
        .automation_command(AutomationCommand::Control {
            id: batch.id,
            revision: batch.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(20));
    }
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(snapshot.jobs.len(), 1);
    assert_eq!(snapshot.jobs[0].job.id, id);
    assert_eq!(snapshot.jobs[0].job.state, JobState::Done);
    assert_eq!(snapshot.automation.unwrap().daily[0].uploaded, 1);
    assert_eq!(
        pipeline
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|n| **n == "create")
            .count(),
        1
    );
    assert_eq!(
        pipeline
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|n| **n == "poster")
            .count(),
        1
    );
}

#[test]
fn manual_work_after_pause_cannot_reapprove_or_overwrite_later_metadata() {
    let (_temp, desktop, _pipeline, scope) = fixture();
    let batch = prepare(&desktop, &scope);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .confirm_automation(
            &batch.id,
            batch.revision,
            &batch.digest,
            true,
            true,
            &[DailyBaseline {
                channel_id: "UC-one".into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        )
        .unwrap();
    store
        .mutate_automation(&batch.id, |batch| {
            batch.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let job = store
        .automation_job(&batch.id, &batch.members[0].id)
        .unwrap();
    store
        .mutate_automation(&batch.id, |batch| {
            batch.state = AutomationState::Paused;
            batch.members[0].state = MemberState::Attention;
            Ok(())
        })
        .unwrap();
    store
        .update(&job.id, |job| {
            job.state = JobState::Paused;
            job.title = "用户后续手动修改".into();
            Ok(())
        })
        .unwrap();
    assert_eq!(
        desktop.run_job(&job.id, Action::Download).unwrap_err().code,
        "automation_job_readonly"
    );
    assert_eq!(store.get(&job.id).unwrap().title, "用户后续手动修改");
    store
        .mutate_automation(&batch.id, |batch| {
            batch.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    assert!(
        store
            .automation_job(&batch.id, &batch.members[0].id)
            .is_err()
    );
    assert_eq!(store.get(&job.id).unwrap().title, "用户后续手动修改");
}

fn audit_seed_paused_member(
    desktop: &PublisherDesktop,
    scope: &str,
) -> (Arc<Workspace>, AutomationBatch, Job) {
    let plan = prepare(desktop, scope);
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .confirm_automation(
            &plan.id,
            plan.revision,
            &plan.digest,
            true,
            true,
            &[DailyBaseline {
                channel_id: "UC-one".into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        )
        .unwrap();
    store
        .mutate_automation(&plan.id, |b| {
            b.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let job = store.automation_job(&plan.id, &plan.members[0].id).unwrap();
    (store, plan, job)
}
fn audit_resume_and_wait(desktop: &PublisherDesktop, plan: &AutomationBatch) {
    let current = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .batch
        .unwrap();
    desktop
        .automation_command(AutomationCommand::Control {
            id: plan.id.clone(),
            revision: current.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(16);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline, "audit resume deadline");
        std::thread::sleep(Duration::from_millis(10));
    }
}
#[test]
fn audit_old_resumable_session_cannot_transfer_when_today_target_is_full() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let folder = store.folder(&job.id).unwrap();
    let video = folder.join("video.mp4");
    let cover = folder.join("cover.jpg");
    std::fs::write(&video, b"synthetic-video").unwrap();
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let job = store
        .update(&job.id, |j| {
            j.video_path = video.to_string_lossy().into();
            j.cover_path = cover.to_string_lossy().into();
            j.created = plan.created_at - 86400.0;
            j.state = JobState::Paused;
            j.stage = Stage::Uploading;
            Ok(())
        })
        .unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&UploadSession {
                url: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=old-session"
                    .into(),
                ..Default::default()
            }),
        )
        .unwrap();
    let already = store
        .add(Job {
            channel_id: "UC-one".into(),
            youtube_id: "REMOTE00002".into(),
            ..Default::default()
        })
        .unwrap();
    store.record_uploaded(&already).unwrap();
    store
        .mutate_automation(&plan.id, |b| {
            b.state = AutomationState::Paused;
            b.members[0].state = MemberState::Attention;
            b.members[0].job_fingerprint = Some(job_fingerprint(&job)?);
            Ok(())
        })
        .unwrap();
    assert_eq!(
        store
            .automation_daily(&store.automation_config().unwrap().channels)
            .unwrap()[0]
            .uploaded,
        1
    );
    audit_resume_and_wait(&desktop, &plan);
    let calls = pipeline.calls.lock().unwrap();
    assert!(
        !calls.contains(&"chunk"),
        "daily target already filled, transferred operations {calls:?}"
    );
    drop(calls);
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Paused);
    assert_eq!(
        store.get(&job.id).unwrap().error_code,
        "automation_daily_limit"
    );
    let batch = store.automation_batch().unwrap().unwrap();
    assert_eq!(batch.state, AutomationState::Paused);
    assert_eq!(batch.members[0].state, MemberState::Attention);
}
#[test]
fn audit_crash_after_job_complete_reconciles_batch_without_republishing() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    store
        .update(&job.id, |job| {
            job.state = JobState::Done;
            job.stage = Stage::Complete;
            job.youtube_id = "REMOTE00001".into();
            job.actual_visibility = Some(Visibility::Private);
            Ok(())
        })
        .unwrap();
    // Crash after execute persisted Done, before finish_automation_job persisted its member.
    store.recover_automation(true).unwrap();
    audit_resume_and_wait(&desktop, &plan);
    let batch = desktop
        .snapshot()
        .unwrap()
        .automation
        .unwrap()
        .batch
        .unwrap();
    assert_eq!(
        batch.state,
        AutomationState::Completed,
        "completed job must reconcile, members {:?}",
        batch.members
    );
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
}

fn audit_fixture_with_catalog(
    gateway: Arc<dyn AccountGateway>,
) -> (tempfile::TempDir, PublisherDesktop, Arc<Pipeline>, String) {
    let temp = tempfile::tempdir().unwrap();
    let account = DesktopAccount::open(
        &temp.path().join("account"),
        Arc::new(Secrets::default()),
        gateway,
    )
    .unwrap();
    account
        .configure("https://platform.example.test", "")
        .unwrap();
    let pipeline = Arc::new(Pipeline::default());
    let other = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("out"),
        pipeline.clone(),
        other.clone(),
        pipeline.clone(),
        other,
    );
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .save_publication_profile(
            "",
            0,
            Some(crate::publisher::PublicationProfile {
                template: "这是自己的频道说明".into(),
                ..Default::default()
            }),
        )
        .unwrap();
    store
        .set_secret(
            "google_client",
            Some(&GoogleClient {
                client_id: "synthetic.apps.googleusercontent.com".into(),
                client_secret: "synthetic-secret".into(),
            }),
        )
        .unwrap();
    let account = GooglePool::new(&store)
        .register(
            &GoogleToken {
                access_token: "synthetic".into(),
                refresh_token: "synthetic".into(),
                expires_at: now() + 3600.0,
                expires_in: 3600,
                scope: String::new(),
                token_type: "Bearer".into(),
            },
            vec![Channel {
                id: "UC-one".into(),
                name: "频道一".into(),
                ..Default::default()
            }],
            "",
        )
        .unwrap();
    desktop
        .automation_command(AutomationCommand::Save {
            config: AutomationConfig {
                selection_defaults: None,
                channels: vec![AutomationChannel {
                    theater: Default::default(),
                    selection_override: None,
                    account_id: account,
                    channel_id: "UC-one".into(),
                    application_id: String::new(),
                    account_label: String::new(),
                    channel_name: String::new(),
                    target: 1,
                    genre: None,
                    visibility: Visibility::Private,
                    audience: Audience::General,
                }],
            },
        })
        .unwrap();
    let scope = desktop.snapshot().unwrap().account.session_scope.unwrap();
    (temp, desktop, pipeline, scope)
}

struct AuditWithdrawnCatalog {
    base: Catalog,
    withdrawn: Arc<AtomicBool>,
}
impl AccountGateway for AuditWithdrawnCatalog {
    fn request(
        &self,
        o: &str,
        p: &str,
        m: &str,
        path: &str,
        b: Option<&Value>,
        t: Option<&str>,
    ) -> Result<AccountReply> {
        self.base.request(o, p, m, path, b, t)
    }
    fn resource_get(
        &self,
        r: ResourceHttpRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<ResourceHttpReply> {
        let path = r.path.to_owned();
        let mut reply = self.base.resource_get(r, stop)?;
        if self.withdrawn.load(Ordering::SeqCst) && reply.body["data"]["items"].is_array() {
            if path.contains("videoId=AAAAAAAAAAA") {
                reply.body["data"]["items"] = json!([]);
                reply.body["data"]["total"] = json!(0);
            } else {
                reply.body["data"]["items"][0]["id"] = json!("BBBBBBBBBBB");
                reply.body["data"]["items"][0]["url"] =
                    json!("https://www.youtube.com/watch?v=BBBBBBBBBBB");
                reply.body["data"]["items"][0]["thumbnail"] =
                    json!("https://i.ytimg.com/vi/BBBBBBBBBBB/hqdefault.jpg");
            }
        }
        Ok(reply)
    }
}
#[test]
fn audit_withdrawn_source_can_be_replaced_only_in_a_new_confirmation_preview() {
    let withdrawn = Arc::new(AtomicBool::new(false));
    let gateway = Arc::new(AuditWithdrawnCatalog {
        base: Catalog(Accounts(Mutex::new("one".into())), None),
        withdrawn: withdrawn.clone(),
    });
    let (_temp, desktop, _pipeline, scope) = audit_fixture_with_catalog(gateway);
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    store
        .update(&job.id, |j| {
            j.state = JobState::Error;
            j.error_code = "resource_not_found".into();
            j.message = "资源已撤回".into();
            Ok(())
        })
        .unwrap();
    store
        .mutate_automation(&plan.id, |b| {
            b.state = AutomationState::Paused;
            b.members[0].state = MemberState::Attention;
            Ok(())
        })
        .unwrap();
    store.end_automation(&plan.id).unwrap();
    withdrawn.store(true, Ordering::SeqCst);
    let replacement = prepare(&desktop, &scope);
    assert_eq!(replacement.members.len(), 1);
    assert_eq!(
        replacement.members[0].resource.id, "BBBBBBBBBBB",
        "new preview must offer the available replacement instead of rescheduling the withdrawn source"
    );
    let usage = store.resource_usage().unwrap();
    let original = usage
        .iter()
        .find(|usage| usage.resource_id == "AAAAAAAAAAA")
        .unwrap();
    assert_eq!(original.job_id.as_deref(), Some(job.id.as_str()));
    assert_eq!(store.get(&job.id).unwrap().error_code, "resource_not_found");
    assert!(replacement.members[0].job_id.is_none());
}

fn resume_upload_checkpoint(store: &Workspace, plan: &AutomationBatch, job: &Job) {
    let folder = store.folder(&job.id).unwrap();
    let video = folder.join("video.mp4");
    let cover = folder.join("cover.jpg");
    std::fs::write(&video, b"synthetic-video").unwrap();
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let job = store
        .update(&job.id, |job| {
            job.video_path = video.to_string_lossy().into();
            job.cover_path = cover.to_string_lossy().into();
            job.state = JobState::Paused;
            job.stage = Stage::Uploading;
            Ok(())
        })
        .unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&UploadSession {
                url: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=synthetic"
                    .into(),
                ..Default::default()
            }),
        )
        .unwrap();
    store
        .mutate_automation(&plan.id, |batch| {
            batch.state = AutomationState::Paused;
            batch.members[0].state = MemberState::Attention;
            batch.members[0].job_fingerprint = Some(job_fingerprint(&job)?);
            Ok(())
        })
        .unwrap();
}

#[test]
fn completed_transfer_releases_automatic_queue_while_youtube_processes_video() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    resume_upload_checkpoint(&store, &plan, &job);
    pipeline.completed_session.store(true, Ordering::SeqCst);
    audit_resume_and_wait(&desktop, &plan);
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
    assert!(!desktop.snapshot().unwrap().background_work.tasks);
    let calls = pipeline.calls.lock().unwrap();
    assert_eq!(
        calls.iter().filter(|name| **name == "processing").count(),
        1
    );
    assert_eq!(calls.iter().filter(|name| **name == "publish").count(), 1);
    assert!(!calls.contains(&"create"));
    assert!(!calls.contains(&"chunk"));
}

#[test]
fn completed_old_session_can_finish_readback_and_publication_when_daily_target_is_full() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    resume_upload_checkpoint(&store, &plan, &job);
    pipeline.completed_session.store(true, Ordering::SeqCst);
    let other = store
        .add(Job {
            channel_id: "UC-one".into(),
            youtube_id: "REMOTE00002".into(),
            ..Default::default()
        })
        .unwrap();
    store.record_uploaded(&other).unwrap();
    audit_resume_and_wait(&desktop, &plan);
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
    let calls = pipeline.calls.lock().unwrap();
    assert!(calls.contains(&"status"));
    assert!(calls.contains(&"processing"));
    assert!(calls.contains(&"publish"));
    assert!(!calls.contains(&"create"));
    assert!(!calls.contains(&"chunk"));
}

#[test]
fn old_session_uses_its_own_unknown_slot_and_only_fills_the_last_daily_slot() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let mut config = store.automation_config().unwrap();
    config.channels[0].target = 3;
    store.save_automation_config(&config).unwrap();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    resume_upload_checkpoint(&store, &plan, &job);
    for video in ["REMOTE00002", "REMOTE00003"] {
        let other = store
            .add(Job {
                channel_id: "UC-one".into(),
                youtube_id: video.into(),
                ..Default::default()
            })
            .unwrap();
        store.record_uploaded(&other).unwrap();
    }
    let counts = store.automation_daily(&config.channels).unwrap();
    assert_eq!(
        (counts[0].uploaded, counts[0].unknown, counts[0].remaining),
        (2, 1, 0)
    );
    audit_resume_and_wait(&desktop, &plan);
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
    let counts = store.automation_daily(&config.channels).unwrap();
    assert_eq!(
        (counts[0].uploaded, counts[0].unknown, counts[0].remaining),
        (3, 0, 0)
    );
    let calls = pipeline.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| **call == "chunk").count(), 1);
    assert!(!calls.contains(&"create"));
}

#[test]
fn upload_repair_original_batch_finishes_verified_local_checkpoint_without_google() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let slot = format!("upload_{}", job.id);
    store
        .set_secret(&slot, Some(&UploadSession::default()))
        .unwrap();
    store
        .update(&job.id, |j| {
            j.youtube_id = "REMOTE00001".into();
            j.actual_visibility = Some(j.visibility);
            j.cover_uploaded = true;
            j.stage = Stage::Complete;
            j.state = JobState::Paused;
            Ok(())
        })
        .unwrap();
    store.recover_automation(true).unwrap();
    audit_resume_and_wait(&desktop, &plan);
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
    assert!(store.secret::<UploadSession>(&slot).unwrap().is_none());
    assert_eq!(
        store.automation_batch().unwrap().unwrap().members[0].state,
        MemberState::Done
    );
    assert!(pipeline.calls.lock().unwrap().is_empty());
}

#[test]
fn complete_remote_checkpoint_reconciles_even_if_crash_preceded_local_done_state() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    store
        .update(&job.id, |job| {
            job.youtube_id = "REMOTE00001".into();
            job.actual_visibility = Some(Visibility::Private);
            job.stage = Stage::Complete;
            job.state = JobState::Running;
            Ok(())
        })
        .unwrap();
    store.recover_automation(true).unwrap();
    store
        .update(&job.id, |job| {
            job.state = JobState::Paused;
            Ok(())
        })
        .unwrap();
    audit_resume_and_wait(&desktop, &plan);
    assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
    let batch = store.automation_batch().unwrap().unwrap();
    assert_eq!(batch.state, AutomationState::Completed);
    assert_eq!(batch.members[0].state, MemberState::Done);
    assert!(pipeline.calls.lock().unwrap().is_empty());
}

#[test]
fn new_plan_keeps_previous_failed_jobs_and_files_in_the_original_batch() {
    for (code, downloaded) in [
        ("download_connection_timeout", false),
        ("resource_not_found", true),
    ] {
        let withdrawn = Arc::new(AtomicBool::new(false));
        let gateway = Arc::new(AuditWithdrawnCatalog {
            base: Catalog(Accounts(Mutex::new("one".into())), None),
            withdrawn: withdrawn.clone(),
        });
        let (_temp, desktop, _pipeline, scope) = audit_fixture_with_catalog(gateway);
        let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
        let video = store.folder(&job.id).unwrap().join("video.mp4");
        if downloaded {
            std::fs::write(&video, b"retained-video").unwrap();
        }
        store
            .update(&job.id, |job| {
                job.state = JobState::Error;
                job.error_code = code.into();
                if downloaded {
                    job.video_path = video.to_string_lossy().into();
                }
                Ok(())
            })
            .unwrap();
        store
            .mutate_automation(&plan.id, |batch| {
                batch.state = AutomationState::Paused;
                Ok(())
            })
            .unwrap();
        store.end_automation(&plan.id).unwrap();
        withdrawn.store(true, Ordering::SeqCst);
        let next = prepare(&desktop, &scope);
        assert_eq!(next.members.len(), 1);
        assert_eq!(next.members[0].resource.id, "BBBBBBBBBBB");
        assert!(next.members[0].job_id.is_none());
        // Historical jobs can predate the marker. Their persistent batch still owns them.
        store
            .update(&job.id, |j| {
                j.automation_member = None;
                Ok(())
            })
            .unwrap();
        assert!(store.batch_owned_job_ids().unwrap().contains(&job.id));
        let original = desktop
            .automation_command(AutomationCommand::JobBatch {
                job: job.id.clone(),
            })
            .unwrap();
        assert_eq!(original.automation.batch.unwrap().id, plan.id);
        assert_eq!(store.automation_batch().unwrap().unwrap().id, next.id);
        let previous = store.get(&job.id).unwrap();
        assert_eq!(previous.state, JobState::Error);
        assert_eq!(previous.error_code, code);
        if downloaded {
            assert_eq!(
                std::fs::read(&previous.video_path).unwrap(),
                b"retained-video"
            );
        }
        assert_eq!(
            store
                .resource_usage()
                .unwrap()
                .iter()
                .filter(|usage| usage.resource_id == "AAAAAAAAAAA")
                .count(),
            1
        );
    }
}

#[test]
fn completed_checkpoint_with_different_confirmed_visibility_requires_attention() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let job = store
        .update(&job.id, |job| {
            job.youtube_id = "REMOTE00001".into();
            job.visibility = Visibility::Public;
            job.actual_visibility = Some(Visibility::Public);
            job.stage = Stage::Complete;
            job.state = JobState::Done;
            Ok(())
        })
        .unwrap();
    store
        .mutate_automation(&plan.id, |batch| {
            batch.state = AutomationState::Paused;
            batch.members[0].state = MemberState::Attention;
            batch.members[0].job_fingerprint = Some(job_fingerprint(&job)?);
            Ok(())
        })
        .unwrap();
    audit_resume_and_wait(&desktop, &plan);
    let batch = store.automation_batch().unwrap().unwrap();
    assert_eq!(batch.state, AutomationState::Attention);
    assert_eq!(batch.members[0].state, MemberState::Attention);
    assert!(batch.members[0].message.contains("尚未完整核验"));
    assert!(pipeline.calls.lock().unwrap().is_empty());
}

#[test]
fn manual_resource_entry_creates_a_bound_draft_and_requires_explicit_publication() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let target = store.automation_config().unwrap().channels[0].clone();
    let add = || {
        desktop
            .automation_command(AutomationCommand::Manual {
                theater: Default::default(),
                material_mode: None,
                request: new_id(),
                scope: scope.clone(),
                resource: "AAAAAAAAAAA".into(),
                account: target.account_id.clone(),
                channel: target.channel_id.clone(),
                source_mode: None,
            })
            .unwrap()
            .job_id
            .unwrap()
    };
    let first = add();
    assert_eq!(add(), first);
    let job = store.get(&first).unwrap();
    assert_eq!(
        job.source_url,
        "https://www.youtube.com/watch?v=AAAAAAAAAAA"
    );
    assert_eq!(job.title, "山野影像 · 合成资源");
    assert!(
        job.description.is_empty(),
        "manual addition must wait for explicit application"
    );
    assert_eq!(job.resource.as_ref().unwrap().description, "对应资源简介");
    assert!(!job.description.contains("对应资源简介"));
    assert_eq!(job.google_account_id, target.account_id);
    assert_eq!(job.channel_id, target.channel_id);
    assert_eq!(job.state, JobState::Draft);
    assert!(job.action.is_none());
    assert!(!job.rights && !job.reviewed);
    assert!(!desktop.snapshot().unwrap().background_work.tasks);
    assert!(pipeline.calls.lock().unwrap().is_empty());
}
