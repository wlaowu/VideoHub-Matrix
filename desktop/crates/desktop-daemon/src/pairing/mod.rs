//! Device registration and synchronization. All HTTP state has one owner.
//! Local readers see only the projection; a hint never grants permission.
mod business;
mod events;
pub use business::CollectionView;
pub use ipc::collection_action;
mod host;
mod http;
pub use host::Host;
mod identity;
mod ipc;
mod online;
mod profile;
use self::{
    http::{Api, Application, Challenge, Failure, Login, Result, date},
    identity::{Config, Proof, Vault},
    ipc::Command,
};
use crate::transport::{Listener, claim};
pub use identity::{install_path, workspace};
pub use ipc::station_profile;
pub use ipc::{Action, request};
pub use profile::ProfileCommand;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{io, path::Path, time::Duration};
use time::OffsetDateTime;
use tokio::sync::{mpsc, watch};
use uuid::Uuid;
use videohub_matrix_core::{
    collection::{invalid, valid_id},
    reconnect::{Assignment, Session, Workspace},
};

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Phase {
    Starting,
    Naming,
    Pending,
    Approved,
    Bound,
    Rejected,
    Expired,
    Disabled,
    Unbound,
    Connected,
    Offline,
    Invalid,
    Denied,
    Conflict,
    Lost,
    Storage,
    LoggedOut,
    LogoutPending,
    Limited,
    Checking,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct View {
    instance: String,
    stamp: String,
    pub phase: Phase,
    organization_id: String,
    device_name: String,
    display_name: Option<String>,
    display_name_source: Option<profile::Source>,
    machine_name: Option<String>,
    auto_apply_at: Option<String>,
    profile_revision: Option<String>,
    profile_status: Option<profile::Status>,
    approved_at: Option<String>,
    bound_at: Option<String>,
    first_bound_at: Option<String>,
    first_bound_at_unknown: bool,
    last_bound_at: Option<String>,
    pub workstation_id: Option<String>,
    pub code: Option<String>,
    expires_at: Option<String>,
    pub revision: Option<String>,
    pub assignments: Vec<Assignment>,
    pub retired: usize,
    pub holds: Vec<String>,
    #[serde(skip)]
    key_version: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub policy_unavailable: bool,
    pub last_heartbeat: Option<String>,
    pub events: bool,
    can_logout: bool,
}

#[derive(Clone)]
struct Access {
    session: Session,
    token: String,
    expiry: OffsetDateTime,
}

struct Device<'a> {
    config: &'a Config,
    workspace_id: String,
    vault: Vault,
    proof: Proof,
    api: Api,
    access: Option<Access>,
    events_not_before: Option<tokio::time::Instant>,
    refresh: std::sync::Arc<tokio::sync::Notify>,
    view: watch::Sender<View>,
    commands: &'a mut mpsc::Receiver<Command>,
    profiles: &'a mut mpsc::Receiver<ipc::ProfileRequest>,
    profile_not_before: Option<tokio::time::Instant>,
}

pub async fn installed() -> io::Result<()> {
    let config = Config::installed()?;
    let root = workspace()?;
    std::fs::create_dir_all(root.parent().ok_or_else(invalid)?)?;
    serve(&root, config).await
}

#[cfg(debug_assertions)]
pub async fn isolated(root: &Path) -> io::Result<()> {
    let cfg = Config::lab()?;
    if !root.is_absolute() || workspace().is_ok_and(|p| p == root) {
        return Err(invalid());
    }
    serve(root, cfg).await
}

