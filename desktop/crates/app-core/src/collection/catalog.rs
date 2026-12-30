//! A workspace is bound to one matrix. Retain original pages in jobs and
//! receipts, and project each Douyin work only once for local recovery.
use super::{
    Intent, Job, Ledger, Page, invalid,
    page::{CATALOG, PROFILE},
    storage,
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::{io, time::{SystemTime, UNIX_EPOCH}};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS catalog_creators(
 uid TEXT PRIMARY KEY, sec TEXT UNIQUE NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS catalog_works(
 work_id TEXT PRIMARY KEY, creator TEXT NOT NULL REFERENCES catalog_creators(uid),
 item TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS drama_groups(
 group_id TEXT PRIMARY KEY, creator TEXT NOT NULL, drama_key TEXT NOT NULL,
 weak INTEGER NOT NULL, works TEXT NOT NULL, missing TEXT NOT NULL,
 completion TEXT NOT NULL, delivery_blocked INTEGER NOT NULL,
 version TEXT NOT NULL, updated_at INTEGER NOT NULL
) STRICT;";

// Called inside the workspace binding transaction. Old v4 builds replaced
// metadata on every overlap. Only repair a projection we can match to the
// last confirmed occurrence. Keep its previous bytes and all source pages.
pub(super) fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(SCHEMA)?;
    let upgraded:bool=db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='catalog_projection_history')",
        [],|row|row.get(0))?;
    if upgraded {
        return Ok(());
    }
    db.execute_batch("CREATE TABLE catalog_projection_history(
        work_id TEXT PRIMARY KEY, creator TEXT NOT NULL, previous TEXT NOT NULL, original TEXT NOT NULL
    ) STRICT;")?;
    // Pending continuations can be enqueued first. Only a confirmed cursor
    // chain from zero determines page order; item.key orders ties in a page.
    db.execute(
        "WITH RECURSIVE pages AS (
            SELECT json_extract(intent,'$.params.creatorUid') uid,
                   json_extract(intent,'$.params.secUserId') sec,
                   json_extract(intent,'$.position.cursor') cursor,
                   json_extract(position,'$.cursor') next, page
            FROM jobs WHERE page IS NOT NULL AND evidence=0 AND json_extract(intent,'$.endpoint')=?1
        ), chain(uid,sec,next,page,depth) AS (
            SELECT uid,sec,next,page,1 FROM pages WHERE cursor='0'
            UNION ALL
            SELECT p.uid,p.sec,p.next,p.page,c.depth+1 FROM chain c JOIN pages p
              ON p.uid=c.uid AND p.sec=c.sec AND p.cursor=c.next
             WHERE c.depth < (SELECT count(*) FROM pages)
        ), occurrences AS (
            SELECT c.uid, json_extract(i.value,'$.workId') work_id, i.value,
                   first_value(i.value) OVER sequence original,
                   row_number() OVER sequence n, count(*) OVER sequence total
            FROM chain c JOIN catalog_creators owner ON owner.uid=c.uid AND owner.sec=c.sec,
                 json_each(c.page,'$.items') i
            WINDOW sequence AS (PARTITION BY c.uid,json_extract(i.value,'$.workId')
                ORDER BY c.depth,i.key ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
        )
        INSERT INTO catalog_projection_history
        SELECT w.work_id,w.creator,w.item,o.original FROM occurrences o
        JOIN catalog_works w ON w.work_id=o.work_id AND w.creator=o.uid
        WHERE o.n=o.total AND w.item=o.value AND w.item<>o.original",
        [CATALOG],
    )?;
    db.execute(
        "UPDATE catalog_works AS w SET item=h.original FROM catalog_projection_history AS h
                WHERE w.work_id=h.work_id AND w.creator=h.creator AND w.item=h.previous",
        [],
    )?;
    Ok(())
}

impl Ledger {
    pub(super) fn catalog_start(&self, intent: &Intent) -> io::Result<bool> {
        // A fresh request number or batch does not certify a continuation.
        let uid = intent.params["creatorUid"].as_str().ok_or_else(invalid)?;
        let sec = intent.params["secUserId"].as_str().ok_or_else(invalid)?;
        let cursor = json!(intent.position);
        self.db
            .query_row(
                "SELECT NOT EXISTS(SELECT 1 FROM catalog_creators WHERE (uid=?1)<>(sec=?2))
             AND (?3='0' OR EXISTS(SELECT 1 FROM jobs WHERE page IS NOT NULL
              AND json_extract(intent,'$.endpoint')=?4
              AND json_extract(intent,'$.params.creatorUid')=?1
              AND json_extract(intent,'$.params.secUserId')=?2
              AND position=?5))",
                params![
                    uid,
                    sec,
                    cursor["cursor"].as_str(),
                    CATALOG,
                    cursor.to_string()
                ],
                |row| row.get(0),
            )
            .map_err(storage)
    }

