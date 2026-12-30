use super::*;
use crate::receipt::error_code;

fn reply(bytes: &[u8]) -> Outcome<Value> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "invalid")?;
    if value["version"] != 1 || value.get("code").is_some() {
        return Err("invalid");
    }
    Ok(value)
}

impl Service {
    pub(in crate::pairing::business) async fn recover(&mut self, mode: &str) -> Outcome<()> {
        let mut db = self.ledger(mode)?;
        let jobs = db.pending().map_err(|_| "unavailable")?;
        if !jobs.iter().any(|j| j.started) || self.workspace().await?.provider != mode {
            return Ok(());
        }
        for job in jobs {
            if job.started {
                // A failed lookup must not authorize a resend, or block other creators.
                let _ = self.resume(&mut db, &job).await;
            }
        }
        Ok(())
    }

    pub(super) async fn resume(&self, db: &mut Ledger, job: &Job) -> Outcome<()> {
        if let Some(body) = &job.receipt
            && !job.reported
        {
            return self.report(db, job, body, true).await.map(|_| ());
        }
        self.check_owner(&job.intent)?;
        let (status, bytes) = self
            .call(
                &format!("collection/requests/{}", job.intent.request_id),
                None,
            )
            .await?;
        if status != 200 {
            return Err(Self::failure(status));
        }
        self.reuse(db, job, &bytes).map(|_| ())
    }

    pub(super) fn reuse(&self, db: &Ledger, job: &Job, bytes: &[u8]) -> Outcome<Page> {
        let value = reply(bytes)?;
        let order = value["orderId"]
            .as_str()
            .filter(|id| valid_id(id))
            .ok_or("invalid")?;
        if value.get("reservedUsdMicros").is_some_and(|v| v != "0") {
            return Err("invalid");
        }
        if value
            .get("requestId")
            .is_some_and(|id| id != &job.intent.request_id)
        {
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
        let page = Page::parse(&value, &job.intent).map_err(|_| "invalid")?;
        if !matches!(value["billing"].as_str(), Some("ESTIMATED" | "CHARGED"))
            || value.get("pageSha256").is_some_and(|h| h != &page.digest())
        {
            return Err("invalid");
        }
        self.check_owner(&job.intent)?;
        db.remember(job, order).map_err(|_| "invalid")?;
        db.complete(job, &page).map_err(|_| "invalid")?;
        Ok(page)
    }

    pub(super) async fn record(
        &self,
        db: &mut Ledger,
        job: &Job,
        p: &Permit,
        response: io::Result<crate::receipt::Response>,
    ) -> Outcome<Page> {
        let result =
            crate::receipt::prepare(db, job, p, response, now_ms, true).map_err(|_| "invalid")?;
        let body = result.body;
        db.save_receipt(p, &body, result.deadline, result.raw_position.as_ref())
            .map_err(|_| "unavailable")?;
        let stored = db
            .pending()
            .map_err(|_| "unavailable")?
            .into_iter()
            .find(|j| j.execution.as_deref() == Some(&p.execution_id))
            .ok_or("unavailable")?;
        self.report(db, &stored, &body, false).await
    }

    async fn report(&self, db: &Ledger, job: &Job, body: &Value, lookup: bool) -> Outcome<Page> {
        let receipt = body["receiptId"]
            .as_str()
            .filter(|id| valid_id(id))
            .ok_or("invalid")?;
        if body["version"] != 1
            || body["requestId"] != job.intent.request_id
            || body["orderId"].as_str() != job.order.as_deref()
            || body["executionId"].as_str() != job.execution.as_deref()
        {
            return Err("invalid");
        }
        let page = match body["outcome"].as_str() {
            Some("PAGE") => Some(Page::parse(body, &job.intent).map_err(|_| "invalid")?),
            Some("UNKNOWN") => None,
            _ => return Err("invalid"),
        };
        let path = format!("collection/receipts/{receipt}");
        let mut posted = !lookup;
        let (mut status, mut bytes) = if lookup {
            let original = self.call(&path, None).await?;
            if original.0 == 404 && error_code(&original.1).is_ok_and(|code| code == "NOT_FOUND") {
                posted = true;
                self.call("collection/receipts", Some(body.clone())).await?
            } else {
                original
            }
        } else {
            self.call("collection/receipts", Some(body.clone())).await?
        };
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
            db.evidence(job).map_err(|_| "invalid")?;
            return Err("denied");
        }
        if ack["result"] != "ACK" {
            return Err("invalid");
        }
        let Some(page) = page else {
            if ack["billing"] != "REVIEW" {
                return Err("invalid");
            }
            db.reported(job).map_err(|_| "invalid")?;
            self.refresh.notify_one();
            return Err("unavailable");
        };
        let billing = ack["billing"].as_str();
        let estimate_is_valid = match ack.get("estimatedUsdMicros") {
            Some(value) if value.is_null() => billing == Some("ESTIMATED"),
            Some(value) => value
                .as_str()
                .is_some_and(|s| s.parse::<u64>().is_ok_and(|n| n.to_string() == s)),
            None => false,
        };
        if !matches!(billing, Some("ESTIMATED" | "CHARGED"))
            || ack.get("nextPosition") != body.get("nextPosition")
            || !estimate_is_valid
            || ((!posted || ack.get("pageSha256").is_some()) && ack["pageSha256"] != page.digest())
        {
            return Err("invalid");
        }
        self.check_owner(&job.intent)?;
        db.complete(job, &page).map_err(|_| "invalid")?;
        Ok(page)
    }
}
