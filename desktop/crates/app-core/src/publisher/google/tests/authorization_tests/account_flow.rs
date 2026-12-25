use super::*;

const APP_A: &str = "account-a.apps.googleusercontent.com";
const APP_B: &str = "account-b.apps.googleusercontent.com";

#[derive(Default)]
struct FlowGateway {
    browser: AuthorizationGateway,
    token_requests: Mutex<Vec<BTreeMap<String, String>>>,
    requests: Mutex<Vec<(&'static str, String)>>,
    steps: Mutex<VecDeque<(&'static str, &'static str, Result<GoogleReply>)>>,
}
impl FlowGateway {
    fn push(&self, operation: &'static str, access: &'static str, response: Result<GoogleReply>) {
        self.steps
            .lock()
            .unwrap()
            .push_back((operation, access, response));
    }
}
impl GoogleGateway for FlowGateway {
    fn default_client(&self) -> Result<Option<GoogleClient>> {
        Ok(None)
    }
    fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
        self.browser.callback()
    }
    fn open_browser(&self, url: &str) -> Result<()> {
        self.browser.open_browser(url)
    }
    fn token(
        &self,
        _: &str,
        fields: &BTreeMap<String, String>,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        self.token_requests.lock().unwrap().push(fields.clone());
        let suffix = match fields["client_id"].as_str() {
            APP_A => "a",
            APP_B => "b",
            _ => panic!("unexpected application"),
        };
        assert_eq!(
            fields["client_secret"],
            format!("synthetic-secret-{suffix}")
        );
        let access = if fields["grant_type"] == "refresh_token" {
            assert_eq!(fields["refresh_token"], format!("refresh-{suffix}"));
            format!("renewed-{suffix}")
        } else {
            assert_eq!(fields["grant_type"], "authorization_code");
            use base64::Engine;
            use sha2::Digest;
            let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
                .encode(sha2::Sha256::digest(fields["code_verifier"].as_bytes()));
            assert!(self.browser.opened.lock().unwrap().iter().any(|opened| {
                let url = url::Url::parse(opened).unwrap();
                let query: BTreeMap<_, _> = url.query_pairs().into_owned().collect();
                query["client_id"] == fields["client_id"] && query["code_challenge"] == challenge
            }));
            format!("access-{suffix}")
        };
        Ok(reply(
            200,
            json!({"access_token":access,"refresh_token":format!("refresh-{suffix}"),"expires_in":3600,"scope":"https://www.googleapis.com/auth/youtube.force-ssl"}),
        ))
    }
    fn revoke(&self, _: &str, _: &str) -> Result<bool> {
        panic!("unexpected revoke")
    }
    fn perform(
        &self,
        connection: &GoogleConnection,
        operation: GoogleOperation,
        _: &AtomicBool,
    ) -> Result<GoogleReply> {
        let name = match operation {
            GoogleOperation::ChannelsMine { .. } => {
                let id = match connection.token.as_str() {
                    "access-a" | "renewed-a" => "UC-a",
                    "access-b" | "renewed-b" => "UC-b",
                    _ => panic!("unexpected channel token"),
                };
                self.requests
                    .lock()
                    .unwrap()
                    .push(("channels", connection.token.clone()));
                return Ok(reply(
                    200,
                    json!({"items":[{"id":id,"snippet":{"title":id}}]}),
                ));
            }
            GoogleOperation::CreateUpload { metadata, .. } => {
                assert_eq!(metadata["status"]["privacyStatus"], "private");
                "create"
            }
            GoogleOperation::UploadStatus { .. } => "status",
            GoogleOperation::UploadChunk { offset, bytes, .. } => {
                assert_eq!(offset, 2);
                assert_eq!(bytes, b"23456789");
                "chunk"
            }
            GoogleOperation::Videos {
                details: VideoDetails::Processing,
                ..
            } => "processing",
            GoogleOperation::Videos {
                details: VideoDetails::Visibility,
                ..
            } => "visibility",
            GoogleOperation::Thumbnail { .. } => "thumbnail",
            GoogleOperation::Publish { metadata } => {
                assert_eq!(metadata["status"]["privacyStatus"], "public");
                "publish"
            }
            _ => panic!("unexpected operation"),
        };
        self.requests
            .lock()
            .unwrap()
            .push((name, connection.token.clone()));
        let (expected, access, response) = self
            .steps
            .lock()
            .unwrap()
            .pop_front()
            .expect("unexpected request");
        assert_eq!(name, expected);
        assert_eq!(connection.token, access);
        response
    }
}

