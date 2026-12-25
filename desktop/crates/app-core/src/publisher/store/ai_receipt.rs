use super::*;
use std::io::{ErrorKind, Read, Write};

const DIRECTORY: &str = "ai-header-receipts";

/// Evidence captured before the first body read. The business record owns all state transitions.
pub struct AiHeaderReceipt<'a> {
    workspace: &'a Workspace,
    filename: String,
}

pub fn safe_ai_request_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.:-".contains(&c))
}

impl Workspace {
    pub fn ai_header_receipt(&self, key: &str) -> AiHeaderReceipt<'_> {
        AiHeaderReceipt {
            workspace: self,
            filename: super::super::compatibility::digest(key.as_bytes()),
        }
    }

    pub(in crate::publisher) fn fill_ai_header_receipt(&self, key: &str, id: &mut Option<String>) {
        // This is supplementary evidence. An unreadable receipt must not hide the local
        // request key or prevent a key-bound manual decision on the business record.
        if id.as_deref().is_none_or(str::is_empty) {
            *id = self.ai_header_receipt(key).read().ok().flatten();
        }
    }
}

impl AiHeaderReceipt<'_> {
    pub fn read(&self) -> Result<Option<String>> {
        let dir = self.workspace.root().join(DIRECTORY);
        reject_reparse(&dir)?;
        let path = dir.join(&self.filename);
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let invalid =
            || Error::business("ai_receipt_invalid", "本地生成回执无效，请核对结算记录。");
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err(invalid());
            }
        }
        if !meta.is_file() || !(1..=128).contains(&meta.len()) {
            return Err(invalid());
        }
        let mut id = String::new();
        fs::File::open(path)?.take(129).read_to_string(&mut id)?;
        if !safe_ai_request_id(&id) {
            return Err(invalid());
        }
        Ok(Some(id))
    }

    pub fn record(&self, id: &str) -> Result<()> {
        if !safe_ai_request_id(id) {
            return Err(Error::business("ai_receipt_invalid", "上游请求编号无效。"));
        }
        let dir = create_output_child(self.workspace.root(), &[DIRECTORY])?;
        let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
        tmp.write_all(id.as_bytes())?;
        tmp.as_file().sync_all()?;
        match tmp.persist_noclobber(dir.join(&self.filename)) {
            Ok(_) => Ok(()),
            Err(e) if e.error.kind() == ErrorKind::AlreadyExists => {
                if self.read()?.as_deref() == Some(id) {
                    return Ok(());
                }
                Err(Error::business(
                    "ai_receipt_conflict",
                    "本地已保留另一份上游请求编号，请核对结算记录。",
                ))
            }
            Err(e) => Err(e.error.into()),
        }
    }
}
