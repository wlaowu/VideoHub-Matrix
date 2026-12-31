//! Wire limits apply to the complete Matrix envelope, not the provider page.
use super::{Job, Ledger, Page, invalid, storage};
use rusqlite::{Connection, params};
use serde_json::Value;
use std::io;

pub const MAX_RECEIPT_BYTES: usize = 1024 * 1024;

pub(super) fn initialize(tx: &Connection) -> io::Result<()> {
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS receipt_confirmations(
      execution TEXT PRIMARY KEY REFERENCES executions(id),receipt_id TEXT UNIQUE NOT NULL,
      page_digest TEXT NOT NULL, billing TEXT NOT NULL,estimated_usd_micros TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS rejected_sizes(
      execution TEXT PRIMARY KEY REFERENCES executions(id),receipt_id TEXT UNIQUE NOT NULL,
      byte_count INTEGER NOT NULL
    ) STRICT;",
    )
    .map_err(storage)
}

impl Ledger {
    // A proxy can reject even a smaller request. After a 413, use the existing
    // receipt lookup only. Do not truncate the page or turn it into a failure.
    pub fn lookup_only(&self, job: &Job, receipt: &Value, too_large: bool) -> io::Result<bool> {
        let execution = job.execution.as_deref().ok_or_else(invalid)?;
        let id = receipt["receiptId"].as_str().ok_or_else(invalid)?;
        let size = serde_json::to_vec(receipt)?.len();
        if too_large || size > MAX_RECEIPT_BYTES {
            self.db.execute("INSERT INTO rejected_sizes(execution,receipt_id,byte_count) VALUES(?,?,?) ON CONFLICT(execution) DO NOTHING",params![execution,id,i64::try_from(size).map_err(|_|invalid())?]).map_err(storage)?;
            return Ok(true);
        }
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM rejected_sizes WHERE execution=?)",
                [execution],
                |r| r.get(0),
            )
            .map_err(storage)
    }

    /// Validate before any assignment recheck, then publish both rows in a
    /// single transaction only if the online recheck still permits it.
    pub fn checked_page<'a>(
        job: &'a Job,
        page: &'a Page,
        ack: &'a Value,
        lookup: bool,
    ) -> io::Result<impl FnOnce(&Ledger) -> io::Result<()> + 'a> {
        let receipt = job.receipt.as_ref().ok_or_else(invalid)?;
        let execution = job.execution.as_deref().ok_or_else(invalid)?;
        let id = receipt["receiptId"].as_str().ok_or_else(invalid)?;
        let digest = page.digest();
        let billing = ack["billing"].as_str().ok_or_else(invalid)?;
        let amount = match ack.get("estimatedUsdMicros") {
            Some(Value::Null) if billing == "ESTIMATED" => None,
            Some(Value::String(s)) if s.parse::<u64>().is_ok_and(|n| n.to_string() == *s) => {
                Some(s)
            }
            _ => return Err(invalid()),
        };
        if !matches!(billing, "ESTIMATED" | "CHARGED")
            || ack["result"] != "ACK"
            || receipt["outcome"] != "PAGE"
            || ack["receiptId"] != id
            || ack["executionId"] != execution
            || ack["orderId"] != receipt["orderId"]
            || ack.get("nextPosition") != receipt.get("nextPosition")
            || ((lookup || ack.get("pageSha256").is_some()) && ack["pageSha256"] != digest)
        {
            return Err(invalid());
        }
        Ok(move |db: &Ledger| {
            db.commit_page(job, page, |tx| {
                tx.execute(
                    "INSERT INTO receipt_confirmations VALUES(?,?,?,?,?)",
                    params![execution, id, digest, billing, amount],
                )
                .map_err(storage)?;
                Ok(())
            })
        })
    }
}
