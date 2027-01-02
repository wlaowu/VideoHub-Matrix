//! Private workspace IPC. Device and simulation workers have separate roots.
use serde::{Deserialize, Serialize};
use std::cell::Cell;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use uuid::Uuid;
use videohub_matrix_core::simulation::{TaskError, TaskStore};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Endpoint {
    // Only v1 endpoints lack this field. v2 handshakes must have an identity.
    #[serde(default, deserialize_with = "read_id")]
    pub workspace_id: String,
    #[serde(deserialize_with = "read_id")]
    pub instance_id: String,
    #[serde(deserialize_with = "read_id")]
    pub token: String,
    #[cfg(windows)]
    #[serde(deserialize_with = "read_id")]
    pipe: String,
}

fn is_v4(id: Uuid) -> bool {
    id.get_version_num() == 4 && id.get_variant() == uuid::Variant::RFC4122
}

fn read_id<'de, D: serde::Deserializer<'de>>(input: D) -> Result<String, D::Error> {
    let value = String::deserialize(input)?;
    if Uuid::try_parse(&value).is_ok_and(is_v4) {
        Ok(value)
    } else {
        Err(serde::de::Error::custom("invalid lab identity"))
    }
}

fn create_workspace_id(root: &Path) -> io::Result<Uuid> {
    use std::io::Write;
    let id = Uuid::new_v4();
    let mut marker = File::create_new(root.join("workspace.id"))?;
    marker.write_all(id.as_bytes())?;
    marker.sync_all()?;
    Ok(id)
}

