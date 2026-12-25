use super::*;
use crate::publisher::{WorkspaceSecrets, google_application_entropy};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::Write;

const MARKER: &str = "platform-relocation.json";
const ALIAS: &str = "platform_origin_alias";

#[derive(Serialize, Deserialize)]
struct OriginAlias {
    from: Owner,
    to: Owner,
    ai_identity_base: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Receipt {
    from: Owner,
    to: Owner,
    source_digest: String,
    target_digest: String,
    tasks: usize,
}

pub(in crate::publisher) fn completed_task_count(
    path: &Path,
    from: &Owner,
    to: &Owner,
) -> Result<usize> {
    ordinary(path)?;
    let marker = path.join(MARKER);
    if !marker.try_exists()? {
        return Err(invalid(
            "新平台工作区已有独立资料，未覆盖或合并；请先核对两份工作区。",
        ));
    }
    ordinary(&marker)?;
    let receipt: Receipt = serde_json::from_slice(&fs::read(marker)?)?;
    if receipt.from != *from || receipt.to != *to {
        return Err(invalid("已有迁移记录与当前账号不同，原资料保留。"));
    }
    task_count(path, to)
}

fn invalid(message: &str) -> Error {
    Error::business("platform_relocation_workspace", message)
}

fn ordinary(path: &Path) -> Result<fs::Metadata> {
    let metadata = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let linked = metadata.file_type().is_symlink();
    if linked || (!metadata.is_file() && !metadata.is_dir()) {
        return Err(invalid("工作区含有链接或特殊文件，迁移已停止。"));
    }
    Ok(metadata)
}

fn inventory(root: &Path) -> Result<BTreeMap<PathBuf, String>> {
    fn visit(root: &Path, path: &Path, files: &mut BTreeMap<PathBuf, String>) -> Result<()> {
        ordinary(path)?;
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            let path = entry.path();
            let metadata = ordinary(&path)?;
            if metadata.is_dir() {
                visit(root, &path, files)?;
            } else if path != root.join(MARKER) && path != root.join("workspace.sqlite3-shm") {
                use std::io::Read;
                let mut file = fs::File::open(&path)?;
                let mut hash = Sha256::new();
                let mut buffer = [0; 65536];
                loop {
                    let count = file.read(&mut buffer)?;
                    if count == 0 {
                        break;
                    }
                    hash.update(&buffer[..count]);
                }
                files.insert(
                    path.strip_prefix(root)
                        .map_err(|_| invalid("迁移路径无效。"))?
                        .to_path_buf(),
                    format!("{:x}", hash.finalize()),
                );
            }
        }
        Ok(())
    }
    let mut files = BTreeMap::new();
    visit(root, root, &mut files)?;
    Ok(files)
}

fn fingerprint(files: &BTreeMap<PathBuf, String>) -> Result<String> {
    Ok(crate::publisher::compatibility::digest(
        &serde_json::to_vec(files)?,
    ))
}

fn database(path: &Path, owner: &Owner) -> Result<Connection> {
    ordinary(path)?;
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    let version = db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
    if !(20..=SCHEMA_VERSION).contains(&version) {
        return Err(invalid(
            "请先在原平台工作区完成版本升级，再迁移；原数据保留。",
        ));
    }
    validate_schema(&db, version)?;
    let actual: String =
        db.query_row("SELECT body FROM workspace_owner WHERE id=1", [], |row| {
            row.get(0)
        })?;
    if serde_json::from_str::<Owner>(&actual)? != *owner {
        return Err(invalid("来源工作区归属与原软件账号不一致。"));
    }
    if db.pragma_query_value(None, "quick_check", |row| row.get::<_, String>(0))? != "ok" {
        return Err(invalid("来源工作区完整性检查未通过。"));
    }
    Ok(db)
}

/// Copy-on-write migration. Only the verified account relocation can publish the new session.
pub(in crate::publisher) fn task_count(root: &Path, owner: &Owner) -> Result<usize> {
    let count: i64 = database(&root.join("workspace.sqlite3"), owner)?.query_row(
        "SELECT count(*) FROM jobs",
        [],
        |row| row.get(0),
    )?;
    usize::try_from(count).map_err(|_| invalid("任务数量无效。"))
}

