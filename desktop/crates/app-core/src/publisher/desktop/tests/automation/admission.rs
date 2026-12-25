use super::*;

struct PublishedCatalog {
    member: String,
    reads: AtomicUsize,
}

impl YouTubeMembership for PublishedCatalog {
    fn verify(&self) -> Result<VerifiedYouTubeMember> {
        Ok(VerifiedYouTubeMember {
            origin: "https://platform.example.test".into(),
            member_id: self.member.clone(),
            email: "member@example.test".into(),
            expires_at: "2099-01-01T00:00:00Z".into(),
        })
    }

    fn read_published_catalog(
        &self,
        _: &str,
        _: &str,
        params: BTreeMap<String, String>,
    ) -> Result<Value> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        let mut reply = if params["kind"] == "discovery" {
            serde_json::from_str::<Value>(include_str!(
                "../../../../../../../contracts/fixtures/resource-discovery-v1.json"
            ))
            .unwrap()["growth7d"]
                .clone()
        } else {
            let mut page = serde_json::from_str::<Value>(include_str!(
                "../../../../../../../contracts/fixtures/resource-library.json"
            ))
            .unwrap()["videos"]
                .clone();
            page["data"]["items"][0]["thumbnail"] =
                json!("https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg");
            page["data"]["items"][0]["durationSeconds"] = json!(3751);
            page
        };
        reply["profile"] = json!("local-development");
        Ok(reply)
    }
}

