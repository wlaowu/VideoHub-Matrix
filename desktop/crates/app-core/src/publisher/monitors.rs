use super::{execution::Execution, status::StatusReporter, *};
use std::{
    collections::BTreeMap,
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

struct Signal {
    stop: AtomicBool,
    wake: Condvar,
    mutex: Mutex<()>,
    active: AtomicUsize,
    paused: AtomicBool,
}
pub(super) struct Monitors {
    signal: Arc<Signal>,
    failures: Arc<Mutex<BTreeMap<&'static str, Error>>>,
}
impl Monitors {
    pub(super) fn watch_membership(
        &self,
        account: Arc<DesktopAccount>,
        execution: Arc<Execution>,
        branding: Arc<super::branding::Branding>,
        google: Arc<Google>,
    ) -> Result<()> {
        self.spawn("youtube-membership", Duration::from_secs(2), move |stop| {
            account.refresh_youtube_if_due()?;
            if stop.load(Ordering::SeqCst) || account.status()?.logged_in {
                return Ok(());
            }
            // The native monitor also runs when the WebView is hidden or suspended.
            branding.cancel();
            if execution.busy()? {
                execution.pause_automation()?;
            }
            google.invalidate_authorization()?;
            google.cancel_setup()?;
            Ok(())
        })
    }

    pub(super) fn start(
        store: Arc<Workspace>,
        ai: Arc<AiPacking>,
        execution: Arc<Execution>,
        reporter: Arc<StatusReporter>,
        media: Arc<dyn MediaTools>,
        gate: Arc<crate::updates::UpdateGate>,
    ) -> Result<Self> {
        let this = Self {
            signal: Arc::new(Signal {
                stop: AtomicBool::new(false),
                wake: Condvar::new(),
                mutex: Mutex::new(()),
                active: AtomicUsize::new(0),
                paused: AtomicBool::new(false),
            }),
            failures: Arc::new(Mutex::new(BTreeMap::new())),
        };
        let cleanup_store = store.clone();
        let cleanup_gate = gate.clone();
        this.spawn("media-cleanup", Duration::from_secs(60), move |stop| {
            if cleanup_gate.require().is_err() {
                return Ok(());
            }
            // Completed files can expire while a different task is running. The store
            // rechecks task identity and all active references immediately before deletion.
            cleanup_store.clean_due_media(super::now(), stop)?;
            cleanup_store.resume_deleted_cleanup(stop)?;
            cleanup_store.clean_retired_cover_receipts(super::now(), stop)?;
            Ok(())
        })?;
        let inbox_store = store.clone();
        let inbox_gate = gate.clone();
        this.spawn("local-videos", Duration::from_secs(5), move |stop| {
            if inbox_gate.require().is_err() {
                return Ok(());
            }
            inbox_store.discover_local_videos(media.as_ref(), stop)
        })?;
        let health_store = store.clone();
        let health_gate = gate.clone();
        this.spawn("ai-health", Duration::from_secs(120), move |stop| {
            if health_gate.require().is_err() {
                return Ok(());
            }
            if !execution.busy()? {
                ai.health(&health_store, true, stop)?;
            }
            Ok(())
        })?;
        this.spawn("status-sync", Duration::from_secs(60), move |stop| {
            if gate.require().is_err() {
                return Ok(());
            }
            // The original monitor never enters the reporter while synchronization is off.
            // Entering its lock even briefly can report a spurious busy state to manual checks.
            if store.settings()?.google_status_sync {
                reporter.sync(stop)?;
            }
            Ok(())
        })?;
        Ok(this)
    }
    fn spawn(
        &self,
        name: &'static str,
        interval: Duration,
        operation: impl Fn(&AtomicBool) -> Result<()> + Send + 'static,
    ) -> Result<()> {
        let signal = self.signal.clone();
        let failures = self.failures.clone();
        std::thread::Builder::new()
            .name(format!("publisher-{name}"))
            .spawn(move || {
                while !signal.stop.load(Ordering::SeqCst) {
                    {
                        let Ok(guard) = signal.mutex.lock() else {
                            break;
                        };
                        if signal.stop.load(Ordering::SeqCst) {
                            break;
                        }
                        if signal.paused.load(Ordering::SeqCst) {
                            if signal
                                .wake
                                .wait_timeout(guard, Duration::from_secs(1))
                                .is_err()
                            {
                                break;
                            }
                            continue;
                        }
                        signal.active.fetch_add(1, Ordering::SeqCst);
                    }
                    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        operation(&signal.stop)
                    }))
                    .unwrap_or_else(|_| {
                        Err(Error::business(
                            "background_failed",
                            "后台检测未完成，请手动重试连接检测。",
                        ))
                    });
                    if let Ok(_guard) = signal.mutex.lock() {
                        signal.active.fetch_sub(1, Ordering::SeqCst);
                        signal.wake.notify_all();
                    }
                    if let Ok(mut errors) = failures.lock() {
                        match result {
                            Ok(()) => {
                                errors.remove(name);
                            }
                            Err(error) => {
                                errors.insert(name, error);
                            }
                        }
                    }
                    let Ok(guard) = signal.mutex.lock() else {
                        break;
                    };
                    if signal
                        .wake
                        .wait_timeout_while(guard, interval, |_| {
                            !signal.stop.load(Ordering::SeqCst)
                        })
                        .is_err()
                    {
                        break;
                    }
                }
            })
            .map_err(|e| Error::internal("start background monitor", e))?;
        Ok(())
    }
    pub(super) fn failure(&self) -> Result<Option<Error>> {
        Ok(self
            .failures
            .lock()
            .map_err(|e| Error::internal("background state", e))?
            .values()
            .next()
            .cloned())
    }
    pub(super) fn quiesce(&self) -> Result<()> {
        let guard = self
            .signal
            .mutex
            .lock()
            .map_err(|e| Error::internal("monitor maintenance", e))?;
        self.signal.paused.store(true, Ordering::SeqCst);
        self.signal.wake.notify_all();
        let (_guard, _) = self
            .signal
            .wake
            .wait_timeout_while(guard, Duration::from_secs(15), |_| {
                self.signal.active.load(Ordering::SeqCst) != 0
            })
            .map_err(|e| Error::internal("monitor drain", e))?;
        if self.signal.active.load(Ordering::SeqCst) != 0 {
            self.resume();
            return Err(Error::business(
                "update_background_busy",
                "后台操作仍在安全收口，请稍后重试升级。",
            ));
        }
        Ok(())
    }
    pub(super) fn resume(&self) {
        self.signal.paused.store(false, Ordering::SeqCst);
        self.signal.wake.notify_all();
    }
}
impl Drop for Monitors {
    fn drop(&mut self) {
        let _guard = self.signal.mutex.lock();
        self.signal.stop.store(true, Ordering::SeqCst);
        self.signal.wake.notify_all();
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    #[test]
    fn monitor_records_failure_recovers_and_drop_cancels_owned_request_and_wait() {
        let monitor = Monitors {
            signal: Arc::new(Signal {
                stop: AtomicBool::new(false),
                wake: Condvar::new(),
                mutex: Mutex::new(()),
                active: AtomicUsize::new(0),
                paused: AtomicBool::new(false),
            }),
            failures: Arc::new(Mutex::new(BTreeMap::new())),
        };
        let count = Arc::new(AtomicUsize::new(0));
        let entered = Arc::new(AtomicBool::new(false));
        let finished = Arc::new(AtomicBool::new(false));
        let (calls, inside, done) = (count.clone(), entered.clone(), finished.clone());
        monitor
            .spawn("test", Duration::from_millis(20), move |stop| {
                if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                    return Err(Error::business("synthetic_failure", "检测失败"));
                }
                inside.store(true, Ordering::SeqCst);
                while !stop.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(2));
                }
                done.store(true, Ordering::SeqCst);
                Ok(())
            })
            .unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while !entered.load(Ordering::SeqCst) {
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(
            monitor.failure().unwrap().unwrap().code,
            "synthetic_failure"
        );
        let errors = monitor.failures.clone();
        drop(monitor);
        while !finished.load(Ordering::SeqCst) || !errors.lock().unwrap().is_empty() {
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }
}
