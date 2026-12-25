use super::legacy_tests::LocalAccount;
use super::*;
use videobuddy_youtube_core::publisher::{GoogleClient, Job};

#[test]
fn platform_relocation_reopens_windows_dpapi_credentials_and_rekeys_google_application() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("publisher");
    let factory = VaultFactory {
        root: root.clone(),
        youtube: false,
    };
    let vault = Arc::new(DpapiVault::new(
        root.join("accounts-secure"),
        "VideoPublisherDesktop.PlatformAccount.v1",
    ));
    let account = DesktopAccount::open(&root, vault.clone(), Arc::new(LocalAccount)).unwrap();
    account.configure("https://127.0.0.1", "").unwrap();
    account
        .login("test@example.test", "synthetic-password")
        .unwrap();
    let source = account.workspace_path().unwrap();
    let old = account
        .open_workspace(directory.path(), factory.workspace(&source))
        .unwrap();
    let client = GoogleClient {
        client_id: "retained.apps.googleusercontent.com".into(),
        client_secret: "synthetic-desktop-secret".into(),
    };
    old.save_google_application(&client).unwrap();
    old.set_secret("openai_key", Some(&"synthetic-publisher-key"))
        .unwrap();
    let job = old
        .add(Job {
            name: "synthetic-retained-task".into(),
            ..Default::default()
        })
        .unwrap();
    let before = std::fs::read(source.join("workspace.sqlite3")).unwrap();
    let result = account.relocate_platform(&factory).unwrap();
    assert_eq!(result.tasks, 1);
    let target = account.workspace_path().unwrap();
    assert_ne!(source, target);
    drop(account);
    let reopened = DesktopAccount::open(&root, vault, Arc::new(LocalAccount)).unwrap();
    reopened.refresh().unwrap();
    assert_eq!(reopened.workspace_path().unwrap(), target);
    let restored = reopened
        .open_workspace(directory.path(), factory.workspace(&target))
        .unwrap();
    assert_eq!(restored.get(&job.id).unwrap().name, job.name);
    assert_eq!(
        restored
            .google_application(&client.client_id)
            .unwrap()
            .client_secret,
        client.client_secret
    );
    assert_eq!(
        restored.secret::<String>("openai_key").unwrap().unwrap(),
        "synthetic-publisher-key"
    );
    assert_eq!(
        std::fs::read(source.join("workspace.sqlite3")).unwrap(),
        before
    );
    let encrypted = factory.workspace(&target).read().unwrap();
    assert!(std::str::from_utf8(&encrypted).is_ok());
    let secure = std::fs::read_dir(target.join("secure"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let ciphertext = std::fs::read(secure).unwrap();
    assert!(
        !ciphertext
            .windows(b"synthetic-publisher-key".len())
            .any(|bytes| bytes == b"synthetic-publisher-key")
    );
}