#[test]
fn two_exclusive_applications_authorize_reopen_refresh_and_recover_their_own_uploads() {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let open = || {
        Arc::new(
            Workspace::open(
                dir.path(),
                &dir.path().join("out"),
                None,
                secrets.clone(),
                false,
            )
            .unwrap(),
        )
    };
    let store = open();
    let gateway = Arc::new(FlowGateway::default());
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    let mut accounts = Vec::new();
    for (index, application) in [APP_A, APP_B].into_iter().enumerate() {
        let suffix = if index == 0 { "a" } else { "b" };
        google
            .save_client(application, &format!("synthetic-secret-{suffix}"))
            .unwrap();
        let attempt = google.connect("", application).unwrap();
        wait(|| gateway.browser.opened.lock().unwrap().len() == index + 1);
        gateway.browser.callbacks.lock().unwrap()[index]
            .send(())
            .unwrap();
        wait(|| !google.authorization_status().unwrap().waiting);
        let status = google.authorization_status().unwrap();
        let Some(AuthorizationResult::Connected {
            account_id,
            attempt_id,
        }) = status.result
        else {
            panic!("authorization failed")
        };
        assert_eq!(Some(attempt_id), attempt.attempt_id);
        assert_eq!(
            store
                .google_account_client(&account_id)
                .unwrap()
                .unwrap()
                .client_id,
            application
        );
        accounts.push(account_id);
    }
    assert_eq!(store.settings().unwrap().google_accounts.len(), 2);
    let cover = dir.path().join("fixture.jpg");
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let mut jobs = Vec::new();
    for (index, account) in accounts.iter().enumerate() {
        let suffix = if index == 0 { "a" } else { "b" };
        let video = dir.path().join(format!("fixture-{suffix}.mp4"));
        std::fs::write(&video, b"0123456789").unwrap();
        let job = store
            .add(Job {
                title: format!("synthetic-{suffix}"),
                description: "合成上传验收".into(),
                channel_id: format!("UC-{suffix}"),
                google_account_id: account.clone(),
                video_path: video.to_string_lossy().into(),
                cover_path: cover.to_string_lossy().into(),
                rights: true,
                reviewed: true,
                audience: Audience::General,
                visibility: Visibility::Public,
                ..Job::default()
            })
            .unwrap();
        jobs.push(job);
    }
    GooglePool::new(&store)
        .select("UC-b", &accounts[1])
        .unwrap();
    for (index, access) in ["access-a", "access-b"].into_iter().enumerate() {
        let mut created = reply(200, Value::Null);
        created.location = format!("https://www.googleapis.com/upload/fixture-{index}");
        gateway.push("create", access, Ok(created));
        let mut status = reply(308, Value::Null);
        status.range = "bytes=0-1".into();
        gateway.push("status", access, Ok(status));
        if index == 0 {
            gateway.push("chunk", access, Ok(reply(200, json!({"id":"AAAAAAAAAAA"}))));
            gateway.push("processing", access, Ok(reply(200, json!({"items":[{"id":"AAAAAAAAAAA","snippet":{"channelId":"UC-a"},"processingDetails":{"processingStatus":"processing"}}]}))));
            gateway.push("thumbnail", access, Ok(reply(200, json!({}))));
            gateway.push(
                "publish",
                access,
                Err(Error::business("network_error", "合成发布中断")),
            );
            assert_eq!(
                google
                    .upload(&jobs[index].id, &AtomicBool::new(false))
                    .unwrap_err()
                    .code,
                "network_error"
            );
        } else {
            gateway.push(
                "chunk",
                access,
                Err(Error::business("cancelled", "合成暂停")),
            );
            assert_eq!(
                google
                    .upload(&jobs[index].id, &AtomicBool::new(false))
                    .unwrap_err()
                    .code,
                "cancelled"
            );
        }
        let session = store
            .secret::<UploadSession>(&format!("upload_{}", jobs[index].id))
            .unwrap()
            .unwrap();
        assert_eq!(
            session.google_account_id.as_deref(),
            Some(accounts[index].as_str())
        );
        assert_eq!(
            session.channel_id.as_deref(),
            Some(jobs[index].channel_id.as_str())
        );
    }
    drop(google);
    drop(store);
    let reopened = open();
    let google = Google::new(reopened.clone(), gateway.clone());
    for (index, account) in accounts.iter().enumerate() {
        let mut token = reopened.google_account_token(account).unwrap().unwrap();
        token.expires_at = 0.0;
        reopened
            .set_google_account_token(account, Some(&token))
            .unwrap();
        let (access, id, channel) = if index == 0 {
            ("renewed-a", "AAAAAAAAAAA", "UC-a")
        } else {
            ("renewed-b", "BBBBBBBBBBB", "UC-b")
        };
        if index == 1 {
            let mut status = reply(308, Value::Null);
            status.range = "bytes=0-1".into();
            gateway.push("status", access, Ok(status));
            gateway.push("chunk", access, Ok(reply(200, json!({"id":id}))));
        }
        if index == 0 {
            // The first PUT lost its response. The original account must only read back.
            gateway.push(
                "processing",
                access,
                Ok(reply(
                    200,
                    json!({"items":[{
                        "id":id, "snippet":{"channelId":channel,"title":"synthetic-a",
                            "description":"合成上传验收","categoryId":"24"},
                        "status":{"privacyStatus":"public","selfDeclaredMadeForKids":false},
                        "processingDetails":{"processingStatus":"succeeded"}
                    }]}),
                )),
            );
        } else {
            gateway.push("processing", access, Ok(reply(200, json!({"items":[{"id":id,"snippet":{"channelId":channel},"processingDetails":{"processingStatus":"succeeded"}}]}))));
            gateway.push("thumbnail", access, Ok(reply(200, json!({}))));
            gateway.push("publish", access, Ok(reply(200, json!({}))));
            gateway.push(
                "visibility",
                access,
                Ok(reply(
                    200,
                    json!({"items":[{"status":{"privacyStatus":"public"}}]}),
                )),
            );
        }
        assert!(
            google
                .upload(&jobs[index].id, &AtomicBool::new(false))
                .unwrap()
        );
        let job = reopened.get(&jobs[index].id).unwrap();
        assert_eq!(job.google_account_id, *account);
        assert_eq!(job.channel_id, channel);
        assert_eq!(job.youtube_id, id);
        assert_eq!(job.stage, Stage::Complete);
        assert!(
            reopened
                .secret::<UploadSession>(&format!("upload_{}", job.id))
                .unwrap()
                .is_none()
        );
    }
    assert!(gateway.steps.lock().unwrap().is_empty());
    let refreshes: Vec<_> = gateway
        .token_requests
        .lock()
        .unwrap()
        .iter()
        .filter(|request| request["grant_type"] == "refresh_token")
        .map(|request| request["client_id"].clone())
        .collect();
    assert_eq!(refreshes, vec![APP_A, APP_B]);
    let requests = gateway.requests.lock().unwrap();
    assert_eq!(
        requests
            .iter()
            .filter(|(operation, _)| *operation == "publish")
            .map(|(_, access)| access.as_str())
            .collect::<Vec<_>>(),
        ["access-a", "renewed-b"]
    );
    assert_eq!(
        requests
            .iter()
            .filter(|(operation, _)| *operation == "create")
            .count(),
        2
    );
}

