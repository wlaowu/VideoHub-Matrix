use super::super::google_applications::tests::TestStorage as Secrets;
use super::*;
mod automation;
mod publish_preflight;
mod youtube_workspace;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    time::{Duration, Instant},
};
#[derive(Default)]
struct Factory(Mutex<BTreeMap<PathBuf, Arc<Secrets>>>);
impl WorkspaceSecrets for Factory {
    fn workspace(&self, path: &Path) -> Arc<dyn SecretStorage> {
        self.0
            .lock()
            .unwrap()
            .entry(path.to_path_buf())
            .or_default()
            .clone()
    }
    fn legacy(&self) -> Arc<dyn SecretStorage> {
        panic!("not claiming")
    }
}
struct Accounts(Mutex<String>);
impl AccountGateway for Accounts {
    fn request(
        &self,
        _: &str,
        _: &str,
        _: &str,
        path: &str,
        _: Option<&Value>,
        _: Option<&str>,
    ) -> Result<AccountReply> {
        if self.0.lock().unwrap().as_str() == "!expired" {
            return Ok(AccountReply {
                status: 401,
                body: json!({"code":"SESSION_EXPIRED"}),
            });
        }
        let data = if path.ends_with("logout") {
            json!({"productId":"publisher","loggedOut":true})
        } else {
            json!({"productId":"publisher","account":{"id":self.0.lock().unwrap().clone(),"email":"person@example.test"},"session":{"id":"synthetic","expiresAt":"2099-01-01T00:00:00Z"},"access":{"state":"active","expiresAt":null,"operatorExempt":false,"canStart":true},"sessionToken":"a".repeat(64)})
        };
        Ok(AccountReply {
            status: 200,
            body: json!({"protocolVersion":5,"productsVersion":1,"profile":"staging","data":data}),
        })
    }
}
#[derive(Default)]
struct Adapters {
    accept_test_image: bool,
    hold: AtomicBool,
    started: AtomicBool,
    finished: AtomicUsize,
    hold_download: AtomicBool,
    finish_download: AtomicBool,
    download_started: AtomicBool,
    metadata_probes: AtomicUsize,
    source_login_scopes: Mutex<Vec<Option<PathBuf>>>,
    screening_calls: Mutex<Vec<String>>,
    probe_limits: Mutex<Vec<Option<std::time::Duration>>>,
    inline_failure: Mutex<Option<&'static str>>,
    screening_results: Mutex<std::collections::VecDeque<&'static str>>,
    hold_screening: AtomicBool,
    change_after_screening: AtomicBool,
    challenge_first_transfer: AtomicBool,
    hold_upload: AtomicBool,
    hold_batch_channels: AtomicBool,
    mock_upload_channel: Mutex<Option<String>>,
    mixed_materials: AtomicBool,
    managed_content_rejected: AtomicBool,
    managed_generation_posts: AtomicUsize,
    mixed_poster_missing: AtomicBool,
    mixed_text: Mutex<Option<Value>>,
    mixed_image: Mutex<Option<Value>>,
    complete_upload: AtomicBool,
    two_uploads: AtomicBool,
    release_first_upload: AtomicBool,
    upload_number: AtomicUsize,
    upload_started: AtomicBool,
    hold_image: AtomicBool,
    image_started: AtomicBool,
    scan_enabled: AtomicBool,
    scan_calls: Mutex<Vec<&'static str>>,
}
impl AiGateway for Adapters {
    fn direct_generation(
        &self,
        connection: &AiConnection,
        operation: crate::publisher::DirectAiOperation<'_>,
        payload: &Value,
        key: &str,
        _: &crate::publisher::AiHeaderReceipt<'_>,
        stop: &AtomicBool,
    ) -> Result<Value> {
        use crate::publisher::DirectAiOperation;
        match operation {
            DirectAiOperation::Chat if self.mixed_materials.load(Ordering::SeqCst) => {
                *self.mixed_text.lock().unwrap() = Some(payload.clone());
                let text = json!({
                    "track":"female_romance","title":"她循著一封舊信揭開整座府邸的秘密",
                    "plot_summary":"她重返家鄉後發現了一封舊信。","hashtags":["#短劇"],
                    "keywords":["商戰故事"],"cover_badge":"HOT","cover_headline":"舊信藏真相",
                    "cover_scene_prompt":"She discovers a letter under cold moonlight."
                });
                Ok(
                    json!({"choices":[{"finish_reason":"stop","message":{"content":text.to_string()}}]}),
                )
            }
            DirectAiOperation::Image(reference) if self.mixed_materials.load(Ordering::SeqCst) => {
                assert!(reference.is_none());
                *self.mixed_image.lock().unwrap() = Some(payload.clone());
                Ok(json!({"data":[{"b64_json":"c3ludGhldGljIGNvdmVy"}]}))
            }
            DirectAiOperation::Text if self.managed_content_rejected.load(Ordering::SeqCst) => {
                self.managed_generation_posts.fetch_add(1, Ordering::SeqCst);
                Err(crate::publisher::generation_http_failure(
                    400,
                    &json!({
                        "error": {"code": "content_policy_violation"}
                    }),
                ))
            }
            DirectAiOperation::Text => self.response(connection, payload, key, stop),
            DirectAiOperation::Image(reference) => {
                self.image(connection, payload, reference, key, stop)
            }
            DirectAiOperation::Chat => Err(Error::business(
                "ai_protocol_unavailable",
                "合成 Chat 不可用",
            )),
        }
    }

