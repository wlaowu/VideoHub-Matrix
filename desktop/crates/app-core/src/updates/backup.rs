use crate::publisher::{Error, Result};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Component, Path},
};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FileRecord {
    pub path: String,
    pub sha256: String,
    pub bytes: u64,
}

pub fn snapshot(source: &Path, destination: &Path) -> Result<Vec<FileRecord>> {
    reject_link(source)?;
    reject_link(destination)?;
    if destination.exists() {
        return Err(Error::business(
            "backup_exists",
            "备份目标已经存在，请核对恢复记录。",
        ));
    }
    fs::create_dir(destination)?;
    let mut files = Vec::new();
    for name in [
        "publisher",
        "youtube-access",
        "settings.json",
        "publisher-config.json",
        "local-ai",
    ] {
        let from = source.join(name);
        reject_link(&from)?;
        if from.try_exists()? {
            copy(&from, &destination.join(name), destination, &mut files)?;
        }
    }
    let manifest = serde_json::to_vec_pretty(&files)?;
    fs::write(destination.join("backup-manifest.json"), manifest)?;
    Ok(files)
}

fn copy(source: &Path, target: &Path, root: &Path, files: &mut Vec<FileRecord>) -> Result<()> {
    reject_link(source)?;
    let metadata = fs::symlink_metadata(source)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(Error::business(
                "backup_link",
                "数据目录包含重定向路径，请先核对。",
            ));
        }
    }
    if metadata.is_symlink() {
        return Err(Error::business(
            "backup_link",
            "数据目录包含符号链接，请先核对。",
        ));
    }
    if metadata.is_dir() {
        fs::create_dir(target)?;
        for entry in fs::read_dir(source)? {
            let entry = entry?;
            let name = entry.file_name();
            let text = name.to_string_lossy();
            if text.ends_with("-wal") || text.ends_with("-shm") || text == "instance.lock" {
                continue;
            }
            copy(&entry.path(), &target.join(name), root, files)?;
        }
    } else if metadata.is_file() {
        let is_database = matches!(
            source.extension().and_then(|x| x.to_str()),
            Some("sqlite3" | "sqlite" | "db")
        );
        if is_database {
            let database = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            if source
                .file_name()
                .is_some_and(|name| name == "workspace.sqlite3")
            {
                let version: u32 =
                    database.query_row("PRAGMA user_version", [], |row| row.get(0))?;
                if version > crate::publisher::Workspace::schema_version() {
                    return Err(Error::business(
                        "backup_schema",
                        "数据来自较新版本，请使用兼容的新版本接收。",
                    ));
                }
            }
            database.backup(rusqlite::MAIN_DB, target, rusqlite::backup::NO_PROGRESS)?;
            let check = Connection::open_with_flags(target, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
            let integrity: String = check.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
            if integrity != "ok" {
                return Err(Error::business("backup_database", "数据库备份校验未通过。"));
            }
            // Make each backup self-contained even when the live database uses WAL.
            check.pragma_update(None, "journal_mode", "DELETE")?;
        } else {
            fs::copy(source, target)?;
        }
        let (sha256, bytes) = digest(target)?;
        files.push(FileRecord {
            path: target
                .strip_prefix(root)
                .map_err(|e| Error::internal("backup boundary", e))?
                .to_string_lossy()
                .replace('\\', "/"),
            sha256,
            bytes,
        });
    } else {
        return Err(Error::business(
            "backup_type",
            "数据目录包含不支持的文件类型。",
        ));
    }
    Ok(())
}

pub fn manifest(root: &Path) -> Result<Vec<FileRecord>> {
    reject_link(root)?;
    let file = root.join("backup-manifest.json");
    reject_link(&file)?;
    let records: Vec<FileRecord> =
        serde_json::from_reader(fs::File::open(file)?).map_err(|error| {
            if error.is_io() {
                Error::from(error)
            } else {
                Error::business("backup_format", "备份清单格式无效，请核对原文件。")
            }
        })?;
    let mut seen = std::collections::BTreeSet::new();
    for record in &records {
        if record.path.contains('\\')
            || !Path::new(&record.path)
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
            || !seen.insert(&record.path)
        {
            return Err(Error::business(
                "backup_path",
                "备份清单路径无效，请核对恢复记录。",
            ));
        }
    }
    Ok(records)
}

pub fn verify_file(path: &Path, record: &FileRecord) -> Result<()> {
    reject_link(path)?;
    let (hash, bytes) = digest(path)?;
    if hash != record.sha256 || bytes != record.bytes {
        return Err(Error::business(
            "backup_changed",
            "备份内容已变化，接收已停止，请核对恢复记录。",
        ));
    }
    Ok(())
}

fn digest(path: &Path) -> Result<(String, u64)> {
    let mut input = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut bytes = 0;
    let mut buffer = [0u8; 65536];
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
        bytes += count as u64;
    }
    Ok((format!("{:x}", hasher.finalize()), bytes))
}

fn reject_link(path: &Path) -> Result<()> {
    for ancestor in path.ancestors() {
        let metadata = match fs::symlink_metadata(ancestor) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        #[cfg(windows)]
        let linked = {
            use std::os::windows::fs::MetadataExt;
            metadata.file_attributes() & 0x400 != 0
        };
        #[cfg(not(windows))]
        let linked = metadata.is_symlink();
        if linked {
            return Err(Error::business(
                "backup_link",
                "数据目录包含重定向路径，请先核对。",
            ));
        }
    }
    Ok(())
}
