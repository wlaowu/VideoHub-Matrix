//! Bound workspace ledger for the paired daemon and isolated test harness. The daemon owns the workspace lock throughout its lifetime.
mod catalog;
mod confirmation;
pub mod discovery;
pub use confirmation::MAX_RECEIPT_BYTES;
mod orders;
mod page;
pub mod powertokens;
mod recheck;
pub use recheck::RecoveryCheck;
mod waits;
mod workspace;
use crate::reconnect::{Assignment, Session, Workspace};
pub use orders::{Job, Permit};
pub use page::{Intent, Page, Position, valid_catalog_item, valid_timestamp};
use rusqlite::{Connection, OpenFlags, params};
use std::{fs::File, io, path::Path, time::Duration};

pub struct Ledger {
    db: Connection,
    workspace_id: String,
    organization_id: String,
}

pub fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 256
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

fn storage(_: rusqlite::Error) -> io::Error {
    invalid()
}

impl Ledger {
    pub fn open(
        path: &Path,
        fresh: bool,
        workspace: &str,
        org: &str,
        device: &str,
        originals: &[Assignment],
    ) -> io::Result<Self> {
        if !valid_id(org) || !valid_id(device) || !valid_id(workspace) {
            return Err(invalid());
        }
        if fresh {
            File::create_new(path)?;
        }
        let mut db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(storage)?;
        db.busy_timeout(Duration::from_millis(100))
            .map_err(storage)?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;")
            .map_err(storage)?;
        let tx = db.transaction().map_err(storage)?;
        if fresh {
            tx.execute_batch(
                "PRAGMA user_version=1;
                 CREATE TABLE binding(
                   workspace TEXT PRIMARY KEY, organization TEXT NOT NULL,
                   device TEXT NOT NULL, station TEXT
                 ) STRICT;
                 CREATE TABLE assignments(
                   id TEXT PRIMARY KEY, platform TEXT NOT NULL,
                   creator TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0
                 ) STRICT;",
            )
            .map_err(storage)?;
            tx.execute(
                "INSERT INTO binding VALUES(?1,?2,?3,NULL)",
                [workspace, org, device],
            )
            .map_err(storage)?;
            tx.execute_batch(orders::SCHEMA).map_err(storage)?;
            for a in originals {
                tx.execute(
                    "INSERT INTO assignments(id,platform,creator) VALUES(?1,?2,?3)",
                    params![a.assignment_id, a.platform, a.creator_uid],
                )
                .map_err(storage)?;
            }
        }
        let valid: bool = tx
            .query_row(
                "SELECT (SELECT user_version FROM pragma_user_version)=1 AND count(*)=1
                AND workspace=? AND organization=? AND device=? FROM binding",
                [workspace, org, device],
                |r| r.get(0),
            )
            .map_err(storage)?;
        if !valid {
            return Err(invalid());
        }
        catalog::initialize(&tx).map_err(storage)?;
        confirmation::initialize(&tx)?;
        discovery::initialize(&tx)?;
        crate::foundation::TaskEventStore::initialize(&tx)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS collection_waits(scope TEXT PRIMARY KEY,until_ms INTEGER NOT NULL) STRICT;").map_err(storage)?;
        tx.execute("UPDATE assignments SET ready=0", [])
            .map_err(storage)?;
        tx.commit().map_err(storage)?;
        Ok(Self {
            db,
            workspace_id: workspace.to_owned(),
            organization_id: org.to_owned(),
        })
    }

    pub fn bind(&self, station: String, session_id: String) -> io::Result<Session> {
        if !valid_id(&station)
            || !valid_id(&session_id)
            || self
                .db
                .execute(
                    "UPDATE binding SET station=?1 WHERE station IS NULL OR station=?1",
                    [&station],
                )
                .map_err(storage)?
                != 1
        {
            return Err(invalid());
        }
        Ok(Session {
            workspace: Workspace {
                workspace_id: self.workspace_id.clone(),
                organization_id: self.organization_id.clone(),
                workstation_id: station,
            },
            session_id,
        })
    }

    pub fn assignments(&self) -> io::Result<Vec<Assignment>> {
        self.db
            .prepare("SELECT id,platform,creator FROM assignments ORDER BY id")
            .map_err(storage)?
            .query_map([], |row| {
                Ok(Assignment {
                    assignment_id: row.get(0)?,
                    platform: row.get(1)?,
                    creator_uid: row.get(2)?,
                })
            })
            .map_err(storage)?
            .collect::<rusqlite::Result<_>>()
            .map_err(storage)
    }

    pub fn append_task_event(&self, event: &crate::foundation::TaskEvent) -> io::Result<()> {
        crate::foundation::TaskEventStore::append(&self.db, event)
    }

    pub fn storage_health(&self) -> io::Result<bool> {
        self.db
            .query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0))
            .map(|value| value == "ok")
            .map_err(storage)
    }

    pub fn pause(&self) -> io::Result<()> {
        self.db
            .execute("UPDATE assignments SET ready=0 WHERE ready=1", [])
            .map_err(storage)?;
        Ok(())
    }

    pub fn set_ready(&self, id: &str, ready: bool) -> io::Result<()> {
        if self
            .db
            .execute(
                "UPDATE assignments SET ready=?1 WHERE id=?2",
                params![ready, id],
            )
            .map_err(storage)?
            != 1
        {
            return Err(invalid());
        }
        Ok(())
    }
}
