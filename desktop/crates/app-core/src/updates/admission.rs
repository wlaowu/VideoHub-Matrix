use crate::publisher::{Error, Result};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const YOUTUBE_INTERVAL: Duration = Duration::from_secs(6 * 3600);
pub const CHECK_INTERVAL: Duration = Duration::from_secs(1800);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateAdmission {
    Development,
    SignedOut,
    LicenseRequired,
    Pending,
    Checking,
    Required,
    Allowed,
    Failed,
}

/// Publisher permits bind to a verified session. YouTube updates belong to the installation.
#[derive(Clone)]
pub struct UpdatePermit {
    generation: u64,
    scope: Option<String>,
}

struct AdmissionState {
    scope: Option<String>,
    valid_until: Option<f64>,
    generation: u64,
    admission: UpdateAdmission,
    checked: Option<Instant>,
}

pub struct UpdateGate {
    enabled: bool,
    youtube: bool,
    state: Mutex<AdmissionState>,
}

fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}

impl UpdateGate {
    pub fn new(enabled: bool) -> Self {
        Self::create(enabled, false, false)
    }

    pub fn youtube(required: bool) -> Self {
        Self::create(true, true, required)
    }

    fn create(enabled: bool, youtube: bool, required: bool) -> Self {
        Self {
            enabled,
            youtube,
            state: Mutex::new(AdmissionState {
                scope: None,
                valid_until: None,
                generation: 0,
                admission: if required {
                    UpdateAdmission::Required
                } else if youtube {
                    UpdateAdmission::Allowed
                } else if enabled {
                    UpdateAdmission::SignedOut
                } else {
                    UpdateAdmission::Development
                },
                checked: None,
            }),
        }
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, AdmissionState>> {
        self.state
            .lock()
            .map_err(|e| Error::internal("update admission", e))
    }

    pub(crate) fn observe(&self, scope: Option<String>, valid_until: Option<f64>) -> Result<()> {
        if !self.enabled || self.youtube {
            return Ok(());
        }
        let mut state = self.lock()?;
        if state.scope != scope {
            state.generation = state.generation.wrapping_add(1);
            state.checked = None;
            state.scope = scope;
            state.admission = UpdateAdmission::Pending;
        }
        let authorized = valid_until.is_some_and(|expiry| expiry > now());
        if authorized && state.valid_until != valid_until {
            state.generation = state.generation.wrapping_add(1);
            state.checked = None;
            state.admission = UpdateAdmission::Pending;
        }
        if !authorized && state.valid_until.is_some() {
            state.generation = state.generation.wrapping_add(1);
            state.checked = None;
        }
        state.valid_until = valid_until.filter(|expiry| *expiry > now());
        if state.scope.is_none() {
            state.admission = UpdateAdmission::SignedOut;
        } else if !authorized {
            state.admission = UpdateAdmission::LicenseRequired;
        } else if matches!(
            state.admission,
            UpdateAdmission::SignedOut | UpdateAdmission::LicenseRequired
        ) {
            state.admission = UpdateAdmission::Pending;
        }
        Ok(())
    }

    pub fn admission(&self) -> Result<UpdateAdmission> {
        let mut state = self.lock()?;
        if self.enabled && state.valid_until.is_some_and(|expiry| expiry <= now()) {
            state.valid_until = None;
            state.generation = state.generation.wrapping_add(1);
            state.checked = None;
            state.admission = UpdateAdmission::LicenseRequired;
        }
        Ok(state.admission)
    }

    pub fn check_due(&self) -> Result<bool> {
        let interval = if self.youtube {
            YOUTUBE_INTERVAL
        } else {
            CHECK_INTERVAL
        };
        Ok(self
            .lock()?
            .checked
            .is_none_or(|checked| checked.elapsed() >= interval))
    }

    pub fn installation_permit(&self) -> Result<UpdatePermit> {
        if !self.youtube {
            return Err(Error::business("update_disabled", "此版本未启用在线更新。"));
        }
        self.permit()
    }

    pub(crate) fn permit(&self) -> Result<UpdatePermit> {
        self.admission()?;
        let state = self.lock()?;
        if !self.youtube && state.valid_until.is_none() {
            return Err(Error::business(
                "update_authorization_required",
                "请登录并核对有效的软件授权后更新。",
            ));
        }
        Ok(UpdatePermit {
            generation: state.generation,
            scope: state.scope.clone(),
        })
    }

    fn permitted(
        &self,
        permit: &UpdatePermit,
    ) -> Result<std::sync::MutexGuard<'_, AdmissionState>> {
        self.admission()?;
        let state = self.lock()?;
        if state.generation != permit.generation
            || state.scope != permit.scope
            || (!self.youtube && state.valid_until.is_none_or(|expiry| expiry <= now()))
        {
            return Err(Error::business(
                "update_identity_changed",
                "账号或软件授权已变化，请重新核对更新。",
            ));
        }
        Ok(state)
    }

    pub fn validate(&self, permit: &UpdatePermit) -> Result<()> {
        self.permitted(permit).map(|_| ())
    }

    pub fn checking(&self, permit: &UpdatePermit) -> Result<()> {
        let mut state = self.permitted(permit)?;
        if self.youtube {
            state.checked = Some(Instant::now());
        } else if state.admission != UpdateAdmission::Allowed {
            state.admission = UpdateAdmission::Checking;
        }
        Ok(())
    }

