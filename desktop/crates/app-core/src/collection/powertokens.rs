//! Device-side model orders. Transport and device proofs belong to the
//! authenticated adapter. This module owns no credentials on disk.
use super::{Ledger, invalid, storage, valid_id};
use crate::reconnect::Session;
use rusqlite::{OptionalExtension, params};
use sha2::{Digest, Sha256};
use std::io;

pub struct Lease {
    station: String,
    generation: u64,
    issued: i64,
    expires: i64,
    secret: String,
}
impl Lease {
    pub fn new(station: &str, generation: u64, issued: i64, expires: i64, secret: String) -> Self {
        Self {
            station: station.into(),
            generation,
            issued,
            expires,
            secret,
        }
    }
    fn valid(&self, session: &Session, now: i64) -> bool {
        self.station == session.workspace.workstation_id
            && self.generation > 0
            && self.issued <= now
            && now < self.expires
            && self.expires.checked_sub(self.issued) == Some(86_400)
            && !self.secret.is_empty()
            && self.secret.bytes().all(|b| b.is_ascii_graphic())
    }
}

pub struct Analysis<'a> {
    pub task: &'a str,
    pub assignment: &'a str,
    pub revision: &'a str,
    pub operation: &'a str,
    pub model: &'a str,
    pub backup: Option<&'a str>,
    /// Ordered model parameters, template revision, text and media digests.
    pub input: &'a [u8],
}

pub struct Registration {
    pub task: String,
    pub assignment: String,
    pub revision: String,
    pub operation: String,
    pub model: String,
    pub input_digest: String,
}
impl Registration {
    fn new(a: &Analysis<'_>, model: &str) -> Self {
        let mut reg = Self {
            task: a.task.into(),
            assignment: a.assignment.into(),
            revision: a.revision.into(),
            operation: a.operation.into(),
            model: model.into(),
            input_digest: String::new(),
        };
        reg.input_digest = reg.digest(a.input);
        reg
    }
    fn digest(&self, input: &[u8]) -> String {
        let mut h = Sha256::new();
        for part in [
            self.model.as_bytes(),
            self.operation.as_bytes(),
            self.revision.as_bytes(),
            input,
        ] {
            h.update((part.len() as u64).to_be_bytes());
            h.update(part);
        }
        format!("sha256:{:x}", h.finalize())
    }
    pub fn matches(&self, input: &[u8]) -> bool {
        self.digest(input) == self.input_digest
    }
}
pub struct Order {
    pub id: String,
    pub max_micro_cny: String,
    pub lookup_only: bool,
}
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Outcome {
    Complete,
    /// Relay has explicitly confirmed both non-execution and non-billing for
    /// a model-specific failure. Permission or budget denial is Refused.
    NotExecutedFree,
    Refused,
    Unclear,
}

/// Logical v1 operations only. No raw model input is supplied to Matrix.
/// Each submission must be mediated by PowerTokens, which rechecks the
/// actual digest, permission and budget with Matrix before acceptance.
pub trait PowerTokens {
    fn issue(&mut self, session: &Session, generation: Option<u64>) -> Option<Lease>;
    fn register(&mut self, session: &Session, request: &Registration) -> Option<Order>;
    fn submit(
        &mut self,
        session: &Session,
        token: &str,
        order: &Order,
        request: &Registration,
        input: &[u8],
    ) -> Outcome;
    fn lookup(&mut self, session: &Session, id: &str) -> Outcome;
}

