use super::*;
use videohub_matrix_core::collection::discovery::{assessment_sample, supplements};

impl Service {
    pub(in crate::pairing::business) fn owned_row(
        &self,
        v: &CollectionView,
        uid: &str,
        assignment: &str,
    ) -> Outcome<()> {
        self.current()?;
        if !v.row(uid).is_some_and(|c| {
            c.assignment_id.as_deref() == Some(assignment)
                && c.workstation_id.as_ref() == Some(&v.workstation_id)
        }) || !self.state.borrow().assignments.iter().any(|a| {
            a.assignment_id == assignment && a.creator_uid == uid && a.platform == "douyin"
        }) {
            return Err("denied");
        }
        Ok(())
    }
    pub(in crate::pairing::business) fn history(
        db: &Ledger,
        uid: &str,
        assignment: &str,
        offset: u32,
        policy: &str,
    ) -> Outcome<Value> {
        let (total, items) = db.history(uid, assignment, offset).map_err(|_| "invalid")?;
        let (_, fresh) = if offset == 0 {
            (total, items.clone())
        } else {
            db.history(uid, assignment, 0).map_err(|_| "invalid")?
        };
        let sample = assessment_sample(fresh);
        let assessment = if sample.is_empty() {
            None
        } else {
            db.assessment(uid, assignment, policy, sample.clone(), None)
                .map_err(|_| "invalid")?
        };
        Ok(
            json!({"uid":uid,"assignmentId":assignment,"total":total,"offset":offset,"items":items,"types":db.classification_counts(uid,assignment).map_err(|_|"invalid")?,"supplements":supplements(&items),"sampleSize":sample.len(),"assessment":assessment}),
        )
    }
    pub(in crate::pairing::business) fn local_state(
        &self,
        db: &Ledger,
        v: &CollectionView,
    ) -> Outcome<Value> {
        let mut tracking = vec![];
        for c in &v.creators {
            let Some(id) = &c.assignment_id else {
                continue;
            };
            self.owned_row(v, &c.uid, id)?;
            let mode = db.tracking(&c.uid, id, None).map_err(|_| "denied")?;
            let gaps = db
                .gap_requests(id, &c.uid, &v.batch_id)
                .map_err(|_| "invalid")?;
            let (last_attempt, last_success, next_check) =
                db.catalog_schedule(&c.uid, id).map_err(|_| "invalid")?;
            tracking.push(json!({
                "assignmentId":id,
                "uid":c.uid,
                "mode":mode,
                "gaps":gaps,
                "gapCount":db.gap_count(id,&c.uid).map_err(|_|"invalid")?,
                "lastAttemptAt":last_attempt,
                "lastSuccessfulCheckAt":last_success,
                "nextCheckAt":next_check,
                "last":last_success,
                "next":next_check
            }));
        }
        let mut pages = db.hit_pages(&v.batch_id).map_err(|_| "invalid")?;
        for page in &mut pages {
            page.hits.retain(|h| {
                !v.row(&h.uid)
                    .and_then(|c| c.catalog.as_ref())
                    .is_some_and(|c| c.blocked)
            });
        }
        let plan = db.plan(None).map_err(|_| "invalid")?;
        let disk = crate::foundation::probe_disk(&self.root, &self.root, 0)
            .unwrap_or_else(|_| crate::foundation::DiskHealth::from_probe(false, false, None, 0));
        let connected = matches!(self.state.borrow().phase, crate::pairing::Phase::Connected)
            && !self.state.borrow().policy_unavailable;
        let sqlite_ok = db.storage_health().unwrap_or(false);
        let health = crate::foundation::health_snapshot(
            now_ms().map_err(|_| "unavailable")?,
            &disk,
            sqlite_ok,
            connected,
            connected,
            None,
        );
        let mut local = json!({"plan":plan,"pages":pages,"tracking":tracking,
            "imports":db.imports().map_err(|_| "invalid")?,
            "focus":db.focuses().map_err(|_| "invalid")?,
            "assessments":db.assessments().map_err(|_| "invalid")?,
            "health":health});
        if let Some(policy) = &self.policy_snapshot {
            if !policy.flags.foundation_health {
                local.as_object_mut().ok_or("invalid")?.remove("health");
            }
            local["featureFlags"] = json!(policy.flags);
            local["catalogFallbackState"] = json!(if policy.flags.catalog_fallback {
                "ENABLED"
            } else {
                "DISABLED"
            });
            local["sourceClassificationState"] = json!(if policy.flags.source_classification {
                "ENABLED"
            } else {
                "DISABLED"
            });
            local["policySnapshot"] = json!(policy);
        }
        Ok(local)
    }
    pub(super) async fn discover(
        &mut self,
        db: &mut Ledger,
        v: &CollectionView,
        query: &str,
        position: Value,
    ) -> Outcome<()> {
        // An already paired debug workstation can have an older single-page
        // query. Reuse/recheck that exact order before considering V5.
        let position = if v.provider == "mock" && position["page"] == "1" {
            db.legacy_discovery_position(&v.batch_id, query)
                .map_err(|_| "invalid")?
                .unwrap_or(position)
        } else {
            position
        };
        let job = intent(
            v,
            DISCOVERY,
            json!({"platform":"douyin","query":query}),
            position,
            None,
        )?;
        let day = db
            .plan(None)
            .map_err(|_| "invalid")?
            .day(now_ms().map_err(|_| "unavailable")?);
        let daily = query.starts_with("HOT:");
        if daily
            && db
                .daily_run(day, query, &v.batch_id, None)
                .map_err(|_| "unavailable")?
                .as_deref()
                == Some("CONFIRMED")
        {
            return Ok(());
        }
        self.permit(DISCOVERY, &v.key_version)?;
        provider::supported(&v.provider, &job)?;
        db.begin_read_batch(&job).map_err(|_| "invalid")?;
        self.order(db, v, job).await?;
        db.daily_run(day, query, &v.batch_id, Some("CONFIRMED"))
            .map_err(|_| "unavailable")?;
        Ok(())
    }
}

