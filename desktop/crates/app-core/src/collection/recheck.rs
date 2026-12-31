//! A post-deadline Matrix check is evidence, not a reusable permit. The
//! original receipt, proof and unique claim must agree before the HTTP POST.
use super::{Job, Ledger, Page, invalid, storage, valid_id};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io;

#[derive(Deserialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum Reason {
    ReadTimeout,
    EmptyPage,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryCheck {
    version: u8,
    decision: String,
    order_id: String,
    previous_execution_id: String,
    reason: Reason,
    recovery_check: String,
}

impl RecoveryCheck {
    pub fn parse(raw: &[u8], job: &Job) -> io::Result<Self> {
        if raw.len() > 8192 || raw.trim_ascii_start().first() != Some(&b'{') {
            return Err(invalid());
        }
        // Parse the original bytes so duplicate protocol fields cannot be collapsed.
        let check: Self = serde_json::from_slice(raw).map_err(|_| invalid())?;
        if check.version != 1
            || check.decision != "RECOVERY_ELIGIBLE"
            || !valid_id(&check.recovery_check)
            || !valid_id(&check.order_id)
            || !valid_id(&check.previous_execution_id)
            || job.order.as_ref() != Some(&check.order_id)
            || job.execution.as_ref() != Some(&check.previous_execution_id)
        {
            return Err(invalid());
        }
        Ok(check)
    }
}

