use crate::{Client, Reply, transport};
use std::{
    io,
    path::Path,
    process::{Command, Stdio},
    sync::{Arc, OnceLock},
};
use tokio::time::{Duration, sleep, timeout};

pub const MISSING_STORE: u8 = 20;
pub const INVALID_STORE: u8 = 21;
pub const IN_USE: u8 = 22;
pub const BUSY_STORE: u8 = 23;

impl Client {
    pub async fn connect_or_launch(&mut self, program: &Path) -> Reply {
        match self.connect().await {
            Err(code) if code == "unavailable" => {}
            result => return result,
        }
        // A busy writer could be starting or blocked in SQLite. Do not spawn a
        // replacement while its ownership is unresolved.
        if !transport::is_stopped(&self.directory).map_err(|_| "storage")?
            || self.child_exit.as_ref().is_some_and(|s| s.get().is_none())
        {
            return Err("unavailable".into());
        }
        let mut command = Command::new(program);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let mut child = command
            .arg("--lab")
            .arg(&self.directory)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| match error.kind() {
                io::ErrorKind::NotFound => "workerMissing",
                _ => "startupFailed",
            })?;
        let status = Arc::new(OnceLock::new());
        self.child_exit = Some(status.clone());
        // Reap only this child. Pass allowlisted categories, never child output.
        std::thread::spawn(move || {
            if let Ok(exit) = child.wait() {
                let _ = status.set(exit.code().unwrap_or(-1));
            }
        });
        timeout(Duration::from_secs(6), async {
            loop {
                sleep(Duration::from_millis(70)).await;
                match self.connect().await {
                    Err(code) if code == "unavailable" => {}
                    result => return result,
                }
                if let Some(&exit) = self.child_exit.as_ref().and_then(|s| s.get()) {
                    match u8::try_from(exit) {
                        Ok(IN_USE) => continue,
                        Ok(BUSY_STORE) => return Err("storageBusy".into()),
                        Ok(MISSING_STORE) => return Err("storageMissing".into()),
                        Ok(INVALID_STORE) => return Err("storage".into()),
                        _ => return Err("startupFailed".into()),
                    }
                }
            }
        })
        .await
        .map_err(|_| "unavailable")?
    }
}
