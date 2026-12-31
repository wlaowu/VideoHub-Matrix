//! Native settings and confirmed page reads share the bound collection ledger.
use super::{Intent, Ledger, Page, invalid, storage};
use crate::reconnect::Assignment;
use rusqlite::OptionalExtension;
use std::io;

impl Ledger {
    pub fn auto_collect(&self, update: Option<bool>) -> io::Result<bool> {
        self.db.execute_batch("CREATE TABLE IF NOT EXISTS collection_settings(
            id INTEGER PRIMARY KEY CHECK (id=1), auto_collect INTEGER NOT NULL CHECK(auto_collect IN (0,1))
        ) STRICT;").map_err(storage)?;
        if let Some(on) = update {
            self.db.execute("INSERT INTO collection_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET auto_collect=excluded.auto_collect",[on]).map_err(storage)?;
        }
        self.db
            .query_row(
                "SELECT auto_collect FROM collection_settings WHERE id=1",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)
            .map(|x| x.unwrap_or(false))
    }

    pub fn confirmed_page(&self, intent: &Intent) -> io::Result<Option<Page>> {
        let raw: Option<String> = self
            .db
            .query_row(
                "SELECT page FROM jobs WHERE query_key=? AND page IS NOT NULL AND evidence=0",
                [intent.key()],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)?;
        raw.map(|x| Page::paired(&serde_json::from_str(&x)?, intent))
            .transpose()
    }

    /// A single transaction avoids per-row fsync in the station event loop.
    pub fn activate_assignments(&self, current: &[Assignment]) -> io::Result<()> {
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        for a in current {
            if a.platform != "douyin" {
                return Err(invalid());
            }
            self.add_assignment(&a.assignment_id, &a.creator_uid)?;
            self.set_ready(&a.assignment_id, true)?;
        }
        tx.commit().map_err(storage)
    }
}
