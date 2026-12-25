use super::{
    Error, HistoryEntry, Job, JobEdit, JobState, Owner, RequestState, Result, ServiceSettings,
    Stage, new_id, now,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Serialize, de::DeserializeOwned};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};
mod ai_receipt;
mod automation;
pub(in crate::publisher) use automation::ownership::job_batch_owner;
mod billing;
mod channel_profile;
mod deletion;
mod google_applications;
pub(super) mod local_videos;
#[cfg(test)]
mod local_workspace_tests;
mod process;
mod publication;
pub(in crate::publisher) mod relocation;
pub use ai_receipt::{AiHeaderReceipt, safe_ai_request_id};
mod task_publish;
mod upload_recovery;
pub(in crate::publisher) use publication::publication_guard;
pub(in crate::publisher) use upload_recovery::RecoveryGuard;
const SCHEMA_VERSION: u32 = 24;

/// The adapter returns plaintext only in memory. Implementations must fail closed.
pub trait SecretStorage: Send + Sync {
    fn read(&self) -> Result<Vec<u8>>;
    fn write(&self, plaintext: &[u8]) -> Result<()>;
    fn seal(&self, _plaintext: &[u8], _entropy: &[u8]) -> Result<Vec<u8>> {
        Err(Error::business(
            "secure_storage_unavailable",
            "本机加密能力不可用，未保存应用配置。",
        ))
    }
    fn unseal(&self, _ciphertext: &[u8], _entropy: &[u8]) -> Result<Vec<u8>> {
        Err(Error::business(
            "secure_storage_unavailable",
            "本机加密能力不可用，无法读取应用配置。",
        ))
    }
}

struct Data {
    connection: Connection,
    secrets: Arc<dyn SecretStorage>,
}

fn reject_reparse(path: &Path) -> Result<()> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    #[cfg(windows)]
    let redirected = {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let redirected = metadata.file_type().is_symlink();
    if redirected || !metadata.is_dir() {
        return Err(Error::business(
            "output_path_invalid",
            "输出子目录不是普通文件夹，请检查路径。",
        ));
    }
    Ok(())
}
pub(super) fn create_output_child(base: &Path, parts: &[&str]) -> Result<PathBuf> {
    // The selected output root is authorized; descendants may not redirect to another tree.
    fs::create_dir_all(base)?;
    let root = base.canonicalize()?;
    let mut path = root.clone();
    for part in parts {
        if !matches!(
            Path::new(part).components().collect::<Vec<_>>().as_slice(),
            [std::path::Component::Normal(_)]
        ) {
            return Err(Error::business("output_path_invalid", "输出子目录无效。"));
        }
        path.push(part);
        reject_reparse(&path)?;
        match fs::create_dir(&path) {
            Ok(()) => (),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(error) => return Err(error.into()),
        }
        reject_reparse(&path)?;
        path = path.canonicalize()?;
        if !path.starts_with(&root) {
            return Err(Error::business(
                "output_path_invalid",
                "输出子目录超出了保存位置。",
            ));
        }
    }
    Ok(path)
}

