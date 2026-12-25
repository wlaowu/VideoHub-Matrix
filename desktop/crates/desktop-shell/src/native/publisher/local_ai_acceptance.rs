//! Opt-in real-model acceptance. Normal user tasks, templates and artwork are never edited.
use super::server_tests::checked;
use super::*;
use serde_json::{Value, json};
use std::{
    fs,
    sync::{Mutex, atomic::AtomicBool},
    time::{Duration, Instant},
};
use videobuddy_youtube_core::publisher::Error;
use videobuddy_youtube_core::publisher::{
    AccountGateway, AccountReply, Action, BrandingAction, Channel, ChannelBrief,
    ChannelProfileCommand, Job, LicenseRequest, PublicationCommand, PublicationProfile,
    PublisherBillingRequest, SourceMetadata, SourceMode, Workspace,
};

// Acceptance diagnostics expose only transport status and bounded error codes, never input or auth.
#[derive(Default)]
struct AcceptancePlatform {
    max_credits: Option<u64>,
    quotes: Mutex<std::collections::BTreeMap<String, u64>>,
    logical_request: Mutex<std::collections::BTreeMap<String, (String, u64)>>,
}
impl AccountGateway for AcceptancePlatform {
    fn request(
        &self,
        origin: &str,
        proxy: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
    ) -> Result<AccountReply> {
        PlatformHttp.request(origin, proxy, method, path, body, token)
    }
    fn check_license(
        &self,
        request: LicenseRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<AccountReply> {
        PlatformHttp.check_license(request, stop)
    }
    fn publisher_billing(
        &self,
        request: PublisherBillingRequest<'_>,
        stop: &AtomicBool,
    ) -> Result<AccountReply> {
        let path = request.path.to_owned();
        if self.max_credits.is_some() && path == "ai/execute" {
            let body = request
                .body
                .ok_or_else(|| Error::business("acceptance_budget_guard", "缺少受控生成参数。"))?;
            let quote = body["quoteId"].as_str().unwrap_or_default();
            let id = body["command"]["requestId"].as_str().unwrap_or_default();
            let mut logical = self.logical_request.lock().unwrap();
            let operation = body["command"]["operation"].as_str().unwrap_or_default();
            let materials =
                std::env::var("VIDEO_PUBLISHER_ACCEPTANCE_MATERIALS").as_deref() == Ok("1");
            let price = self.quotes.lock().unwrap().get(quote).copied();
            let logical_scope = if materials {
                format!(
                    "{}:{operation}",
                    body["command"]["taskId"].as_str().unwrap_or_default()
                )
            } else {
                operation.into()
            };
            if !self.quotes.lock().unwrap().contains_key(quote)
                || id.is_empty()
                || (operation != "title" && !(materials && operation == "cover"))
                || body["command"]["phase"] != "asset"
                || logical
                    .get(&logical_scope)
                    .is_some_and(|previous| previous.0 != id)
                || (!logical.contains_key(&logical_scope)
                    && logical.values().map(|value| value.1).sum::<u64>()
                        + price.unwrap_or(u64::MAX)
                        > self.max_credits.unwrap_or(0))
            {
                return Err(Error::business(
                    "acceptance_budget_guard",
                    "本轮仅授权一次限额文案生成。",
                ));
            }
            logical.insert(logical_scope, (id.to_owned(), price.unwrap_or(0)));
        }
        let response = PlatformHttp.publisher_billing(request, stop)?;
        if let Some(maximum) = self.max_credits
            && path == "ai/quote"
            && response.status == 200
        {
            let quote = &response.body["data"];
            let price = quote["quotedCredits"]
                .as_u64()
                .filter(|price| *price <= maximum);
            let id = quote["id"].as_str();
            if let (Some(price), Some(id)) = (price, id) {
                self.quotes.lock().unwrap().insert(id.to_owned(), price);
            } else {
                return Err(Error::business(
                    "acceptance_budget_guard",
                    "报价超出本轮授权，生成未发起。",
                ));
            }
        }
        if response.status >= 400 {
            let code = response.body["code"]
                .as_str()
                .filter(|v| {
                    v.len() <= 100 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                })
                .unwrap_or("UNKNOWN");
            eprintln!(
                "acceptance billing path={path} status={} code={code}",
                response.status
            );
        }
        Ok(response)
    }
}

struct MemoryVault(Mutex<Vec<u8>>);
impl SecretStorage for MemoryVault {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().expect("test memory vault").clone())
    }
    fn write(&self, v: &[u8]) -> Result<()> {
        *self.0.lock().expect("test memory vault") = v.to_vec();
        Ok(())
    }
}
struct MemoryFactory(Arc<MemoryVault>);
impl WorkspaceSecrets for MemoryFactory {
    fn workspace(&self, _: &Path) -> Arc<dyn SecretStorage> {
        self.0.clone()
    }
    fn legacy(&self) -> Arc<dyn SecretStorage> {
        Arc::new(MemoryVault(Mutex::new(vec![])))
    }
}
const FACTS: &str = "这是开发验收专用的虚构故事：一只穿蓝色围巾的小狐狸在雨后的森林捡到一本遗失的旧书，它沿着小路询问动物邻居，最终找到书的主人老猫头鹰，把旧书送回树屋，并帮助整理被雨打湿的书架。故事主题是寻找、归还与互助，没有战斗、法术或复仇。";
#[test]
#[ignore = "explicit real source download in isolated workspace, bounded safe pause, no upload"]
fn live_material_source_download() {
    let (run, desktop, store) = setup();
    let task = checked(
        store.add(Job {
            name: "两模式验收：公开短视频下载".into(),
            source_url: "https://www.youtube.com/watch?v=jNQXAC9IVRw".into(),
            ..Default::default()
        }),
        "isolated download task",
    );
    checked(
        desktop.run_job(&task.id, Action::Download),
        "start native download",
    );
    let end = Instant::now() + Duration::from_secs(150);
    loop {
        if !checked(desktop.snapshot(), "download status")
            .background_work
            .tasks
        {
            break;
        }
        if Instant::now() >= end {
            checked(desktop.pause(), "pause bounded download");
            wait(&desktop);
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    let result = checked(store.get(&task.id), "download readback");
    let path = Path::new(&result.video_path);
    let available = path.is_file();
    let bytes = if available {
        fs::metadata(path).unwrap().len()
    } else {
        0
    };
    fs::write(
        run.join("download-result.json"),
        serde_json::to_vec_pretty(&json!({
            "available":available,"bytes":bytes,"state":result.state,
            "errorCode":result.error_code,
            "message":result.message,"noUploadCredentials":true
        }))
        .unwrap(),
    )
    .unwrap();
    assert!(
        available && bytes > 0,
        "native download incomplete: {}",
        result.message
    );
}

#[test]
#[ignore = "explicit same failed source input, new mode, real paid text, no upload credentials"]
fn live_material_previous_failure_source() {
    use videobuddy_youtube_core::publisher::MaterialMode;
    let (run, desktop, store) = setup();
    let source: SourceMetadata = serde_json::from_str(
        &std::env::var("VIDEO_PUBLISHER_ACCEPTANCE_SOURCE").expect("authorized failed sample"),
    )
    .unwrap();
    checked(
        store.update_settings(|settings| {
            settings.channels[0].id = "UC1234567890123456789012".into();
            Ok(())
        }),
        "valid isolated target channel",
    );
    let settings = checked(
        desktop.publication_command(PublicationCommand::Read),
        "profiles",
    )
    .settings;
    let revision = settings
        .profiles
        .iter()
        .find(|p| p.scope.is_empty())
        .map_or(0, |p| p.revision);
    checked(
        desktop.publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision,
            profile: Some(PublicationProfile {
                material_mode: Some(MaterialMode::ReuseSource),
                append_template: Some(false),
                ..Default::default()
            }),
        }),
        "new-mode source profile",
    );
    let task = checked(
        store.add(Job {
            name: "两模式验收：原失败资料".into(),
            channel_id: "UC1234567890123456789012".into(),
            google_account_id: "synthetic-no-upload".into(),
            source_title: source.title.clone().unwrap_or_default(),
            source_url: format!("https://www.youtube.com/watch?v={}", source.source_id),
            title: source.title.clone().unwrap_or_default(),
            material_mode: Some(MaterialMode::ReuseSource),
            text_policy: Some(
                videobuddy_youtube_core::publisher::ResourceTextPolicy::MaterialModesV1,
            ),
            source_mode: Some(SourceMode::SourceWithChannel),
            source_metadata: Some(source.clone()),
            publication_required: true,
            ..Default::default()
        }),
        "same-source isolated task",
    );
    let task = checked(
        store.update(&task.id, |job| {
            job.channel_id = "UC1234567890123456789012".into();
            Ok(())
        }),
        "restore isolated target fixture",
    );
    let outcome = desktop.publication_command(PublicationCommand::Apply {
        job: task.id.clone(),
        regenerate: false,
    });
    if let Err(error) = &outcome {
        eprintln!("same-source preparation {} {}", error.code, error.message);
    }
    let reply = checked(outcome, "real same-source new-mode cleanup");
    let inspect = checked(
        desktop.publication_command(PublicationCommand::Inspect { job: task.id }),
        "read saved result",
    );
    let result = reply.job.unwrap();
    fs::write(run.join("previous-failure-result.json"),serde_json::to_vec_pretty(&json!({
        "sourceId":source.source_id,
        "sourceDescriptionChars":source.description.as_deref().unwrap_or_default().chars().count(),
        "titlePreserved":result.title==source.title.unwrap_or_default(),
        "bodyChars":result.description.chars().count(),"approved":result.cleanup_approval.is_some(),
        "draftState":inspect.draft.as_ref().map(|d|d.state.clone()),
        "descriptionState":inspect.draft.as_ref().and_then(|d|d.description_state),
        "receipt":inspect.generation_receipt
    })).unwrap()).unwrap();
    assert!(inspect.draft.as_ref().is_some_and(|d| d.cleanup.is_some()));
}

