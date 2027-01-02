use super::{model::Preview, *};
use std::collections::HashSet;
use videohub_matrix_core::collection::{Job, Page, Permit};
mod discovery;
mod imports;
mod pause;
mod schedule;
pub(super) use pause::Deferred;
use pause::{same_input, ungranted};
mod receipts;
mod recovery;
const DISCOVERY: &str = "mock.discovery.page";
const PROFILE: &str = "mock.creator.profile";
const CATALOG: &str = "mock.catalog.page";
const LEGACY: &str = "mock.creator.page";

fn same_text(data: &Value, field: &str, expected: &str) -> Outcome<()> {
    (data.get(field).and_then(Value::as_str) == Some(expected))
        .then_some(())
        .ok_or("invalid")
}

fn allowed_text(data: &Value, field: &str, allowed: &[&str]) -> Outcome<()> {
    data.get(field)
        .and_then(Value::as_str)
        .filter(|value| allowed.contains(value))
        .map(|_| ())
        .ok_or("invalid")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Dispatch {
    version: u8,
    request_id: String,
    order_id: String,
    execution_id: String,
    key_version: String,
    provider: String,
    api_key: Value,
}

pub(super) fn now_ms() -> io::Result<u64> {
    u64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .map_err(|_| videohub_matrix_core::collection::invalid())
}

fn intent(
    view: &CollectionView,
    endpoint: &str,
    params: Value,
    position: Value,
    assignment: Option<&str>,
) -> Outcome<Intent> {
    let mut body = json!({"version":1,"requestId":Uuid::new_v4().to_string(),"batchId":view.batch_id,
   "policyVersion":view.policy_version,"endpoint":endpoint,"params":params,"position":position,
   "scope":if assignment.is_some(){"assigned"}else{"discovery"}});
    if let Some(id) = assignment {
        body["assignmentId"] = json!(id)
    }
    Intent::parse(&body).map_err(|_| "invalid")
}

impl Service {
    pub(super) async fn execute(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        action: Action,
        auto: bool,
    ) -> Outcome<Option<Preview>> {
        match action {
            Action::KeywordPage { query, after } => {
                let position = if let Some(last) = after {
                    json!(
                        db.search_position(&view.batch_id, &view.policy_version, &query, &last)
                            .map_err(|_| "stale")?
                    )
                } else {
                    json!({"offset":"0","search_id":"","backtrace":"","page":"1"})
                };
                self.discover(db, view, &query, position).await?;
            }
            Action::ImportBatch {
                batch_id,
                mode,
                format,
                rows,
            } => {
                let body =
                    json!({"version":1,"batchId":batch_id,"mode":mode,"format":format,"rows":rows});
                self.import_rows(db, body).await?;
            }
            Action::ResolveImport { batch_id, line } => {
                self.resolve_row(db, view, &batch_id, line).await?;
            }
            Action::RelatedWork { work_id } => {
                if view.provider != "mock" {
                    return Err("disabled");
                }
                self.discover(
                    db,
                    view,
                    &format!("RELATED:{work_id}"),
                    json!({"cursor":"0"}),
                )
                .await?;
            }
            Action::ConfirmImport {
                batch_id,
                line,
                creator_uid,
            } => {
                let result = self.read("creators/confirm", Some(json!({"version":1,"batchId":batch_id,"line":line,"creatorUid":creator_uid}))).await?;
                same_text(&result, "batchId", &batch_id)?;
                if result["line"] != line || result["creatorUid"] != creator_uid {
                    return Err("invalid");
                }
                allowed_text(&result, "state", &["NEW", "EXISTS"])?;
                self.confirm_selection(db, view, &batch_id, line, result, auto)
                    .await?;
            }
            Action::FocusWork {
                creator_uid,
                work_id,
            } => {
                let result = self
                    .read(
                        "creators/focus",
                        Some(json!({"version":1,"creatorUid":creator_uid,"workId":work_id})),
                    )
                    .await?;
                same_text(&result, "creatorUid", &creator_uid)?;
                same_text(&result, "workId", &work_id)?;
                allowed_text(&result, "state", &["RECORDED", "EXISTS"])?;
                db.save_focus(&creator_uid, &work_id)
                    .map_err(|_| "unavailable")?;
                self.last_action = Some(result);
            }
            Action::NextCreator { kind, request_id } => {
                let result = self
                    .read(
                        "creators/next",
                        Some(json!({"version":1,"kind":kind,"requestId":request_id})),
                    )
                    .await?;
                let state = result["state"].as_str().ok_or("invalid")?;
                if !matches!(state, "CLAIMED" | "EMPTY") {
                    return Err("invalid");
                }
                if state == "CLAIMED" {
                    match kind.as_str() {
                        "CREATOR" if result.get("plan").is_none() => {
                            let a = &result["assignment"];
                            let uid = a["creatorUid"]
                                .as_str()
                                .filter(|s| model::decimal(s))
                                .ok_or("invalid")?;
                            let id = a["assignmentId"]
                                .as_str()
                                .filter(|s| valid_id(s))
                                .ok_or("invalid")?;
                            same_text(a, "platform", "douyin")?;
                            self.wait_assignment(uid, id).await?;
                            db.add_assignment(id, uid).map_err(|_| "denied")?;
                            db.set_ready(id, true).map_err(|_| "denied")?;
                        }
                        "DISCOVERY" if result.get("assignment").is_none() => {
                            let plan = &result["plan"];
                            same_text(plan, "batchId", &view.batch_id)?;
                            if !plan["query"].is_string()
                                || !plan["key"].as_str().is_some_and(valid_id)
                            {
                                return Err("invalid");
                            }
                            allowed_text(plan, "source", &["HOT", "SEARCH", "SIMILAR"])?;
                        }
                        _ => return Err("invalid"),
                    }
                } else if result.get("assignment").is_some() || result.get("plan").is_some() {
                    return Err("invalid");
                }
                self.last_action = Some(result);
            }
            Action::ReleaseAssignments { assignments } => {
                let result = self
                    .read(
                        "creators/release",
                        Some(json!({"version":1,"assignments":assignments})),
                    )
                    .await?;
                let rows = result["results"].as_array().ok_or("invalid")?;
                if rows.len() != assignments.len() {
                    return Err("invalid");
                }
                let expected: HashSet<&str> = assignments
                    .iter()
                    .map(|assignment| assignment.assignment_id.as_str())
                    .collect();
                let mut seen = HashSet::new();
                for row in rows {
                    let id = row["assignmentId"].as_str().ok_or("invalid")?;
                    if !expected.contains(id) || !seen.insert(id) {
                        return Err("invalid");
                    }
                    allowed_text(row, "state", &["RELEASED", "BUSY", "STALE", "BLOCKED"])?;
                }
                self.last_action = Some(result);
            }
            Action::Assessment {
                creator_uid,
                assignment_id,
                work_ids,
                revision,
                outcome,
                topics,
                content_types,
                quality,
                fit,
                reason,
                order_id,
                model_revision,
            } => {
                let mut body = json!({"version":1,"creatorUid":creator_uid,"assignmentId":assignment_id,"workIds":work_ids,"revision":revision,"outcome":outcome,"topics":topics,"contentTypes":content_types,"quality":quality,"fit":fit,"reason":reason});
                // No model credentials, raw prompts or arbitrary URLs enter IPC.
                // A non-mock result always needs its original attested order.
                match (view.provider.as_str(), order_id, model_revision) {
                    ("mock", None, None) if cfg!(debug_assertions) => {}
                    ("tikhub", Some(order), Some(config)) => {
                        self.owned_row(view, &creator_uid, &assignment_id)?;
                        body["orderId"] = json!(order);
                        body["modelRevision"] = json!(config);
                    }
                    _ => return Err("disabled"),
                }
                let result = self.read("creators/assessment", Some(body.clone())).await?;
                let returned = result["workIds"].as_array().ok_or("invalid")?;
                if returned.len() != work_ids.len()
                    || work_ids.iter().any(|id| !returned.iter().any(|v| v == id))
                    || [
                        "topics",
                        "contentTypes",
                        "quality",
                        "fit",
                        "reason",
                        "outcome",
                    ]
                    .iter()
                    .any(|k| body[k] != result[k])
                {
                    return Err("invalid");
                }
                same_text(&result, "creatorUid", &creator_uid)?;
                same_text(&result, "assignmentId", &assignment_id)?;
                if result["revision"] != revision || result["reused"].as_bool().is_none() {
                    return Err("invalid");
                }
                allowed_text(
                    &result,
                    "outcome",
                    &["PASSED", "FILTERED", "PENDING", "REVIEW"],
                )?;
                db.save_assessment(&creator_uid, &assignment_id, revision, &result)
                    .map_err(|_| "unavailable")?;
                self.last_action = Some(result);
            }
            Action::Search { source, query } => {
                let query = match source {
                    Source::Hot => format!("HOT:{query}"),
                    Source::Similar => format!("SIMILAR:{query}"),
                    Source::Search => query,
                    Source::Import => return Err("invalid"),
                };
                let position = if view.provider == "tikhub" && source == Source::Search {
                    json!({"offset":"0","search_id":"","backtrace":"","page":"1"})
                } else {
                    json!({"cursor":"0"})
                };
                self.discover(db, view, &query, position).await?;
            }
            Action::PreviewCreator { sec_user_id } => {
                self.permit(PROFILE, &view.key_version)?;
                if let Some(preview) = view.profile(&sec_user_id) {
                    if view.unresolved(&preview.uid) {
                        return Err("busy");
                    }
                    self.confirmed_candidates.insert(preview.uid.clone());
                    return Ok(Some(preview));
                }
                let job = intent(
                    view,
                    PROFILE,
                    json!({"platform":"douyin","secUserId":sec_user_id}),
                    json!({"cursor":"0"}),
                    None,
                )?;
                let confirmed = self.order(db, view, job).await?;
                let page = json!(confirmed);
                let row = &page["items"][0];
                if row["secUserId"] != sec_user_id {
                    return Err("invalid");
                }
                let uid = row["creatorUid"].as_str().ok_or("invalid")?;
                let preview = Preview {
                    uid: uid.into(),
                    sec_user_id,
                    display_name: row["displayName"].as_str().ok_or("invalid")?.into(),
                    blocked: false,
                };
                self.confirmed_candidates.insert(preview.uid.clone());
                return Ok(Some(preview));
            }
            Action::Claim { uid, source } => {
                if auto {
                    let endpoint = if view.row(&uid).is_some_and(|r| r.catalog.is_some()) {
                        CATALOG
                    } else {
                        LEGACY
                    };
                    self.permit(endpoint, &view.key_version)?;
                    if view.unresolved(&uid) {
                        return Err("busy");
                    }
                }
                self.accept_creator(db, view, &uid, source, auto).await?;
            }
            Action::CollectCreator { uid, assignment_id } => {
                self.collect(db, view, &uid, &assignment_id, false).await?
            }
            _ => return Err("invalid"),
        }
        Ok(None)
    }

    async fn claim(
        &mut self,
        view: &CollectionView,
        uid: &str,
        source: Source,
    ) -> Outcome<(String, bool)> {
        self.current()?;
        if self.state.borrow().policy_unavailable {
            return Err("denied");
        }
        let row = view.row(uid);
        if row.is_some_and(|c| {
            c.catalog.as_ref().is_some_and(|c| c.blocked)
                || c.workstation_id
                    .as_ref()
                    .is_some_and(|w| w != &view.workstation_id)
        }) {
            return Err("denied");
        }
        let confirmed = row.is_some_and(|c| c.sources.contains(&source))
            || self.confirmed_candidates.contains(uid);
        if !confirmed {
            return Err("denied");
        }
        let query = json!({"version":1,"creators":[{"platform":"douyin","creatorUid":uid}]});
        let found = self.read("creators/lookup", Some(query)).await?;
        let creator = &found["creators"][0];
        if creator["platform"] != "douyin"
            || creator["creatorUid"] != uid
            || found["creators"].as_array().is_none_or(|c| c.len() != 1)
        {
            return Err("invalid");
        }
        let new = match creator["state"].as_str() {
            Some("NEW" | "UNASSIGNED") => true,
            Some("OWNED_HERE") => false,
            _ => return Err("denied"),
        };
        self.current()?;
        let claim = json!({"version":1,"platform":"douyin","creatorUid":uid,"source":source,"batchId":view.batch_id,"manual":true});
        let result = self.read("creators/claim", Some(claim)).await?;
        if result["result"] != "OWNED_HERE" {
            return Err("denied");
        }
        let assignment = &result["assignment"];
        if assignment["creatorUid"] != uid || assignment["platform"] != "douyin" {
            return Err("invalid");
        }
        let id = assignment["assignmentId"]
            .as_str()
            .filter(|s| valid_id(s))
            .ok_or("invalid")?
            .to_owned();
        self.wait_assignment(uid, &id).await?;
        Ok((id, new))
    }

    async fn wait_assignment(&mut self, uid: &str, id: &str) -> Outcome<()> {
        self.current()?;
        let active = |state: &View| {
            state.phase == Phase::Connected
                && state.assignments.iter().any(|v| {
                    v.assignment_id == id && v.creator_uid == uid && v.platform == "douyin"
                })
        };
        if !active(&self.state.borrow()) {
            self.refresh.notify_one();
            timeout(Duration::from_secs(5), self.state.wait_for(active))
                .await
                .map_err(|_| "unavailable")?
                .map_err(|_| "stale")?;
        }
        self.current()
    }

    fn check_owner(&self, job: &Intent) -> Outcome<()> {
        self.current()?;
        if let Some(id) = &job.assignment_id
            && !self.state.borrow().assignments.iter().any(|a| {
                a.assignment_id == *id
                    && a.platform == "douyin"
                    && job.params["creatorUid"] == a.creator_uid
            })
        {
            return Err("denied");
        }
        Ok(())
    }

    fn collection_intent(view: &CollectionView, uid: &str, assignment_id: &str) -> Outcome<Intent> {
        let row = view.row(uid).ok_or("denied")?;
        if row.workstation_id.as_ref() != Some(&view.workstation_id)
            || row.assignment_id.as_deref() != Some(assignment_id)
        {
            return Err("denied");
        }
        let mut params = json!({"platform":"douyin","creatorUid":uid});
        let (endpoint, cursor) = if let Some(c) = &row.catalog {
            if c.blocked
                || (c.status != "UNREAD"
                    && c.screening != "PASSED"
                    && c.manual_continue != Some(true))
            {
                return Err("denied");
            }
            // COMPLETE is the end of the previous round, not a continuation.
            // Keep Matrix's batch and assignment so a confirmed read is reused.
            let cursor = match (c.status.as_str(), &row.next_position) {
                ("COMPLETE", None) if c.pages > 0 => "0",
                ("INCOMPLETE", Some(p)) if p.cursor != "0" => &p.cursor,
                // A nonzero first-page gap must still match its saved predecessor.
                ("UNREAD", Some(p)) if p.cursor == "0" || c.screening == "PASSED" => &p.cursor,
                (_, None) => return Err("denied"),
                _ => return Err("invalid"),
            };
            params["secUserId"] = json!(c.sec_user_id);
            (CATALOG, cursor)
        } else {
            (
                LEGACY,
                row.next_position.as_ref().map_or("0", |p| &p.cursor),
            )
        };
        intent(
            view,
            endpoint,
            params,
            json!({"cursor":cursor}),
            Some(assignment_id),
        )
    }

    async fn collect(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        uid: &str,
        assignment_id: &str,
        automatic: bool,
    ) -> Outcome<()> {
        let job = Self::collection_intent(view, uid, assignment_id)?;
        self.permit(&job.endpoint, &view.key_version)?;
        self.check_owner(&job)?;
        if automatic {
            use videohub_matrix_core::collection::discovery::Tracking;
            let mode = db
                .tracking(uid, assignment_id, None)
                .map_err(|_| "denied")?;
            if mode == Tracking::Paused {
                return Err("paused");
            }
            if view
                .row(uid)
                .and_then(|row| row.catalog.as_ref())
                .is_some_and(|c| c.status == "COMPLETE")
            {
                let now = i64::try_from(now_ms().map_err(|_| "unavailable")?)
                    .map_err(|_| "unavailable")?;
                let (_, _, next) = db
                    .catalog_schedule(uid, assignment_id)
                    .map_err(|_| "denied")?;
                if !matches!(mode, Tracking::Auto | Tracking::Catalog)
                    || next.is_some_and(|at| at > now)
                {
                    return Err("denied");
                }
            }
        }
        let gaps = db
            .gap_requests(assignment_id, uid, &view.batch_id)
            .map_err(|_| "unavailable")?;
        if view.blocked_except_gap(uid, &gaps)
            && !view
                .row(uid)
                .is_some_and(|c| c.deferred_request_id.is_some())
        {
            return Err("busy");
        }
        if job.endpoint == CATALOG {
            let attempt =
                i64::try_from(now_ms().map_err(|_| "unavailable")?).map_err(|_| "unavailable")?;
            db.catalog_attempt_at(uid, assignment_id, attempt)
                .map_err(|_| "unavailable")?;
            db.begin_read_batch(&job).map_err(|_| "denied")?;
        }
        self.order(db, view, job).await?;
        Ok(())
    }

    async fn order(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        intent: Intent,
    ) -> Outcome<Page> {
        self.permit(&intent.endpoint, &view.key_version)?;
        self.check_owner(&intent)?;
        provider::supported(&view.provider, &intent)?;
        if let Some(page) = db.confirmed_page(&intent).map_err(|_| "unavailable")? {
            return Ok(page);
        }
        db.enqueue(&intent).map_err(|_| "unavailable")?;
        let mut job = db
            .pending()
            .map_err(|_| "unavailable")?
            .into_iter()
            .find(|j| j.intent.key() == intent.key())
            .ok_or("denied")?;
        if job.intent.assignment_id != intent.assignment_id {
            return Err("denied");
        }
        if job.started && !self.deferred.contains_key(&job.intent.request_id) {
            self.resume(db, view, &mut job).await?;
            return db
                .confirmed_page(&intent)
                .map_err(|_| "unavailable")?
                .ok_or("busy");
        }
        if !same_input(&job.intent, &intent) {
            return Err("stale");
        }
        if db
            .waiting(&intent.endpoint, now_ms().map_err(|_| "unavailable")?)
            .map_err(|_| "unavailable")?
        {
            return Err("rate_limited");
        }
        if db
            .blocked(
                &view.key_version,
                &intent.endpoint,
                now_ms().map_err(|_| "unavailable")?,
                true,
            )
            .map_err(|_| "unavailable")?
        {
            return Err("denied");
        }
        if !db.allowed(&intent).map_err(|_| "denied")? {
            return Err("denied");
        }
        // A local policy hold above must not consume an earlier refusal.
        if let Some(grant) = self.deferred.remove(&job.intent.request_id) {
            if !grant.matches(view, &intent)
                || !db
                    .awaiting_dispatch(&job.intent, &grant.permit, &view.key_version)
                    .map_err(|_| "unavailable")?
            {
                return Err("stale");
            }
            return self.dispatch(db, view, &job, grant).await;
        }
        if !db.can_start(&job.intent).map_err(|_| "denied")? {
            return Err("denied");
        }
        db.start(&job).map_err(|_| "unavailable")?;
        let (status, bytes) = self
            .transmit(
                "collection/authorize",
                Some(json!(job.intent)),
                Some((db, &job.intent.endpoint)),
            )
            .await?;
        if let Some(reason) = ungranted(status, &bytes) {
            db.defer_ungranted(&job).map_err(|_| "unavailable")?;
            return Err(reason);
        }
        if status == 200 {
            return self.reuse(db, &job, &bytes);
        }
        if status != 201 {
            return Err(Self::failure(status));
        }
        let permit = Permit::paired(&bytes, &job, &view.key_version).map_err(|_| "invalid")?;
        db.grant(&job, &permit, &bytes, &self.access.session)
            .map_err(|_| "unavailable")?;
        let grant = Deferred::new(permit, &job.intent, view);
        self.dispatch(db, view, &job, grant).await
    }

    // Only a fresh 201 grant can reach this boundary. Lookup and recovery
    // paths cannot call the provider with historical execution details.
    async fn dispatch(
        &mut self,
        db: &mut Ledger,
        view: &CollectionView,
        job: &Job,
        grant: Deferred,
    ) -> Outcome<Page> {
        let permit = &grant.permit;
        self.check_owner(&job.intent)?;
        self.permit(&job.intent.endpoint, &view.key_version)?;
        let dispatch = json!({"version":1,"requestId":permit.request_id,"orderId":permit.order_id,
          "executionId":permit.execution_id,"provider":view.provider,"keyVersion":view.key_version});
        let (status, raw) = self
            .transmit(
                "collection/dispatch",
                Some(dispatch),
                Some((db, &job.intent.endpoint)),
            )
            .await?;
        if status != 200 {
            let reason = match (status, crate::receipt::error_code(&raw).as_deref()) {
                (403, Ok("DISPATCH_DENIED")) => "paused",
                (429, Ok("RATE_LIMITED")) => "rate_limited",
                _ => return Err(Self::failure(status)),
            };
            // The request was already removed from memory before calling
            // Matrix. Only an explicit pre-send refusal can put it back.
            if job.recovery.is_none() {
                self.deferred.insert(permit.request_id.clone(), grant);
            }
            return Err(reason);
        }
        if raw.trim_ascii_start().first() != Some(&b'{') {
            return Err("invalid");
        }
        let check: Dispatch = serde_json::from_slice(&raw).map_err(|_| "invalid")?;
        drop(raw);
        if check.version != 1
            || check.request_id != permit.request_id
            || check.order_id != permit.order_id
            || check.execution_id != permit.execution_id
            || check.provider != view.provider
            || check.key_version != view.key_version
        {
            return Err("invalid");
        }
        let secret = match (view.provider.as_str(), &check.api_key) {
            ("mock", Value::Null) => None,
            ("tikhub", Value::String(key))
                if !key.is_empty() && key.bytes().all(|b| b.is_ascii_graphic()) =>
            {
                Some(key.as_str())
            }
            _ => return Err("invalid"),
        };
        self.check_owner(&job.intent)?;
        self.permit(&job.intent.endpoint, &view.key_version)?;
        db.mark_sent(job, permit).map_err(|_| "unavailable")?;
        let output = provider::request(
            &self.client,
            &view.provider,
            secret,
            &job.intent,
            &self.policy,
            &mut self.breaker,
        )
        .await;
        drop(check);
        self.record(db, job, permit, output).await
    }
}
