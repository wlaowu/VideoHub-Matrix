use super::*;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Tracking {
    Auto,
    Catalog,
    #[default]
    Manual,
    Paused,
}

#[derive(Default, Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    pub enabled: bool,
    pub start: u16,
    pub end: u16,
    pub offset_minutes: i16,
    pub keyword: Option<String>,
    pub seed: Option<String>,
    pub boards: Vec<String>,
    #[serde(default = "default_strategy")]
    pub strategy: String,
    #[serde(default)]
    pub free_slots: u8,
}
fn default_strategy() -> String {
    "P1".into()
}
impl Plan {
    pub fn valid(&self) -> bool {
        self.start < 1440
            && self.end < 1440
            && (-720..=840).contains(&self.offset_minutes)
            && self.keyword.as_ref().is_none_or(|q| {
                super::super::page::valid_query(q)
                    && !q.contains(char::is_control)
                    && !q.to_ascii_uppercase().starts_with("HOT:")
                    && !q.to_ascii_uppercase().starts_with("SIMILAR:")
                    && !q.to_ascii_uppercase().starts_with("RELATED:")
            })
            && self
                .seed
                .as_ref()
                .is_none_or(|s| s.len() <= 248 && super::super::page::decimal(s))
            && self.boards.len() <= 3
            && self.boards.iter().enumerate().all(|(n, b)| {
                matches!(b.as_str(), "1002" | "1003" | "1004") && !self.boards[..n].contains(b)
            })
            && matches!(self.strategy.as_str(), "P1" | "P2" | "P3" | "P4")
            && self.free_slots <= 100
            && (!self.enabled
                || self.free_slots > 0
                || self.keyword.is_some()
                || self.seed.is_some()
                || !self.boards.is_empty())
    }
    pub fn day(&self, utc_ms: u64) -> i64 {
        (i64::try_from(utc_ms / 60000).unwrap_or_default() + i64::from(self.offset_minutes))
            .div_euclid(1440)
    }
    pub fn in_window(&self, utc_ms: u64) -> bool {
        let current = (i64::try_from(utc_ms / 60000).unwrap_or_default()
            + i64::from(self.offset_minutes))
        .rem_euclid(1440) as u16;
        self.enabled
            && self.valid()
            && if self.start < self.end {
                (self.start..self.end).contains(&current)
            } else {
                current >= self.start || current < self.end
            }
    }
    pub fn due(&self, utc_ms: u64) -> Vec<String> {
        if !self.in_window(utc_ms) {
            return vec![];
        }
        self.keyword
            .clone()
            .into_iter()
            .chain(self.seed.as_ref().map(|s| format!("SIMILAR:{s}")))
            .chain(self.boards.iter().map(|s| format!("HOT:{s}")))
            .collect()
    }
}

impl Ledger {
    pub fn plan(&self, update: Option<&Plan>) -> io::Result<Plan> {
        if let Some(p) = update {
            if !p.valid() {
                return Err(invalid());
            }
            self.db.execute("INSERT INTO discovery_plan VALUES(1,?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings",[json!(p).to_string()]).map_err(storage)?;
        }
        let raw: Option<String> = self
            .db
            .query_row("SELECT settings FROM discovery_plan WHERE id=1", [], |r| {
                r.get(0)
            })
            .optional()
            .map_err(storage)?;
        let plan: Plan = raw
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_else(|| Plan {
                strategy: "P1".into(),
                ..Default::default()
            });
        plan.valid().then_some(plan).ok_or_else(invalid)
    }
    pub fn daily_run(
        &self,
        day: i64,
        query: &str,
        batch: &str,
        state: Option<&str>,
    ) -> io::Result<Option<String>> {
        if let Some(state) = state {
            self.db.execute("INSERT INTO plan_runs VALUES(?,?,?,?) ON CONFLICT(day,topic) DO UPDATE SET state=excluded.state WHERE batch=excluded.batch AND state!='CONFIRMED'",params![day.to_string(),query,batch,state]).map_err(storage)?;
        }
        self.db
            .query_row(
                "SELECT state FROM plan_runs WHERE day=? AND topic=?",
                params![day.to_string(), query],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)
    }
    pub fn tracking(
        &self,
        uid: &str,
        assignment: &str,
        update: Option<Tracking>,
    ) -> io::Result<Tracking> {
        self.require_owner(uid, assignment)?;
        if let Some(mode) = update {
            self.db.execute("INSERT INTO tracking_modes VALUES(?,?,?) ON CONFLICT(assignment) DO UPDATE SET mode=excluded.mode WHERE uid=excluded.uid",params![assignment,uid,json!(mode).to_string()]).map_err(storage)?;
        }
        let raw: Option<String> = self
            .db
            .query_row(
                "SELECT mode FROM tracking_modes WHERE assignment=? AND uid=?",
                params![assignment, uid],
                |r| r.get(0),
            )
            .optional()
            .map_err(storage)?;
        Ok(raw
            .map(|s| serde_json::from_str(&s))
            .transpose()?
            .unwrap_or_default())
    }
    pub fn catalog_attempt_at(&self, uid: &str, assignment: &str, at: i64) -> io::Result<()> {
        self.require_owner(uid, assignment)?;
        self.db
            .execute(
                "INSERT INTO catalog_schedule(assignment,uid,last_attempt,last_success,next_check) VALUES(?,?,?,NULL,NULL)
                 ON CONFLICT(assignment) DO UPDATE SET uid=excluded.uid,last_attempt=excluded.last_attempt",
                params![assignment, uid, at],
            )
            .map_err(storage)?;
        Ok(())
    }

