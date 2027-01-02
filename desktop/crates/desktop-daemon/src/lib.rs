//! Independent device and simulation workers share the local single-writer transport.
mod client;
#[cfg(debug_assertions)]
mod collection;
mod diagnostics;
pub mod foundation;
mod launch;
pub mod pairing;
mod receipt;
pub use client::Client;
pub use launch::{BUSY_STORE, IN_USE, INVALID_STORE, MISSING_STORE};
mod transport;

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::io;
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::time::{Instant, sleep_until, timeout};
use transport::{Endpoint, Listener};
use videohub_matrix_core::simulation::{Command, Snapshot, Status, TaskError, TaskStore};

const DEADLINE: Duration = Duration::from_secs(3);
const STEP: Duration = Duration::from_millis(500);
const VERSION: u32 = 2;
type Reply = Result<Snapshot, String>;
type Outcome = Result<Snapshot, TaskError>;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Request {
    version: u32,
    token: String,
    command: Value,
}

pub fn parse_command(value: Value) -> Result<Option<Command>, &'static str> {
    if value == json!({"type":"shutdown"}) {
        return Ok(None);
    }
    let command: Command = serde_json::from_value(value).map_err(|_| "invalid")?;
    command.validate().map_err(|e| e.code())?;
    Ok(Some(command))
}