pub struct Client {
    owner: Session,
    lease: Option<Lease>,
    retry_after: i64,
}
impl Client {
    pub fn new(current: &Session) -> Self {
        Self {
            owner: current.clone(),
            lease: None,
            retry_after: 0,
        }
    }
    pub fn renewal_at(&self) -> Option<i64> {
        self.lease
            .as_ref()
            .map(|l| l.expires.saturating_sub(1800).max(self.retry_after))
    }
    pub fn maintain(&mut self, current: &Session, relay: &mut impl PowerTokens, now: i64) -> bool {
        if current != &self.owner {
            self.lease = None;
            return false;
        }
        if self.renewal_at().is_none_or(|at| now >= at) && now >= self.retry_after {
            let old = self.lease.as_ref().map(|l| l.generation);
            match relay.issue(current, old) {
                Some(next)
                    if next.valid(current, now)
                        && old.is_none_or(|n| n.checked_add(1) == Some(next.generation)) =>
                {
                    self.lease = Some(next);
                    self.retry_after = 0;
                }
                _ => {
                    self.retry_after = now.saturating_add(60);
                    return false;
                }
            }
        }
        self.lease.as_ref().is_some_and(|l| l.valid(current, now)) && now >= self.retry_after
    }
    pub fn run(
        &mut self,
        ledger: &Ledger,
        current: &Session,
        relay: &mut impl PowerTokens,
        a: Analysis<'_>,
        now: i64,
    ) -> io::Result<Outcome> {
        if current != &self.owner
            || a.input.is_empty()
            || a.backup == Some(a.model)
            || ![a.task, a.assignment, a.revision, a.operation]
                .iter()
                .all(|s| valid_id(s))
            || [Some(a.model), a.backup]
                .into_iter()
                .flatten()
                .any(|s| s.trim().is_empty() || s.contains(char::is_control))
        {
            return Err(invalid());
        }
        ledger.db.execute_batch("CREATE TABLE IF NOT EXISTS model_orders(
      task TEXT NOT NULL,revision TEXT NOT NULL,attempt INTEGER NOT NULL CHECK(attempt IN (0,1)),
      assignment TEXT NOT NULL,model TEXT NOT NULL,digest TEXT NOT NULL,order_id TEXT UNIQUE NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('unknown','done','free','refused')),
      PRIMARY KEY(task,revision,attempt)) STRICT;").map_err(storage)?;
        let mut result = Outcome::Unclear;
        for (attempt, model) in [Some(a.model), a.backup].into_iter().flatten().enumerate() {
            let attempt = attempt as i64;
            let reg = Registration::new(&a, model);
            if !ledger
                .db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM binding b JOIN assignments a ON a.id=?1
             WHERE b.station=?2 AND b.workspace=?3 AND b.organization=?4 AND a.ready=1)",
                    params![
                        reg.assignment,
                        current.workspace.workstation_id,
                        current.workspace.workspace_id,
                        current.workspace.organization_id
                    ],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(storage)?
            {
                return Err(invalid());
            }
            let prior=ledger.db.query_row("SELECT assignment,digest,order_id,state FROM model_orders WHERE task=? AND revision=? AND attempt=?",params![reg.task,reg.revision,attempt],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?))).optional().map_err(storage)?;
            let id;
            if let Some((assignment, digest, old, status)) = prior {
                if digest != reg.input_digest || assignment != reg.assignment {
                    return Err(invalid());
                }
                id = old;
                result = match status.as_str() {
                    "done" => return Ok(Outcome::Complete),
                    "refused" => return Ok(Outcome::Refused),
                    "free" => Outcome::NotExecutedFree,
                    "unknown" => relay.lookup(current, &id),
                    _ => return Err(invalid()),
                };
            } else {
                if !self.maintain(current, relay, now) {
                    return Err(invalid());
                }
                let order = relay.register(current, &reg).ok_or_else(invalid)?;
                if !valid_id(&order.id)
                    || !order
                        .max_micro_cny
                        .parse::<u64>()
                        .is_ok_and(|n| n.to_string() == order.max_micro_cny)
                {
                    return Err(invalid());
                }
                // A crash after this commit can only perform a lookup, even when
                // delivery was interrupted before the first response.
                ledger
                    .db
                    .execute(
                        "INSERT INTO model_orders VALUES(?,?,?,?,?,?,?,'unknown')",
                        params![
                            reg.task,
                            reg.revision,
                            attempt,
                            reg.assignment,
                            model,
                            reg.input_digest,
                            order.id
                        ],
                    )
                    .map_err(storage)?;
                result = if order.lookup_only {
                    relay.lookup(current, &order.id)
                } else {
                    relay.submit(
                        current,
                        &self.lease.as_ref().ok_or_else(invalid)?.secret,
                        &order,
                        &reg,
                        a.input,
                    )
                };
                id = order.id;
            }
            let state = match result {
                Outcome::Complete => "done",
                Outcome::Refused => "refused",
                Outcome::Unclear => return Ok(result),
                Outcome::NotExecutedFree => "free",
            };
            ledger
                .db
                .execute(
                    "UPDATE model_orders SET state=? WHERE order_id=? AND state='unknown'",
                    params![state, id],
                )
                .map_err(storage)?;
            if result != Outcome::NotExecutedFree {
                return Ok(result);
            }
        }
        Ok(result)
    }
}
