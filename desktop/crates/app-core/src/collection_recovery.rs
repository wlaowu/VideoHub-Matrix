//! A server grant is necessary even after the wait elapses. Never replay a consumed grant.
use crate::reconnect::Session;
use rusqlite::{Connection, TransactionBehavior, params};
use serde::Deserialize;

pub struct PendingRecovery {
    pub session: Session,
    pub order_id: String,
    pub previous_execution_id: String,
    pub request_id: String,
    pub key_version: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Grant {
    version: u8,
    decision: String,
    request_id: String,
    order_id: String,
    previous_execution_id: String,
    execution_id: String,
    recovery_number: u8,
    reserved_usd_micros: String,
    key_version: String,
}

impl PendingRecovery {
    /// Use the authenticated Matrix response and the current task's workspace DB only.
    /// The caller must recheck assignment, cancellation and any recovered page before
    /// dispatch. An error or a crash after commit requires reconciliation, never replay.
    pub fn claim(
        &self,
        db: &mut Connection,
        current: &Session,
        status: u16,
        body: &[u8],
    ) -> rusqlite::Result<Option<String>> {
        self.consume(db, current, status, body, false)
    }

    pub(crate) fn consume(
        &self,
        db: &mut Connection,
        current: &Session,
        status: u16,
        body: &[u8],
        paired: bool,
    ) -> rusqlite::Result<Option<String>> {
        if status != 201 || current != &self.session || body.len() > 8192 {
            return Ok(None);
        }
        let Ok(grant) = serde_json::from_slice::<Grant>(body) else {
            return Ok(None);
        };
        let valid_amount = if paired {
            grant.reserved_usd_micros == "0"
        } else {
            grant.reserved_usd_micros.parse::<u32>().is_ok_and(|v| {
                (1..=10_000).contains(&v) && v.to_string() == grant.reserved_usd_micros
            })
        };
        if grant.version != 1
            || grant.decision != "GRANTED"
            || grant.recovery_number != 1
            || grant.request_id != self.request_id
            || grant.order_id != self.order_id
            || grant.previous_execution_id != self.previous_execution_id
            || grant.execution_id == self.previous_execution_id
            || grant.key_version != self.key_version
            || !valid_amount
            || [
                &current.session_id,
                &current.workspace.workspace_id,
                &current.workspace.organization_id,
                &current.workspace.workstation_id,
                &grant.execution_id,
                &self.order_id,
                &self.previous_execution_id,
                &self.request_id,
                &self.key_version,
            ]
            .iter()
            .any(|s| s.trim().is_empty())
        {
            return Ok(None);
        }

        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS matrix_tikhub_recovery_claim (
            organization_id TEXT NOT NULL,
            order_id TEXT NOT NULL,
            previous_execution_id TEXT NOT NULL,
            execution_id TEXT NOT NULL UNIQUE,
            request_id TEXT NOT NULL,
            PRIMARY KEY (organization_id, order_id),
            UNIQUE (organization_id, previous_execution_id)
        )",
        )?;
        let inserted = tx.execute(
            "INSERT INTO matrix_tikhub_recovery_claim
             (organization_id, order_id, previous_execution_id, execution_id, request_id)
             VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
            params![
                current.workspace.organization_id,
                self.order_id,
                self.previous_execution_id,
                grant.execution_id,
                self.request_id
            ],
        )?;
        tx.commit()?;
        Ok((inserted == 1).then_some(grant.execution_id))
    }
}
