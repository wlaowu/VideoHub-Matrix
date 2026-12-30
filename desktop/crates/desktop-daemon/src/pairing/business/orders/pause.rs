//! Only the two explicit Matrix refusal boundaries may be rechecked.
use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pause {
    version: u8,
    decision: String,
    reason: String,
}

// An existing order, even one marked PAUSED, must still use status lookup.
pub(super) fn ungranted(status: u16, bytes: &[u8]) -> Option<&'static str> {
    if status == 429 && crate::receipt::error_code(bytes).is_ok_and(|code| code == "RATE_LIMITED") {
        return Some("rate_limited");
    }
    if status != 200 || bytes.trim_ascii_start().first() != Some(&b'{') {
        return None;
    }
    let pause: Pause = serde_json::from_slice(bytes).ok()?;
    (pause.version == 1
        && pause.decision == "PAUSED"
        && matches!(
            pause.reason.as_str(),
            "POLICY" | "BALANCE" | "401" | "402" | "403" | "BILL_EXCEEDED"
        ))
    .then_some("paused")
}

// Bound to the actor's authenticated session. Neither the API key nor a
// successful dispatch response is retained. The session owns its lifetime.
pub(in crate::pairing::business) struct Deferred {
    pub(super) permit: Permit,
    intent: Intent,
    provider: String,
    key_version: String,
}
impl Deferred {
    pub(super) fn new(permit: Permit, intent: &Intent, view: &CollectionView) -> Self {
        Self {
            permit,
            intent: intent.clone(),
            provider: view.provider.clone(),
            key_version: view.key_version.clone(),
        }
    }

    pub(super) fn matches(&self, view: &CollectionView, proposal: &Intent) -> bool {
        self.provider == view.provider
            && self.key_version == view.key_version
            && same_input(&self.intent, proposal)
            && view.pending_matches(
                &self.permit.request_id,
                &self.intent.endpoint,
                self.intent.params["creatorUid"].as_str(),
            )
    }
}

pub(super) fn same_input(original: &Intent, proposal: &Intent) -> bool {
    let mut other = json!(proposal);
    other["requestId"] = json!(original.request_id);
    other == json!(original)
}

impl Service {
    pub(in crate::pairing::business) fn annotate(
        &mut self,
        view: &mut CollectionView,
        db: &Ledger,
    ) -> Outcome<()> {
        if self.deferred.is_empty() {
            return Ok(());
        }
        let state = self.state.borrow();
        self.deferred.retain(|_, g| {
            g.provider == view.provider
                && g.key_version == view.key_version
                && g.intent
                    .matches_policy(&view.batch_id, &view.policy_version)
                && g.intent.assignment_id.as_ref().is_none_or(|id| {
                    state.assignments.iter().any(|a| {
                        &a.assignment_id == id && g.intent.params["creatorUid"] == a.creator_uid
                    })
                })
        });
        drop(state);
        // A contradictory authoritative status invalidates the old refusal.
        // Temporary local holds only hide the hint, without consuming it.
        for id in view.job_ids() {
            let Some(grant) = self.deferred.get(&id) else {
                continue;
            };
            if !view.refused_job_unchanged(
                &id,
                &grant.intent.endpoint,
                grant.intent.params["creatorUid"].as_str(),
            ) {
                self.deferred.remove(&id);
                continue;
            }
            let Some(uid) = grant.intent.params["creatorUid"].as_str() else {
                continue;
            };
            let Some(assignment) = grant.intent.assignment_id.as_deref() else {
                continue;
            };
            let Ok(proposal) = Self::collection_intent(view, uid, assignment) else {
                continue;
            };
            if grant.matches(view, &proposal)
                && self.check_owner(&proposal).is_ok()
                && self.permit(&proposal.endpoint, &view.key_version).is_ok()
                && db
                    .awaiting_dispatch(&grant.intent, &grant.permit, &view.key_version)
                    .map_err(|_| "unavailable")?
                && let Some(row) = view.creators.iter_mut().find(|r| r.uid == uid)
            {
                row.deferred_request_id = Some(grant.permit.request_id.clone());
            }
        }
        Ok(())
    }
}