    pub(crate) fn catalog_success_tx(
        tx: &rusqlite::Connection,
        uid: &str,
        assignment: &str,
        at: i64,
    ) -> io::Result<()> {
        tx.execute(
            "INSERT INTO catalog_schedule(assignment,uid,last_attempt,last_success,next_check) VALUES(?,?,?, ?, ?)
             ON CONFLICT(assignment) DO UPDATE SET uid=excluded.uid,last_success=excluded.last_success,next_check=excluded.next_check",
            params![assignment, uid, at, at, at.saturating_add(60 * 86_400_000_i64)],
        )
        .map_err(storage)?;
        Ok(())
    }

    pub fn catalog_success_at(&self, uid: &str, assignment: &str, at: i64) -> io::Result<()> {
        self.require_owner(uid, assignment)?;
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        Self::catalog_success_tx(&tx, uid, assignment, at)?;
        tx.commit().map_err(storage)
    }

    pub fn catalog_schedule(
        &self,
        uid: &str,
        assignment: &str,
    ) -> io::Result<(Option<i64>, Option<i64>, Option<i64>)> {
        self.require_owner(uid, assignment)?;
        let stored: Option<(Option<i64>, Option<i64>, Option<i64>)> = self
            .db
            .query_row(
                "SELECT last_attempt,last_success,next_check FROM catalog_schedule WHERE assignment=? AND uid=?",
                params![assignment, uid],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(storage)?;
        if let Some(values) = stored {
            return Ok(values);
        }
        let success: Option<i64> = self
            .db
            .query_row(
                "SELECT max(finished) FROM completed_catalog_rounds WHERE assignment=? AND uid=?",
                params![assignment, uid],
                |row| row.get(0),
            )
            .map_err(storage)?;
        Ok((
            None,
            success,
            success.map(|at| at.saturating_add(60 * 86_400_000_i64)),
        ))
    }

    pub fn last_complete(&self, uid: &str, assignment: &str) -> io::Result<Option<i64>> {
        self.require_owner(uid, assignment)?;
        self.db
            .query_row(
                "SELECT max(finished) FROM completed_catalog_rounds WHERE assignment=? AND uid=?",
                params![assignment, uid],
                |r| r.get(0),
            )
            .map_err(storage)
    }
    // A lost reservation reply may only be checked with its original request.
    pub fn reserve_request(&self, kind: &str, id: &str) -> io::Result<String> {
        if !matches!(kind, "CREATOR" | "DISCOVERY") || !valid_id(id) {
            return Err(invalid());
        }
        self.db
            .execute(
                "INSERT INTO discovery_requests VALUES(?,?) ON CONFLICT(kind) DO NOTHING",
                [kind, id],
            )
            .map_err(storage)?;
        self.db
            .query_row(
                "SELECT request FROM discovery_requests WHERE kind=?",
                [kind],
                |r| r.get(0),
            )
            .map_err(storage)
    }
    pub fn finish_reservation(&self, kind: &str, id: &str) -> io::Result<()> {
        if self
            .db
            .execute(
                "DELETE FROM discovery_requests WHERE kind=? AND request=?",
                [kind, id],
            )
            .map_err(storage)?
            != 1
        {
            return Err(invalid());
        }
        Ok(())
    }
    pub fn has_reservation(&self, kind: &str) -> io::Result<bool> {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM discovery_requests WHERE kind=?)",
                [kind],
                |r| r.get(0),
            )
            .map_err(storage)
    }
    // A shorter cooldown gives urgent creators more turns. Every eligible
    // creator eventually precedes a recently served one, even after restart.
    pub fn mark_turn(&self, uid: &str, id: &str, priority: u8) -> io::Result<()> {
        self.require_owner(uid, id)?;
        self.db.execute("INSERT INTO catalog_turns(assignment,served,priority) VALUES(?1,(SELECT coalesce(max(served),0)+1 FROM catalog_turns),?2) ON CONFLICT(assignment) DO UPDATE SET served=excluded.served,priority=excluded.priority",params![id,priority]).map_err(storage)?;
        Ok(())
    }
    pub fn due_creators(&self, now: i64) -> io::Result<Vec<(String, String)>> {
        let mut stmt = self
            .db
            .prepare(
                "SELECT t.uid,t.assignment FROM tracking_modes t JOIN assignments a
                 ON a.id=t.assignment AND a.creator=t.uid AND a.ready=1
                 LEFT JOIN catalog_schedule s ON s.assignment=a.id
                 LEFT JOIN catalog_turns turn ON turn.assignment=a.id
                 WHERE json_extract(t.mode,'$') IN ('AUTO','CATALOG')
                   AND ((s.assignment IS NOT NULL AND (
                          (s.last_success IS NULL AND (s.last_attempt IS NULL OR s.last_attempt+60000<=?1))
                          OR (s.last_success IS NOT NULL AND s.next_check<=?1)
                        ))
                        OR (s.assignment IS NULL AND NOT EXISTS(
                          SELECT 1 FROM completed_catalog_rounds r
                          WHERE r.uid=t.uid AND r.assignment=t.assignment AND r.finished>?1)))
                 ORDER BY coalesce(turn.served+turn.priority,0),t.rowid",
            )
            .map_err(storage)?;
        stmt.query_map([now], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(storage)?
            .collect::<rusqlite::Result<_>>()
            .map_err(storage)
    }

    pub fn tracks_any(&self) -> io::Result<bool> {
        self.db.query_row("SELECT EXISTS(SELECT 1 FROM tracking_modes WHERE json_extract(mode,'$') IN ('AUTO','CATALOG'))",[],|r|r.get(0)).map_err(storage)
    }
}

