use super::*;

struct Members(Mutex<(String, &'static str)>);

impl YouTubeMembership for Members {
    fn verify(&self) -> Result<VerifiedYouTubeMember> {
        let identity = self.0.lock().unwrap();
        Ok(VerifiedYouTubeMember {
            origin: "https://platform.example.test".into(),
            member_id: identity.0.clone(),
            email: "person@example.test".into(),
            expires_at: identity.1.into(),
        })
    }
}

// Seed an existing 1.x draft directly so recovery tests do not use the retired creation IPC.
fn historical_link_job(desktop: &PublisherDesktop, video_id: &str) -> Job {
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    insert_historical(
        &store,
        Job {
            source_url: format!("https://www.youtube.com/watch?v={video_id}"),
            ..Default::default()
        },
    )
}
fn insert_historical(store: &Workspace, mut job: Job) -> Job {
    let owner = store.owner().unwrap();
    job.owner_id = Some(owner.account_id.clone());
    job.product_id = Some(owner.product_id.clone());
    job.id = new_id();
    let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    db.execute(
        "INSERT INTO jobs VALUES(?1,?2)",
        rusqlite::params![job.id, serde_json::to_string(&job).unwrap()],
    )
    .unwrap();
    job
}

pub(super) fn register_test_channel(store: &Workspace, channel: &str) -> String {
    store
        .set_secret(
            "google_client",
            Some(&GoogleClient {
                client_id: "synthetic.apps.googleusercontent.com".into(),
                client_secret: "synthetic-only".into(),
            }),
        )
        .unwrap();
    GooglePool::new(store)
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
                id: channel.into(),
                name: "隔离频道".into(),
                ..Default::default()
            }],
            "",
        )
        .unwrap()
}

