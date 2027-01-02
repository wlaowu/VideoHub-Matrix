//! Opt-in, debug-only Matrix adapter. The loopback peer owns the device context.
mod collect;
mod http;
mod report;
use http::{Local, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, ffi::OsStr, io, net::SocketAddr, path::Path, time::Duration};
use videohub_matrix_core::{
    collection::{Intent, Ledger, invalid},
    reconnect::{Assignment, Lookup, Reconnect, Session},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    matrix: SocketAddr,
    organization_id: String,
    identity_ref: String,
    #[serde(default)]
    assignments: Vec<Assignment>,
    provider: Option<SocketAddr>,
    key_version: Option<String>,
    mock_key: Option<String>,
    now_ms: Option<u64>,
    #[serde(default)]
    requests: Vec<Value>,
    claim: Option<Value>,
    #[serde(default)]
    paused: bool,
    #[serde(default)]
    recovery_sync: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Binding {
    version: u8,
    workstation_id: String,
    session_id: String,
}

// Keep the original nested JSON. Re-encoding a Value would silently
// collapse duplicate assignment fields before Reconnect validates them.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SyncReply<'a> {
    version: u8,
    workstation_id: String,
    session_id: String,
    #[serde(borrow)]
    assignment: Option<&'a serde_json::value::RawValue>,
    recovery: Option<Recovery>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Recovery {
    version: u8,
    key_version: String,
    holds: Vec<Hold>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Hold {
    scope: String,
    reason: String,
    until: Option<String>,
}

pub(super) struct Station {
    matrix: Local,
    provider: Option<Local>,
    config: Config,
    ledger: Ledger,
    session: Option<Session>,
    transferred: HashSet<String>,
    recovery: Option<Recovery>,
}

impl Station {
    pub(super) fn open(
        directory: &Path,
        fresh: bool,
        workspace: &str,
        value: &OsStr,
    ) -> io::Result<Self> {
        let cfg: Config =
            serde_json::from_str(value.to_str().ok_or_else(invalid)?).map_err(|_| invalid())?;
        let matrix = Local::new(cfg.matrix)?;
        let path = directory.join("collection.sqlite3");
        if !fresh && !crate::transport::checked_metadata(&path)?.is_file() {
            return Err(invalid());
        }
        let ledger = Ledger::open(
            &path,
            fresh,
            workspace,
            &cfg.organization_id,
            &cfg.identity_ref,
            &cfg.assignments,
        )?;
        let provider = cfg
            .provider
            .map(|addr| {
                let key = cfg.mock_key.as_deref().ok_or_else(invalid)?;
                Local::provider(addr, key)
            })
            .transpose()?;
        for input in &cfg.requests {
            let intent = Intent::parse(input)?;
            ledger.enqueue(&intent)?;
        }
        Ok(Self {
            matrix,
            ledger,
            session: None,
            recovery: None,
            transferred: HashSet::new(),
            config: cfg,
            provider,
        })
    }

    async fn call(&mut self, path: &str, body: Option<&Value>) -> io::Result<Response> {
        let session = self.session.as_ref().map(|s| s.session_id.as_str());
        if session.is_none() && path != "workstations/register" {
            return Err(invalid());
        }
        let response = self
            .matrix
            .request(&format!("/api/account/v1/{path}"), session, body)
            .await?;
        if matches!(response.status, 401 | 403) {
            self.session = None;
            self.ledger.pause()?;
            return Err(invalid());
        }
        Ok(response)
    }

    async fn register(&mut self) -> io::Result<()> {
        let reply = self
            .call("workstations/register", Some(&json!({"version":1})))
            .await?;
        if reply.status != 200 || reply.body.trim_ascii_start().first() != Some(&b'{') {
            return Err(invalid());
        }
        let binding: Binding = serde_json::from_slice(&reply.body).map_err(|_| invalid())?;
        if binding.version != 1 {
            return Err(invalid());
        }
        self.session = Some(
            self.ledger
                .bind(binding.workstation_id, binding.session_id)?,
        );
        Ok(())
    }

    fn matches<'a>(&self, reply: &'a Response, assignment: bool) -> io::Result<SyncReply<'a>> {
        let session = self.session.as_ref().ok_or_else(invalid)?;
        if reply.status != 200 || reply.body.trim_ascii_start().first() != Some(&b'{') {
            return Err(invalid());
        }
        let value: SyncReply = serde_json::from_slice(&reply.body).map_err(|_| invalid())?;
        if value.assignment.is_some() != assignment
            || value.version != 1
            || value.session_id != session.session_id
            || value.workstation_id != session.workspace.workstation_id
        {
            return Err(invalid());
        }
        Ok(value)
    }

    async fn check(&mut self, task: Assignment) -> io::Result<bool> {
        let session = self.session.as_ref().ok_or_else(invalid)?;
        let mut reconnect = Reconnect::new(session.workspace.clone(), task);
        let request = reconnect.begin(Some(session)).ok_or_else(invalid)?;
        let reply = self
            .call(
                "workstations/sync",
                Some(&json!({"version":1,"assignmentId":request.assignment_id()})),
            )
            .await?;
        if reply.status == 409 && reply.value()?["code"] == "ASSIGNMENT_CHANGED" {
            self.transferred.insert(request.assignment_id().to_owned());
            return Ok(false);
        }
        let value = self.matches(&reply, true)?;
        let body = value.assignment.ok_or_else(invalid)?.get().as_bytes();
        Ok(reconnect.finish(
            request,
            self.session.as_ref(),
            Lookup::Success { version: 1, body },
        ))
    }

    async fn sync(&mut self) -> io::Result<bool> {
        let mut body = json!({"version":1});
        if self.config.recovery_sync {
            body["recovery"] = json!(true);
        }
        let beat = self.call("workstations/sync", Some(&body)).await?;
        let snapshot = self.matches(&beat, false)?.recovery;
        if self.config.recovery_sync != snapshot.is_some()
            || snapshot.as_ref().is_some_and(|r| {
                r.version != 1
                    || !videohub_matrix_core::collection::valid_id(&r.key_version)
                    || r.holds.iter().any(|h| {
                        h.reason.is_empty()
                            || !matches!(
                                h.scope.as_str(),
                                "account" | "mock.discovery.page" | "mock.creator.page"
                            )
                    })
            })
        {
            return Err(invalid());
        }
        let changed = self.recovery != snapshot;
        self.recovery = snapshot;
        self.transferred.clear();
        for task in self.ledger.assignments()? {
            let id = task.assignment_id.clone();
            let ready = self.check(task).await.unwrap_or(false);
            if self.session.is_none() {
                return Err(invalid());
            }
            self.ledger.set_ready(&id, ready)?;
        }
        Ok(changed)
    }

    pub(super) async fn run(&mut self) -> io::Result<()> {
        let mut backoff = 1;
        while let Err(error) = self.register().await {
            // Never rotate a session on an ambiguous response or an explicit denial.
            if !self.config.recovery_sync || error.kind() != io::ErrorKind::NotConnected {
                tracing::warn!(event = "registration_pending");
                return std::future::pending().await;
            }
            tokio::time::sleep(Duration::from_secs(backoff)).await;
            backoff = (backoff * 2).min(30);
        }
        let mut next = tokio::time::Instant::now();
        loop {
            if self.session.is_none() {
                return std::future::pending().await;
            }
            let sync = self.sync().await;
            if sync.is_err() {
                self.recovery = None;
                self.ledger.pause()?;
                next = tokio::time::Instant::now();
            } else if sync? || tokio::time::Instant::now() >= next {
                if let Some(claim) = self.config.claim.take()
                    && self.claim(&claim).await.is_err()
                {
                    tracing::warn!(event = "claim_pending");
                }
                for job in self.ledger.pending()? {
                    if self.session.is_none() {
                        break;
                    }
                    if self.process(job).await.is_err() {
                        tracing::warn!(event = "collection_pending");
                    }
                }
                next = tokio::time::Instant::now() + Duration::from_secs(15);
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }

    pub(super) async fn logout(&mut self) -> io::Result<()> {
        self.ledger.pause()?;
        if self.session.is_some() {
            let reply = self
                .call("workstations/logout", Some(&json!({"version":1})))
                .await?;
            if reply.status != 200
                || serde_json::from_slice::<Value>(&reply.body).map_err(|_| invalid())?
                    != json!({"version":1,"result":"LOGGED_OUT"})
            {
                return Err(invalid());
            }
            self.session = None;
        }
        Ok(())
    }
}
