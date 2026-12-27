use super::{Response, Station, invalid};
use serde_json::{Value, json};
use std::{
    io,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;
use videohub_matrix_core::collection::{Job, Page, Permit, valid_id};

impl Response {
    pub(super) fn value(&self) -> io::Result<Value> {
        let v: Value = serde_json::from_slice(&self.body).map_err(|_| invalid())?;
        if v["version"] != 1 || (self.status == 200 && v.get("code").is_some()) {
            return Err(invalid());
        }
        Ok(v)
    }
    pub(super) fn missing(&self, request: &str, receipt: Option<&str>) -> bool {
        self.status == 404
            && self.value().is_ok_and(|v| {
                v["code"] == "NOT_FOUND"
                    && v.get("requestId").is_none_or(|id| id == request)
                    && v.get("receiptId")
                        .is_none_or(|id| receipt.is_some() && id.as_str() == receipt)
                    && v.get("decision").is_none()
                    && v.get("result").is_none()
            })
    }
}

impl Station {
    pub(super) fn now(&self) -> io::Result<u64> {
        if let Some(ms) = self.config.now_ms {
            return Ok(ms);
        }
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| invalid())?
            .as_millis()
            .try_into()
            .map_err(|_| invalid())
    }

    pub(super) async fn claim(&mut self, claim: &Value) -> io::Result<()> {
        let uid = claim["creatorUid"].as_str().ok_or_else(invalid)?;
        if claim["platform"] != "douyin"
            || uid.is_empty()
            || !uid.bytes().all(|b| b.is_ascii_digit())
            || claim["version"] != 1
        {
            return Err(invalid());
        }
        let query = json!({"version":1,"creators":[{"platform":"douyin","creatorUid":uid}]});
        let lookup = self.call("creators/lookup", Some(&query)).await?;
        let data = lookup.value()?;
        let row = &data["creators"][0];
        if lookup.status != 200 || row["platform"] != "douyin" || row["creatorUid"] != uid {
            return Err(invalid());
        }
        match row["state"].as_str() {
            Some("OWNED_ELSEWHERE") => {
                return self
                    .ledger
                    .other_owner(uid, row["workstationId"].as_str().ok_or_else(invalid)?);
            }
            Some("UNASSIGNED" | "NEW" | "OWNED_HERE") => {}
            _ => return Err(invalid()),
        }
        let reply = self.call("creators/claim", Some(claim)).await?;
        let v = reply.value()?;
        if reply.status != 200 {
            return Err(invalid());
        }
        if v["result"] == "OWNED_ELSEWHERE" {
            return self
                .ledger
                .other_owner(uid, v["workstationId"].as_str().ok_or_else(invalid)?);
        }
        let assignment = &v["assignment"];
        if v["result"] != "OWNED_HERE"
            || assignment["creatorUid"] != uid
            || assignment["platform"] != "douyin"
        {
            return Err(invalid());
        }
        self.ledger.add_assignment(
            assignment["assignmentId"].as_str().ok_or_else(invalid)?,
            uid,
        )?;
        self.sync().await.map(|_| ())
    }

    // Recheck on both sides of the provider call; the earlier heartbeat is
    // insufficient authority to send, or to advance a page after a transfer.
    pub(super) async fn current(&mut self, job: &Job) -> io::Result<()> {
        if self.config.paused {
            return Err(invalid());
        }
        if let Some(id) = &job.intent.assignment_id {
            let task = self
                .ledger
                .assignments()?
                .into_iter()
                .find(|t| t.assignment_id == *id)
                .ok_or_else(invalid)?;
            let allowed = self.check(task).await.unwrap_or(false);
            self.ledger.set_ready(id, allowed)?;
            if !allowed || !self.ledger.allowed(&job.intent)? {
                return Err(invalid());
            }
        } else {
            let beat = self
                .call("workstations/sync", Some(&json!({"version":1})))
                .await?;
            self.matches(&beat, false)?;
        }
        Ok(())
    }

    pub(super) async fn process(&mut self, mut job: Job) -> io::Result<()> {
        let eligible = self.ledger.allowed(&job.intent)?;
        if job.receipt.is_some()
            && !job.reported
            && (eligible
                || job
                    .intent
                    .assignment_id
                    .as_ref()
                    .is_some_and(|id| self.transferred.contains(id)))
        {
            return self.report(&job, true).await;
        }
        if !eligible || self.config.paused {
            return Ok(());
        }
        let held = self.config.recovery_sync
            && self.recovery.as_ref().is_none_or(|r| {
                self.config.key_version.as_ref() != Some(&r.key_version)
                    || r.holds
                        .iter()
                        .any(|h| h.scope == "account" || h.scope == job.intent.endpoint)
            });
        let blocked = held
            || self.ledger.blocked(
                self.config.key_version.as_deref().unwrap_or_default(),
                &job.intent.endpoint,
                self.now()?,
                self.recovery.is_some(),
            )?;
        if !job.started {
            if blocked || !self.ledger.can_start(&job.intent)? {
                return Ok(());
            }
            self.ledger.start(&job)?;
            return self.authorize(&job, &json!(job.intent)).await;
        }
        let id = job.recovery.as_ref().unwrap_or(&job.intent.request_id);
        let lookup = self
            .call(&format!("collection/requests/{id}"), None)
            .await?;
        if !blocked
            && lookup.missing(id, None)
            && job.order.is_none()
            && job.execution.is_none()
            && job.recovery.is_none()
        {
            self.current(&job).await?;
            return self.authorize(&job, &json!(job.intent)).await;
        }
        if lookup.status != 200 {
            return Err(invalid());
        }
        let v = lookup.value()?;
        if v.get("requestId").is_some_and(|r| r != id) {
            return Err(invalid());
        }
        if v["decision"] == "RECOVERY_ELIGIBLE" {
            let receipt = job.receipt.as_ref().ok_or_else(invalid)?;
            if blocked
                || receipt["error"] != "READ_TIMEOUT"
                || job.recovery.is_some()
                || !job.reported
                || job.deadline.ok_or_else(invalid)? > self.now()?
                || v["orderId"] != job.order.as_deref().ok_or_else(invalid)?
            {
                return Ok(());
            }
            self.current(&job).await?;
            self.ledger.recover(&mut job, Uuid::new_v4().to_string())?;
            let body = json!({
                "version":1,"requestId":job.recovery,"orderId":job.order,
                "previousExecutionId":job.execution,"reason":"READ_TIMEOUT"
            });
            return self.authorize(&job, &body).await;
        }
        self.no_grant(&job, &v).await
    }

    async fn no_grant(&mut self, job: &Job, value: &Value) -> io::Result<()> {
        let order = value["orderId"].as_str().ok_or_else(invalid)?;
        match value["decision"].as_str() {
            Some("REUSE") if matches!(value["billing"].as_str(), Some("ESTIMATED" | "CHARGED")) => {
                let page = Page::parse(value, &job.intent)?;
                if value
                    .get("pageSha256")
                    .is_some_and(|hash| hash != &page.digest())
                {
                    return Err(invalid());
                }
                self.ledger.remember(job, order)?;
                self.current(job).await?;
                self.ledger.complete(job, &page)
            }
            Some("WAIT" | "REVIEW" | "PAUSED" | "RETRY_ALLOWED" | "RECOVERY_ELIGIBLE") => {
                self.ledger.remember(job, order)
            }
            _ => Err(invalid()),
        }
    }

    async fn authorize(&mut self, job: &Job, input: &Value) -> io::Result<()> {
        let key = self
            .config
            .key_version
            .clone()
            .filter(|s| valid_id(s))
            .ok_or_else(invalid)?;
        if self.provider.is_none() {
            return Err(invalid());
        }
        let response = self.call("collection/authorize", Some(input)).await?;
        if response.status == 200 {
            let value = response.value()?;
            if value
                .get("requestId")
                .is_some_and(|r| r != &input["requestId"])
            {
                return Err(invalid());
            }
            return self.no_grant(job, &value).await;
        }
        if response.status != 201 {
            return Err(invalid());
        }
        let p = Permit::parse(&response.body, job, &key)?;
        self.ledger.grant(
            job,
            &p,
            &response.body,
            self.session.as_ref().ok_or_else(invalid)?,
        )?;
        self.current(job).await?;
        let packet = job.intent.packet(&p.execution_id);
        self.ledger.mark_sent(job, &p)?;
        let provider = self.provider.as_ref().ok_or_else(invalid)?;
        let result = provider.request("/mock/page", None, Some(&packet)).await;
        let report = self.receipt(job, &p, result)?;
        self.ledger.save_receipt(
            &p,
            &report.body,
            report.deadline,
            report.raw_position.as_ref(),
        )?;
        let saved = self
            .ledger
            .pending()?
            .into_iter()
            .find(|j| j.execution.as_ref() == Some(&p.execution_id))
            .ok_or_else(invalid)?;
        self.report(&saved, false).await
    }
}