#[test]
fn youtube_configures_member_models_and_imports_google_in_current_workspace() {
    struct Managed(Members, AtomicBool);
    impl YouTubeMembership for Managed {
        fn verify(&self) -> Result<VerifiedYouTubeMember> {
            self.0.verify()
        }

        fn model_connection(&self, origin: &str, member: &str) -> Result<Option<AiConnection>> {
            if !self.1.load(Ordering::SeqCst) {
                return Err(Error::business("authorization_pending", "等待授权同步"));
            }
            let verified = self.verify()?.validated()?;
            assert_eq!(
                (origin, member),
                (verified.origin.as_str(), verified.member_id.as_str())
            );
            Ok(Some(AiConnection {
                base_url: "https://model.example.test/v1".into(),
                proxy: String::new(),
                key: "key-for-one".into(),
            }))
        }
    }
    let temp = tempfile::tempdir().unwrap();
    let id = new_id();
    let authority = Arc::new(Managed(
        Members(Mutex::new((id.clone(), "2099-01-01T00:00:00Z"))),
        AtomicBool::new(false),
    ));
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(id))),
        authority.clone(),
    )
    .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("output"),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
        adapters,
    );
    desktop.youtube_workspace_login().unwrap();
    let monitors = desktop.lock().unwrap().monitors.take().unwrap();
    monitors.quiesce().unwrap();
    drop(monitors);
    assert!(
        desktop
            .snapshot()
            .unwrap()
            .settings
            .unwrap()
            .ai_base_url
            .is_empty()
    );
    authority.1.store(true, Ordering::SeqCst);
    assert_eq!(desktop.check_ai_service().unwrap().state, "ready");
    let snapshot = desktop.snapshot().unwrap();
    let settings = snapshot.settings.as_ref().unwrap();
    assert_eq!(settings.ai_base_url, "https://model.example.test/v1");
    assert_eq!(settings.text_model, "writer");
    assert_eq!(settings.image_model, "poster");
    assert!(snapshot.has_api_key);
    assert!(
        !serde_json::to_string(&snapshot)
            .unwrap()
            .contains("key-for-one")
    );
    assert!(
        desktop
            .save_services(
                ServiceEdit {
                    ai_base_url: Some("https://wrong.example.test/v1".into()),
                    ..Default::default()
                },
                "unmanaged-key"
            )
            .is_err()
    );

    assert!(desktop.configure_google(|| {
        assert!(desktop.context.try_lock().is_ok());
        desktop.snapshot()?;
        Ok(Some(br#"{"installed":{"client_id":"synthetic.apps.googleusercontent.com","client_secret":"synthetic-secret"}}"#.to_vec()))
    }).unwrap());
    assert_eq!(
        desktop.snapshot().unwrap().google_applications[0].client_id,
        "synthetic.apps.googleusercontent.com"
    );
}

#[test]
fn youtube_health_refreshes_missing_and_rotated_keys_once_during_model_discovery() {
    struct Managed {
        member: Members,
        key_version: AtomicUsize,
        grants: AtomicUsize,
        probes: Mutex<Vec<String>>,
        forbid: AtomicBool,
    }
    impl YouTubeMembership for Managed {
        fn verify(&self) -> Result<VerifiedYouTubeMember> {
            self.member.verify()
        }
        fn model_connection(&self, _: &str, _: &str) -> Result<Option<AiConnection>> {
            self.grants.fetch_add(1, Ordering::SeqCst);
            let version = self.key_version.load(Ordering::SeqCst);
            if version == 0 {
                return Err(Error::business("authorization_pending", "等待授权同步"));
            }
            Ok(Some(AiConnection {
                base_url: "https://model.example.test/v1".into(),
                proxy: String::new(),
                key: format!("managed-key-{version}"),
            }))
        }
    }
    impl AiGateway for Managed {
        fn models(&self, connection: &AiConnection, _: AiProbe, _: &AtomicBool) -> Result<Value> {
            self.probes.lock().unwrap().push(connection.key.clone());
            let version = self.key_version.load(Ordering::SeqCst);
            if self.forbid.load(Ordering::SeqCst) {
                return Err(crate::publisher::service_failure(
                    403,
                    &json!({"error":"license_inactive"}),
                ));
            }
            if connection.key != format!("managed-key-{version}") {
                return Err(crate::publisher::service_failure(
                    401,
                    &json!({"error":"invalid_api_key"}),
                ));
            }
            Ok(
                json!({"data":[{"id":"writer","capabilities":["text"]},{"id":"poster","capabilities":["image"]}]}),
            )
        }
        fn capabilities(&self, _: &AiConnection, _: &AtomicBool) -> Result<Value> {
            panic!("only model discovery may run")
        }
        fn response(&self, _: &AiConnection, _: &Value, _: &str, _: &AtomicBool) -> Result<Value> {
            panic!("health must not submit generation")
        }
        fn image(
            &self,
            _: &AiConnection,
            _: &Value,
            _: Option<AiImageReference<'_>>,
            _: &str,
            _: &AtomicBool,
        ) -> Result<Value> {
            panic!("health must not submit generation")
        }
    }
    let temp = tempfile::tempdir().unwrap();
    let id = new_id();
    let managed = Arc::new(Managed {
        member: Members(Mutex::new((id.clone(), "2099-01-01T00:00:00Z"))),
        key_version: AtomicUsize::new(0),
        grants: AtomicUsize::new(0),
        probes: Mutex::default(),
        forbid: AtomicBool::new(false),
    });
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(id))),
        managed.clone(),
    )
    .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("output"),
        adapters.clone(),
        managed.clone(),
        adapters.clone(),
        adapters,
    );
    desktop.youtube_workspace_login().unwrap();
    let monitors = desktop.lock().unwrap().monitors.take().unwrap();
    monitors.quiesce().unwrap();
    drop(monitors);
    managed.grants.store(0, Ordering::SeqCst);
    assert!(desktop.check_ai_service().is_err());
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    assert_eq!(store.secret::<String>("openai_key").unwrap(), None);
    let stop = AtomicBool::new(false);

    managed.key_version.store(1, Ordering::SeqCst);
    assert_eq!(
        desktop.ai.health(&store, true, &stop).unwrap().state,
        "ready"
    );
    managed.key_version.store(2, Ordering::SeqCst);
    assert_eq!(
        desktop.ai.health(&store, true, &stop).unwrap().state,
        "ready"
    );
    assert_eq!(
        store.secret::<String>("openai_key").unwrap().as_deref(),
        Some("managed-key-2")
    );
    assert_eq!(
        *managed.probes.lock().unwrap(),
        ["managed-key-1", "managed-key-1", "managed-key-2"]
    );
    assert_eq!(managed.grants.load(Ordering::SeqCst), 3);

    managed.forbid.store(true, Ordering::SeqCst);
    assert_eq!(
        desktop.ai.health(&store, true, &stop).unwrap().state,
        "forbidden"
    );
    assert_eq!(managed.grants.load(Ordering::SeqCst), 4);
    assert_eq!(managed.probes.lock().unwrap().len(), 5);
    assert_eq!(
        store.secret::<String>("openai_key").unwrap().as_deref(),
        Some("managed-key-2")
    );
}

