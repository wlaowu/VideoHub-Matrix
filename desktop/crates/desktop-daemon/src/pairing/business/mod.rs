//! A short-lived actor bound to the original authenticated device session.
mod model;
mod orders;
mod provider;
use super::{Access, Device, Phase, View, valid_id};
pub use model::CollectionView;
use model::{Action, Settings, Source};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use time::OffsetDateTime;
use tokio::{
    sync::{Notify, OwnedSemaphorePermit, Semaphore, mpsc, oneshot, watch},
    time::{Instant, timeout},
};
use uuid::Uuid;
use videohub_matrix_core::collection::{Intent, Ledger};

pub(super) const LIMIT: Duration = Duration::from_secs(24);
type Outcome<T> = Result<T, &'static str>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    action: String,
    stamp: String,
    command: Action,
}

pub(super) struct Request {
    input: Input,
    reply: oneshot::Sender<Outcome<CollectionView>>,
    _slot: OwnedSemaphorePermit,
}

pub(super) fn submit(
    tx: &mpsc::Sender<Request>,
    message: Value,
    view: &View,
    slot: &Arc<Semaphore>,
) -> impl Future<Output = Outcome<CollectionView>> + Send + 'static {
    let queued = (|| {
        let input: Input = serde_json::from_value(message).map_err(|_| "invalid")?;
        if input.action != "collection_action" || !input.command.valid() {
            return Err("invalid");
        }
        if input.stamp != view.stamp {
            return Err("stale");
        }
        if view.phase != Phase::Connected || !view.can_logout {
            return Err("denied");
        }
        let (reply, answer) = oneshot::channel();
        let _slot = slot.clone().try_acquire_owned().map_err(|_| "busy")?;
        tx.try_send(Request {
            input,
            reply,
            _slot,
        })
        .map_err(|_| "busy")?;
        Ok(answer)
    })();
    async move {
        timeout(LIMIT, queued?)
            .await
            .map_err(|_| "unavailable")?
            .map_err(|_| "unavailable")?
    }
}

pub(super) struct Service {
    base: String,
    root: PathBuf,
    binding: String,
    client: reqwest::Client,
    access: Access,
    state: watch::Receiver<View>,
    refresh: Arc<Notify>,
    cached: Option<(Instant, String, CollectionView)>,
    recheck: Option<Instant>,
    deferred: std::collections::HashMap<String, orders::Deferred>,
}

impl Service {
    pub fn new(root: &Path, d: &Device<'_>, access: Access) -> io::Result<Self> {
        use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
        let origin = &d.config.settings.root;
        let purpose = format!("{}\n{}", origin, d.proof.public_key()?);
        let hash = ring::digest::digest(&ring::digest::SHA256, purpose.as_bytes());
        Ok(Self {
            root: root.to_owned(),
            binding: URL_SAFE_NO_PAD.encode(hash),
            base: format!("{origin}/api/account/v1"),
            client: d.api.client.clone(),
            access,
            state: d.view.subscribe(),
            refresh: d.refresh.clone(),
            cached: None,
            deferred: Default::default(),
            recheck: None,
        })
    }

    pub async fn run(&mut self, requests: &mut mpsc::Receiver<Request>) {
        if self
            .state
            .wait_for(|v| v.phase == Phase::Connected)
            .await
            .is_err()
        {
            return;
        }
        // Old workstations do not need a service call to install collection.
        let mode = if self.base.starts_with("http://") {
            "mock"
        } else {
            "tikhub"
        };
        if self.path(mode).is_file() && self.reconcile(mode, true).await.is_err() {
            self.schedule(30_000);
        }
        loop {
            let due = self.recheck.unwrap_or_else(Instant::now);
            let request = tokio::select! {
              r=requests.recv()=>r,
              _=tokio::time::sleep_until(due), if self.recheck.is_some()=>{
                  self.recheck=None;
                  self.cached=None;
                  if self.reconcile(mode,false).await.is_err(){self.schedule(30_000)}
                  continue
              }
            };
            let Some(Request {
                input,
                reply,
                _slot,
            }) = request
            else {
                break;
            };
            if reply.is_closed() {
                continue;
            }
            let result = if input.stamp != self.state.borrow().stamp {
                Err("stale")
            } else {
                self.perform(input.command).await
            };
            let _ = reply.send(result);
        }
    }

    fn path(&self, provider: &str) -> PathBuf {
        self.root
            .join(format!("native-collection-{provider}.sqlite3"))
    }

    fn current(&self) -> Outcome<()> {
        let v = self.state.borrow();
        let binding = &self.access.session.workspace;
        if self.access.expiry <= OffsetDateTime::now_utc()
            || v.phase != Phase::Connected
            || !v.can_logout
            || v.workstation_id.as_deref() != Some(&binding.workstation_id)
            || v.organization_id != binding.organization_id
        {
            return Err("stale");
        }
        Ok(())
    }

    fn permit(&self, endpoint: &str, version: &str) -> Outcome<()> {
        self.current()?;
        let state = self.state.borrow();
        if state.key_version.as_deref() != Some(version)
            || state.policy_unavailable
            || state.holds.iter().any(|s| {
                s == endpoint
                    || !matches!(
                        s.as_str(),
                        "mock.creator.page"
                            | "mock.creator.profile"
                            | "mock.catalog.page"
                            | "mock.discovery.page"
                    )
            })
        {
            return Err("denied");
        }
        Ok(())
    }

