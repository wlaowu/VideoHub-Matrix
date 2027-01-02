//! Separate Windows process startup from the first HTTP exchange. The
//! diagnostic marker is public and optional; never read the IPC credential.
use super::{TcpListener, Wire, Worker, incoming_from};
use serde_json::Value;
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::time::sleep;
use uuid::Uuid;

const STARTUP_LIMIT: Duration = Duration::from_secs(30);
const POLL: Duration = Duration::from_millis(20);

pub(super) struct Startup {
    log: PathBuf,
    previous: Option<Uuid>,
}

fn latest_ready(log: &Path) -> Option<Uuid> {
    let records = match fs::read_to_string(log) {
        Ok(records) => records,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return None,
        Err(err) => panic!("cannot check worker startup: {:?}", err.kind()),
    };
    records.lines().rev().find_map(|line| {
        let event: Value = serde_json::from_str(line).ok()?;
        if event["source"] != "videohub-lab-v1"
            || event["operation"] != "startup"
            || event["code"] != "ready"
        {
            return None;
        }
        Uuid::try_parse(event["instance"].as_str()?).ok()
    })
}

impl Startup {
    pub(super) fn before_spawn(root: &Path) -> Self {
        let log = root.join("diagnostics.jsonl");
        Self {
            previous: latest_ready(&log),
            log,
        }
    }

    async fn ready(&self) {
        while !latest_ready(&self.log).is_some_and(|id| Some(id) != self.previous) {
            sleep(POLL).await;
        }
    }

    pub(super) async fn registration(self, listener: &TcpListener, child: &mut Worker) -> Wire {
        let register = async {
            // The worker races IPC startup and registration. Never hold a
            // connected client waiting for the marker: its own timeout is 2s.
            let accepted = tokio::select! {
                biased;
                socket = listener.accept() => Some(socket.unwrap().0),
                () = self.ready() => None,
                _ = sleep(STARTUP_LIMIT) => panic!("worker startup timed out after 30s"),
            };
            incoming_from(listener, accepted).await
        };
        tokio::pin!(register);
        loop {
            tokio::select! {
                packet = &mut register => return packet,
                _ = sleep(POLL) => {
                    if let Some(status) = child.0.try_wait().expect("cannot check worker status") {
                        panic!("worker exited before registration: {status}");
                    }
                }
            }
        }
    }
}