fn setup() -> (PathBuf, PublisherDesktop, Workspace) {
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_LOCAL_AI_ACCEPTANCE").as_deref(),
        Ok("1")
    );
    let normal = PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("local app data"))
        .join("com.example.VideoBuddy-YouTube/publisher");
    super::super::secure::reject_link(&normal).unwrap();
    let artifacts = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../artifacts");
    let run = if let Some(directory) = std::env::var_os("VIDEO_PUBLISHER_LOCAL_AI_ACCEPTANCE_RUN") {
        let requested = PathBuf::from(directory);
        let parent = requested.parent().unwrap().canonicalize().unwrap();
        assert!(parent.starts_with(artifacts.canonicalize().unwrap()));
        parent.join(requested.file_name().unwrap())
    } else {
        artifacts.join("manual-ai-flow-20261105/real-models")
    };
    let root = run.join("account");
    fs::create_dir_all(&root).unwrap();
    let p: Value =
        serde_json::from_slice(&fs::read(normal.join("account-preferences.json")).unwrap())
            .unwrap();
    assert_eq!(p["origin"], "https://127.0.0.1");
    fs::write(root.join("account-preferences.json"),serde_json::to_vec(&json!({"origin":p["origin"],"installation_id":p["installation_id"],"proxy":"","resource_profile":"staging","legacy_claim":null})).unwrap()).unwrap();
    let vault = DpapiVault::new(
        normal.join("accounts-secure"),
        "VideoPublisherDesktop.PlatformAccount.v1",
    );
    // Refresh only the in-memory session overlay; never log in/out or change the normal vault.
    let account = checked(
        DesktopAccount::open(
            &root,
            Arc::new(MemoryVault(Mutex::new(checked(
                vault.read(),
                "read saved session",
            )))),
            Arc::new(AcceptancePlatform {
                max_credits: std::env::var("VIDEO_PUBLISHER_ACCEPTANCE_MAX_CREDITS")
                    .ok()
                    .map(|value| value.parse().expect("valid acceptance budget")),
                ..Default::default()
            }),
        ),
        "isolated account",
    );
    let status = checked(account.refresh(), "real License session");
    assert!(
        status
            .access
            .is_some_and(|v| v.can_start && !v.operator_exempt)
    );
    let profile = checked(account.profile_key(), "owner scope");
    let input = DpapiVault::new(
        normal.join("profiles").join(profile).join("secure"),
        "VideoPublisherDesktop.Workspace.v1",
    );
    let secrets: Value = serde_json::from_slice(&checked(input.read(), "read saved Key")).unwrap();
    assert!(
        secrets["openai_key"]
            .as_str()
            .is_some_and(|s| !s.is_empty())
    );
    let memory = Arc::new(MemoryVault(Mutex::new(
        serde_json::to_vec(&json!({"openai_key":secrets["openai_key"]})).unwrap(),
    )));
    let output = run.join("output");
    let store = checked(
        account.open_workspace(&output, memory.clone()),
        "isolated workspace",
    );
    checked(
        store.update_settings(|s| {
            s.text_provider = videobuddy_youtube_core::publisher::TextProvider::Api;
            s.ai_base_url = "https://127.0.0.1/ai/v1".into();
            s.text_model = "codex:gpt-6-luna".into();
            s.image_model = "codex-image".into();
            s.channels = vec![Channel {
                id: "UC-synthetic-acceptance".into(),
                name: "林间故事屋".into(),
                account_id: "synthetic-no-upload".into(),
                account_label: "验收专用，无上传凭据".into(),
                thumbnail_url: None,
            }];
            Ok(())
        }),
        "isolated services",
    );
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(MemoryFactory(memory)),
        output,
        Arc::new(checked(
            super::super::media::NativeMedia::open(),
            "native media",
        )),
        Arc::new(super::super::ai::AiHttp),
        Arc::new(super::super::google::GoogleHttp),
        Arc::new(super::super::ai::AiHttp),
    );
    checked(desktop.platform_refresh(), "activate isolated workspace");
    (run, desktop, store)
}
fn wait(desktop: &PublisherDesktop) {
    let end = Instant::now() + Duration::from_secs(660);
    loop {
        let s = checked(desktop.snapshot(), "generation status");
        if !s.background_work.tasks && !s.background_work.branding {
            return;
        }
        assert!(Instant::now() < end, "generation wait deadline");
        std::thread::sleep(Duration::from_millis(300));
    }
}
fn job(store: &Workspace, name: &str, reference: String, publication_required: bool) -> Job {
    if let Some(j) = checked(store.jobs(), "read isolated jobs")
        .into_iter()
        .find(|j| j.name == name)
    {
        if j.reference_path.is_empty()
            && !reference.is_empty()
            && !j.ai_requests.contains_key("cover")
        {
            return checked(
                store.update(&j.id, |current| {
                    current.reference_path = reference;
                    Ok(())
                }),
                "supply synthetic cover reference before its first request",
            );
        }
        return j;
    }
    checked(
        store.add(Job {
            name: name.into(),
            source_title: "小狐狸冒雨归还旧书，和猫头鹰整理树屋".into(),
            title: "小狐狸归还旧书".into(),
            facts: FACTS.into(),
            channel_id: "UC-synthetic-acceptance".into(),
            google_account_id: "synthetic-no-upload".into(),
            reference_path: reference,
            publication_required,
            ..Job::default()
        }),
        "create synthetic acceptance job",
    )
}