    // A 409 about a repeat only applies to a whole nonterminal page from
    // this read chain. A pinned work or a partial overlap is not a repeat.
    pub fn repeated_catalog_page(&self, job: &Job, receipt: &Value) -> io::Result<bool> {
        fn ids(page: &Value) -> BTreeSet<&str> {
            page["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|item| item["workId"].as_str())
                .collect()
        }
        let intent = &job.intent;
        let current = ids(receipt);
        if intent.endpoint != CATALOG || receipt["hasMore"] != true || current.len() < 2 {
            return Ok(false);
        }
        let mut stmt = self
            .db
            .prepare(
                "SELECT page FROM jobs WHERE page IS NOT NULL
            AND json_extract(intent,'$.endpoint')=?1
            AND json_extract(intent,'$.batchId')=?2
            AND json_extract(intent,'$.params.creatorUid')=?3
            AND json_extract(intent,'$.params.secUserId')=?4",
            )
            .map_err(storage)?;
        let pages = stmt
            .query_map(
                params![
                    CATALOG,
                    intent.batch_id,
                    intent.params["creatorUid"].as_str(),
                    intent.params["secUserId"].as_str()
                ],
                |row| row.get::<_, String>(0),
            )
            .map_err(storage)?;
        for page in pages {
            let prior: Value = serde_json::from_str(&page.map_err(storage)?)?;
            if ids(&prior) == current {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// A cursor loop must be reported as a failed page, before Matrix ACKs it.
    pub fn catalog_loop(&self, intent: &Intent, page: &Page) -> io::Result<bool> {
        Ok(intent.endpoint == CATALOG && self.visited(intent, page)?)
    }
}

pub(super) fn project(db: &Connection, intent: &Intent, page: &Page) -> io::Result<()> {
    if !intent.is_catalog_read() {
        return Ok(());
    }
    let value = json!(page);
    let uid = if intent.endpoint == PROFILE {
        &value["items"][0]["creatorUid"]
    } else {
        &intent.params["creatorUid"]
    };
    let uid = uid.as_str().ok_or_else(invalid)?;
    let sec = intent.params["secUserId"].as_str().ok_or_else(invalid)?;
    // Conflicting bindings roll back the whole ACK, never reassign an identity.
    if db
        .execute(
            "INSERT INTO catalog_creators(uid,sec) VALUES(?1,?2)
        ON CONFLICT(uid) DO UPDATE SET sec=excluded.sec WHERE sec=excluded.sec",
            [uid, sec],
        )
        .map_err(storage)?
        != 1
    {
        return Err(invalid());
    }
    if intent.endpoint == CATALOG {
        // Keep the first complete record, including unknown episodes. A
        // different creator must still fail the row-count guard below.
        let mut insert = db
            .prepare(
                "INSERT INTO catalog_works(work_id,creator,item) VALUES(?1,?2,?3)
            ON CONFLICT(work_id) DO UPDATE SET item=catalog_works.item WHERE creator=excluded.creator",
            )
            .map_err(storage)?;
        let items = value["items"].as_array().ok_or_else(invalid)?;
        for item in items {
            if insert
                .execute(params![item["workId"].as_str(), uid, item.to_string()])
                .map_err(storage)?
                != 1
            {
                return Err(invalid());
            }
        }
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| invalid())?
            .as_millis();
        let now_ms = i64::try_from(now_ms).map_err(|_| invalid())?;
        let result = crate::drama::group_catalog_json(uid, items, now_ms).map_err(|_| invalid())?;
        for group in result.groups {
            db.execute(
                "INSERT INTO drama_groups(group_id,creator,drama_key,weak,works,missing,completion,delivery_blocked,version,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
                 ON CONFLICT(group_id) DO UPDATE SET creator=excluded.creator, drama_key=excluded.drama_key,
                 weak=excluded.weak, works=excluded.works, missing=excluded.missing, completion=excluded.completion,
                 delivery_blocked=excluded.delivery_blocked, version=excluded.version, updated_at=excluded.updated_at",
                params![
                    group.group_id,
                    group.creator_uid,
                    group.drama_key,
                    group.weak_clue,
                    serde_json::to_string(&group.works).map_err(|_| invalid())?,
                    serde_json::to_string(&group.missing_episodes).map_err(|_| invalid())?,
                    serde_json::to_string(&group.completion).map_err(|_| invalid())?,
                    group.delivery_blocked,
                    group.version,
                    now_ms,
                ],
            )
            .map_err(storage)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recover_first_record_from_confirmed_pages_in_cursor_not_enqueue_order() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(super::super::orders::SCHEMA).unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute("INSERT INTO catalog_creators VALUES('07','sec')", [])
            .unwrap();
        let first = json!({"workId":"004","title":"原题","episode":null});
        let overwritten = json!({"workId":"004","title":"改题","episode":12});
        db.execute(
            "INSERT INTO catalog_works(work_id,creator,item) VALUES('004','07',?)",
            [overwritten.to_string()],
        )
        .unwrap();
        for (cursor, next, items) in [
            ("20", Value::Null, json!([overwritten])),
            ("0", json!({"cursor":"20"}), json!([first, overwritten])),
        ] {
            let intent = json!({"endpoint":CATALOG,"params":{"creatorUid":"07","secUserId":"sec"},"position":{"cursor":cursor}});
            let page = json!({"items":items,"hasMore":!next.is_null(),"nextPosition":next});
            db.execute("INSERT INTO jobs(id,intent,query_key,position,started,page) VALUES(?1,?2,?1,?3,1,?4)",
                params![cursor,intent.to_string(),next.to_string(),page.to_string()]).unwrap();
        }
        for _ in 0..2 {
            initialize(&db).unwrap();
            let previous: String = db
                .query_row("SELECT previous FROM catalog_projection_history", [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(previous, overwritten.to_string());
            let item: String = db
                .query_row("SELECT item FROM catalog_works", [], |r| r.get(0))
                .unwrap();
            assert_eq!(serde_json::from_str::<Value>(&item).unwrap(), first);
        }
    }
}
