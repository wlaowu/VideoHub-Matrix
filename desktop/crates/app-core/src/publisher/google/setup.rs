use super::*;
use std::time::Instant;

impl Google {
    pub(in crate::publisher) fn open_help(&self) -> Result<()> {
        self.gateway.open_help()
    }
    pub fn setup_status(&self) -> Result<GoogleSetupStatus> {
        Ok(self
            .setup
            .lock()
            .map_err(|e| Error::internal("Google setup", e))?
            .status(Instant::now()))
    }
    pub fn cancel_setup(&self) -> Result<GoogleSetupStatus> {
        let mut receiver = self
            .setup
            .lock()
            .map_err(|e| Error::internal("Google setup", e))?;
        receiver.cancel();
        Ok(receiver.status(Instant::now()))
    }
    pub fn cancel_setup_for(&self, request: &str) -> Result<GoogleSetupStatus> {
        let mut receiver = self
            .setup
            .lock()
            .map_err(|e| Error::internal("Google setup", e))?;
        if receiver.status(Instant::now()).request_id.as_deref() == Some(request) {
            receiver.cancel();
        }
        Ok(receiver.status(Instant::now()))
    }
    pub fn open_step(&self, step: &str, project: &str) -> Result<()> {
        self.gateway.open_browser(&google_step_url(step, project)?)
    }
    pub fn start_setup(&self, project: &str) -> Result<GoogleSetupStatus> {
        let url = google_step_url("clients", project)?;
        if self.authorization_status()?.waiting {
            return Err(Error::business(
                "google_authorizing",
                "请先完成或取消当前授权。",
            ));
        }
        let source = self.downloads.as_ref().ok_or_else(|| {
            Error::business(
                "google_downloads_missing",
                "自动接回不可用，请使用手动导入 JSON。",
            )
        })?;
        let mut receiver = self
            .setup
            .lock()
            .map_err(|e| Error::internal("Google setup", e))?;
        receiver.start(source.as_ref(), Instant::now())?;
        if let Err(error) = self.gateway.open_browser(&url) {
            receiver.cancel();
            return Err(error);
        }
        Ok(receiver.status(Instant::now()))
    }
    pub fn poll_setup(self: &Arc<Self>, can_submit: bool) -> Result<()> {
        self.poll_setup_at(can_submit, Instant::now())
    }
    fn poll_setup_at(self: &Arc<Self>, can_submit: bool, now: Instant) -> Result<()> {
        let Some(source) = &self.downloads else {
            return Ok(());
        };
        let ready = can_submit && !self.authorization_status()?.waiting;
        let mut receiver = self
            .setup
            .lock()
            .map_err(|e| Error::internal("Google setup", e))?;
        let config = match receiver.poll(source.as_ref(), now, ready) {
            Ok(config) => config,
            Err(error) => {
                receiver.finish(GoogleSetupState::Error, &error.message, None);
                return Ok(());
            }
        };
        let Some(config) = config else {
            return Ok(());
        };
        let result = self
            .save_client(&config.client_id, &config.client_secret)
            .and_then(|()| self.connect("", &config.client_id));
        match result {
            Ok(status) => receiver.finish(
                GoogleSetupState::Complete,
                "应用已加密保存，已发起 Google 授权。请在官方页面选择账号与频道。",
                status.attempt_id,
            ),
            Err(error) => receiver.finish(GoogleSetupState::Error, &error.message, None),
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::publisher::{google_applications::tests::TestStorage, google_setup::tests::Source};
    use std::time::Duration;
    struct Gateway {
        source: Arc<Source>,
        opened: Mutex<Vec<String>>,
    }
    struct Callback;
    impl GoogleCallback for Callback {
        fn redirect_url(&self) -> String {
            "http://127.0.0.1:12345/callback".into()
        }
        fn receive(&mut self, _: &str, stop: &AtomicBool) -> Result<String> {
            while !stop.load(std::sync::atomic::Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(Error::business("cancelled", "已取消"))
        }
    }
    impl GoogleGateway for Gateway {
        fn downloads(&self) -> Option<Arc<dyn GoogleDownloadSource>> {
            Some(self.source.clone())
        }
        fn default_client(&self) -> Result<Option<GoogleClient>> {
            Ok(None)
        }
        fn callback(&self) -> Result<Box<dyn GoogleCallback>> {
            Ok(Box::new(Callback))
        }
        fn open_browser(&self, url: &str) -> Result<()> {
            self.opened.lock().unwrap().push(url.into());
            Ok(())
        }
        fn token(
            &self,
            _: &str,
            _: &BTreeMap<String, String>,
            _: &AtomicBool,
        ) -> Result<GoogleReply> {
            panic!("no callback in this scenario")
        }
        fn revoke(&self, _: &str, _: &str) -> Result<bool> {
            panic!("no revoke")
        }
        fn perform(
            &self,
            _: &GoogleConnection,
            _: GoogleOperation,
            _: &AtomicBool,
        ) -> Result<GoogleReply> {
            panic!("no Google API request")
        }
    }
    fn wait(mut ready: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(2);
        while !ready() {
            assert!(Instant::now() < end);
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    #[test]
    fn receiver_saves_application_and_opens_one_attempt_without_claiming_account_connected() {
        let root = tempfile::tempdir().unwrap();
        let store = Arc::new(
            Workspace::open(
                root.path(),
                root.path(),
                None,
                Arc::new(TestStorage::default()),
                false,
            )
            .unwrap(),
        );
        let source = Arc::new(Source::default());
        let gateway = Arc::new(Gateway {
            source: source.clone(),
            opened: Mutex::new(Vec::new()),
        });
        let google = Arc::new(Google::new(store.clone(), gateway.clone()));
        google.start_setup("my-project-123").unwrap();
        let now = Instant::now();
        source.write("client_secret_new.json",br#"{"installed":{"client_id":"synthetic.apps.googleusercontent.com","client_secret":"synthetic-secret"}}"#);
        google
            .poll_setup_at(true, now + Duration::from_secs(1))
            .unwrap();
        google
            .poll_setup_at(true, now + Duration::from_secs(3))
            .unwrap();
        wait(|| gateway.opened.lock().unwrap().len() == 2);
        let status = google.setup_status().unwrap();
        assert!(matches!(status.state, GoogleSetupState::Complete));
        assert_eq!(
            status.attempt_id,
            google.authorization_status().unwrap().attempt_id
        );
        assert!(google.authorization_status().unwrap().result.is_none());
        assert!(store.settings().unwrap().google_accounts.is_empty());
        assert_eq!(store.google_applications().unwrap().len(), 1);
        for _ in 0..3 {
            google
                .poll_setup_at(true, now + Duration::from_secs(5))
                .unwrap();
        }
        assert_eq!(gateway.opened.lock().unwrap().len(), 2);
        google.cancel_authorization().unwrap();
        let old_request = google
            .start_setup("my-project-123")
            .unwrap()
            .request_id
            .unwrap();
        google.cancel_setup_for(&old_request).unwrap();
        let current = google.start_setup("my-project-123").unwrap().request_id;
        let after_stale_cancel = google.cancel_setup_for(&old_request).unwrap();
        assert_eq!(after_stale_cancel.request_id, current);
        assert!(matches!(
            after_stale_cancel.state,
            GoogleSetupState::Waiting
        ));
        google.cancel_setup().unwrap();
    }
}