#[test]
#[ignore = "real paid AI opt-in; isolated synthetic assets using saved Key and current local License"]
fn local_models_generate_copy_cover_avatar_and_banner() {
    let (run, desktop, store) = setup();
    let brand = checked(store.settings(), "branding settings").channel_branding;
    if brand
        .as_ref()
        .is_none_or(|b| b.avatar_path.is_empty() || b.banner_path.is_empty())
    {
        checked(
            desktop.generate_branding(
                "林间故事屋",
                "儿童绘本动画风格，一只穿蓝色围巾的小狐狸，蓝绿森林色彩，温暖、清晰、简洁。",
                BrandingAction::Both,
            ),
            "start real avatar and banner",
        );
        wait(&desktop);
    }
    let b = checked(store.settings(), "generated brand")
        .channel_branding
        .expect("branding draft");
    assert_eq!(b.state, "ready", "branding did not finish: {}", b.message);
    assert!(Path::new(&b.avatar_path).is_file() && Path::new(&b.banner_path).is_file());
    let (classic, copy) = text_materials(&desktop, &store, &b.avatar_path);
    if copy.cover_path.is_empty() {
        checked(
            desktop.run_job(&copy.id, Action::Cover),
            "real prompt and cover",
        );
        wait(&desktop);
    }
    let copy = checked(store.get(&copy.id), "copy and cover result");
    assert!(
        Path::new(&copy.cover_path).is_file(),
        "cover: {}",
        copy.message
    );
    fs::write(run.join("legacy-results.json"),serde_json::to_vec_pretty(&json!({"synthetic":true,"normalTasksModified":false,"generationPerformed":true,"classic":{"title":classic.title,"description":classic.description,"coverPrompt":classic.cover_prompt},"publication":{"title":copy.title,"description":copy.description,"hashtags":copy.hashtags,"coverPrompt":copy.cover_prompt,"cover":copy.cover_path},"avatar":b.avatar_path,"banner":b.banner_path})).unwrap()).unwrap();
}

