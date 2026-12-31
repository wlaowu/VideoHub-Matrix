use super::*;
use crate::receipt::error_code;

pub(super) fn reply(bytes: &[u8]) -> Outcome<Value> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "invalid")?;
    if value["version"] != 1 || value.get("code").is_some() {
        return Err("invalid");
    }
    Ok(value)
}

impl Service {
    pub(super) fn reuse(&self, db: &Ledger, job: &Job, bytes: &[u8]) -> Outcome<Page> {
        let value = reply(bytes)?;
        let order = value["orderId"]
            .as_str()
            .filter(|id| valid_id(id))
            .ok_or("invalid")?;
        if value.get("reservedUsdMicros").is_some_and(|v| v != "0") {
            return Err("invalid");
        }
        if value.get("requestId").is_some_and(|id| {
            id != &job.intent.request_id && job.recovery.as_ref().is_none_or(|retry| id != retry)
        }) {
            return Err("invalid");
        }
        match value["decision"].as_str() {
            Some("REUSE") => {}
            Some("WAIT" | "REVIEW" | "PAUSED" | "RETRY_ALLOWED" | "RECOVERY_ELIGIBLE") => {
                db.remember(job, order).map_err(|_| "invalid")?;
                return Err("busy");
            }
            _ => return Err("invalid"),
        }
        let page = Page::paired(&value, &job.intent).map_err(|_| "invalid")?;
        if !matches!(value["billing"].as_str(), Some("ESTIMATED" | "CHARGED"))
            || value.get("pageSha256").is_some_and(|h| h != &page.digest())
        {
            return Err("invalid");
        }
        if page.empty_continuation(&job.intent) {
            return Err("busy");
        }
        self.check_owner(&job.intent)?;
        db.remember(job, order).map_err(|_| "invalid")?;
        db.complete(job, &page).map_err(|_| "invalid")?;
        Ok(page)
    }

    pub(super) async fn record(
        &mut self,
        db: &mut Ledger,
        job: &Job,
        p: &Permit,
        response: io::Result<crate::receipt::Response>,
    ) -> Outcome<Page> {
        let result =
            crate::receipt::prepare(db, job, p, response, now_ms, true).map_err(|_| "invalid")?;
        let body = result.body;
        db.save_with_clues(
            p,
            &body,
            result.deadline,
            result.raw_position.as_ref(),
            result.clues.as_ref(),
        )
        .map_err(|_| "unavailable")?;
        let stored = db
            .pending()
            .map_err(|_| "unavailable")?
            .into_iter()
            .find(|j| j.execution.as_deref() == Some(&p.execution_id))
            .ok_or("unavailable")?;
        self.report(db, &stored, &body, false).await
    }