impl Ledger {
    pub fn reserve_recheck(
        &self,
        job: &mut Job,
        check: RecoveryCheck,
        started: u64,
        request: String,
    ) -> io::Result<Value> {
        if !job.can_recheck(started)
            || !self.allowed(&job.intent)?
            || !valid_id(&request)
            || request == job.intent.request_id
            || job.order.as_ref() != Some(&check.order_id)
            || job.execution.as_ref() != Some(&check.previous_execution_id)
        {
            return Err(invalid());
        }
        let receipt = job.receipt.as_ref().ok_or_else(invalid)?;
        let reason = match check.reason {
            Reason::ReadTimeout
                if receipt["outcome"] == "UNKNOWN" && receipt["error"] == "READ_TIMEOUT" =>
            {
                "READ_TIMEOUT"
            }
            Reason::EmptyPage
                if receipt["outcome"] == "PAGE"
                    && Page::paired(receipt, &job.intent)?.empty_continuation(&job.intent) =>
            {
                "EMPTY_PAGE"
            }
            _ => return Err(invalid()),
        };
        let started = i64::try_from(started).map_err(|_| invalid())?;
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        // Re-read after lookup. Any changed receipt, outstanding report, other
        // attempt, recovered page or charge evidence invalidates this check.
        let (ended,local_missing,pending_missing,charge_unknown,stored_receipt,stored_intent)=tx.query_row(
            "SELECT e.attempt=0 AND e.sent=1 AND e.reported=1 AND e.request=j.id
                  AND e.deadline<=?4 AND e.deadline>0
                  AND ((?5='READ_TIMEOUT' AND e.fault='READ_TIMEOUT') OR (?5='EMPTY_PAGE' AND e.fault IS NULL)),
              j.page IS NULL AND j.evidence=0 AND j.started=1 AND j.recovery_id IS NULL
                  AND NOT EXISTS(SELECT 1 FROM executions x WHERE x.order_id=j.order_id AND x.id<>e.id),
              NOT EXISTS(SELECT 1 FROM executions x WHERE x.order_id=j.order_id AND x.reported=0)
                  AND NOT EXISTS(SELECT 1 FROM rejected_sizes WHERE execution=e.id),
              NOT EXISTS(SELECT 1 FROM receipt_confirmations WHERE execution=e.id),
              e.receipt,j.intent
             FROM jobs j JOIN executions e ON e.job=j.id AND e.order_id=j.order_id
             WHERE j.id=?1 AND j.order_id=?2 AND e.id=?3",
            params![job.intent.request_id,check.order_id,check.previous_execution_id,started,reason],
            |r|Ok((r.get::<_,bool>(0)?,r.get::<_,bool>(1)?,r.get::<_,bool>(2)?,r.get::<_,bool>(3)?,
                r.get::<_,String>(4)?,r.get::<_,String>(5)?)),
        ).map_err(storage)?;
        if serde_json::from_str::<Value>(&stored_receipt)? != *receipt
            || serde_json::from_str::<Value>(&stored_intent)? != json!(job.intent)
        {
            return Err(invalid());
        }
        // Only the normalized, exact no-result envelopes can assert missing
        // cache and unknown charge. Never forward arbitrary receipt properties.
        let mut expected = json!({"version":1,"receiptId":receipt["receiptId"],"requestId":job.intent.request_id,"orderId":check.order_id,"executionId":check.previous_execution_id,"outcome":receipt["outcome"]});
        match check.reason {
            Reason::ReadTimeout => expected["error"] = json!("READ_TIMEOUT"),
            Reason::EmptyPage => {
                expected["items"] = json!([]);
                expected["hasMore"] = json!(true);
                expected["providerRequestId"] = receipt["providerRequestId"].clone();
                expected["nextPosition"] = receipt["nextPosition"].clone();
            }
        }
        let cache_missing = receipt.get("cacheUrl").is_none() && receipt.get("cache_url").is_none();
        if !ended
            || !local_missing
            || !pending_missing
            || !charge_unknown
            || !cache_missing
            || *receipt != expected
        {
            return Err(invalid());
        }
        let payload = json!({"version":1,"requestId":request,"orderId":check.order_id,"previousExecutionId":check.previous_execution_id,
       "reason":reason,"recoveryCheck":check.recovery_check,
       "proof":{"ended":ended,"localMissing":local_missing,"pendingMissing":pending_missing,"cacheMissing":cache_missing,"chargeUnknown":charge_unknown}});
        tx.execute_batch("CREATE TABLE IF NOT EXISTS recovery_checks(
      request_id TEXT PRIMARY KEY, job TEXT UNIQUE NOT NULL REFERENCES jobs(id),
      previous_execution_id TEXT UNIQUE NOT NULL REFERENCES executions(id),
      recovery_check TEXT UNIQUE NOT NULL,reason TEXT NOT NULL,started_ms INTEGER NOT NULL,payload TEXT NOT NULL
    ) STRICT;").map_err(storage)?;
        tx.execute(
            "INSERT INTO recovery_checks VALUES(?,?,?,?,?,?,?)",
            params![
                request,
                job.intent.request_id,
                check.previous_execution_id,
                check.recovery_check,
                reason,
                started,
                payload.to_string()
            ],
        )
        .map_err(storage)?;
        let saved=tx.execute(
            "UPDATE jobs SET recovery_id=? WHERE id=? AND recovery_id IS NULL AND page IS NULL AND evidence=0",
            params![request,job.intent.request_id],
        ).map_err(storage)?;
        if saved != 1 {
            return Err(invalid());
        }
        tx.commit().map_err(storage)?;
        job.recovery = Some(request);
        Ok(payload)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collection::{Intent, Permit};
    fn candidate() -> Value {
        json!({"version":1,"decision":"RECOVERY_ELIGIBLE","orderId":"order","previousExecutionId":"prior","reason":"READ_TIMEOUT","recoveryCheck":"9492c884-d5e3-4f41-9d63-edc0798bd31a"})
    }
    #[test]
    fn a_changed_local_record_or_pending_evidence_invalidates_the_check() {
        for change in [
            "pending",
            "page",
            "charge",
            "unposted",
            "deadline",
            "local_cache",
            "second",
            "mismatch",
            "duplicate",
        ] {
            let dir = tempfile::tempdir().unwrap();
            let mut db =
                Ledger::open(&dir.path().join("ledger"), true, "ws", "org", "device", &[]).unwrap();
            let session = db.bind("station".into(), "session".into()).unwrap();
            let fixture: Value = serde_json::from_str(include_str!(
                "../../../../contracts/fixtures/collection-v1.json"
            ))
            .unwrap();
            let intent = Intent::parse(&fixture["discovery"]["authorize"]["request"]).unwrap();
            db.enqueue(&intent).unwrap();
            let job = db.pending().unwrap().pop().unwrap();
            db.start(&job).unwrap();
            let raw=json!({"version":1,"requestId":intent.request_id,"orderId":"order","executionId":"prior","decision":"GRANTED","keyVersion":"k1","reservedUsdMicros":"0"}).to_string();
            let permit = Permit::paired(raw.as_bytes(), &job, "k1").unwrap();
            db.grant(&job, &permit, raw.as_bytes(), &session).unwrap();
            db.mark_sent(&job, &permit).unwrap();
            let mut receipt = json!({"version":1,"receiptId":"r1","orderId":"order","executionId":"prior","requestId":intent.request_id,"outcome":"UNKNOWN","error":"READ_TIMEOUT"});
            if change == "local_cache" {
                receipt["cache_url"] = json!("present")
            }
            db.save_receipt(&permit, &receipt, Some(300000), None)
                .unwrap();
            db.reported(&db.pending().unwrap().pop().unwrap()).unwrap();
            let mut pending = db.pending().unwrap().pop().unwrap();
            let mut proof = candidate();
            let sql = match change {
                "pending" => "UPDATE executions SET reported=0",
                "page" => "UPDATE jobs SET page='{}'",
                "charge" => {
                    "INSERT INTO receipt_confirmations VALUES('prior','r1','hash','CHARGED','7')"
                }
                "unposted" => "INSERT INTO rejected_sizes VALUES('prior','r1',1100000)",
                "deadline" => "UPDATE executions SET deadline=500000",
                "second" => {
                    "INSERT INTO executions(id,job,order_id,request,attempt,key_version) SELECT 'e2',id,order_id,'r2',1,'k1' FROM jobs"
                }
                "mismatch" => {
                    proof["reason"] = json!("EMPTY_PAGE");
                    "SELECT 1"
                }
                "duplicate" => {
                    let dup = proof
                        .to_string()
                        .replacen('{', "{\"reason\":\"READ_TIMEOUT\",", 1);
                    assert!(RecoveryCheck::parse(dup.as_bytes(), &pending).is_err());
                    continue;
                }
                _ => "SELECT 1",
            };
            db.db.execute_batch(sql).unwrap();
            let check = RecoveryCheck::parse(proof.to_string().as_bytes(), &pending).unwrap();
            assert!(
                db.reserve_recheck(&mut pending, check, 300000, "r2".into())
                    .is_err(),
                "{change}"
            );
            assert!(
                db.db
                    .query_row("SELECT recovery_id IS NULL FROM jobs", [], |r| r
                        .get::<_, bool>(0))
                    .unwrap()
            );
        }
    }
}
