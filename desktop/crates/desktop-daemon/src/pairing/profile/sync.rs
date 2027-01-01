use super::*;

// These fields are nullable, not optional. Never deserialize the session into
// a persisted or IPC type. No profile fields are added to legacy v1 responses.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Response {
    version: u8,
    workstation_id: String,
    session_id: String,
    display_name: String,
    display_name_source: Source,
    profile_revision: String,
    #[serde(deserialize_with = "Option::deserialize")]
    machine_name: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    platform: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    architecture: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    client_version: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    environment: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    first_bound_at: Option<String>,
    #[serde(default)]
    first_bound_at_unknown: bool,
    #[serde(deserialize_with = "Option::deserialize")]
    last_bound_at: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    approved_at: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    bound_at: Option<String>,
}
impl Response {
    fn validate(&self, access: &Access, proof: &Proof, expected: Option<&str>) -> Result<()> {
        let next = events::revision(&self.profile_revision)?;
        if self.version != 1
            || self.workstation_id != access.session.workspace.workstation_id
            || self.session_id != access.session.session_id
            || !valid_name(&self.display_name)
            || self.machine_name.as_deref().is_some_and(|s| !valid_name(s))
            || !matches!(self.platform.as_deref(), None | Some("windows"))
            || !matches!(self.architecture.as_deref(), None | Some("x64" | "arm64"))
            || !matches!(
                self.environment.as_deref(),
                None | Some("development" | "staging" | "production")
            )
            || self
                .client_version
                .as_deref()
                .is_some_and(|s| !valid_name(s) || s.chars().count() > 64)
            || expected
                .is_some_and(|s| s != self.display_name || self.display_name_source != Source::User)
        {
            return Err(Failure::Invalid);
        }
        for instant in [
            &self.first_bound_at,
            &self.last_bound_at,
            &self.approved_at,
            &self.bound_at,
        ]
        .into_iter()
        .flatten()
        {
            date(instant)?;
        }
        if let Some(old) = &proof.profile {
            let prior = events::revision(&old.revision)?;
            // A legacy AUTO label may be replaced by the server during profile
            // backfill without changing the profile revision. USER/ADMIN edits
            // still require a revision change and never use this exception.
            let automatic_migration =
                proof.source == Source::Auto && self.display_name_source == Source::Auto;
            if old.first_bound_at != self.first_bound_at
                || next < prior
                || next == prior
                    && (expected.is_some()
                        || (!automatic_migration
                            && (proof.name != self.display_name
                                || proof.source != self.display_name_source)))
            {
                return Err(Failure::Invalid);
            }
        }
        Ok(())
    }
}

impl Device<'_> {
    fn publish_profile(&self, status: Status) {
        self.view.send_modify(|v| {
            self.project_name(v);
            v.profile_status = Some(status);
        });
    }

    async fn exchange_profile(&mut self, body: Value, expected: Option<&str>) -> Result<()> {
        let response: Response = self
            .api
            .post("profile", &body, Some(&self.access()?.token))
            .await?;
        response.validate(self.access()?, &self.proof, expected)?;
        let record = Record {
            revision: response.profile_revision,
            first_bound_at: response.first_bound_at,
            first_bound_at_unknown: response.first_bound_at_unknown,
            last_bound_at: response.last_bound_at,
            approved_at: response.approved_at,
            bound_at: response.bound_at,
        };
        if self.proof.profile.as_ref() != Some(&record)
            || self.proof.name != response.display_name
            || self.proof.source != response.display_name_source
        {
            self.proof.profile = Some(record);
            self.proof.name = response.display_name;
            self.proof.source = response.display_name_source;
            self.vault.save(&self.proof)?;
        }
        self.publish_profile(Status::Ready);
        Ok(())
    }

    // Profile failures cannot grant access or remove assignments. Keep the
    // last confirmed name and disable writes until a fresh read succeeds.
    fn profile_failure(&mut self, err: Failure) -> Result<&'static str> {
        let (state, code) = match err {
            Failure::Retry(secs) => {
                self.profile_not_before = Some(Instant::now() + Duration::from_secs(secs));
                (Status::Limited, "rateLimited")
            }
            Failure::Unsupported => (Status::Unsupported, "unsupported"),
            Failure::Network
            | Failure::Invalid
            | Failure::Revision
            | Failure::NameTaken
            | Failure::InvalidProfile
            | Failure::BadInput => (Status::Unavailable, "unconfirmed"),
            other => return Err(other),
        };
        self.publish_profile(state);
        Ok(code)
    }

    pub(in crate::pairing) async fn sync_profile(&mut self, diagnostics: bool) -> Result<()> {
        if self.config.legacy_name.is_some()
            || self.profile_not_before.is_some_and(|t| Instant::now() < t)
        {
            return Ok(());
        }
        self.profile_not_before = None;
        let mut request = json!({"version":1});
        if diagnostics {
            request["device"] = json!(self.config.diagnostics());
        }
        if let Err(e) = self.exchange_profile(request, None).await {
            self.profile_failure(e)?;
        }
        Ok(())
    }

    pub(in crate::pairing) async fn rename(&mut self, r: ipc::ProfileRequest) -> Result<()> {
        let Some(r) = r.current(&self.view) else {
            return Ok(());
        };
        let ProfileCommand::Rename {
            display_name,
            profile_revision,
        } = r.command
        else {
            return Err(Failure::Invalid);
        };
        let name = display_name.trim();
        let request = json!({"version":1,"displayName":name,"profileRevision":profile_revision});
        let response = match self.exchange_profile(request, Some(name)).await {
            Ok(()) => Ok(self.view.borrow().clone()),
            Err(Failure::NameTaken) => Err("nameTaken".into()),
            Err(Failure::BadInput | Failure::InvalidProfile) => Err("invalidName".into()),
            Err(e @ (Failure::Network | Failure::Invalid | Failure::Revision)) => {
                // Read back once; never retry a write with a newer revision.
                let conflict = matches!(e, Failure::Revision);
                self.sync_profile(false).await?;
                let v = self.view.borrow();
                if conflict {
                    Err("revisionConflict".into())
                } else if v.profile_status == Some(Status::Ready)
                    && v.display_name.as_deref() == Some(name)
                    && v.display_name_source == Some(Source::User)
                    && v.profile_revision.as_ref() != Some(&profile_revision)
                {
                    Ok(v.clone())
                } else {
                    Err("unconfirmed".into())
                }
            }
            Err(e) => Err(self.profile_failure(e)?.into()),
        };
        let _ = r.reply.send(response);
        Ok(())
    }
}
