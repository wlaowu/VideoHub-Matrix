//! Only a typed projection leaves the daemon. The instance and revision of
//! the displayed page are required for every mutating action.
use super::{Phase, ProfileCommand, View, business};
use crate::{
    DEADLINE, Request, VERSION, read_frame, read_sized_frame,
    transport::{Endpoint, Listener},
    write_frame,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{io, path::Path};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{mpsc, oneshot, watch},
    time::timeout,
};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Snapshot,
    Retry,
    Reapply,
    SignIn,
    Logout,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Command {
    pub action: Action,
    pub stamp: Option<String>,
}
type Reply = Result<View, String>;
pub(super) type LogoutReceipt = oneshot::Sender<Reply>;

// Logout has a receipt from the owner. Sending into a channel alone cannot
// confirm it: a stream opening or a session change may still be in flight.
pub(super) struct Logout {
    command: Command,
    receipt: LogoutReceipt,
}

pub(super) async fn next_logout(
    requests: &mut mpsc::Receiver<Logout>,
    state: &watch::Sender<View>,
) -> io::Result<LogoutReceipt> {
    loop {
        let Logout { command, receipt } = requests.recv().await.ok_or(io::ErrorKind::BrokenPipe)?;
        if receipt.is_closed() {
            continue;
        }
        if state.borrow().accepts(&command) {
            return Ok(receipt);
        }
        let _ = receipt.send(Err("stale".into()));
    }
}

async fn request_logout(requests: &mpsc::Sender<Logout>, command: Command) -> Reply {
    let (receipt, answer) = oneshot::channel();
    requests
        .try_send(Logout { command, receipt })
        .map_err(|_| "busy")?;
    timeout(DEADLINE, answer)
        .await
        .map_err(|_| "unavailable")?
        .map_err(|_| "unavailable")?
}

const SMALL_FRAME: u32 = 2048;
const COLLECTION_FRAME: u32 = 100 * 1024 + SMALL_FRAME;
fn bounded_command(size: u32, command: &serde_json::Value) -> bool {
    if size <= SMALL_FRAME {
        return true;
    }
    if command["action"] != "collection_action" {
        return false;
    }
    // The outer stamp and IPC session occupy the framing allowance. The
    // original Matrix request is independently bounded including its envelope.
    match command["command"]["action"].as_str() {
        Some("importBatch" | "releaseAssignments" | "assessment") => size <= COLLECTION_FRAME,
        _ => false,
    }
}

const PROFILE_WAIT: std::time::Duration = std::time::Duration::from_secs(30);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProfileInput {
    action: String,
    stamp: String,
    command: ProfileCommand,
}

pub(super) struct ProfileRequest {
    stamp: String,
    pub command: ProfileCommand,
    pub reply: oneshot::Sender<Reply>,
}
impl ProfileRequest {
    // Recheck at the single writer, not only at the socket boundary.
    pub(super) fn current(self, state: &watch::Sender<View>) -> Option<Self> {
        if self.reply.is_closed() {
            return None;
        }
        if let Err(error) = state.borrow().check_profile(&self.stamp, &self.command) {
            let _ = self.reply.send(Err(error.into()));
            return None;
        }
        Some(self)
    }
}

fn submit_profile(
    requests: &mpsc::Sender<ProfileRequest>,
    body: serde_json::Value,
    view: &View,
) -> Result<oneshot::Receiver<Reply>, String> {
    let input: ProfileInput = serde_json::from_value(body).map_err(|_| "invalid")?;
    if input.action != "station_profile" {
        return Err("invalid".into());
    }
    view.check_profile(&input.stamp, &input.command)?;
    let (reply, receive) = oneshot::channel();
    requests
        .try_send(ProfileRequest {
            stamp: input.stamp,
            command: input.command,
            reply,
        })
        .map_err(|_| "busy")?;
    Ok(receive)
}

pub async fn station_profile(directory: &Path, stamp: &str, command: ProfileCommand) -> Reply {
    let (view, instance): (View, _) = exchange(
        directory,
        json!({"action":"station_profile","stamp":stamp,"command":command}),
        PROFILE_WAIT + DEADLINE,
    )
    .await?;
    if view.instance != instance || Uuid::try_parse(&view.stamp).is_err() {
        return Err("stale".into());
    }
    Ok(view)
}