#[test]
fn new_product_never_reads_a_saved_publisher_login() {
    struct LegacyVault;
    impl SecretStorage for LegacyVault {
        fn read(&self) -> Result<Vec<u8>> {
            panic!("YouTube cannot read legacy credentials")
        }
        fn write(&self, _: &[u8]) -> Result<()> {
            panic!("YouTube cannot change legacy credentials")
        }
    }

    let temp = tempfile::tempdir().unwrap();
    let preferences = temp.path().join("account-preferences.json");
    std::fs::write(&preferences, b"unreadable legacy preferences").unwrap();
    let subscriber = new_id();
    let member = Arc::new(Members(Mutex::new((
        subscriber.clone(),
        "2099-01-01T00:00:00Z",
    ))));
    let open = || {
        DesktopAccount::open_youtube(
            temp.path(),
            Arc::new(LegacyVault),
            Arc::new(Accounts(Mutex::new(subscriber.clone()))),
            member.clone(),
        )
        .unwrap()
    };
    let account = open();
    let status = account.status().unwrap();
    assert_eq!(status.workspace_provider, Some("youtube"));
    assert!(!status.logged_in && !status.has_saved_session);
    assert!(account.login("person@example.test", "synthetic").is_err());
    account.enter_youtube().unwrap();
    assert!(account.status().unwrap().logged_in);
    drop(account);

    let restored = open();
    assert!(restored.status().unwrap().has_saved_session);
    assert!(restored.refresh().unwrap().logged_in);
    restored.logout().unwrap();
    assert_eq!(
        std::fs::read(preferences).unwrap(),
        b"unreadable legacy preferences"
    );
}

#[test]
fn youtube_revocation_cancels_native_work_without_an_open_webview() {
    let temp = tempfile::tempdir().unwrap();
    let id = new_id();
    let members = Arc::new(Members(Mutex::new((id.clone(), "2099-01-01T00:00:00Z"))));
    let adapters = Arc::new(Adapters::default());
    let open = || {
        DesktopAccount::open_youtube(
            temp.path(),
            Arc::new(Secrets::default()),
            Arc::new(Accounts(Mutex::new(id.clone()))),
            members.clone(),
        )
        .unwrap()
    };
    let desktop = PublisherDesktop::new(
        open(),
        Arc::new(Factory::default()),
        temp.path().join("output"),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
    );
    desktop.youtube_workspace_login().unwrap();
    adapters.hold_download.store(true, Ordering::SeqCst);
    let job = historical_link_job(&desktop, "ABCDEFGHIJK");
    desktop.run_job(&job.id, Action::Download).unwrap();
    wait(|| adapters.download_started.load(Ordering::SeqCst));

    // The next command learns of revocation. No UI poll or manual pause follows.
    members.0.lock().unwrap().1 = "2020-01-01T00:00:00Z";
    assert!(desktop.account.require_work().is_err());
    let execution = desktop.lock().unwrap().execution.clone().unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    while execution.busy().unwrap() {
        assert!(Instant::now() < deadline, "revoked download kept running");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!desktop.snapshot().unwrap().workspace_ready);
    drop(desktop);
    let reopened = open();
    assert!(reopened.refresh().is_err());
    assert!(!reopened.status().unwrap().logged_in);
}

#[test]
fn youtube_refresh_after_revocation_preserves_the_workspace_but_rejects_old_ai_grants() {
    struct RevocableMember {
        member: Members,
        disabled: AtomicBool,
    }

    impl YouTubeMembership for RevocableMember {
        fn verify(&self) -> Result<VerifiedYouTubeMember> {
            if self.disabled.load(Ordering::SeqCst) {
                let mut error = Error::business("ACCOUNT_ACCESS_REQUIRED", "卡密已停用。");
                error.http_status = Some(403);
                return Err(error);
            }
            self.member.verify()
        }
    }

    let temp = tempfile::tempdir().unwrap();
    let id = new_id();
    let authority = Arc::new(RevocableMember {
        member: Members(Mutex::new((id.clone(), "2099-01-01T00:00:00Z"))),
        disabled: AtomicBool::new(false),
    });
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(id))),
        authority.clone(),
    )
    .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("output"),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
        adapters,
    );
    let before = desktop.youtube_workspace_login().unwrap();
    assert_eq!(
        desktop.platform_refresh().unwrap().session_scope,
        before.session_scope
    );
    let draft = historical_link_job(&desktop, "ABCDEFGHIJK");
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let stop = AtomicBool::new(false);
    let old_grant = desktop.account.authorize_ai(&store, &stop).unwrap();

    authority.disabled.store(true, Ordering::SeqCst);
    assert_eq!(
        desktop.account.refresh().err().unwrap().http_status,
        Some(403)
    );
    let disabled = desktop.account.status().unwrap();
    assert!(!disabled.logged_in && disabled.has_saved_session);
    assert!(disabled.session_scope.is_none());

    authority.disabled.store(false, Ordering::SeqCst);
    let restored = desktop.platform_refresh().unwrap();
    assert!(restored.logged_in);
    assert_eq!(restored.profile_key, before.profile_key);
    assert_ne!(restored.session_scope, before.session_scope);
    assert_eq!(desktop.snapshot().unwrap().jobs[0].job.id, draft.id);
    assert_eq!(
        desktop
            .account
            .check_ai_session(&store, &old_grant)
            .unwrap_err()
            .code,
        "account_owner_mismatch"
    );
    let fresh_grant = desktop.account.authorize_ai(&store, &stop).unwrap();
    desktop
        .account
        .check_ai_session(&store, &fresh_grant)
        .unwrap();
}