impl Endpoint {
    // New workspaces already have a marker. Missing files alone never prove
    // this is a v1 workspace eligible for a one-time identity upgrade.
    pub fn for_workspace(root: &Path) -> io::Result<Self> {
        // A missing session can be recreated. Never replace a conflicting or
        // unreadable one, or pending requests could be bound to the wrong queue.
        let previous = match Self::read(root) {
            Ok(endpoint) => Some(endpoint.workspace_id),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(_) => return Err(io::ErrorKind::InvalidData.into()),
        };
        let path = root.join("workspace.id");
        let id = match check_file(&path) {
            Ok(()) => {
                if fs::metadata(&path)?.len() != 16 {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                let id =
                    Uuid::from_slice(&fs::read(path)?).map_err(|_| io::ErrorKind::InvalidData)?;
                if !is_v4(id)
                    || previous
                        .as_deref()
                        .is_some_and(|old| !old.is_empty() && Uuid::try_parse(old).ok() != Some(id))
                {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                id
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                if previous.as_deref() != Some("") {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                create_workspace_id(root)?
            }
            Err(e) => return Err(e),
        };
        Ok(Self {
            workspace_id: id.to_string(),
            instance_id: Uuid::new_v4().to_string(),
            token: Uuid::new_v4().to_string(),
            #[cfg(windows)]
            pipe: Uuid::new_v4().to_string(),
        })
    }
}

pub(super) struct Ownership {
    _lock: File,
    root: PathBuf,
    fresh: Cell<bool>,
}

impl Ownership {
    pub(super) fn device_endpoint(&self) -> io::Result<Endpoint> {
        if self.fresh.get() {
            create_workspace_id(&self.root)?;
        }
        if self.root.join("simulation.sqlite3").try_exists()? {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Endpoint::for_workspace(&self.root)
    }

    pub(super) fn is_fresh(&self) -> bool {
        self.fresh.get()
    }

    pub(super) fn open_store(&self) -> io::Result<TaskStore> {
        let database = self.root.join("simulation.sqlite3");
        // Only a successful directory creation grants a single attempt at
        // initialization. Any interruption leaves the original files in place.
        if self.fresh.replace(false) {
            let store = TaskStore::create(&database).map_err(|_| io::ErrorKind::InvalidData)?;
            create_workspace_id(&self.root)?;
            return Ok(store);
        }
        check_file(&database)?;
        TaskStore::open(&database).map_err(|cause| match cause {
            TaskError::StorageBusy => io::ErrorKind::ResourceBusy.into(),
            _ => io::ErrorKind::InvalidData.into(),
        })
    }
}

pub(super) fn claim(root: &Path) -> io::Result<Ownership> {
    #[cfg(unix)]
    use std::os::unix::fs::DirBuilderExt;
    #[cfg(unix)]
    let created = fs::DirBuilder::new().mode(0o700).create(root);
    #[cfg(windows)]
    let created = fs::create_dir(root);
    let fresh = match created {
        Ok(()) => true,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => false,
        Err(e) => return Err(e),
    };
    Ok(Ownership {
        _lock: lock_owner(root, fresh)?,
        root: root.to_owned(),
        fresh: Cell::new(fresh),
    })
}

pub(super) fn is_stopped(root: &Path) -> io::Result<bool> {
    if let Err(error) = fs::symlink_metadata(root) {
        return match error.kind() {
            io::ErrorKind::NotFound => Ok(true),
            _ => Err(error),
        };
    }
    match lock_owner(root, false) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::WouldBlock => Ok(false),
        Err(error) => Err(error),
    }
}

pub(super) fn checked_metadata(path: &Path) -> io::Result<fs::Metadata> {
    let metadata = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(metadata)
}

fn check_file(path: &Path) -> io::Result<()> {
    if !checked_metadata(path)?.is_file() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

fn lock_owner(root: &Path, fresh: bool) -> io::Result<File> {
    use std::io::{Read, Write};
    const MARKER: &[u8] = b"VideoHub Matrix workstation lab v1";
    let metadata = checked_metadata(root)?;
    if !metadata.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    let path = root.join("owner.lock");
    if !fresh {
        check_file(&path)?;
    }
    let mut file = OpenOptions::new()
        .create_new(fresh)
        .read(true)
        .write(fresh)
        .open(path)?;
    file.try_lock()?;
    if fresh {
        file.write_all(MARKER)?;
        file.sync_all()?;
    } else {
        let mut marker = [0u8; MARKER.len()];
        file.read_exact(&mut marker)?;
        if marker != MARKER || file.metadata()?.len() != MARKER.len() as u64 {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(file)
}

#[cfg(unix)]
pub(super) use local::Listener;
#[cfg(unix)]
mod local {
    use super::*;
    use std::io::Write;
    use std::os::unix::fs::{FileTypeExt, OpenOptionsExt};
    use tokio::net::{UnixListener, UnixStream};
    pub struct Listener(UnixListener);

    impl Endpoint {
        pub fn publish(&self, root: &Path) -> io::Result<()> {
            let tmp = root.join(format!("{}.tmp", Uuid::new_v4()));
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&tmp)?;
            file.write_all(&serde_json::to_vec(self)?)?;
            fs::rename(tmp, root.join("session.json"))
        }

        pub fn read(root: &Path) -> io::Result<Self> {
            let path = root.join("session.json");
            check_file(&path)?;
            serde_json::from_slice(&fs::read(path)?).map_err(Into::into)
        }
        pub async fn connect(&self, root: &Path) -> io::Result<UnixStream> {
            UnixStream::connect(root.join("ipc.sock")).await
        }
    }
    impl Listener {
        pub fn bind(root: &Path, _: &Endpoint) -> io::Result<Self> {
            let path = root.join("ipc.sock");
            if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_socket()) {
                fs::remove_file(&path)?;
            }
            Ok(Self(UnixListener::bind(path)?))
        }
        pub async fn accept(&mut self) -> io::Result<UnixStream> {
            self.0.accept().await.map(|(socket, _)| socket)
        }
    }
}

#[cfg(windows)]
pub(super) use local::Listener;
#[cfg(windows)]
mod local {
    use super::*;
    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };
    use videohub_matrix_core::secure::DpapiVault;
    pub struct Listener {
        name: String,
        pipe: NamedPipeServer,
    }

    fn vault(root: &Path) -> DpapiVault {
        DpapiVault::new(
            root.to_owned(),
            "VideoHub Matrix isolated workstation lab v1",
        )
    }

    impl Endpoint {
        fn name(&self) -> String {
            format!(r"\\.\pipe\VideoHub-Matrix-Lab-{}", self.pipe)
        }

        pub fn publish(&self, root: &Path) -> io::Result<()> {
            vault(root).write(&serde_json::to_vec(self)?)
        }
        pub fn read(root: &Path) -> io::Result<Self> {
            let data = vault(root).read()?.ok_or(io::ErrorKind::NotFound)?;
            serde_json::from_slice(&data).map_err(Into::into)
        }
        pub async fn connect(&self, _: &Path) -> io::Result<NamedPipeClient> {
            ClientOptions::new().open(self.name())
        }
    }
    impl Listener {
        pub fn bind(_: &Path, endpoint: &Endpoint) -> io::Result<Self> {
            let name = endpoint.name();
            let pipe = ServerOptions::new()
                .reject_remote_clients(true)
                .first_pipe_instance(true)
                .create(&name)?;
            Ok(Self { name, pipe })
        }
        pub async fn accept(&mut self) -> io::Result<NamedPipeServer> {
            self.pipe.connect().await?;
            let next = ServerOptions::new()
                .reject_remote_clients(true)
                .create(&self.name)?;
            Ok(std::mem::replace(&mut self.pipe, next))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_instance_is_distinct_from_the_secret_and_changes_on_restart() {
        let temp = tempfile::tempdir().unwrap();
        create_workspace_id(temp.path()).unwrap();
        let endpoint = Endpoint::for_workspace(temp.path()).unwrap();
        let next = Endpoint::for_workspace(temp.path()).unwrap();
        assert_eq!(endpoint.workspace_id, next.workspace_id);
        assert_ne!(endpoint.workspace_id, endpoint.instance_id);
        let other = tempfile::tempdir().unwrap();
        create_workspace_id(other.path()).unwrap();
        assert_ne!(
            endpoint.workspace_id,
            Endpoint::for_workspace(other.path()).unwrap().workspace_id
        );
        let marker = temp.path().join("workspace.id");
        fs::write(&marker, b"corrupt").unwrap();
        assert!(Endpoint::for_workspace(temp.path()).is_err());
        assert_eq!(fs::read(marker).unwrap(), b"corrupt");
        assert_ne!(endpoint.instance_id, endpoint.token);
        assert_ne!(endpoint.instance_id, next.instance_id);
    }

    #[test]
    fn a_lost_workspace_marker_cannot_silently_split_a_pending_submission() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        create_workspace_id(root).unwrap();
        let endpoint = Endpoint::for_workspace(root).unwrap();
        endpoint.publish(root).unwrap();
        let marker = root.join("workspace.id");
        fs::remove_file(&marker).unwrap();
        assert!(Endpoint::for_workspace(root).is_err());
        assert!(!marker.exists());
    }

    #[cfg(unix)]
    #[test]
    fn only_a_verified_legacy_endpoint_can_receive_a_new_workspace_id() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let previous = root.join("session.json");
        fs::write(&previous, b"unreadable").unwrap();
        assert!(Endpoint::for_workspace(root).is_err());
        assert!(!root.join("workspace.id").exists());
        let legacy = serde_json::json!({
            "instance_id": Uuid::new_v4().to_string(),
            "token": Uuid::new_v4().to_string()
        });
        for (key, value) in [
            ("workspace_id", ""),
            ("version", "future"),
            ("instance_id", "not-an-id"),
            ("token", "00000000-0000-0000-0000-000000000000"),
        ] {
            let mut invalid = legacy.clone();
            invalid[key] = value.into();
            fs::write(&previous, serde_json::to_vec(&invalid).unwrap()).unwrap();
            assert!(Endpoint::for_workspace(root).is_err(), "{key}");
            assert!(!root.join("workspace.id").exists());
        }
        fs::write(&previous, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let other = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(&previous, other.path().join("session.json")).unwrap();
        assert!(Endpoint::for_workspace(other.path()).is_err());
        assert!(!other.path().join("workspace.id").exists());
        Endpoint::for_workspace(root).unwrap();
        assert!(root.join("workspace.id").is_file());
    }

    #[test]
    fn shutdown_probe_is_read_only_and_checks_the_owner_lock() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("probe");
        assert!(is_stopped(&root).unwrap());
        assert!(!root.exists());
        let owner = claim(&root).unwrap();
        assert!(!is_stopped(&root).unwrap());
        drop(owner);
        assert!(is_stopped(&root).unwrap());
        let owner = claim(&root).unwrap();
        assert!(!is_stopped(&root).unwrap());
        drop(owner);
        assert!(!root.join("simulation.sqlite3").exists());
    }

    #[test]
    fn interrupted_creation_and_missing_database_do_not_reset_the_workspace() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("simulation");
        let db = root.join("simulation.sqlite3");
        let owner = claim(&root).unwrap();
        drop(owner.open_store().unwrap());
        let backup = temp.path().join("backup");
        fs::rename(&db, &backup).unwrap();
        assert!(matches!(owner.open_store(), Err(e) if e.kind() == io::ErrorKind::NotFound));
        drop(owner);
        let owner = claim(&root).unwrap();
        assert!(matches!(owner.open_store(), Err(e) if e.kind() == io::ErrorKind::NotFound));
        assert!(!db.exists());
        drop(owner);
        fs::rename(backup, &db).unwrap();
        drop(claim(&root).unwrap().open_store().unwrap());

        // An initial crash can leave just the lock, or a still-empty database.
        let root = temp.path().join("interrupted");
        drop(claim(&root).unwrap());
        let owner = claim(&root).unwrap();
        assert!(matches!(owner.open_store(), Err(e) if e.kind() == io::ErrorKind::NotFound));
        let db = root.join("simulation.sqlite3");
        fs::write(&db, b"").unwrap();
        assert!(matches!(owner.open_store(), Err(e) if e.kind() == io::ErrorKind::InvalidData));
        assert_eq!(fs::metadata(db).unwrap().len(), 0);
    }

    #[test]
    fn never_claim_an_unrelated_workspace() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("different");
        fs::create_dir(&root).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        }
        fs::write(root.join("simulation.sqlite3"), b"preserve").unwrap();
        assert!(is_stopped(&root).is_err());
        assert!(claim(&root).is_err());
        assert!(!root.join("owner.lock").exists());
        fs::write(root.join("owner.lock"), b"unknown version").unwrap();
        assert!(is_stopped(&root).is_err());
        assert!(claim(&root).is_err());
        assert_eq!(
            fs::read(root.join("owner.lock")).unwrap(),
            b"unknown version"
        );
        assert_eq!(
            fs::read(root.join("simulation.sqlite3")).unwrap(),
            b"preserve"
        );
    }
}
