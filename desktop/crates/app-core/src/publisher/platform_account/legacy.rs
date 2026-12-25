use super::*;
use crate::publisher::{Job, JobState, ServiceSettings};
use rusqlite::{Connection, OpenFlags, OptionalExtension};

#[derive(Serialize)]
pub struct ClaimResult {
    pub imported: usize,
    pub already_claimed: bool,
}

impl DesktopAccount {
    pub fn claim_legacy(
        &self,
        store: &Workspace,
        confirmed: bool,
        legacy_vault: &dyn SecretStorage,
        legacy_output: &Path,
    ) -> Result<ClaimResult> {
        self.claim_legacy_from(store, confirmed, legacy_vault, legacy_output, &self.root)
    }

    pub fn claim_legacy_from(
        &self,
        store: &Workspace,
        confirmed: bool,
        legacy_vault: &dyn SecretStorage,
        legacy_output: &Path,
        source_root: &Path,
    ) -> Result<ClaimResult> {
        if !confirmed {
            return Err(Error::business(
                "legacy_confirmation_required",
                "请本人确认将原有任务、Google 授权和服务配置归入当前账号。",
            ));
        }
        let mut state = self.lock()?;
        let record = Self::session(&state)?;
        let profile = Self::profile(record);
        let owner = Owner {
            origin: record.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: record.snapshot.account.id.clone(),
        };
        if store.root() != self.root.join("profiles").join(&profile).canonicalize()?
            || store.owner() != Some(&owner)
        {
            return Err(Error::business(
                "legacy_owner_mismatch",
                "历史数据只能认领到当前账号的工作区。",
            ));
        }
        let prior = state.preferences.legacy_claim.as_ref();
        if prior.is_some_and(|c| c.profile != profile) {
            return Err(Error::business(
                "legacy_already_owned",
                "历史工作区已经归属于另一个账号。",
            ));
        }
        check_source_path(source_root)?;
        let source_root = source_root.canonicalize()?;
        let source_identity = source_root.to_string_lossy().into_owned();
        if prior.is_some_and(|c| {
            c.source.as_deref().unwrap_or("") != source_identity
                && (c.source.is_some() || source_root != self.root)
        }) {
            return Err(Error::business(
                "legacy_source_changed",
                "认领来源与已保留记录不同，请选择原工作区继续。",
            ));
        }
        if prior.is_some_and(|c| c.state == "done") {
            return Ok(ClaimResult {
                imported: store.jobs()?.len(),
                already_claimed: true,
            });
        }
        let source = source_root.join("workspace.sqlite3");
        check_source_path(&source)?;
        check_source_path(&source_root.join("workspace.sqlite3-wal"))?;
        check_source_path(&source_root.join("workspace.sqlite3-shm"))?;
        if !source.is_file() {
            return Err(Error::business(
                "legacy_missing",
                "没有可认领的历史工作区。",
            ));
        }
        let original = Connection::open_with_flags(&source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        // Backup includes committed WAL changes and gives a stable snapshot without modifying the source.
        let mut copy = Connection::open_in_memory()?;
        {
            let backup = rusqlite::backup::Backup::new(&original, &mut copy)?;
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
            loop {
                if backup.step(64)? == rusqlite::backup::StepResult::Done {
                    break;
                }
                if std::time::Instant::now() >= deadline {
                    return Err(Error::business(
                        "legacy_busy",
                        "历史工作区仍被占用或持续变化，未认领。请停止使用历史工作区后重试。",
                    ));
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }
        let owner_table:bool=copy.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workspace_owner')",[],|r|r.get(0))?;
        let source_owner: Option<Owner> = if owner_table {
            let encoded: Option<String> = copy
                .query_row("SELECT body FROM workspace_owner WHERE id=1", [], |r| {
                    r.get(0)
                })
                .optional()?;
            encoded.map(|v| serde_json::from_str(&v)).transpose()?
        } else {
            None
        };
        if source_owner.as_ref().is_some_and(|v| v != &owner) {
            return Err(Error::business(
                "legacy_owner_mismatch",
                "历史工作区已绑定其他业务账号。",
            ));
        }
        let google = super::super::google_applications::LegacyGoogleLibrary::snapshot(&copy)?;
        let mut query = copy.prepare("SELECT body FROM jobs ORDER BY rowid")?;
        let raw_jobs = query
            .query_map([], |r| r.get::<_, String>(0))?
            .map(|row| Ok(serde_json::from_str::<Value>(&row?)?))
            .collect::<Result<Vec<_>>>()?;
        let raw_settings: Value = copy
            .query_row("SELECT body FROM settings WHERE id=1", [], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_else(|| json!({}));
        if !raw_settings.is_object() {
            return Err(Error::business(
                "legacy_invalid",
                "历史工作区格式无效，原数据没有修改。",
            ));
        }
        let published: Vec<(String, String, String)> = copy
            .prepare("SELECT channel_id,source_id,video_id FROM published_sources")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<std::result::Result<_, _>>()?;
        let mut jobs = Vec::new();
        for value in &raw_jobs {
            let mut job: Job = serde_json::from_value(value.clone())?;
            if job.id.len() != 32
                || !job
                    .id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                || job
                    .owner_id
                    .as_ref()
                    .is_some_and(|o| o != &owner.account_id)
                || job.product_id.as_ref().is_some_and(|o| o != PRODUCT)
            {
                return Err(Error::business(
                    "legacy_invalid",
                    "历史任务的账号归属或格式无效，原数据没有修改。",
                ));
            }
            job.owner_id = Some(owner.account_id.clone());
            job.product_id = Some(PRODUCT.into());
            jobs.push(job);
        }
        let secret_path = source_root.join("secure").join("credentials.dpapi");
        check_source_path(&secret_path)?;
        let encrypted = match fs::read(secret_path) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.into()),
        };
        let mut fingerprint_body = vec![json!(raw_jobs), raw_settings.clone(), json!(published)];
        google.append_fingerprint(&mut fingerprint_body);
        let mut canonical = python_json(&json!(fingerprint_body), false).into_bytes();
        canonical.extend(&encrypted);
        let fingerprint = digest(&canonical);
        if prior.is_some_and(|c| c.fingerprint != fingerprint) {
            return Err(Error::business(
                "legacy_changed",
                "历史数据在认领过程中发生变化，请核对后继续；原记录保留。",
            ));
        }
        if store.settings()?.legacy_claim_fingerprint == fingerprint {
            let mut next = state.preferences.clone();
            next.legacy_claim = Some(LegacyClaim {
                profile,
                state: "done".into(),
                fingerprint,
                source: Some(source_identity),
            });
            self.save_preferences(&next)?;
            state.preferences = next;
            return Ok(ClaimResult {
                imported: store.jobs()?.len(),
                already_claimed: true,
            });
        }
        // A separate retained snapshot precedes any credential publication. Its files are
        // created in a new owned directory, never overwriting an earlier backup or source.
        let backup = tempfile::Builder::new()
            .prefix("legacy-backup-")
            .tempdir_in(store.root())?;
        copy.backup(
            rusqlite::MAIN_DB,
            backup.path().join("workspace.sqlite3"),
            None::<fn(rusqlite::backup::Progress)>,
        )?;
        if !encrypted.is_empty() {
            fs::create_dir(backup.path().join("secure"))?;
            fs::write(backup.path().join("secure/credentials.dpapi"), &encrypted)?;
        }
        fs::write(backup.path().join("fingerprint.sha256"), &fingerprint)?;
        let _backup_directory = backup.keep();
        let plaintext = if encrypted.is_empty() {
            legacy_vault.read()?
        } else {
            legacy_vault.unseal(&encrypted, b"VideoPublisher.PersonalLocalAI.v1")?
        };
        let secrets: std::collections::BTreeMap<String, Value> = if plaintext.is_empty() {
            Default::default()
        } else {
            serde_json::from_slice(&plaintext)?
        };
        let mut settings: ServiceSettings = serde_json::from_value(raw_settings)?;
        let library = google.decrypt(
            legacy_vault,
            source_owner.as_ref(),
            &settings.google_accounts,
        )?;
        if settings.output_dir.is_empty() {
            settings.output_dir = legacy_output.to_string_lossy().into_owned();
        }
        settings.google_status_sync = false;
        settings.legacy_claim_fingerprint = fingerprint.clone();
        for job in &mut jobs {
            if job.work_dir.is_empty() {
                job.work_dir = Path::new(&settings.output_dir)
                    .join(&job.id[..12])
                    .to_string_lossy()
                    .into_owned();
            }
            if job.state.busy() {
                job.state = JobState::Paused;
                job.message = "历史任务已认领，请核对后继续。".into();
            }
        }
        let mut next = state.preferences.clone();
        next.legacy_claim = Some(LegacyClaim {
            profile: profile.clone(),
            state: "pending".into(),
            fingerprint: fingerprint.clone(),
            source: Some(source_identity.clone()),
        });
        store.import_legacy(&jobs, &settings, &published, &secrets, &library, || {
            self.save_preferences(&next)?;
            state.preferences = next.clone();
            Ok(())
        })?;
        next.legacy_claim = Some(LegacyClaim {
            profile,
            state: "done".into(),
            fingerprint,
            source: Some(source_identity),
        });
        self.save_preferences(&next)?;
        state.preferences = next;
        Ok(ClaimResult {
            imported: jobs.len(),
            already_claimed: false,
        })
    }
}

pub(super) fn check_source_path(path: &Path) -> Result<()> {
    for ancestor in path.ancestors() {
        let metadata = match fs::symlink_metadata(ancestor) {
            Ok(value) => value,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        #[cfg(windows)]
        let redirected = {
            use std::os::windows::fs::MetadataExt;
            metadata.file_attributes() & 0x400 != 0
        };
        #[cfg(not(windows))]
        let redirected = metadata.file_type().is_symlink();
        if redirected {
            return Err(Error::business(
                "legacy_path_redirected",
                "历史工作区路径包含重定向，未读取或认领。",
            ));
        }
    }
    Ok(())
}