#[test]
fn youtube_draft_reopens_and_cannot_claim_another_members_or_legacy_work() {
    let temp = tempfile::tempdir().unwrap();
    let a = new_id();
    let b = new_id();
    let accounts = Arc::new(Accounts(Mutex::new(a.clone())));
    let members = Arc::new(Members(Mutex::new((a.clone(), "2099-01-01T00:00:00Z"))));
    let vault = Arc::new(Secrets::default());
    let factory = Arc::new(Factory::default());
    let open = || {
        let account = DesktopAccount::open(
            &temp.path().join("account"),
            vault.clone(),
            accounts.clone(),
        )
        .unwrap()
        .with_youtube_membership(members.clone())
        .unwrap();
        let adapters = Arc::new(Adapters::default());
        PublisherDesktop::new(
            account,
            factory.clone(),
            temp.path().join("output"),
            adapters.clone(),
            adapters.clone(),
            adapters.clone(),
            adapters,
        )
    };

    let desktop = open();
    desktop
        .platform_configure("https://platform.example.test", "")
        .unwrap();
    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    let legacy = desktop.add_link("https://youtu.be/LMNOPQRSTUV").unwrap();
    let legacy_profile = desktop.platform_status().unwrap().profile_key.unwrap();
    assert!(desktop.youtube_workspace_login().is_err());
    desktop.platform_logout().unwrap();
    let youtube = desktop.youtube_workspace_login().unwrap();
    let youtube_profile = youtube.profile_key.unwrap();
    assert_ne!(youtube_profile, legacy_profile);
    assert_eq!(youtube.workspace_provider, Some("youtube"));
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    let draft = historical_link_job(&desktop, "ABCDEFGHIJK");
    assert_eq!(draft.state, JobState::Draft);
    desktop
        .save_job(
            &draft.id,
            JobEdit {
                title: Some("本地草稿标题".into()),
                ..JobEdit::default()
            },
        )
        .unwrap();
    let scope = desktop.platform_status().unwrap().session_scope.unwrap();
    let preflight = desktop.publish_preflight(&draft.id, &scope).unwrap();
    let blocker = preflight.blocker.unwrap();
    assert_ne!(blocker.target, PublishTarget::Account);
    assert_eq!(
        desktop.connect_google("", "").err().unwrap().code,
        "google_application_choice_required"
    );
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let grant = desktop
        .account
        .authorize_ai(&store, &AtomicBool::new(false))
        .unwrap();
    desktop.account.check_ai_session(&store, &grant).unwrap();
    drop(desktop);

    let desktop = open();
    assert!(!desktop.snapshot().unwrap().workspace_ready);
    assert!(desktop.platform_refresh().unwrap().logged_in);
    let reopened = desktop.snapshot().unwrap();
    assert_eq!(reopened.jobs[0].job.id, draft.id);
    assert_eq!(reopened.jobs[0].job.title, "本地草稿标题");
    *members.0.lock().unwrap() = (b.clone(), "2099-01-01T00:00:00Z");
    assert!(desktop.platform_refresh().is_err());
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    let other = desktop.youtube_workspace_login().unwrap();
    assert_ne!(other.profile_key.unwrap(), youtube_profile);
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    assert!(desktop.preview(&draft.id, ImageKind::Cover).is_err());
    assert!(desktop.account.preflight_access(store.owner()).is_err());
    historical_link_job(&desktop, "12345678901");
    *members.0.lock().unwrap() = (b, "2020-01-01T00:00:00Z");
    assert!(desktop.add_link("https://youtu.be/AAABBBCCCDD").is_err());
    assert!(desktop.snapshot().unwrap().jobs.is_empty());
    desktop.platform_logout().unwrap();

    desktop
        .platform_login("person@example.test", "synthetic")
        .unwrap();
    assert_eq!(
        desktop.platform_status().unwrap().profile_key,
        Some(legacy_profile)
    );
    assert_eq!(desktop.snapshot().unwrap().jobs[0].job.id, legacy.id);
    assert!(desktop.preview(&draft.id, ImageKind::Cover).is_err());
}