#[test]
fn member_admission_preserves_invalid_raw_configs_and_freezes_one_bound_target() {
    let temp = tempfile::tempdir().unwrap();
    let catalog = Arc::new(PublishedCatalog {
        member: new_id(),
        reads: AtomicUsize::new(0),
    });
    let account = DesktopAccount::open_youtube(
        &temp.path().join("account"),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(String::new()))),
        catalog.clone(),
    )
    .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("out"),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
    );
    let scope = desktop
        .youtube_workspace_login()
        .unwrap()
        .session_scope
        .unwrap();
    let ws = desktop.lock().unwrap().workspace.clone().unwrap();
    let channel_id = "UCaaaaaaaaaaaaaaaaaaaaaa";
    let account_id = "google-one";
    let prepare = || {
        desktop.automation_command(AutomationCommand::Prepare {
            screen_sources: false,
            request: new_id(),
            scope: scope.clone(),
            pipeline_version: Some(2),
        })
    };
    let manual = || {
        desktop.automation_command(AutomationCommand::Manual {
            theater: Default::default(),
            request: new_id(),
            scope: scope.clone(),
            account: account_id.into(),
            channel: channel_id.into(),
            resource: "AAAAAAAAAAA".into(),
            source_mode: None,
            material_mode: Some(MaterialMode::ReuseSource),
        })
    };
    let assert_rejected = || {
        assert!(manual().is_err());
        assert!(prepare().is_err());
        assert_eq!(catalog.reads.load(Ordering::SeqCst), 0);
        assert!(ws.jobs().unwrap().is_empty());
        assert!(ws.automation_batches().unwrap().is_empty());
        assert!(ws.resource_usage().unwrap().is_empty());
        assert!(!adapters.started.load(Ordering::SeqCst));
        assert!(!adapters.image_started.load(Ordering::SeqCst));
    };
    assert_rejected();
    ws.update_settings(|s| {
        let channel = Channel {
            id: channel_id.into(),
            name: "绑定频道".into(),
            account_id: account_id.into(),
            ..Default::default()
        };
        s.google_accounts = vec![
            GoogleAccount {
                id: account_id.into(),
                label: "当前账号".into(),
                channels: vec![channel.clone()],
                state: GoogleState::Connected,
                updated_at: now(),
            },
            GoogleAccount {
                id: "old".into(),
                label: "历史账号".into(),
                channels: vec![],
                state: GoogleState::Disconnected,
                updated_at: now(),
            },
        ];
        s.channels = vec![channel];
        s.selected_google_account = account_id.into();
        s.selected_channel = channel_id.into();
        Ok(())
    })
    .unwrap();
    ws.set_secret(
        "google_client",
        Some(&GoogleClient {
            client_id: "synthetic.apps.googleusercontent.com".into(),
            client_secret: "synthetic".into(),
        }),
    )
    .unwrap();
    let config: AutomationConfig = serde_json::from_value(json!({"channels":[{
        "channel_id":channel_id,"account_id":account_id,"target":1,"audience":"general","visibility":"unlisted"
    }]})).unwrap();
    let mut incompatible_duration = config.clone();
    incompatible_duration.selection_defaults =
        Some(crate::publisher::automation::SelectionPolicy {
            max_duration_seconds: Some(2400),
            ..Default::default()
        });
    assert!(
        desktop
            .automation_command(AutomationCommand::Save {
                config: incompatible_duration
            })
            .err()
            .unwrap()
            .message
            .contains("大于 40 分钟")
    );
    desktop
        .automation_command(AutomationCommand::Save { config })
        .unwrap();
    assert_rejected();
    ws.update_settings(|s| {
        s.channel_theater = Some(ChannelTheater {
            channel_id: channel_id.into(),
            theater: Theater::Zh,
        });
        s.channel_audience = Some(ChannelAudience {
            channel_id: channel_id.into(),
            audience: ChannelAudienceValue::Kids,
        });
        s.google_accounts[1].state = GoogleState::Connected;
        Ok(())
    })
    .unwrap();
    assert_rejected();
    ws.update_settings(|s| {
        s.google_accounts[1].state = GoogleState::Disconnected;
        Ok(())
    })
    .unwrap();

    let db = rusqlite::Connection::open(ws.root().join("workspace.sqlite3")).unwrap();
    let saved: String = db
        .query_row("SELECT body FROM automation_settings WHERE id=1", [], |r| {
            r.get(0)
        })
        .unwrap();
    let original: Value = serde_json::from_str(&saved).unwrap();
    let mut novel = original.clone();
    novel["channels"][0]["genre"] = json!("novel");
    let mut other = original["channels"][0].clone();
    other["channel_id"] = json!("UCbbbbbbbbbbbbbbbbbbbbbb");
    let mut multiple = original.clone();
    multiple["channels"] = json!([original["channels"][0], other]);
    let mut mismatched = original.clone();
    mismatched["channels"] = json!([other]);
    for invalid in [novel, multiple] {
        let raw = invalid.to_string();
        db.execute("UPDATE automation_settings SET body=?1 WHERE id=1", [&raw])
            .unwrap();
        assert!(prepare().is_err());
        let after: String = db
            .query_row("SELECT body FROM automation_settings WHERE id=1", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(after, raw);
        assert!(ws.automation_batches().unwrap().is_empty());
        assert!(ws.jobs().unwrap().is_empty());
        assert_eq!(catalog.reads.load(Ordering::SeqCst), 0);
    }
    let old_binding = mismatched.to_string();
    db.execute(
        "UPDATE automation_settings SET body=?1 WHERE id=1",
        [&old_binding],
    )
    .unwrap();
    let effective = ws.load_automation_config(true).unwrap();
    assert_eq!(effective.channels.len(), 1);
    assert_eq!(effective.channels[0].channel_id, channel_id);
    assert_eq!(effective.channels[0].visibility, Visibility::Public);
    let unchanged: String = db
        .query_row("SELECT body FROM automation_settings WHERE id=1", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(unchanged, old_binding);
    db.execute(
        "UPDATE automation_settings SET body=?1 WHERE id=1",
        [&saved],
    )
    .unwrap();
    let old_profile = crate::publisher::publication::PublicationProfile {
        material_mode: Some(MaterialMode::ReuseSource),
        title_prefix: Some("舊頻道前綴".into()),
        append_template: Some(true),
        template: "舊頻道尾文".into(),
        fixed_tags: vec!["舊標籤".into()],
        generation_notes: Some("舊備註".into()),
        ..Default::default()
    };
    db.execute(
        "INSERT INTO publication_profiles VALUES(?1,7,?2)",
        rusqlite::params![channel_id, serde_json::to_string(&old_profile).unwrap()],
    )
    .unwrap();
    let save_strategy = |scope: &str, revision, prefix: Option<&str>, badge| {
        desktop.publication_command(PublicationCommand::Save {
            scope: scope.into(),
            revision,
            profile: Some(PublicationProfile {
                title_prefix: prefix.map(str::to_owned),
                cover_badge_policy: badge,
                ..old_profile.clone()
            }),
        })
    };
    let save_prefix =
        |scope: &str, revision, prefix: Option<&str>| save_strategy(scope, revision, prefix, None);
    let foreign = "UCbbbbbbbbbbbbbbbbbbbbbb";
    let english = format!("theater:en:{channel_id}");
    for scope in ["", foreign, english.as_str()] {
        assert_eq!(
            save_prefix(scope, 7, Some("其他前綴")).err().unwrap().code,
            "publication_scope"
        );
    }
    assert!(save_prefix(channel_id, 7, Some("太".repeat(16).as_str())).is_err());
    assert_eq!(
        save_prefix(channel_id, 6, Some("並行修改"))
            .err()
            .unwrap()
            .code,
        "publication_conflict"
    );
    assert!(save_strategy(channel_id, 7, None, Some(CoverBadgePolicy::FullEp)).is_err());
    let reply = save_strategy(
        channel_id,
        7,
        Some("【精选全集短剧】"),
        Some(CoverBadgePolicy::ViralZh),
    )
    .unwrap();
    assert_eq!(reply.settings.profiles.len(), 2);
    let profile = reply
        .settings
        .profiles
        .iter()
        .find(|record| record.scope == channel_id)
        .unwrap();
    assert_eq!(profile.revision, 8);
    assert_eq!(
        profile.profile.as_ref().unwrap().title_prefix.as_deref(),
        Some("【精選全集短劇】")
    );
    let body: String = db
        .query_row(
            "SELECT body FROM publication_profiles WHERE scope=?1",
            [channel_id],
            |row| row.get(0),
        )
        .unwrap();
    let persisted: PublicationProfile = serde_json::from_str(&body).unwrap();
    assert_eq!(persisted.append_template, Some(false));
    assert_eq!(
        persisted.cover_badge_policy,
        Some(CoverBadgePolicy::ViralZh)
    );
    assert!(persisted.template.is_empty() && persisted.fixed_tags.is_empty());
    assert_eq!(persisted.generation_notes, None);
    assert_eq!(
        desktop
            .save_branding_draft("頻道名稱", "形象要求")
            .unwrap_err()
            .code,
        "channel_branding_retired"
    );
    assert_eq!(
        desktop
            .generate_branding("頻道名稱", "形象要求", BrandingAction::Both)
            .unwrap_err()
            .code,
        "channel_branding_retired"
    );
    assert_eq!(
        desktop
            .channel_profile(ChannelProfileCommand::Generate {
                scope: channel_id.into(),
                revision: 0,
                regenerate: false,
            })
            .unwrap_err()
            .code,
        "channel_branding_retired"
    );
    desktop.cancel_branding().unwrap();
    desktop
        .channel_profile(ChannelProfileCommand::Cancel)
        .unwrap();
    let batch = prepare().unwrap().automation.batch.unwrap();
    let targets = &batch.selection_config.as_ref().unwrap().channels;
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].audience, Audience::Kids);
    assert_eq!(targets[0].visibility, Visibility::Unlisted);
    assert_eq!(targets[0].account_id, account_id);
    assert_eq!(targets[0].channel_id, channel_id);
    assert_eq!(batch.members.len(), 1);
    assert_eq!(batch.members[0].target, targets[0]);
    let profile = &batch.members[0].publication.as_ref().unwrap().profile;
    assert_eq!(profile.material_mode, Some(MaterialMode::AiRegenerate));
    assert_eq!(profile.append_template, Some(false));
    assert_eq!(profile.title_prefix.as_deref(), Some("【精選全集短劇】"));
    assert_eq!(profile.cover_badge_policy, Some(CoverBadgePolicy::ViralZh));
    assert!(profile.template.is_empty() && profile.fixed_tags.is_empty());
    assert_eq!(profile.generation_notes, None);
    assert!(save_prefix(channel_id, 8, None).is_err());
    ws.end_automation(&batch.id).unwrap();
    db.execute(
        "UPDATE publication_profiles SET body='malformed' WHERE scope=?1",
        [channel_id],
    )
    .unwrap();
    // The invalid legacy row can still be replaced using its stored revision.
    let unreadable = desktop
        .publication_command(PublicationCommand::Read)
        .unwrap()
        .settings;
    let record = unreadable
        .profiles
        .iter()
        .find(|record| record.scope == channel_id)
        .unwrap();
    assert_eq!(record.revision, 8);
    assert_eq!(record.profile.as_ref().unwrap().title_prefix, None);
    save_strategy(
        channel_id,
        8,
        Some("【手動精選】"),
        Some(CoverBadgePolicy::None),
    )
    .unwrap();
    let previous = ws.automation_batch().unwrap().unwrap();
    assert_eq!(
        previous.members[0]
            .publication
            .as_ref()
            .unwrap()
            .profile
            .title_prefix
            .as_deref(),
        Some("【精選全集短劇】")
    );
    assert_eq!(
        previous.members[0]
            .publication
            .as_ref()
            .unwrap()
            .profile
            .cover_badge_policy,
        Some(CoverBadgePolicy::ViralZh)
    );
    let job = ws.get(&manual().unwrap().job_id.unwrap()).unwrap();
    assert_eq!(job.duration, Some(3751.0));
    assert!(job.video_path.is_empty());
    assert!(job.title.is_empty() && job.description.is_empty() && job.rights);
    assert!(!job.source_title.is_empty());
    assert_eq!(
        (
            job.google_account_id.as_str(),
            job.channel_id.as_str(),
            job.audience
        ),
        (account_id, channel_id, Audience::Kids)
    );
    assert_eq!(job.visibility, Visibility::Unlisted);
    assert_eq!(job.material_mode, Some(MaterialMode::AiRegenerate));
    let binding = job.publication.as_ref().unwrap();
    let draft = ws.publication_draft(&binding.draft_id).unwrap();
    assert_eq!(draft.profile.title_prefix.as_deref(), Some("【手動精選】"));
    assert_eq!(draft.profile_revision, 9);
    assert_eq!(
        draft.profile.cover_badge_policy,
        Some(CoverBadgePolicy::None)
    );
    assert_eq!(draft.profile.append_template, Some(false));
    assert_eq!(draft.profile.generation_notes, None);
    assert!(draft.profile.template.is_empty() && draft.profile.fixed_tags.is_empty());
    assert_eq!(manual().unwrap().job_id.as_deref(), Some(job.id.as_str()));

    save_strategy(channel_id, 9, None, Some(CoverBadgePolicy::Hot)).unwrap();
    let edited = desktop
        .save_job(
            &job.id,
            JobEdit {
                title: Some("她被赶出家门后总裁跪下道歉".into()),
                description: Some("她獨自走進漆黑的雨夜。".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(edited.title.starts_with("【手動精選】她被趕出家門後總裁"));
    assert!(edited.cleanup_approval.is_some());
    let saved = ws.publication_draft(&binding.draft_id).unwrap();
    assert_eq!(
        saved.profile.cover_badge_policy,
        Some(CoverBadgePolicy::None)
    );
    assert_eq!(
        saved.state,
        crate::publisher::publication::PublicationState::Ready
    );
    assert!(saved.cleanup_reviewed.is_some());

    let historical = ws
        .mutate_publication(&saved.id, saved.revision, |draft| {
            draft.profile = old_profile.clone();
            draft.profile_revision = 7;
            Ok(())
        })
        .unwrap();
    let historical_job = ws
        .update(&job.id, |job| {
            job.material_mode = Some(MaterialMode::ReuseSource);
            job.source_mode = Some(SourceMode::SourceWithChannel);
            job.publication = Some(historical.binding());
            Ok(())
        })
        .unwrap();
    let same = manual().unwrap().job_id.unwrap();
    let original = ws.get(&same).unwrap();
    assert_eq!(original.material_mode, Some(MaterialMode::ReuseSource));
    assert_eq!(
        original.publication.as_ref().unwrap().draft_id,
        historical.id
    );
    let frozen = ws
        .prepare_job_publication(&original, ws.publication_input(&historical_job).unwrap())
        .unwrap();
    assert_eq!(frozen.profile_revision, 7);
    assert_eq!(frozen.profile.title_prefix.as_deref(), Some("舊頻道前綴"));
    assert_eq!(frozen.profile.template, "舊頻道尾文");
    ws.update_settings(|settings| {
        settings.channel_theater = Some(ChannelTheater {
            channel_id: channel_id.into(),
            theater: Theater::En,
        });
        Ok(())
    })
    .unwrap();
    assert!(save_strategy(&english, 0, None, Some(CoverBadgePolicy::ViralZh)).is_err());
    let settings = save_strategy(&english, 0, None, Some(CoverBadgePolicy::FullEp))
        .unwrap()
        .settings;
    for (scope, badge) in [
        (channel_id, CoverBadgePolicy::Hot),
        (english.as_str(), CoverBadgePolicy::FullEp),
    ] {
        let profile = settings
            .profiles
            .iter()
            .find(|record| record.scope == scope)
            .and_then(|record| record.profile.as_ref())
            .unwrap();
        assert_eq!(profile.cover_badge_policy, Some(badge));
    }
    assert!(!adapters.started.load(Ordering::SeqCst));
    assert!(!adapters.image_started.load(Ordering::SeqCst));
}

#[derive(Default)]
struct LegacyTaskGeneration {
    actions: Mutex<Vec<&'static str>>,
}

impl AiGateway for LegacyTaskGeneration {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(
            json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"poster","capabilities":["image"]}]}),
        )
    }

    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        Ok(json!({"features":{"referenceImages":true}}))
    }

    fn response(
        &self,
        _: &AiConnection,
        payload: &Value,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        assert_eq!(payload["text"]["format"]["name"], "youtube_materials_v4");
        assert_eq!(payload["input"][0]["content"][1]["type"], "input_image");
        self.actions.lock().unwrap().push("text");
        Ok(json!({"output_text":json!({
            "track":"female_romance",
            "title":"她撕開了失蹤的真相",
            "plot_summary":"她循著舊信回到了十年前離開的家，終於發現那場意外背後的真相。",
            "hashtags":["閃婚","短劇","契約婚姻","豪門恩怨","反轉","隱藏身份"],
            "keywords":["劇情","閃婚","豪門","契約婚姻","短劇","真假千金","反轉","隱藏身份","女主","完結"],
            "cover_badge":"TOP_1",
            "cover_headline":"舊信藏真相",
            "visual_style":"suspense","layout":"split",
            "cover_scene_prompt":"A woman holding a letter in a dark doorway."
        }).to_string()}))
    }

    fn image(
        &self,
        _: &AiConnection,
        payload: &Value,
        reference: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        assert_eq!(reference.unwrap().bytes, b"synthetic-cover");
        assert_eq!(payload["size"], "2048x1152");
        let prompt = payload["prompt"].as_str().unwrap();
        assert!(prompt.contains("16:9") && prompt.contains("TOP-LEFT SAFE ZONE"));
        assert!(prompt.contains("舊信藏真相"));
        assert!(prompt.contains("diagonal seam") && prompt.contains("acid yellow"));
        self.actions.lock().unwrap().push("image");
        Ok(json!({"data":[{"b64_json":"Zg=="}]}))
    }
}

