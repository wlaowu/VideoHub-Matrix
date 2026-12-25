use super::*;
use std::collections::BTreeMap;

// Keep raw metadata out of preview IPC, the frozen batch and diagnostics. A restart
// or an expired preview falls back to the ordinary checked download path.
pub(super) struct ScreenedSources {
    batch: String,
    scope: String,
    entries: BTreeMap<String, (Instant, SourceMetadata)>,
}

const ROUND_SIZE: usize = 50;
const SCREENING_LIMIT: Duration = Duration::from_secs(30 * 60);
const BLOCKED_STREAK_LIMIT: usize = 100;

fn screening_remaining(elapsed: Duration) -> Duration {
    SCREENING_LIMIT.saturating_sub(elapsed)
}

#[derive(Default)]
struct AccessWindow {
    round_blocked: usize,
    warned: bool,
}

impl AccessWindow {
    // An unusually high rate is informational. Only an uninterrupted run of
    // explicit challenges or denials can stop screening across round boundaries.
    fn record(&mut self, counts: &mut ScreeningCounts, checked: usize, blocked: bool) -> bool {
        counts.consecutive_blocked = if blocked {
            counts.consecutive_blocked + 1
        } else {
            0
        };
        self.round_blocked += usize::from(blocked);
        if checked.is_multiple_of(ROUND_SIZE) {
            counts.high_restriction = self.round_blocked * 10 >= ROUND_SIZE * 9;
            self.warned |= counts.high_restriction;
            self.round_blocked = 0;
        }
        counts.consecutive_blocked >= BLOCKED_STREAK_LIMIT
    }
}

// Short-lived ordering hints for this process only. An ordering hint cannot
// qualify an item, consume a slot or increment this batch's access counters.
#[derive(Default)]
pub(super) struct RecentFailures {
    context: Option<(String, Theater, String)>,
    until: BTreeMap<String, Instant>,
}

impl RecentFailures {
    fn for_route(&mut self, scope: &str, theater: Theater, proxy: &str, now: Instant) -> &mut Self {
        let key = (scope.to_owned(), theater, proxy.to_owned());
        if self.context.as_ref() != Some(&key) {
            self.until.clear();
            self.context = Some(key);
        }
        self.until.retain(|_, expiry| *expiry > now);
        self
    }

    fn record(&mut self, id: &str, code: &str, now: Instant) {
        let ttl = match code {
            "source_metadata_bot_challenge" | "source_metadata_access_denied" => 600,
            "source_metadata_timeout" => 120,
            _ => {
                self.until.remove(id);
                return;
            }
        };
        self.until.insert(id.into(), now + Duration::from_secs(ttl));
        if self.until.len() > 512
            && let Some((first, _)) = self.until.iter().min_by_key(|(_, expiry)| *expiry)
        {
            let first = first.clone();
            self.until.remove(&first);
        }
    }
}

const NORMAL_PROBE: Duration = Duration::from_secs(15);
const SLOW_PROBE: Duration = Duration::from_secs(60);
const SILENCE_LIMIT: Duration = Duration::from_secs(120);

#[derive(Default)]
struct ProbeWindow {
    silent: Duration,
    slow_success: bool,
}

impl ProbeWindow {
    // Give the next distinct candidate a longer chance after four unanswered
    // probes or on the final candidate. A slow success retains the longer limit.
    fn timeout(&self, remaining: Duration, last_candidate: bool) -> Duration {
        let extended =
            last_candidate || self.slow_success || self.silent >= SILENCE_LIMIT - SLOW_PROBE;
        let limit = if extended { SLOW_PROBE } else { NORMAL_PROBE };
        limit
            .min(remaining)
            .min(SILENCE_LIMIT.saturating_sub(self.silent))
    }

    fn record(&mut self, code: &str, budget: Duration, elapsed: Duration) -> bool {
        if code == "source_metadata_timeout" {
            self.silent += budget;
            self.slow_success = false;
        } else {
            self.silent = Duration::ZERO;
            self.slow_success = code.is_empty() && elapsed > NORMAL_PROBE;
        }
        self.silent >= SILENCE_LIMIT
    }
}