#[test]
fn exclusive_application_rejects_reuse_before_browser_and_releases_after_removal() {
    let (_dir, store, _, _, _, first) = fixture();
    let gateway = Arc::new(AuthorizationGateway::default());
    let google = Arc::new(Google::new(store.clone(), gateway.clone()));
    google
        .save_client("synthetic.apps.googleusercontent.com", "rotated-secret")
        .unwrap();
    assert_eq!(
        google
            .connect("", "synthetic.apps.googleusercontent.com")
            .err()
            .unwrap()
            .code,
        "google_application_in_use"
    );
    assert!(gateway.opened.lock().unwrap().is_empty());
    let pool = GooglePool::new(&store);
    pool.unavailable(&first, GoogleState::Disconnected).unwrap();
    assert_eq!(
        google
            .connect("", "synthetic.apps.googleusercontent.com")
            .err()
            .unwrap()
            .code,
        "google_application_in_use"
    );
    pool.remove(&first).unwrap();
    let attempt = google
        .connect("", "synthetic.apps.googleusercontent.com")
        .unwrap();
    wait(|| !gateway.opened.lock().unwrap().is_empty());
    google
        .cancel_authorization_for(attempt.attempt_id.as_deref().unwrap())
        .unwrap();
}

#[test]
fn exclusive_application_is_rechecked_at_commit_and_fixed_account_cannot_change_application() {
    let (_dir, store, _, _, job, first) = fixture();
    let pool = GooglePool::new(&store);
    let original = store.google_account_client(&first).unwrap().unwrap();
    let other = validate_google_client(APP_B, "synthetic-secret-b").unwrap();
    let before = store.settings().unwrap();
    assert_eq!(
        pool.register_with_client(
            &token("new-token"),
            vec![Channel {
                id: "UC-other".into(),
                ..Channel::default()
            }],
            "",
            &original
        )
        .unwrap_err()
        .code,
        "google_application_in_use"
    );
    assert_eq!(
        pool.register_with_client(
            &token("new-token"),
            before.google_accounts[0].channels.clone(),
            &first,
            &other
        )
        .unwrap_err()
        .code,
        "google_account_client_mismatch"
    );
    assert_eq!(
        store.settings().unwrap().google_accounts,
        before.google_accounts
    );
    assert_eq!(
        store
            .google_account_token(&first)
            .unwrap()
            .unwrap()
            .access_token,
        "first-access"
    );
    assert_eq!(store.get(&job.id).unwrap().google_account_id, first);
}