    async fn call(&self, path: &str, body: Option<Value>) -> Outcome<(u16, Vec<u8>)> {
        self.transmit(path, body, None).await
    }
    async fn transmit(
        &self,
        path: &str,
        body: Option<Value>,
        limit: Option<(&Ledger, &str)>,
    ) -> Outcome<(u16, Vec<u8>)> {
        self.current()?;
        let url = format!("{}/{path}", self.base);
        let req = if let Some(v) = body {
            self.client
                .post(url)
                .header("Content-Type", "application/json")
                .body(v.to_string())
        } else {
            self.client.get(url)
        };
        let mut res = req
            .bearer_auth(&self.access.token)
            .timeout(Duration::from_secs(8))
            .send()
            .await
            .map_err(|_| "unavailable")?;
        let status = res.status().as_u16();
        if status == 429
            && let Some((db, endpoint)) = limit
            && let Some(header) = res
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok())
        {
            let until = crate::receipt::retry_at(
                orders::now_ms().map_err(|_| "unavailable")?,
                Some(header),
            );
            let scope = if res
                .headers()
                .get("x-ratelimit-scope")
                .is_some_and(|v| v == "endpoint")
            {
                endpoint
            } else {
                "account"
            };
            db.extend_wait(scope, until.min(253_402_300_799_999))
                .map_err(|_| "unavailable")?;
        }
        let mut bytes = vec![];
        while let Some(c) = res.chunk().await.map_err(|_| "unavailable")? {
            if bytes.len() + c.len() > 3 * 1024 * 1024 {
                return Err("invalid");
            }
            bytes.extend_from_slice(&c);
        }
        Ok((status, bytes))
    }

    fn failure(status: u16) -> &'static str {
        match status {
            401 => "stale",
            403 => "denied",
            409 | 429 => "busy",
            400 => "invalid",
            _ => "unavailable",
        }
    }
    async fn read(&self, path: &str, body: Option<Value>) -> Outcome<Value> {
        let (status, bytes) = self.call(path, body).await?;
        if status != 200 {
            return Err(Self::failure(status));
        }
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid")?;
        if data["version"] != 1 || data.get("code").is_some() {
            return Err("invalid");
        }
        Ok(data)
    }

    async fn workspace(&mut self) -> Outcome<CollectionView> {
        let (status, bytes) = self.call("collection/workspace", None).await?;
        if status != 200 {
            return Err(Self::failure(status));
        }
        self.current()?;
        let view = CollectionView::parse(&bytes, &self.access.session.workspace.workstation_id)?;
        match view.provider.as_str() {
            "mock" if cfg!(debug_assertions) && self.base.starts_with("http://") => {}
            "tikhub" if self.base.starts_with("https://") => {}
            "disabled" => self.deferred.clear(),
            _ => {
                self.deferred.clear();
                return Err("disabled");
            }
        }
        if view.creators.iter().any(|row| {
            row.assignment_id.as_ref().is_some_and(|id| {
                !self
                    .state
                    .borrow()
                    .assignments
                    .iter()
                    .any(|a| a.assignment_id == *id && a.creator_uid == row.uid)
            })
        }) {
            self.refresh.notify_one();
            return Err("stale");
        }
        Ok(view)
    }

    fn ledger(&self, mode: &str) -> Outcome<Ledger> {
        let path = self.path(mode);
        let binding = &self.access.session.workspace;
        let fresh = match crate::transport::checked_metadata(&path) {
            Ok(m) if m.is_file() => false,
            Err(e) if e.kind() == io::ErrorKind::NotFound => true,
            _ => return Err("unavailable"),
        };
        let device = format!("{mode}-{}", self.binding);
        let ledger = Ledger::open(
            &path,
            fresh,
            &binding.workspace_id,
            &binding.organization_id,
            &device,
            &[],
        )
        .map_err(|_| "unavailable")?;
        ledger
            .bind(
                binding.workstation_id.clone(),
                self.access.session.session_id.clone(),
            )
            .map_err(|_| "denied")?;
        ledger
            .activate_assignments(&self.state.borrow().assignments)
            .map_err(|_| "invalid")?;
        Ok(ledger)
    }

    async fn perform(&mut self, action: Action) -> Outcome<CollectionView> {
        self.current()?;
        if matches!(action, Action::Snapshot {})
            && let Some((at, stamp, view)) = &self.cached
            && stamp == &self.state.borrow().stamp
            && at.elapsed() < Duration::from_secs(30)
        {
            return Ok(view.clone());
        }
        self.cached = None;
        let mut view = self.workspace().await?;
        if view.provider == "disabled" {
            if !matches!(action, Action::Snapshot {}) {
                return Err("disabled");
            }
            view.settings = Some(Settings {
                auto_collect: false,
            });
            self.cached = Some((
                Instant::now(),
                self.state.borrow().stamp.clone(),
                view.clone(),
            ));
            return Ok(view);
        }
        let mut ledger = self.ledger(&view.provider)?;
        self.annotate(&mut view, &ledger)?;
        let auto = ledger
            .auto_collect(if let Action::Settings { auto_collect } = action {
                Some(auto_collect)
            } else {
                None
            })
            .map_err(|_| "unavailable")?;
        let mut preview = None;
        if !matches!(action, Action::Snapshot {} | Action::Settings { .. }) {
            let mode = view.provider.clone();
            preview = self.execute(&mut ledger, &view, action, auto).await?;
            view = self.workspace().await?;
            if view.provider != mode {
                return Err("stale");
            }
            self.annotate(&mut view, &ledger)?;
            if let Some(p) = preview {
                let authoritative = view.profile(&p.sec_user_id).ok_or("unavailable")?;
                if authoritative.uid != p.uid {
                    return Err("invalid");
                }
                preview = Some(authoritative);
            }
        }
        view.settings = Some(Settings { auto_collect: auto });
        self.cached = Some((
            Instant::now(),
            self.state.borrow().stamp.clone(),
            view.clone(),
        ));
        view.preview = preview;
        Ok(view)
    }
}