fn text_materials(desktop: &PublisherDesktop, store: &Workspace, reference: &str) -> (Job, Job) {
    let classic = job(store, "合成验收：旧文案入口", reference.into(), false);
    if !classic
        .ai_requests
        .get("text")
        .is_some_and(|r| r.state == videobuddy_youtube_core::publisher::RequestState::Complete)
    {
        checked(desktop.run_job(&classic.id, Action::Text), "classic text");
        wait(desktop);
    }
    let classic = checked(store.get(&classic.id), "classic result");
    assert!(
        !classic.description.is_empty(),
        "classic: {}",
        classic.message
    );
    checked(
        desktop.publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: checked(
                desktop.publication_command(PublicationCommand::Read),
                "profile read",
            )
            .settings
            .profiles
            .iter()
            .find(|p| p.scope.is_empty())
            .map(|p| p.revision)
            .unwrap_or(0),
            profile: Some(PublicationProfile {
                template: "这里是林间故事屋，分享温暖的原创合成故事。".into(),
                fixed_tags: vec!["温暖故事".into()],
                tag_target: 15,
                ai_title: true,
                ai_intro: true,
                ai_tags: true,
                ..Default::default()
            }),
        }),
        "synthetic template",
    );
    let copy = job(store, "合成验收：视频文案与封面", reference.into(), true);
    if copy.description.is_empty() {
        checked(
            desktop.publication_command(PublicationCommand::Apply {
                job: copy.id.clone(),
                regenerate: false,
            }),
            "real publication",
        );
    }
    (classic, checked(store.get(&copy.id), "publication result"))
}

