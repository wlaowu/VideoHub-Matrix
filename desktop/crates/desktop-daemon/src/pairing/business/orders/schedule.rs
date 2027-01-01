//! One Matrix allocation at a time. Discovery leases and ownership are
//! separate records. Never issue a second allocation to resolve a lost reply.
use super::*;
use videohub_matrix_core::collection::discovery::Tracking;
impl Service {
    async fn reserve(&mut self, db: &Ledger, kind: &str) -> Outcome<Option<(String, Value)>> {
        self.current()?;
        let request = db
            .reserve_request(kind, &Uuid::new_v4().to_string())
            .map_err(|_| "unavailable")?;
        let reply = self
            .read(
                "creators/next",
                Some(json!({"version":1,"kind":kind,"requestId":request})),
            )
            .await?;
        self.current()?;
        match reply["state"].as_str() {
            Some("EMPTY") => {
                db.finish_reservation(kind, &request)
                    .map_err(|_| "unavailable")?;
                Ok(None)
            }
            Some("CLAIMED") => Ok(Some((request, reply))),
            _ => Err("invalid"),
        }
    }
    pub(super) async fn fill_slot(&mut self, db: &mut Ledger, slots: u8) -> Outcome<bool> {
        let pending = db.has_reservation("CREATOR").map_err(|_| "invalid")?;
        if slots == 0 || (!pending && self.state.borrow().assignments.len() >= usize::from(slots)) {
            return Ok(false);
        }
        let cfg = self.read("creators/policy", None).await?;
        if cfg["automatic"] != true {
            return Ok(true);
        }
        let view = self.workspace().await?;
        if view.provider != "mock" {
            return Err("disabled");
        }
        if let Some((request, reply)) = self.reserve(db, "CREATOR").await? {
            let a = &reply["assignment"];
            let uid = a["creatorUid"]
                .as_str()
                .filter(|s| model::decimal(s))
                .ok_or("invalid")?;
            let id = a["assignmentId"]
                .as_str()
                .filter(|s| valid_id(s))
                .ok_or("invalid")?;
            if a["platform"] != "douyin" || reply.get("plan").is_some() {
                return Err("invalid");
            }
            self.wait_assignment(uid, id).await?;
            db.add_assignment(id, uid).map_err(|_| "denied")?;
            db.set_ready(id, true).map_err(|_| "denied")?;
            if db.tracking(uid, id, None).map_err(|_| "invalid")? != Tracking::Paused {
                db.tracking(uid, id, Some(Tracking::Auto))
                    .map_err(|_| "unavailable")?;
            }
            db.finish_reservation("CREATOR", &request)
                .map_err(|_| "unavailable")?;
            self.cached = None;
            let mut current = self.workspace().await?;
            self.owned_row(&current, uid, id)?;
            if current.row(uid).is_none_or(|r| r.catalog.is_none()) {
                let detail = self
                    .read(
                        &format!("creators/detail?creatorUid={uid}&page=1&pageSize=1"),
                        None,
                    )
                    .await?;
                same_text(&detail, "creatorUid", uid)?;
                let identities: HashSet<_> = detail["sources"]
                    .as_array()
                    .ok_or("invalid")?
                    .iter()
                    .filter_map(|s| s["secUserId"].as_str())
                    .filter(|v| valid_id(v))
                    .collect();
                if identities.len() != 1 {
                    return Ok(true);
                }
                let sec = identities.iter().next().ok_or("invalid")?;
                self.permit(PROFILE, &current.key_version)?;
                let profile = intent(
                    &current,
                    PROFILE,
                    json!({"platform":"douyin","secUserId":sec}),
                    json!({"cursor":"0"}),
                    None,
                )?;
                let stored = self.order(db, &current, profile).await?;
                if json!(stored)["items"][0]["creatorUid"] != uid {
                    return Err("invalid");
                }
                current = self.workspace().await?;
            }
            if current.provider != "mock" {
                return Err("stale");
            }
            self.owned_row(&current, uid, id)?;
            if current
                .row(uid)
                .and_then(|r| r.catalog.as_ref())
                .is_some_and(|c| c.status == "UNREAD")
            {
                self.collect(db, &current, uid, id, true).await?;
            }
            return Ok(true);
        }
        if self.state.borrow().assignments.len() >= usize::from(slots) {
            return Ok(false);
        }
        self.permit(DISCOVERY, &view.key_version)?;
        let Some((request, result)) = self.reserve(db, "DISCOVERY").await? else {
            return Ok(false);
        };
        let p = &result["plan"];
        same_text(p, "batchId", &view.batch_id)?;
        let query = p["query"].as_str().ok_or("invalid")?;
        let position = match p["source"].as_str() {
            Some("HOT")
                if matches!(query, "HOT:1002" | "HOT:1003" | "HOT:1004") && cfg["hot"] == true =>
            {
                json!({"cursor":"0"})
            }
            Some("SIMILAR")
                if cfg["similar"] == true
                    && query
                        .strip_prefix("SIMILAR:")
                        .or_else(|| query.strip_prefix("RELATED:"))
                        .is_some_and(model::decimal) =>
            {
                json!({"cursor":"0"})
            }
            Some("SEARCH")
                if cfg["keywords"]
                    .as_array()
                    .is_some_and(|words| words.iter().any(|v| v == query)) =>
            {
                json!({"offset":"0","search_id":"","backtrace":"","page":"1"})
            }
            _ => return Err("invalid"),
        };
        self.cached = None;
        // The order ledger owns all retry decisions from this boundary on.
        let outcome = self.discover(db, &view, query, position).await;
        db.finish_reservation("DISCOVERY", &request)
            .map_err(|_| "unavailable")?;
        outcome.map(|_| true)
    }
}