async fn serve(root: &Path, config: Config) -> io::Result<()> {
    let owner = claim(root)?;
    let endpoint = owner.device_endpoint()?;
    let workspace_id = endpoint.workspace_id.clone();
    let listener = Listener::bind(root, &endpoint)?;
    endpoint.publish(root)?;
    let (view, rx) = watch::channel(View {
        instance: endpoint.instance_id.clone(),
        stamp: Uuid::new_v4().to_string(),
        phase: Phase::Starting,
        organization_id: config.settings.organization_id.clone(),
        device_name: "正在读取".into(),
        display_name: None,
        display_name_source: None,
        machine_name: None,
        auto_apply_at: None,
        profile_revision: None,
        profile_status: None,
        approved_at: None,
        bound_at: None,
        first_bound_at: None,
        first_bound_at_unknown: false,
        last_bound_at: None,
        workstation_id: None,
        code: None,
        expires_at: None,
        revision: None,
        assignments: vec![],
        retired: 0,
        holds: vec![],
        key_version: None,
        policy_unavailable: false,
        last_heartbeat: None,
        events: false,
        can_logout: false,
    });
    let (profile_tx, mut profiles) = mpsc::channel(1);
    let (tx, mut commands) = mpsc::channel(1);
    let (logout_tx, mut logouts) = mpsc::channel(1);
    let (collection_tx, mut collections) = mpsc::channel(1);
    let work = async {
        let mut fresh = owner.is_fresh();
        loop {
            let attempt = async {
                let vault = Vault::open(root, &config, &workspace_id)?;
                let proof = match vault.load()? {
                    Some(p) => p,
                    None => {
                        let mut p = Proof::new(
                            config
                                .legacy_name
                                .as_deref()
                                .or(config.machine_name.as_deref())
                                .unwrap_or_default(),
                        )?;
                        if config.legacy_name.is_none() {
                            p.enrollment = Some(profile::Enrollment::Waiting);
                        }
                        if fresh {
                            vault.save(&p)?
                        } else {
                            p.stopped = Some(Phase::Lost)
                        }
                        p
                    }
                };
                let mut device = Device {
                    api: Api::new(&config.settings.root)?,
                    config: &config,
                    workspace_id: workspace_id.clone(),
                    vault,
                    proof,
                    access: None,
                    events_not_before: None,
                    refresh: Default::default(),
                    view: view.clone(),
                    commands: &mut commands,
                    profiles: &mut profiles,
                    profile_not_before: None,
                };
                device.show(Phase::Starting);
                // Only a valid current logout can preempt the session. Drop
                // outstanding reads (including the SSE handshake) before
                // committing the stop, without ever handing off the token.
                loop {
                    let receipt = tokio::select! {
                        biased;
                        result = ipc::next_logout(&mut logouts, &view) => result?,
                        result = device.run(root, &mut collections) => return result,
                    };
                    device.logout(receipt).await?;
                }
            };
            if attempt.await.is_ok() {
                return Ok(());
            }
            fresh = false;
            view.send_modify(|v| {
                v.phase = Phase::Storage;
                v.auto_apply_at = None;
                v.profile_status = None;
                v.code = None;
                v.expires_at = None;
                v.assignments.clear();
                v.holds.clear();
                v.key_version = None;
                v.policy_unavailable = false;
                v.revision = None;
                v.last_heartbeat = None;
                v.retired = 0;
                v.events = false;
                v.can_logout = false;
                v.stamp = Uuid::new_v4().to_string();
            });
            loop {
                let c = commands.recv().await.ok_or_else(invalid)?;
                if view.borrow().accepts(&c) {
                    break;
                }
            }
        }
    };
    tokio::select! {
        result = ipc::listen(listener,endpoint,rx,tx,logout_tx,collection_tx,profile_tx) => result,
        result = work => result,
    }
}