#[test]
fn paused_legacy_resource_regenerates_copy_and_poster_then_finishes_upload() {
    let temp = tempfile::tempdir().unwrap();
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(String::new()))),
        Arc::new(PublishedCatalog {
            member: new_id(),
            reads: AtomicUsize::new(0),
        }),
    )
    .unwrap();
    let channel = "UCaaaaaaaaaaaaaaaaaaaaaa";
    let pipeline = Arc::new(Pipeline {
        bound_channel: Some(channel),
        ..Default::default()
    });
    pipeline.raw_download.store(true, Ordering::SeqCst);
    pipeline.generated_publication.store(true, Ordering::SeqCst);
    let ai = Arc::new(LegacyTaskGeneration::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("out"),
        pipeline.clone(),
        ai.clone(),
        pipeline.clone(),
        Arc::new(Adapters::default()),
    );
    let scope = desktop
        .youtube_workspace_login()
        .unwrap()
        .session_scope
        .unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let google = super::super::youtube_workspace::register_test_channel(&store, channel);
    store.set_secret("openai_key", Some(&"synthetic")).unwrap();
    store
        .update_settings(|settings| {
            settings.channel_theater = Some(ChannelTheater {
                channel_id: channel.into(),
                theater: Theater::Zh,
            });
            settings.channel_audience = Some(ChannelAudience {
                channel_id: channel.into(),
                audience: ChannelAudienceValue::General,
            });
            settings.text_provider = TextProvider::Api;
            settings.text_model = "writer".into();
            settings.image_model = "poster".into();
            settings.ai_base_url = "https://model.example.test/v1".into();
            Ok(())
        })
        .unwrap();
    let id = desktop
        .automation_command(AutomationCommand::Manual {
            theater: Theater::Zh,
            request: new_id(),
            scope: scope.clone(),
            resource: "AAAAAAAAAAA".into(),
            account: google,
            channel: channel.into(),
            source_mode: None,
            material_mode: None,
        })
        .unwrap()
        .job_id
        .unwrap();
    let old = store
        .update(&id, |job| {
            job.title = job.resource.as_ref().unwrap().title.clone();
            job.description.clear();
            job.state = JobState::Paused;
            job.stage = Stage::Reference;
            job.visibility = Visibility::Private;
            job.error_code = "source_image_timeout".into();
            Ok(())
        })
        .unwrap();
    assert!(
        old.cover_path.is_empty() && old.video_path.is_empty() && old.reference_path.is_empty()
    );
    assert_eq!(
        desktop
            .publication_command(PublicationCommand::PaidStatus { job: id.clone() })
            .unwrap()
            .source_poster_available,
        Some(true)
    );
    assert_eq!(
        desktop
            .publish_manual_tasks(vec![id.clone()], &scope)
            .unwrap(),
        1
    );
    let deadline = Instant::now() + Duration::from_secs(25);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline, "legacy job did not settle");
        std::thread::sleep(Duration::from_millis(10));
    }
    let job = store.get(&id).unwrap();
    assert_eq!(job.state, JobState::Done, "{}", job.message);
    assert_eq!(job.action, Some(Action::ResourcePublish));
    assert_eq!(job.youtube_id, "REMOTE00001");
    assert_ne!(job.title, old.title);
    assert_eq!(job.source_title, old.source_title);
    assert!(job.cover_uploaded && job.reviewed);
    assert!(crate::publisher::rules::publish::text_approval_valid(&job).unwrap());
    assert_eq!(ai.actions.lock().unwrap().as_slice(), &["text", "image"]);
    let operations = pipeline.calls.lock().unwrap();
    let required = [
        "metadata",
        "download",
        "poster",
        "badge",
        "create",
        "chunk",
        "thumbnail",
        "publish",
    ];
    assert_eq!(
        operations
            .iter()
            .copied()
            .filter(|operation| required.contains(operation))
            .collect::<Vec<_>>(),
        required,
    );
}

