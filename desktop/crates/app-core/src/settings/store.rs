use super::{Settings, Theme};
use std::{fs, io, io::Write, path::PathBuf, sync::Mutex};

pub struct SettingsStore {
    directory: PathBuf,
    lock: Mutex<()>,
}

impl SettingsStore {
    pub fn with_maintenance<T>(&self, operation: impl FnOnce() -> T) -> io::Result<T> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| io::Error::other("settings lock poisoned"))?;
        Ok(operation())
    }
    pub fn new(directory: PathBuf) -> Self {
        Self {
            directory,
            lock: Mutex::new(()),
        }
    }

    pub fn load(&self) -> io::Result<Settings> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| io::Error::other("settings lock poisoned"))?;
        self.load_unlocked()
    }

    fn load_unlocked(&self) -> io::Result<Settings> {
        let bytes = match fs::read(self.directory.join("settings.json")) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Settings::default()),
            Err(error) => return Err(error),
        };
        let settings: Settings = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        settings.validate().map_err(io::Error::other)?;
        Ok(settings)
    }

    pub fn save(&self, settings: Settings) -> io::Result<Settings> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| io::Error::other("settings lock poisoned"))?;
        settings.validate().map_err(io::Error::other)?;
        // A corrupted or future-version file must not be silently overwritten with defaults.
        self.load_unlocked()?;
        self.persist_unlocked(settings)
    }

    pub fn save_theme(&self, theme: Theme) -> io::Result<Settings> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| io::Error::other("settings lock poisoned"))?;
        let mut settings = self.load_unlocked()?;
        settings.theme = theme;
        self.persist_unlocked(settings)
    }

    fn persist_unlocked(&self, settings: Settings) -> io::Result<Settings> {
        fs::create_dir_all(&self.directory)?;
        let mut temporary = tempfile::NamedTempFile::new_in(&self.directory)?;
        temporary.write_all(&serde_json::to_vec_pretty(&settings).map_err(io::Error::other)?)?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(self.directory.join("settings.json"))
            .map_err(io::Error::other)?;
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_survive_reopen_in_unicode_directory() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("中文 空格");
        let store = SettingsStore::new(path.clone());
        let mut settings = store.load().unwrap();
        settings.workspace_name = "新的工作台".into();
        store.save(settings.clone()).unwrap();
        assert_eq!(SettingsStore::new(path).load().unwrap(), settings);
    }

    #[test]
    fn corrupted_and_future_files_are_preserved() {
        for bytes in [
            "{broken".to_string(),
            r#"{"schemaVersion":9,"workspaceName":"next","theme":"system"}"#.to_string(),
        ] {
            let root = tempfile::tempdir().unwrap();
            fs::write(root.path().join("settings.json"), &bytes).unwrap();
            let store = SettingsStore::new(root.path().into());
            assert!(store.load().is_err());
            assert!(store.save(Settings::default()).is_err());
            assert_eq!(
                fs::read_to_string(root.path().join("settings.json")).unwrap(),
                bytes
            );
        }
    }

    #[test]
    fn invalid_input_does_not_replace_saved_settings() {
        let root = tempfile::tempdir().unwrap();
        let store = SettingsStore::new(root.path().into());
        let original = store.save(Settings::default()).unwrap();
        let mut invalid = original.clone();
        invalid.workspace_name = " ".into();
        assert!(store.save(invalid).is_err());
        assert_eq!(store.load().unwrap(), original);
    }

    #[test]
    fn theme_update_preserves_current_name_and_rejects_corrupted_settings() {
        let root = tempfile::tempdir().unwrap();
        let store = SettingsStore::new(root.path().into());
        store
            .save(Settings {
                workspace_name: "后续保存的工作台".into(),
                ..Settings::default()
            })
            .unwrap();
        let saved = store.save_theme(Theme::Dark).unwrap();
        assert_eq!(saved.workspace_name, "后续保存的工作台");
        assert_eq!(
            SettingsStore::new(root.path().into()).load().unwrap(),
            saved
        );
        fs::write(root.path().join("settings.json"), "{broken").unwrap();
        assert!(store.save_theme(Theme::Light).is_err());
        assert_eq!(
            fs::read_to_string(root.path().join("settings.json")).unwrap(),
            "{broken"
        );
    }

    #[test]
    fn shared_store_serializes_concurrent_writes() {
        let root = tempfile::tempdir().unwrap();
        let store = std::sync::Arc::new(SettingsStore::new(root.path().into()));
        let workers: Vec<_> = (0..8)
            .map(|i| {
                let store = store.clone();
                std::thread::spawn(move || {
                    store
                        .save(Settings {
                            workspace_name: format!("工作台{i}"),
                            ..Settings::default()
                        })
                        .unwrap();
                })
            })
            .collect();
        for worker in workers {
            worker.join().unwrap();
        }
        store.load().unwrap().validate().unwrap();
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }
}