impl Execution {
    pub(super) fn recent_screening_failures(
        &self,
        scope: &str,
    ) -> Result<std::collections::BTreeSet<String>> {
        let settings = self.store.settings()?;
        let mut recent = self
            .automation
            .recent_failures
            .lock()
            .map_err(|e| Error::internal("recent failures", e))?;
        Ok(recent
            .for_route(
                scope,
                settings.bound_theater()?,
                &settings.proxy,
                Instant::now(),
            )
            .until
            .keys()
            .cloned()
            .collect())
    }

    pub(in crate::publisher::execution) fn take_screened_source(
        &self,
        batch: &AutomationBatch,
        member: &AutomationMember,
        job: &Job,
    ) -> Result<Option<SourceMetadata>> {
        if job.stage != Stage::None
            || job.pending_source_recheck()
            || job.source_metadata.is_some()
            || job.source_download_mismatch
            || job.reviewed
            || !job.video_path.is_empty()
            || (job.text_policy.is_none() && job.source_mode.unwrap_or_default().is_channel_rules())
            || batch.manual_retry.is_some()
            || member.lane == "resume"
        {
            return Ok(None);
        }
        let cached = self
            .automation
            .screened
            .lock()
            .map_err(|e| Error::internal("screened sources", e))?
            .as_mut()
            .filter(|c| c.batch == batch.id && c.scope == batch.scope)
            .and_then(|c| c.entries.remove(&member.id));
        let Some((at, mut source)) = cached else {
            return Ok(None);
        };
        if source.source_id != member.resource.id
            || at.elapsed() >= Duration::from_secs(1800)
            || self.store.pipeline_has_ai(job)?
        {
            return Ok(None);
        }
        source.validate(&job.source_url)?;
        if job.text_policy.is_none() {
            source.identity = None;
        }
        Ok(Some(source))
    }