    pub(super) async fn report(
        &mut self,
        db: &Ledger,
        job: &Job,
        body: &Value,
        lookup: bool,
    ) -> Outcome<Page> {
        let receipt = body["receiptId"]
            .as_str()
            .filter(|id| valid_id(id))
            .ok_or("invalid")?;
        if body["version"] != 1
            || body["requestId"] != *job.recovery.as_ref().unwrap_or(&job.intent.request_id)
            || body["orderId"].as_str() != job.order.as_deref()
            || body["executionId"].as_str() != job.execution.as_deref()
        {
            return Err("invalid");
        }
        let page = match body["outcome"].as_str() {
            Some("PAGE") => Some(Page::pending_receipt(body, &job.intent).map_err(|_| "invalid")?),
            Some("UNKNOWN") => None,
            _ => return Err("invalid"),
        };
        let path = format!("collection/receipts/{receipt}");
        let only = db
            .lookup_only(job, body, false)
            .map_err(|_| "unavailable")?;
        let lookup = lookup || only;
        let mut posted = !lookup;
        let (mut status, mut bytes) = if lookup {
            let original = self.call(&path, None).await?;
            if !only
                && original.0 == 404
                && error_code(&original.1).is_ok_and(|code| code == "NOT_FOUND")
            {
                posted = true;
                self.call("collection/receipts", Some(body.clone())).await?
            } else {
                original
            }
        } else {
            self.call("collection/receipts", Some(body.clone())).await?
        };
        if posted && status == 413 {
            db.lookup_only(job, body, true).map_err(|_| "unavailable")?;
            (status, bytes) = self.call(&path, None).await?;
            posted = false;
        }
        let mut page = page;
        if posted
            && status == 400
            && page.is_some()
            && job.intent.is_catalog_read()
            && error_code(&bytes).is_ok_and(|code| code == "INVALID_INPUT")
        {
            // A bad input response is not proof that the original receipt was lost.
            (status, bytes) = self.call(&path, None).await?;
            posted = false;
            if status == 404 && error_code(&bytes).is_ok_and(|code| code == "NOT_FOUND") {
                let replacement = db.replace_invalid_page(job).map_err(|_| "invalid")?;
                (status, bytes) = self.call("collection/receipts", Some(replacement)).await?;
                page = None;
                posted = true;
            }
        }
        if status == 409 && page.is_some() && job.intent.is_catalog_read() {
            let code = error_code(&bytes).map_err(|_| "invalid")?;
            if code == "IDENTITY_CONFLICT"
                || (code == "CATALOG_NO_PROGRESS"
                    && db.repeated_catalog_page(job, body).map_err(|_| "invalid")?)
            {
                db.rejected(job, &code).map_err(|_| "invalid")?;
                return Err("denied");
            }
        }
        if status != 200 {
            return Err(Self::failure(status));
        }
        let ack = reply(&bytes)?;
        if ack
            .get("requestId")
            .is_some_and(|v| v != &body["requestId"])
            || ["orderId", "executionId", "receiptId"]
                .iter()
                .any(|k| ack[k] != body[k])
        {
            return Err("invalid");
        }
        if ack["result"] == "EVIDENCE_ONLY" {
            // A late first execution may have won between the second grant
            // and its receipt. Keep both, but only Matrix REUSE may advance.
            if job.recovery.is_some() && self.check_owner(&job.intent).is_ok() {
                db.reported(job).map_err(|_| "invalid")?;
            } else {
                db.evidence(job).map_err(|_| "invalid")?;
            }
            return Err("denied");
        }
        if ack["result"] != "ACK" {
            return Err("invalid");
        }
        // REVIEW acknowledges evidence, never a usable successor. A second
        // execution can also receive REVIEW when a successor conflicts.
        if ack["billing"] == "REVIEW"
            && [
                "estimatedUsdMicros",
                "actualUsdMicros",
                "chargedAt",
                "chargeEvidence",
            ]
            .iter()
            .any(|k| ack.get(k).is_some_and(|v| !v.is_null()))
        {
            return Err("invalid");
        }
        if job.intent.endpoint == CATALOG && ack["reason"] == "ALL_IDENTITIES_INVALID" {
            let count = body["items"].as_array().map_or(0, Vec::len);
            if count == 0
                || ack["billing"] != "REVIEW"
                || ack["quarantined"] != count
                || !ack["nextPosition"].is_null()
                || ack.get("accepted").is_some()
                || ack.get("gap").is_some()
            {
                return Err("invalid");
            }
            db.rejected(job, "ALL_IDENTITIES_INVALID")
                .map_err(|_| "invalid")?;
            return Err("catalog_format");
        }
        if Ledger::has_isolation(&ack) {
            page = Some(Ledger::accepted_catalog(job, &ack).map_err(|_| "invalid")?);
        }
        if let Some(ref result) = page
            && (result.empty_continuation(&job.intent)
                || (job.recovery.is_some() && ack["billing"] == "REVIEW"))
        {
            if ack["billing"] != "REVIEW" {
                return Err("invalid");
            }
            if ack.get("gap").is_some() {
                self.check_owner(&job.intent)?;
                db.record_gap(job, result, &ack).map_err(|_| "invalid")?;
            } else if job.recovery.is_none() && job.deadline.is_some() {
                // The server starts its own five-second clock on this ACK.
                let now = now_ms().map_err(|_| "unavailable")?;
                let until = db.empty_acknowledged(job, now).map_err(|_| "invalid")?;
                self.schedule(until.saturating_sub(now));
            } else {
                db.reported(job).map_err(|_| "invalid")?;
            }
            return Err("busy");
        }
        let Some(page) = page else {
            if ack["billing"] != "REVIEW" {
                return Err("invalid");
            }
            if body["error"] == "READ_TIMEOUT" && job.recovery.is_none() {
                let now = now_ms().map_err(|_| "unavailable")?;
                let until = db.timeout_acknowledged(job, now).map_err(|_| "invalid")?;
                self.schedule(until.saturating_sub(now));
                // This first lookup can recover a result, never a send permit.
                if self.check_owner(&job.intent).is_ok()
                    && let Ok((200, bytes)) = self
                        .call(
                            &format!("collection/requests/{}", job.intent.request_id),
                            None,
                        )
                        .await
                    && let Ok(page) = self.reuse(db, job, &bytes)
                {
                    return Ok(page);
                }
            } else {
                db.reported(job).map_err(|_| "invalid")?;
            }
            self.refresh.notify_one();
            return Err("unavailable");
        };
        let commit = Ledger::checked_page(job, &page, &ack, !posted).map_err(|_| "invalid")?;
        self.check_owner(&job.intent)?;
        commit(db).map_err(|_| "invalid")?;
        Ok(page)
    }
}