/// A synthetic provider counts the POST received over loopback before dropping its response.
#[derive(Default)]
struct InterruptedGeneration(AtomicUsize);

impl AiGateway for InterruptedGeneration {
    fn models(&self, _: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
        Ok(
            json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"poster","capabilities":["image"]}]}),
        )
    }

    fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
        panic!("unexpected capability request")
    }

    fn response(
        &self,
        _: &AiConnection,
        payload: &Value,
        key: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::{TcpListener, TcpStream},
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        assert_eq!(payload["text"]["format"]["name"], "youtube_materials_v4");
        assert_eq!(payload["input"][0]["content"][1]["type"], "input_image");
        let body = serde_json::to_vec(payload).unwrap();
        let upstream_id = std::thread::scope(|scope| {
            scope.spawn(|| {
                let (stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream);
                let mut headers = String::new();
                while !headers.ends_with("\r\n\r\n") {
                    assert!(reader.read_line(&mut headers).unwrap() > 0);
                }
                assert!(headers.starts_with("POST /v1/responses HTTP/1.1\r\n"));
                assert!(headers.contains(&format!("Idempotency-Key: {key}\r\n")));
                let mut received = vec![0; body.len()];
                reader.read_exact(&mut received).unwrap();
                assert_eq!(received, body);
                self.0.fetch_add(1, Ordering::SeqCst);
                reader.get_mut().write_all(
                    b"HTTP/1.1 200 OK\r\nX-Request-ID: upstream-v3\r\nContent-Length: 500\r\n\r\n{",
                ).unwrap();
            });
            let mut client = TcpStream::connect(address).unwrap();
            write!(
                client,
                "POST /v1/responses HTTP/1.1\r\nHost: {address}\r\nIdempotency-Key: {key}\r\nContent-Length: {}\r\n\r\n",
                body.len()
            ).unwrap();
            client.write_all(&body).unwrap();
            let mut reply = String::new();
            client.read_to_string(&mut reply).unwrap();
            let (headers, incomplete) = reply.split_once("\r\n\r\n").unwrap();
            assert_eq!(incomplete, "{");
            headers
                .lines()
                .find_map(|line| line.strip_prefix("X-Request-ID: "))
                .unwrap()
                .to_owned()
        });
        let mut error = Error::business("ai_result_unknown", "模拟上游已接收生成请求后断流");
        error.upstream_request_id = Some(upstream_id);
        Err(error)
    }

    fn image(
        &self,
        _: &AiConnection,
        _: &Value,
        _: Option<AiImageReference<'_>>,
        _: &str,
        _: &AtomicBool,
    ) -> Result<Value> {
        panic!("text outcome unknown, image must not run")
    }
}