impl Service {
    // The local scheduler may run existing creator tracking for either the
    // isolated provider or the configured TikHub provider. New-creator
    // discovery remains limited to the mock plan path below.
    pub(in crate::pairing::business) fn plan_enabled(&self, mode: &str) -> bool {
        matches!(mode, "mock" | "tikhub")
            && self.ledger(mode).ok().is_some_and(|db| {
                db.plan(None).is_ok_and(|p| p.enabled) || db.tracks_any().unwrap_or(false)
            })
    }
    pub(in crate::pairing::business) async fn run_plan(&mut self, mode: &str) -> Outcome<()> {
        if !matches!(mode, "mock" | "tikhub") {
            return Err("disabled");
        }
        self.current()?;
        let mut db = self.ledger(mode)?;
        let plan = db.plan(None).map_err(|_| "unavailable")?;
        let now = now_ms().map_err(|_| "unavailable")?;
        let day = plan.day(now);
        if mode == "mock"
            && plan.free_slots > 0
            && plan.in_window(now)
            && self.fill_slot(&mut db, plan.free_slots).await?
        {
            return Ok(());
        }
        // TikHub tracking only advances already-owned creators. The discovery
        // plan is intentionally not used to create new creator assignments.
        if mode == "mock" {
            for topic in plan.due(now) {
                if db
                    .daily_run(day, &topic, "", None)
                    .map_err(|_| "unavailable")?
                    .is_some()
                {
                    continue;
                }
                let view = self.workspace().await?;
                if view.provider != mode {
                    return Err("stale");
                }
                self.permit(DISCOVERY, &view.key_version)?;
                let position = if topic.starts_with("HOT:") || topic.starts_with("SIMILAR:") {
                    json!({"cursor":"0"})
                } else {
                    json!({"offset":"0","search_id":"","backtrace":"","page":"1"})
                };
                self.cached = None;
                // One topic per tick. A refusal or lost response is not an
                // instruction to try again. Restart rechecks the original ledger.
                db.daily_run(day, &topic, &view.batch_id, Some("PENDING"))
                    .map_err(|_| "unavailable")?;
                let result = self.discover(&mut db, &view, &topic, position).await;
                if result.is_err() {
                    db.daily_run(day, &topic, &view.batch_id, Some("REVIEW"))
                        .map_err(|_| "unavailable")?;
                }
                return result;
            }
        }
        // Work on one eligible creator per tick. Never derive a provider
        // cursor from local history or revive an order refused at dispatch.
        let due = db
            .due_creators(i64::try_from(now).map_err(|_| "invalid")?)
            .map_err(|_| "unavailable")?;
        if !due.is_empty() {
            let view = self.workspace().await?;
            if view.provider != mode {
                return Err("stale");
            }
            for (uid, id) in due {
                if self.owned_row(&view, &uid, &id).is_err()
                    || !view.row(&uid).is_some_and(|r| r.catalog.is_some())
                    || view.blocked_except_gap(
                        &uid,
                        &db.gap_requests(&id, &uid, &view.batch_id)
                            .map_err(|_| "invalid")?,
                    )
                {
                    continue;
                }
                let Ok(proposed) = Self::collection_intent(&view, &uid, &id) else {
                    continue;
                };
                let topic = format!("@catalog/{id}/{}", json!(proposed.position));
                if db
                    .daily_run(day, &topic, &view.batch_id, None)
                    .map_err(|_| "unavailable")?
                    .is_some()
                {
                    continue;
                }
                self.permit(CATALOG, &view.key_version)?;
                let priority = if db
                    .focuses()
                    .map_err(|_| "invalid")?
                    .iter()
                    .any(|w| w["creatorUid"] == uid)
                {
                    1
                } else if db
                    .last_complete(&uid, &id)
                    .map_err(|_| "invalid")?
                    .is_some()
                {
                    2
                } else if view.row(&uid).is_some_and(|c| {
                    c.sources.contains(&Source::Hot)
                        || c.catalog.as_ref().is_some_and(|c| c.screening == "PASSED")
                }) {
                    3
                } else {
                    4
                };
                let preferred = plan.strategy == format!("P{priority}");
                db.mark_turn(
                    &uid,
                    &id,
                    if preferred && priority > 1 {
                        priority - 1
                    } else {
                        priority
                    },
                )
                .map_err(|_| "invalid")?;
                db.daily_run(day, &topic, &view.batch_id, Some("PENDING"))
                    .map_err(|_| "unavailable")?;
                self.cached = None;
                let result = self.collect(&mut db, &view, &uid, &id, true).await;
                db.daily_run(
                    day,
                    &topic,
                    &view.batch_id,
                    Some(if result.is_ok() {
                        "CONFIRMED"
                    } else {
                        "REVIEW"
                    }),
                )
                .map_err(|_| "unavailable")?;
                return result;
            }
        }
        Ok(())
    }
}