#[cfg(test)]
pub(in crate::publisher) fn legacy_claims_fixture(db: &Connection) {
    db.execute_batch("DROP TABLE IF EXISTS download_staging; DROP TABLE IF EXISTS retired_cover_receipts;
        ALTER TABLE resource_claims RENAME TO current_claims;
        CREATE TABLE resource_claims(source_id TEXT PRIMARY KEY NOT NULL, batch_id TEXT NOT NULL,member_id TEXT NOT NULL,job_id TEXT);
        INSERT INTO resource_claims SELECT source_id,batch_id,member_id,job_id FROM current_claims;
        DROP TABLE current_claims;").unwrap();
}

pub struct Workspace {
    root: PathBuf,
    owner: Option<Owner>,
    default_output: PathBuf,
    data: Mutex<Data>,
    resource_clock: Mutex<Option<(f64, std::time::Instant)>>,
    batch_paid: Mutex<Option<automation::BatchPaidDecision>>,
}

impl Workspace {
    pub const fn schema_version() -> u32 {
        SCHEMA_VERSION
    }
    pub fn open(
        root: &Path,
        output: &Path,
        owner: Option<Owner>,
        secrets: Arc<dyn SecretStorage>,
        recover: bool,
    ) -> Result<Self> {
        if owner.as_ref().is_some_and(|o| {
            if o.product_id == "publisher" {
                o.account_id.is_empty() || o.origin.is_empty()
            } else {
                !super::platform_account::valid_youtube_owner(o)
            }
        }) {
            return Err(Error::business(
                "workspace_owner_invalid",
                "工作区账号归属无效。",
            ));
        }
        fs::create_dir_all(root)?;
        let connection = Connection::open(root.join("workspace.sqlite3"))?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        let version: u32 = connection.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > SCHEMA_VERSION {
            return Err(Error::business(
                "future_schema",
                "工作区由较新版本创建，原数据没有修改。",
            ));
        }
        validate_schema(&connection, version)?;
        automation::backup_migration(&connection, root, version, owner.as_ref())?;
        connection.execute_batch("PRAGMA foreign_keys=ON")?;
        // Initialization and ownership changes roll back together if any record fails parsing.
        connection.execute_batch("BEGIN IMMEDIATE")?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS published_sources (channel_id TEXT NOT NULL, source_id TEXT NOT NULL, video_id TEXT NOT NULL, PRIMARY KEY(channel_id,source_id));
            CREATE TABLE IF NOT EXISTS workspace_owner (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS google_applications (client_id TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL, encrypted_secret BLOB NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL) STRICT;
            CREATE TABLE IF NOT EXISTS google_account_applications (account_id TEXT PRIMARY KEY NOT NULL, client_id TEXT NOT NULL REFERENCES google_applications(client_id), credential_key TEXT NOT NULL DEFAULT '') STRICT;")?;
        connection.execute_batch(automation::TABLES)?;
        automation::ownership::initialize(&connection)?;
        automation::migrate_claims(&connection, version)?;
        automation::migrate_selection(&connection, version)?;
        connection.execute_batch(process::TABLE)?;
        connection.execute_batch(publication::TABLES)?;
        connection.execute_batch(local_videos::TABLES)?;
        connection.execute_batch(deletion::TABLES)?;
        connection.execute_batch(billing::TABLES)?;
        connection.execute_batch(channel_profile::TABLES)?;
        if version < 15 {
            publication::cleanup::migrate(&connection)?;
        }
        if version == 3 {
            connection.execute_batch("ALTER TABLE google_account_applications ADD COLUMN credential_key TEXT NOT NULL DEFAULT ''")?;
        }
        let existing: Option<String> = connection
            .query_row("SELECT body FROM workspace_owner WHERE id=1", [], |r| {
                r.get(0)
            })
            .optional()?;
        if let Some(body) = existing {
            if Some(serde_json::from_str::<Owner>(&body)?) != owner {
                return Err(Error::business(
                    "workspace_owner_mismatch",
                    "该工作区不属于当前业务账号。",
                ));
            }
        } else if let Some(o) = &owner {
            let count: i64 = connection.query_row("SELECT COUNT(*) FROM jobs", [], |r| r.get(0))?;
            if count != 0 {
                return Err(Error::business(
                    "legacy_claim_required",
                    "历史工作区需要本人确认认领，不能直接绑定账号。",
                ));
            }
            connection.execute(
                "INSERT INTO workspace_owner VALUES(1,?1)",
                [serde_json::to_string(o)?],
            )?;
        }
        if version < 18 {
            publication::validate_title_prefix_upgrade(
                &connection,
                owner
                    .as_ref()
                    .is_some_and(super::platform_account::valid_youtube_owner),
            )?;
        }
        let value = Self {
            root: root.canonicalize()?,
            owner,
            default_output: output.to_path_buf(),
            resource_clock: Mutex::new(None),
            batch_paid: Mutex::new(None),
            data: Mutex::new(Data {
                connection,
                secrets,
            }),
        };
        // Parse before recovering so damaged records are never replaced by defaults.
        value.settings()?;
        let jobs = value.jobs()?;
        if version < 5 {
            automation::migrate_upload_ledger(&value.lock()?.connection, &jobs)?;
        }
        value.recover_automation(false)?;
        value
            .lock()?
            .connection
            .pragma_update(None, "user_version", SCHEMA_VERSION)?;
        value.lock()?.connection.execute_batch("COMMIT")?;
        if recover {
            value.recover_automation(true)?;
            value.resume_google_removals()?;
            for job in jobs {
                if value.recover_completed_upload(&job)? || !job.state.busy() {
                    continue;
                }
                value.update(&job.id, |j| {
                    j.state = JobState::Paused;
                    j.message = "上次运行已中断，可检查后继续。".into();
                    Ok(())
                })?;
            }
        }
        Ok(value)
    }

    fn lock(&self) -> Result<MutexGuard<'_, Data>> {
        self.data
            .lock()
            .map_err(|e| Error::internal("workspace lock", e))
    }
    pub fn root(&self) -> &Path {
        &self.root
    }
    pub fn owner(&self) -> Option<&Owner> {
        self.owner.as_ref()
    }

    fn owned(&self, job: Job) -> Result<Job> {
        if self.owner.as_ref().is_some_and(|o| {
            job.owner_id.as_deref() != Some(&o.account_id)
                || job.product_id.as_deref() != Some(&o.product_id)
        }) {
            return Err(Error::business(
                "job_owner_mismatch",
                "任务不属于当前业务账号。",
            ));
        }
        Ok(job)
    }
    fn read_jobs(&self, db: &Connection) -> Result<Vec<Job>> {
        let mut statement = db.prepare("SELECT body FROM jobs ORDER BY rowid DESC")?;
        let rows = statement.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|r| self.owned(serde_json::from_str(&r?)?))
            .collect()
    }
    fn read_job(&self, db: &Connection, id: &str) -> Result<Job> {
        let body: Option<String> = db
            .query_row("SELECT body FROM jobs WHERE id=?1", [id], |r| r.get(0))
            .optional()?;
        self.owned(serde_json::from_str(&body.ok_or_else(|| {
            Error::business("job_not_found", "未找到该任务。")
        })?)?)
    }
    pub fn jobs(&self) -> Result<Vec<Job>> {
        self.read_jobs(&self.lock()?.connection)
    }

    /// Validate the complete selection while holding the writer lock, then commit atomically.
    pub fn archive_jobs(&self, ids: &[String], archived: bool) -> Result<usize> {
        if ids.is_empty()
            || ids.len() > 50
            || ids
                .iter()
                .any(|id| id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()))
            || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len()
        {
            return Err(Error::business(
                "invalid_batch",
                "每批请选择 1 至 50 个不同任务。",
            ));
        }
        let data = self.lock()?;
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let secrets = self.secret_map(&data)?;
        let mut jobs = Vec::with_capacity(ids.len());
        for id in ids {
            let mut job = self.read_job(&data.connection, id)?;
            if automation::ownership::lifecycle_locked(&data.connection, &job)? {
                return Err(Error::business(
                    "archive_locked",
                    "请先结束原自动批次，再归档或恢复任务。",
                ));
            }
            if !archived && job.archived && self.superseded_manual_archive(&tx, &job)? {
                return Err(Error::business(
                    "archive_locked",
                    "该片源已有新任务，请在任务工作台处理新任务。",
                ));
            }
            if job.state.busy()
                || (archived
                    && job.state != JobState::Done
                    && (secrets.contains_key(&format!("upload_{id}"))
                        || !job.youtube_id.is_empty()))
            {
                return Err(Error::business(
                    "archive_locked",
                    "请先暂停任务并核对上传结果，再归档。",
                ));
            }
            job.archived = archived;
            jobs.push(job);
        }
        for job in jobs {
            tx.execute(
                "UPDATE jobs SET body=?1 WHERE id=?2",
                params![serde_json::to_string(&job)?, job.id],
            )?;
        }
        tx.commit()?;
        Ok(ids.len())
    }
    pub fn get(&self, id: &str) -> Result<Job> {
        self.read_job(&self.lock()?.connection, id)
    }

    pub fn add(&self, job: Job) -> Result<Job> {
        self.add_checked(job, None, false, None)
    }

    pub(in crate::publisher) fn add_youtube_resource(
        &self,
        job: Job,
        genre: super::resource_library::ResourceGenre,
    ) -> Result<Job> {
        self.add_checked(job, None, false, Some(genre))
    }

    pub(in crate::publisher) fn add_local_video(
        &self,
        job: Job,
        directory: Option<&str>,
    ) -> Result<Job> {
        self.add_checked(job, directory, true, None)
    }

    // Manual YouTube re-creation may replace an obsolete local claim, but an
    // automatic claim or any known/uncertain remote upload is still authoritative.
    fn unpublished_manual_claim(db: &Connection, id: &str) -> Result<bool> {
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM resource_claims WHERE job_id=?1 AND batch_id='')
                 AND NOT EXISTS(SELECT 1 FROM upload_ledger WHERE job_id=?1)
                 AND NOT EXISTS(SELECT 1 FROM retained_uploads WHERE job_id=?1)",
            [id],
            |row| row.get(0),
        )?)
    }

    fn superseded_manual_archive(&self, db: &Connection, job: &Job) -> Result<bool> {
        if !self
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
            || !job.archived
            || job.automation_member.is_some()
            || !job.youtube_id.is_empty()
        {
            return Ok(false);
        }
        let Ok(source) = super::video_id(&job.source_url) else {
            return Ok(false);
        };
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM resource_claims
                      WHERE source_id=?1 AND theater=?2 AND job_id<>?3 AND batch_id='')
                 AND NOT EXISTS(SELECT 1 FROM upload_ledger WHERE job_id=?3)
                 AND NOT EXISTS(SELECT 1 FROM retained_uploads WHERE job_id=?3)",
            params![source, job.theater.as_str(), job.id],
            |row| row.get(0),
        )?)
    }

    fn add_checked(
        &self,
        job: Job,
        directory: Option<&str>,
        require_video: bool,
        youtube_genre: Option<super::resource_library::ResourceGenre>,
    ) -> Result<Job> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let (job, created) = self.insert_job(&tx, job, directory, require_video, youtube_genre)?;
        tx.commit()?;
        drop(data);
        if created {
            self.seed_publication(job, false)
        } else {
            Ok(job)
        }
    }

    // The caller owns the transaction so a direct publication can reserve the
    // source, freeze its draft and enqueue the new job in one commit.
    fn insert_job(
        &self,
        tx: &Connection,
        mut job: Job,
        directory: Option<&str>,
        require_video: bool,
        youtube_genre: Option<super::resource_library::ResourceGenre>,
    ) -> Result<(Job, bool)> {
        if let Some(dir) = directory
            && self.read_settings(tx)?.local_video_dir != dir
        {
            return Err(Error::business(
                "candidate_changed",
                "导入目录已更换，请重新选择视频。",
            ));
        }
        if require_video && !Path::new(&job.video_path).is_file() {
            return Err(Error::business(
                "local_video_missing",
                "视频在导入期间已不可用，请刷新后重试。",
            ));
        }
        if self
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            let settings = self.read_settings(tx)?;
            let theater = settings.bound_theater()?;
            if job
                .resource
                .as_ref()
                .is_some_and(|source| source.theater != theater)
            {
                return Err(Error::business(
                    "resource_scope",
                    "资源剧场与绑定频道不符，请重新选择。",
                ));
            }
            job.theater = theater;
            if job.resource.is_some() {
                super::automation::validate_bound_target(
                    &settings,
                    &job.google_account_id,
                    &job.channel_id,
                )?;
                job.audience = super::automation::bound_audience(&settings, &job.channel_id)
                    .unwrap_or(super::Audience::General);
            } else {
                job.google_account_id = settings.selected_google_account;
                job.channel_id = settings.selected_channel;
            }
        }
        let source_id = super::video_id(&job.source_url).ok();
        let mut obsolete_claim = None;
        if let Some(source) = &source_id {
            let claim: Option<Option<String>> = tx
                .query_row(
                    "SELECT job_id FROM resource_claims WHERE source_id=?1 AND theater=?2",
                    [source.as_str(), job.theater.as_str()],
                    |r| r.get(0),
                )
                .optional()?;
            match claim {
                Some(Some(id)) => {
                    let deleted = deletion::is_deleted(tx, &id)?;
                    let previous = if deleted {
                        None
                    } else {
                        Some(self.read_job(tx, &id)?)
                    };
                    let obsolete = deleted
                        || previous.as_ref().is_some_and(|previous| {
                            previous.archived
                                && previous.youtube_id.is_empty()
                                && !previous.state.busy()
                        });
                    if youtube_genre.is_some()
                        && obsolete
                        && Self::unpublished_manual_claim(tx, &id)?
                    {
                        obsolete_claim = Some(id);
                    } else if let Some(previous) = previous {
                        return Ok((previous, false));
                    } else {
                        return Err(Error::business(
                            "source_deleted",
                            "该来源的任务已删除，发布与防重记录继续保留。",
                        ));
                    }
                }
                Some(None) => {
                    return Err(Error::business(
                        "resource_reserved",
                        "该资源已由自动批次预留，请查看原批次。",
                    ));
                }
                None => {}
            }
        }
        let source = if job.source_url.is_empty() {
            &job.video_path
        } else {
            &job.source_url
        };
        if !source.is_empty()
            && let Some(existing) = self.read_jobs(tx)?.into_iter().find(|j| {
                obsolete_claim.as_deref() != Some(j.id.as_str())
                    && j.theater == job.theater
                    && (j.source_url == *source
                        || j.video_path == *source
                        || source_id.as_ref().is_some_and(|id| {
                            super::video_id(&j.source_url).is_ok_and(|existing| &existing == id)
                        }))
            })
        {
            return Ok((existing, false));
        }
        job.id = new_id();
        job.created = now();
        if let Some(owner) = &self.owner {
            job.owner_id = Some(owner.account_id.clone());
            job.product_id = Some(owner.product_id.clone());
        }

        tx.execute(
            "INSERT INTO jobs VALUES(?1,?2)",
            params![job.id, serde_json::to_string(&job)?],
        )?;
        if let Some(source) = source_id {
            if let Some(previous) = obsolete_claim {
                tx.execute(
                    "UPDATE resource_claims SET job_id=?3 WHERE theater=?1 AND source_id=?2 AND job_id=?4",
                    params![job.theater.as_str(), source, job.id, previous],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO resource_claims(theater,source_id,batch_id,member_id,job_id) VALUES(?1,?2,'','',?3)",
                    params![job.theater.as_str(), source, job.id],
                )?;
            }
        }
        if let Some(genre) = youtube_genre {
            job.publication = Some(
                self.freeze_youtube_resource_publication(tx, &job, genre)?
                    .binding(),
            );
        }
        Ok((job, true))
    }

    pub fn update(&self, id: &str, change: impl FnOnce(&mut Job) -> Result<()>) -> Result<Job> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let (job, stage_events) = self.update_job_tx(&tx, id, change)?;
        tx.commit()?;
        drop(data);
        for event in stage_events {
            crate::diagnostic_events::emit(event);
        }
        Ok(job)
    }

    fn update_job_tx(
        &self,
        tx: &Connection,
        id: &str,
        change: impl FnOnce(&mut Job) -> Result<()>,
    ) -> Result<(Job, Vec<crate::diagnostic_events::Event>)> {
        let mut job = self.read_job(tx, id)?;
        let before = job.clone();
        let identity = (job.id.clone(), job.owner_id.clone(), job.product_id.clone());
        let previous = (job.state, job.stage);
        change(&mut job)?;
        if (job.id.clone(), job.owner_id.clone(), job.product_id.clone()) != identity {
            return Err(Error::business(
                "job_owner_immutable",
                "任务不能更换身份或所属业务账号。",
            ));
        }
        // Upload transitions are driven by Google checkpoints, outside the AI step
        // loop. Never carry its deadline into an upload or restart a timer on progress.
        if job.stage != before.stage
            && matches!(
                job.stage,
                Stage::Creating
                    | Stage::Uploading
                    | Stage::Uploaded
                    | Stage::Thumbnail
                    | Stage::Processing
                    | Stage::Publishing
                    | Stage::Complete
            )
        {
            job.stage_started_at = now();
            job.stage_timeout = 0;
        }
        if (job.state, job.stage) != previous {
            job.history.push(HistoryEntry {
                at: now(),
                state: job.state,
                stage: job.stage,
                message: job.message.chars().take(300).collect(),
            });
        }
        if job.history.len() > 80 {
            job.history.drain(..job.history.len() - 80);
        }
        publication::guard_draft_replacement(tx, before.publication.as_ref(), &job)?;
        automation::checkpoint_resource_cover(tx, &before, &job)?;
        self.checkpoint_batch_paid(tx, &job, None)?;
        let stage_events = process::observe(tx, &before, &job)?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, id],
        )?;
        Ok((job, stage_events))
    }

    pub fn edit(&self, id: &str, mut edit: JobEdit) -> Result<Job> {
        let data = self.lock()?;
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let mut job = self.read_job(&data.connection, id)?;
        automation::ownership::require_manual(&data.connection, &job)?;
        let initial_binding = job.publication.clone();
        if let Some(required) = edit.publication_required {
            if !job.source_url.is_empty() || job.resource.is_some() || job.demo || required {
                return Err(Error::business(
                    "publication_mode",
                    "仅本地任务可切换为手动文案，频道模式请使用应用频道文案配置。",
                ));
            }
            job.publication_required = false;
            job.publication = None;
            job.reviewed = false;
        }
        if job.resource.is_some()
            && (edit
                .channel_id
                .as_ref()
                .is_some_and(|channel| channel != &job.channel_id)
                || edit
                    .google_account_id
                    .as_ref()
                    .is_some_and(|account| account != &job.google_account_id))
        {
            return Err(Error::business(
                "resource_target_locked",
                "资源任务已绑定原授权账号与频道，请在自动配置中调整后续任务。",
            ));
        }
        if job.archived
            || job.state.busy()
            || !job.youtube_id.is_empty()
            || self
                .read_secret::<serde_json::Value>(&data, &format!("upload_{id}"))?
                .is_some()
        {
            return Err(Error::business(
                "job_locked",
                "任务正在处理或已绑定上传会话，请先暂停或核对上传记录。",
            ));
        }
        if let Some(audience) = edit.audience
            && job.audience != audience
            && self
                .owner()
                .is_some_and(super::platform_account::valid_youtube_owner)
        {
            if job.audience != super::Audience::Unknown {
                return Err(Error::business(
                    "audience_locked",
                    "任务已固定儿童内容设置。",
                ));
            }
            let only_audience = JobEdit {
                audience: Some(audience),
                ..Default::default()
            };
            if edit != only_audience {
                return Err(Error::business(
                    "audience_confirmation_required",
                    "请单独确认采用当前绑定频道的儿童内容设置。",
                ));
            }
            let settings = self.read_settings(&data.connection)?;
            super::automation::validate_bound_target(
                &settings,
                &job.google_account_id,
                &job.channel_id,
            )?;
            if super::automation::bound_audience(&settings, &job.channel_id)? != audience {
                return Err(Error::business(
                    "audience_changed",
                    "频道的儿童内容设置已变化，请刷新后重新确认。",
                ));
            }
        }
        let material_changed = edit
            .material_mode
            .is_some_and(|mode| job.material_mode != Some(mode));
        if material_changed {
            if self
                .owner()
                .is_some_and(super::platform_account::valid_youtube_owner)
                && edit.material_mode != Some(super::MaterialMode::AiRegenerate)
            {
                return Err(Error::business(
                    "material_mode",
                    "当前工作区统一使用 AI 重制素材。",
                ));
            }
            if job.resource.is_none() && job.source_url.is_empty() {
                return Err(Error::business(
                    "material_mode",
                    "请在带有原视频资料的资源任务中选择素材模式。",
                ));
            }
            if let Some(binding) = &job.publication {
                let body: Option<String> = data
                    .connection
                    .query_row(
                        "SELECT body FROM publication_requests WHERE draft_id=?1",
                        [&binding.draft_id],
                        |row| row.get(0),
                    )
                    .optional()?;
                if body
                    .map(|body| {
                        serde_json::from_str::<super::publication::PublicationRequest>(&body)
                    })
                    .transpose()?
                    .is_some_and(|request| request.pending())
                {
                    return Err(Error::business(
                        "ai_request_pending",
                        "文字原请求尚未核对，请先按原编号继续。",
                    ));
                }
                let body: String = data.connection.query_row(
                    "SELECT body FROM publication_drafts WHERE id=?1",
                    [&binding.draft_id],
                    |row| row.get(0),
                )?;
                let draft: super::publication::PublicationDraft = serde_json::from_str(&body)?;
                if draft.cover_request.is_some_and(|request| {
                    matches!(
                        request.state,
                        super::RequestState::Pending | super::RequestState::Received
                    )
                }) {
                    return Err(Error::business(
                        "ai_request_pending",
                        "海报原请求尚未核对，请先按原编号继续。",
                    ));
                }
            }
            job.material_mode = edit.material_mode;
            job.text_policy = Some(super::ResourceTextPolicy::MaterialModesV1);
            job.publication = None;
            job.cleanup_approval = None;
            job.reviewed = false;
            job.clear_source_poster_failure("已切换素材模式，请按当前方式准备并核对文案。");
        }
        let mode_changed = !material_changed
            && edit
                .source_mode
                .is_some_and(|mode| job.source_mode.unwrap_or_default() != mode);
        let keywords_changed = edit
            .source_tags
            .as_ref()
            .is_some_and(|tags| *tags != job.source_tags);
        if job.text_policy.is_some() && mode_changed {
            return Err(Error::business(
                "source_mode",
                "统一文字清理任务无需切换历史处理方式。",
            ));
        }
        if let Some(mode) = edit.source_mode.filter(|_| !material_changed) {
            if job.resource.is_none() && job.material_mode.is_none() {
                return Err(Error::business(
                    "source_mode",
                    "原视频资料模式适用于资源库任务。",
                ));
            }
            if mode_changed {
                job.source_mode = Some(mode);
                job.publication = None;
                job.reviewed = false;
            }
        }
        if material_changed {
            job.source_mode = match job.material_mode {
                Some(super::MaterialMode::ReuseSource) => {
                    Some(super::SourceMode::SourceWithChannel)
                }
                _ => None,
            };
        }
        if let Some(tags) = &edit.source_tags {
            super::source_metadata::validate_keywords(tags, &job.source_url)?;
            job.source_tags = tags.clone();
            if keywords_changed {
                job.reviewed = false;
            }
        }
        for text in [
            &edit.title,
            &edit.description,
            &edit.facts,
            &edit.cover_prompt,
            &edit.channel_id,
            &edit.google_account_id,
        ]
        .into_iter()
        .flatten()
        {
            if text.chars().count() > 20000 {
                return Err(Error::business("invalid_job", "输入内容过长或格式无效。"));
            }
        }
        if let Some(channel) = edit.channel_id {
            let settings = self.read_settings(&data.connection)?;
            if self
                .owner()
                .is_some_and(super::platform_account::valid_youtube_owner)
            {
                if job.channel_id.is_empty()
                    && !channel.is_empty()
                    && job.resource.is_none()
                    && job.source_url.is_empty()
                {
                    let bound = super::google_pool::active_bound_channel(&settings)?;
                    if channel != bound.id
                        || (!job.google_account_id.is_empty()
                            && job.google_account_id != bound.account_id)
                        || edit
                            .google_account_id
                            .as_ref()
                            .is_some_and(|account| account != &bound.account_id)
                    {
                        return Err(Error::business(
                            "resource_target_locked",
                            "请选择当前工作区唯一绑定的频道。",
                        ));
                    }
                    job.google_account_id = bound.account_id.clone();
                    job.channel_id = channel;
                } else if channel != job.channel_id
                    || edit
                        .google_account_id
                        .as_ref()
                        .is_some_and(|account| account != &job.google_account_id)
                {
                    return Err(Error::business(
                        "resource_target_locked",
                        "任务已固定发布账号与频道。",
                    ));
                }
            } else if channel.is_empty() {
                job.channel_id.clear();
                job.google_account_id.clear();
            } else {
                if !settings.channels.iter().any(|c| c.id == channel) {
                    return Err(Error::business(
                        "channel_unavailable",
                        "请从已授权的频道列表选择频道。",
                    ));
                }
                job.google_account_id = super::rules::resolve_account(
                    &settings,
                    &channel,
                    edit.google_account_id.as_deref().unwrap_or(""),
                )?;
                job.channel_id = channel;
            }
        } else if edit.google_account_id.is_some() {
            return Err(Error::business(
                "account_requires_channel",
                "账号必须与目标频道一起选择。",
            ));
        }
        if let (Some(title), Some(binding)) = (&mut edit.title, &job.publication) {
            let draft = publication::read_draft(&data.connection, &binding.draft_id)?;
            *title = if self
                .owner()
                .is_some_and(super::platform_account::valid_youtube_owner)
            {
                super::publication::youtube_materials::edited_title(&draft, title)?
            } else {
                super::publication::title_prefix::apply(
                    title,
                    draft.profile.title_prefix.as_deref(),
                )?
            };
        }
        let copy_changed = keywords_changed
            || edit.title.as_ref().is_some_and(|v| v != &job.title)
            || edit
                .description
                .as_ref()
                .is_some_and(|v| v != &job.description)
            || edit.hashtags.as_ref().is_some_and(|v| v != &job.hashtags);
        if let Some(tags) = edit.hashtags {
            job.hashtags = crate::publisher::publication::normalize_tags(&tags)?;
        }
        if let Some(v) = edit.title {
            job.title = v;
        }
        if let Some(v) = edit.description {
            job.description = v;
        }
        if let Some(v) = edit.facts {
            job.facts = v;
        }
        if let Some(v) = edit.cover_prompt {
            job.cover_prompt = v;
        }
        if let Some(v) = edit.visibility {
            job.visibility = v;
        }
        if let Some(v) = edit.audience {
            job.audience = v;
        }
        if let Some(v) = edit.rights {
            job.rights = v;
        }
        if let Some(v) = edit.reviewed {
            job.reviewed = v;
        }
        if copy_changed || mode_changed || material_changed {
            job.cleanup_approval = None;
            job.reviewed = false;
        }
        if job.original_publication.is_some()
            && (copy_changed
                || mode_changed
                || edit.reviewed == Some(false)
                || job
                    .original_publication
                    .as_ref()
                    .is_some_and(|approval| approval.validate(&job).is_err()))
        {
            job.original_publication = None;
        }
        publication::guard_draft_replacement(&tx, initial_binding.as_ref(), &job)?;
        if copy_changed && !mode_changed {
            publication::bind_manual(
                &tx,
                &mut job,
                self.owner()
                    .is_some_and(super::platform_account::valid_youtube_owner),
            )?;
        }
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, id],
        )?;
        tx.commit()?;
        Ok(job)
    }

    fn read_settings(&self, db: &Connection) -> Result<ServiceSettings> {
        let body: Option<String> = db
            .query_row("SELECT body FROM settings WHERE id=1", [], |r| r.get(0))
            .optional()?;
        let mut settings: ServiceSettings = body
            .map(|b| serde_json::from_str(&b))
            .transpose()?
            .unwrap_or_default();
        if settings.output_dir.is_empty() {
            settings.output_dir = self.default_output.to_string_lossy().into_owned();
        }
        Ok(settings)
    }
    pub(super) fn ai_configuration(
        &self,
    ) -> Result<(ServiceSettings, BTreeMap<String, serde_json::Value>)> {
        let data = self.lock()?;
        Ok((
            self.read_settings(&data.connection)?,
            self.secret_map(&data)?,
        ))
    }

    pub fn settings(&self) -> Result<ServiceSettings> {
        let mut settings = self.read_settings(&self.lock()?.connection)?;
        if let Some(draft) = &mut settings.channel_branding {
            for request in draft
                .requests
                .values_mut()
                .filter(|r| matches!(r.state, RequestState::Pending | RequestState::Received))
            {
                self.fill_ai_header_receipt(&request.key, &mut request.upstream_request_id);
            }
        }
        Ok(settings)
    }
    pub(super) fn initialize_platform_settings(&self, origin: Option<&str>) -> Result<()> {
        let data = self.lock()?;
        let exists: bool =
            data.connection
                .query_row("SELECT EXISTS(SELECT 1 FROM settings)", [], |r| r.get(0))?;
        if !exists {
            let settings = ServiceSettings {
                output_dir: self.default_output.to_string_lossy().into_owned(),
                text_provider: super::TextProvider::Api,
                ai_base_url: origin.map_or_else(String::new, |origin| format!("{origin}/ai/v1")),
                ..ServiceSettings::default()
            };
            data.connection.execute(
                "INSERT INTO settings VALUES(1,?1)",
                [serde_json::to_string(&settings)?],
            )?;
        }
        Ok(())
    }
    pub fn update_settings(
        &self,
        change: impl FnOnce(&mut ServiceSettings) -> Result<()>,
    ) -> Result<ServiceSettings> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut settings = self.read_settings(&tx)?;
        change(&mut settings)?;
        tx.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        tx.commit()?;
        Ok(settings)
    }
    fn secret_map(&self, data: &Data) -> Result<BTreeMap<String, serde_json::Value>> {
        let bytes = data.secrets.read()?;
        if bytes.is_empty() {
            Ok(BTreeMap::new())
        } else {
            upload_recovery::reconcile_secrets(&data.connection, serde_json::from_slice(&bytes)?)
        }
    }
    fn read_secret<T: DeserializeOwned>(&self, data: &Data, key: &str) -> Result<Option<T>> {
        self.secret_map(data)?
            .remove(key)
            .map(serde_json::from_value)
            .transpose()
            .map_err(Into::into)
    }
    pub fn secret<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let data = self.lock()?;
        self.read_secret(&data, key)
    }
    pub fn set_secret<T: Serialize>(&self, key: &str, value: Option<&T>) -> Result<()> {
        let data = self.lock()?;
        // A checkpoint replacement must serialize with the SQL decision using its old value.
        let tx = rusqlite::Transaction::new_unchecked(
            &data.connection,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let mut map = self.secret_map(&data)?;
        if let Some(value) = value {
            map.insert(key.into(), serde_json::to_value(value)?);
        } else {
            map.remove(key);
        }
        data.secrets.write(&serde_json::to_vec(&map)?)?;
        tx.commit()?;
        Ok(())
    }
    pub(super) fn update_services(
        &self,
        key: Option<Option<&str>>,
        change: impl FnOnce(&mut ServiceSettings, Option<&str>) -> Result<()>,
    ) -> Result<ServiceSettings> {
        self.update_service_credentials(|settings, secrets| {
            change(
                settings,
                secrets
                    .get("openai_key")
                    .and_then(serde_json::Value::as_str),
            )?;
            if let Some(key) = key {
                if let Some(key) = key {
                    secrets.insert("openai_key".into(), serde_json::Value::String(key.into()));
                } else {
                    secrets.remove("openai_key");
                }
            }
            Ok(())
        })
    }

    fn require_channel_idle(&self, db: &Connection, check_unfinished: bool) -> Result<()> {
        let unfinished = check_unfinished
            && self
                .read_jobs(db)?
                .iter()
                .any(|j| !j.demo && !j.archived && j.state != JobState::Done);
        let batch: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM automation_batches WHERE json_extract(body,'$.state') NOT IN ('completed','ended'))", [], |row| row.get(0))?;
        if unfinished || batch {
            return Err(Error::business(
                "workspace_busy",
                "请先完成或归档未结束任务，并结束当前自动批次后再设置剧场。",
            ));
        }
        Ok(())
    }

    pub(super) fn update_service_credentials(
        &self,
        change: impl FnOnce(
            &mut ServiceSettings,
            &mut BTreeMap<String, serde_json::Value>,
        ) -> Result<()>,
    ) -> Result<ServiceSettings> {
        let mut data = self.lock()?;
        let old_secrets = data.secrets.read()?;
        let mut secrets = self.secret_map(&data)?;
        let before = secrets.clone();
        let vault = data.secrets.clone();
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut settings = self.read_settings(&tx)?;
        let old_theater = settings.channel_theater.clone();
        let old_audience = settings.channel_audience.clone();
        let youtube = self
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner);
        change(&mut settings, &mut secrets)?;
        if old_theater != settings.channel_theater
            || (youtube && old_audience != settings.channel_audience)
        {
            self.require_channel_idle(&tx, !youtube)?;
        }
        let encoded = serde_json::to_string(&settings)?;
        let credentials_changed = secrets != before;
        tx.execute("INSERT OR REPLACE INTO settings VALUES(1,?1)", [encoded])?;
        if credentials_changed {
            vault.write(&serde_json::to_vec(&secrets)?)?;
        }
        if let Err(error) = tx.commit() {
            if credentials_changed {
                vault.write(&old_secrets)?;
            }
            return Err(error.into());
        }
        Ok(settings)
    }
    pub fn upload_locked(&self, job: &Job) -> Result<bool> {
        Ok(!job.youtube_id.is_empty()
            || self
                .secret::<serde_json::Value>(&format!("upload_{}", job.id))?
                .is_some())
    }
    pub fn folder(&self, id: &str) -> Result<PathBuf> {
        let job = self.get(id)?;
        if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::business("invalid_job", "任务身份无效。"));
        }
        let path = if job.work_dir.is_empty() {
            create_output_child(Path::new(&self.settings()?.output_dir), &[&id[..12]])?
        } else {
            let pinned = PathBuf::from(&job.work_dir);
            // A claimed historical directory remains pinned even after the default changes.
            reject_reparse(&pinned)?;
            fs::create_dir_all(&pinned)?;
            pinned
        };
        if job.work_dir.is_empty() {
            self.update(id, |j| {
                j.work_dir = path.to_string_lossy().into_owned();
                Ok(())
            })?;
        }
        Ok(path)
    }
    pub fn remember_source(&self, channel: &str, source: &str, video: &str) -> Result<()> {
        if channel.is_empty()
            || channel.chars().count() > 80
            || !super::rules::valid_video_id(source)
            || !super::rules::valid_video_id(video)
        {
            return Err(Error::business(
                "invalid_source",
                "来源关联需要明确的频道及视频标识。",
            ));
        }
        self.lock()?.connection.execute(
            "INSERT OR REPLACE INTO published_sources VALUES(?1,?2,?3)",
            params![channel, source, video],
        )?;
        Ok(())
    }
    pub fn published_sources(&self, channel: &str) -> Result<BTreeMap<String, String>> {
        let data = self.lock()?;
        let mut statement = data
            .connection
            .prepare("SELECT source_id,video_id FROM published_sources WHERE channel_id=?1")?;
        Ok(statement
            .query_map([channel], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<std::result::Result<_, _>>()?)
    }
    pub(super) fn enqueue(&self, plan: &[(String, super::Action)]) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        for (id, action) in plan {
            let mut job = self.read_job(&tx, id)?;
            Self::enqueue_job(&tx, &mut job, *action)?;
        }
        tx.commit()?;
        Ok(())
    }
    fn enqueue_job(tx: &Connection, job: &mut Job, action: super::Action) -> Result<()> {
        if job.state != JobState::Queued {
            job.history.push(HistoryEntry {
                at: now(),
                state: JobState::Queued,
                stage: job.stage,
                message: "等待处理".into(),
            });
            if job.history.len() > 80 {
                job.history.drain(..job.history.len() - 80);
            }
        }
        if matches!(
            action,
            super::Action::Upload | super::Action::ResourcePublish
        ) {
            job.publish_enqueue_nonce = Some(new_id());
        }
        job.state = JobState::Queued;
        job.action = Some(action);
        job.message = "等待处理".into();
        if !job.pending_source_recheck() {
            job.error_code.clear();
        }
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, &job.id],
        )?;
        Ok(())
    }
    pub(super) fn import_legacy(
        &self,
        jobs: &[Job],
        settings: &ServiceSettings,
        published: &[(String, String, String)],
        secrets: &BTreeMap<String, serde_json::Value>,
        library: &super::google_applications::LegacyGoogleLibrary,
        reserve: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let current = self.secret_map(&data)?;
        if !self.read_jobs(&data.connection)?.is_empty()
            || (!current.is_empty() && &current != secrets)
            || data.connection.query_row(
                "SELECT EXISTS(SELECT 1 FROM google_applications)",
                [],
                |r| r.get::<_, bool>(0),
            )?
        {
            return Err(Error::business(
                "legacy_target_not_empty",
                "当前工作区已有任务或服务凭据，请先完成核对；不会覆盖现有内容。",
            ));
        }
        reserve()?;
        // A pending reservation survives any interruption between encrypted storage and SQLite.
        if current.is_empty() && !secrets.is_empty() {
            data.secrets.write(&serde_json::to_vec(secrets)?)?;
        }
        let storage = data.secrets.clone();
        let tx = data.connection.transaction()?;
        for job in jobs {
            tx.execute(
                "INSERT INTO jobs VALUES(?1,?2)",
                params![job.id, serde_json::to_string(job)?],
            )?;
        }
        tx.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(settings)?],
        )?;
        for (channel, source, video) in published {
            tx.execute(
                "INSERT INTO published_sources VALUES(?1,?2,?3)",
                params![channel, source, video],
            )?;
        }
        for app in &library.applications {
            let ciphertext = storage.seal(
                app.client.client_secret.as_bytes(),
                &super::google_application_entropy(&app.client.client_id, self.owner()),
            )?;
            tx.execute(
                "INSERT INTO google_applications VALUES(?1,?2,?3,?4,?5)",
                params![
                    app.client.client_id,
                    app.label,
                    ciphertext,
                    app.created_at,
                    app.updated_at
                ],
            )?;
        }
        for (account, id) in &library.bindings {
            tx.execute(
                "INSERT INTO google_account_applications(account_id,client_id) VALUES(?1,?2)",
                params![account, id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }
}

fn validate_schema(db: &Connection, version: u32) -> Result<()> {
    let invalid = || {
        Error::business(
            "workspace_schema_unknown",
            "工作区结构无法识别，原数据没有修改。请保留文件后核对版本。",
        )
    };
    type ColumnDefinition = (&'static str, &'static str, bool, i64);
    let mut expected: Vec<(&str, &[ColumnDefinition])> = vec![
        (
            "jobs",
            &[("id", "TEXT", false, 1), ("body", "TEXT", true, 0)],
        ),
        (
            "settings",
            &[("id", "INTEGER", false, 1), ("body", "TEXT", true, 0)],
        ),
        (
            "published_sources",
            &[
                ("channel_id", "TEXT", true, 1),
                ("source_id", "TEXT", true, 2),
                ("video_id", "TEXT", true, 0),
            ],
        ),
        (
            "workspace_owner",
            &[("id", "INTEGER", false, 1), ("body", "TEXT", true, 0)],
        ),
        (
            "google_applications",
            &[
                ("client_id", "TEXT", true, 1),
                ("label", "TEXT", true, 0),
                ("encrypted_secret", "BLOB", true, 0),
                ("created_at", "REAL", true, 0),
                ("updated_at", "REAL", true, 0),
            ],
        ),
        (
            "google_account_applications",
            if version >= 4 {
                &[
                    ("account_id", "TEXT", true, 1),
                    ("client_id", "TEXT", true, 0),
                    ("credential_key", "TEXT", true, 0),
                ]
            } else {
                &[
                    ("account_id", "TEXT", true, 1),
                    ("client_id", "TEXT", true, 0),
                ]
            },
        ),
    ];
    if version >= 5 {
        expected.extend([
            (
                "automation_settings",
                &[("id", "INTEGER", false, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "automation_batches",
                &[("id", "TEXT", false, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "resource_claims",
                if version >= 23 {
                    &[
                        ("theater", "TEXT", true, 1),
                        ("source_id", "TEXT", true, 2),
                        ("batch_id", "TEXT", true, 0),
                        ("member_id", "TEXT", true, 0),
                        ("job_id", "TEXT", false, 0),
                    ][..]
                } else {
                    &[
                        ("source_id", "TEXT", true, 1),
                        ("batch_id", "TEXT", true, 0),
                        ("member_id", "TEXT", true, 0),
                        ("job_id", "TEXT", false, 0),
                    ][..]
                },
            ),
            (
                "upload_ledger",
                &[
                    ("video_id", "TEXT", true, 1),
                    ("job_id", "TEXT", true, 0),
                    ("channel_id", "TEXT", true, 0),
                    ("day", "TEXT", false, 0),
                    ("uploaded_at", "REAL", false, 0),
                ][..],
            ),
            (
                "automation_baselines",
                &[
                    ("channel_id", "TEXT", true, 1),
                    ("day", "TEXT", true, 2),
                    ("count", "INTEGER", true, 0),
                ][..],
            ),
            (
                "automation_cursors",
                if version >= 20 {
                    &[
                        ("channel_id", "TEXT", true, 1),
                        ("position", "INTEGER", true, 0),
                        ("selection_position", "INTEGER", false, 0),
                        ("selection_percent", "INTEGER", false, 0),
                    ][..]
                } else {
                    &[
                        ("channel_id", "TEXT", true, 1),
                        ("position", "INTEGER", true, 0),
                    ][..]
                },
            ),
        ]);
    }
    if version >= 6 {
        expected.extend([
            (
                "job_process",
                &[("id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "generated_media",
                &[("job_id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
        ]);
    }
    if version >= 7 {
        expected.extend([
            (
                "publication_profiles",
                &[
                    ("scope", "TEXT", true, 1),
                    ("revision", "INTEGER", true, 0),
                    ("body", "TEXT", true, 0),
                ][..],
            ),
            (
                "publication_drafts",
                &[
                    ("id", "TEXT", true, 1),
                    ("fingerprint", "TEXT", true, 0),
                    ("revision", "INTEGER", true, 0),
                    ("body", "TEXT", true, 0),
                    ("source_id", "TEXT", true, 0),
                    ("channel_id", "TEXT", true, 0),
                ][..],
            ),
            (
                "publication_requests",
                &[("draft_id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
        ]);
    }
    if version >= 9 {
        expected.extend([
            (
                "local_video_candidates",
                &[("id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "deleted_jobs",
                &[("id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "generated_files",
                &[
                    ("job_id", "TEXT", true, 1),
                    ("path", "TEXT", true, 2),
                    ("body", "TEXT", true, 0),
                ][..],
            ),
        ]);
    }
    if version >= 11 {
        expected.extend([
            (
                "publisher_billing_requests",
                &[("request_id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "publisher_billing_state",
                &[("id", "INTEGER", false, 1), ("body", "TEXT", true, 0)][..],
            ),
            (
                "publisher_legacy_ai_requests",
                &[("request_id", "TEXT", true, 1)][..],
            ),
        ]);
    }
    if version >= 14 {
        expected.push((
            "channel_profile_drafts",
            &[("scope", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
        ));
    }
    if version >= 15 {
        expected.extend([
            (
                "publication_legacy_profiles",
                &[
                    ("scope", "TEXT", true, 1),
                    ("revision", "INTEGER", true, 0),
                    ("body", "TEXT", true, 0),
                ][..],
            ),
            (
                "publication_conversions",
                &[("job_id", "TEXT", true, 1), ("body", "TEXT", true, 0)][..],
            ),
        ]);
    }
    if version >= 17 {
        expected.push((
            "publication_material_profile_history",
            &[
                ("scope", "TEXT", true, 1),
                ("revision", "INTEGER", true, 2),
                ("body", "TEXT", true, 0),
            ][..],
        ));
    }
    if version >= 22 {
        expected.push((
            "retained_uploads",
            &[
                ("job_id", "TEXT", true, 1),
                ("google_account_id", "TEXT", true, 0),
                ("channel_id", "TEXT", true, 0),
                ("video_id", "TEXT", true, 0),
                ("retained_at", "REAL", true, 0),
                ("evidence", "BLOB", true, 0),
                ("baseline_acknowledged", "INTEGER", true, 0),
            ][..],
        ));
    }
    if version >= 24 {
        expected.extend([
            (
                "download_staging",
                &[
                    ("job_id", "TEXT", true, 1),
                    ("source", "TEXT", true, 0),
                    ("folder", "TEXT", true, 0),
                ][..],
            ),
            (
                "retired_cover_receipts",
                &[
                    ("request_key", "TEXT", true, 1),
                    ("retired_at", "REAL", true, 0),
                    ("body", "TEXT", true, 0),
                ][..],
            ),
        ]);
    }
    let mut query =
        db.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'")?;
    let objects = query
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if objects.is_empty() {
        return if version == 0 { Ok(()) } else { Err(invalid()) };
    }
    if !["jobs", "settings"]
        .iter()
        .all(|name| objects.iter().any(|o| o.0 == *name))
        || version >= 1
            && objects.len()
                != if version >= 24 {
                    30
                } else if version >= 22 {
                    28
                } else if version >= 17 {
                    27
                } else if version >= 15 {
                    26
                } else if version >= 14 {
                    24
                } else if version >= 11 {
                    23
                } else if version >= 9 {
                    20
                } else if version >= 7 {
                    17
                } else if version >= 6 {
                    14
                } else if version >= 5 {
                    12
                } else if version >= 3 {
                    6
                } else {
                    4
                }
    {
        return Err(invalid());
    }
    for (name, kind) in objects {
        let Some((_, columns)) = expected.iter().find(|(table, _)| *table == name) else {
            return Err(invalid());
        };
        if kind != "table" {
            return Err(invalid());
        }
        let mut query =
            db.prepare("SELECT name,type,\"notnull\",pk FROM pragma_table_info(?1) ORDER BY cid")?;
        let actual = query
            .query_map([name], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        if actual.len() != columns.len()
            || actual.iter().zip(*columns).any(|(a, b)| {
                a.0 != b.0 || !a.1.eq_ignore_ascii_case(b.1) || a.2 != b.2 || a.3 != b.3
            })
        {
            return Err(invalid());
        }
    }
    if version >= 3 {
        let strict: u32 = db.query_row("SELECT count(*) FROM pragma_table_list WHERE name IN ('google_applications','google_account_applications') AND strict=1", [], |r|r.get(0))?;
        let fk: u32 = db.query_row("SELECT count(*) FROM pragma_foreign_key_list('google_account_applications') WHERE \"table\"='google_applications' AND \"from\"='client_id' AND \"to\"='client_id'",[],|r|r.get(0))?;
        if strict != 2 || fk != 1 {
            return Err(invalid());
        }
        let invalid_rows: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)",
            [],
            |r| r.get(0),
        )?;
        if invalid_rows {
            return Err(invalid());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
