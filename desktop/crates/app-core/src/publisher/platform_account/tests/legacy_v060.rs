use super::*;
use crate::publisher::{Job, JobState};

const REQUEST: &str = "22222222222222222222222222222222";
const PREDECESSOR: &str = "33333333333333333333333333333333";
const DRAFT: &str = "44444444444444444444444444444444";

fn source(root: &Path, owner: Owner) -> (Arc<MemorySecrets>, String, Value, Value) {
    let vault = Arc::new(MemorySecrets::default());
    let store = Workspace::open(
        root,
        &root.join("output"),
        Some(owner),
        vault.clone(),
        false,
    )
    .unwrap();
    let job = store
        .add(Job {
            state: JobState::Waiting,
            ..Default::default()
        })
        .unwrap();
    let mut raw_job = serde_json::to_value(&job).unwrap();
    raw_job["ai_requests"] = json!({"text":{
        "key":REQUEST,"fingerprint":"synthetic-fingerprint","state":"failed","supersedes":PREDECESSOR
    }});
    raw_job["platform_ai_requests"] = json!({"text":{
        "requestId":PREDECESSOR,"taskId":job.id,"operation":"title","state":"succeeded",
        "chargedCredits":0,"mode":"trial"
    }});
    raw_job["ai_requests"]["cover"] = json!({"key":"66666666666666666666666666666666","fingerprint":"finished-cover","state":"complete"});
    let mut raw_settings = serde_json::to_value(store.settings().unwrap()).unwrap();
    raw_settings["text_provider"] = json!("platform");
    raw_settings["channel_branding"] = json!({
        "id":DRAFT,"name":"旧版频道","style":"保留设计与请求", "output_dir":root.join("output"),
        "state":"error", "requests":{"avatar":{
            "key":REQUEST,"fingerprint":"synthetic-image-fingerprint","state":"received",
            "source_sha256":digest(b"original-received-image")
        }},
        "platform_ai_requests":{"avatar":{
            "requestId":REQUEST,"taskId":DRAFT,"operation":"avatar","state":"succeeded",
            "chargedCredits":0,"mode":"unpriced"
        }},
        "banner_safe_layout":{"version":1,"safe_box":[560,560,2000,880],"text_box":[900,650,1700,790],"avatar_box":[568,580,848,860]},
        "banner_local_revision":"55555555555555555555555555555555"
    });
    raw_settings["channel_branding"]["requests"]["banner"] = json!({"key":"77777777777777777777777777777777","fingerprint":"pending-banner","state":"pending"});
    drop(store);
    let database = rusqlite::Connection::open(root.join("workspace.sqlite3")).unwrap();
    database
        .execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            rusqlite::params![serde_json::to_string(&raw_job).unwrap(), job.id],
        )
        .unwrap();
    database
        .execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&raw_settings).unwrap()],
        )
        .unwrap();
    let cache = root
        .join("output/频道素材")
        .join(DRAFT)
        .join(format!("avatar-{REQUEST}.source"));
    fs::create_dir_all(cache.parent().unwrap()).unwrap();
    fs::write(cache, b"original-received-image").unwrap();
    (vault, job.id, raw_job, raw_settings)
}

#[test]
fn v060_claim_retains_platform_receipts_received_cache_failed_predecessor_and_banner_revision() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(&root.path().join("new"));
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let old = root.path().join("old");
    let (vault, id, job, settings) = source(&old, account.owner().unwrap());
    let before = fs::read(old.join("workspace.sqlite3")).unwrap();
    let storage = Arc::new(MemorySecrets::default());
    let target = account
        .open_workspace(root.path(), storage.clone())
        .unwrap();
    let result = account.claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old);
    assert!(
        result.is_ok(),
        "legal V0.6.0 workspace must be claimable: {:?}",
        result.err().map(|e| (e.code, e.diagnostic))
    );
    let imported = serde_json::to_value(target.get(&id).unwrap()).unwrap();
    assert_eq!(imported["state"], "paused");
    assert_eq!(imported["ai_requests"], job["ai_requests"]);
    assert_eq!(
        imported["platform_ai_requests"],
        job["platform_ai_requests"]
    );
    let current = serde_json::to_value(target.settings().unwrap()).unwrap();
    assert_eq!(current["text_provider"], "platform");
    for key in [
        "requests",
        "platform_ai_requests",
        "banner_safe_layout",
        "banner_local_revision",
    ] {
        assert_eq!(
            current["channel_branding"][key],
            settings["channel_branding"][key]
        );
    }
    let output = old
        .join("output/频道素材")
        .join(DRAFT)
        .join(format!("avatar-{REQUEST}.source"));
    assert_eq!(fs::read(&output).unwrap(), b"original-received-image");
    let path = target.root().to_owned();
    drop(target);
    let reopened = Workspace::open(
        &path,
        root.path(),
        Some(account.owner().unwrap()),
        storage,
        true,
    )
    .unwrap();
    assert_eq!(
        serde_json::to_value(reopened.get(&id).unwrap()).unwrap()["platform_ai_requests"],
        job["platform_ai_requests"]
    );
    assert!(
        account
            .claim_legacy_from(&reopened, true, vault.as_ref(), root.path(), &old)
            .unwrap()
            .already_claimed
    );
    assert_eq!(fs::read(old.join("workspace.sqlite3")).unwrap(), before);
    assert_eq!(fs::read(&output).unwrap(), b"original-received-image");
}

#[test]
fn v060_foreign_owner_and_unknown_future_fields_are_refused_without_partial_claim() {
    let root = tempfile::tempdir().unwrap();
    let (account, gateway, _) = fixture(&root.path().join("new"));
    gateway.reply(snapshot("one", true));
    account
        .login("person@example.test", "synthetic-password")
        .unwrap();
    let old = root.path().join("old");
    let (vault, id, mut job, _) = source(&old, account.owner().unwrap());
    job["future_ai_protocol"] = json!({"version":99});
    let db = rusqlite::Connection::open(old.join("workspace.sqlite3")).unwrap();
    db.execute(
        "UPDATE jobs SET body=?1 WHERE id=?2",
        rusqlite::params![serde_json::to_string(&job).unwrap(), id],
    )
    .unwrap();
    drop(db);
    let target = account
        .open_workspace(root.path(), Arc::new(MemorySecrets::default()))
        .unwrap();
    assert!(
        account
            .claim_legacy_from(&target, true, vault.as_ref(), root.path(), &old)
            .is_err()
    );
    assert!(target.jobs().unwrap().is_empty());
    let (second, second_gateway, _) = fixture(&root.path().join("second"));
    let mut second_snapshot = snapshot("two", true);
    second_snapshot["account"]["email"] = json!("second@example.test");
    second_gateway.reply(second_snapshot);
    second
        .login("second@example.test", "synthetic-password")
        .unwrap();
    let other = second
        .open_workspace(root.path(), Arc::new(MemorySecrets::default()))
        .unwrap();
    assert_eq!(
        second
            .claim_legacy_from(&other, true, vault.as_ref(), root.path(), &old)
            .err()
            .unwrap()
            .code,
        "legacy_owner_mismatch"
    );
    assert!(other.jobs().unwrap().is_empty());
}
