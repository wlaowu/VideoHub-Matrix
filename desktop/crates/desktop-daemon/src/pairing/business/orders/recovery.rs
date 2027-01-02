//! An expiry starts a lookup, not a provider request. A single session actor
//! serializes this path with manual operations and drops it on session loss.
use super::*;

use videohub_matrix_core::collection::RecoveryCheck;

impl Service {
    pub(in crate::pairing::business) fn schedule(&mut self, delay_ms: u64) {
        let at = Instant::now() + Duration::from_millis(delay_ms.clamp(1, 300_000));
        self.recheck = Some(self.recheck.map_or(at, |prior| prior.min(at)));
    }
    pub(in crate::pairing::business) async fn reconcile(
        &mut self,
        mode: &str,
        startup: bool,
    ) -> Outcome<()> {
        let mut db = self.ledger(mode)?;
        let jobs = db.pending().map_err(|_| "unavailable")?;
        let now = now_ms().map_err(|_| "unavailable")?;
        let mut pending = Vec::new();
        for job in jobs {
            if !job.started {
                continue;
            }
            if let Some(deadline) = job.retry_deadline() {
                if deadline > now {
                    self.schedule(deadline - now);
                    if !startup {
                        continue;
                    }
                }
            } else if !startup {
                continue;
            }
            pending.push(job);
        }
        if pending.is_empty() {
            return Ok(());
        }
        let view = self.workspace().await?;
        if view.provider != mode {
            return Err("disabled");
        }
        for mut job in pending {
            let result = self.resume(&mut db, &view, &mut job).await;
            if job.retry_deadline().is_some_and(|deadline| deadline <= now)
                && matches!(
                    result,
                    Err("busy" | "denied" | "unavailable" | "stale" | "rate_limited")
                )
            {
                self.schedule(30_000);
            }
        }
        Ok(())
    }

    pub(super) async fn resume(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        job: &mut Job,
    ) -> Outcome<()> {
        if let Some(body) = &job.receipt
            && !job.reported
        {
            return self.report(db, job, body, true).await.map(|_| ());
        }
        self.check_owner(&job.intent)?;
        // A lost or refused second request may never have reached Matrix.
        let id = &job.intent.request_id;
        // Capture time before the lookup. A response arriving after the deadline
        // cannot retroactively qualify a request begun before it.
        let started = now_ms().map_err(|_| "unavailable")?;
        let (status, bytes) = self
            .call(&format!("collection/requests/{id}"), None)
            .await?;
        if status != 200 {
            return Err(Self::failure(status));
        }
        let result = receipts::reply(&bytes)?;
        if result["decision"] != "RECOVERY_ELIGIBLE" {
            return self.reuse(db, job, &bytes).map(|_| ());
        }
        let check = RecoveryCheck::parse(&bytes, job).map_err(|_| "invalid")?;
        if !job.can_recheck(started) {
            return Err("busy");
        }
        if !job
            .intent
            .matches_policy(&view.batch_id, &view.policy_version)
        {
            return Err("invalid");
        }
        self.permit(&job.intent.endpoint, &view.key_version)?;
        self.check_owner(&job.intent)?;
        if let Some(assignment) = &job.intent.assignment_id
            && db
                .tracking(
                    job.intent.params["creatorUid"].as_str().ok_or("invalid")?,
                    assignment,
                    None,
                )
                .map_err(|_| "denied")?
                == videohub_matrix_core::collection::discovery::Tracking::Paused
        {
            return Err("paused");
        }
        provider::supported(&view.provider, &job.intent)?;
        if !db.allowed(&job.intent).map_err(|_| "denied")?
            || db
                .blocked(&view.key_version, &job.intent.endpoint, started, true)
                .map_err(|_| "denied")?
            || db
                .waiting(&job.intent.endpoint, started)
                .map_err(|_| "denied")?
        {
            return Err("denied");
        }
        // Only the live lookup can produce this payload. The persisted copy
        // is audit evidence, never an authorization to send after restart.
        let body = db
            .reserve_recheck(job, check, started, Uuid::new_v4().to_string())
            .map_err(|_| "invalid")?;
        let (status, bytes) = self
            .transmit(
                "collection/authorize",
                Some(body),
                Some((db, &job.intent.endpoint)),
            )
            .await?;
        if status == 200 {
            return self.reuse(db, job, &bytes).map(|_| ());
        }
        if status != 201 {
            return Err(Self::failure(status));
        }
        let permit = Permit::paired(&bytes, job, &view.key_version).map_err(|_| "invalid")?;
        db.grant(job, &permit, &bytes, &self.access.session)
            .map_err(|_| "unavailable")?;
        let grant = Deferred::new(permit, &job.intent, view);
        self.dispatch(db, view, job, grant).await.map(|_| ())
    }
}
