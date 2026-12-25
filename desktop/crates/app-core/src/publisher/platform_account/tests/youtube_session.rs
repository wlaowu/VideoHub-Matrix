use super::*;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

#[derive(Default)]
struct Device {
    revision: AtomicU64,
    change_during_verify: AtomicBool,
}

impl YouTubeMembership for Device {
    fn session_revision(&self) -> u64 {
        self.revision.load(Ordering::Acquire)
    }

    fn verify(&self) -> Result<VerifiedYouTubeMember> {
        if self.change_during_verify.swap(false, Ordering::AcqRel) {
            self.revision.fetch_add(1, Ordering::Release);
        }
        Ok(VerifiedYouTubeMember {
            origin: "https://platform.example.test".into(),
            member_id: "6d479886-effd-4564-92df-64fdb57be33a".into(),
            email: "person@example.test".into(),
            expires_at: "2099-01-01T00:00:00Z".into(),
        })
    }
}

fn signed_in(root: &Path) -> (DesktopAccount, Arc<Device>) {
    let device = Arc::new(Device::default());
    let account = DesktopAccount::open_youtube(
        root,
        Arc::new(MemorySecrets::default()),
        Arc::new(Gateway::default()),
        device.clone(),
    )
    .unwrap();
    account.enter_youtube().unwrap();
    (account, device)
}

#[test]
fn current_session_revocation_drops_cached_owner_and_rotates_scope_before_reentry() {
    let root = tempfile::tempdir().unwrap();
    let (account, device) = signed_in(root.path());
    let before = account.status().unwrap();
    assert!(before.logged_in);
    let store = account
        .open_workspace(
            &root.path().join("output"),
            Arc::new(MemorySecrets::default()),
        )
        .unwrap();
    let grant = account
        .authorize_ai(&store, &AtomicBool::new(false))
        .unwrap();
    device.revision.fetch_add(1, Ordering::Release);
    assert!(account.owner().is_err());
    assert!(account.preflight_access(None).is_err());
    let revoked = account.status().unwrap();
    assert!(!revoked.logged_in && revoked.has_saved_session);
    assert!(revoked.session_scope.is_none());
    account.enter_youtube().unwrap();
    let restored = account.status().unwrap();
    assert_eq!(before.profile_key, restored.profile_key);
    assert_ne!(before.session_scope, restored.session_scope);
    assert_eq!(
        account.check_ai_session(&store, &grant).unwrap_err().code,
        "account_owner_mismatch"
    );
}

#[test]
fn a_verification_crossing_a_session_change_cannot_restore_an_old_grant() {
    let root = tempfile::tempdir().unwrap();
    let (account, device) = signed_in(root.path());
    device.change_during_verify.store(true, Ordering::Release);
    assert!(account.require_work().is_err());
    assert!(!account.status().unwrap().logged_in);
}

#[test]
fn wall_clock_rollback_requires_fresh_verification() {
    let root = tempfile::tempdir().unwrap();
    let (account, _) = signed_in(root.path());
    account.lock().unwrap().verified_at += 3600.0;
    assert!(!account.status().unwrap().logged_in);
    account.refresh_youtube_if_due().unwrap();
    assert!(account.status().unwrap().logged_in);
}

#[test]
fn monotonic_expiry_requires_recheck_even_if_wall_time_has_barely_advanced() {
    let root = tempfile::tempdir().unwrap();
    let (account, _) = signed_in(root.path());
    account.lock().unwrap().youtube.as_mut().unwrap().verified -=
        std::time::Duration::from_secs(46);
    assert!(account.owner().is_err());
    account.refresh_youtube_if_due().unwrap();
    assert!(account.status().unwrap().logged_in);
}
