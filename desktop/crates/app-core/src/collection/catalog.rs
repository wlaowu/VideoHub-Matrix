//! A workspace is bound to one matrix. Retain original pages in jobs and
//! receipts, and project each Douyin work only once for local recovery.
use super::{
    Intent, Ledger, Page, invalid,
    page::{CATALOG, PROFILE},
    storage,
};
use rusqlite::{Connection, params};
use serde_json::json;
use std::io;

pub(super) const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS catalog_creators(
 uid TEXT PRIMARY KEY, sec TEXT UNIQUE NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS catalog_works(
 work_id TEXT PRIMARY KEY, creator TEXT NOT NULL REFERENCES catalog_creators(uid),
 item TEXT NOT NULL
) STRICT;";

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

    /// A cursor loop must be reported as a failed page, before Matrix ACKs it.
    pub fn catalog_loop(&self, intent: &Intent, page: &Page) -> io::Result<bool> {
        Ok(intent.endpoint == CATALOG && self.visited(intent, page)?)
    }
}

pub(super) fn project(db: &Connection, intent: &Intent, page: &Page) -> io::Result<()> {
    if !matches!(intent.endpoint.as_str(), PROFILE | CATALOG) {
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
        let mut insert = db
            .prepare(
                "INSERT INTO catalog_works(work_id,creator,item) VALUES(?1,?2,?3)
            ON CONFLICT(work_id) DO UPDATE SET item=excluded.item WHERE creator=excluded.creator",
            )
            .map_err(storage)?;
        for item in value["items"].as_array().ok_or_else(invalid)? {
            if insert
                .execute(params![item["workId"].as_str(), uid, item.to_string()])
                .map_err(storage)?
                != 1
            {
                return Err(invalid());
            }
        }
    }
    Ok(())
}
