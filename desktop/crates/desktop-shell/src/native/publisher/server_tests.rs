use super::*;
use serde::Deserialize;
use serde_json::json;
use std::{fs, sync::atomic::AtomicBool, time::SystemTime};
use videobuddy_youtube_core::publisher::{
    AiPacking, Error, Job, Owner, RequestState, ServiceConfiguration, TextProvider, Workspace,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Credentials {
    pub(super) email: String,
    pub(super) password: String,
    pub(super) ai_key: String,
    pub(super) account_id: String,
}

pub(super) fn checked<T>(result: Result<T>, step: &str) -> T {
    result.unwrap_or_else(|error: Error| panic!("{step}: {}", error.code))
}

pub(super) struct SessionCleanup {
    root: PathBuf,
    output: PathBuf,
}

impl SessionCleanup {
    pub(super) fn new(root: PathBuf, output: PathBuf) -> Self {
        Self { root, output }
    }
}

impl Drop for SessionCleanup {
    fn drop(&mut self) {
        // Only this isolated profile's token is revoked, including after a failed assertion.
        let result = PublisherState::new(self.root.clone(), self.output.clone())
            .0
            .and_then(|desktop| desktop.platform_logout());
        if let Err(error) = result {
            eprintln!("live integration cleanup failed: {}", error.code);
        }
    }
}

// Live access is deliberately opt-in: ordinary Cargo tests never contact the server.
#[test]
#[ignore = "requires explicitly provisioned SSH-authorized live integration credentials"]
fn configured_server_login_models_and_encrypted_reopen() {
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_LIVE_SERVER_TEST").as_deref(),
        Ok("1")
    );
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../artifacts/server-connection/20261030");
    checked(super::super::secure::reject_link(&base), "integration path");
    let input = DpapiVault::new(
        base.join("native-input"),
        "VideoPublisherDesktop.IntegrationProvisioning.v1",
    );
    let credentials: Credentials = serde_json::from_slice(&checked(input.read(), "DPAPI input"))
        .unwrap_or_else(|_| panic!("invalid integration input"));
    let nonce = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .expect("system clock")
        .as_millis();
    let run = base.join(format!("native-{nonce}"));
    fs::create_dir_all(&run).expect("create isolated integration directory");
    let root = run.join("publisher");
    let output = run.join("output");
    fs::create_dir_all(&root).expect("create integration profile");
    // A separate installation fails with the normal device-limit rule if the user is
    // already signed in; it must never invalidate their regular application's token.
    let installation = credentials.account_id.replace('-', "");
    assert!(installation.len() == 32 && installation.bytes().all(|b| b.is_ascii_hexdigit()));
    fs::write(
        root.join("account-preferences.json"),
        serde_json::to_vec(&json!({
            "origin":"https://videokit.live", "installation_id":installation,
            "proxy":"", "legacy_claim":null,
        }))
        .expect("preferences"),
    )
    .expect("save isolated preferences");
    let _cleanup = SessionCleanup {
        root: root.clone(),
        output: output.clone(),
    };
    let desktop = checked(
        PublisherState::new(root.clone(), output.clone()).0,
        "desktop open",
    );
    let status = checked(
        desktop.platform_login(&credentials.email, &credentials.password),
        "platform login",
    );
    assert!(status.logged_in && status.online);
    assert_eq!(
        status.account.as_ref().map(|a| a.id.as_str()),
        Some(credentials.account_id.as_str())
    );
    eprintln!(
        "live integration access: {}",
        serde_json::to_string(&status.access).expect("serializable access status")
    );
    assert!(
        status
            .access
            .is_some_and(|access| access.can_start && !access.operator_exempt)
    );
    let imported = checked(
        desktop.import_ai_connection(
            &json!({
                "base_url":"https://videokit.live/ai/v1", "api_key":credentials.ai_key,
                "text_model":"codex:gpt-6-luna", "image_model":"codex-image",
            })
            .to_string(),
        ),
        "import AI configuration",
    );
    assert_eq!(imported.text_provider, TextProvider::Api);
    assert_eq!(imported.text_model, "codex:gpt-6-luna");
    assert_eq!(imported.image_model, "codex-image");
    let health = checked(desktop.check_ai_service(), "AI health");
    assert!(health.text.ok && health.image.ok);
    let snapshot = checked(desktop.snapshot(), "configured snapshot");
    assert!(snapshot.workspace_ready && snapshot.has_api_key && snapshot.jobs.is_empty());
    let workspace = snapshot.account.profile_key.expect("workspace identity");
    drop(desktop);
    let reopened = checked(
        PublisherState::new(root.clone(), output).0,
        "desktop reopen",
    );
    let restored = checked(reopened.platform_refresh(), "restore server session");
    assert!(restored.online && restored.logged_in);
    let snapshot = checked(reopened.snapshot(), "reopened snapshot");
    assert!(snapshot.workspace_ready && snapshot.has_api_key && snapshot.jobs.is_empty());
    let settings = snapshot.settings.expect("reopened settings");
    assert_eq!(settings.ai_base_url, "https://videokit.live/ai/v1");
    assert_eq!(settings.text_model, "codex:gpt-6-luna");
    assert_eq!(settings.image_model, "codex-image");
    let credential_bytes =
        fs::read(root.join("accounts-secure/credentials.dpapi")).expect("platform vault");
    assert!(
        !credential_bytes
            .windows(credentials.password.len())
            .any(|bytes| bytes == credentials.password.as_bytes())
    );
    let logout = checked(reopened.platform_logout(), "logout");
    assert!(logout.local_cleared && logout.remote_revoked);
    fs::write(run.join("result.json"), serde_json::to_vec_pretty(&json!({
        "accountId":credentials.account_id, "profile":root, "workspace":workspace,
        "checks":["real Rust platform login", "publisher permission", "no administrator exemption", "AI configuration import", "text and image capability", "DPAPI persistence", "reopen saved configuration", "real session refresh", "empty task workspace", "logout and remote revocation"],
        "generationPerformed":false, "credentialsIncluded":false,
    })).expect("sanitized result")).expect("write integration result");
    println!("Live server result: {}", run.join("result.json").display());
}