    fn models(&self, connection: &AiConnection, _: AiProbe, stop: &AtomicBool) -> Result<Value> {
        assert_eq!(connection.key, "key-for-one");
        self.started.store(true, Ordering::SeqCst);
        while self.hold.load(Ordering::SeqCst) && !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(2));
        }
        self.finished.fetch_add(1, Ordering::SeqCst);
        if stop.load(Ordering::SeqCst) {
            return Err(super::super::media::cancelled());
        }
        Ok(
            json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"poster","capabilities":["image"]}]}),
        )
    }
    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("no import")
    }
    fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
        panic!("no generation")
    }
    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        stop: &AtomicBool,
    ) -> Result<Value> {
        self.image_started.store(true, Ordering::SeqCst);
        while self.hold_image.load(Ordering::SeqCst) && !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(
            stop.load(Ordering::SeqCst),
            "this fixture only cancels generation"
        );
        Err(super::super::media::cancelled())
    }
}
impl StatusGateway for Adapters {
    fn perform(&self, _: &AiConnection, _: StatusOperation, _: &AtomicBool) -> Result<Value> {
        panic!("sync defaults off")
    }
}
impl GoogleGateway for Adapters {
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
        panic!("no token")
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        panic!("no token")
    }
    fn perform(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        stop: &AtomicBool,
    ) -> Result<GoogleReply> {
        if matches!(operation, GoogleOperation::ChannelsMine { .. })
            && std::thread::current().name() == Some("publisher-workspace-queue")
            && self.hold_batch_channels.load(Ordering::SeqCst)
        {
            while !stop.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(2));
            }
            return Err(super::super::media::cancelled());
        }
        if self.complete_upload.load(Ordering::SeqCst) {
            let mut reply = GoogleReply {
                status: 200,
                body: json!({}),
                location: String::new(),
                range: String::new(),
            };
            match operation {
                GoogleOperation::ChannelsMine { .. } => {
                    reply.body = json!({"items":[{"id":"UC-one","snippet":{"title":"合成频道"}}]});
                }
                GoogleOperation::CreateUpload { .. } => {
                    if self.two_uploads.load(Ordering::SeqCst) {
                        let index = self.upload_number.fetch_add(1, Ordering::SeqCst);
                        assert!(index < 2);
                        while index == 0 && !self.release_first_upload.load(Ordering::SeqCst) {
                            if stop.load(Ordering::SeqCst) {
                                return Err(super::super::media::cancelled());
                            }
                            std::thread::sleep(Duration::from_millis(2));
                        }
                    } else {
                        assert!(
                            !self.upload_started.swap(true, Ordering::SeqCst),
                            "duplicate mock upload"
                        );
                    }
                    reply.location = "https://www.googleapis.com/mock-session".into();
                }
                GoogleOperation::UploadStatus { .. } => reply.status = 308,
                GoogleOperation::UploadChunk {
                    offset,
                    size,
                    bytes,
                    ..
                } => {
                    assert_eq!(offset, 0);
                    assert_eq!(size as usize, bytes.len());
                    assert_eq!(bytes.as_slice(), b"synthetic video");
                    let index = self.upload_number.load(Ordering::SeqCst).max(1);
                    reply.body = json!({"id":format!("MOCKVIDEO{index:02}")});
                }
                GoogleOperation::Videos {
                    details: VideoDetails::Processing,
                    ids,
                } => {
                    reply.body = json!({"items":[{"id":ids[0],"snippet":{"channelId":"UC-one"},"processingDetails":{"processingStatus":"succeeded"}}]});
                }
                GoogleOperation::Thumbnail { bytes, .. } => {
                    assert_eq!(bytes.as_slice(), b"synthetic cover")
                }
                GoogleOperation::Publish { metadata } => {
                    let index = self.upload_number.load(Ordering::SeqCst).max(1);
                    assert_eq!(metadata["id"], format!("MOCKVIDEO{index:02}"));
                }
                GoogleOperation::Videos {
                    details: VideoDetails::Visibility,
                    ..
                } => {
                    reply.body = json!({"items":[{"status":{"privacyStatus":"private"}}]});
                }
                _ => panic!("unexpected Google operation during mock publish"),
            }
            return Ok(reply);
        }
        if self.hold_upload.load(Ordering::SeqCst) {
            if matches!(operation, GoogleOperation::CreateUpload { .. }) {
                self.upload_started.store(true, Ordering::SeqCst);
                while !stop.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(2));
                }
                return Err(super::super::media::cancelled());
            }
            assert!(matches!(operation, GoogleOperation::ChannelsMine { .. }));
            return Ok(GoogleReply {
                status: 200,
                body: json!({"items":[{"id":self.mock_upload_channel.lock().unwrap().as_deref().unwrap_or("UC-one"),"snippet":{"title":"合成频道"}}]}),
                location: String::new(),
                range: String::new(),
            });
        }
        assert!(
            self.scan_enabled.load(Ordering::SeqCst),
            "unexpected Google operation"
        );
        assert_eq!(connection.token, "scan-token");
        let (name, body) = match operation {
            GoogleOperation::ChannelsMine { .. } => (
                "channels",
                json!({"items":[{"id":"UC-one","snippet":{"title":"频道一"}}]}),
            ),
            GoogleOperation::ChannelUploads { channel } => {
                assert_eq!(channel, "UC-one");
                (
                    "uploads",
                    json!({"items":[{"id":"UC-one","contentDetails":{"relatedPlaylists":{"uploads":"UU-one"}}}]}),
                )
            }
            GoogleOperation::Playlist { playlist, page } => {
                assert_eq!(playlist, "UU-one");
                assert!(page.is_none());
                (
                    "playlist",
                    json!({"items":[{"contentDetails":{"videoId":"REMOTE00001"}}]}),
                )
            }
            GoogleOperation::Videos {
                ids,
                details: VideoDetails::Inventory,
            } => {
                assert_eq!(ids, ["REMOTE00001"]);
                (
                    "inventory",
                    json!({"items":[{"id":"REMOTE00001","snippet":{"channelId":"UC-one","tags":["videobuddy-source-ABCDEFGHIJK"]}}]}),
                )
            }
            _ => panic!("scan must not upload or mutate remote content"),
        };
        self.scan_calls.lock().unwrap().push(name);
        Ok(GoogleReply {
            status: 200,
            body,
            location: String::new(),
            range: String::new(),
        })
    }
}
impl Adapters {
    fn projected_source(
        &self,
        url: &str,
        _: &DownloadOptions,
        _: &AtomicBool,
    ) -> Result<crate::publisher::SourceMetadata> {
        Ok(crate::publisher::SourceMetadata {
            source_id: crate::publisher::video_id(url)?,
            title: Some("合成素材".into()),
            description: Some("合成简介".into()),
            thumbnail: self.mixed_materials.load(Ordering::SeqCst).then(|| {
                format!(
                    "https://i.ytimg.com/vi/{}/hqdefault.jpg",
                    crate::publisher::video_id(url).unwrap()
                )
            }),
            tags: Some(Vec::new()),
            channel: None,
            channel_url: None,
            identity: None,
            fetched_at: 1.0,
        })
    }
}
impl MediaTools for Adapters {
    fn validate_local_video(&self, path: &Path, _: &AtomicBool) -> Result<()> {
        let bytes = std::fs::read(path)?;
        if bytes.is_empty() || bytes == b"broken container" {
            return Err(Error::business("video_not_ready", "合成视频不能解码"));
        }
        Ok(())
    }
    fn source_metadata(
        &self,
        url: &str,
        options: &DownloadOptions,
        stop: &AtomicBool,
    ) -> Result<crate::publisher::SourceMetadata> {
        self.source_login_scopes
            .lock()
            .unwrap()
            .push(options.login_workspace.clone());
        self.metadata_probes.fetch_add(1, Ordering::SeqCst);
        self.probe_limits
            .lock()
            .unwrap()
            .push(options.preflight_timeout);
        self.screening_calls
            .lock()
            .unwrap()
            .push(crate::publisher::video_id(url)?);
        while self.hold_screening.load(Ordering::SeqCst) {
            if stop.load(Ordering::SeqCst) {
                return Err(super::super::media::cancelled());
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        if let Some(code) = self.screening_results.lock().unwrap().pop_front()
            && !code.is_empty()
        {
            return Err(Error::business(code, "合成来源拒绝访问"));
        }
        let mut result = self.projected_source(url, options, stop)?;
        if self.change_after_screening.load(Ordering::SeqCst) {
            result.title = Some("筛选时的标题".into());
        }
        Ok(result)
    }
    fn download_cover(
        &self,
        _: &str,
        folder: &Path,
        _: &DownloadOptions,
        _: &AtomicBool,
    ) -> Result<PathBuf> {
        if !self.mixed_materials.load(Ordering::SeqCst) {
            return Err(Error::business(
                "resource_image_unavailable",
                "当前图片读取能力未就绪，请更新后台。",
            ));
        }
        if self.mixed_poster_missing.load(Ordering::SeqCst) {
            return Err(Error::business("source_material_missing", "合成海报不可用"));
        }
        let poster = folder.join("cover.jpg");
        std::fs::write(&poster, b"synthetic source poster")?;
        Ok(poster)
    }
    fn scan(&self, url: &str, options: &DownloadOptions, _: &AtomicBool) -> Result<Value> {
        assert!(
            options.login_workspace.is_none(),
            "channel scanning must stay anonymous"
        );
        assert!(self.scan_enabled.load(Ordering::SeqCst));
        assert_eq!(url, "https://www.youtube.com/@synthetic/videos");
        self.scan_calls.lock().unwrap().push("scan");
        Ok(
            json!({"entries":[{"id":"ABCDEFGHIJK","ie_key":"Youtube","view_count":20000},{"id":"LMNOPQRSTUV","ie_key":"Youtube","view_count":15000},{"id":"ZYXWVUTSRQP","ie_key":"Youtube","view_count":10000},{"id":"THRESHOLD01","ie_key":"Youtube","view_count":5000}]}),
        )
    }
    fn download(
        &self,
        url: &str,
        folder: &Path,
        options: &DownloadOptions,
        stop: &AtomicBool,
        on_source: Option<&mut dyn FnMut(crate::publisher::SourceMetadata) -> Result<()>>,
        _: &mut dyn FnMut(DownloadProgress) -> Result<()>,
    ) -> Result<DownloadedVideo> {
        self.source_login_scopes
            .lock()
            .unwrap()
            .push(options.login_workspace.clone());
        if let Some(report) = on_source {
            if let Some(code) = self.inline_failure.lock().unwrap().take() {
                return Err(Error::business(code, "合成资料读取失败"));
            }
            report(self.projected_source(url, options, stop)?)?;
        }
        self.download_started.store(true, Ordering::SeqCst);
        if self.challenge_first_transfer.swap(false, Ordering::SeqCst) {
            return Err(Error::business(
                "download_bot_challenge",
                "合成下载阶段验证",
            ));
        }
        if self.finish_download.load(Ordering::SeqCst) {
            let path = folder.join("video.mp4");
            std::fs::write(&path, b"synthetic-video")?;
            return Ok(DownloadedVideo {
                source_metadata: Some(self.projected_source(url, options, stop)?),
                path,
                created_by_download: true,
                title: "合成素材".into(),
                description: "合成简介".into(),
                width: Some(320),
                height: Some(180),
                duration: Some(12.0),
            });
        }
        while self.hold_download.load(Ordering::SeqCst) && !stop.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(2));
        }
        assert!(
            stop.load(Ordering::SeqCst),
            "this fixture only cancels download"
        );
        Err(super::super::media::cancelled())
    }
    fn reference(&self, _: &Path, _: &Path, _: &DownloadOptions, _: &AtomicBool) -> Result<()> {
        panic!("no video")
    }
    fn import_image(&self, source: &Path, output: &Path, _: ImageKind) -> Result<()> {
        std::fs::copy(source, output)?;
        Ok(())
    }
    fn preview(&self, _: &Path) -> Result<String> {
        panic!("no preview")
    }
    fn ai_reference(&self, path: &Path) -> Result<Vec<u8>> {
        assert!(self.mixed_materials.load(Ordering::SeqCst), "no image");
        Ok(std::fs::read(path)?)
    }
    fn save_cover(&self, raw: &[u8], target: &Path) -> Result<PathBuf> {
        assert!(
            self.accept_test_image || self.mixed_materials.load(Ordering::SeqCst),
            "no image"
        );
        let path = target.join("cover.jpg");
        std::fs::write(&path, raw)?;
        Ok(path)
    }
    fn save_branding(&self, _: &[u8], _: &Path, _: BrandingImage) -> Result<PathBuf> {
        panic!("no image")
    }
}
fn wait(until: impl Fn() -> bool) {
    let end = Instant::now() + Duration::from_secs(3);
    while !until() {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn desktop_fixture() -> (
    tempfile::TempDir,
    Arc<Accounts>,
    Arc<Adapters>,
    PublisherDesktop,
) {
    let temp = tempfile::tempdir().unwrap();
    let accounts = Arc::new(Accounts(Mutex::new("one".into())));
    let account = DesktopAccount::open(
        &temp.path().join("account"),
        Arc::new(Secrets::default()),
        accounts.clone(),
    )
    .unwrap();
    account
        .configure("https://platform.example.test", "")
        .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("output"),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
    );
    (temp, accounts, adapters, desktop)
}
#[test]
fn branding_studio_target_is_explicit_authorized_and_keeps_default_selection() {
    let (_temp, _accounts, _adapters, desktop) = desktop_fixture();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let first = format!("UC{}", "a".repeat(22));
    let second = format!("UC{}", "b".repeat(22));
    store
        .update_settings(|settings| {
            settings.selected_channel = first.clone();
            settings.channels = vec![
                Channel {
                    id: first.clone(),
                    ..Default::default()
                },
                Channel {
                    id: second.clone(),
                    ..Default::default()
                },
            ];
            Ok(())
        })
        .unwrap();
    assert_eq!(
        desktop.channel_branding_url(None).unwrap(),
        format!("https://studio.youtube.com/channel/{first}/editing/profile")
    );
    assert_eq!(
        desktop.channel_branding_url(Some(&second)).unwrap(),
        format!("https://studio.youtube.com/channel/{second}/editing/profile")
    );
    assert_eq!(store.settings().unwrap().selected_channel, first);
    for rejected in [
        "UC../../escape".into(),
        format!("UC{}", "c".repeat(22)),
        String::new(),
    ] {
        assert_eq!(
            desktop
                .channel_branding_url(Some(&rejected))
                .unwrap_err()
                .code,
            "channel_unavailable"
        );
    }
}
#[test]
fn desktop_scan_checks_target_then_remote_inventory_before_source_filtering_and_never_executes() {
    let (_temp, _accounts, adapters, desktop) = desktop_fixture();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    assert_eq!(
        desktop
            .scan_channel("https://www.youtube.com/@synthetic", 5000, 1)
            .unwrap_err()
            .code,
        "channel_missing"
    );
    assert!(adapters.scan_calls.lock().unwrap().is_empty());
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let account = GooglePool::new(&store)
        .register(
            &GoogleToken {
                access_token: "scan-token".into(),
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
    GooglePool::new(&store).select("UC-one", &account).unwrap();
    desktop.add_link("https://youtu.be/LMNOPQRSTUV").unwrap();
    adapters.scan_enabled.store(true, Ordering::SeqCst);
    let added = desktop
        .scan_channel("https://www.youtube.com/@synthetic", 5000, 1)
        .unwrap();
    assert_eq!(
        *adapters.scan_calls.lock().unwrap(),
        ["channels", "uploads", "playlist", "inventory", "scan"]
    );
    assert_eq!(added.len(), 1);
    assert_eq!(
        added[0].source_url,
        "https://www.youtube.com/watch?v=ZYXWVUTSRQP"
    );
    assert_eq!(added[0].google_account_id, account);
    assert_eq!(added[0].channel_id, "UC-one");
    assert_eq!(added[0].state, JobState::Draft);
    assert!(!adapters.download_started.load(Ordering::SeqCst));
    assert!(desktop.snapshot().unwrap().active.is_none());
    assert_eq!(store.jobs().unwrap().len(), 2);
}

#[test]
fn desktop_activation_background_shutdown_and_identity_reopen_remain_isolated() {
    let (_temp, accounts, adapters, desktop) = desktop_fixture();
    assert!(!desktop.snapshot().unwrap().workspace_ready);
    assert!(desktop.open_local_ai().is_err());
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    assert!(desktop.snapshot().unwrap().workspace_ready);
    assert_eq!(
        desktop.open_local_ai().unwrap_err().code,
        "personal_ai_not_shared"
    );
    desktop.add_demo().unwrap();
    desktop
        .save_services(
            ServiceEdit {
                text_provider: Some(TextProvider::Api),
                ai_base_url: Some("https://external-api.example.test/v1".into()),
                text_model: Some("writer".into()),
                image_model: Some("poster".into()),
                ..Default::default()
            },
            "key-for-one",
        )
        .unwrap();
    desktop.platform_logout().unwrap();
    adapters.hold.store(true, Ordering::SeqCst);
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    wait(|| adapters.started.load(Ordering::SeqCst));
    desktop.platform_logout().unwrap();
    *accounts.0.lock().unwrap() = "two".into();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    wait(|| adapters.finished.load(Ordering::SeqCst) > 0);
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(snapshot.account.account.unwrap().id, "two");
    assert!(snapshot.jobs.is_empty());
    assert!(!snapshot.has_api_key);
    assert_eq!(
        desktop.sync_google_status(None).unwrap(),
        "状态同步未开启。"
    );
    desktop.platform_logout().unwrap();
    *accounts.0.lock().unwrap() = "one".into();
    adapters.hold.store(false, Ordering::SeqCst);
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let snapshot = desktop.snapshot().unwrap();
    assert_eq!(snapshot.jobs.len(), 1);
    assert!(snapshot.has_api_key);
    assert!(snapshot.active.is_none());
    desktop.platform_logout().unwrap();
}

#[test]
fn desktop_busy_switches_demo_upload_lock_and_foreign_jobs_fail_before_external_work() {
    let (_temp, accounts, adapters, desktop) = desktop_fixture();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    assert_eq!(
        desktop
            .scan_channel("https://www.youtube.com/@synthetic", 5000, 10)
            .unwrap_err()
            .code,
        "channel_missing"
    );
    let demo = desktop.add_demo().unwrap();
    assert!(desktop.run_job(&demo.id, Action::Download).is_err());
    assert!(!adapters.download_started.load(Ordering::SeqCst));
    let job = desktop.add_link("https://youtu.be/ABCDEFGHIJK").unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&UploadSession {
                creating: true,
                ..Default::default()
            }),
        )
        .unwrap();
    assert!(desktop.run_job(&job.id, Action::Text).is_err());
    store
        .set_secret::<UploadSession>(&format!("upload_{}", job.id), None)
        .unwrap();
    adapters.hold_download.store(true, Ordering::SeqCst);
    desktop.run_job(&job.id, Action::Download).unwrap();
    wait(|| adapters.download_started.load(Ordering::SeqCst));
    assert_eq!(
        desktop.import_ai_connection("{}").unwrap_err().code,
        "workspace_busy"
    );
    assert_eq!(
        desktop
            .save_google_client("synthetic.apps.googleusercontent.com", "synthetic-secret")
            .unwrap_err()
            .code,
        "workspace_busy"
    );
    assert_eq!(
        desktop
            .start_google_setup("my-project-123")
            .err()
            .unwrap()
            .code,
        "workspace_busy"
    );
    let picker_opened = AtomicBool::new(false);
    assert_eq!(
        desktop
            .configure_google(|| {
                picker_opened.store(true, Ordering::SeqCst);
                Ok(None)
            })
            .unwrap_err()
            .code,
        "workspace_busy"
    );
    assert!(!picker_opened.load(Ordering::SeqCst));
    assert!(desktop.platform_logout().is_err());
    assert!(
        desktop
            .platform_login("person@example.test", "synthetic")
            .is_err()
    );
    desktop.pause().unwrap();
    wait(|| desktop.snapshot().unwrap().active.is_none());
    desktop
        .save_services(
            ServiceEdit {
                text_provider: Some(TextProvider::Api),
                ai_base_url: Some("https://external-api.example.test/v1".into()),
                text_model: Some("writer".into()),
                image_model: Some("poster".into()),
                ..Default::default()
            },
            "key-for-one",
        )
        .unwrap();
    adapters.hold_image.store(true, Ordering::SeqCst);
    desktop
        .generate_branding("合成频道", "合成风格", BrandingAction::Avatar)
        .unwrap();
    wait(|| adapters.image_started.load(Ordering::SeqCst));
    assert!(desktop.platform_logout().is_err());
    assert!(desktop.run_job(&job.id, Action::Download).is_err());
    desktop.cancel_branding().unwrap();
    wait(|| {
        desktop
            .snapshot()
            .unwrap()
            .settings
            .unwrap()
            .channel_branding
            .unwrap()
            .state
            == "paused"
    });
    // The worker persists the draft before releasing its account-switch guard.
    wait(|| !desktop.snapshot().unwrap().background_work.branding);
    desktop.platform_logout().unwrap();
    let empty = desktop.snapshot().unwrap();
    assert!(!empty.workspace_ready && empty.settings.is_none() && empty.jobs.is_empty());
    *accounts.0.lock().unwrap() = "two".into();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    assert!(desktop.save_job(&job.id, JobEdit::default()).is_err());
    assert!(desktop.preview(&job.id, ImageKind::Cover).is_err());
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    // A failed workspace activation must not expose the previous account's context.
    desktop.lock().unwrap().workspace = Some(store);
    let hidden = desktop.snapshot().unwrap();
    assert!(!hidden.workspace_ready && hidden.settings.is_none() && hidden.jobs.is_empty());
    assert!(desktop.add_demo().is_err());
    desktop.platform_logout().unwrap();
}

#[test]
fn expired_session_hides_content_but_preserves_work_controls_until_cancellation_finishes() {
    for branding in [false, true] {
        let (_temp, accounts, adapters, desktop) = desktop_fixture();
        desktop
            .platform_login("person@example.test", "synthetic")
            .unwrap();
        if branding {
            desktop
                .save_services(
                    ServiceEdit {
                        text_provider: Some(TextProvider::Api),
                        ai_base_url: Some("https://external-api.example.test/v1".into()),
                        text_model: Some("writer".into()),
                        image_model: Some("poster".into()),
                        ..Default::default()
                    },
                    "key-for-one",
                )
                .unwrap();
            adapters.hold_image.store(true, Ordering::SeqCst);
            desktop
                .generate_branding("合成频道", "合成风格", BrandingAction::Avatar)
                .unwrap();
            wait(|| adapters.image_started.load(Ordering::SeqCst));
        } else {
            adapters.hold_download.store(true, Ordering::SeqCst);
            for id in ["ABCDEFGHIJK", "LMNOPQRSTUV"] {
                let job = desktop.add_link(&format!("https://youtu.be/{id}")).unwrap();
                desktop.run_job(&job.id, Action::Download).unwrap();
            }
            wait(|| adapters.download_started.load(Ordering::SeqCst));
        }
        *accounts.0.lock().unwrap() = "!expired".into();
        assert_eq!(
            desktop.platform_refresh().err().unwrap().code,
            "SESSION_EXPIRED"
        );
        let snapshot = desktop.snapshot().unwrap();
        assert!(!snapshot.account.logged_in && snapshot.jobs.is_empty());
        assert!(snapshot.settings.is_none() && snapshot.active.is_none());
        let body = serde_json::to_value(snapshot).unwrap();
        let field = if branding { "branding" } else { "tasks" };
        assert_eq!(body["background_work"][field], true);
        assert_eq!(
            desktop.platform_logout().err().unwrap().code,
            "workspace_busy"
        );
        if branding {
            desktop.cancel_branding().unwrap();
        } else {
            desktop.pause().unwrap();
        }
        wait(|| {
            serde_json::to_value(desktop.snapshot().unwrap()).unwrap()["background_work"][field]
                == false
        });
        desktop.platform_logout().unwrap();
        *accounts.0.lock().unwrap() = "one".into();
        desktop
            .platform_login("person@example.test", "synthetic")
            .unwrap();
        assert!(
            desktop
                .snapshot()
                .unwrap()
                .jobs
                .iter()
                .all(|job| !job.job.state.busy())
        );
        desktop.platform_logout().unwrap();
    }
}

#[test]
fn expired_session_upload_cancellation_keeps_unknown_creation_checkpoint_on_relogin() {
    let (temp, accounts, adapters, desktop) = desktop_fixture();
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
                access_token: "synthetic-access".into(),
                refresh_token: String::new(),
                expires_at: now() + 3600.0,
                expires_in: 3600,
                scope: String::new(),
                token_type: "Bearer".into(),
            },
            vec![Channel {
                id: "UC-one".into(),
                name: "合成频道".into(),
                ..Default::default()
            }],
            "",
        )
        .unwrap();
    let video = temp.path().join("video.mp4");
    let cover = temp.path().join("cover.jpg");
    std::fs::write(&video, b"synthetic-video").unwrap();
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let job = store
        .add(Job {
            title: "合成上传".into(),
            video_path: video.to_string_lossy().into_owned(),
            cover_path: cover.to_string_lossy().into_owned(),
            channel_id: "UC-one".into(),
            google_account_id: account,
            rights: true,
            reviewed: true,
            audience: Audience::General,
            ..Default::default()
        })
        .unwrap();
    adapters.hold_upload.store(true, Ordering::SeqCst);
    desktop.run_job(&job.id, Action::Upload).unwrap();
    wait(|| adapters.upload_started.load(Ordering::SeqCst));
    *accounts.0.lock().unwrap() = "!expired".into();
    assert!(desktop.platform_refresh().is_err());
    assert!(desktop.snapshot().unwrap().background_work.tasks);
    desktop.pause().unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    desktop.platform_logout().unwrap();
    *accounts.0.lock().unwrap() = "one".into();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let snapshot = desktop.snapshot().unwrap();
    let resumed = snapshot.jobs.iter().find(|j| j.job.id == job.id).unwrap();
    assert!(resumed.upload_locked);
    assert_eq!(resumed.job.state, JobState::Paused);
    let checkpoint = store
        .secret::<UploadSession>(&format!("upload_{}", job.id))
        .unwrap()
        .unwrap();
    assert!(checkpoint.creating && checkpoint.url.is_empty());
    assert!(checkpoint.fingerprint.is_some());
    desktop.platform_logout().unwrap();
}
