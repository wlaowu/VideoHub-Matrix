//! An expiry starts a lookup, not a provider request. A single session actor
//! serializes this path with manual operations and drops it on session loss.
use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Eligibility {
    version: u8,
    order_id: String,
    decision: String,
    request_id: Option<String>,
    previous_execution_id: Option<String>,
}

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
        if result["decision"] != "RECOVERY_ELIGIBLE" || !job.can_recheck(started) {
            return self.reuse(db, job, &bytes).map(|_| ());
        }
        let order = job.order.as_deref().ok_or("invalid")?;
        let previous = job.execution.as_deref().ok_or("invalid")?;
        // Decode the original bytes to catch duplicate keys before any new
        // billable operation. Null identity fields are not equivalent to omission.
        let proof: Eligibility = serde_json::from_slice(&bytes).map_err(|_| "invalid")?;
        if proof.version != 1
            || proof.order_id != order
            || proof.decision != "RECOVERY_ELIGIBLE"
            || (result.get("requestId").is_some() && proof.request_id.as_ref() != Some(id))
            || (result.get("previousExecutionId").is_some()
                && proof.previous_execution_id.as_deref() != Some(previous))
            || !job
                .intent
                .matches_policy(&view.batch_id, &view.policy_version)
        {
            return Err("invalid");
        }
        self.permit(&job.intent.endpoint, &view.key_version)?;
        self.check_owner(&job.intent)?;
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
        // Matrix must identify the actual recovery reason. Never present an
        // empty response as a timeout or spend the shared opportunity twice.
        if job
            .receipt
            .as_ref()
            .is_none_or(|r| r["error"] != "READ_TIMEOUT")
        {
            return Err("invalid");
        }
        let request = Uuid::new_v4().to_string();
        let body = json!({"version":1,"requestId":request,"orderId":order,"previousExecutionId":previous,"reason":"READ_TIMEOUT"});
        // Write the attempt even if Matrix subsequently disconnects. Never replay
        // the authorization POST or reconstruct a send permit after a crash.
        db.recover(job, request).map_err(|_| "unavailable")?;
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
