use crate::{DEADLINE, Reply, Request, VERSION, parse_command, read_frame, transport, write_frame};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, OnceLock},
};
use tokio::{
    io::AsyncWriteExt,
    time::{Duration, sleep, timeout},
};

struct Binding {
    instance: String,
    workspace: String,
}

pub struct Client {
    pub(super) directory: PathBuf,
    binding: Option<Binding>,
    pub(super) child_exit: Option<Arc<OnceLock<i32>>>,
}

impl Client {
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            binding: None,
            child_exit: None,
        }
    }

    pub fn instance_id(&self) -> Option<&str> {
        self.binding.as_ref().map(|b| b.instance.as_str())
    }

    pub fn workspace_id(&self) -> Option<&str> {
        self.binding.as_ref().map(|b| b.workspace.as_str())
    }

    // Only a successful explicit handshake may bind a different worker.
    pub async fn connect(&mut self) -> Reply {
        let (snapshot, binding) = self.exchange(json!({"type":"snapshot"}), None).await?;
        self.binding = Some(binding);
        Ok(snapshot)
    }

    async fn exchange(
        &self,
        command: Value,
        expected: Option<&Binding>,
    ) -> Result<(videohub_matrix_core::simulation::Snapshot, Binding), String> {
        let exchange = async {
            let endpoint = transport::Endpoint::read(&self.directory).map_err(|_| "unavailable")?;
            if expected.is_some_and(|b| {
                b.instance != endpoint.instance_id || b.workspace != endpoint.workspace_id
            }) {
                return Err("sessionChanged".to_owned());
            }
            let mut stream = endpoint
                .connect(&self.directory)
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
            let reply: Reply = read_frame(&mut stream, 32 * 1024)
                .await
                .map_err(|_| "unavailable")?;
            // Windows keeps its pipe open until the final response byte was read.
            let _ = stream.write_u8(1).await;
            let snapshot = reply?;
            if endpoint.workspace_id.is_empty() {
                return Err("protocol".into());
            }
            snapshot.validate().map_err(|_| "protocol")?;
            Ok((
                snapshot,
                Binding {
                    instance: endpoint.instance_id,
                    workspace: endpoint.workspace_id,
                },
            ))
        };
        timeout(DEADLINE, exchange)
            .await
            .map_err(|_| "unavailable")?
    }

    pub async fn request(&self, command: Value) -> Reply {
        let shutdown = parse_command(command.clone())?.is_none();
        let binding = self.binding.as_ref().ok_or("unavailable")?;
        let result = self.exchange(command, Some(binding)).await;
        if !shutdown {
            return result.map(|(snapshot, _)| snapshot);
        }
        let (snapshot, _) = result.map_err(|code| match code.as_str() {
            "unavailable" => "shutdownPending".to_owned(),
            _ => code,
        })?;
        // The last snapshot is sent before the worker drops the database and lock.
        self.wait_stopped(DEADLINE).await?;
        Ok(snapshot)
    }

    async fn wait_stopped(&self, limit: Duration) -> Result<(), String> {
        timeout(limit, async {
            while !self.stopped()? {
                sleep(Duration::from_millis(25)).await;
            }
            Ok::<_, String>(())
        })
        .await
        .map_err(|_| "shutdownPending")?
    }

    pub fn stopped(&self) -> Result<bool, String> {
        // For a worker we launched, also wait for the OS process handle. For
        // reattached workers, only the verified single-writer lock proves release.
        if self
            .child_exit
            .as_ref()
            .is_some_and(|status| status.get().is_none())
        {
            return Ok(false);
        }
        transport::is_stopped(&self.directory).map_err(|_| "shutdownPending".to_owned())
    }

    pub async fn shutdown_if_running(&self) -> Result<(), String> {
        if self.stopped()? {
            return Ok(());
        }
        // The endpoint can disappear slightly before the last lock is released.
        // Recheck the actual owner without sending a second shutdown command.
        match self.request(json!({"type":"shutdown"})).await {
            Ok(_) => Ok(()),
            Err(code) if matches!(code.as_str(), "unavailable" | "shutdownPending") => {
                self.wait_stopped(Duration::from_millis(200)).await
            }
            Err(code) => Err(code),
        }
    }
}