#[test]
#[ignore = "real paid AI opt-in; independent text verification while image gateway is unavailable"]
fn local_models_generate_text_materials() {
    let (run, desktop, store) = setup();
    let (classic, copy) = text_materials(&desktop, &store, "");
    assert!(!copy.description.is_empty());
    assert!(!copy.hashtags.is_empty());
    fs::write(run.join("text-results.json"),serde_json::to_vec_pretty(&json!({"synthetic":true,"generationPerformed":true,"classic":{"title":classic.title,"description":classic.description,"coverPrompt":classic.cover_prompt},"publication":{"title":copy.title,"description":copy.description,"hashtags":copy.hashtags}})).unwrap()).unwrap();
}

#[test]
#[ignore = "explicit current-account real AI acceptance in a fresh isolated workspace"]
fn live_current_unified_text_cleanup() {
    let (run, desktop, store) = setup();
    checked(
        store.update_settings(|settings| {
            settings.channels[0].id = "UC1234567890123456789012".into();
            Ok(())
        }),
        "synthetic valid target channel",
    );
    let read = checked(
        desktop.publication_command(PublicationCommand::Read),
        "read current cleanup configuration",
    );
    let revision = read
        .settings
        .profiles
        .iter()
        .find(|p| p.scope.is_empty())
        .map(|p| p.revision)
        .unwrap_or(0);
    checked(
        desktop.publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision,
            profile: Some(PublicationProfile {
                text_policy: Some(
                    videobuddy_youtube_core::publisher::ResourceTextPolicy::AiSourceCleanupV1,
                ),
                append_template: Some(false),
                ai_title: false,
                ai_intro: false,
                ai_tags: false,
                ..Default::default()
            }),
        }),
        "save isolated cleanup configuration",
    );
    let title = "小狐狸冒雨归还旧书";
    let task = checked(store.add(Job {
        name: "合成验收：当前统一文字清理".into(),
        title: title.into(),
        source_title: title.into(),
        source_url: "https://www.youtube.com/watch?v=ABCDEFGHIJK".into(),
        text_policy: Some(videobuddy_youtube_core::publisher::ResourceTextPolicy::AiSourceCleanupV1),
        source_metadata: Some(SourceMetadata {
            identity: None,
            source_id: "ABCDEFGHIJK".into(),
            title: Some(title.into()),
            description: Some("小狐狸冒雨把旧书还给猫头鹰，两人一起修好了漏雨的树屋。\n欢迎订阅来源故事屋，更多故事：https://youtube.com/@source".into()),
            thumbnail: None,
            tags: Some(vec!["森林故事".into()]),
            channel: Some("来源故事屋".into()),
            channel_url: Some("https://www.youtube.com/@source".into()),
            fetched_at: 1.0,
        }),
        channel_id: "UC1234567890123456789012".into(),
        google_account_id: "synthetic-no-upload".into(),
        publication_required: true,
        ..Default::default()
    }), "create isolated cleanup task");
    let attempt = desktop.publication_command(PublicationCommand::Apply {
        job: task.id.clone(),
        regenerate: false,
    });
    if let Err(error) = &attempt
        && error.code == "publication_validation"
    {
        fs::write(
            run.join("cleanup-local-validation.json"),
            serde_json::to_vec_pretty(&json!({
                "code": error.code, "message": error.message,
            }))
            .unwrap(),
        )
        .unwrap();
    }
    let reply = checked(attempt, "real current unified cleanup");
    assert!(reply.job.is_some(), "applied cleanup task");
    let inspected = checked(
        desktop.publication_command(PublicationCommand::Inspect {
            job: task.id.clone(),
        }),
        "read saved real cleanup result",
    );
    let draft = inspected.draft.expect("persisted cleanup draft");
    if let Some(receipt) = inspected.generation_receipt {
        if let Ok(maximum) = std::env::var("VIDEO_PUBLISHER_ACCEPTANCE_MAX_CREDITS") {
            assert!(receipt["chargedCredits"].as_u64().unwrap() <= maximum.parse::<u64>().unwrap());
        }
        fs::write(
            run.join("current-cleanup-receipt.json"),
            serde_json::to_vec_pretty(&receipt).unwrap(),
        )
        .unwrap();
    }
    assert!(draft.cleanup.is_some());
    assert!(!draft.content.body.trim().is_empty());
    assert!(!draft.content.body.contains("youtube.com/@source"));
    fs::write(
        run.join("current-cleanup-result.json"),
        serde_json::to_vec_pretty(&json!({
            "synthetic": true, "title": draft.content.title, "body": draft.content.body,
            "report": draft.cleanup, "draftState": draft.state,
        }))
        .unwrap(),
    )
    .unwrap();
}