#[test]
#[ignore = "performs explicitly authorized real AI generation using isolated synthetic material"]
fn configured_server_generates_text_and_cover_with_saved_checkpoints() {
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_LIVE_SERVER_TEST").as_deref(),
        Ok("1")
    );
    let base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../artifacts/server-connection/20261030");
    checked(super::super::secure::reject_link(&base), "integration path");
    let input = DpapiVault::new(
        base.join("native-input"),
        "VideoPublisherDesktop.IntegrationProvisioning.v1",
    );
    let credentials: Credentials = serde_json::from_slice(&checked(input.read(), "DPAPI input"))
        .unwrap_or_else(|_| panic!("invalid integration input"));
    // Keep this directory and source identity on explicit retries: a pending request must
    // retain its original key and fingerprint rather than create another billable request.
    let run = base.join("real-generation");
    let root = run.join("workspace");
    let output = run.join("output");
    fs::create_dir_all(&run).expect("integration output");
    let owner = Some(Owner {
        origin: "https://videokit.live".into(),
        product_id: "publisher".into(),
        account_id: credentials.account_id,
    });
    let vault = Arc::new(DpapiVault::new(
        root.join("secure"),
        "VideoPublisherDesktop.Workspace.v1",
    ));
    let store = checked(
        Workspace::open(&root, &output, owner.clone(), vault.clone(), true),
        "AI workspace",
    );
    let ai = AiPacking::new(Arc::new(super::super::ai::AiHttp));
    let stop = AtomicBool::new(false);
    checked(
        ServiceConfiguration::new(&store, &ai).import(
            &json!({
                "base_url":"https://videokit.live/ai/v1", "api_key":credentials.ai_key,
                "text_model":"codex:gpt-6-luna", "image_model":"codex-image",
            })
            .to_string(),
            &stop,
        ),
        "AI configuration",
    );
    let reference = run.join("synthetic-reference.png");
    if !reference.exists() {
        image::RgbImage::from_fn(640, 360, |x, y| {
            image::Rgb([50 + (x % 160) as u8, 80 + (y % 120) as u8, 150])
        })
        .save(&reference)
        .expect("save synthetic reference");
    }
    let job = checked(store.add(Job {
        name:"合成联验 · 雨后归还旧书".into(),
        source_url:"integration:server-ai-20261030".into(),
        facts:"这是一段专为开发联验编写的虚构故事：小林在雨后的街道发现一本遗失的旧书，与朋友逐户询问，最终找到失主老人，将书归还，并帮助老人整理被雨水打湿的书架。故事只包含寻找、归还和互相帮助，没有打斗或超自然能力。".into(),
        reference_path:reference.to_string_lossy().into_owned(), demo:true,
        ..Job::default()
    }), "synthetic job");
    let checkpoint = |stage: &str| {
        fs::write(
            run.join("progress.json"),
            serde_json::to_vec_pretty(&json!({
                "stage":stage,"jobId":job.id,"synthetic":true,"credentialsIncluded":false,
            }))
            .expect("progress JSON"),
        )
        .expect("save progress")
    };
    checkpoint("text");
    if !job
        .ai_requests
        .get("text")
        .is_some_and(|request| request.state == RequestState::Complete)
    {
        checked(
            ai.generate_text(&store, &job.id, &stop),
            "real text generation",
        );
    }
    let text = checked(store.get(&job.id), "text checkpoint");
    assert!(
        !text.title.is_empty() && !text.description.is_empty() && !text.cover_prompt.is_empty()
    );
    assert!(
        text.ai_requests
            .get("text")
            .is_some_and(|request| request.state == RequestState::Complete)
    );
    checkpoint("cover");
    let media = checked(super::super::media::NativeMedia::open(), "native media");
    if !text
        .ai_requests
        .get("cover")
        .is_some_and(|request| request.state == RequestState::Complete)
    {
        checked(
            ai.generate_cover(&store, &job.id, &media, &stop),
            "real cover generation",
        );
    }
    let generated = checked(store.get(&job.id), "cover checkpoint");
    assert!(
        generated
            .ai_requests
            .get("cover")
            .is_some_and(|request| request.state == RequestState::Complete)
    );
    assert_eq!(
        image::image_dimensions(&generated.cover_path).expect("saved cover"),
        (1920, 1080)
    );
    let requests = generated.ai_requests.clone();
    drop(store);
    let reopened = checked(
        Workspace::open(&root, &output, owner, vault, true),
        "generated workspace reopen",
    );
    let restored = checked(reopened.get(&job.id), "restored generated job");
    assert_eq!(restored.title, generated.title);
    assert_eq!(restored.cover_path, generated.cover_path);
    for (stage, previous) in &requests {
        let current = restored.ai_requests.get(stage).expect("restored request");
        assert_eq!(current.key, previous.key);
        assert_eq!(current.fingerprint, previous.fingerprint);
        assert_eq!(current.state, RequestState::Complete);
    }
    fs::write(
        run.join("result.json"),
        serde_json::to_vec_pretty(&json!({
            "jobId":job.id,"textModel":"codex:gpt-6-luna","imageModel":"codex-image",
            "title":restored.title,"coverPath":restored.cover_path,"coverSize":[1920,1080],
            "requests":requests,"reopenPreserved":true,"syntheticMaterial":true,
            "generationPerformed":true,"credentialsIncluded":false,"uploaded":false,
        }))
        .expect("generation result"),
    )
    .expect("save generation result");
    checkpoint("complete");
    println!(
        "Real generation result: {}",
        run.join("result.json").display()
    );
}