impl Ledger {
    // Only a completed page may enter a later Matrix batch. Leave the
    // unresolved query key intact so a new day cannot bypass lookup/recovery.
    pub fn begin_read_batch(&self, intent: &Intent) -> io::Result<()> {
        if !matches!(intent.endpoint.as_str(), "mock.discovery.page" | CATALOG)
            || !self.allowed(intent)?
        {
            return Err(invalid());
        }
        let current = &intent.batch_id;
        let key = intent.key();
        let tx = self.db.unchecked_transaction().map_err(storage)?;
        // A cursor for a new batch must be traceable to its own predecessor.
        if intent.endpoint == CATALOG
            && !matches!(&intent.position, Position::App{cursor} if cursor=="0")
        {
            let prior:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM jobs j WHERE json_extract(j.intent,'$.batchId')=?1
                AND json_extract(j.intent,'$.assignmentId')=?2 AND json_extract(j.intent,'$.params.creatorUid')=?3
                AND json_extract(j.intent,'$.params.secUserId')=?4 AND ((j.page IS NOT NULL AND j.position=?5) OR
                EXISTS(SELECT 1 FROM catalog_gaps g WHERE g.job=j.id AND g.stopped=0 AND g.successor=?5)))",
                params![current,intent.assignment_id,intent.params["creatorUid"].as_str(),intent.params["secUserId"].as_str(),json!(intent.position).to_string()],|r|r.get(0)).map_err(storage)?;
            if !prior {
                return Err(invalid());
            }
        }
        let assignment = intent.assignment_id.as_deref();
        // Check the entire chain, including queued work. A new calendar day
        // cannot turn an outstanding read into an unrelated new payment.
        let pending:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM jobs WHERE json_extract(query_key,'$[0]')=json_extract(?1,'$[0]')
          AND json_extract(query_key,'$[1]')=json_extract(?1,'$[1]') AND page IS NULL AND evidence=0
          AND (json_extract(intent,'$.batchId')<>?2 OR json_extract(intent,'$.assignmentId') IS NOT ?3))",
          params![key,current,assignment],|r|r.get(0)).map_err(storage)?;
        if pending {
            return Err(invalid());
        }
        // Rotate only the lookup index. Retain each original request, cursor,
        // page and receipt. Move the whole chain so previous-round positions
        // don't look like cycles in the new round.
        tx.execute("UPDATE jobs SET query_key=json_insert(query_key,'$[#]',json_extract(intent,'$.batchId'),'$[#]',json_extract(intent,'$.assignmentId'))
          WHERE json_array_length(query_key)=3 AND json_extract(query_key,'$[0]')=json_extract(?1,'$[0]')
          AND json_extract(query_key,'$[1]')=json_extract(?1,'$[1]')
          AND (page IS NOT NULL OR EXISTS(SELECT 1 FROM catalog_gaps WHERE job=jobs.id))
          AND (json_extract(intent,'$.batchId')<>?2 OR json_extract(intent,'$.assignmentId') IS NOT ?3)",params![key,current,assignment]).map_err(storage)?;
        tx.execute("UPDATE jobs SET query_key=json_remove(query_key,'$[4]','$[3]')
          WHERE json_array_length(query_key)=5 AND json_extract(query_key,'$[0]')=json_extract(?1,'$[0]')
          AND json_extract(query_key,'$[1]')=json_extract(?1,'$[1]') AND json_extract(query_key,'$[3]')=?2 AND json_extract(query_key,'$[4]') IS ?3",params![key,current,assignment]).map_err(storage)?;
        tx.commit().map_err(storage)
    }
}
