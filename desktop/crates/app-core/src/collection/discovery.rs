//! Paired-only discovery evidence belongs to the same bound database as the
//! original receipts. Never augment the shared Matrix page or its digest.
use super::{Intent, Job, Ledger, Page, Position, invalid, page::CATALOG, storage, valid_id};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io;

mod screening;
mod supplement;
pub use screening::{Sample, Screening, assessment_sample};
pub use supplement::{supplements, web_first_page};
mod plans;
pub use plans::{Plan, Tracking};

pub(super) fn initialize(db: &Connection) -> io::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS source_clues(
        execution TEXT PRIMARY KEY REFERENCES executions(id), details TEXT NOT NULL,
        observed INTEGER NOT NULL DEFAULT(unixepoch()*1000)) STRICT;
        CREATE TABLE IF NOT EXISTS resolved_catalog_gaps(
        gap TEXT PRIMARY KEY REFERENCES jobs(id), closed_by TEXT NOT NULL REFERENCES jobs(id)) STRICT;
        CREATE TABLE IF NOT EXISTS completed_catalog_rounds(
        assignment TEXT NOT NULL,uid TEXT NOT NULL, job TEXT PRIMARY KEY REFERENCES jobs(id),
        finished INTEGER NOT NULL DEFAULT(unixepoch()*1000)) STRICT;
        CREATE TABLE IF NOT EXISTS catalog_schedule(
        assignment TEXT PRIMARY KEY REFERENCES assignments(id), uid TEXT NOT NULL,
        last_attempt INTEGER, last_success INTEGER, next_check INTEGER) STRICT;
        CREATE TABLE IF NOT EXISTS catalog_gaps(
        job TEXT PRIMARY KEY REFERENCES jobs(id),retry TEXT UNIQUE NOT NULL,assignment TEXT NOT NULL,
        uid TEXT NOT NULL,sec TEXT NOT NULL,batch TEXT NOT NULL,successor TEXT NOT NULL,stopped INTEGER NOT NULL,
        confirmation TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS screening_results(
        digest TEXT PRIMARY KEY, decision TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS tracking_modes(
        assignment TEXT PRIMARY KEY, uid TEXT NOT NULL, mode TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS discovery_plan(id INTEGER PRIMARY KEY CHECK(id=1),settings TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS discovery_requests(
          kind TEXT PRIMARY KEY,request TEXT NOT NULL UNIQUE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS catalog_turns(
          assignment TEXT PRIMARY KEY REFERENCES assignments(id),served INTEGER NOT NULL,priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 4)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS plan_runs(day TEXT NOT NULL, topic TEXT NOT NULL, batch TEXT NOT NULL, state TEXT NOT NULL,
        PRIMARY KEY(day,topic)) STRICT;
        CREATE TABLE IF NOT EXISTS discovery_imports(
          batch TEXT PRIMARY KEY, payload TEXT NOT NULL, observed INTEGER NOT NULL DEFAULT(unixepoch()*1000)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS discovery_focus(
          creator TEXT NOT NULL, work TEXT NOT NULL, observed INTEGER NOT NULL DEFAULT(unixepoch()*1000), PRIMARY KEY(creator,work)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS remote_assessments(
          creator TEXT NOT NULL, assignment TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL,
          PRIMARY KEY(creator,assignment)
        ) STRICT;").map_err(storage)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lead {
    pub uid: String,
    pub work_id: String,
    pub sec_user_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HitPage {
    pub request: String,
    pub query: String,
    pub page: u16,
    pub more: bool,
    pub hits: Vec<Lead>,
    pub observed: Option<i64>,
}

impl Ledger {
    pub fn save_import(&self, batch: &str, payload: &Value) -> io::Result<()> {
        self.db.execute("INSERT INTO discovery_imports(batch,payload) VALUES(?,?) ON CONFLICT(batch) DO UPDATE SET payload=excluded.payload, observed=unixepoch()*1000",params![batch,payload.to_string()]).map_err(storage)?;
        Ok(())
    }
    pub fn import_batch(&self, batch: &str) -> io::Result<Value> {
        let raw: String = self
            .db
            .query_row(
                "SELECT payload FROM discovery_imports WHERE batch=?",
                [batch],
                |row| row.get(0),
            )
            .map_err(storage)?;
        serde_json::from_str(&raw).map_err(|_| invalid())
    }
    pub fn imports(&self) -> io::Result<Vec<Value>> {
        let mut stmt = self
            .db
            .prepare(
                "SELECT payload FROM discovery_imports ORDER BY observed DESC,rowid DESC LIMIT 32",
            )
            .map_err(storage)?;
        let mut rows = stmt.query([]).map_err(storage)?;
        let mut used = 0;
        let mut list = vec![];
        while let Some(r) = rows.next().map_err(storage)? {
            let raw: String = r.get(0).map_err(storage)?;
            let mut data: Value = serde_json::from_str(&raw)?;
            data.as_object_mut().ok_or_else(invalid)?.remove("request");
            used += data.to_string().len();
            if used > 1024 * 1024 {
                break;
            }
            list.push(data);
        }
        Ok(list)
    }
    pub fn save_focus(&self, creator: &str, work: &str) -> io::Result<()> {
        self.db.execute("INSERT INTO discovery_focus(creator,work) VALUES(?,?) ON CONFLICT(creator,work) DO UPDATE SET observed=unixepoch()*1000",params![creator,work]).map_err(storage)?;
        Ok(())
    }
    pub fn focuses(&self) -> io::Result<Vec<Value>> {
        let mut stmt = self
            .db
            .prepare(
                "SELECT creator,work,observed FROM discovery_focus ORDER BY observed DESC LIMIT 32",
            )
            .map_err(storage)?;
        stmt.query_map([],|r|Ok(json!({"creatorUid":r.get::<_,String>(0)?,"workId":r.get::<_,String>(1)?,"observed":r.get::<_,i64>(2)?}))).map_err(storage)?.collect::<rusqlite::Result<Vec<_>>>().map_err(storage)
    }
    pub fn save_assessment(
        &self,
        creator: &str,
        assignment: &str,
        revision: u32,
        payload: &Value,
    ) -> io::Result<()> {
        self.db.execute("INSERT INTO remote_assessments(creator,assignment,revision,payload) VALUES(?,?,?,?) ON CONFLICT(creator,assignment) DO UPDATE SET revision=excluded.revision,payload=excluded.payload",params![creator,assignment,i64::from(revision),payload.to_string()]).map_err(storage)?;
        Ok(())
    }
    pub fn assessments(&self) -> io::Result<Vec<Value>> {
        let mut stmt=self.db.prepare("SELECT creator,assignment,revision,payload FROM remote_assessments ORDER BY rowid DESC LIMIT 100").map_err(storage)?;
        stmt.query_map([], |r| {
            let mut v: Value = serde_json::from_str(&r.get::<_, String>(3)?)
                .map_err(|_| rusqlite::Error::InvalidQuery)?;
            v["creatorUid"] = json!(r.get::<_, String>(0)?);
            v["assignmentId"] = json!(r.get::<_, String>(1)?);
            v["revision"] = json!(r.get::<_, i64>(2)?);
            Ok(v)
        })
        .map_err(storage)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(storage)
    }

    pub fn legacy_discovery_position(&self, batch: &str, query: &str) -> io::Result<Option<Value>> {
        let raw:Option<String>=self.db.query_row("SELECT intent FROM jobs WHERE json_extract(intent,'$.endpoint')='mock.discovery.page'
         AND json_extract(intent,'$.batchId')=? AND json_extract(intent,'$.params.query')=? AND json_extract(intent,'$.position.cursor')='0' LIMIT 1",
         params![batch,query],|r|r.get(0)).optional().map_err(storage)?;
        raw.map(|s| Ok(json!(Intent::parse(&serde_json::from_str(&s)?)?.position)))
            .transpose()
    }

    /// A continuation is selected by the last confirmed request only. The UI
    /// has no authority to choose a position, a batch, or skip a page.
    pub fn search_position(
        &self,
        batch: &str,
        policy: &str,
        query: &str,
        after: &str,
    ) -> io::Result<Position> {
        let (request,wire,page):(String,String,String)=self.db.query_row("SELECT id,intent,page FROM jobs
          WHERE json_extract(intent,'$.endpoint')='mock.discovery.page' AND json_extract(intent,'$.params.query')=?1
          AND json_extract(intent,'$.batchId')=?2 AND page IS NOT NULL AND evidence=0
          AND json_extract(intent,'$.position.page') IS NOT NULL ORDER BY rowid DESC LIMIT 1",params![query,batch],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(storage)?;
        let previous = Intent::parse(&serde_json::from_str(&wire)?)?;
        if request != after
            || request != previous.request_id
            || !previous.matches_policy(batch, policy)
        {
            return Err(invalid());
        }
        let confirmed = Page::paired(&serde_json::from_str(&page)?, &previous)?;
        match confirmed.next() {
            Some(pos @ Position::V5 { page: 2..=200, .. }) => Ok(pos.clone()),
            _ => Err(invalid()),
        }
    }

    pub fn hit_pages(&self, batch: &str) -> io::Result<Vec<HitPage>> {
        let mut stmt=self.db.prepare("SELECT j.id,j.intent,j.page,c.details,c.observed FROM jobs j
          LEFT JOIN executions e ON e.job=j.id AND e.reported=1 AND e.receipt IS NOT NULL
           AND e.id IN (SELECT execution FROM receipt_confirmations)
          LEFT JOIN source_clues c ON c.execution=e.id
          WHERE j.page IS NOT NULL AND j.evidence=0 AND json_extract(j.intent,'$.endpoint')='mock.discovery.page'
          AND json_extract(j.intent,'$.batchId')=? ORDER BY j.rowid DESC LIMIT 200").map_err(storage)?;
        let mut rows = stmt.query([batch]).map_err(storage)?;
        let mut out = vec![];
        while let Some(r) = rows.next().map_err(storage)? {
            let val = |i| r.get::<_, String>(i).map_err(storage);
            let intent = Intent::parse(&serde_json::from_str(&val(1)?)?)?;
            let query = intent.params["query"].as_str().ok_or_else(invalid)?;
            let page: Value = serde_json::from_str(&val(2)?)?;
            let details: Value = serde_json::from_str(
                &r.get::<_, Option<String>>(3)
                    .map_err(storage)?
                    .unwrap_or_else(|| "null".into()),
            )?;
            let mut hits: Vec<Lead> = if details["leads"].is_array() {
                serde_json::from_value(details["leads"].clone())?
            } else {
                vec![]
            };
            if hits.is_empty()
                && let Some(items) = page["items"].as_array()
            {
                hits.extend(items.iter().filter_map(|i| {
                    Some(Lead {
                        uid: i["creatorUid"].as_str()?.into(),
                        work_id: i["workId"].as_str()?.into(),
                        sec_user_id: i["secUserId"].as_str()?.into(),
                        account: None,
                        name: None,
                    })
                }));
            }
            hits.retain(|h| {
                valid_id(&h.sec_user_id)
                    && super::page::decimal(&h.work_id)
                    && Some(h.uid.as_str()) != query.strip_prefix("SIMILAR:")
                    && page["items"]
                        .as_array()
                        .is_some_and(|items| items.iter().any(|i| i["creatorUid"] == h.uid))
            });
            out.push(HitPage {
                request: val(0)?,
                query: query.to_string(),
                page: match intent.position {
                    Position::V5 { page, .. } => page,
                    _ => 1,
                },
                more: page["hasMore"] == true,
                hits,
                observed: r.get(4).map_err(storage)?,
            });
        }
        Ok(out)
    }

    /// A REVIEW gap is not a paid/accepted PAGE. Keep both original attempts
    /// and require the explicit Matrix decision plus our own matching cursors.
    pub fn record_gap(&self, job: &Job, page: &Page, ack: &Value) -> io::Result<()> {
        let i = &job.intent;
        let retry = job.recovery.as_ref().ok_or_else(invalid)?;
        let assignment = i.assignment_id.as_ref().ok_or_else(invalid)?;
        let uid = i.params["creatorUid"].as_str().ok_or_else(invalid)?;
        let sec = i.params["secUserId"].as_str().ok_or_else(invalid)?;
        if i.endpoint != CATALOG
            || !self.allowed(i)?
            || !page.empty_continuation(i)
            || self.visited(i, page)?
            || ack.as_object().is_none_or(|obj| {
                obj.keys().any(|k| {
                    !matches!(
                        k.as_str(),
                        "version"
                            | "receiptId"
                            | "orderId"
                            | "executionId"
                            | "result"
                            | "billing"
                            | "gap"
                            | "pageSha256"
                            | "nextPosition"
                            | "requestId"
                    )
                })
            })
            || ack.get("requestId").is_some_and(|id| id != retry)
            || ack["gap"] != true
            || ack["result"] != "ACK"
            || ack
                .get("pageSha256")
                .is_some_and(|sha| sha != &page.digest())
            || ack["billing"] != "REVIEW"
            || ack["version"] != 1
        {
            return Err(invalid());
        }
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        let (a,b,prev):(String,String,bool)=tx.query_row("SELECT first.receipt,second.receipt,
          EXISTS(SELECT 1 FROM catalog_gaps WHERE assignment=?4 AND uid=?5 AND sec=?6 AND batch=?7 AND successor=?8)
          FROM jobs j JOIN executions first ON first.job=j.id AND first.attempt=0 AND first.reported=1 AND first.request=j.id
          JOIN executions second ON second.job=j.id AND second.attempt=1 AND second.reported=0 AND second.request=j.recovery_id
          WHERE j.id=?1 AND second.id=?2 AND second.order_id=?3 AND first.order_id=second.order_id
          AND json_extract(first.receipt,'$.executionId')=first.id AND json_extract(second.receipt,'$.executionId')=second.id
          AND json_extract(first.receipt,'$.requestId')=first.request AND json_extract(second.receipt,'$.requestId')=second.request
          AND json_extract(first.receipt,'$.orderId')=j.order_id AND json_extract(second.receipt,'$.orderId')=j.order_id
          AND first.fault IS NULL AND second.fault IS NULL
          AND j.page IS NULL AND j.evidence=0 AND first.sent=1 AND second.sent=1 AND j.intent=?9 AND j.recovery_id=?10",
          params![i.request_id,job.execution,job.order,assignment,uid,sec,i.batch_id,json!(i.position).to_string(),json!(i).to_string(),retry],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(storage)?;
        let first: Value = serde_json::from_str(&a)?;
        let second: Value = serde_json::from_str(&b)?;
        let next = json!(page.next());
        if first["version"] != 1
            || second["version"] != 1
            || first["receiptId"] == second["receiptId"]
            || ![&first, &second].iter().all(|v| {
                v["receiptId"].as_str().is_some_and(valid_id)
                    && v["providerRequestId"].as_str().is_some_and(valid_id)
                    && v.get("error").is_none()
            })
            || first["outcome"] != "PAGE"
            || second["outcome"] != "PAGE"
            || Page::paired(&first, i)?.digest() != page.digest()
            || Page::paired(&second, i)?.digest() != page.digest()
            || ack.get("nextPosition").is_none()
            || (!ack["nextPosition"].is_null() && (prev || ack["nextPosition"] != next))
            || ["receiptId", "orderId", "executionId"]
                .iter()
                .any(|field| ack[*field] != second[*field])
        {
            return Err(invalid());
        }
        tx.execute(
            "INSERT INTO catalog_gaps VALUES(?,?,?,?,?,?,?,?,?)",
            params![
                i.request_id,
                retry,
                assignment,
                uid,
                sec,
                i.batch_id,
                next.to_string(),
                ack["nextPosition"].is_null(),
                ack.to_string()
            ],
        )
        .map_err(storage)?;
        self.reported(job)?;
        self.evidence(job)?;
        tx.commit().map_err(storage)
    }
    pub fn gap_count(&self, assignment: &str, uid: &str) -> io::Result<u32> {
        self.db.query_row("SELECT count(*) FROM catalog_gaps WHERE assignment=? AND uid=? AND job NOT IN(SELECT gap FROM resolved_catalog_gaps)",params![assignment,uid],|r|r.get(0)).map_err(storage)
    }
    pub fn gap_requests(
        &self,
        assignment: &str,
        uid: &str,
        batch: &str,
    ) -> io::Result<Vec<String>> {
        let mut stmt=self.db.prepare("SELECT job,retry FROM catalog_gaps WHERE assignment=? AND uid=? AND (batch<>? OR stopped=0)").map_err(storage)?;
        let mut requests = vec![];
        let mut rows = stmt
            .query(params![assignment, uid, batch])
            .map_err(storage)?;
        while let Some(row) = rows.next().map_err(storage)? {
            requests.push(row.get(0).map_err(storage)?);
            requests.push(row.get(1).map_err(storage)?);
        }
        Ok(requests)
    }
}
#[cfg(test)]
mod tests;