impl Device<'_> {
    fn show(&self, phase: Phase) {
        self.view.send_modify(|v| {
            v.stamp = Uuid::new_v4().to_string();
            v.phase = phase;
            v.auto_apply_at = None;
            self.project_name(v);
            if !matches!(phase, Phase::Connected | Phase::Checking) {
                v.profile_status = None;
            }
            v.code = None;
            v.expires_at = None;
            v.events = false;
            v.can_logout = self.access.is_some()
                && matches!(
                    phase,
                    Phase::Connected | Phase::Offline | Phase::LogoutPending
                );
            v.workstation_id = self.proof.station.clone();
            if phase == Phase::Offline {
                self.project(v);
            }
            if !self.proof.can_display_assignments()
                || !matches!(
                    phase,
                    Phase::Connected | Phase::Checking | Phase::Offline | Phase::Limited
                )
            {
                v.assignments.clear();
                v.revision = None;
                v.holds.clear();
                v.key_version = None;
                v.policy_unavailable = false;
                v.retired = 0;
                v.last_heartbeat = None;
            }
        });
    }

    fn stop(&mut self, phase: Phase) -> io::Result<()> {
        self.access = None;
        self.proof.login = None;
        self.proof.clear_eligibility();
        self.proof.stopped = Some(phase);
        self.vault.save(&self.proof)?;
        self.show(phase);
        Ok(())
    }

    // A forbidden operation is not itself evidence of a disabled device.
    // Only the original application can identify a revocation. BOUND does
    // not validate the session and is never a reason to acquire a new one.
    async fn denial_state(&self) -> Result<Phase> {
        if !self.proof.applied {
            return Ok(Phase::Denied);
        }
        match self.status().await {
            Ok(r) => Ok(match r.state {
                Phase::Disabled | Phase::Unbound | Phase::Rejected | Phase::Expired => r.state,
                Phase::Bound if r.code.is_null() => Phase::Bound,
                _ => Phase::Denied,
            }),
            Err(Failure::Denied) => Ok(Phase::Denied),
            Err(err) => Err(err),
        }
    }

    async fn stop_after_denial(&mut self) -> io::Result<()> {
        self.stop(Phase::Denied)?;
        match self.denial_state().await {
            Ok(Phase::Bound | Phase::Denied) => {}
            Ok(phase) | Err(Failure::Stop(phase)) => self.stop(phase)?,
            Err(Failure::Retry(secs)) => self.throttle(secs).await,
            Err(_) => {}
        }
        Ok(())
    }

    async fn command(&mut self) -> io::Result<Action> {
        loop {
            let c = self.commands.recv().await.ok_or_else(invalid)?;
            if self.view.borrow().accepts(&c) {
                return Ok(c.action);
            }
        }
    }

    async fn run(
        &mut self,
        root: &Path,
        collections: &mut mpsc::Receiver<business::Request>,
    ) -> io::Result<()> {
        let mut backoff = 2;
        loop {
            if let Some(phase) = self.proof.stopped {
                self.show(phase);
                if self.command().await? == Action::Reapply {
                    if phase == Phase::Lost && self.vault.load()?.is_some() {
                        return Err(invalid());
                    }
                    self.proof.request = Uuid::new_v4().to_string();
                    self.proof.clear_eligibility();
                    self.proof.applied = false;
                    self.proof.enrollment = self
                        .config
                        .legacy_name
                        .is_none()
                        .then_some(profile::Enrollment::Waiting);
                    self.proof.login = None;
                } else if phase == Phase::Denied && !self.proof.applied {
                    // Only an explicit retry after a failed status check may
                    // resume the original, immutable enrollment attempt.
                    self.proof.allow_application_retry();
                }
                self.proof.stopped = None;
                self.vault.save(&self.proof)?;
                self.show(Phase::Starting);
            }
            let result = if let Some(access) = self.access.as_ref() {
                // One collection actor per live session. Losing the session
                // drops its HTTP futures; logout still preempts both paths.
                let mut service = business::Service::new(root, self, access.clone())?;
                tokio::select! {
                    biased;
                    result=self.connected()=>result,
                    ()=service.run(collections)=>return Err(invalid()),
                }
            } else {
                self.register().await
            };
            match result {
                Ok(()) => backoff = 2,
                Err(Failure::Storage) => return Err(invalid()),
                Err(Failure::Stop(phase)) => self.stop(phase)?,
                Err(Failure::Denied) => self.stop_after_denial().await?,
                Err(Failure::Retry(secs)) => self.throttle(secs).await,
                Err(reason @ (Failure::NameTaken | Failure::InvalidProfile))
                    if !self.proof.applied && self.config.legacy_name.is_none() =>
                {
                    self.proof.enrollment = Some(if matches!(reason, Failure::NameTaken) {
                        profile::Enrollment::Taken
                    } else {
                        profile::Enrollment::InvalidProfile
                    });
                    self.vault.save(&self.proof)?;
                }
                Err(
                    Failure::NotSent
                    | Failure::NameTaken
                    | Failure::InvalidProfile
                    | Failure::Revision
                    | Failure::Unsupported
                    | Failure::BadInput
                    | Failure::Invalid
                    | Failure::Network,
                ) => {
                    self.show(Phase::Offline);
                    tokio::select! {
                        action = self.command() => { action?; },
                        _ = tokio::time::sleep(Duration::from_secs(backoff)) => {}
                    }
                    backoff = (backoff * 2).min(60);
                }
            }
        }
    }

    async fn throttle(&self, secs: u64) {
        self.show(Phase::Limited);
        tokio::time::sleep(Duration::from_secs(secs)).await;
    }

    fn application(&self) -> io::Result<Value> {
        Ok(
            json!({"version":1,"organizationId":self.config.settings.organization_id,
            "requestId":self.proof.request,"publicKey":self.proof.public_key()?}),
        )
    }
    async fn status(&self) -> Result<Application> {
        let response: Application = self
            .api
            .post("pairing/status", &self.application()?, None)
            .await?;
        self.check_application(response)
    }

    fn check_application(&self, response: Application) -> Result<Application> {
        if response.version != 1
            || response.request_id != self.proof.request
            || (!response.expires_at.is_null()
                && date(response.expires_at.as_str().ok_or(Failure::Invalid)?).is_err())
        {
            return Err(Failure::Invalid);
        }
        Ok(response)
    }

    async fn register(&mut self) -> Result<()> {
        let response = if self.proof.applied {
            self.status().await?
        } else {
            self.apply().await?
        };
        if matches!(response.state, Phase::Pending | Phase::Approved)
            && self.proof.can_display_assignments()
        {
            self.proof.clear_eligibility();
            self.vault.save(&self.proof)?;
            self.show(Phase::Starting);
        }
        if !self.proof.applied {
            self.proof.applied = true;
            self.proof.enrollment = None;
            self.vault.save(&self.proof)?;
        }
        match response.state {
            Phase::Pending => {
                let code = response
                    .code
                    .as_str()
                    .filter(|s| s.len() == 6 && s.bytes().all(|c| c.is_ascii_digit()))
                    .ok_or(Failure::Invalid)?;
                let expires = response.expires_at.as_str().ok_or(Failure::Invalid)?;
                let remaining = (date(expires)? - OffsetDateTime::now_utc()).whole_seconds();
                if remaining <= 0 {
                    return Err(Failure::Stop(Phase::Expired));
                }
                self.view.send_modify(|v| {
                    v.phase = Phase::Pending;
                    v.stamp = Uuid::new_v4().to_string();
                    v.code = Some(code.into());
                    v.expires_at = Some(expires.into());
                });
                let delay = 14 + (Uuid::new_v4().as_u128() % 3) as u64;
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(delay.min(remaining as u64))) => {},
                    action = self.command() => {action?;}
                }
                Ok(())
            }
            Phase::Approved | Phase::Bound => {
                if !response.code.is_null() {
                    return Err(Failure::Invalid);
                }
                if response.state == Phase::Approved
                    && response
                        .expires_at
                        .as_str()
                        .is_some_and(|s| date(s).is_ok_and(|t| t <= OffsetDateTime::now_utc()))
                {
                    return Err(Failure::Stop(Phase::Expired));
                }
                self.show(Phase::Checking);
                self.prove().await
            }
            Phase::Disabled | Phase::Rejected | Phase::Expired | Phase::Unbound => {
                Err(Failure::Stop(response.state))
            }
            _ => Err(Failure::Invalid),
        }
    }

    async fn prove(&mut self) -> Result<()> {
        // Save before challenge. An ambiguous completion resumes this login
        // only after the next status lookup, with a fresh single-use nonce.
        if self.proof.login.is_none() {
            self.proof.login = Some(Uuid::new_v4().to_string());
            self.vault.save(&self.proof)?;
        }
        let mut body = self.application()?;
        body["loginId"] = json!(self.proof.login);
        let challenge: Challenge = self.api.post("pairing/challenge", &body, None).await?;
        if challenge.version != 1
            || challenge.request_id != self.proof.request
            || Some(&challenge.login_id) != self.proof.login.as_ref()
            || date(&challenge.expires_at)? <= OffsetDateTime::now_utc()
        {
            return Err(Failure::Invalid);
        }
        let org = &self.config.settings.organization_id;
        let signature = self
            .proof
            .sign(org, &challenge.nonce)
            .map_err(|_| Failure::Invalid)?;
        body["nonce"] = json!(challenge.nonce);
        body["signature"] = json!(signature);
        let login: Login = self.api.post("pairing/complete", &body, None).await?;
        let expiry = date(&login.expires_at)?;
        if login.version != 1
            || login.organization_id != *org
            || !valid_id(&login.workstation_id)
            || !valid_id(&login.session_id)
            || expiry <= OffsetDateTime::now_utc()
            || login.access_token.is_empty()
            || !login.access_token.bytes().all(|b| b.is_ascii_graphic())
            || self
                .proof
                .station
                .as_ref()
                .is_some_and(|s| s != &login.workstation_id)
        {
            return Err(Failure::Stop(Phase::Conflict));
        }
        self.proof.station = Some(login.workstation_id.clone());
        self.proof.application_name = None;
        self.proof.login = None;
        self.vault.save(&self.proof)?;
        let workspace = Workspace {
            workspace_id: self.workspace_id.clone(),
            organization_id: org.clone(),
            workstation_id: login.workstation_id,
        };
        self.access = Some(Access {
            session: Session {
                workspace,
                session_id: login.session_id,
            },
            token: login.access_token,
            expiry,
        });
        Ok(())
    }
}
