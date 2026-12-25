use super::*;
use crate::publisher::WorkspaceSecrets;

pub(super) fn adopt_production_resource_profile(preferences: &mut Preferences) {
    // The operator-approved promotion changes this exact origin's contract.
    // Pin it before any live request; never infer an environment from an error
    // or relax validation for WSL, custom origins, or unknown future profiles.
    if preferences.origin == DEFAULT_ORIGIN && preferences.resource_profile == "staging" {
        preferences.resource_profile = "production".into();
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RelocatedSession {
    from_origin: String,
    from_profile: String,
}

pub(super) fn recover_preferences(
    preferences: &mut Preferences,
    record: &SessionRecord,
) -> Result<()> {
    let Some(migration) = &record.relocation else {
        return Ok(());
    };
    if !relocation_pair(&migration.from_origin, &record.origin) {
        return Err(Error::business(
            "platform_relocation_invalid",
            "平台迁移记录无法识别，原资料保留。",
        ));
    }
    let mut source = record.clone();
    source.origin = migration.from_origin.clone();
    if migration.from_profile != DesktopAccount::profile(&source) {
        return Err(Error::business(
            "platform_relocation_invalid",
            "平台迁移的原账号身份无效，原资料保留。",
        ));
    }
    if preferences.origin != record.origin && preferences.origin != migration.from_origin {
        return Err(Error::business(
            "platform_relocation_conflict",
            "平台偏好与已迁移会话不一致，请保留资料后核对。",
        ));
    }
    preferences.origin = record.origin.clone();
    if let Some(claim) = &mut preferences.legacy_claim
        && claim.profile == migration.from_profile
    {
        claim.profile = DesktopAccount::profile(record);
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformRelocationResult {
    pub source_origin: String,
    pub target_origin: String,
    pub tasks: usize,
    pub already_relocated: bool,
}

impl DesktopAccount {
    fn backup_relocation_session(&self, previous: &SessionRecord) -> Result<()> {
        let original = serde_json::to_vec(&AccountSecrets {
            session: Some(previous.clone()),
        })?;
        let backup = self.root.join(format!(
            "platform-before-relocation-{}-{}.dpapi",
            Self::profile(previous),
            &digest(&original)[..16]
        ));
        super::legacy::check_source_path(&backup)?;
        const ENTROPY: &[u8] = b"VideoPublisherDesktop.PlatformRelocationBackup.v1";
        match fs::read(&backup) {
            Ok(bytes) => {
                if self.vault.unseal(&bytes, ENTROPY)? != original {
                    return Err(Error::business(
                        "platform_relocation_backup",
                        "已有迁移备份与当前会话不同，未覆盖原备份。",
                    ));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let encrypted = self.vault.seal(&original, ENTROPY)?;
                let mut file = tempfile::NamedTempFile::new_in(&self.root)?;
                file.write_all(&encrypted)?;
                file.as_file().sync_all()?;
                file.persist_noclobber(&backup).map_err(|error| {
                    Error::internal("publish account relocation backup", error.error)
                })?;
            }
            Err(error) => return Err(error.into()),
        }
        Ok(())
    }

    /// Redirect only the retired production entry. Local WSL and custom services stay independent.
    pub(super) fn adopt_default_origin(&self) -> Result<()> {
        let mut state = self.lock()?;
        if state.preferences.origin != FORMER_ORIGIN {
            return Ok(());
        }
        if let Some(previous) = state.record.clone() {
            if previous.origin != FORMER_ORIGIN {
                return Err(Error::business(
                    "platform_relocation_conflict",
                    "原平台偏好与登录归属不一致，资料已保留，请核对后重试。",
                ));
            }
            self.backup_relocation_session(&previous)?;
            let next = SessionRecord {
                origin: DEFAULT_ORIGIN.into(),
                relocation: Some(RelocatedSession {
                    from_origin: previous.origin.clone(),
                    from_profile: Self::profile(&previous),
                }),
                ..previous
            };
            // This is a destination change, never an offline grant of account/workspace access.
            // The next refresh must verify the same account and session before files are copied.
            self.save_session(Some(next.clone()))?;
            recover_preferences(&mut state.preferences, &next)?;
            state.record = Some(next);
        } else {
            state.preferences.origin = DEFAULT_ORIGIN.into();
        }
        Ok(())
    }

    pub(crate) fn prepare_platform_workspace(&self, secrets: &dyn WorkspaceSecrets) -> Result<()> {
        let mut state = self.lock()?;
        if Self::live_youtube(&state).is_some() {
            return Ok(());
        }
        let record = Self::session(&state)?.clone();
        if record.origin != DEFAULT_ORIGIN
            || record
                .relocation
                .as_ref()
                .is_some_and(|relocation| relocation.from_origin != FORMER_ORIGIN)
        {
            return Ok(());
        }
        let previous = SessionRecord {
            origin: FORMER_ORIGIN.into(),
            ..record.clone()
        };
        let from_profile = Self::profile(&previous);
        let from_path = self.root.join("profiles").join(&from_profile);
        if !from_path.try_exists()? {
            return Ok(());
        }
        let from = Owner {
            origin: FORMER_ORIGIN.into(),
            product_id: PRODUCT.into(),
            account_id: record.snapshot.account.id.clone(),
        };
        let to = Owner {
            origin: DEFAULT_ORIGIN.into(),
            ..from.clone()
        };
        let to_path = self.root.join("profiles").join(Self::profile(&record));
        if to_path.try_exists()? {
            super::super::store::relocation::completed_task_count(&to_path, &from, &to)?;
        } else {
            super::super::store::relocation::copy_profile(
                &from_path, &to_path, &from, &to, secrets,
            )?;
        }
        if record.relocation.is_none() {
            let next = SessionRecord {
                relocation: Some(RelocatedSession {
                    from_origin: FORMER_ORIGIN.into(),
                    from_profile,
                }),
                ..record
            };
            self.save_session(Some(next.clone()))?;
            state.record = Some(next);
        }
        if let Some(record) = state.record.clone() {
            recover_preferences(&mut state.preferences, &record)?;
        }
        self.save_preferences(&state.preferences)?;
        Ok(())
    }

    pub fn relocate_platform(
        &self,
        secrets: &dyn WorkspaceSecrets,
    ) -> Result<PlatformRelocationResult> {
        let mut state = self.lock()?;
        let previous = state.record.as_ref().cloned().ok_or_else(|| {
            Error::business(
                "platform_relocation_session",
                "本机没有可核验的软件会话，请先登录。",
            )
        })?;
        if previous.origin == DEFAULT_ORIGIN && previous.relocation.is_some() {
            let path = self.root.join("profiles").join(Self::profile(&previous));
            if !path.try_exists()?
                && previous
                    .relocation
                    .as_ref()
                    .is_some_and(|relocation| relocation.from_origin == FORMER_ORIGIN)
            {
                drop(state);
                self.refresh()?;
                self.prepare_platform_workspace(secrets)?;
                let path = self.workspace_path()?;
                let tasks = if path.try_exists()? {
                    super::super::store::relocation::task_count(&path, &self.owner()?)?
                } else {
                    0
                };
                return Ok(PlatformRelocationResult {
                    source_origin: FORMER_ORIGIN.into(),
                    target_origin: DEFAULT_ORIGIN.into(),
                    tasks,
                    already_relocated: false,
                });
            }
            let tasks = super::super::store::relocation::task_count(
                &path,
                &Owner {
                    origin: previous.origin.clone(),
                    product_id: PRODUCT.into(),
                    account_id: previous.snapshot.account.id.clone(),
                },
            )?;
            return Ok(PlatformRelocationResult {
                source_origin: previous
                    .relocation
                    .as_ref()
                    .map(|relocation| relocation.from_origin.clone())
                    .ok_or_else(protocol_error)?,
                target_origin: DEFAULT_ORIGIN.into(),
                tasks,
                already_relocated: true,
            });
        }
        if !relocation_pair(&previous.origin, DEFAULT_ORIGIN)
            || state.preferences.origin != previous.origin
        {
            return Err(Error::business(
                "platform_relocation_source",
                "此维护入口只接受当前本机平台到既定远端的迁移。",
            ));
        }
        if state
            .preferences
            .legacy_claim
            .as_ref()
            .is_some_and(|claim| claim.state != "done")
        {
            return Err(Error::business(
                "platform_relocation_claim",
                "请先完成原工作区认领，再迁移平台。",
            ));
        }
        let reply = exchange(
            self.gateway.as_ref(),
            &state.preferences,
            DEFAULT_ORIGIN,
            "GET",
            "/products/publisher/me",
            None,
            Some(&previous.token),
        )?;
        let snapshot = checked_snapshot(reply)?;
        if snapshot.account.id != previous.snapshot.account.id
            || snapshot.session.id != previous.snapshot.session.id
            || epoch(&snapshot.session.expires_at)? <= now()
        {
            return Err(Error::business(
                "platform_relocation_identity",
                "远端没有核验出同一软件账号和原登录会话，迁移未执行。",
            ));
        }
        let from_profile = Self::profile(&previous);
        let next = SessionRecord {
            origin: DEFAULT_ORIGIN.into(),
            token: previous.token.clone(),
            snapshot,
            relocation: Some(RelocatedSession {
                from_origin: previous.origin.clone(),
                from_profile: from_profile.clone(),
            }),
        };
        let to_profile = Self::profile(&next);
        let from = Owner {
            origin: previous.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: previous.snapshot.account.id.clone(),
        };
        let to = Owner {
            origin: next.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: next.snapshot.account.id.clone(),
        };
        self.backup_relocation_session(&previous)?;
        let tasks = super::super::store::relocation::copy_profile(
            &self.root.join("profiles").join(&from_profile),
            &self.root.join("profiles").join(&to_profile),
            &from,
            &to,
            secrets,
        )?;
        // The encrypted session is the commit point. Startup repairs a later preference-write failure.
        self.save_session(Some(next.clone()))?;
        let mut preferences = state.preferences.clone();
        recover_preferences(&mut preferences, &next)?;
        state.record = Some(next);
        state.preferences = preferences;
        state.session_generation = new_id();
        state.online = true;
        state.verified_at = now();
        state.message = "已核验同一账号并切换远端，本机任务和频道授权已保留。".into();
        self.save_preferences(&state.preferences)?;
        Ok(PlatformRelocationResult {
            source_origin: from.origin,
            target_origin: to.origin,
            tasks,
            already_relocated: false,
        })
    }
}
