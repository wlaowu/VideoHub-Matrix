use super::*;
use crate::publisher::{Channel, JobEdit, SecretStorage, Workspace};
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub(super) struct Secrets(Mutex<Vec<u8>>);
impl SecretStorage for Secrets {
    fn read(&self) -> Result<Vec<u8>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &[u8]) -> Result<()> {
        *self.0.lock().unwrap() = value.to_vec();
        Ok(())
    }
}
pub(super) fn open(path: &std::path::Path, secrets: Arc<Secrets>) -> Workspace {
    Workspace::open(path, &path.join("output"), None, secrets, true).unwrap()
}
pub(super) fn configured() -> (tempfile::TempDir, Arc<Secrets>, Arc<Workspace>) {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(Secrets::default());
    let store = Arc::new(open(dir.path(), secrets.clone()));
    store
        .update_settings(|s| {
            s.channels = vec![Channel {
                id: input().channel_id,
                name: input().channel_name,
                ..Default::default()
            }];
            Ok(())
        })
        .unwrap();
    store
        .save_publication_profile("", 0, Some(profile()))
        .unwrap();
    (dir, secrets, store)
}
#[test]
fn profiles_inherit_override_reset_and_conflicts_preserve_bytes() {
    let (_dir, _secrets, store) = configured();
    let channel = input().channel_id;
    assert_eq!(store.publication_profile(&channel).unwrap().scope, "");
    let mut own = profile();
    own.template = "独立说明".into();
    own.fixed_tags = normalize_tags(&own.fixed_tags).unwrap();
    store
        .save_publication_profile(&channel, 0, Some(own.clone()))
        .unwrap();
    assert_eq!(
        store
            .publication_profile(&channel)
            .unwrap()
            .profile
            .unwrap(),
        own
    );
    assert_eq!(
        store
            .save_publication_profile(&channel, 0, Some(profile()))
            .unwrap_err()
            .code,
        "publication_conflict"
    );
    assert_eq!(
        store
            .publication_profile(&channel)
            .unwrap()
            .profile
            .unwrap()
            .template,
        "独立说明"
    );
    store.save_publication_profile(&channel, 1, None).unwrap();
    assert_eq!(store.publication_profile(&channel).unwrap().scope, "");
    assert_eq!(
        store
            .publication_settings()
            .unwrap()
            .profiles
            .iter()
            .find(|p| p.scope == channel)
            .unwrap()
            .revision,
        2
    );
}

#[test]
fn new_profile_default_does_not_change_legacy_jobs_and_original_needs_no_template() {
    let (_dir, _secrets, store) = configured();
    let mut next = profile();
    next.resource_mode = crate::publisher::SourceMode::SourceOriginal;
    store.save_publication_profile("", 1, Some(next)).unwrap();
    let legacy = store.prepare_publication(input()).unwrap();
    assert_eq!(
        legacy.profile.resource_mode,
        crate::publisher::SourceMode::ChannelRules
    );
    let source = super::source_modes::original(Some("原简介含宣传"));
    let first = store.prepare_publication(source.clone()).unwrap();
    let mut later = source;
    later.source_metadata.as_mut().unwrap().fetched_at += 60.0;
    assert_eq!(store.prepare_publication(later).unwrap().id, first.id);
    assert_eq!(first.content.body, "原简介含宣传");
    let bare = tempfile::tempdir().unwrap();
    let empty = open(bare.path(), Arc::new(Secrets::default()));
    assert_eq!(
        empty
            .prepare_publication(super::source_modes::original(Some("")))
            .unwrap()
            .state,
        PublicationState::Ready
    );
}

