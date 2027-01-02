use super::{
    events::{Frames, revision},
    *,
};
use serde::de::DeserializeOwned;
use tokio::time::{Instant, sleep_until};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Snapshot {
    version: u8,
    workstation_id: String,
    session_id: String,
    revision: String,
    assignments: Vec<Assignment>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Beat {
    version: u8,
    workstation_id: String,
    session_id: String,
    revision: String,
    server_time: String,
    offline_after_seconds: u32,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sync {
    version: u8,
    workstation_id: String,
    session_id: String,
    recovery: Recovery,
}
#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Recovery {
    version: u8,
    key_version: String,
    holds: Vec<Hold>,
}
#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Hold {
    scope: String,
    reason: String,
    until: Option<String>,
}

impl Access {
    fn matches(&self, version: u8, station: &str, session: &str) -> Result<()> {
        if version != 1
            || self.session.workspace.workstation_id != station
            || self.session.session_id != session
        {
            return Err(Failure::Stop(Phase::Invalid));
        }
        Ok(())
    }
}

fn heartbeat_interval(working: bool) -> Duration {
    Duration::from_secs(if working { 10 } else { 30 })
}

impl Device<'_> {
    // Never infer online authority or possession of local media from these
    // rows. Only the last full snapshot for this protected binding is shown.
    pub(super) fn project(&self, v: &mut View) {
        if self.proof.can_display_assignments() {
            v.policy_unavailable = self.proof.recovery.is_none();
            v.key_version = self.proof.recovery.as_ref().map(|r| r.key_version.clone());
            v.revision = self.proof.assignments.revision.clone();
            v.assignments = self.proof.assignments.current.values().cloned().collect();
            v.retired = self.proof.assignments.retired.len();
            v.holds = self
                .proof
                .recovery
                .iter()
                .flat_map(|r| &r.holds)
                .filter(|h| !matches!(h.reason.as_str(), "UNKNOWN" | "WARNING" | "CRITICAL"))
                .map(|h| h.scope.clone())
                .collect();
        }
    }
    pub(super) fn access(&self) -> Result<&Access> {
        self.access
            .as_ref()
            .filter(|a| a.expiry > OffsetDateTime::now_utc())
            .ok_or(Failure::Stop(Phase::Invalid))
    }
    async fn read<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        let body = if path == "sync" {
            json!({"version":1,"recovery":true})
        } else {
            json!({"version":1})
        };
        self.api
            .post(path, &body, Some(&self.access()?.token))
            .await
    }
    async fn recovery(&self) -> Result<Option<Recovery>> {
        let sync: Sync = match self.read("sync").await {
            Ok(sync) => sync,
            Err(Failure::Denied) => {
                let state = self.denial_state().await?;
                if state != Phase::Bound {
                    return Err(Failure::Stop(state));
                }
                // Policy is unavailable. Discard the old grant, keep the
                // current session for heartbeat and assignment checks only.
                self.access()?;
                return Ok(None);
            }
            Err(err) => return Err(err),
        };
        self.access()?
            .matches(sync.version, &sync.workstation_id, &sync.session_id)?;
        let mut recovery = sync.recovery;
        if recovery.version != 1 || !valid_id(&recovery.key_version) {
            return Err(Failure::Invalid);
        }
        for h in &recovery.holds {
            if h.reason.is_empty() || !valid_id(&h.scope.replace('.', "-")) {
                return Err(Failure::Invalid);
            }
            if let Some(until) = &h.until {
                date(until)?;
            }
        }
        // A stale clear or key rotation cannot shorten an already observed
        // provider deadline. Recovery is saved with this device's vault.
        let now = OffsetDateTime::now_utc();
        for old in self.proof.recovery.iter().flat_map(|r| &r.holds) {
            if !matches!(old.reason.as_str(), "429" | "RATE_LIMITED") {
                continue;
            }
            let Some(until) = &old.until else { continue };
            let expiry = date(until)?;
            if expiry <= now {
                continue;
            }
            if let Some(current) = recovery.holds.iter_mut().find(|h| {
                h.scope == old.scope && matches!(h.reason.as_str(), "429" | "RATE_LIMITED")
            }) {
                if let Some(new) = &current.until
                    && date(new)? < expiry
                {
                    current.until = Some(until.clone())
                }
            } else {
                recovery.holds.push(Hold {
                    scope: old.scope.clone(),
                    reason: old.reason.clone(),
                    until: Some(until.clone()),
                })
            }
        }
        Ok(Some(recovery))
    }

    fn next_review(&self) -> Instant {
        let seconds = if self.proof.recovery.is_none() {
            15
        } else {
            120
        };
        Instant::now() + Duration::from_secs(seconds)
    }

    async fn pull(&mut self, expected: u128, eligibility: bool) -> Result<u128> {
        self.show(Phase::Checking);
        let snapshot: Snapshot = self.read("assignments").await?;
        let a = self.access()?;
        a.matches(
            snapshot.version,
            &snapshot.workstation_id,
            &snapshot.session_id,
        )?;
        let next = revision(&snapshot.revision)?;
        if next < expected {
            return Err(Failure::Invalid);
        }
        let previous = self
            .proof
            .assignments
            .revision
            .as_deref()
            .map(revision)
            .transpose()?;
        let fresh = self
            .proof
            .assignments
            .replace(&a.session, &snapshot.revision, snapshot.assignments)
            .ok_or(Failure::Invalid)?;
        let mut changed = false;
        if eligibility
            || self.proof.recovery.is_none()
            || previous.is_none_or(|r| next > r.saturating_add(1))
        {
            let recovery = self.recovery().await?;
            let restricted_request = recovery.is_none().then(|| self.proof.request.clone());
            changed = self.proof.recovery != recovery
                || self.proof.restricted_request != restricted_request;
            self.proof.restricted_request = restricted_request;
            self.proof.recovery = recovery;
        }
        if changed || fresh != self.proof.assignments {
            self.proof.assignments = fresh;
            self.vault.save(&self.proof)?;
        }
        self.view.send_modify(|v| self.project(v));
        Ok(next)
    }

    async fn heartbeat(&self) -> Result<u128> {
        let beat: Beat = self.read("heartbeat").await?;
        self.access()?
            .matches(beat.version, &beat.workstation_id, &beat.session_id)?;
        let version = revision(&beat.revision)?;
        date(&beat.server_time)?;
        if beat.offline_after_seconds == 0 {
            return Err(Failure::Invalid);
        }
        self.view
            .send_modify(|v| v.last_heartbeat = Some(beat.server_time));
        Ok(version)
    }

    fn publish_online(&self, events: bool) {
        self.view.send_modify(|v| {
            v.phase = Phase::Connected;
            v.stamp = Uuid::new_v4().to_string();
            v.events = events;
            v.can_logout = true;
        });
    }

    // One task owns both transports. Responses are committed serially, and an
    // old stream cannot deliver into a new session after this future returns.
    pub(super) async fn connected(&mut self) -> Result<()> {
        let refresh = self.refresh.clone();
        let remaining = (self.access()?.expiry - OffsetDateTime::now_utc()).whole_milliseconds();
        if remaining <= 0 {
            return Err(Failure::Stop(Phase::Invalid));
        }
        let renew = Instant::now()
            + Duration::from_millis((remaining - (remaining / 5).min(60_000)) as u64);
        let mut current = self.pull(0, true).await?;
        let seen = self.heartbeat().await?;
        if seen > current {
            // Heartbeats never identify the changed scope, even at +1.
            current = self.pull(seen, true).await?;
        }
        let mut last_beat = Instant::now();
        self.sync_profile(true).await?;
        let mut reconcile = self.next_review();
        let mut retry = self.events_not_before.unwrap_or_else(Instant::now);
        let mut silence = Instant::now();
        let mut frames = Frames::default();
        let mut stream: Option<reqwest::Response> = None;
        let mut pending: Option<u128> = None;
        let mut check_limits = false;
        let mut due = Instant::now();
        let mut backoff = 2;
        self.publish_online(false);
        loop {
            let heartbeat =
                last_beat + heartbeat_interval(!self.proof.assignments.current.is_empty());
            tokio::select! {
                biased;
                _ = sleep_until(renew) => {
                    self.access = None;
                    self.show(Phase::Checking);
                    return Ok(())
                }
                action = self.commands.recv() => {
                    if !self.view.borrow().accepts(&action.ok_or(Failure::Storage)?) {continue;}
                    pending = Some(current.max(pending.unwrap_or_default()));
                    check_limits = true;
                    due = Instant::now();
                }
                request = self.profiles.recv() => {
                    self.rename(request.ok_or(Failure::Storage)?).await?;
                }
                _ = sleep_until(self.profile_not_before.unwrap_or_else(Instant::now)), if self.profile_not_before.is_some() => {
                    self.sync_profile(false).await?;
                }
                _ = refresh.notified() => {
                    pending=Some(current.max(pending.unwrap_or_default()));
                    check_limits=true;
                    due=Instant::now();
                }
                _ = sleep_until(due), if pending.is_some() => {
                    let target = pending.take().ok_or(Failure::Invalid)?;
                    let was_restricted = self.proof.recovery.is_none();
                    current = self.pull(target, check_limits).await?;
                    if check_limits || was_restricted || self.proof.recovery.is_none() {
                        self.sync_profile(false).await?;
                        reconcile = self.next_review();
                    }
                    check_limits = false;
                    self.publish_online(stream.is_some());
                }
                _ = sleep_until(heartbeat) => {
                    let seen = self.heartbeat().await?;
                    last_beat = Instant::now();
                    if seen > current {
                        pending = Some(seen.max(pending.unwrap_or_default()));
                        check_limits = true;
                        due = Instant::now();
                    }
                }
                _ = sleep_until(reconcile) => {
                    pending = Some(current.max(pending.unwrap_or_default()));
                    check_limits = true;
                    due = Instant::now();
                }
                _ = sleep_until(retry), if stream.is_none() && pending.is_none() => {
                    if self.events_not_before.take().is_some() {
                        // Reconcile once before subscribing again. During the
                        // wait the HTTP schedule remains fully independent.
                        pending = Some(current);
                        check_limits = true;
                        due = Instant::now();
                        continue;
                    }
                    match self.api.events(&self.access()?.token).await {
                        Ok(response) => {
                            stream = Some(response);
                            frames = Frames::default();
                            silence = Instant::now() + Duration::from_secs(95);
                            self.publish_online(true);
                        }
                        Err(Failure::Retry(seconds)) => {
                            retry = Instant::now() + Duration::from_secs(seconds);
                            self.events_not_before = Some(retry);
                        }
                        Err(Failure::Network | Failure::Invalid) => {
                            retry = Instant::now() + Duration::from_secs(backoff);
                            backoff = (backoff * 2).min(60);
                            pending = Some(current);
                            check_limits = true;
                            due = retry;
                        }
                        Err(err) => return Err(err),
                    }
                }
                chunk = async {
                    let response = stream.as_mut()?;
                    tokio::time::timeout_at(silence, response.chunk()).await.ok()?.ok()?
                }, if stream.is_some() => {
                    if let Some(bytes) = chunk && let Ok(hint) = frames.push(&bytes) {
                        silence = Instant::now() + Duration::from_secs(95);
                        backoff = 2;
                        if let Some(n) = hint.revision && (n > current || hint.eligibility) {
                            if pending.is_none() {
                                self.show(Phase::Checking);
                                due = Instant::now() + Duration::from_millis(90);
                            }
                            pending = Some(n.max(current).max(pending.unwrap_or_default()));
                            check_limits |= hint.eligibility;
                        }
                    } else {
                        stream = None;
                        self.show(Phase::Checking);
                        retry = Instant::now() + Duration::from_secs(backoff);
                        backoff = (backoff * 2).min(60);
                        pending = Some(current.max(pending.unwrap_or_default()));
                        check_limits = true;
                        due = Instant::now();
                    }
                }
            }
        }
    }

    pub(super) async fn logout(&mut self, receipt: ipc::LogoutReceipt) -> io::Result<()> {
        if self.access().is_err() {
            let _ = receipt.send(Err("stale".into()));
            return self.stop(Phase::Invalid);
        }
        // The owner still holds the exact access that published this stamp.
        // Persist the stop and invalidate controls before acknowledging IPC.
        self.proof.stopped = Some(Phase::LogoutPending);
        self.proof.clear_eligibility();
        self.vault.save(&self.proof)?;
        self.show(Phase::Checking);
        let _ = receipt.send(Ok(self.view.borrow().clone()));
        match self.read::<Value>("logout").await {
            Ok(body) if body == json!({"version":1,"result":"LOGGED_OUT"}) => {
                return self.stop(Phase::LoggedOut);
            }
            Err(Failure::Stop(Phase::Invalid)) => return self.stop(Phase::Invalid),
            Err(Failure::Denied) => return self.stop_after_denial().await,
            Err(Failure::Retry(seconds)) => self.throttle(seconds).await,
            _ => {}
        }
        // run() publishes the durable stop and waits for an explicit action.
        Ok(())
    }
}