#[test]
fn youtube_published_resource_drafts_and_downloads_use_the_current_member_and_scope() {
    struct Catalog {
        members: Members,
        reply: Mutex<Value>,
        reads: AtomicUsize,
        revoke_after_read: AtomicBool,
    }
    impl YouTubeMembership for Catalog {
        fn verify(&self) -> Result<VerifiedYouTubeMember> {
            self.members.verify()
        }

        fn read_published_catalog(
            &self,
            origin: &str,
            member: &str,
            params: BTreeMap<String, String>,
        ) -> Result<Value> {
            let current = self.verify()?.validated()?;
            assert_eq!(
                (origin, member),
                (current.origin.as_str(), current.member_id.as_str())
            );
            assert_eq!(params.get("theater").map(String::as_str), Some("en"));
            if let Some(id) = params.get("videoId") {
                assert_eq!(id, "AAAAAAAAAAA");
            } else if params["kind"] == "videos" {
                assert_eq!(params["minDuration"], "60");
                assert_eq!(params["sort"], "views");
            }
            if params["kind"] == "discovery" {
                assert_eq!(params["board"], "growth7d");
                let mut response = serde_json::from_str::<Value>(include_str!(
                    "../../../../../../contracts/fixtures/resource-discovery-v1.json"
                ))
                .unwrap()["growth7d"]
                    .clone();
                response["profile"] = json!("local-development");
                return Ok(response);
            }
            self.reads.fetch_add(1, Ordering::SeqCst);
            let result = self.reply.lock().unwrap().clone();
            if self.revoke_after_read.load(Ordering::SeqCst) {
                self.members.0.lock().unwrap().1 = "2020-01-01T00:00:00Z";
            }
            Ok(result)
        }
    }
    struct RejectLegacyResource;
    impl AccountGateway for RejectLegacyResource {
        fn request(
            &self,
            _: &str,
            _: &str,
            _: &str,
            _: &str,
            _: Option<&Value>,
            _: Option<&str>,
        ) -> Result<AccountReply> {
            panic!("YouTube resource draft must not call the old account gateway");
        }

        fn resource_get(
            &self,
            _: ResourceHttpRequest<'_>,
            _: &AtomicBool,
        ) -> Result<ResourceHttpReply> {
            panic!("YouTube resource draft must not call the old catalog");
        }
    }

    let temp = tempfile::tempdir().unwrap();
    let (a, b) = (new_id(), new_id());
    let mut published = serde_json::from_str::<Value>(include_str!(
        "../../../../../../contracts/fixtures/resource-library.json"
    ))
    .unwrap()["videos"]
        .clone();
    published["profile"] = json!("local-development");
    published["data"]["items"][0]["thumbnail"] =
        json!("https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg");
    let mut unpublished = published.clone();
    unpublished["data"]["items"] = json!([]);
    unpublished["data"]["total"] = json!(0);
    unpublished["validUntil"] = unpublished["serverTime"].clone();
    let catalog = Arc::new(Catalog {
        members: Members(Mutex::new((a.clone(), "2099-01-01T00:00:00Z"))),
        reply: Mutex::new(unpublished.clone()),
        reads: AtomicUsize::new(0),
        revoke_after_read: AtomicBool::new(false),
    });
    let account = DesktopAccount::open_youtube(
        &temp.path().join("account"),
        Arc::new(Secrets::default()),
        Arc::new(RejectLegacyResource),
        catalog.clone(),
    )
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
    let mut channel_number = 0;
    let mut login = || {
        let status = desktop.youtube_workspace_login().unwrap();
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        channel_number += 1;
        let channel = format!("UC-test-{channel_number}");
        assert!(
            desktop
                .check_catalog_theater(status.session_scope.as_deref(), Theater::En)
                .is_ok()
        );
        let google = register_test_channel(&store, &channel);
        assert_eq!(
            desktop
                .check_catalog_theater(status.session_scope.as_deref(), Theater::En)
                .unwrap_err()
                .code,
            "resource_scope"
        );
        assert!(
            desktop
                .check_catalog_theater(status.session_scope.as_deref(), Theater::Zh)
                .is_ok()
        );
        desktop
            .save_services(
                ServiceEdit {
                    channel_theater: Some(ChannelTheater {
                        channel_id: channel.clone(),
                        theater: Theater::En,
                    }),
                    channel_audience: Some(ChannelAudience {
                        channel_id: channel.clone(),
                        audience: ChannelAudienceValue::Kids,
                    }),
                    ..Default::default()
                },
                "",
            )
            .unwrap();
        (store, status.session_scope.unwrap(), google, channel)
    };
    let add = |scope: &str, google: &str, channel: &str| {
        desktop.automation_command(AutomationCommand::Manual {
            theater: Theater::En,
            request: new_id(),
            scope: scope.into(),
            resource: "AAAAAAAAAAA".into(),
            account: google.into(),
            channel: channel.into(),
            source_mode: None,
            material_mode: Some(MaterialMode::ReuseSource),
        })
    };
    let (workspace_a, scope_a, google_a, channel_a) = login();
    // Batch selection must use the same membership as the resource detail button.
    let list = crate::publisher::automation::planning::read(
        desktop.account.as_ref(),
        &workspace_a,
        &new_id(),
        &scope_a,
        Theater::En,
        crate::publisher::resource_library::ResourceQuery::Videos {
            filters: crate::publisher::resource_library::CatalogQuery {
                min_duration: Some(60),
                sort: crate::publisher::resource_library::ResourceSort::Views,
                ..Default::default()
            },
        },
    );
    assert!(list.is_ok(), "member batch list failed: {:?}", list.err());
    let growth = crate::publisher::automation::planning::read(
        desktop.account.as_ref(),
        &workspace_a,
        &new_id(),
        &scope_a,
        Theater::En,
        crate::publisher::resource_library::ResourceQuery::Discovery {
            board: crate::publisher::resource_library::DiscoveryBoard::Growth7d,
            page: 1,
        },
    )
    .unwrap();
    assert!(growth.discovery.is_some());
    let cancelled = new_id();
    desktop.resource_cancel(&cancelled).unwrap();
    assert_eq!(
        crate::publisher::automation::planning::read(
            desktop.account.as_ref(),
            &workspace_a,
            &cancelled,
            &scope_a,
            Theater::En,
            crate::publisher::resource_library::ResourceQuery::Discovery {
                board: crate::publisher::resource_library::DiscoveryBoard::Growth7d,
                page: 1,
            },
        )
        .unwrap_err()
        .code,
        "resource_cancelled"
    );
    assert_eq!(
        add(&scope_a, &google_a, &channel_a).err().unwrap().code,
        "resource_not_found"
    );
    assert!(workspace_a.jobs().unwrap().is_empty());
    *catalog.reply.lock().unwrap() = published.clone();
    let first = add(&scope_a, &google_a, &channel_a)
        .unwrap()
        .job_id
        .unwrap();
    let job = workspace_a.get(&first).unwrap();
    assert_eq!(job.state, JobState::Draft);
    assert_eq!(job.theater, Theater::En);
    assert_eq!(job.resource.as_ref().unwrap().theater, Theater::En);
    assert_eq!(
        desktop
            .publication_command(PublicationCommand::PaidStatus { job: first.clone() })
            .unwrap()
            .source_poster_available,
        Some(true)
    );
    let change_theater = |theater| {
        desktop.save_services(
            ServiceEdit {
                channel_theater: Some(ChannelTheater {
                    channel_id: channel_a.clone(),
                    theater,
                }),
                ..Default::default()
            },
            "",
        )
    };
    change_theater(Theater::Zh).unwrap();
    assert_eq!(workspace_a.get(&job.id).unwrap().theater, Theater::En);
    assert!(
        matches!(desktop.preview_task_publish(&job.id, &scope_a).unwrap(),
        TaskPublishPreview::Blocked { blocker, .. } if blocker.code == "channel_theater_required")
    );
    change_theater(Theater::En).unwrap();
    assert!(job.action.is_none() && job.rights && !job.reviewed);
    assert!(job.title.is_empty() && job.description.is_empty());
    assert_eq!(job.resource.unwrap().id, "AAAAAAAAAAA");
    assert_eq!(job.channel_id, channel_a);
    assert_eq!(job.google_account_id, google_a);
    assert_eq!(job.audience, Audience::Kids);
    assert_eq!(
        add(&scope_a, &google_a, &channel_a)
            .unwrap()
            .job_id
            .as_deref(),
        Some(first.as_str())
    );

    let cover = temp.path().join("local-cover.jpg");
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    workspace_a
        .update(&first, |job| {
            job.cover_path = cover.to_string_lossy().into();
            Ok(())
        })
        .unwrap();
    adapters.finish_download.store(true, Ordering::SeqCst);
    *catalog.reply.lock().unwrap() = unpublished;
    desktop
        .run_job_scoped(&first, Action::Download, Some(&scope_a))
        .unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    assert_eq!(
        workspace_a.get(&first).unwrap().error_code,
        "resource_not_found"
    );
    assert!(!adapters.download_started.load(Ordering::SeqCst));

    *catalog.reply.lock().unwrap() = published;
    assert_eq!(
        desktop
            .publish_manual_tasks(vec![first.clone()], &scope_a)
            .unwrap(),
        1
    );
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let prepared = workspace_a.get(&first).unwrap();
    assert_eq!(prepared.action, Some(Action::ResourcePublish));
    assert_eq!(prepared.stage, Stage::Text, "{}", prepared.message);
    assert_eq!(prepared.error_code, "resource_image_unavailable");
    assert!(!prepared.source_download_mismatch);
    assert_eq!(
        prepared.source_metadata.as_ref().unwrap().source_id,
        "AAAAAAAAAAA"
    );
    assert_eq!(
        adapters.metadata_probes.load(Ordering::SeqCst),
        0,
        "fresh manual publish must not launch a separate metadata probe"
    );
    let before = workspace_a
        .publication_draft(&job.publication.unwrap().draft_id)
        .unwrap();
    let after = workspace_a
        .publication_draft(&prepared.publication.as_ref().unwrap().draft_id)
        .unwrap();
    assert_eq!(after.profile_revision, before.profile_revision);
    assert_eq!(after.profile.title_prefix, before.profile.title_prefix);
    assert_eq!(after.input.genre, before.input.genre);
    assert!(prepared.title.is_empty() && Path::new(&prepared.video_path).is_file());
    assert_eq!(
        desktop
            .publication_command(PublicationCommand::PaidStatus { job: first.clone() })
            .unwrap()
            .source_poster_available,
        Some(true)
    );
    assert!(!adapters.upload_started.load(Ordering::SeqCst));

    desktop
        .run_job_scoped(&first, Action::Download, Some(&scope_a))
        .unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let downloaded = workspace_a.get(&first).unwrap();
    assert_eq!(downloaded.state, JobState::Ready, "{}", downloaded.message);
    assert_eq!(
        std::fs::read(&downloaded.video_path).unwrap(),
        b"synthetic-video"
    );
    assert_eq!(downloaded.cover_path, cover.to_string_lossy());
    assert!(adapters.download_started.load(Ordering::SeqCst));
    assert!(!adapters.upload_started.load(Ordering::SeqCst));

    desktop.platform_logout().unwrap();
    *catalog.members.0.lock().unwrap() = (b, "2099-01-01T00:00:00Z");
    let (workspace_b, scope_b, google_b, channel_b) = login();
    assert!(workspace_b.jobs().unwrap().is_empty());
    let reads = catalog.reads.load(Ordering::SeqCst);
    assert!(add(&scope_a, &google_a, &channel_a).is_err());
    assert_eq!(catalog.reads.load(Ordering::SeqCst), reads);
    assert!(workspace_b.jobs().unwrap().is_empty());
    catalog.revoke_after_read.store(true, Ordering::SeqCst);
    assert!(add(&scope_b, &google_b, &channel_b).is_err());
    assert!(workspace_b.jobs().unwrap().is_empty());
    assert_eq!(workspace_a.jobs().unwrap()[0].id, first);
    assert!(!adapters.upload_started.load(Ordering::SeqCst));
}

