use super::{Response, Station, invalid};
use serde_json::{Value, json};
use std::io;
use uuid::Uuid;
use videohub_matrix_core::collection::{Job, Page, Permit, valid_id};

use time::{OffsetDateTime, macros::format_description};

pub(super) struct Report {
    pub body: Value,
    pub deadline: Option<u64>,
    pub raw_position: Option<Value>,
}

fn retry_at(now: u64, header: Option<&str>) -> u64 {
    if let Some(value) = header {
        if let Ok(seconds) = value.parse::<u64>() {
            return now.saturating_add(seconds.saturating_mul(1000));
        }
        // HTTP-date form of Retry-After is in GMT, independent of local timezone.
        let format = format_description!(
            "[weekday repr:short], [day] [month repr:short] [year] [hour]:[minute]:[second] GMT"
        );
        if let Ok(date) = time::PrimitiveDateTime::parse(value, format) {
            return (date.assume_utc().unix_timestamp().max(0) as u64) * 1000;
        }
    }
    now.saturating_add(60_000)
}

fn iso(ms: u64) -> io::Result<String> {
    let format =
        format_description!("[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z");
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .map_err(|_| invalid())?
        .format(format)
        .map_err(|_| invalid())
}

impl Station {
    pub(super) fn receipt(
        &self,
        job: &Job,
        p: &Permit,
        result: io::Result<Response>,
    ) -> io::Result<Report> {
        let mut body = json!({
            "version":1,"requestId":p.request_id,"orderId":p.order_id,
            "executionId":p.execution_id,"receiptId":Uuid::new_v4().to_string()
        });
        let mut evidence = None;
        let (error, deadline) = match result {
            Ok(r) if r.status == 200 => {
                let data = serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null);
                if data["providerRequestId"].as_str().is_some_and(valid_id)
                    && let Ok((page, raw_position)) = Page::from_provider(&data, &job.intent)
                {
                    if self.ledger.catalog_loop(&job.intent, &page)? {
                        evidence = raw_position;
                    } else {
                        body["outcome"] = json!("PAGE");
                        body["providerRequestId"] = data["providerRequestId"].clone();
                        for (k, v) in json!(page).as_object().ok_or_else(invalid)? {
                            body[k] = v.clone();
                        }
                        return Ok(Report {
                            body,
                            deadline: None,
                            raw_position,
                        });
                    }
                }
                ("INVALID_PAGE", None)
            }
            Ok(r) => match r.status {
                401 => ("401", None),
                402 => ("402", None),
                403 => {
                    if let Some(scope) = r.scope {
                        body["scope"] = json!(scope);
                    }
                    ("403", None)
                }
                404 => ("404", None),
                429 => {
                    let until =
                        retry_at(self.now()?, r.retry_after.as_deref()).min(253_402_300_799_999);
                    if r.retry_after.is_some() || !self.config.recovery_sync {
                        body["retryAt"] = json!(iso(until)?);
                    }
                    if let Some(scope) = r.scope {
                        body["scope"] = json!(scope);
                    }
                    ("429", Some(until))
                }
                500..=599 => ("500", None),
                _ => ("UNEXPECTED_RESPONSE", None),
            },
            Err(e) if e.kind() == io::ErrorKind::TimedOut => {
                ("READ_TIMEOUT", Some(self.now()?.saturating_add(300_000)))
            }
            Err(e) if e.kind() == io::ErrorKind::InvalidData => ("INVALID_PAGE", None),
            Err(_) => ("DISCONNECTED", None),
        };
        body["outcome"] = json!("UNKNOWN");
        body["error"] = json!(error);
        Ok(Report {
            body,
            deadline,
            raw_position: evidence,
        })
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
        match receipt["outcome"].as_str() {
            Some("PAGE") => {
                Page::parse(receipt, &job.intent)?;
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
        if lookup {
            let response = self
                .call(&format!("collection/receipts/{id}"), None)
                .await?;
            if !response.missing(receipt["requestId"].as_str().ok_or_else(invalid)?, Some(id)) {
                return self.confirm(job, receipt, response, true).await;
            }
        }
        let response = self.call("collection/receipts", Some(receipt)).await?;
        self.confirm(job, receipt, response, false).await
    }

    async fn confirm(
        &mut self,
        job: &Job,
        receipt: &Value,
        reply: Response,
        lookup: bool,
    ) -> io::Result<()> {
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
        if receipt["outcome"] != "PAGE"
            || !matches!(ack["billing"].as_str(), Some("ESTIMATED" | "CHARGED"))
            || ack.get("nextPosition") != receipt.get("nextPosition")
            || !ack["estimatedUsdMicros"]
                .as_str()
                .is_some_and(|s| s.parse::<u64>().is_ok_and(|n| n.to_string() == s))
            || ((lookup || ack.get("pageSha256").is_some()) && ack["pageSha256"] != page.digest())
        {
            return Err(invalid());
        }
        self.current(job).await?;
        self.ledger.complete(job, &page)
    }
}
