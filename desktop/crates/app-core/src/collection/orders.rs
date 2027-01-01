use super::{Intent, Ledger, Page, Position, invalid, storage, valid_id};
use crate::{collection_recovery::PendingRecovery, reconnect::Session};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io;
use time::OffsetDateTime;

pub(super) const SCHEMA: &str = "
CREATE TABLE other_owners(creator TEXT PRIMARY KEY, station TEXT NOT NULL) STRICT;
CREATE TABLE jobs(
 id TEXT PRIMARY KEY, intent TEXT NOT NULL, query_key TEXT UNIQUE NOT NULL,
 position TEXT NOT NULL, started INTEGER NOT NULL DEFAULT 0,
 order_id TEXT, recovery_id TEXT UNIQUE, page TEXT, evidence INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE executions(
 id TEXT PRIMARY KEY, job TEXT NOT NULL REFERENCES jobs(id), order_id TEXT NOT NULL,
 request TEXT NOT NULL UNIQUE, attempt INTEGER NOT NULL CHECK(attempt IN(0,1)),
 key_version TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
 receipt TEXT, fault TEXT, deadline INTEGER, reported INTEGER NOT NULL DEFAULT 0,
 UNIQUE(order_id,attempt), UNIQUE(job,attempt)
) STRICT;";

pub struct Job {
    pub intent: Intent,
    pub started: bool,
    pub order: Option<String>,
    pub execution: Option<String>,
    pub receipt: Option<Value>,
    pub deadline: Option<u64>,
    pub reported: bool,
    pub recovery: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Permit {
    version: u8,
    decision: String,
    pub request_id: String,
    pub order_id: String,
    pub execution_id: String,
    key_version: String,
    reserved_usd_micros: String,
    previous_execution_id: Option<String>,
    recovery_number: Option<u8>,
}

impl Permit {
    pub fn paired_grant(&self) -> bool {
        self.reserved_usd_micros == "0"
    }
    pub fn parse(bytes: &[u8], job: &Job, key: &str) -> io::Result<Self> {
        Self::validate(bytes, job, key, false)
    }

    /// The paired API does not reserve funds. A legacy reservation must
    /// never be accepted as a v7 grant, even on a subsequent lookup.
    pub fn paired(bytes: &[u8], job: &Job, key: &str) -> io::Result<Self> {
        Self::validate(bytes, job, key, true)
    }

    fn validate(bytes: &[u8], job: &Job, key: &str, paired: bool) -> io::Result<Self> {
        if bytes.len() > 8192 || bytes.trim_ascii_start().first() != Some(&b'{') {
            return Err(invalid());
        }
        let p: Self = serde_json::from_slice(bytes).map_err(|_| invalid())?;
        let amount = p
            .reserved_usd_micros
            .parse::<u32>()
            .map_err(|_| invalid())?;
        if p.version != 1
            || p.decision != "GRANTED"
            || p.key_version != key
            || !valid_id(key)
            || !valid_id(&p.order_id)
            || !valid_id(&p.execution_id)
            || (amount == 0) != paired
            || amount.to_string() != p.reserved_usd_micros
            || job.order.as_ref().is_some_and(|o| o != &p.order_id)
        {
            return Err(invalid());
        }
        if let Some(id) = &job.recovery {
            if p.request_id != *id
                || p.recovery_number != Some(1)
                || p.previous_execution_id != job.execution
                || job.execution.is_none()
                || job.order.is_none()
                || job.execution.as_ref() == Some(&p.execution_id)
                || (paired && !job.reported)
            {
                return Err(invalid());
            }
        } else if p.request_id != job.intent.request_id
            || p.previous_execution_id.is_some()
            || p.recovery_number.is_some()
            || job.execution.is_some()
        {
            return Err(invalid());
        }
        Ok(p)
    }
}

fn one(changed: rusqlite::Result<usize>) -> io::Result<()> {
    if changed.map_err(storage)? == 1 {
        Ok(())
    } else {
        Err(invalid())
    }
}

impl Ledger {
    pub fn other_owner(&self, creator: &str, station: &str) -> io::Result<()> {
        if !valid_id(station) {
            return Err(invalid());
        }
        one(self.db.execute(
            "INSERT INTO other_owners VALUES(?,?) ON CONFLICT(creator) DO UPDATE SET station=excluded.station",
            [creator,station]))
    }
    // Local holds apply in addition to Matrix budget decisions. Never use
    // elapsed time as permission to replay the operation that failed.
    pub fn blocked(
        &self,
        key: &str,
        endpoint: &str,
        now: u64,
        synchronized: bool,
    ) -> io::Result<bool> {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM executions e JOIN jobs j ON j.id=e.job WHERE
              (json_extract(receipt,'$.scope') IS NOT 'endpoint' OR json_extract(intent,'$.endpoint')=?2)
              AND ((fault IN ('429','RATE_LIMITED') AND deadline>?3)
              OR ((reported=0 OR NOT ?1) AND (key_version=?4 OR fault IN ('402','BALANCE')) AND fault IN ('401','402','403','KEY_INVALID','FORBIDDEN','BALANCE'))))",
                params![synchronized,endpoint,i64::try_from(now).map_err(|_| invalid())?, key],
                |r| r.get(0),
            )
            .map_err(storage)
    }

    pub fn add_assignment(&self, id: &str, creator: &str) -> io::Result<()> {
        if !valid_id(id) || creator.is_empty() || !creator.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid());
        }
        one(self.db.execute(
            "INSERT INTO assignments(id,platform,creator) VALUES(?1,'douyin',?2)
        ON CONFLICT(id) DO UPDATE SET ready=0 WHERE creator=?2 AND platform='douyin'",
            [id, creator],
        ))
    }
    pub fn enqueue(&self, intent: &Intent) -> io::Result<()> {
        let value = json!(intent).to_string();
        // A different batch/request for the same frozen page must resume the
        // original record. A reused request ID with different bytes is invalid.
        let existing: Option<String> = self
            .db
            .query_row(
                "SELECT intent FROM jobs WHERE id=?",
                [&intent.request_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)?;
        if let Some(previous) = existing {
            return if value == previous {
                Ok(())
            } else {
                Err(invalid())
            };
        }
        self.db
            .execute(
                "INSERT INTO jobs(id,intent,query_key,position) VALUES(?1,?2,?3,?4)
         ON CONFLICT(query_key) DO NOTHING",
                params![
                    intent.request_id,
                    value,
                    intent.key(),
                    json!(intent.position).to_string()
                ],
            )
            .map_err(storage)?;
        Ok(())
    }
    pub fn pending(&self) -> io::Result<Vec<Job>> {
        let mut stmt=self.db.prepare(
            "SELECT j.id,j.intent,j.started,j.order_id,e.id,e.receipt,e.deadline,e.reported,j.recovery_id
             FROM jobs j LEFT JOIN executions e ON e.job=j.id
             AND e.attempt=(SELECT max(attempt) FROM executions WHERE job=j.id)
             WHERE j.page IS NULL AND j.evidence=0 ORDER BY j.rowid"
        ).map_err(storage)?;
        let mut rows = stmt.query([]).map_err(storage)?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().map_err(storage)? {
            let intent = Intent::parse(&serde_json::from_str(
                &row.get::<_, String>(1).map_err(storage)?,
            )?)?;
            if intent.request_id != row.get::<_, String>(0).map_err(storage)? {
                return Err(invalid());
            }
            out.push(Job {
                intent,
                started: row.get(2).map_err(storage)?,
                order: row.get(3).map_err(storage)?,
                execution: row.get(4).map_err(storage)?,
                receipt: row
                    .get::<_, Option<String>>(5)
                    .map_err(storage)?
                    .map(|s| serde_json::from_str(&s))
                    .transpose()?,
                deadline: row
                    .get::<_, Option<i64>>(6)
                    .map_err(storage)?
                    .map(u64::try_from)
                    .transpose()
                    .map_err(|_| invalid())?,
                reported: row
                    .get::<_, Option<bool>>(7)
                    .map_err(storage)?
                    .unwrap_or(false),
                recovery: row.get(8).map_err(storage)?,
            });
        }
        Ok(out)
    }
    pub fn allowed(&self, intent: &Intent) -> io::Result<bool> {
        let Some(id) = &intent.assignment_id else {
            return Ok(true);
        };
        Ok(self
            .db
            .query_row(
                "SELECT ready FROM assignments WHERE id=? AND platform='douyin' AND creator=?",
                params![id, intent.params["creatorUid"].as_str()],
                |r| r.get::<_, bool>(0),
            )
            .optional()
            .map_err(storage)?
            == Some(true))
    }
    // A queued page is not authoritative. The preceding job in this read
    // chain must have committed this exact continuation, including its mode.
    pub fn can_start(&self, intent: &Intent) -> io::Result<bool> {
        if intent.endpoint == super::page::RESOLVE {
            return Ok(matches!(&intent.position,Position::App{cursor} if cursor=="0"));
        }
        if intent.endpoint == super::page::CATALOG {
            return self.catalog_start(intent);
        }
        let previous: Option<(bool, String)> = self
            .db
            .query_row(
                "SELECT page IS NOT NULL,position FROM jobs
             WHERE started=1 AND json_extract(intent,'$.batchId')=?1
               AND json_extract(intent,'$.endpoint')=?2
               AND json_extract(intent,'$.params.creatorUid') IS ?3
               AND json_extract(intent,'$.params.query') IS ?4
               AND json_extract(intent,'$.params.secUserId') IS ?5
             ORDER BY rowid DESC LIMIT 1",
                params![
                    intent.batch_id,
                    intent.endpoint,
                    intent.params["creatorUid"].as_str(),
                    intent.params["query"].as_str(),
                    intent.params["secUserId"].as_str()
                ],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(storage)?;
        match previous {
            None => Ok(matches!(
                intent.position,
                Position::App { .. } | Position::V5 { page: 1, .. }
            )),
            Some((confirmed, position)) => Ok(
                confirmed && serde_json::from_str::<Value>(&position)? == json!(intent.position)
            ),
        }
    }

    pub fn start(&self, job: &Job) -> io::Result<()> {
        one(self.db.execute(
            "UPDATE jobs SET started=1 WHERE id=? AND started=0 AND page IS NULL",
            [&job.intent.request_id],
        ))
    }
    /// Only after an explicit no-grant response. Keep the frozen input and
    /// request ID. Never reopen a job which has crossed the grant boundary.
    pub fn defer_ungranted(&self, job: &Job) -> io::Result<()> {
        one(self.db.execute(
            "UPDATE jobs SET started=0
             WHERE id=?1 AND intent=?2 AND started=1 AND order_id IS NULL
             AND page IS NULL AND recovery_id IS NULL AND evidence=0
             AND NOT EXISTS (SELECT 1 FROM executions WHERE job=?1 OR request=?1)",
            params![job.intent.request_id, json!(job.intent).to_string()],
        ))
    }

    pub fn remember(&self, job: &Job, order: &str) -> io::Result<()> {
        if !valid_id(order) {
            return Err(invalid());
        }
        one(self.db.execute(
            "UPDATE jobs SET order_id=?1 WHERE id=?2
             AND (order_id IS NULL OR order_id=?1) AND page IS NULL",
            [order, &job.intent.request_id],
        ))
    }
    pub fn recover(&self, job: &mut Job, id: String) -> io::Result<()> {
        if !valid_id(&id) || id == job.intent.request_id || job.retry_deadline().is_none() {
            return Err(invalid());
        }
        one(self.db.execute(
            "UPDATE jobs SET recovery_id=? WHERE id=? AND recovery_id IS NULL AND started=1
             AND page IS NULL AND evidence=0 AND order_id=? AND EXISTS(SELECT 1 FROM executions e
             WHERE e.job=jobs.id AND e.id=? AND e.order_id=jobs.order_id AND e.attempt=0 AND e.sent=1
             AND e.reported=1 AND e.receipt IS NOT NULL AND e.deadline IS NOT NULL)",
            params![id, job.intent.request_id,job.order,job.execution],
        ))?;
        job.recovery = Some(id);
        Ok(())
    }
    // A grant row is durable before the final network permission check. Never
    // reconstruct the authority to send from a stored row after process loss.
    pub fn grant(
        &mut self,
        job: &Job,
        p: &Permit,
        body: &[u8],
        session: &Session,
    ) -> io::Result<()> {
        self.remember(job, &p.order_id)?;
        if let Some(request) = &job.recovery {
            let pending = PendingRecovery {
                session: session.clone(),
                order_id: p.order_id.clone(),
                previous_execution_id: job.execution.clone().ok_or_else(invalid)?,
                request_id: request.clone(),
                key_version: p.key_version.clone(),
            };
            if pending
                .consume(
                    &mut self.db,
                    session,
                    201,
                    body,
                    p.reserved_usd_micros == "0",
                )
                .map_err(storage)?
                .as_ref()
                != Some(&p.execution_id)
            {
                return Err(invalid());
            }
        }
        one(self.db.execute(
            "INSERT INTO executions(id,job,order_id,request,attempt,key_version)
             VALUES(?,?,?,?,?,?)",
            params![
                p.execution_id,
                job.intent.request_id,
                p.order_id,
                p.request_id,
                job.recovery.is_some(),
                p.key_version
            ],
        ))
    }
    /// A live permit may be rechecked only while the exact persisted execution
    /// is still unsent. Never reconstruct that permit from this predicate.
    pub fn awaiting_dispatch(
        &self,
        intent: &Intent,
        permit: &Permit,
        key: &str,
    ) -> io::Result<bool> {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM jobs j JOIN executions e ON e.job=j.id
             WHERE j.id=?1 AND j.intent=?2 AND j.started=1 AND j.order_id=?3
             AND j.recovery_id IS NULL AND j.page IS NULL AND j.evidence=0
             AND e.request=?1 AND e.order_id=?3 AND e.id=?4 AND e.key_version=?5
             AND e.attempt=0 AND e.sent=0 AND e.receipt IS NULL AND e.reported=0
             AND e.fault IS NULL AND NOT EXISTS(SELECT 1 FROM executions x
             WHERE x.job=j.id AND x.id<>e.id))",
                params![
                    permit.request_id,
                    json!(intent).to_string(),
                    permit.order_id,
                    permit.execution_id,
                    key
                ],
                |r| r.get(0),
            )
            .map_err(storage)
    }

    pub fn mark_sent(&self, job: &Job, p: &Permit) -> io::Result<()> {
        if !self.allowed(&job.intent)? {
            return Err(invalid());
        }
        one(self.db.execute(
            "UPDATE executions SET sent=1 WHERE id=? AND request=? AND sent=0 AND receipt IS NULL
            AND job IN(SELECT id FROM jobs WHERE id=? AND page IS NULL AND evidence=0)",
            params![p.execution_id, p.request_id, job.intent.request_id],
        ))
    }
    pub fn save_receipt(
        &mut self,
        p: &Permit,
        body: &Value,
        deadline: Option<u64>,
        raw_position: Option<&Value>,
    ) -> io::Result<()> {
        self.save_with_clues(p, body, deadline, raw_position, None)
    }
    pub fn save_with_clues(
        &mut self,
        p: &Permit,
        body: &Value,
        deadline: Option<u64>,
        raw_position: Option<&Value>,
        clues: Option<&Value>,
    ) -> io::Result<()> {
        let tx = self.db.transaction().map_err(storage)?;
        if let Some(local) = clues {
            one(tx.execute(
                "INSERT INTO source_clues(execution,details) VALUES(?,?)",
                params![p.execution_id, local.to_string()],
            ))?;
        }
        if let Some(raw) = raw_position {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS provider_positions(
                execution TEXT PRIMARY KEY REFERENCES executions(id),position TEXT NOT NULL
            ) STRICT;",
            )
            .map_err(storage)?;
            one(tx.execute(
                "INSERT INTO provider_positions VALUES(?,?)",
                params![p.execution_id, raw.to_string()],
            ))?;
        }
        // Keep evidence, page and pending report in the same commit.
        one(tx.execute(
            "UPDATE executions SET receipt=?,fault=?,deadline=? WHERE id=? AND receipt IS NULL AND sent=1",
            params![
                body.to_string(),
                body["error"].as_str(),
                deadline
                    .map(i64::try_from)
                    .transpose()
                    .map_err(|_| invalid())?,
                p.execution_id
            ],
        ))?;
        tx.commit().map_err(storage)
    }
    /// After an authoritative miss, persist the replacement before its POST.
    /// The old bytes remain local evidence, even across a second crash.
    pub fn replace_invalid_page(&self, job: &Job) -> io::Result<Value> {
        let old = job.receipt.as_ref().ok_or_else(invalid)?;
        if !job.intent.is_catalog_read() || old["outcome"] != "PAGE" {
            return Err(invalid());
        }
        let body = json!({"version":1,"requestId":old["requestId"],"orderId":old["orderId"],
            "executionId":old["executionId"],"receiptId":old["receiptId"],
            "outcome":"UNKNOWN","error":"INVALID_PAGE"});
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS invalid_page_evidence(
            execution TEXT PRIMARY KEY REFERENCES executions(id),receipt TEXT NOT NULL
        ) STRICT;",
        )
        .map_err(storage)?;
        one(tx.execute(
            "INSERT INTO invalid_page_evidence
            SELECT id,receipt FROM executions WHERE id=? AND job=? AND order_id=? AND request=?
            AND sent=1 AND reported=0 AND json_extract(receipt,'$.receiptId')=?",
            params![
                job.execution,
                job.intent.request_id,
                job.order,
                old["requestId"].as_str(),
                old["receiptId"].as_str()
            ],
        ))?;
        one(tx.execute(
            "UPDATE executions SET receipt=?,fault='INVALID_PAGE' WHERE id=?",
            params![body.to_string(), job.execution],
        ))?;
        tx.commit().map_err(storage)?;
        Ok(body)
    }

    /// A definitive Matrix refusal leaves the original PAGE intact. Mark
    /// only this execution reported and exclude this job from future scans.
    pub fn rejected(&self, job: &Job, code: &str) -> io::Result<()> {
        if !job.intent.is_catalog_read()
            || !matches!(
                code,
                "IDENTITY_CONFLICT" | "CATALOG_NO_PROGRESS" | "ALL_IDENTITIES_INVALID"
            )
        {
            return Err(invalid());
        }
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        one(tx.execute(
            "UPDATE executions SET reported=1,fault=? WHERE id=? AND job=? AND order_id=?
            AND sent=1 AND reported=0 AND json_extract(receipt,'$.outcome')='PAGE'",
            params![code, job.execution, job.intent.request_id, job.order],
        ))?;
        self.evidence(job)?;
        tx.commit().map_err(storage)
    }
    // Server registration can be later than the local read timeout. A lost
    // ACK delays the conservative local deadline, never brings it forward.
    pub fn timeout_acknowledged(&self, job: &Job, now: u64) -> io::Result<u64> {
        let until = job
            .deadline
            .ok_or_else(invalid)?
            .max(now.checked_add(300_000).ok_or_else(invalid)?);
        one(self.db.execute("UPDATE executions SET reported=1,deadline=? WHERE id=? AND job=? AND order_id=? AND sent=1 AND reported=0 AND attempt=0 AND fault='READ_TIMEOUT' AND receipt IS NOT NULL",params![i64::try_from(until).map_err(|_|invalid())?,job.execution,job.intent.request_id,job.order]))?;
        Ok(until)
    }
    pub fn reported(&self, job: &Job) -> io::Result<()> {
        one(self.db.execute(
            "UPDATE executions SET reported=1 WHERE id=? AND receipt IS NOT NULL",
            [&job.execution],
        ))
    }
    pub fn evidence(&self, job: &Job) -> io::Result<()> {
        one(self.db.execute(
            "UPDATE jobs SET evidence=1 WHERE id=? AND page IS NULL",
            [&job.intent.request_id],
        ))
    }
    pub(super) fn visited(&self, intent: &Intent, page: &Page) -> io::Result<bool> {
        if let Some(next) = page.next() {
            // V5's counter advances even if the provider cycles back to an
            // earlier cursor. Compare the opaque tuple without that counter.
            let visited_query = match next {
                Position::App { .. } => {
                    "SELECT EXISTS(SELECT 1 FROM jobs WHERE query_key=? AND started=1)"
                }
                Position::V5 { .. } => {
                    "SELECT EXISTS(SELECT 1 FROM jobs WHERE started=1
                    AND json_remove(query_key,'$[2].page')=json_remove(?1,'$[2].page'))"
                }
            };
            let visited: bool = self
                .db
                .query_row(visited_query, [intent.key_at(next)], |r| r.get(0))
                .map_err(storage)?;
            return Ok(visited);
        }
        Ok(false)
    }
    pub fn complete(&self, job: &Job, page: &Page) -> io::Result<()> {
        self.commit_page(job, page, |_| Ok(()))
    }
    pub(super) fn commit_page(
        &self,
        job: &Job,
        page: &Page,
        confirm: impl FnOnce(&rusqlite::Connection) -> io::Result<()>,
    ) -> io::Result<()> {
        if !self.allowed(&job.intent)? {
            return Err(invalid());
        }
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        if self.visited(&job.intent, page)? {
            return Err(invalid());
        }
        confirm(&tx)?;
        super::catalog::project(&tx, &job.intent, page)?;
        let clean=job.intent.endpoint==super::page::CATALOG && !tx.query_row("SELECT EXISTS(SELECT 1 FROM catalog_isolations x JOIN executions e ON e.id=x.execution JOIN jobs j ON j.id=e.job WHERE json_extract(j.intent,'$.batchId')=?1 AND json_extract(j.intent,'$.assignmentId')=?2 AND json_extract(j.intent,'$.params.creatorUid')=?3)",params![job.intent.batch_id,job.intent.assignment_id,job.intent.params["creatorUid"].as_str()],|row|row.get::<_,bool>(0)).map_err(storage)?;
        if clean
            && json!(page)["items"]
                .as_array()
                .is_some_and(|items| !items.is_empty())
        {
            // Only same native request position and same successor (or a new
            // terminal page there) constitute coverage, never one pinned hit.
            tx.execute("INSERT OR IGNORE INTO resolved_catalog_gaps(gap,closed_by)
              SELECT g.job,?1 FROM catalog_gaps g JOIN jobs prior ON g.job=prior.id
              WHERE g.assignment=?2 AND g.uid=?3 AND g.sec=?4 AND g.batch<>?5
               AND json_extract(prior.intent,'$.position.cursor')=?6 AND (g.successor=?7 OR ?7='null')",
              params![job.intent.request_id,job.intent.assignment_id,job.intent.params["creatorUid"].as_str(),job.intent.params["secUserId"].as_str(),job.intent.batch_id,json!(job.intent.position)["cursor"].as_str(),json!(page.next()).to_string()]).map_err(storage)?;
        }
        if clean && page.next().is_none() {
            let complete = tx
                .query_row(
                    "SELECT NOT EXISTS(SELECT 1 FROM catalog_gaps WHERE assignment=?1 AND uid=?2 AND job NOT IN(SELECT gap FROM resolved_catalog_gaps))",
                    params![job.intent.assignment_id,job.intent.params["creatorUid"].as_str()],
                    |row| row.get::<_, bool>(0),
                )
                .map_err(storage)?;
            if complete {
                let success_at =
                    OffsetDateTime::now_utc().unix_timestamp_nanos() as i64 / 1_000_000;
                tx.execute("INSERT INTO completed_catalog_rounds(assignment,uid,job,finished)
                  SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM catalog_gaps WHERE assignment=?1 AND uid=?2 AND job NOT IN(SELECT gap FROM resolved_catalog_gaps))",
                  params![job.intent.assignment_id,job.intent.params["creatorUid"].as_str(),job.intent.request_id,success_at]).map_err(storage)?;
                super::Ledger::catalog_success_tx(
                    &tx,
                    job.intent.params["creatorUid"]
                        .as_str()
                        .ok_or_else(invalid)?,
                    job.intent.assignment_id.as_deref().ok_or_else(invalid)?,
                    success_at,
                )?;
            }
        }
        one(tx.execute(
            "UPDATE jobs SET page=?,position=? WHERE id=?
             AND page IS NULL AND evidence=0 AND order_id IS NOT NULL",
            params![
                json!(page).to_string(),
                json!(page.next()).to_string(),
                job.intent.request_id
            ],
        ))?;
        tx.execute(
            "UPDATE executions SET reported=1 WHERE job=? AND receipt IS NOT NULL",
            [&job.intent.request_id],
        )
        .map_err(storage)?;
        tx.commit().map_err(storage)
    }
}