#[test]
#[ignore = "explicit current-account real image acceptance in a fresh isolated workspace"]
fn live_current_image_asset() {
    let (run, desktop, store) = setup();
    checked(desktop.generate_branding(
        "林间故事屋",
        "原创儿童绘本插画，一只戴蓝色围巾的小狐狸，温暖的蓝绿色森林，清晰简洁的圆形头像构图，不使用文字。",
        BrandingAction::Avatar,
    ), "start current real image generation");
    wait(&desktop);
    let draft = checked(store.settings(), "read generated current image")
        .channel_branding
        .expect("generated image state");
    assert!(
        !draft.avatar_path.is_empty(),
        "image outcome: {}",
        draft.message
    );
    let bytes = fs::read(&draft.avatar_path).expect("saved generated image");
    let image = image::load_from_memory(&bytes).expect("valid generated image");
    assert!(image.width() > 0 && image.height() > 0);
    fs::write(
        run.join("current-image-result.json"),
        serde_json::to_vec_pretty(&json!({
            "synthetic": true, "path": draft.avatar_path, "width": image.width(),
            "height": image.height(), "bytes": bytes.len(),
        }))
        .unwrap(),
    )
    .unwrap();
}

#[test]
#[ignore = "requires accepted platform text formats plus explicit real AI opt-in"]
fn local_models_generate_channel_profile_and_clean_empty_promotion() {
    let (run, desktop, store) = setup();
    let scope = "draft:acceptance".to_string();
    let mut draft = checked(
        desktop.channel_profile(ChannelProfileCommand::Read {
            scope: scope.clone(),
        }),
        "read text",
    )
    .unwrap();
    if draft.revision == 0 {
        draft = checked(
            desktop.channel_profile(ChannelProfileCommand::Save {
                scope: scope.clone(),
                revision: 0,
                brief: ChannelBrief {
                    positioning: "以温暖的森林小动物故事传达善意与互助".into(),
                    content_type: "动画故事".into(),
                    audience: "喜欢治愈童话的观众".into(),
                    language: "简体中文".into(),
                    style: "简短好记、亲切，避免夸张承诺".into(),
                    keep_name: false,
                },
                name: "原有草稿名称".into(),
                description: "原有草稿介绍".into(),
            }),
            "save synthetic brief",
        )
        .unwrap();
    }
    if draft.candidates.is_empty() {
        draft = checked(
            desktop.channel_profile(ChannelProfileCommand::Generate {
                scope,
                revision: draft.revision,
                regenerate: false,
            }),
            "real channel profile",
        )
        .unwrap();
    }
    assert_eq!(draft.name, "原有草稿名称");
    assert_eq!(draft.candidates.len(), 3);
    checked(
        desktop.publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: checked(
                desktop.publication_command(PublicationCommand::Read),
                "read profile",
            )
            .settings
            .profiles
            .iter()
            .find(|p| p.scope.is_empty())
            .map(|p| p.revision)
            .unwrap_or(0),
            profile: Some(PublicationProfile {
                resource_mode: SourceMode::SourceWithChannel,
                template: "这是自己的频道说明。".into(),
                ..Default::default()
            }),
        }),
        "cleanup template",
    );
    let existing = checked(store.jobs(), "cleanup jobs")
        .into_iter()
        .find(|j| j.name == "合成验收：纯宣传清理");
    let clean = existing.unwrap_or_else(|| {
        checked(
            store.add(Job {
                name: "合成验收：纯宣传清理".into(),
                title: "小狐狸归还旧书".into(),
                source_title: "小狐狸归还旧书".into(),
                source_url: "https://www.youtube.com/watch?v=AItest00001".into(),
                source_mode: Some(SourceMode::SourceWithChannel),
                source_metadata: Some(SourceMetadata {
                    identity: None,
                    source_id: "AItest00001".into(),
                    title: Some("小狐狸归还旧书".into()),
                    description: Some(
                        "欢迎订阅原频道，点击 https://youtube.com/@source ，正版授权，每日更新！"
                            .into(),
                    ),
                    thumbnail: Some("https://example.test/synthetic-cover.jpg".into()),
                    tags: None,
                    channel: None,
                    channel_url: None,
                    fetched_at: 1793851200.0,
                }),
                channel_id: "UC-synthetic-acceptance".into(),
                publication_required: true,
                ..Job::default()
            }),
            "cleanup task",
        )
    });
    // The first acceptance fixture omitted source prerequisites. Repair only that
    // synthetic draft before its first AI request; never alter a pending request.
    if clean.source_url.ends_with("AItest00001X") {
        assert!(clean.ai_requests.is_empty() && clean.platform_ai_requests.is_empty());
        assert!(clean.publication.is_none());
        checked(
            store.update(&clean.id, |current| {
                current.source_url = "https://www.youtube.com/watch?v=AItest00001".into();
                let source = current.source_metadata.as_mut().expect("synthetic source");
                source.source_id = "AItest00001".into();
                source.thumbnail = Some("https://example.test/synthetic-cover.jpg".into());
                Ok(())
            }),
            "complete synthetic source prerequisites before cleanup",
        );
    }
    let result = checked(
        desktop.publication_command(PublicationCommand::Apply {
            job: clean.id,
            regenerate: false,
        }),
        "real promotion cleanup",
    );
    let body = result.job.expect("cleaned job").description;
    assert_eq!(body, "这是自己的频道说明。");
    fs::write(run.join("new-format-results.json"),serde_json::to_vec_pretty(&json!({"synthetic":true,"generationPerformed":true,"candidates":draft.candidates,"introduction":draft.generated_description,"cleanupFinal":body,"adoptedNamePreserved":true})).unwrap()).unwrap();
}

