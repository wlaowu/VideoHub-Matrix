use super::*;
use videobuddy_youtube_core::publisher::{
    Channel, ChannelBrief, ChannelProfileCommand, MaterialMode, PublicationCommand,
    PublicationProfile, ResourceTextPolicy, ServiceEdit, SourceMetadata, TextProvider, Workspace,
};

fn decision(job: &str, target: &str, key: &str, retry: bool) -> PublicationCommand {
    serde_json::from_value(
        json!({"kind":"resolve_paid","job":job,"target":target,"key":key,"retry":retry}),
    )
    .unwrap()
}

struct Fixture {
    _root: tempfile::TempDir,
    app: std::path::PathBuf,
    output: std::path::PathBuf,
    server: Server,
    desktop: PublisherDesktop,
    store: Workspace,
    reference: std::path::PathBuf,
}

impl Fixture {
    fn new(truncate: &'static str) -> Self {
        let root = tempfile::tempdir().unwrap();
        let app = root.path().join("app");
        let output = root.path().join("output");
        let server = Server::with_generation_response(vec![], Some(truncate));
        let desktop = open(&app, &output);
        desktop.platform_configure(&server.origin, "").unwrap();
        desktop
            .platform_login("test@example.test", "synthetic-password")
            .unwrap();
        desktop
            .save_services(
                ServiceEdit {
                    text_provider: Some(TextProvider::Api),
                    ai_base_url: Some(format!("{}/v1", server.origin)),
                    text_model: Some("writer".into()),
                    image_model: Some("image".into()),
                    ..Default::default()
                },
                "synthetic-api-key",
            )
            .unwrap();
        let account = DesktopAccount::open(
            &app,
            Arc::new(DpapiVault::new(
                app.join("accounts-secure"),
                "VideoPublisherDesktop.PlatformAccount.v1",
            )),
            Arc::new(PlatformHttp),
        )
        .unwrap();
        account.refresh().unwrap();
        let store = account
            .open_workspace(
                &output,
                Arc::new(DpapiVault::new(
                    account.workspace_path().unwrap().join("secure"),
                    "VideoPublisherDesktop.Workspace.v1",
                )),
            )
            .unwrap();
        let reference = root.path().join("reference.png");
        image::RgbImage::from_pixel(32, 18, image::Rgb([70, 90, 110]))
            .save(&reference)
            .unwrap();

        Self {
            _root: root,
            app,
            output,
            server,
            desktop,
            store,
            reference,
        }
    }

    fn reopen(&mut self) {
        self.desktop = open(&self.app, &self.output);
        self.desktop.platform_refresh().unwrap();
    }

    fn count(&self, path: &str) -> usize {
        self.server
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|row| row["path"] == path)
            .count()
    }
    fn exercise(&mut self, job: &Job, target: &str, path: &str, action: Option<Action>) {
        let run = |desktop: &PublisherDesktop| {
            if let Some(action) = action {
                let _ = desktop.run_job(&job.id, action);
                idle(desktop);
            } else {
                let _ = desktop.publication_command(PublicationCommand::Apply {
                    job: job.id.clone(),
                    regenerate: false,
                });
            }
        };
        let pending = |desktop: &PublisherDesktop| {
            desktop
                .publication_command(PublicationCommand::PaidStatus {
                    job: job.id.clone(),
                })
                .unwrap()
                .paid_requests
        };
        run(&self.desktop);
        assert_eq!(
            self.count(path),
            1,
            "first attempt {target}, job {:?}",
            self.store.get(&job.id).unwrap().error_code
        );
        self.reopen();
        let receipt = pending(&self.desktop).remove(0);
        assert_eq!(
            receipt.upstream_request_id.as_deref(),
            Some("trace-local-test")
        );
        assert_eq!(
            self.server.calls.lock().unwrap().last().unwrap()["key"],
            receipt.key
        );
        run(&self.desktop);
        assert_eq!(self.count(path), 1);
        assert!(
            self.desktop
                .publication_command(decision(&job.id, target, &receipt.key, true))
                .is_err()
        );
        assert_eq!(self.count(path), 2);
        assert!(
            self.desktop
                .publication_command(decision(&job.id, target, &receipt.key, true))
                .is_err()
        );
        let replacement = pending(&self.desktop).remove(0);
        assert_ne!(replacement.key, receipt.key);
        assert_eq!(
            self.server.calls.lock().unwrap().last().unwrap()["key"],
            replacement.key
        );
        self.desktop
            .publication_command(decision(&job.id, target, &replacement.key, false))
            .unwrap();
        assert!(pending(&self.desktop).is_empty());
        assert_eq!(self.count(path), 2);
    }
}