#[test]
fn youtube_workspace_rejects_legacy_entry_points_and_locks_the_target_of_historical_jobs() {
    let temp = tempfile::tempdir().unwrap();
    let member = new_id();
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(member.clone()))),
        Arc::new(Members(Mutex::new((member, "2099-01-01T00:00:00Z")))),
    )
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
    desktop.youtube_workspace_login().unwrap();
    let store = desktop.lock().unwrap().workspace.clone().unwrap();
    let channel = "UC-bound";
    let google = register_test_channel(&store, channel);

    assert_eq!(
        desktop.select_channel(channel, &google).unwrap_err().code,
        "resource_target_locked"
    );
    let settings = store.settings().unwrap();
    assert_eq!(settings.bound_theater().unwrap(), Theater::Zh);
    assert_eq!(
        settings.channel_audience.unwrap().audience,
        ChannelAudienceValue::General
    );
    let config = store.automation_config().unwrap();
    let [target] = config.channels.as_slice() else {
        panic!("expected one effective channel")
    };
    assert_eq!(target.visibility, Visibility::Public);
    assert_eq!(target.target, 10);
    assert_eq!(config.selection_defaults.unwrap().hot_percent, 60);
    for code in [
        desktop
            .add_link("https://youtu.be/ABCDEFGHIJK")
            .unwrap_err()
            .code,
        desktop
            .scan_channel("https://www.youtube.com/@example", 0, 5)
            .unwrap_err()
            .code,
        desktop
            .import_videos(|| panic!("must reject before opening file picker"))
            .unwrap_err()
            .code,
        desktop
            .import_local_candidates(LocalImportRequest {
                ids: vec!["legacy-candidate".into()],
                channel_id: channel.into(),
                reimport: false,
            })
            .unwrap_err()
            .code,
    ] {
        assert_eq!(code, "resource_library_required");
    }
    assert!(store.jobs().unwrap().is_empty());

    let local = store
        .add(Job {
            video_path: "local-video.mp4".into(),
            ..Default::default()
        })
        .unwrap();
    let target = |account: &str, channel: &str| JobEdit {
        google_account_id: Some(account.into()),
        channel_id: Some(channel.into()),
        ..Default::default()
    };
    assert!(
        desktop
            .save_job(&local.id, target(&google, "UC-other"))
            .is_err()
    );
    let bound = desktop
        .save_job(&local.id, target(&google, channel))
        .unwrap();
    assert_eq!(bound.channel_id, channel);
    assert_eq!(bound.google_account_id, google);
    for edit in [
        target(&google, "UC-other"),
        target("other-account", channel),
        target("", ""),
    ] {
        assert!(desktop.save_job(&local.id, edit).is_err());
    }
    let kept = store.get(&local.id).unwrap();
    assert_eq!(kept.channel_id, channel);
    assert_eq!(kept.google_account_id, google);
    let historical = insert_historical(
        &store,
        Job {
            channel_id: "UC-historical".into(),
            google_account_id: "historical-account".into(),
            ..Default::default()
        },
    );
    assert!(
        desktop
            .save_job(&historical.id, target(&google, channel))
            .is_err()
    );
    let kept = store.get(&historical.id).unwrap();
    assert_eq!(kept.channel_id, "UC-historical");
    assert_eq!(kept.google_account_id, "historical-account");
    let partial = insert_historical(
        &store,
        Job {
            google_account_id: "historical-account".into(),
            video_path: "prior-local-video.mp4".into(),
            ..Default::default()
        },
    );
    assert!(
        desktop
            .save_job(&partial.id, target(&google, channel))
            .is_err()
    );
    let kept = store.get(&partial.id).unwrap();
    assert!(kept.channel_id.is_empty());
    assert_eq!(kept.google_account_id, "historical-account");
}

