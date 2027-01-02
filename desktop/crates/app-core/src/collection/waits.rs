//! Waiting is a negative constraint, never a reusable permission.
use super::{Job, Ledger, Page, invalid, storage, valid_id};
use rusqlite::params;
use std::io;
impl Job {
    /// The local timer only permits checking an original order. It never
    /// authorizes a provider call. Both causes consume the same retry slot.
    pub fn retry_deadline(&self) -> Option<u64> {
        let body = self.receipt.as_ref()?;
        let valid = match body["outcome"].as_str()? {
            "UNKNOWN" => {
                body["error"] == "READ_TIMEOUT"
                    && body.get("items").is_none()
                    && body.get("providerRequestId").is_none()
            }
            "PAGE" => {
                body.get("error").is_none()
                    && body["providerRequestId"].as_str().is_some_and(valid_id)
                    && Page::paired(body, &self.intent)
                        .is_ok_and(|p| p.empty_continuation(&self.intent))
            }
            _ => false,
        };
        (self.started
            && self.recovery.is_none()
            && self.reported
            && valid
            && body["version"] == 1
            && body["receiptId"].as_str().is_some_and(valid_id)
            && body["requestId"] == self.intent.request_id
            && body["orderId"] == self.order.as_deref()?
            && body["executionId"] == self.execution.as_deref()?)
        .then_some(self.deadline?)
        .filter(|d| *d > 0)
    }
    pub fn can_recheck(&self, started: u64) -> bool {
        self.retry_deadline().is_some_and(|d| started >= d)
    }
}
impl Ledger {
    pub fn empty_acknowledged(&self, job: &Job, now: u64) -> io::Result<u64> {
        let until = job
            .deadline
            .ok_or_else(invalid)?
            .max(now.checked_add(5000).ok_or_else(invalid)?);
        if self.db.execute("UPDATE executions SET reported=1,deadline=? WHERE id=? AND job=? AND order_id=? AND sent=1 AND reported=0 AND attempt=0 AND fault IS NULL AND deadline IS NOT NULL AND receipt IS NOT NULL",params![i64::try_from(until).map_err(|_|invalid())?,job.execution,job.intent.request_id,job.order]).map_err(storage)?!=1{return Err(invalid())}
        Ok(until)
    }
    pub fn extend_wait(&self, scope: &str, until: u64) -> io::Result<()> {
        if !matches!(
            scope,
            "account"
                | "mock.discovery.page"
                | "mock.creator.page"
                | "mock.creator.profile"
                | "mock.catalog.page"
        ) {
            return Err(invalid());
        }
        self.db
            .execute(
                "INSERT INTO collection_waits(scope,until_ms) VALUES(?,?)
            ON CONFLICT(scope) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)",
                params![scope, i64::try_from(until).map_err(|_| invalid())?],
            )
            .map_err(storage)?;
        Ok(())
    }
    pub fn waiting(&self, endpoint: &str, now: u64) -> io::Result<bool> {
        self.db.query_row("SELECT EXISTS(SELECT 1 FROM collection_waits WHERE scope IN ('account',?1) AND until_ms>?2)",
          params![endpoint,i64::try_from(now).map_err(|_|invalid())?],|r|r.get(0)).map_err(storage)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scopes_only_extend_until_expiry_and_new_round_is_independent() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("waits");
        let ledger = Ledger::open(&path, true, "ws", "org", "dev", &[]).unwrap();
        ledger.extend_wait("mock.discovery.page", 400).unwrap();
        ledger.extend_wait("account", 300).unwrap();
        drop(ledger);
        let ledger = Ledger::open(&path, false, "ws", "org", "dev", &[]).unwrap();
        ledger.extend_wait("mock.discovery.page", 200).unwrap();
        assert!(ledger.waiting("mock.catalog.page", 299).unwrap());
        assert!(!ledger.waiting("mock.catalog.page", 300).unwrap());
        assert!(ledger.waiting("mock.discovery.page", 399).unwrap());
        assert!(!ledger.waiting("mock.discovery.page", 400).unwrap());
        ledger.extend_wait("account", 600).unwrap();
        assert!(ledger.waiting("mock.catalog.page", 599).unwrap());
        assert!(!ledger.waiting("mock.catalog.page", 600).unwrap());
    }
}
