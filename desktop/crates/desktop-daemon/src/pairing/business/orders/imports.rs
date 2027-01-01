//! Imports retain the original line. Discovering a candidate never claims it.
use super::*;
const RESOLVE: &str = "mock.creator.resolve";
impl Service {
    pub(super) async fn import_rows(&mut self, db: &Ledger, body: Value) -> Outcome<()> {
        let batch = body["batchId"].as_str().ok_or("invalid")?;
        let mut result = self.read("creators/imports", Some(body.clone())).await?;
        same_text(&result, "batchId", batch)?;
        let input = body["rows"].as_array().ok_or("invalid")?;
        let rows = result["rows"].as_array().ok_or("invalid")?;
        if rows.len() != input.len()
            || rows.iter().zip(input).any(|(r, s)| {
                r["line"] != s["line"]
                    || r["raw"] != s["raw"]
                    || r["candidates"].as_array().is_none_or(|a| {
                        a.len() > 51
                            || a.iter()
                                .any(|c| !c["creatorUid"].as_str().is_some_and(model::decimal))
                    })
            })
        {
            return Err("invalid");
        }
        result["mode"] = body["mode"].clone();
        let mut saved = result.clone();
        saved["request"] = body.clone();
        db.save_import(batch, &saved).map_err(|_| "unavailable")?;
        self.last_action = Some(result);
        Ok(())
    }
    pub(super) async fn resolve_row(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        batch: &str,
        line: u32,
    ) -> Outcome<()> {
        let stored = db.import_batch(batch).map_err(|_| "invalid")?;
        let row = stored["rows"]
            .as_array()
            .and_then(|rows| rows.iter().find(|r| r["line"] == line))
            .ok_or("invalid")?;
        if row["state"] != "UNRESOLVED" || !row["selectedUid"].is_null() {
            return Err("denied");
        }
        let kind = row["type"].as_str().ok_or("invalid")?;
        let value = &row["value"];
        // Only a verified homepage adapter is enabled on the production origin.
        let (endpoint, params) = match kind {
            "PROFILE" => (PROFILE, json!({"platform":"douyin","secUserId":value})),
            "UID" => return Err("denied"),
            _ if view.provider == "mock" => (
                RESOLVE,
                json!({"platform":"douyin","type":kind,"value":value}),
            ),
            _ => return Err("disabled"),
        };
        self.permit(endpoint, &view.key_version)?;
        let task = intent(view, endpoint, params, json!({"cursor":"0"}), None)?;
        self.order(db, view, task).await?;
        self.import_rows(db, stored["request"].clone()).await
    }
    pub(super) async fn accept_creator(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        uid: &str,
        source: Source,
        auto: bool,
    ) -> Outcome<()> {
        let (id, new) = self.claim(view, uid, source).await?;
        db.add_assignment(&id, uid).map_err(|_| "denied")?;
        db.set_ready(&id, true).map_err(|_| "denied")?;
        if auto && new {
            let latest = self.workspace().await?;
            if latest.provider != view.provider {
                return Err("stale");
            }
            self.collect(db, &latest, uid, &id, true).await?;
        }
        Ok(())
    }
    pub(super) async fn confirm_selection(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        batch: &str,
        line: u32,
        mut result: Value,
        auto: bool,
    ) -> Outcome<()> {
        let uid = result["creatorUid"].as_str().ok_or("invalid")?.to_owned();
        let mut stored = db.import_batch(batch).map_err(|_| "invalid")?;
        let selected = stored["rows"]
            .as_array()
            .and_then(|rows| rows.iter().find(|r| r["line"] == line))
            .ok_or("invalid")?;
        let confirmed = selected["selectedUid"] == uid;
        let original = selected["duplicateOf"].as_u64().unwrap_or(u64::from(line));
        for row in stored["rows"].as_array_mut().ok_or("invalid")? {
            if row["line"] == original || row["duplicateOf"] == original {
                row["selectedUid"] = json!(uid);
                if row["line"] == original {
                    row["state"] = result["state"].clone();
                }
            }
        }
        db.save_import(batch, &stored).map_err(|_| "unavailable")?;
        self.confirmed_candidates.insert(uid.clone());
        if stored["mode"] == "DIRECT" {
            let elsewhere = view
                .row(&uid)
                .and_then(|c| c.workstation_id.as_ref())
                .is_some_and(|id| id != &view.workstation_id);
            result["ownership"] = if elsewhere {
                json!("OWNED_ELSEWHERE")
            } else if confirmed {
                // An earlier import is evidence, not authority to undo a
                // later release. A new user action must claim it explicitly.
                if view
                    .row(&uid)
                    .is_some_and(|row| row.assignment_id.is_some())
                {
                    json!("OWNED_HERE")
                } else {
                    json!("UNASSIGNED")
                }
            } else {
                self.accept_creator(db, view, &uid, Source::Import, auto)
                    .await?;
                json!("OWNED_HERE")
            };
        }
        self.last_action = Some(result);
        Ok(())
    }
}