mod publish_confirmation;

mod ai_channels;

#[test]
fn update_proxy_follows_the_active_member_without_opening_a_workspace() {
    let temp = tempfile::tempdir().unwrap();
    let id = new_id();
    let members = Arc::new(Members(Mutex::new((id.clone(), "2099-01-01T00:00:00Z"))));
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(id))),
        members.clone(),
    )
    .unwrap();
    let adapters = Arc::new(Adapters::default());
    let desktop = PublisherDesktop::new(
        account,
        Arc::new(Factory::default()),
        temp.path().join("output"),
        adapters.clone(),
        adapters.clone(),
        adapters.clone(),
        adapters,
    );
    assert_eq!(desktop.update_proxy().unwrap(), None);
    assert!(desktop.lock().unwrap().workspace.is_none());
    desktop.youtube_workspace_login().unwrap();
    let save = |proxy: &str| {
        desktop
            .save_services(
                ServiceEdit {
                    proxy: Some(proxy.into()),
                    ..Default::default()
                },
                "",
            )
            .unwrap();
    };
    save("http://127.0.0.1:7891");
    assert_eq!(
        desktop.update_proxy().unwrap().as_deref(),
        Some("http://127.0.0.1:7891")
    );
    save("");
    assert_eq!(desktop.update_proxy().unwrap(), None);
    save("http://127.0.0.1:7891");
    members.0.lock().unwrap().0 = new_id();
    assert_eq!(
        desktop.youtube_workspace_login().err().unwrap().code,
        "workspace_owner_mismatch"
    );
    assert_eq!(desktop.update_proxy().unwrap(), None);
    desktop.platform_logout().unwrap();
    assert_eq!(desktop.update_proxy().unwrap(), None);
    desktop.youtube_workspace_login().unwrap();
    assert_eq!(desktop.update_proxy().unwrap(), None);
}