pub(super) async fn listen(
    mut listener: Listener,
    endpoint: Endpoint,
    state: watch::Receiver<View>,
    actions: mpsc::Sender<Command>,
    logouts: mpsc::Sender<Logout>,
    collections: mpsc::Sender<business::Request>,
    profiles: mpsc::Sender<ProfileRequest>,
) -> io::Result<()> {
    let slot = std::sync::Arc::new(tokio::sync::Semaphore::new(1));
    loop {
        let mut stream = listener.accept().await?;
        let Ok(Ok((size, r))) = timeout(
            DEADLINE,
            read_sized_frame::<Request>(&mut stream, COLLECTION_FRAME),
        )
        .await
        else {
            continue;
        };
        if r.version != VERSION || r.token != endpoint.token || !bounded_command(size, &r.command) {
            continue;
        }
        let view = state.borrow().clone();
        if r.command["action"] == "station_profile" {
            let result = submit_profile(&profiles, r.command, &view);
            // Keep snapshot and logout available during HTTP and read-back.
            tokio::spawn(async move {
                let reply = match result {
                    Err(e) => Err(e),
                    Ok(receive) => match timeout(PROFILE_WAIT, receive).await {
                        Ok(Ok(reply)) => reply,
                        _ => Err("unavailable".into()),
                    },
                };
                let _ = timeout(DEADLINE, async {
                    write_frame(&mut stream, &reply).await?;
                    stream.read_u8().await
                })
                .await;
            });
            continue;
        }
        if r.command["action"] == "collection_action" {
            let reply = business::submit(&collections, r.command, &view, &slot);
            // The listener must remain available for status and logout
            // while the caller waits for a potentially slow provider.
            tokio::spawn(async move {
                let reply = reply.await;
                let _ = timeout(DEADLINE, async {
                    write_frame(&mut stream, &reply).await?;
                    stream.read_u8().await
                })
                .await;
            });
            continue;
        }
        let reply: Reply = match serde_json::from_value::<Command>(r.command) {
            Ok(c) if c.action == Action::Snapshot => Ok(view),
            Ok(c) if c.action == Action::Logout && view.accepts(&c) => {
                request_logout(&logouts, c).await
            }
            Ok(c) if view.accepts(&c) => {
                if actions.try_send(c).is_ok() {
                    Ok(view)
                } else {
                    Err("busy".into())
                }
            }
            _ => Err("stale".into()),
        };
        let _ = timeout(DEADLINE, async {
            write_frame(&mut stream, &reply).await?;
            stream.read_u8().await
        })
        .await;
    }
}

impl View {
    pub(super) fn accepts(&self, c: &Command) -> bool {
        if c.stamp.as_ref() != Some(&self.stamp) {
            return false;
        }
        match c.action {
            Action::Snapshot => true,
            Action::Retry => matches!(
                self.phase,
                Phase::Pending
                    | Phase::Storage
                    | Phase::Offline
                    | Phase::Disabled
                    | Phase::Denied
                    | Phase::Connected
            ),
            Action::Reapply => matches!(
                self.phase,
                Phase::Expired | Phase::Rejected | Phase::Unbound | Phase::Lost
            ),
            Action::SignIn => {
                matches!(
                    self.phase,
                    Phase::Invalid | Phase::Conflict | Phase::LoggedOut
                ) || (self.phase == Phase::LogoutPending && !self.can_logout)
            }
            Action::Logout => {
                matches!(
                    self.phase,
                    Phase::Connected | Phase::Offline | Phase::LogoutPending
                ) && self.can_logout
            }
        }
    }
}

pub async fn request(directory: &Path, action: Action, stamp: Option<String>) -> Reply {
    let (view, instance): (View, _) =
        exchange(directory, json!(Command { action, stamp }), DEADLINE).await?;
    if view.instance != instance || Uuid::try_parse(&view.stamp).is_err() {
        return Err("stale".into());
    }
    Ok(view)
}

pub async fn collection_action(
    directory: &Path,
    stamp: &str,
    command: serde_json::Value,
) -> Result<business::CollectionView, String> {
    let (out, _) = exchange(
        directory,
        json!({"action":"collection_action","stamp":stamp,"command":command}),
        business::LIMIT + DEADLINE,
    )
    .await?;
    Ok(out)
}

async fn exchange<T: serde::de::DeserializeOwned>(
    directory: &Path,
    command: serde_json::Value,
    deadline: std::time::Duration,
) -> Result<(T, String), String> {
    timeout(deadline, async {
        let endpoint = Endpoint::read(directory).map_err(|_| "unavailable")?;
        let mut stream = endpoint
            .connect(directory)
            .await
            .map_err(|_| "unavailable")?;
        let request = Request {
            version: VERSION,
            token: endpoint.token,
            command,
        };
        write_frame(&mut stream, &request)
            .await
            .map_err(|_| "unavailable")?;
        let reply: Result<T, String> = read_frame(&mut stream, 4 * 1024 * 1024)
            .await
            .map_err(|_| "unavailable")?;
        let _ = stream.write_u8(1).await;
        Ok((reply?, endpoint.instance_id))
    })
    .await
    .map_err(|_| "unavailable")?
}

#[cfg(test)]
mod collection_bounds {
    use super::*;
    #[test]
    fn scope18_only_typed_collection_bodies_get_the_larger_frame() {
        let batch = json!({"action":"collection_action","command":{"action":"importBatch"}});
        assert!(bounded_command(COLLECTION_FRAME, &batch));
        assert!(!bounded_command(COLLECTION_FRAME + 1, &batch));
        assert!(!bounded_command(
            SMALL_FRAME + 1,
            &json!({"action":"snapshot"})
        ));
        assert!(!bounded_command(
            SMALL_FRAME + 1,
            &json!({"action":"collection_action","command":{"action":"claim"}})
        ));
    }
}
