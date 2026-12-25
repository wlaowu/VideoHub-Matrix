use super::*;
use crate::publisher::RequestState;
use crate::publisher::billing::BillingRecord;
pub(super) const TABLES: &str = "CREATE TABLE IF NOT EXISTS publisher_billing_requests(request_id TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS publisher_billing_state(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS publisher_legacy_ai_requests(request_id TEXT PRIMARY KEY NOT NULL) STRICT;";
impl Workspace {
    pub(in crate::publisher) fn billing_failed(&self, id: &str) -> Result<bool> {
        Ok(self.billing_request(id)?.is_some_and(|r| {
            r.receipt.is_some_and(|receipt| {
                receipt["requestId"] == r.request_id
                    && receipt["taskId"] == r.task_id
                    && receipt["operation"] == r.operation
                    && receipt["phase"] == r.phase
                    && receipt["priceVersion"] == r.quote.price_version
                    && receipt["state"] == "failed"
                    && receipt["chargedCredits"] == 0
                    && receipt["resultAvailable"] == false
            })
        }))
    }
    pub(in crate::publisher) fn billing_request(&self, id: &str) -> Result<Option<BillingRecord>> {
        self.lock()?
            .connection
            .query_row(
                "SELECT body FROM publisher_billing_requests WHERE request_id=?1",
                [id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .map(|s| serde_json::from_str(&s).map_err(Into::into))
            .transpose()
    }
    pub(in crate::publisher) fn billing_previous(
        &self,
        task: &str,
        operation: &str,
        phase: &str,
    ) -> Result<Option<BillingRecord>> {
        self.lock()?.connection.query_row("SELECT body FROM publisher_billing_requests WHERE json_extract(body,'$.task_id')=?1 AND json_extract(body,'$.operation')=?2 AND json_extract(body,'$.phase')=?3 ORDER BY rowid DESC LIMIT 1",params![task,operation,phase],|r|r.get::<_,String>(0)).optional()?.map(|s|serde_json::from_str(&s).map_err(Into::into)).transpose()
    }
    pub(in crate::publisher) fn save_billing_request(&self, r: &BillingRecord) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        tx.execute("INSERT INTO publisher_billing_requests VALUES(?1,?2) ON CONFLICT(request_id) DO UPDATE SET body=excluded.body",params![r.request_id,serde_json::to_string(r)?])?;
        let confirmed_failure = r.receipt.as_ref().is_some_and(|receipt| {
            receipt["requestId"] == r.request_id
                && receipt["taskId"] == r.task_id
                && receipt["operation"] == r.operation
                && receipt["phase"] == r.phase
                && receipt["priceVersion"] == r.quote.price_version
                && receipt["state"] == "failed"
                && receipt["chargedCredits"] == 0
                && receipt["resultAvailable"] == false
        });
        if confirmed_failure {
            let body: Option<String> = tx
                .query_row("SELECT body FROM jobs WHERE id=?1", [&r.task_id], |row| {
                    row.get(0)
                })
                .optional()?;
            if let Some(body) = body {
                let mut job = self.owned(serde_json::from_str::<Job>(&body)?)?;
                if let Some(request) = job.ai_requests.values_mut().find(|request| {
                    request.key == r.request_id
                        && matches!(
                            request.state,
                            RequestState::Pending | RequestState::Received
                        )
                }) {
                    // Commit the confirmed receipt and its matching intent together.
                    // A late receipt cannot end a replacement or a completed result.
                    request.state = RequestState::Failed;
                    tx.execute(
                        "UPDATE jobs SET body=?1 WHERE id=?2",
                        params![serde_json::to_string(&job)?, job.id],
                    )?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }
    pub(in crate::publisher) fn billing_consent(&self) -> Result<Option<String>> {
        Ok(self
            .lock()?
            .connection
            .query_row(
                "SELECT body FROM publisher_billing_state WHERE id=1",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()?)
    }
    pub(in crate::publisher) fn confirm_billing(&self, version: &str) -> Result<()> {
        self.lock()?.connection.execute("INSERT INTO publisher_billing_state VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET body=excluded.body",[version])?;
        Ok(())
    }
}