fn start_youtube_batch(
    legacy: bool,
    screen_sources: bool,
    configure: impl FnOnce(&Pipeline),
) -> (
    tempfile::TempDir,
    PublisherDesktop,
    Arc<Pipeline>,
    Arc<InterruptedGeneration>,
    BTreeMap<String, f64>,
) {
    let temp = tempfile::tempdir().unwrap();
    let catalog = Arc::new(PublishedCatalog {
        member: new_id(),
        reads: AtomicUsize::new(0),
    });
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(String::new()))),
        catalog,
    )
    .unwrap();
    let channel = "UCaaaaaaaaaaaaaaaaaaaaaa";
    let pipeline = Arc::new(Pipeline {
        bound_channel: Some(channel),
        ..Default::default()
    });
    pipeline.raw_download.store(true, Ordering::SeqCst);
    let upstream = Arc::new(InterruptedGeneration::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("out"),
        pipeline.clone(),
        upstream.clone(),
        pipeline.clone(),
        Arc::new(Adapters::default()),
    );
    let scope = desktop
        .youtube_workspace_login()
        .unwrap()
        .session_scope
        .unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let google = super::super::youtube_workspace::register_test_channel(&store, channel);
    store.set_secret("openai_key", Some(&"synthetic")).unwrap();
    store
        .update_settings(|s| {
            s.channel_theater = Some(ChannelTheater {
                channel_id: channel.into(),
                theater: Theater::Zh,
            });
            s.channel_audience = Some(ChannelAudience {
                channel_id: channel.into(),
                audience: ChannelAudienceValue::General,
            });
            s.text_provider = TextProvider::Api;
            s.text_model = "writer".into();
            s.image_model = "poster".into();
            s.ai_base_url = "https://model.example.test/v1".into();
            Ok(())
        })
        .unwrap();
    let config = serde_json::from_value(json!({
        "channels": [{
            "channel_id": channel, "account_id": google, "target": 1,
            "audience": "general", "visibility": "private"
        }]
    }))
    .unwrap();
    desktop
        .automation_command(AutomationCommand::Save { config })
        .unwrap();
    let batch = desktop
        .automation_command(AutomationCommand::Prepare {
            screen_sources,
            request: new_id(),
            scope,
            pipeline_version: Some(3),
        })
        .unwrap()
        .automation
        .batch
        .unwrap();
    if legacy {
        legacy_source_policy(&desktop, &batch);
    }
    if screen_sources {
        assert_eq!(pipeline.calls.lock().unwrap().as_slice(), ["metadata"]);
    } else {
        assert!(pipeline.calls.lock().unwrap().is_empty());
    }
    assert_eq!(upstream.0.load(Ordering::SeqCst), 0);
    let screened = batch.pipeline.unwrap().check_seconds;
    assert!(
        screened.is_empty(),
        "preflight time must not consume the execution budget"
    );
    configure(&pipeline);
    desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id,
            revision: batch.revision,
            digest: batch.digest,
            rights: true,
            reviewed: true,
            baselines: vec![DailyBaseline {
                channel_id: channel.into(),
                count: 0,
                acknowledge_unknown: true,
            }],
        })
        .unwrap();
    (temp, desktop, pipeline, upstream, screened)
}

