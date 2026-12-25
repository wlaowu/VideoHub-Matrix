use super::*;
use rusqlite::{Connection, OptionalExtension, params};
use std::{collections::BTreeMap, path::Path, time::Duration};

const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_PAGES: usize = 100;
const IDLE_SECONDS: f64 = 86400.0;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Saved {
    pub page: Page,
    pub verified: Metadata,
    pub content_at: String,
    pub checked_at: String,
    pub update_available: bool,
}

#[derive(Clone)]
pub(crate) struct Entry {
    pub saved: Saved,
    pub lease: Option<Lease>,
    pub touched: f64,
}
#[derive(Clone)]
pub(crate) struct Lease {
    pub fresh: Instant,
    pub expires: Instant,
    pub observed: Vec<String>,
}
impl Lease {
    pub fn new(metadata: &Metadata, started: Instant, observed: Vec<String>) -> Result<Self> {
        Ok(Self {
            fresh: started + Duration::from_millis(metadata.fresh_for_ms),
            expires: started + Duration::from_millis(metadata.display_ms()?),
            observed,
        })
    }
}

#[derive(Default)]
pub(crate) struct Store {
    connection: Option<Connection>,
    pub warning: Option<String>,
    entries: BTreeMap<String, Entry>,
}
impl Store {
    pub fn open(root: &Path) -> Self {
        match Self::disk(root) {
            Ok(connection) => Self {
                connection: Some(connection),
                ..Self::default()
            },
            Err(_) => Self {
                warning: Some("本地目录缓存不可用，当前使用在线读取。".into()),
                ..Self::default()
            },
        }
    }
    fn disk(root: &Path) -> Result<Connection> {
        let directory =
            crate::publisher::store::create_output_child(root, &["resource-library", "v1"])?;
        let file = directory.join("catalog.sqlite");
        for suffix in ["", "-journal", "-wal", "-shm"] {
            let candidate = directory.join(format!("catalog.sqlite{suffix}"));
            match std::fs::symlink_metadata(&candidate) {
                Ok(metadata) if !metadata.is_file() || metadata.file_type().is_symlink() => {
                    return Err(invalid());
                }
                Ok(metadata) => {
                    #[cfg(windows)]
                    {
                        use std::os::windows::fs::MetadataExt;
                        if metadata.file_attributes() & 0x400 != 0 {
                            return Err(invalid());
                        }
                    }
                    #[cfg(not(windows))]
                    let _ = metadata;
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        let mut connection = Connection::open(file)?;
        connection.busy_timeout(Duration::from_millis(500))?;
        let version: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
        let identity: u32 =
            connection.pragma_query_value(None, "application_id", |row| row.get(0))?;
        if version == 0 && identity == 0 {
            let count: u32 =
                connection.query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get(0))?;
            if count != 0 {
                return Err(invalid());
            }
            let tx = connection.transaction()?;
            tx.execute_batch("CREATE TABLE pages (key TEXT PRIMARY KEY, payload TEXT NOT NULL, touched REAL NOT NULL, payload_sha256 TEXT NOT NULL); PRAGMA user_version=1; PRAGMA application_id=1448104515;")?;
            tx.commit()?;
        } else if version != 1 || identity != 1448104515 {
            return Err(invalid());
        }
        let integrity: String = connection.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
        if integrity != "ok" {
            return Err(invalid());
        }
        Ok(connection)
    }
    pub fn reset_authority(&mut self) {
        for entry in self.entries.values_mut() {
            entry.lease = None;
        }
    }
    pub fn get(&mut self, key: &str, profile: &str, filters: &CatalogQuery) -> Option<Entry> {
        self.entries
            .retain(|_, entry| crate::publisher::now() - entry.touched < IDLE_SECONDS);
        if !self.entries.contains_key(key) {
            let result: Result<Option<(String, f64, String)>> = (|| {
                let Some(connection) = &self.connection else {
                    return Ok(None);
                };
                Ok(connection
                    .query_row(
                        "SELECT payload,touched,payload_sha256 FROM pages WHERE key=?1 AND touched>?2",
                        params![key, crate::publisher::now() - IDLE_SECONDS],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                    )
                    .optional()?)
            })();
            match result {
                Ok(Some((payload, touched, checksum))) => {
                    let decoded = (|| -> Result<Saved> {
                        if payload.len() > MAX_BYTES
                            || crate::publisher::compatibility::digest(payload.as_bytes())
                                != checksum
                        {
                            return Err(invalid());
                        }
                        let saved: Saved = serde_json::from_str(&payload)?;
                        decode_page(serde_json::to_value(&saved.page)?, profile, filters)?;
                        saved.verified.validate(profile)?;
                        millis(&saved.checked_at)?;
                        millis(&saved.content_at)?;
                        if saved.page.metadata.namespace != saved.verified.namespace {
                            return Err(invalid());
                        }
                        Ok(saved)
                    })();
                    if let Ok(saved) = decoded {
                        self.entries.insert(
                            key.into(),
                            Entry {
                                saved,
                                lease: None,
                                touched,
                            },
                        );
                    } else {
                        self.warning = Some("该目录缓存格式异常，已隔离并重新在线读取。".into());
                    }
                }
                Ok(_) => {}
                Err(_) => {
                    self.connection = None;
                    self.warning = Some("本地目录缓存读取失败，当前使用在线读取。".into());
                }
            }
        }
        if let Some(entry) = self.entries.get_mut(key) {
            entry.touched = crate::publisher::now();
        }
        self.entries.get(key).cloned()
    }
    pub fn put(&mut self, key: &str, mut entry: Entry) {
        entry.touched = crate::publisher::now();
        let write = (|| -> Result<()> {
            let payload = serde_json::to_string(&entry.saved)?;
            if payload.len() > MAX_BYTES {
                return Err(invalid());
            }
            let Some(connection) = self.connection.as_mut() else {
                return Ok(());
            };
            let tx = connection.transaction()?;
            tx.execute("INSERT INTO pages(key,payload,touched,payload_sha256) VALUES(?1,?2,?3,?4) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,touched=excluded.touched,payload_sha256=excluded.payload_sha256", params![key,payload,entry.touched,crate::publisher::compatibility::digest(payload.as_bytes())])?;
            tx.execute(
                "DELETE FROM pages WHERE touched<=?1",
                [entry.touched - IDLE_SECONDS],
            )?;
            loop {
                let (count, size): (i64, i64) = tx.query_row(
                    "SELECT count(*),coalesce(sum(length(CAST(payload AS BLOB))),0) FROM pages",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                if count <= MAX_PAGES as i64 && size <= MAX_BYTES as i64 {
                    break;
                }
                tx.execute("DELETE FROM pages WHERE key=(SELECT key FROM pages ORDER BY touched,key LIMIT 1)",[])?;
            }
            tx.commit()?;
            Ok(())
        })();
        if write.is_err() {
            self.warning = Some("目录缓存保存失败，已保留原有磁盘记录。".into());
        }
        self.entries.insert(key.into(), entry);
        while self.entries.len() > MAX_PAGES
            || self
                .entries
                .values()
                .map(|entry| {
                    serde_json::to_vec(&entry.saved).map_or(MAX_BYTES + 1, |bytes| bytes.len())
                })
                .sum::<usize>()
                > MAX_BYTES
        {
            let oldest = self
                .entries
                .iter()
                .min_by(|a, b| a.1.touched.total_cmp(&b.1.touched))
                .map(|(key, _)| key.clone());
            if let Some(key) = oldest {
                self.entries.remove(&key);
            } else {
                break;
            }
        }
    }
    pub fn invalidate(&mut self, key: &str) {
        self.entries.remove(key);
        if let Some(connection) = &self.connection
            && connection
                .execute("DELETE FROM pages WHERE key=?1", [key])
                .is_err()
        {
            self.connection = None;
            self.warning = Some("目录缓存失效记录写入失败，已停止磁盘缓存。".into());
        }
    }
    pub fn clear_theater(&mut self, theater: crate::publisher::Theater) {
        let english = !theater.is_zh();
        self.entries
            .retain(|key, _| key.starts_with("en:") != english);
        if let Some(db) = &self.connection
            && db
                .execute(
                    "DELETE FROM pages WHERE (substr(key,1,3)='en:')=?1",
                    [english],
                )
                .is_err()
        {
            self.connection = None;
            self.warning = Some("清除剧场缓存失败，已停止磁盘缓存。".into());
        }
    }
    pub fn clear(&mut self) {
        self.entries.clear();
        if let Some(connection) = &self.connection
            && connection.execute("DELETE FROM pages", []).is_err()
        {
            self.connection = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry() -> Entry {
        let page = super::super::tests::page();
        Entry {
            saved: Saved {
                verified: page.metadata.clone(),
                content_at: page.metadata.server_time.clone(),
                checked_at: page.metadata.server_time.clone(),
                update_available: false,
                page,
            },
            lease: None,
            touched: crate::publisher::now(),
        }
    }
    #[test]
    fn disk_roundtrip_never_restores_a_process_lease_and_failed_write_preserves_old_bytes() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::open(root.path());
        let original = entry();
        store.put("account-A", original.clone());
        store
            .connection
            .as_ref()
            .unwrap()
            .pragma_update(None, "query_only", true)
            .unwrap();
        let mut updated = original.clone();
        updated.saved.page.metadata.page_version = "b".repeat(64);
        store.put("account-A", updated);
        assert!(store.warning.is_some());
        drop(store);
        let mut restored = Store::open(root.path());
        let saved = restored
            .get("account-A", "staging", &CatalogQuery::default())
            .unwrap();
        assert!(saved.lease.is_none());
        assert_eq!(
            saved.saved.page.metadata.page_version,
            original.saved.page.metadata.page_version
        );
        assert!(
            restored
                .get("account-B", "staging", &CatalogQuery::default())
                .is_none()
        );
    }
    #[test]
    fn lru_enforces_page_limit_and_idle_retention_independently_of_visibility() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::open(root.path());
        for i in 0..101 {
            store.put(&format!("key-{i:03}"), entry());
        }
        assert_eq!(store.entries.len(), 100);
        assert!(!store.entries.contains_key("key-000"));
        let connection = store.connection.as_ref().unwrap();
        assert_eq!(
            connection
                .query_row("SELECT count(*) FROM pages", [], |row| row.get::<_, u32>(0))
                .unwrap(),
            100
        );
        connection
            .execute(
                "UPDATE pages SET touched=?1",
                [crate::publisher::now() - IDLE_SECONDS - 1.0],
            )
            .unwrap();
        store.entries.clear();
        assert!(
            store
                .get("key-100", "staging", &CatalogQuery::default())
                .is_none()
        );
        store.put("new", entry());
        assert_eq!(
            store
                .connection
                .as_ref()
                .unwrap()
                .query_row("SELECT count(*) FROM pages", [], |row| row.get::<_, u32>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn payload_budget_evicts_before_the_page_limit() {
        let mut store = Store::default();
        let mut value = entry();
        value.saved.page.data.items[0].description = "x".repeat(7 * 1024 * 1024);
        for i in 0..3 {
            store.put(&format!("key-{i}"), value.clone());
        }
        assert_eq!(store.entries.len(), 2);
    }
    #[test]
    fn valid_json_with_damaged_content_is_rejected_before_online_verification() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::open(root.path());
        store.put("page", entry());
        let connection = store.connection.as_ref().unwrap();
        let payload: String = connection
            .query_row("SELECT payload FROM pages", [], |row| row.get(0))
            .unwrap();
        let mut saved: Saved = serde_json::from_str(&payload).unwrap();
        saved.page.data.items[0].title = "damaged title".into();
        connection
            .execute(
                "UPDATE pages SET payload=?1",
                [serde_json::to_string(&saved).unwrap()],
            )
            .unwrap();
        store.entries.clear();
        assert!(
            store
                .get("page", "staging", &CatalogQuery::default())
                .is_none()
        );
        assert!(store.warning.is_some());
    }
    #[test]
    fn future_schema_and_corruption_are_left_intact_and_isolated() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path());
        store
            .connection
            .as_ref()
            .unwrap()
            .pragma_update(None, "user_version", 9)
            .unwrap();
        drop(store);
        let file = root.path().join("resource-library/v1/catalog.sqlite");
        let before = std::fs::read(&file).unwrap();
        let mut isolated = Store::open(root.path());
        assert!(isolated.warning.is_some());
        isolated.put("network", entry());
        assert_eq!(std::fs::read(&file).unwrap(), before);
        let corrupt = tempfile::tempdir().unwrap();
        let directory = crate::publisher::store::create_output_child(
            corrupt.path(),
            &["resource-library", "v1"],
        )
        .unwrap();
        let file = directory.join("catalog.sqlite");
        std::fs::write(&file, b"invalid cache").unwrap();
        assert!(Store::open(corrupt.path()).warning.is_some());
        assert_eq!(std::fs::read(file).unwrap(), b"invalid cache");
    }
}