#[test]
fn schema_eleven_upgrade_keeps_legacy_job_bytes_and_billing_tables_with_verified_backup() {
    let (dir, secrets, store) = configured();
    let job = store
        .add(Job {
            title: "旧任务".into(),
            ..Default::default()
        })
        .unwrap();
    drop(store);
    let database = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    database
        .execute_batch("DROP TABLE IF EXISTS publication_material_profile_history; DROP TABLE publication_legacy_profiles; DROP TABLE publication_conversions; DROP TABLE channel_profile_drafts")
        .unwrap();
    // Reconstruct the historical two-column cursor table before downgrading.
    database.execute_batch("DROP TABLE IF EXISTS retained_uploads; ALTER TABLE automation_cursors DROP COLUMN selection_position; ALTER TABLE automation_cursors DROP COLUMN selection_percent; ").unwrap();
    crate::publisher::store::legacy_claims_fixture(&database);
    database.pragma_update(None, "user_version", 11).unwrap();
    let before: String = database
        .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |row| {
            row.get(0)
        })
        .unwrap();
    database
        .execute(
            "INSERT INTO publisher_billing_state VALUES(1,?1)",
            ["{\"synthetic\":true}"],
        )
        .unwrap();
    drop(database);
    let reopened = open(dir.path(), secrets);
    assert!(reopened.get(&job.id).unwrap().source_mode.is_none());
    let database = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    assert_eq!(
        database
            .query_row("SELECT body FROM jobs WHERE id=?1", [&job.id], |row| row
                .get::<_, String>(
                0
            ))
            .unwrap(),
        before
    );
    assert_eq!(
        database
            .query_row(
                "SELECT body FROM publisher_billing_state WHERE id=1",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
        "{\"synthetic\":true}"
    );
    assert!(std::fs::read_dir(dir.path()).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("workspace.before-schema24.")
    }));
}
#[test]
fn drafts_reopen_isolate_sources_and_keep_frozen_profile() {
    let (dir, secrets, store) = configured();
    let draft = store.prepare_publication(input()).unwrap();
    assert_eq!(store.prepare_publication(input()).unwrap().id, draft.id);
    let mut other = input();
    other.source_id = "different-video".into();
    assert_ne!(store.prepare_publication(other).unwrap().id, draft.id);
    let mut next = profile();
    next.template = "后续说明".into();
    store.save_publication_profile("", 1, Some(next)).unwrap();
    assert_eq!(
        store.publication_draft(&draft.id).unwrap().content.body,
        draft.content.body
    );
    drop(store);
    let reopened = open(dir.path(), secrets);
    assert_eq!(
        reopened.publication_draft(&draft.id).unwrap().revision,
        draft.revision
    );
    assert!(
        reopened
            .prepare_publication(input())
            .unwrap()
            .content
            .body
            .contains("后续说明")
    );
}
#[test]
fn apply_checks_edits_confirmations_and_upload_locks() {
    let (_dir, _secrets, store) = configured();
    let draft = store.prepare_publication(input()).unwrap();
    let job = store
        .add(Job {
            source_title: input().title,
            channel_id: input().channel_id,
            ..Default::default()
        })
        .unwrap();
    let guard = crate::publisher::store::publication_guard(&job).unwrap();
    store
        .edit(
            &job.id,
            JobEdit {
                title: Some("手动编辑".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(
        store
            .apply_publication(&job.id, &draft, &guard, false)
            .is_err()
    );
    let job = store.get(&job.id).unwrap();
    let guard = crate::publisher::store::publication_guard(&job).unwrap();
    let applied = store
        .apply_publication(&job.id, &draft, &guard, false)
        .unwrap();
    assert!(applied.publication_required);
    assert!(!applied.reviewed);
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&serde_json::json!({"creating":true})),
        )
        .unwrap();
    let guard = crate::publisher::store::publication_guard(&applied).unwrap();
    assert!(
        store
            .apply_publication(&job.id, &draft, &guard, false)
            .is_err()
    );
    assert_eq!(store.get(&job.id).unwrap().description, applied.description);
}
#[test]
fn publication_changes_invalidate_confirmation_and_legacy_fingerprint_stays_stable() {
    let (_dir, _secrets, store) = configured();
    let mut job = store
        .add(Job {
            title: "旧标题".into(),
            description: "旧说明\n".into(),
            reviewed: true,
            ..Default::default()
        })
        .unwrap();
    let old = crate::publisher::automation::job_fingerprint(&job).unwrap();
    let mut value = serde_json::to_value(&job).unwrap();
    for key in ["hashtags", "publication", "publication_required"] {
        value.as_object_mut().unwrap().remove(key);
    }
    let legacy: Job = serde_json::from_value(value).unwrap();
    assert_eq!(
        old,
        crate::publisher::automation::job_fingerprint(&legacy).unwrap()
    );
    job = store
        .edit(
            &job.id,
            JobEdit {
                hashtags: Some(vec!["#新标签".into()]),
                reviewed: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(!job.reviewed);
    assert_ne!(
        old,
        crate::publisher::automation::job_fingerprint(&job).unwrap()
    );
    assert_eq!(render(&job_content(&job)), "旧说明\n\n#新标签");
}
#[test]
fn failed_write_preserves_profile_and_old_unknown_rows_are_not_reset() {
    let (dir, _secrets, store) = configured();
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER reject_profile BEFORE UPDATE ON publication_profiles BEGIN SELECT RAISE(FAIL,'synthetic write failure'); END;").unwrap();
    assert!(
        store
            .save_publication_profile(
                "",
                1,
                Some(PublicationProfile {
                    template: "新内容".into(),
                    ..Default::default()
                })
            )
            .is_err()
    );
    assert_eq!(store.publication_profile("").unwrap().revision, 1);
    assert_eq!(
        store
            .publication_profile("")
            .unwrap()
            .profile
            .unwrap()
            .template,
        profile().template
    );
    db.execute_batch("DROP TRIGGER reject_profile; UPDATE publication_profiles SET body='{bad';")
        .unwrap();
    assert!(store.publication_settings().is_err());
}
#[test]
fn new_task_manual_copy_remains_authoritative_after_the_channel_template_is_configured() {
    let (_dir, _secrets, store) = configured();
    let job = store
        .add(Job {
            publication_required: true,
            channel_id: input().channel_id,
            ..Default::default()
        })
        .unwrap();
    let edited = store
        .edit(
            &job.id,
            JobEdit {
                title: Some("自己填写的标题".into()),
                description: Some("自己逐条填写的说明".into()),
                hashtags: Some(vec!["自己的标签".into()]),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(edited.publication.is_some());
    assert_eq!(edited.description, "自己逐条填写的说明");
    assert_eq!(
        render(&job_content(&edited)),
        "自己逐条填写的说明\n\n#自己的标签"
    );
}
