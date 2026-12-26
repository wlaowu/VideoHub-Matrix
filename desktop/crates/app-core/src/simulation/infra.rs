//! Bounded simulation queue. A transaction reads the committed queue, applies
//! one action and saves the changed row and any promotion in the same commit.
use super::{Command, Snapshot, Task, TaskError, domain::MAX_TASKS};
use rusqlite::{Connection, ErrorCode, OpenFlags, TransactionBehavior};
use std::{fs::File, path::Path, time::Duration};

const APPLICATION_ID: i32 = 0x5648_4d53; // VHMS
const CREATE_TASKS: &str = "CREATE TABLE tasks (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    state TEXT NOT NULL
) STRICT";

pub struct TaskStore {
    db: Connection,
}

// SQLite diagnostics can include local paths. Only return a stable category.
impl From<rusqlite::Error> for TaskError {
    fn from(error: rusqlite::Error) -> Self {
        match error.sqlite_error_code() {
            Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => Self::StorageBusy,
            _ => Self::Storage,
        }
    }
}

impl TaskStore {
    // SQLite must never create a file on reopen, even if the path disappears
    // between checking the workspace and opening this connection.
    fn connect(path: &Path) -> Result<Connection, TaskError> {
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        // A single SQLite wait must not exhaust the daemon's entire IPC deadline.
        db.busy_timeout(Duration::from_millis(100))?;
        db.pragma_update(None, "trusted_schema", false)?;
        db.pragma_update(None, "synchronous", "FULL")?;
        Ok(db)
    }

    /// Only the first owner of a newly created workspace may initialize it.
    pub fn create(path: &Path) -> Result<Self, TaskError> {
        File::create_new(path).map_err(|_| TaskError::Storage)?;
        let mut db = Self::connect(path)?;
        let tx = db.transaction()?;
        tx.execute_batch(CREATE_TASKS)?;
        tx.pragma_update(None, "application_id", APPLICATION_ID)?;
        tx.pragma_update(None, "user_version", 1)?;
        tx.commit()?;
        Ok(Self { db })
    }

    pub fn open(path: &Path) -> Result<Self, TaskError> {
        let db = Self::connect(path)?;
        let application: i32 = db.pragma_query_value(None, "application_id", |row| row.get(0))?;
        let version: i32 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if application != APPLICATION_ID || version != 1 {
            return Err(TaskError::Storage);
        }
        let integrity: String = db.pragma_query_value(None, "quick_check", |row| row.get(0))?;
        let schema: bool = db.query_row(
            "SELECT count(*) = 1 AND max(sql) = ?1 FROM sqlite_schema WHERE sql IS NOT NULL",
            [CREATE_TASKS],
            |row| row.get(0),
        )?;
        if integrity != "ok" || !schema {
            return Err(TaskError::Storage);
        }
        Self::load(&db)?;
        Ok(Self { db })
    }

    pub fn execute(&mut self, command: Command) -> Result<Snapshot, TaskError> {
        if command == Command::Snapshot {
            return Self::load(&self.db);
        }
        self.modify(|snapshot| snapshot.apply(command))
    }

    pub fn tick(&mut self) -> Result<Snapshot, TaskError> {
        self.modify(Snapshot::step)
    }

    fn modify(
        &mut self,
        change: impl FnOnce(&mut Snapshot) -> Result<Option<&Task>, TaskError>,
    ) -> Result<Snapshot, TaskError> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut snapshot = Self::load(&tx)?;
        if let Some(task) = change(&mut snapshot)? {
            Self::save(&tx, task)?;
            if let Some(next) = snapshot.promote() {
                Self::save(&tx, next)?;
            }
            snapshot.refresh_positions();
        }
        tx.commit()?;
        Ok(snapshot)
    }

    fn save(tx: &Connection, task: &Task) -> Result<(), TaskError> {
        let checkpoint = Task {
            ahead: None,
            ..task.clone()
        };
        let state = serde_json::to_string(&checkpoint).map_err(|_| TaskError::Storage)?;
        let saved = tx.execute(
            "INSERT INTO tasks(id,state) VALUES (?1,?2)
                 ON CONFLICT(id) DO UPDATE SET state=excluded.state",
            [&task.id, &state],
        )?;
        if saved != 1 {
            return Err(TaskError::Storage);
        }
        Ok(())
    }

    fn load(db: &Connection) -> Result<Snapshot, TaskError> {
        let mut query = db.prepare_cached("SELECT id, state FROM tasks ORDER BY sequence")?;
        let mut rows = query.query([])?;
        let mut tasks = Vec::new();
        let mut running = false;
        while let Some(row) = rows.next()? {
            let state = row.get_ref(1)?.as_bytes().map_err(|_| TaskError::Storage)?;
            if state.len() > 1024 || tasks.len() >= MAX_TASKS {
                return Err(TaskError::Storage);
            }
            let mut task = serde_json::from_slice::<Task>(state).map_err(|_| TaskError::Storage)?;
            if !task.valid_checkpoint() || task.id != row.get::<_, String>(0)? {
                return Err(TaskError::Storage);
            }
            // Legacy lab checkpoints marked every runnable task as running.
            // Reconstruct the original single slot without rewriting old rows.
            if task.status == super::Status::Running {
                if running {
                    task.status = super::Status::Queued;
                }
                running = true;
            }
            tasks.push(task);
        }
        let mut snapshot = Snapshot { version: 1, tasks };
        snapshot.refresh_positions();
        snapshot.validate().map_err(|_| TaskError::Storage)?;
        Ok(snapshot)
    }
}