    pub(super) fn screen_candidates(
        &self,
        batch: &mut AutomationBatch,
        mut cursor: planning::CatalogContinuation,
    ) -> Result<ScreenedSources> {
        let stop = self.queue.cancellation();
        let mut checked = ScreenedSources {
            batch: batch.id.clone(),
            scope: batch.scope.clone(),
            entries: BTreeMap::new(),
        };
        let total = batch.members.len();
        if total == 0 {
            return Ok(checked);
        }
        let mut window = AccessWindow::default();
        let mut concentrated = false;
        let mut probes = ProbeWindow::default();
        let mut silent = false;
        let mut counts = ScreeningCounts::default();
        let mut reused = 0usize;
        let mut previous_challenges = 0usize;
        let mut live = 0usize;
        let mut limit_reached = false;
        let started = Instant::now();
        let mut untested = Vec::new();
        let slots = std::mem::take(&mut batch.members);
        let fresh = |m: &AutomationMember| m.job_id.is_none() && m.lane != "resume";
        let mut positions = slots.iter().filter(|m| fresh(m));
        // A consumed replacement does not consume the next original slot.
        let mut remaining_originals = positions.clone().count();
        for mut member in slots.iter().cloned() {
            if !fresh(&member) {
                batch.members.push(member);
                continue;
            }
            remaining_originals -= 1;
            loop {
                check_stop(&stop)?;
                limit_reached |= screening_remaining(started.elapsed()).is_zero();
                if limit_reached || concentrated || silent {
                    // The remaining original slots have never been probed. Keep
                    // them available as replacements, never as passed entries.
                    untested.push(member);
                    break;
                }
                if self.resource_scope()? != batch.scope
                    || self.store.settings()?.bound_theater()? != batch.theater
                {
                    return Err(invalid("筛选期间账号或剧场已变化，请重新准备。"));
                }
                counts.probe_seconds = None;
                let processed = counts.skipped + checked.entries.len();
                counts.round = processed / ROUND_SIZE + 1;
                // Refill before the last source is consumed. A deadline or widespread
                // restriction can then stop probing without destroying the download pool.
                let left = batch
                    .pipeline
                    .as_ref()
                    .ok_or_else(|| invalid("本批缺少选片配置。"))?
                    .replacements
                    .len();
                if left < total.clamp(10, 50) {
                    let account = self.resource_authority()?;
                    let request = batch.request_id.clone();
                    let scope = batch.scope.clone();
                    let theater = batch.theater;
                    cursor.replenish(
                        batch,
                        &stop,
                        screening_remaining(started.elapsed()),
                        |query, pages, found| {
                            self.update_preparation(&request, |p| {
                                p.stage = PreparationStage::SourceCheck;
                                p.total = Some(total);
                                p.catalog_pages = pages;
                                p.catalog_count = found;
                                p.processed = checked.entries.len();
                                p.screening = Some(counts);
                                p.resource = None;
                            })?;
                            planning::read(account, &self.store, &request, &scope, theater, query)
                        },
                    )?;
                    check_stop(&stop)?;
                    if screening_remaining(started.elapsed()).is_zero() {
                        limit_reached = true;
                        untested.push(member);
                        break;
                    }
                }
                let pipeline = batch
                    .pipeline
                    .as_mut()
                    .ok_or_else(|| invalid("本批缺少选片配置。"))?;
                let mut options = DownloadOptions::from_settings(&self.store.settings()?);
                let budget = probes.timeout(
                    screening_remaining(started.elapsed()),
                    pipeline.replacements.is_empty() && remaining_originals == 0,
                );
                if budget.is_zero() {
                    limit_reached = true;
                    untested.push(member);
                    break;
                }
                options.preflight_timeout = Some(budget);
                counts.probe_seconds = Some(budget.as_secs_f64().ceil() as u64);
                self.update_preparation(&batch.request_id, |progress| {
                    progress.stage = PreparationStage::SourceCheck;
                    progress.processed = checked.entries.len();
                    progress.total = Some(total);
                    progress.channel = Some(member.target.channel_name.clone());
                    progress.resource = Some(member.resource.title.clone());
                    progress.screening = Some(counts);
                })?;
                let at = Instant::now();
                let visit = self.source_visit(
                    &batch.scope,
                    batch.theater,
                    &options.proxy,
                    &member.resource.id,
                );
                let hit = visit.lookup();
                let cached = hit.is_some();
                let (observed, result) = if let Some((observed, result)) = hit {
                    // A previous check cannot restore access to a withdrawn resource.
                    let current = planning::current(
                        self.resource_authority()?,
                        &self.store,
                        &batch.request_id,
                        &batch.scope,
                        &member.resource.id,
                        batch.theater,
                    );
                    check_stop(&stop)?;
                    reused += 1;
                    (
                        observed,
                        current.and_then(|video| {
                            if video.id != member.resource.id
                                || video_id(&video.url)? != member.resource.id
                                || video_id(&member.resource.url)? != member.resource.id
                            {
                                return Err(invalid("片源已变化，请重新准备。"));
                            }
                            result.and_then(|metadata| {
                                metadata.validate(&member.resource.url)?;
                                Ok(metadata)
                            })
                        }),
                    )
                } else {
                    let result = in_task(&batch.request_id, || {
                        self.read_metadata_with_options(&member.resource.url, &stop, &options)
                    });
                    check_stop(&stop)?;
                    visit.record(&result);
                    live += 1;
                    (at, result)
                };
                let elapsed = at.elapsed();
                check_stop(&stop)?;
                let code = result
                    .as_ref()
                    .err()
                    .map(|e| e.code.as_str())
                    .unwrap_or_default();
                let challenged = code == "source_metadata_bot_challenge";
                let denied = code == "source_metadata_access_denied";
                // Cache hits neither extend nor reset live timeout or restriction streaks.
                if !cached {
                    concentrated = window.record(&mut counts, live, challenged || denied);
                    silent = probes.record(code, budget, elapsed);
                    counts.timed_out += usize::from(code == "source_metadata_timeout");
                    let now = Instant::now();
                    self.automation
                        .recent_failures
                        .lock()
                        .map_err(|e| Error::internal("recent failures", e))?
                        .for_route(&batch.scope, batch.theater, &options.proxy, now)
                        .record(&member.resource.id, code, now);
                }
                // Preparation has its own wall clock. The persisted check_seconds
                // budget only applies to execution, including retries after restart.
                limit_reached = screening_remaining(started.elapsed()).is_zero();
                let mut event = Event::new("publisher", "source_preflight");
                event.elapsed_ms = Some(elapsed.as_millis() as u64);
                event.correlation_id = Some(batch.request_id.clone());
                event.data = json!({
                    "theater": batch.theater.as_str(),
                    "round": counts.round,
                    "budget_ms": budget.as_millis() as u64,
                    "timed_out": counts.timed_out,
                    "silence_ms": probes.silent.as_millis() as u64,
                    "recent_failure": cursor.recent.contains(&member.resource.id),
                    "checked": processed + 1, "cached":cached, "live":live,
                    "concentrated": concentrated,
                    "consecutive_blocked": counts.consecutive_blocked,
                    "high_restriction": counts.high_restriction,
                    "passed": checked.entries.len() + usize::from(result.is_ok() && !limit_reached),
                    "target": total
                });
                if !code.is_empty() && !cached {
                    event.failure(code, None);
                }
                emit(event);
                match result {
                    Ok(_) if limit_reached => break,
                    Ok(source) => {
                        // An exhausted reserve pool may leave a gap. Only admitted
                        // candidates advance the channel's hot/new selection phase.
                        let slot = positions
                            .next()
                            .ok_or_else(|| invalid("本批选片名额已变化。"))?;
                        if slot.id != member.id {
                            member = fill_slot(slot.clone(), member, pipeline.version)?;
                        }
                        checked
                            .entries
                            .insert(member.id.clone(), (observed, source));
                        batch.members.push(member);
                        break;
                    }
                    Err(_) if challenged || denied => {
                        counts.challenged += usize::from(challenged && !cached);
                        previous_challenges += usize::from(challenged && cached);
                        counts.denied += usize::from(denied);
                    }
                    Err(_) if code == "source_metadata_timeout" => {}
                    Err(error) if failure_scope(&error.code) == FailureScope::Resource => {}
                    Err(error) => return Err(error),
                }
                counts.skipped += 1;
                if limit_reached || concentrated || silent {
                    break;
                }
                let Some(candidate) = next_candidate(&member, &mut pipeline.replacements) else {
                    break;
                };
                member = fill_slot(member, candidate, pipeline.version)?;
            }
        }
        let count = batch.members.len();
        let pipeline = batch
            .pipeline
            .as_mut()
            .ok_or_else(|| invalid("本批缺少选片配置。"))?;
        pipeline.replacements.extend(untested);
        let reserves = pipeline.replacements.len();
        let mut event = Event::new("publisher", "source_screening_end");
        event.correlation_id = Some(batch.request_id.clone());
        let reason = if count == total {
            "filled"
        } else if silent {
            "no_response"
        } else if concentrated {
            "concentrated"
        } else if limit_reached {
            "deadline"
        } else {
            "pool_exhausted"
        };
        event.elapsed_ms = Some(started.elapsed().as_millis() as u64);
        event.data = json!({
            "theater": batch.theater.as_str(), "round": counts.round, "target": total,
            "passed": checked.entries.len(), "skipped": counts.skipped,
            "reused":reused,"cached_challenges":previous_challenges,"live":live,"timed_out": counts.timed_out, "recent_hints": cursor.recent.len(),
            "challenged": counts.challenged, "denied": counts.denied, "reserves": reserves,
            "consecutive_blocked": counts.consecutive_blocked, "warned": window.warned, "reason": reason
        });
        emit(event);
        let mut summary = format!(
            "第 {} 轮结束。片源预检通过 {count} 条，跳过 {} 条（人机验证 {} 条，拒绝访问 {} 条，超时 {} 条，其他不可用 {} 条）。",
            counts.round,
            counts.skipped,
            counts.challenged,
            counts.denied,
            counts.timed_out,
            counts.skipped
                - counts.challenged
                - counts.denied
                - counts.timed_out
                - previous_challenges
        );
        if reused > 0 {
            summary.push_str(&format!("复用近期检测 {reused} 条（含上次人机验证 {previous_challenges} 条），本轮实际探测 {live} 条。"));
        }
        if silent {
            let reason = "连续预检等待 2 分钟仍未收到有效响应。请检查网络或代理后再试。";
            if count == 0 {
                return Err(invalid(&format!("{summary}{reason}")));
            }
            batch.warnings.insert(0, format!("{reason}已保留通过项。"));
        } else if concentrated && count < total {
            let reason = format!(
                "连续 {BLOCKED_STREAK_LIMIT} 条片源要求验证或拒绝访问，已停止预检。请检查网络或代理，稍后再试。"
            );
            if count == 0 {
                return Err(invalid(&format!("{summary}{reason}")));
            }
            batch
                .warnings
                .insert(0, format!("{reason}已保留通过项，实际下载时仍可能受限。"));
        } else if limit_reached {
            if count == 0 {
                return Err(invalid(&format!(
                    "{summary}已达到本批 30 分钟预检时限，请核对网络与选片规则后重新准备。"
                )));
            }
            batch.warnings.insert(
                0,
                "已达到本批 30 分钟预检时限，仅保留按时通过的片源。".into(),
            );
        }
        if count == 0 {
            return Err(invalid(&format!(
                "{summary}暂无可用候选，请核对来源访问和选片条件后重新准备。"
            )));
        }
        if window.warned && !concentrated {
            batch.warnings.insert(
                0,
                "曾有一轮受限比例达到 90%，已继续筛选并保留通过项。".into(),
            );
        }
        if reserves > 0 {
            summary.push_str(&format!("另有 {reserves} 条资源库备选，补选时再核对。"));
        } else {
            summary.push_str("本批已无其他可补选片源。");
        }
        batch.message = format!(
            "本轮剩余目标{}条，本批安排{count}条，缺额{}条。{summary}",
            batch.requested,
            batch.requested.saturating_sub(count)
        );
        if counts.skipped > 0 {
            batch.warnings.insert(0, summary);
        }
        Ok(checked)
    }
}