#[test]
fn lost_task_http_body_reopen_replay_and_explicit_replacement_are_counted_at_the_server() {
    let mut fixture = Fixture::new("/v1/");
    for (action, target, path) in [
        (Action::Text, "task_text", "/v1/responses"),
        (Action::Cover, "task_cover", "/v1/images/edits"),
    ] {
        let facts =
            "两位主角回乡寻找旧友，并在途中解决家庭纷争。此剧情仅供本机合成素材计数测试使用。";
        let job = fixture
            .store
            .add(Job {
                facts: facts.into(),
                cover_prompt: "本地合成海报场景".into(),
                reference_path: fixture.reference.to_string_lossy().into(),
                ..Default::default()
            })
            .unwrap();
        fixture.exercise(&job, target, path, Some(action));
    }
}

#[test]
fn lost_material_text_legacy_cleanup_and_material_poster_are_counted_at_the_server() {
    for (mode, target, path) in [
        (
            Some(MaterialMode::ReuseSource),
            "draft_text",
            "/v1/responses",
        ),
        (None, "draft_text", "/v1/responses"),
        (
            Some(MaterialMode::AiRegenerate),
            "draft_cover",
            "/v1/images/edits",
        ),
    ] {
        let mut fixture = Fixture::new(path);
        let channel = "UCaaaaaaaaaaaaaaaaaaaaaa";
        fixture
            .store
            .update_settings(|s| {
                s.channels = vec![Channel {
                    id: channel.into(),
                    name: "目标频道".into(),
                    ..Default::default()
                }];
                Ok(())
            })
            .unwrap();
        fixture
            .desktop
            .publication_command(PublicationCommand::Save {
                scope: String::new(),
                revision: 0,
                profile: Some(PublicationProfile {
                    material_mode: mode,
                    text_policy: Some(ResourceTextPolicy::AiSourceCleanupV1),
                    append_template: Some(false),
                    ..Default::default()
                }),
            })
            .unwrap();
        let source: SourceMetadata = serde_json::from_value(json!({
            "source_id": "AAAAAAAAAAA",
            "title": "山野故事",
            "description": "人物回到故乡，与家人共同解决生活中的困难。",
            "channel": "来源频道",
            "tags": ["剧情"],
            "fetched_at": 1
        }))
        .unwrap();
        let job = fixture
            .store
            .add(Job {
                channel_id: channel.into(),
                material_mode: mode,
                text_policy: Some(ResourceTextPolicy::AiSourceCleanupV1),
                source_metadata: Some(source),
                source_url: "https://www.youtube.com/watch?v=AAAAAAAAAAA".into(),
                source_title: "山野故事".into(),
                reference_path: fixture.reference.to_string_lossy().into(),
                ..Default::default()
            })
            .unwrap();
        fixture.exercise(&job, target, path, None);
    }
}

#[test]
fn lost_channel_copy_http_body_requires_a_single_exact_key_decision_after_reopen() {
    let mut f = Fixture::new("/v1/responses");
    let scope = "draft:default";
    let draft = f
        .desktop
        .channel_profile(ChannelProfileCommand::Save {
            scope: scope.into(),
            revision: 0,
            brief: ChannelBrief {
                positioning: "分享自然与人物故事".into(),
                content_type: "旅行纪实".into(),
                audience: "喜欢户外故事的成年观众".into(),
                language: "简体中文".into(),
                style: "自然".into(),
                ..Default::default()
            },
            name: "原名称".into(),
            description: "原介绍".into(),
        })
        .unwrap()
        .unwrap();
    let run = |d: &PublisherDesktop, revision| {
        d.channel_profile(ChannelProfileCommand::Generate {
            scope: scope.into(),
            revision,
            regenerate: false,
        })
    };
    let read = |d: &PublisherDesktop| {
        d.channel_profile(ChannelProfileCommand::Read {
            scope: scope.into(),
        })
        .unwrap()
        .unwrap()
    };
    let retry = |d: &PublisherDesktop, revision, key: &str| {
        d.channel_profile(ChannelProfileCommand::RetryUnknown {
            scope: scope.into(),
            revision,
            request_id: key.into(),
        })
    };
    assert!(run(&f.desktop, draft.revision).is_err());
    f.reopen();
    let pending = read(&f.desktop);
    let key = pending.request_id.as_deref().unwrap();
    assert_eq!(
        pending.upstream_request_id.as_deref(),
        Some("trace-local-test")
    );
    assert!(run(&f.desktop, pending.revision).is_err());
    assert_eq!(f.count("/v1/responses"), 1);
    let _ = retry(&f.desktop, read(&f.desktop).revision, key);
    let next = read(&f.desktop);
    assert_eq!(next.supersedes.as_deref(), Some(key));
    assert_ne!(next.request_id.as_deref(), Some(key));
    assert!(retry(&f.desktop, next.revision, key).is_err());
    assert_eq!(f.count("/v1/responses"), 2);
    f.desktop
        .channel_profile(ChannelProfileCommand::UseManual {
            scope: scope.into(),
            revision: read(&f.desktop).revision,
            request_id: next.request_id.unwrap(),
        })
        .unwrap();
    assert_eq!(f.count("/v1/responses"), 2);
}
