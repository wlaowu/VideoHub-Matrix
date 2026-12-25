use super::write;
use crate::native::secure::reject_link;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};
use videobuddy_youtube_core::{
    publisher::{Error, Result},
    updates::backup as snapshot,
};

const NAMES: [&str; 4] = [
    "publisher",
    "settings.json",
    "publisher-config.json",
    "local-ai",
];

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Migration {
    schema: u32,
    staging: Option<PathBuf>,
    original: Option<PathBuf>,
    completed: BTreeSet<String>,
}

pub(crate) fn apply_pending(application: &Path) -> Result<()> {
    let pending = application.join("migration.pending.json");
    reject_link(&pending)?;
    if !pending.exists() {
        return Ok(());
    }
    let mut migration: Migration = serde_json::from_slice(&fs::read(&pending)?)?;
    if migration.schema != 1
        || migration
            .completed
            .iter()
            .any(|name| !NAMES.contains(&name.as_str()))
    {
        return Err(Error::business(
            "migration_version",
            "数据接收记录版本无效，请核对恢复记录。",
        ));
    }
    // Only finish an already staged 0.1.3 import inside the formal backup directory.
    // Public releases never start a new import or inspect development user data.
    let staging = migration.staging.as_ref().ok_or_else(|| {
        Error::business(
            "migration_retired",
            "此旧版接收尚未开始，请保留记录并核对恢复方式。",
        )
    })?;
    let backups = application.join("backups");
    reject_link(&backups)?;
    reject_link(staging)?;
    if !staging.canonicalize()?.starts_with(backups.canonicalize()?)
        || staging.canonicalize()? == backups.canonicalize()?
    {
        return Err(Error::business(
            "migration_boundary",
            "数据接收目录归属无效。",
        ));
    }
    let previous = staging
        .parent()
        .ok_or_else(|| Error::business("migration_path", "暂存目录无效。"))?
        .join("previous");
    fs::create_dir_all(&previous)?;
    reject_link(&previous)?;
    let records = snapshot::manifest(staging)?;
    for record in &records {
        let first = record.path.split('/').next().unwrap_or("");
        if !NAMES.contains(&first) {
            return Err(Error::business(
                "migration_manifest",
                "备份清单包含范围外数据。",
            ));
        }
        let root = if migration.completed.contains(first) || !staging.join(first).exists() {
            application
        } else {
            staging
        };
        snapshot::verify_file(&root.join(&record.path), record)?;
    }
    for name in NAMES {
        if migration.completed.contains(name) {
            continue;
        }
        let from = staging.join(name);
        let target = application.join(name);
        reject_link(&target)?;
        if from.exists() {
            if target.exists() {
                if previous.join(name).exists() {
                    return Err(Error::business(
                        "migration_conflict",
                        "接收目标已有后续修改，请核对恢复记录。",
                    ));
                }
                fs::rename(&target, previous.join(name))?;
            }
            fs::rename(&from, &target)?;
        }
        migration.completed.insert(name.to_string());
        write(&pending, &migration)?;
    }
    write(&application.join("migration-receipt.json"), &migration)?;
    fs::remove_file(pending)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unstarted_legacy_import_stays_pending_without_starting_a_copy() {
        let temporary = tempfile::tempdir().unwrap();
        let pending = temporary.path().join("migration.pending.json");
        write(
            &pending,
            &Migration {
                schema: 1,
                staging: None,
                original: None,
                completed: BTreeSet::new(),
            },
        )
        .unwrap();
        let before = fs::read(&pending).unwrap();
        assert_eq!(
            apply_pending(temporary.path()).unwrap_err().code,
            "migration_retired"
        );
        assert_eq!(fs::read(pending).unwrap(), before);
        assert_eq!(fs::read_dir(temporary.path()).unwrap().count(), 1);
    }

    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let temporary = tempfile::tempdir().unwrap();
        let application = temporary.path().join("formal");
        let source = temporary.path().join("source");
        fs::create_dir_all(source.join("publisher")).unwrap();
        fs::write(
            source.join("publisher/job.json"),
            r#"{"task":"original","upload":"kept"}"#,
        )
        .unwrap();
        fs::write(
            source.join("settings.json"),
            r#"{"workspaceName":"原工作台"}"#,
        )
        .unwrap();
        let container = application.join("backups/development-import-test");
        fs::create_dir_all(&container).unwrap();
        let staging = container.join("data");
        snapshot::snapshot(&source, &staging).unwrap();
        write(
            &application.join("migration.pending.json"),
            &Migration {
                schema: 1,
                staging: Some(staging.clone()),
                original: None,
                completed: BTreeSet::new(),
            },
        )
        .unwrap();
        (temporary, application, staging)
    }

    #[test]
    fn migration_keeps_original_records_and_resumes_after_rename_before_journal() {
        let (_temporary, application, staging) = fixture();
        fs::rename(staging.join("publisher"), application.join("publisher")).unwrap();
        apply_pending(&application).unwrap();
        assert!(application.join("migration-receipt.json").is_file());
        assert!(!application.join("migration.pending.json").exists());
        assert_eq!(
            fs::read_to_string(application.join("publisher/job.json")).unwrap(),
            r#"{"task":"original","upload":"kept"}"#
        );
        assert!(staging.join("backup-manifest.json").is_file());
        apply_pending(&application).unwrap();
    }

    #[test]
    fn migration_rejects_changed_staging_and_keeps_pending_recovery() {
        let (_temporary, application, staging) = fixture();
        fs::write(staging.join("publisher/job.json"), "changed").unwrap();
        assert_eq!(
            apply_pending(&application).unwrap_err().code,
            "backup_changed"
        );
        assert!(application.join("migration.pending.json").exists());
        assert!(!application.join("publisher").exists());
    }

    #[test]
    fn migration_rejects_staging_outside_owned_backup_root() {
        let (temporary, application, staging) = fixture();
        let outside = temporary.path().join("outside");
        fs::rename(staging, &outside).unwrap();
        write(
            &application.join("migration.pending.json"),
            &Migration {
                schema: 1,
                staging: Some(outside),
                original: None,
                completed: BTreeSet::new(),
            },
        )
        .unwrap();
        assert_eq!(
            apply_pending(&application).unwrap_err().code,
            "migration_boundary"
        );
        assert!(!application.join("publisher").exists());
    }
}
