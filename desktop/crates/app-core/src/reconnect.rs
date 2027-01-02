//! Per-task local check. A match never replaces the server's check at write time.
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Clone, PartialEq, Eq)]
pub struct Workspace {
    pub workspace_id: String,
    pub organization_id: String,
    pub workstation_id: String,
}

#[derive(Clone, PartialEq, Eq)]
pub struct Session {
    pub workspace: Workspace,
    pub session_id: String,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Assignment {
    pub assignment_id: String,
    pub platform: String,
    pub creator_uid: String,
}

mod snapshot;
pub use snapshot::Assignments;

/// One instance per original task. No eligibility is cached across lookups.
pub struct Reconnect {
    owner: Workspace,
    original: Assignment,
    pending: Option<Arc<Session>>,
}

/// Single-use handle. Keep it with the actual lookup that produced the reply.
pub struct Request {
    session: Arc<Session>,
    assignment_id: String,
}

impl Request {
    pub fn assignment_id(&self) -> &str {
        &self.assignment_id
    }
}

/// Outcome of the trusted adapter's lookup, separate from the response bytes.
pub enum Lookup<'a> {
    Success { version: u64, body: &'a [u8] },
    Failure { status: u16, body: &'a [u8] },
    Disconnected,
}

impl Reconnect {
    /// Use the task's original workspace and assignment, never values from a reply.
    pub fn new(owner: Workspace, original: Assignment) -> Self {
        Self {
            owner,
            original,
            pending: None,
        }
    }

    /// Supply the trusted local binding. Starting over (including with no
    /// session) invalidates the preceding lookup for this task.
    pub fn begin(&mut self, current: Option<&Session>) -> Option<Request> {
        self.pending = None;
        let session = current.filter(|s| s.workspace == self.owner)?;
        let fields = [
            &self.owner.workspace_id,
            &self.owner.organization_id,
            &self.owner.workstation_id,
            &session.session_id,
            &self.original.assignment_id,
            &self.original.platform,
            &self.original.creator_uid,
        ];
        if !fields.into_iter().all(|id| valid_id(id))
            || (self.original.platform == "douyin" && scientific(&self.original.creator_uid))
        {
            return None;
        }
        let pending = Arc::new(session.clone());
        self.pending = Some(Arc::clone(&pending));
        Some(Request {
            session: pending,
            assignment_id: self.original.assignment_id.clone(),
        })
    }

    /// Compare against the live binding again and consume this attempt.
    /// Only a fresh successful result may advance the local operation.
    #[must_use]
    pub fn finish(
        &mut self,
        request: Request,
        current: Option<&Session>,
        lookup: Lookup<'_>,
    ) -> bool {
        // Pointer identity separates attempts even for the same session. A late
        // result must not consume a newer request or another task's lookup.
        if !self
            .pending
            .as_ref()
            .is_some_and(|p| Arc::ptr_eq(p, &request.session))
        {
            return false;
        }
        self.pending = None;
        let Lookup::Success { version: 1, body } = lookup else {
            return false;
        };
        current == Some(request.session.as_ref())
            // Serde also accepts positional arrays for named structs. V1 requires an object.
            && body.trim_ascii_start().starts_with(b"{")
            && serde_json::from_slice::<Assignment>(body)
                .is_ok_and(|assignment| assignment == self.original)
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && !id.contains(char::is_control)
        && id.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') == id
}

// Match the MatrixDevices safeguard without parsing an identifier as a number.
fn scientific(uid: &str) -> bool {
    let Some((base, exponent)) = uid.split_once(['e', 'E']) else {
        return false;
    };
    let base = base.strip_prefix(['+', '-']).unwrap_or(base);
    let exponent = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
    let (whole, fraction) = base.split_once('.').unwrap_or((base, ""));
    !exponent.is_empty()
        && !(whole.is_empty() && fraction.is_empty())
        && [whole, fraction, exponent]
            .iter()
            .all(|s| s.bytes().all(|c| c.is_ascii_digit()))
}