#[test]
#[ignore = "explicit real paid two-mode acceptance, synthetic source and no upload credentials"]
fn live_two_material_modes_preserve_source_and_generate_three_assets() {
    use videobuddy_youtube_core::publisher::{MaterialMode, ResourceTextPolicy};
    let (run, desktop, store) = setup();
    let source_title = "小狐狸归还旧书";
    let source_description = "小狐狸把遗失的旧书归还给猫头鹰，两人一起整理树屋。";
    let reference = run.join("synthetic-source-poster.jpg");
    image::RgbImage::from_fn(320, 180, |x, y| {
        image::Rgb([
            if x < 160 { 25 } else { 210 },
            if y < 90 { 140 } else { 70 },
            180,
        ])
    })
    .save(&reference)
    .unwrap();
    let mut results = Vec::new();
    for mode in [MaterialMode::ReuseSource, MaterialMode::AiRegenerate] {
        let read = checked(
            desktop.publication_command(PublicationCommand::Read),
            "read isolated profiles",
        );
        let revision = read
            .settings
            .profiles
            .iter()
            .find(|p| p.scope.is_empty())
            .map_or(0, |p| p.revision);
        checked(
            desktop.publication_command(PublicationCommand::Save {
                scope: String::new(),
                revision,
                profile: Some(PublicationProfile {
                    material_mode: Some(mode),
                    append_template: Some(false),
                    ..Default::default()
                }),
            }),
            "save two-mode profile",
        );
        let task = checked(
            store.add(Job {
                name: format!("合成素材模式验收 {mode:?}"),
                title: source_title.into(),
                source_title: source_title.into(),
                source_url: format!(
                    "https://www.youtube.com/watch?v={}",
                    if mode == MaterialMode::ReuseSource {
                        "MODEreuse01"
                    } else {
                        "MODEregen01"
                    }
                ),
                channel_id: "UC1234567890123456789012".into(),
                google_account_id: "synthetic-no-upload".into(),
                material_mode: Some(mode),
                text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                source_mode: if mode == MaterialMode::ReuseSource {
                    Some(SourceMode::SourceWithChannel)
                } else {
                    None
                },
                reference_path: reference.to_string_lossy().into(),
                publication_required: true,
                source_metadata: Some(SourceMetadata {
                    identity: None,
                    source_id: if mode == MaterialMode::ReuseSource {
                        "MODEreuse01".into()
                    } else {
                        "MODEregen01".into()
                    },
                    title: Some(source_title.into()),
                    description: Some(source_description.into()),
                    thumbnail: None,
                    tags: Some(vec![]),
                    channel: Some("来源故事屋".into()),
                    channel_url: None,
                    fetched_at: 1.0,
                }),
                ..Default::default()
            }),
            "add isolated material job",
        );
        // The target exists only in this in-memory workspace and has no OAuth credentials.
        checked(
            store.update_settings(|s| {
                s.channels = vec![Channel {
                    id: task.channel_id.clone(),
                    name: "林间故事屋".into(),
                    account_id: task.google_account_id.clone(),
                    ..Default::default()
                }];
                Ok(())
            }),
            "synthetic target",
        );
        let reply = checked(
            desktop.publication_command(PublicationCommand::Apply {
                job: task.id.clone(),
                regenerate: false,
            }),
            "real material preparation",
        );
        let prepared = reply.job.unwrap();
        let inspected = checked(
            desktop.publication_command(PublicationCommand::Inspect {
                job: task.id.clone(),
            }),
            "read real material result",
        );
        let draft = inspected.draft.unwrap();
        assert_eq!(serde_json::to_value(&draft.state).unwrap(), json!("ready"));
        if mode == MaterialMode::ReuseSource {
            assert_eq!(prepared.title, source_title);
            assert_eq!(prepared.description, source_description);
        } else {
            assert!(!prepared.title.is_empty());
            assert!(!prepared.description.is_empty());
            assert!(!prepared.cover_prompt.is_empty());
            assert!(Path::new(&prepared.cover_path).is_file());
            assert!(
                Path::new(&prepared.cover_path)
                    .canonicalize()
                    .unwrap()
                    .starts_with(store.folder(&task.id).unwrap().canonicalize().unwrap())
            );
        }
        let request = draft.cover_request.clone();
        let replay = checked(
            desktop.publication_command(PublicationCommand::Apply {
                job: task.id.clone(),
                regenerate: false,
            }),
            "reuse prepared results",
        );
        assert_eq!(replay.job.unwrap().title, prepared.title);
        let reread = checked(
            desktop.publication_command(PublicationCommand::Inspect {
                job: task.id.clone(),
            }),
            "read cached result",
        )
        .draft
        .unwrap();
        assert_eq!(request.map(|r| r.key), reread.cover_request.map(|r| r.key));
        results.push(json!({"mode":mode,"draft":draft.id,"state":draft.state,"title":prepared.title,"description":prepared.description,
            "descriptionState":draft.description_state,"cover":prepared.cover_path,"textReceipt":inspected.generation_receipt,"coverReceipt":inspected.cover_generation_receipt,
            "coverRequest":draft.cover_request,"noUploadCredentials":true}));
    }
    fs::write(
        run.join("two-mode-results.json"),
        serde_json::to_vec_pretty(&results).unwrap(),
    )
    .unwrap();
}