#[test]
fn youtube_update_pauses_only_required_work_and_keeps_membership_live() {
    let temp = tempfile::tempdir().unwrap();
    let id = new_id();
    let gate = Arc::new(crate::updates::UpdateGate::youtube(false));
    let permit = gate.installation_permit().unwrap();
    let account = DesktopAccount::open_youtube(
        temp.path(),
        Arc::new(Secrets::default()),
        Arc::new(Accounts(Mutex::new(id.clone()))),
        Arc::new(Members(Mutex::new((id, "2099-01-01T00:00:00Z")))),
    )
    .unwrap()
    .with_update_gate(gate.clone());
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
    desktop.youtube_workspace_login().unwrap();
    let execution = desktop.lock().unwrap().execution.clone().unwrap();
    adapters.hold_download.store(true, Ordering::SeqCst);
    let job = historical_link_job(&desktop, "ABCDEFGHIJK");
    desktop.run_job(&job.id, Action::Download).unwrap();
    wait(|| adapters.download_started.load(Ordering::SeqCst));
    gate.checking(&permit).unwrap();
    gate.fail(&permit).unwrap();
    desktop.prepare_required_update().unwrap();
    assert!(execution.busy().unwrap());
    gate.finish(&permit, true).unwrap();
    desktop.prepare_required_update().unwrap();
    wait(|| !execution.busy().unwrap());
    assert!(desktop.platform_refresh().unwrap().logged_in);
    assert_eq!(
        desktop.run_job(&job.id, Action::Download).unwrap_err().code,
        "update_required"
    );
    assert!(!execution.busy().unwrap());
}
