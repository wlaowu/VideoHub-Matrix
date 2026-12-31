use super::{Response, Station, invalid};
use crate::receipt::{Report, prepare};
use serde_json::Value;
use std::io;
use videohub_matrix_core::collection::{Job, Page, Permit, valid_id};

fn receipt_error(response: &Response) -> io::Result<String> {
    crate::receipt::error_code(&response.body)
}

impl Station {
    pub(super) fn receipt(
        &self,
        job: &Job,
        p: &Permit,
        result: io::Result<Response>,
    ) -> io::Result<Report> {
        prepare(
            &self.ledger,
            job,
            p,
            result,
            || self.now(),
            self.config.recovery_sync,
        )
    }

    pub(super) async fn report(&mut self, job: &Job, lookup: bool) -> io::Result<()> {
        let receipt = job.receipt.as_ref().ok_or_else(invalid)?;
        let id = receipt["receiptId"]
            .as_str()
            .filter(|s| valid_id(s))
            .ok_or_else(invalid)?;
        if receipt["version"] != 1 || receipt.get("errorCode").is_some() {
            return Err(invalid());
        }
        let catalog_page = job.intent.is_catalog_read() && receipt["outcome"] == "PAGE";
        let mut invalid_page = false;
        match receipt["outcome"].as_str() {
            Some("PAGE") => {
                if catalog_page && lookup {
                    if !receipt["providerRequestId"].as_str().is_some_and(valid_id)
                        || receipt.get("error").is_some()
                    {
                        return Err(invalid());
                    }
                    invalid_page = Page::parse(receipt, &job.intent).is_err();
                } else {
                    Page::parse(receipt, &job.intent)?;
                }
            }
            Some("ERROR" | "UNKNOWN")
                if matches!(
                    receipt["error"].as_str(),
                    Some(
                        "401"
                            | "402"
                            | "403"
                            | "404"
                            | "429"
                            | "500"
                            | "READ_TIMEOUT"
                            | "DISCONNECTED"
                            | "INVALID_PAGE"
                            | "UNEXPECTED_RESPONSE"
                    )
                ) => {}
            _ => return Err(invalid()),
        }
        if receipt["requestId"]
            != job
                .recovery
                .as_ref()
                .unwrap_or(&job.intent.request_id)
                .as_str()
            || receipt["orderId"] != job.order.as_deref().ok_or_else(invalid)?
            || receipt["executionId"] != job.execution.as_deref().ok_or_else(invalid)?
        {
            return Err(invalid());
        }
        let path = format!("collection/receipts/{id}");
        if lookup {
            let response = self.call(&path, None).await?;
            let missing = if catalog_page {
                response.status == 404 && receipt_error(&response)? == "NOT_FOUND"
            } else {
                response.missing(receipt["requestId"].as_str().ok_or_else(invalid)?, Some(id))
            };
            if !missing {
                return self.confirm(job, receipt, response, true).await;
            }
        }
        if !invalid_page {
            let response = self.call("collection/receipts", Some(receipt)).await?;
            if !catalog_page
                || response.status != 400
                || receipt_error(&response)? != "INVALID_INPUT"
            {
                return self.confirm(job, receipt, response, false).await;
            }
            // An input error alone is not evidence that the receipt is absent.
            let lookup = self.call(&path, None).await?;
            if lookup.status != 404 || receipt_error(&lookup)? != "NOT_FOUND" {
                return self.confirm(job, receipt, lookup, true).await;
            }
        }
        let replacement = self.ledger.replace_invalid_page(job)?;
        let response = self.call("collection/receipts", Some(&replacement)).await?;
        self.confirm(job, &replacement, response, false).await
    }

    async fn confirm(
        &mut self,
        job: &Job,
        receipt: &Value,
        reply: Response,
        lookup: bool,
    ) -> io::Result<()> {
        if reply.status == 409 && receipt["outcome"] == "PAGE" && job.intent.is_catalog_read() {
            let code = receipt_error(&reply)?;
            if code == "IDENTITY_CONFLICT"
                || (code == "CATALOG_NO_PROGRESS"
                    && self.ledger.repeated_catalog_page(job, receipt)?)
            {
                return self.ledger.rejected(job, &code);
            }
            return Err(invalid());
        }
        let ack = reply.value()?;
        if reply.status != 200
            || ack
                .get("requestId")
                .is_some_and(|id| id != &receipt["requestId"])
            || ["orderId", "executionId", "receiptId"]
                .iter()
                .any(|k| ack[k] != receipt[k])
        {
            return Err(invalid());
        }
        if ack["result"] == "EVIDENCE_ONLY" {
            return self.ledger.evidence(job);
        }
        if ack["result"] != "ACK" {
            return Err(invalid());
        }
        if matches!(receipt["outcome"].as_str(), Some("UNKNOWN" | "ERROR")) {
            if ack["billing"] != "REVIEW" {
                return Err(invalid());
            }
            // A snapshot taken before this ACK cannot clear the new hold.
            self.recovery = None;
            return self.ledger.reported(job);
        }
        let page = Page::parse(receipt, &job.intent)?;
        let billing = ack["billing"].as_str();
        let estimate_is_valid = match ack.get("estimatedUsdMicros") {
            Some(value) if value.is_null() => billing == Some("ESTIMATED"),
            Some(value) => value
                .as_str()
                .is_some_and(|s| s.parse::<u64>().is_ok_and(|n| n.to_string() == s)),
            None => false,
        };
        if receipt["outcome"] != "PAGE"
            || !matches!(billing, Some("ESTIMATED" | "CHARGED"))
            || ack.get("nextPosition") != receipt.get("nextPosition")
            || !estimate_is_valid
            || ((lookup || ack.get("pageSha256").is_some()) && ack["pageSha256"] != page.digest())
        {
            return Err(invalid());
        }
        self.current(job).await?;
        self.ledger.complete(job, &page)
    }
}