fn fill_slot(
    mut slot: AutomationMember,
    candidate: AutomationMember,
    version: u8,
) -> Result<AutomationMember> {
    slot.adopt_selection(&candidate, version)?;
    slot.resource = candidate.resource;
    slot.reason = candidate.reason;
    slot.publication_genre = candidate.publication_genre;
    Ok(slot)
}

fn next_candidate(
    slot: &AutomationMember,
    pool: &mut Vec<AutomationMember>,
) -> Option<AutomationMember> {
    let mixed = slot
        .selection
        .as_ref()
        .is_some_and(|s| (1..100).contains(&s.policy.hot_percent));
    let index = pool
        .iter()
        .position(|m| m.target == slot.target && m.lane == slot.lane)
        .or_else(|| pool.iter().position(|m| mixed && m.target == slot.target))?;
    Some(pool.remove(index))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screening_latency_replays_slow_responses_without_stopping_on_a_short_local_limit() {
        // Actual process durations, no source identifiers. Only a completed probe
        // gets its historical outcome. A cancelled read cannot infer a challenge.
        let mut window = ProbeWindow::default();
        let mut total = Duration::ZERO;
        let mut completed = 0;
        for ms in [
            46411, 36092, 31327, 50833, 41585, 41311, 53184, 38094, 37987, 37877, 34506, 45223,
            43824, 42571, 48382, 51702, 49936, 53564, 40241,
        ] {
            let elapsed = Duration::from_millis(ms);
            let budget = window.timeout(screening_remaining(total), false);
            let code = if elapsed > budget {
                "source_metadata_timeout"
            } else {
                completed += 1;
                "source_metadata_bot_challenge"
            };
            total += budget.min(elapsed);
            assert!(!window.record(code, budget, budget.min(elapsed)));
        }
        assert_eq!(completed, 3);
        assert!(total < Duration::from_secs(400));
        println!("19 slow samples, {completed} explicit responses, {total:?} modelled tool time");
    }

    #[test]
    fn screening_latency_recent_failures_expire_and_never_follow_another_session_or_proxy() {
        let mut recent = RecentFailures::default();
        let now = Instant::now();
        for (scope, theater, route) in [
            ("other", Theater::En, "proxy"),
            ("owner", Theater::Zh, "proxy"),
            ("owner", Theater::En, ""),
        ] {
            recent.for_route("owner", Theater::En, "proxy", now).record(
                "id",
                "source_metadata_bot_challenge",
                now,
            );
            assert!(
                recent
                    .for_route(scope, theater, route, now)
                    .until
                    .is_empty()
            );
        }
        let state = recent.for_route("owner", Theater::En, "proxy", now);
        state.record("slow", "source_metadata_timeout", now);
        state.record("blocked", "source_metadata_access_denied", now);
        state.record("shared", "source_metadata_proxy_auth", now);
        assert_eq!(state.until.len(), 2);
        assert_eq!(
            state
                .for_route(
                    "owner",
                    Theater::En,
                    "proxy",
                    now + Duration::from_secs(120)
                )
                .until
                .len(),
            1
        );
        assert!(state.until.contains_key("blocked"));
        assert!(
            state
                .for_route(
                    "owner",
                    Theater::En,
                    "proxy",
                    now + Duration::from_secs(600)
                )
                .until
                .is_empty()
        );
        state.record("again", "source_metadata_access_denied", now);
        state.record("again", "", now);
        assert!(state.until.is_empty());
    }

    #[test]
    fn screening_latency_slow_success_extends_wait_but_never_the_batch_deadline() {
        let mut window = ProbeWindow::default();
        let budget = |w: &ProbeWindow| w.timeout(Duration::from_secs(600), false);
        for _ in 0..4 {
            assert_eq!(budget(&window), Duration::from_secs(15));
            assert!(!window.record(
                "source_metadata_timeout",
                budget(&window),
                Duration::from_secs(15)
            ));
        }
        assert_eq!(budget(&window), Duration::from_secs(60));
        assert!(!window.record("", budget(&window), Duration::from_secs(29)));
        assert_eq!(budget(&window), Duration::from_secs(60));
        assert_eq!(
            window.timeout(Duration::from_millis(123), true),
            Duration::from_millis(123)
        );
        assert!(!window.record("", budget(&window), Duration::from_secs(6)));
        assert_eq!(budget(&window), Duration::from_secs(15));
        assert_eq!(window.timeout(Duration::ZERO, false), Duration::ZERO);
    }

    #[test]
    fn screening_rounds_share_one_thirty_minute_deadline() {
        assert_eq!(
            screening_remaining(Duration::from_secs(600)),
            Duration::from_secs(1200)
        );
        assert_eq!(
            screening_remaining(Duration::from_millis(1_799_999)),
            Duration::from_millis(1)
        );
        assert!(screening_remaining(Duration::from_secs(1800)).is_zero());
        assert!(screening_remaining(Duration::from_secs(1840)).is_zero());
    }

    #[test]
    fn screening_rounds_warning_tracks_the_last_complete_round_without_stopping() {
        let mut window = AccessWindow::default();
        let mut counts = ScreeningCounts::default();
        for round in 0..3 {
            let blocked = if round == 1 { 45 } else { 44 };
            for i in 0..50 {
                assert!(!window.record(&mut counts, round * 50 + i + 1, i < blocked));
            }
            assert_eq!(counts.high_restriction, round == 1);
        }
        assert!(window.warned);
        assert_eq!(counts.consecutive_blocked, 0);
    }
}
