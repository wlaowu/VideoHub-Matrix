//! Tauri supplies no URLs, workspace paths, tokens or task data from JavaScript.
use super::{
    Action, View,
    identity::{Config, install_path, workspace},
    request,
};
use std::{
    io,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
};

pub struct Host {
    root: PathBuf,
    organization_id: String,
    child: Mutex<Option<Child>>,
    #[cfg(debug_assertions)]
    lab: bool,
}
impl Host {
    pub async fn station_profile(
        &self,
        stamp: &str,
        command: super::ProfileCommand,
    ) -> Result<View, String> {
        let before = self.dispatch(Action::Snapshot, None).await?;
        before.check_profile(stamp, &command)?;
        let result = super::station_profile(&self.root, stamp, command).await?;
        if result.instance != before.instance
            || result.organization_id != self.organization_id
            || result.workstation_id != before.workstation_id
        {
            return Err("stale".into());
        }
        Ok(result)
    }

    pub async fn collection_action(
        &self,
        stamp: &str,
        command: serde_json::Value,
    ) -> Result<super::CollectionView, String> {
        let current = self.dispatch(Action::Snapshot, None).await?;
        if current.stamp != stamp {
            return Err("stale".into());
        }
        let result = super::collection_action(&self.root, stamp, command).await?;
        let latest = self.dispatch(Action::Snapshot, None).await?;
        if latest.instance != current.instance
            || latest.phase != super::Phase::Connected
            || latest.workstation_id != current.workstation_id
            || current.workstation_id.as_ref() != Some(&result.workstation_id)
        {
            return Err("stale".into());
        }
        Ok(result)
    }

    pub fn configured() -> io::Result<Option<Self>> {
        #[cfg(debug_assertions)]
        if let Some(path) = std::env::var_os("VIDEOHUB_PAIRING_WORKSPACE") {
            let config = Config::lab()?;
            let root = PathBuf::from(path);
            if !root.is_absolute() || workspace().is_ok_and(|p| p == root) {
                return Err(super::invalid());
            }
            return Ok(Some(Self {
                root,
                organization_id: config.settings.organization_id,
                child: Mutex::new(None),
                lab: true,
            }));
        }
        if !install_path()?.try_exists()? {
            return Ok(None);
        }
        let config = Config::installed()?;
        Ok(Some(Self {
            root: workspace()?,
            organization_id: config.settings.organization_id,
            child: Mutex::new(None),
            #[cfg(debug_assertions)]
            lab: false,
        }))
    }
    pub fn launch(&self) -> io::Result<()> {
        let mut child = self.child.lock().map_err(|_| super::invalid())?;
        if let Some(c) = child.as_mut()
            && c.try_wait()?.is_none()
        {
            return Ok(());
        }
        if !crate::transport::is_stopped(&self.root)? {
            return Ok(());
        }
        let program =
            std::env::current_exe()?.with_file_name(concat!(env!("CARGO_PKG_NAME"), ".exe"));
        let mut cmd = Command::new(program);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        #[cfg(debug_assertions)]
        if self.lab {
            cmd.arg("--station-lab").arg(&self.root);
        } else {
            cmd.arg("--station");
        }
        #[cfg(not(debug_assertions))]
        cmd.arg("--station");
        *child = Some(
            cmd.stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?,
        );
        Ok(())
    }

    pub async fn dispatch(&self, action: Action, stamp: Option<String>) -> Result<View, String> {
        let view = if action == Action::Retry && stamp.is_none() {
            self.launch().map_err(|_| "unavailable")?;
            request(&self.root, Action::Snapshot, None).await?
        } else {
            request(&self.root, action, stamp).await?
        };
        if view.organization_id != self.organization_id {
            return Err("stale".into());
        }
        Ok(view)
    }
}