#[test]
fn three_exclusive_applications_keep_capacity_and_all_existing_bindings() {
    let (_dir, store, _, _, job, first) = fixture();
    let pool = GooglePool::new(&store);
    for index in 1..3 {
        let client = validate_google_client(
            &format!("capacity-{index}.apps.googleusercontent.com"),
            "synthetic-secret",
        )
        .unwrap();
        store.save_google_application(&client).unwrap();
        pool.register_with_client(
            &token(&format!("synthetic-access-{index}")),
            vec![Channel {
                id: format!("UC-{index}"),
                ..Channel::default()
            }],
            "",
            &client,
        )
        .unwrap();
    }
    let accounts = pool.accounts().unwrap();
    assert_eq!(accounts.len(), 3);
    let applications: std::collections::BTreeSet<_> = accounts
        .iter()
        .map(|account| {
            store
                .google_account_client(&account.id)
                .unwrap()
                .unwrap()
                .client_id
        })
        .collect();
    assert_eq!(applications.len(), 3);
    assert_eq!(
        pool.register_with_client(
            &token("rejected-access"),
            vec![Channel {
                id: "UC-over-limit".into(),
                ..Channel::default()
            }],
            "",
            &validate_google_client(APP_B, "synthetic-secret-b").unwrap(),
        )
        .unwrap_err()
        .code,
        "google_pool_limit"
    );
    assert_eq!(store.settings().unwrap().google_accounts, accounts);
    assert_eq!(store.get(&job.id).unwrap().google_account_id, first);
}
