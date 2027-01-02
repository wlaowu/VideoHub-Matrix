//! Station metadata has its own revision. Never use it in signatures, grant checks or assignment IDs.
mod sync;
use super::*;
use identity::valid_name;
use time::format_description::well_known::Rfc3339;
use tokio::time::{Instant, sleep_until};

#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(super) enum Source {
    #[default]
    Auto,
    User,
    Admin,
}
impl Source {
    pub(super) fn is_auto(&self) -> bool {
        *self == Self::Auto
    }
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(super) enum Status {
    Ready,
    Taken,
    InvalidProfile,
    Unsupported,
    Unavailable,
    Limited,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Diagnostics {
    machine_name: Option<String>,
    platform: String,
    architecture: String,
    client_version: String,
    environment: String,
}

impl Config {
    fn diagnostics(&self) -> Diagnostics {
        Diagnostics {
            machine_name: self.machine_name.clone(),
            platform: "windows".into(),
            architecture: if cfg!(target_arch = "aarch64") {
                "arm64"
            } else {
                "x64"
            }
            .into(),
            client_version: env!("CARGO_PKG_VERSION").into(),
            environment: if cfg!(debug_assertions) {
                "development"
            } else {
                "production"
            }
            .into(),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) enum Enrollment {
    Waiting,
    Editing,
    Taken,
    InvalidProfile,
    // Freeze diagnostics with the request across a restart. None means v1 fallback.
    Sending(Option<Diagnostics>),
    NotSent(Option<Diagnostics>),
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Record {
    revision: String,
    first_bound_at: Option<String>,
    #[serde(default)]
    first_bound_at_unknown: bool,
    last_bound_at: Option<String>,
    approved_at: Option<String>,
    bound_at: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ProfileCommand {
    Edit {},
    Apply {
        display_name: String,
    },
    Rename {
        display_name: String,
        profile_revision: String,
    },
}

impl Proof {
    fn label(&self) -> (&str, Source) {
        match &self.application_name {
            Some(hint) => (hint, Source::User),
            None => (&self.name, self.source),
        }
    }
    pub(super) fn allow_application_retry(&mut self) {
        if let Some(Enrollment::Sending(device)) = &mut self.enrollment {
            self.enrollment = Some(Enrollment::NotSent(device.take()));
        }
    }
}

impl View {
    pub(super) fn check_profile(
        &self,
        stamp: &str,
        command: &ProfileCommand,
    ) -> std::result::Result<(), &'static str> {
        if stamp != self.stamp {
            return Err("stale");
        }
        match command {
            ProfileCommand::Edit {} if self.phase == Phase::Naming => return Ok(()),
            ProfileCommand::Apply { display_name } if self.phase == Phase::Naming => {
                if !valid_name(display_name) {
                    return Err("invalidName");
                }
            }
            ProfileCommand::Rename {
                display_name,
                profile_revision,
            } if self.phase == Phase::Connected && self.profile_status == Some(Status::Ready) => {
                if !valid_name(display_name) {
                    return Err("invalidName");
                }
                if self.profile_revision.as_ref() != Some(profile_revision) {
                    return Err("revisionConflict");
                }
            }
            _ => return Err("stale"),
        }
        Ok(())
    }
}

impl Device<'_> {
    pub(super) fn project_name(&self, v: &mut View) {
        let p = &self.proof;
        let (name, source) = p.label();
        name.clone_into(&mut v.device_name);
        v.display_name = Some(name.to_owned());
        v.display_name_source = Some(source);
        v.machine_name.clone_from(&self.config.machine_name);
        let record = p.profile.as_ref();
        v.profile_revision = record.map(|r| r.revision.clone());
        v.first_bound_at = record.and_then(|r| r.first_bound_at.clone());
        v.first_bound_at_unknown = record.is_some_and(|r| r.first_bound_at_unknown);
        v.last_bound_at = record.and_then(|r| r.last_bound_at.clone());
        v.approved_at = record.and_then(|r| r.approved_at.clone());
        v.bound_at = record.and_then(|r| r.bound_at.clone());
    }

    async fn name_before_apply(&mut self) -> Result<()> {
        let auto = matches!(self.proof.enrollment, Some(Enrollment::Waiting));
        let delay = Duration::from_secs(10);
        let deadline = Instant::now() + delay;
        let at = (OffsetDateTime::now_utc() + delay)
            .format(&Rfc3339)
            .map_err(|_| Failure::Invalid)?;
        self.show(Phase::Naming);
        self.view.send_modify(|v| {
            v.auto_apply_at = auto.then_some(at);
            v.profile_status = match self.proof.enrollment {
                Some(Enrollment::Taken) => Some(Status::Taken),
                Some(Enrollment::InvalidProfile) => Some(Status::InvalidProfile),
                _ => None,
            };
        });
        loop {
            let input = tokio::select! {
                biased;
                r = self.profiles.recv() => Some(r.ok_or(Failure::Storage)?),
                _ = sleep_until(deadline), if matches!(self.proof.enrollment,Some(Enrollment::Waiting)) => None,
            };
            let mut receipt = None;
            if let Some(r) = input {
                let Some(r) = r.current(&self.view) else {
                    continue;
                };
                match r.command {
                    ProfileCommand::Edit {} => {
                        self.proof.enrollment = Some(Enrollment::Editing);
                        self.vault.save(&self.proof)?;
                        self.view.send_modify(|v| v.auto_apply_at = None);
                        let _ = r.reply.send(Ok(self.view.borrow().clone()));
                        continue;
                    }
                    ProfileCommand::Apply { display_name } => {
                        let name = display_name.trim();
                        if self.proof.profile.is_some() {
                            self.proof.application_name =
                                (name != self.proof.name).then(|| name.to_owned());
                        } else if self.proof.name != name {
                            self.proof.name = name.to_owned();
                            self.proof.source = Source::User;
                        }
                        receipt = Some(r.reply);
                    }
                    ProfileCommand::Rename { .. } => unreachable!(),
                }
            }
            self.proof.enrollment = Some(Enrollment::Sending(Some(self.config.diagnostics())));
            self.vault.save(&self.proof)?;
            self.show(Phase::Starting);
            if let Some(reply) = receipt {
                let _ = reply.send(Ok(self.view.borrow().clone()));
            }
            return Ok(());
        }
    }

    pub(super) async fn apply(&mut self) -> Result<Application> {
        match &mut self.proof.enrollment {
            // A restarted process or lost reply may already have created the
            // request. Query by the original ID and key before another write.
            Some(Enrollment::Sending(_)) => return self.status().await,
            Some(Enrollment::NotSent(device)) => {
                self.proof.enrollment = Some(Enrollment::Sending(device.take()));
                self.vault.save(&self.proof)?;
            }
            Some(_) => self.name_before_apply().await?,
            None => {} // Legacy v1, including a not-yet-acknowledged old proof.
        }
        let (name, source) = self.proof.label();
        if self.config.legacy_name.is_none() && !valid_name(name) {
            return Err(Failure::InvalidProfile);
        }
        let mut request = self.application()?;
        request["deviceName"] = json!(name);
        if let Some(Enrollment::Sending(Some(device))) = &self.proof.enrollment {
            let mut profile = json!(device);
            profile["displayName"] = json!(name);
            profile["displayNameSource"] = json!(if source.is_auto() {
                Source::Auto
            } else {
                Source::User
            });
            request["profile"] = profile;
        }
        let mut result = self.api.post("pairing/apply", &request, None).await;
        if matches!(result, Err(Failure::BadInput)) && request.get("profile").is_some() {
            self.proof.enrollment = Some(Enrollment::Sending(None));
            self.vault.save(&self.proof)?;
            request
                .as_object_mut()
                .ok_or(Failure::Invalid)?
                .remove("profile");
            result = self.api.post("pairing/apply", &request, None).await;
        }
        if matches!(result, Err(Failure::NotSent | Failure::Retry(_))) {
            self.proof.allow_application_retry();
            self.vault.save(&self.proof)?;
        }
        if matches!(result, Err(Failure::BadInput)) && self.config.legacy_name.is_none() {
            return Err(Failure::InvalidProfile);
        }
        self.check_application(result?)
    }
}