async fn read_frame<T: DeserializeOwned>(
    socket: &mut (impl AsyncReadExt + Unpin),
    limit: u32,
) -> io::Result<T> {
    read_sized_frame(socket, limit)
        .await
        .map(|(_, value)| value)
}
async fn read_sized_frame<T: DeserializeOwned>(
    socket: &mut (impl AsyncReadExt + Unpin),
    limit: u32,
) -> io::Result<(u32, T)> {
    let size = socket.read_u32().await?;
    if size == 0 || size > limit {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = vec![0; size as usize];
    socket.read_exact(&mut bytes).await?;
    Ok((size, serde_json::from_slice(&bytes)?))
}

async fn write_frame(
    socket: &mut (impl AsyncWriteExt + Unpin),
    data: &impl Serialize,
) -> io::Result<()> {
    let bytes = serde_json::to_vec(data)?;
    socket
        .write_u32(
            bytes
                .len()
                .try_into()
                .map_err(|_| io::ErrorKind::InvalidInput)?,
        )
        .await?;
    socket.write_all(&bytes).await
}

// Execute synchronous SQLite calls on the blocking pool. The loop owns exactly
// one store and waits for each commit before processing the next command.
async fn apply(store: TaskStore, action: Option<Command>) -> io::Result<(TaskStore, Outcome)> {
    tokio::task::spawn_blocking(move || {
        let mut store = store;
        let result = match action {
            Some(command) => store.execute(command),
            None => store.tick(),
        };
        (store, result)
    })
    .await
    .map_err(io::Error::other)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Pace {
    Idle,
    Running,
    Busy(Duration),
    Fault,
}

impl Pace {
    fn from_snapshot(snapshot: &Snapshot) -> Self {
        if snapshot.tasks.iter().any(|t| t.status == Status::Running) {
            Self::Running
        } else {
            Self::Idle
        }
    }

    fn delay(self) -> Option<Duration> {
        match self {
            Self::Idle | Self::Fault => None,
            Self::Running => Some(STEP),
            Self::Busy(delay) => Some(delay),
        }
    }

    // Only a rolled-back simulation step is retried. A manual command is
    // attempted once, even if the database becomes writable a moment later.
    fn after_tick(self, result: &Outcome) -> Self {
        match result {
            Ok(snapshot) => Self::from_snapshot(snapshot),
            Err(TaskError::StorageBusy) => Self::Busy(match self {
                Self::Busy(delay) => (2 * delay).min(Duration::from_secs(2)),
                _ => STEP,
            }),
            Err(_) => Self::Fault,
        }
    }

    fn blocked(self, action: &Option<Command>) -> Option<TaskError> {
        match (self, action) {
            (Self::Fault, Some(_)) => Some(TaskError::Storage),
            // A reserved write lock permits reads. Don't display a stalled
            // queue as running once two consecutive checkpoints have failed.
            (Self::Busy(delay), Some(Command::Snapshot)) if delay > STEP => {
                Some(TaskError::StorageBusy)
            }
            _ => None,
        }
    }
}

pub async fn serve(directory: &Path) -> io::Result<()> {
    let ownership = transport::claim(directory)?;
    #[cfg(debug_assertions)]
    let fresh = ownership.is_fresh();
    let store = ownership.open_store()?;
    let endpoint = Endpoint::for_workspace(directory)?;
    #[cfg(debug_assertions)]
    if let Some(value) = std::env::var_os("VIDEOHUB_COLLECTION_LAB") {
        let mut lab = collection::Station::open(directory, fresh, &endpoint.workspace_id, &value)?;
        let result = tokio::select! {
            result = serve_ipc(directory,store,endpoint) => result,
            result = lab.run() => result,
        };
        lab.logout().await?;
        return result;
    }
    serve_ipc(directory, store, endpoint).await
}

async fn serve_ipc(directory: &Path, mut store: TaskStore, endpoint: Endpoint) -> io::Result<()> {
    let mut log = diagnostics::Log::new(directory, &endpoint.instance_id);
    let initial = store.execute(Command::Snapshot).map_err(|error| {
        log.record("startup", error.code());
        match error {
            TaskError::StorageBusy => io::ErrorKind::ResourceBusy,
            _ => io::ErrorKind::InvalidData,
        }
    })?;
    log.observe(&initial);
    let mut pace = Pace::from_snapshot(&initial);
    let mut listener = Listener::bind(directory, &endpoint)?;
    endpoint.publish(directory)?;
    tracing::info!(event = "ready", version = VERSION);
    log.record("startup", "ready");
    let mut next = Instant::now() + STEP;
    loop {
        let mut stream = tokio::select! {
            _ = sleep_until(next), if pace.delay().is_some() => {
                let (db, reply) = apply(store, None).await?;
                store = db;
                match &reply {
                    Err(error) => log.record("tick", error.code()),
                    Ok(_) if matches!(pace, Pace::Busy(_)) => log.record("tick", "recovered"),
                    Ok(_) => {}
                }
                if let Ok(snapshot) = &reply {
                    log.observe(snapshot);
                }
                pace = pace.after_tick(&reply);
                if let Some(delay) = pace.delay() {
                    next = Instant::now() + delay;
                }
                continue;
            }
            stream = listener.accept() => stream?,
        };
        let Ok(Ok(request)) = timeout(DEADLINE, read_frame::<Request>(&mut stream, 2048)).await
        else {
            continue;
        };
        if request.token != endpoint.token {
            continue;
        }
        let mut stop = false;
        let reply = if request.version != VERSION {
            Err("protocol".to_owned())
        } else {
            match parse_command(request.command) {
                Err(code) => Err(code.to_owned()),
                Ok(action) if let Some(error) = pace.blocked(&action) => {
                    Err(error.code().to_owned())
                }
                Ok(action) => {
                    let shutdown = action.is_none();
                    let operation = match &action {
                        Some(Command::Snapshot) => "snapshot",
                        Some(Command::Start { .. }) => "start",
                        Some(Command::Resume { .. }) => "resume",
                        Some(Command::Pause { .. }) => "pause",
                        None => "shutdown",
                    };
                    let command = action.unwrap_or(Command::Snapshot);
                    let write = command != Command::Snapshot;
                    let (db, reply) = apply(store, Some(command)).await?;
                    store = db;
                    // A busy reader can recover, so keep serving until a later
                    // shutdown. A permanent read failure has no valid final
                    // snapshot. Report the failure and release ownership.
                    stop = shutdown && matches!(reply, Ok(_) | Err(TaskError::Storage));
                    match &reply {
                        Ok(snapshot) if write => {
                            if pace != Pace::Running {
                                next = Instant::now() + STEP;
                            }
                            if matches!(pace, Pace::Busy(_)) {
                                log.record(operation, "recovered");
                            }
                            log.observe(snapshot);
                            pace = Pace::from_snapshot(snapshot);
                        }
                        Err(error) => {
                            log.record(operation, error.code());
                            if matches!(error, TaskError::Storage) {
                                pace = Pace::Fault;
                            }
                        }
                        Ok(_) => {}
                    }
                    reply.map_err(|e| e.code().to_owned())
                }
            }
        };
        let _ = timeout(DEADLINE, async {
            write_frame(&mut stream, &reply).await?;
            stream.read_u8().await
        })
        .await;
        if stop {
            if reply.is_ok() {
                log.record("shutdown", "stopped");
            }
            tracing::info!(event = "shutdown");
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_busy_ticks_back_off_and_faults_still_allow_shutdown() {
        let mut pace = Pace::Running;
        for delay_ms in [500, 1000, 2000, 2000] {
            pace = pace.after_tick(&Err(TaskError::StorageBusy));
            assert_eq!(pace.delay(), Some(Duration::from_millis(delay_ms)));
        }
        assert_eq!(
            pace.blocked(&Some(Command::Snapshot)).unwrap().code(),
            "storageBusy"
        );
        assert!(pace.blocked(&None).is_none());
        let committed = Snapshot {
            version: 1,
            tasks: vec![],
        };
        assert_eq!(pace.after_tick(&Ok(committed)), Pace::Idle);
        let fault = pace.after_tick(&Err(TaskError::Storage));
        assert_eq!(fault.delay(), None);
        assert_eq!(
            fault.blocked(&Some(Command::Snapshot)).unwrap().code(),
            "storage"
        );
        assert!(fault.blocked(&None).is_none());
    }

    #[tokio::test]
    async fn foreign_or_outdated_connections_cannot_submit_work() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("isolated");
        let endpoint_path = path.clone();
        let server = tokio::spawn(async move { serve(&endpoint_path).await });
        let endpoint = timeout(DEADLINE, async {
            loop {
                if let Ok(endpoint) = Endpoint::read(&path) {
                    break endpoint;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        let mut request = Request {
            version: VERSION,
            token: "stale".to_owned(),
            command: json!({"type":"start","id":"other","total":5}),
        };
        let mut unauthorized = endpoint.connect(&path).await.unwrap();
        write_frame(&mut unauthorized, &request).await.unwrap();
        assert!(
            timeout(DEADLINE, read_frame::<Reply>(&mut unauthorized, 2048))
                .await
                .unwrap()
                .is_err()
        );
        request.token = endpoint.token.clone();
        request.version += 1;
        let mut incompatible = endpoint.connect(&path).await.unwrap();
        write_frame(&mut incompatible, &request).await.unwrap();
        assert_eq!(
            read_frame::<Reply>(&mut incompatible, 2048)
                .await
                .unwrap()
                .unwrap_err(),
            "protocol"
        );
        incompatible.write_u8(1).await.unwrap();
        let mut client = Client::new(path);
        client.connect().await.unwrap();
        let snapshot = client.request(json!({"type":"shutdown"})).await.unwrap();
        assert!(snapshot.tasks.is_empty());
        timeout(DEADLINE, server).await.unwrap().unwrap().unwrap();
    }
}