#[test]
#[ignore = "explicit real paid description classification using synthetic promotion samples"]
fn live_material_description_mixed_promotion_and_known_empty() {
    use videobuddy_youtube_core::publisher::{MaterialMode, ResourceTextPolicy};
    let (run, desktop, store) = setup();
    checked(
        store.update_settings(|s| {
            s.channels = vec![Channel {
                id: "UC1234567890123456789012".into(),
                name: "自己的故事屋".into(),
                account_id: "synthetic-no-upload".into(),
                ..Default::default()
            }];
            Ok(())
        }),
        "synthetic target",
    );
    checked(
        desktop.publication_command(PublicationCommand::Save {
            scope: String::new(),
            revision: 0,
            profile: Some(PublicationProfile {
                material_mode: Some(MaterialMode::ReuseSource),
                append_template: Some(false),
                ..Default::default()
            }),
        }),
        "save source reuse mode",
    );
    let samples = [
        (
            "MODEmixed01",
            "小狐狸把旧书归还给猫头鹰，两人一起整理树屋。\n欢迎订阅来源故事屋！会员可抢先观看，加入社群了解更多。",
            "小狐狸把旧书归还给猫头鹰，两人一起整理树屋。",
        ),
        (
            "MODEpure001",
            "欢迎来到来源故事屋！\n00:00立即订阅，解锁更多全集。\n00:30加入会员抢先看结局。\n01:00点击频道主页浏览更多作品。\n会员福利，每日更新，订阅支持我们！",
            "",
        ),
        ("MODEempty01", "", ""),
    ];
    let mut results = Vec::new();
    for (id, description, expected) in samples {
        let task = checked(
            store.add(Job {
                name: format!("合成简介验收{id}"),
                source_title: "小狐狸归还旧书".into(),
                title: "小狐狸归还旧书".into(),
                source_url: format!("https://www.youtube.com/watch?v={id}"),
                channel_id: "UC1234567890123456789012".into(),
                google_account_id: "synthetic-no-upload".into(),
                material_mode: Some(MaterialMode::ReuseSource),
                text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                source_mode: Some(SourceMode::SourceWithChannel),
                publication_required: true,
                source_metadata: Some(SourceMetadata {
                    identity: None,
                    source_id: id.into(),
                    title: Some("小狐狸归还旧书".into()),
                    description: Some(description.into()),
                    thumbnail: None,
                    tags: Some(vec![]),
                    channel: Some("来源故事屋".into()),
                    channel_url: None,
                    fetched_at: 1.0,
                }),
                ..Default::default()
            }),
            "create synthetic description task",
        );
        let reply = checked(
            desktop.publication_command(PublicationCommand::Apply {
                job: task.id.clone(),
                regenerate: false,
            }),
            "real description cleanup",
        );
        let job = reply.job.unwrap();
        assert_eq!(job.description.trim(), expected);
        let inspected = checked(
            desktop.publication_command(PublicationCommand::Inspect { job: task.id }),
            "read source classification",
        );
        if description.is_empty() {
            assert!(inspected.generation_receipt.is_none());
        }
        results.push(json!({"sourceId":id,"description":job.description,"receipt":inspected.generation_receipt,"state":inspected.draft.map(|d|d.description_state)}));
    }
    fs::write(
        run.join("description-cases-results.json"),
        serde_json::to_vec_pretty(&results).unwrap(),
    )
    .unwrap();
}
