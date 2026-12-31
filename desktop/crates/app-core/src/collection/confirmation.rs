//! Wire limits apply to the complete Matrix envelope, not the provider page.
use super::{Job, Ledger, Page, invalid, page::CATALOG, storage};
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
    CREATE TABLE IF NOT EXISTS catalog_isolations(
        execution TEXT PRIMARY KEY REFERENCES executions(id), positions TEXT NOT NULL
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

    /// Validate the exact positions authorized by Matrix against the original
    /// envelope. Missing, repeated, unrecognized or unsorted entries fail closed.
    pub fn accepted_catalog(job: &Job, ack: &Value) -> io::Result<Page> {
        if job.intent.endpoint != CATALOG || ack["version"] != 1 || ack["result"] != "ACK" {
            return Err(invalid());
        }
        let mut raw = job.receipt.clone().ok_or_else(invalid)?;
        let rows = raw["items"].as_array_mut().ok_or_else(invalid)?;
        if rows.len() > 20 {
            return Err(invalid());
        }
        let skipped = ack["isolated"].as_array().ok_or_else(invalid)?;
        if skipped.is_empty()
            || skipped.len() >= rows.len()
            || ack["quarantined"] != skipped.len()
            || ack["accepted"] != rows.len() - skipped.len()
        {
            return Err(invalid());
        }
        let mut prior = rows.len();
        for item in skipped.iter().rev() {
            let pos = item["itemIndex"]
                .as_u64()
                .and_then(|p| usize::try_from(p).ok())
                .filter(|p| *p < prior)
                .ok_or_else(invalid)?;
            if item.as_object().is_none_or(|r| r.len() != 2)
                || !matches!(
                    item["reason"].as_str(),
                    Some("INVALID_ID" | "IDENTITY_CONFLICT" | "DUPLICATE_ID")
                )
            {
                return Err(invalid());
            }
            prior = pos;
            rows.remove(pos);
        }
        let result = Page::paired(&raw, &job.intent)?;
        if ack["pageSha256"] != result.digest() {
            return Err(invalid());
        }
        Ok(result)
    }
    pub fn has_isolation(ack: &Value) -> bool {
        ["isolated", "accepted", "quarantined"]
            .iter()
            .any(|key| ack.get(key).is_some())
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
        if Self::has_isolation(ack) && Self::accepted_catalog(job, ack)?.digest() != digest {
            return Err(invalid());
        }
        if job.intent.endpoint == CATALOG
            && !Self::has_isolation(ack)
            && Page::paired(receipt, &job.intent)?.digest() != digest
        {
            return Err(invalid());
        }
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
                if let Some(rows) = ack.get("isolated") {
                    tx.execute(
                        "INSERT INTO catalog_isolations(execution,positions) VALUES(?1,?2)",
                        params![execution, rows.to_string()],
                    )
                    .map_err(storage)?;
                }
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