pub(in crate::publisher) fn copy_profile(
    source: &Path,
    target: &Path,
    from: &Owner,
    to: &Owner,
    secrets: &dyn WorkspaceSecrets,
) -> Result<usize> {
    let parent = source.parent().ok_or_else(|| invalid("来源目录无效。"))?;
    ordinary(parent)?;
    ordinary(source)?;
    if target.parent() != Some(parent) || source == target {
        return Err(invalid("工作区迁移超出了本机账号目录。"));
    }
    let before = inventory(source)?;
    let source_digest = fingerprint(&before)?;
    let original = database(&source.join("workspace.sqlite3"), from)?;
    if target.exists() {
        ordinary(target)?;
        ordinary(&target.join(MARKER))?;
        let receipt: Receipt = serde_json::from_slice(&fs::read(target.join(MARKER))?)?;
        if receipt.from != *from
            || receipt.to != *to
            || receipt.source_digest != source_digest
            || receipt.target_digest != fingerprint(&inventory(target)?)?
        {
            return Err(invalid(
                "目标工作区已有其他资料或发生变化，迁移没有覆盖它。",
            ));
        }
        database(&target.join("workspace.sqlite3"), to)?;
        return Ok(receipt.tasks);
    }
    let stage = tempfile::Builder::new()
        .prefix(".platform-relocation-")
        .tempdir_in(parent)?;
    for file in before.keys() {
        if matches!(
            file.to_str(),
            Some(
                "workspace.sqlite3"
                    | "workspace.sqlite3-wal"
                    | "workspace.sqlite3-shm"
                    | "workspace.sqlite3-journal"
            )
        ) {
            continue;
        }
        let output = stage.path().join(file);
        fs::create_dir_all(output.parent().ok_or_else(|| invalid("迁移路径无效。"))?)?;
        fs::copy(source.join(file), output)?;
    }
    let db_path = stage.path().join("workspace.sqlite3");
    original.backup(rusqlite::MAIN_DB, &db_path, rusqlite::backup::NO_PROGRESS)?;
    let mut db = Connection::open(&db_path)?;
    // The source can predate the additive tables; stage them before recording
    // the current schema. Only the isolated copy is modified.
    db.execute_batch(deletion::TABLES)?;
    db.execute_batch(process::TABLE)?;
    db.execute_batch(publication::TABLES)?;
    let source_vault = secrets.workspace(source);
    let target_vault = secrets.workspace(stage.path());
    let bytes = source_vault.read()?;
    let mut values: BTreeMap<String, serde_json::Value> = if bytes.is_empty() {
        BTreeMap::new()
    } else {
        serde_json::from_slice(&bytes)?
    };
    let previous_alias: Option<OriginAlias> = values
        .get(ALIAS)
        .cloned()
        .map(serde_json::from_value)
        .transpose()?;
    if let Some(alias) = &previous_alias
        && (alias.to != *from
            || alias.from.account_id != from.account_id
            || alias.from.product_id != from.product_id
            || !crate::publisher::platform_account::relocation_pair(
                &alias.from.origin,
                &alias.to.origin,
            ))
    {
        return Err(invalid(
            "来源工作区的平台迁移记录与当前归属不符，原资料保留。",
        ));
    }
    let settings: String =
        db.query_row("SELECT body FROM settings WHERE id=1", [], |row| row.get(0))?;
    let mut settings: ServiceSettings = serde_json::from_str(&settings)?;
    let old_ai = format!("{}/ai/v1", from.origin);
    let identity = if settings.ai_base_url.trim().trim_end_matches('/') == old_ai {
        Some(
            previous_alias
                .as_ref()
                .and_then(|alias| alias.ai_identity_base.clone())
                .unwrap_or_else(|| old_ai.clone()),
        )
    } else {
        None
    };
    if identity.is_some() {
        settings.ai_base_url = format!("{}/ai/v1", to.origin);
    }
    settings.ai_health = None;
    settings.diagnostics = None;
    settings.google_status_attempted = false;
    settings.google_status_destination.clear();
    settings.google_status_key_fingerprint.clear();
    let mut query =
        original.prepare("SELECT client_id,encrypted_secret FROM google_applications")?;
    let applications = query
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
        })?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let retained = {
        let mut query = db.prepare("SELECT job_id,evidence FROM retained_uploads")?;
        query
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?
    };
    let transaction = db.transaction()?;
    for (id, encrypted) in retained {
        let entropy = format!("publisher-retained-upload-v1:{id}");
        let plaintext = source_vault.unseal(&encrypted, entropy.as_bytes())?;
        let encrypted = target_vault.seal(&plaintext, entropy.as_bytes())?;
        transaction.execute(
            "UPDATE retained_uploads SET evidence=?1 WHERE job_id=?2",
            params![encrypted, id],
        )?;
    }
    for (id, encrypted) in applications {
        let plaintext =
            source_vault.unseal(&encrypted, &google_application_entropy(&id, Some(from)))?;
        let encrypted =
            target_vault.seal(&plaintext, &google_application_entropy(&id, Some(to)))?;
        transaction.execute(
            "UPDATE google_applications SET encrypted_secret=?1 WHERE client_id=?2",
            params![encrypted, id],
        )?;
    }
    transaction.execute(
        "UPDATE workspace_owner SET body=?1 WHERE id=1",
        [serde_json::to_string(to)?],
    )?;
    transaction.execute(
        "UPDATE settings SET body=?1 WHERE id=1",
        [serde_json::to_string(&settings)?],
    )?;
    automation::migrate_claims(
        &transaction,
        original.pragma_query_value(None, "user_version", |r| r.get(0))?,
    )?;
    transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    transaction.commit()?;
    values.insert(
        ALIAS.into(),
        serde_json::to_value(OriginAlias {
            from: from.clone(),
            to: to.clone(),
            ai_identity_base: identity,
        })?,
    );
    target_vault.write(&serde_json::to_vec(&values)?)?;
    let readback: BTreeMap<String, serde_json::Value> =
        serde_json::from_slice(&target_vault.read()?)?;
    if readback != values {
        return Err(invalid("工作区凭据保存回读不一致，迁移已停止。"));
    }
    let count: i64 = db.query_row("SELECT count(*) FROM jobs", [], |row| row.get(0))?;
    let tasks = usize::try_from(count).map_err(|_| invalid("任务数量无效。"))?;
    drop(db);
    database(&db_path, to)?;
    let staged = Workspace::open(
        stage.path(),
        Path::new(&settings.output_dir),
        Some(to.clone()),
        target_vault,
        false,
    )?;
    for application in &staged.google_applications()? {
        staged.google_application(&application.client_id)?;
    }
    drop(staged);
    if inventory(source)? != before {
        return Err(invalid("来源工作区在迁移期间发生变化，请安全停止后重试。"));
    }
    let receipt = Receipt {
        from: from.clone(),
        to: to.clone(),
        source_digest,
        target_digest: fingerprint(&inventory(stage.path())?)?,
        tasks,
    };
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(stage.path().join(MARKER))?;
    file.write_all(&serde_json::to_vec(&receipt)?)?;
    file.sync_all()?;
    drop(file);
    fs::rename(stage.path(), target)
        .map_err(|error| Error::internal("publish relocated workspace", error))?;
    // Dropping the old temporary path cannot remove the renamed, published directory.
    Ok(tasks)
}

impl Workspace {
    /// Preserve request identity across a verified relocation of the same platform account.
    pub(in crate::publisher) fn ai_request_base(&self, base: &str) -> Result<String> {
        let alias: Option<OriginAlias> = self.secret(ALIAS)?;
        if let Some(alias) = alias {
            if self.owner() != Some(&alias.to)
                || alias.from.account_id != alias.to.account_id
                || alias.from.product_id != "publisher"
                || alias.to.product_id != "publisher"
                || !crate::publisher::platform_account::relocation_pair(
                    &alias.from.origin,
                    &alias.to.origin,
                )
            {
                return Err(invalid("迁移后的AI请求归属校验未通过。"));
            }
            if base == format!("{}/ai/v1", alias.to.origin) {
                return Ok(alias.ai_identity_base.unwrap_or_else(|| base.into()));
            }
        }
        Ok(base.into())
    }
}