#[test]
fn catalog_only_confirm_combines_metadata_and_download_and_respects_real_challenge() {
    for blocked in [false, true] {
        let (_temp, desktop, pipeline, upstream, _) = start_youtube_batch(false, false, |media| {
            if blocked {
                media
                    .source_failures
                    .lock()
                    .unwrap()
                    .push_back("source_metadata_bot_challenge");
            }
        });
        let deadline = Instant::now() + Duration::from_secs(30);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(10));
        }
        let calls = pipeline.calls.lock().unwrap();
        assert!(!calls.contains(&"metadata"), "{calls:?}");
        assert_eq!(
            calls.iter().filter(|&&s| s == "inline").count(),
            1,
            "{calls:?}"
        );
        assert_eq!(
            calls.iter().filter(|&&s| s == "download").count(),
            usize::from(!blocked),
            "{calls:?}"
        );
        assert_eq!(upstream.0.load(Ordering::SeqCst), usize::from(!blocked));
        assert!(!calls.contains(&"create"));
    }
}

#[test]
fn retry_before_source_header_keeps_one_extraction_per_attempt() {
    let (_temp, desktop, pipeline, upstream, _) = start_youtube_batch(false, false, |media| {
        media
            .source_failures
            .lock()
            .unwrap()
            .push_back("source_metadata_connection_failed");
    });
    let deadline = Instant::now() + Duration::from_secs(30);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let calls = pipeline.calls.lock().unwrap();
    assert!(!calls.contains(&"metadata"), "{calls:?}");
    assert_eq!(
        calls.iter().filter(|&&s| s == "inline").count(),
        2,
        "{calls:?}"
    );
    assert_eq!(calls.iter().filter(|&&s| s == "download").count(), 1);
    assert_eq!(upstream.0.load(Ordering::SeqCst), 1);
    assert!(!calls.contains(&"create"));
}