    pub fn finish(&self, permit: &UpdatePermit, required: bool) -> Result<()> {
        let mut state = self.permitted(permit)?;
        state.admission = if required {
            UpdateAdmission::Required
        } else {
            UpdateAdmission::Allowed
        };
        state.checked = Some(Instant::now());
        Ok(())
    }

    pub fn fail(&self, permit: &UpdatePermit) -> Result<()> {
        let mut state = self.permitted(permit)?;
        if !self.youtube {
            state.admission = UpdateAdmission::Failed;
        }
        Ok(())
    }

    pub fn require(&self) -> Result<()> {
        if matches!(
            self.admission()?,
            UpdateAdmission::Allowed | UpdateAdmission::Development
        ) {
            Ok(())
        } else {
            Err(Error::business(
                "update_required",
                if self.youtube {
                    "请安装必要更新后继续。"
                } else {
                    "请先完成软件授权与版本核验，安装必要更新后继续。"
                },
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youtube_checks_are_independent_of_login_and_failures_preserve_the_last_verdict() {
        assert!(UpdateGate::new(true).installation_permit().is_err());
        assert!(UpdateGate::new(false).installation_permit().is_err());
        for required in [false, true] {
            let gate = UpdateGate::youtube(required);
            assert!(gate.check_due().unwrap());
            let permit = gate.installation_permit().unwrap();
            gate.checking(&permit).unwrap();
            assert_eq!(gate.require().is_err(), required);
            gate.observe(Some("member".into()), Some(now() + 60.0))
                .unwrap();
            gate.observe(None, None).unwrap();
            gate.fail(&permit).unwrap();
            assert_eq!(gate.require().is_err(), required);
            gate.lock().unwrap().checked = Some(Instant::now() - Duration::from_secs(21599));
            assert!(!gate.check_due().unwrap());
            gate.lock().unwrap().checked = Some(Instant::now() - Duration::from_secs(21600));
            assert!(gate.check_due().unwrap());
            gate.finish(&permit, true).unwrap();
            gate.fail(&permit).unwrap();
            assert_eq!(gate.require().unwrap_err().code, "update_required");
            gate.finish(&permit, false).unwrap();
            gate.require().unwrap();
        }
    }

    #[test]
    fn startup_failures_identity_changes_and_expiry_never_admit_work() {
        let gate = UpdateGate::new(true);
        assert!(gate.require().is_err());
        gate.observe(Some("a".into()), None).unwrap();
        assert_eq!(gate.admission().unwrap(), UpdateAdmission::LicenseRequired);
        gate.observe(Some("a".into()), Some(now() + 60.0)).unwrap();
        let permit = gate.permit().unwrap();
        gate.finish(&permit, false).unwrap();
        gate.require().unwrap();
        gate.fail(&permit).unwrap();
        assert!(gate.require().is_err());
        gate.finish(&permit, true).unwrap();
        assert_eq!(gate.admission().unwrap(), UpdateAdmission::Required);
        gate.observe(Some("b".into()), Some(now() + 60.0)).unwrap();
        assert!(gate.finish(&permit, false).is_err());
        gate.lock().unwrap().valid_until = Some(now() - 1.0);
        assert!(gate.require().is_err());
    }

    #[test]
    fn due_background_checks_keep_existing_admission_until_a_result() {
        let gate = UpdateGate::new(true);
        gate.observe(Some("a".into()), Some(now() + 3600.0))
            .unwrap();
        let permit = gate.permit().unwrap();
        gate.finish(&permit, false).unwrap();
        gate.lock().unwrap().checked = Some(Instant::now() - CHECK_INTERVAL);
        assert!(gate.check_due().unwrap());
        gate.checking(&permit).unwrap();
        gate.require().unwrap();
        gate.fail(&permit).unwrap();
        assert!(gate.require().is_err());
        UpdateGate::new(false).require().unwrap();
    }

    #[test]
    fn replaced_authorization_rejects_old_results_even_when_completion_races() {
        use std::sync::{Arc, Barrier};
        for _ in 0..32 {
            let gate = Arc::new(UpdateGate::new(true));
            gate.observe(Some("a".into()), Some(now() + 60.0)).unwrap();
            let permit = gate.permit().unwrap();
            let barrier = Arc::new(Barrier::new(2));
            let worker_gate = gate.clone();
            let worker_barrier = barrier.clone();
            let worker_permit = permit.clone();
            let worker = std::thread::spawn(move || {
                worker_barrier.wait();
                worker_gate.finish(&worker_permit, false).is_ok()
            });
            barrier.wait();
            gate.observe(Some("b".into()), Some(now() + 120.0)).unwrap();
            worker.join().unwrap();
            assert!(gate.validate(&permit).is_err());
            assert_eq!(gate.admission().unwrap(), UpdateAdmission::Pending);
        }
    }

    #[test]
    fn license_renewal_requires_a_new_check_in_the_same_session() {
        let gate = UpdateGate::new(true);
        let expiry = now() + 60.0;
        gate.observe(Some("a".into()), Some(expiry)).unwrap();
        let permit = gate.permit().unwrap();
        gate.finish(&permit, false).unwrap();
        gate.observe(Some("a".into()), Some(expiry + 60.0)).unwrap();
        assert!(gate.validate(&permit).is_err());
        assert!(gate.require().is_err());
        let renewed = gate.permit().unwrap();
        gate.finish(&renewed, false).unwrap();
        gate.require().unwrap();
    }
}