#[test]
fn shared_network_outage_before_header_pauses_without_burning_replacements() {
    let (_temp, desktop, pipeline, upstream, before) = start_youtube_batch(false, false, |media| {
        media
            .source_failures
            .lock()
            .unwrap()
            .extend(["source_metadata_connection_failed"; 3]);
    });
    let deadline = Instant::now() + Duration::from_secs(30);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(20));
    }
    let state = desktop.snapshot().unwrap().automation.unwrap();
    let batch = state.batch.unwrap();
    assert_eq!(batch.state, AutomationState::Paused, "{}", batch.message);
    let saved = batch.pipeline.unwrap();
    assert!(saved.attempts.is_empty());
    assert_eq!(saved.check_seconds, before);
    assert_eq!(upstream.0.load(Ordering::SeqCst), 0);
    let calls = pipeline.calls.lock().unwrap();
    assert_eq!(
        calls.iter().filter(|&&s| s == "inline").count(),
        3,
        "{calls:?}"
    );
    assert!(
        !calls
            .iter()
            .any(|s| matches!(*s, "metadata" | "download" | "create"))
    );
}

#[test]
fn single_extraction_challenge_preserves_budget_and_requires_an_explicit_probe() {
    let (_temp, desktop, pipeline, upstream, screened) = start_youtube_batch(true, true, |media| {
        media
            .source_failures
            .lock()
            .unwrap()
            .extend(["source_metadata_bot_challenge", "source_metadata_timeout"]);
    });
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let wait = || {
        let end = Instant::now() + Duration::from_secs(15);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(10));
        }
        store.automation_batch().unwrap().unwrap()
    };
    let first = wait();
    assert_eq!(first.state, AutomationState::Paused, "{}", first.message);
    let id = first.members[0].job_id.as_ref().unwrap();
    assert_eq!(
        store.get(id).unwrap().error_code,
        "source_metadata_bot_challenge"
    );
    assert_eq!(
        first.pipeline.as_ref().unwrap().check_seconds,
        screened,
        "shared source challenges must not consume additional candidate budget"
    );
    desktop
        .automation_command(AutomationCommand::Control {
            id: first.id,
            revision: first.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    let second = wait();
    assert_eq!(second.state, AutomationState::Paused);
    assert_eq!(second.members[0].job_id.as_ref().unwrap(), id);
    assert_eq!(store.get(id).unwrap().error_code, "source_recheck_failed");
    assert_eq!(upstream.0.load(Ordering::SeqCst), 0);
    let calls = pipeline.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|&&s| s == "inline").count(), 1);
    assert_eq!(
        calls.iter().filter(|&&s| s == "metadata").count(),
        2,
        "one screening probe and one explicit recheck"
    );
    assert!(!calls.contains(&"download") && !calls.contains(&"create"));
}

#[test]
fn single_extraction_changed_download_never_reaches_paid_generation() {
    let (_temp, desktop, pipeline, upstream, _) = start_youtube_batch(false, true, |media| {
        media
            .download_metadata_changed
            .store(true, Ordering::SeqCst);
    });
    let end = Instant::now() + Duration::from_secs(15);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < end);
        std::thread::sleep(Duration::from_millis(10));
    }
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let job = store.jobs().unwrap().remove(0);
    assert_eq!(job.error_code, "source_metadata_changed", "{}", job.message);
    assert!(job.source_download_mismatch && Path::new(&job.video_path).is_file());
    assert_eq!(upstream.0.load(Ordering::SeqCst), 0);
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn v3_resume_and_selected_retry_do_not_resend_a_paid_post_with_unknown_outcome() {
    let (_temp, desktop, pipeline, upstream, _) = start_youtube_batch(false, true, |_| {});
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let settled = |action: &str| {
        let deadline = Instant::now() + Duration::from_secs(30);
        while desktop.snapshot().unwrap().background_work.tasks {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(25));
        }
        let current = store.automation_batch().unwrap().unwrap();
        let member = &current.members[0];
        let job = store.get(member.job_id.as_deref().unwrap()).unwrap();
        assert!(job.title.is_empty() && job.description.is_empty());
        assert_eq!(job.source_title, member.resource.title);
        assert_eq!(job.name, member.resource.title);
        let draft = job
            .publication
            .as_ref()
            .expect("job must retain the producing draft")
            .draft_id
            .clone();
        let receipt = store
            .publication_request(&draft)
            .unwrap()
            .expect("job must retain the submitted text request");
        assert_eq!(receipt.upstream_request_id.as_deref(), Some("upstream-v3"));
        assert!(
            receipt.pending(),
            "{action} must preserve the unresolved request"
        );
        assert_eq!(
            upstream.0.load(Ordering::SeqCst),
            1,
            "{action} resubmitted a paid POST (job code {})",
            job.error_code
        );
        assert_eq!(
            current.members[0].state,
            MemberState::Attention,
            "{current:?}"
        );
        assert!(current.pipeline.as_ref().unwrap().retries.is_empty());
        assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
        (current, receipt.key)
    };
    let (current, key) = settled("Confirm");
    {
        let calls = pipeline.calls.lock().unwrap();
        assert_eq!(calls.iter().filter(|&&call| call == "download").count(), 1);
        assert_eq!(
            calls.iter().filter(|&&s| s == "metadata").count(),
            1,
            "no extra probe after screening: {calls:?}"
        );
        assert_eq!(calls.iter().filter(|&&s| s == "inline").count(), 1);
    }
    desktop
        .automation_command(AutomationCommand::Control {
            id: current.id,
            revision: current.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    let (current, resumed_key) = settled("Resume");
    assert_eq!(key, resumed_key);
    let blocked = desktop
        .automation_command(AutomationCommand::Retry {
            id: current.id.clone(),
            revision: current.revision,
            members: vec![current.members[0].id.clone()],
        })
        .err()
        .expect("an unresolved paid request needs an explicit decision");
    assert_eq!(blocked.code, "ai_request_pending");
    assert_eq!(settled("Retry").1, key);
    let member = &current.members[0];
    let job_id = member.job_id.as_ref().unwrap();
    let decision = |batch: &AutomationBatch, request: &str, retry: bool| {
        desktop.publication_command(PublicationCommand::BatchResolvePaid {
            batch: batch.id.clone(),
            revision: batch.revision,
            member: member.id.clone(),
            job: job_id.clone(),
            target: crate::publisher::publication::PaidTarget::DraftText,
            key: request.into(),
            retry,
        })
    };
    assert!(
        desktop
            .publication_command(PublicationCommand::ResolvePaid {
                job: job_id.clone(),
                target: crate::publisher::publication::PaidTarget::DraftText,
                key: key.clone(),
                retry: true
            })
            .is_err()
    );
    assert!(decision(&current, "obsolete", true).is_err());
    assert_eq!(upstream.0.load(Ordering::SeqCst), 1);
    assert!(decision(&current, &key, true).is_err()); // the mock also truncates this response
    assert_eq!(upstream.0.load(Ordering::SeqCst), 2);
    let after = store.automation_batch().unwrap().unwrap();
    assert!(decision(&after, &key, true).is_err());
    let pending = desktop
        .publication_command(PublicationCommand::PaidStatus {
            job: job_id.clone(),
        })
        .unwrap();
    let replacement = &pending.paid_requests[0];
    assert_ne!(&replacement.key, &key);
    decision(&after, &replacement.key, false).unwrap();
    let receipt = desktop
        .publication_command(PublicationCommand::PaidStatus {
            job: job_id.clone(),
        })
        .unwrap();
    assert!(receipt.paid_requests.is_empty());
    assert_eq!(upstream.0.load(Ordering::SeqCst), 2);
    let final_batch = store.automation_batch().unwrap().unwrap();
    let final_job = store.get(job_id).unwrap();
    assert_eq!(
        final_batch.members[0].job_fingerprint,
        Some(crate::publisher::automation::job_fingerprint(&final_job).unwrap())
    );
    assert_eq!(final_batch.members[0].state, MemberState::Attention);
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn recovery_youtube_real_admission_inline_block_releases_only_unpaid_slot() {
    let (_temp, desktop, pipeline, upstream, screened) =
        start_youtube_batch(false, true, |media| {
            media
                .source_failures
                .lock()
                .unwrap()
                .push_back("source_metadata_bot_challenge");
        });
    let deadline = Instant::now() + Duration::from_secs(15);
    while desktop.snapshot().unwrap().background_work.tasks {
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(10));
    }
    let automation = desktop.snapshot().unwrap().automation.unwrap();
    let batch = automation.batch.unwrap();
    assert_eq!(batch.state, AutomationState::Ended, "{}", batch.message);
    assert_eq!(batch.members[0].state, MemberState::Released);
    let access = automation.source_access.unwrap();
    assert_eq!((access.streak, access.replacements), (1, 0));
    assert_eq!(batch.pipeline.unwrap().check_seconds, screened);
    assert_eq!(upstream.0.load(Ordering::SeqCst), 0);
    let calls = pipeline.calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|&&c| c == "inline").count(), 1);
    assert_eq!(calls.iter().filter(|&&c| c == "metadata").count(), 1);
    assert!(!calls.contains(&"download") && !calls.contains(&"create"));
}
