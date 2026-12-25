use super::*;

impl Execution {
    // Both automatic item replacement and user-approved skips draw from the
    // confirmed pool. A stale claim can still be rejected in the write transaction.
    pub(in crate::publisher::execution) fn pipeline_candidates<'a>(
        &self,
        batch: &'a AutomationBatch,
        member: &AutomationMember,
    ) -> Result<Vec<&'a AutomationMember>> {
        let Some(pipeline) = batch
            .pipeline
            .as_ref()
            .filter(|p| !p.replacements.is_empty())
        else {
            return Ok(Vec::new());
        };
        if batch.replacement_budget_exhausted(&member.id) {
            return Ok(Vec::new());
        }
        let claimed: std::collections::BTreeSet<_> = self
            .store
            .resource_usage_with_history(true)?
            .into_iter()
            .filter(|u| u.theater == batch.theater)
            .map(|u| u.resource_id)
            .chain(pipeline.attempts.iter().map(|a| a.resource.clone()))
            .chain(batch.members.iter().map(|m| m.resource.id.clone()))
            .collect();
        let mixed = pipeline.version == 3
            && member
                .selection
                .as_ref()
                .is_some_and(|s| (1..100).contains(&s.policy.hot_percent));
        let available = pipeline.replacements.iter().filter(|c| {
            c.resource.theater == batch.theater
                && c.target == member.target
                && !claimed.contains(&c.resource.id)
        });
        Ok(available
            .clone()
            .filter(|c| c.lane == member.lane)
            .chain(available.filter(|c| mixed && c.lane != member.lane))
            .collect())
    }

    pub(super) fn source_skip(
        &self,
        batch: &AutomationBatch,
        access: Option<&SourceAccess>,
    ) -> Result<Option<SourceSkip>> {
        if batch.state != AutomationState::Paused
            || batch.manual_retry.is_some()
            || !batch.pipeline.as_ref().is_some_and(|p| p.version == 3)
        {
            return Ok(None);
        }
        for member in batch
            .members
            .iter()
            .filter(|m| m.state == MemberState::Attention)
        {
            let Some(id) = &member.job_id else { continue };
            if access.is_some_and(|a| a.streak != 3 || a.pinned.as_ref() != Some(id)) {
                continue;
            }
            let job = self.store.get(id)?;
            if job.state != JobState::Error || !job.pending_source_recheck() || job.archived {
                continue;
            }
            let mode = if access.is_none() && !batch.challenge_skip_allowed() {
                SkipMode::Limit
            } else if !member.skippable_source(&job, access.is_some())?
                || batch
                    .pipeline
                    .as_ref()
                    .is_some_and(|p| p.attempts.len() >= 1000)
                || self.store.upload_locked(&job)?
                || self.store.pipeline_has_ai(&job)?
            {
                SkipMode::Protected
            } else if self.pipeline_candidates(batch, member)?.is_empty() {
                SkipMode::Release
            } else {
                SkipMode::Replace
            };
            return Ok(Some(SourceSkip {
                job: id.clone(),
                mode,
            }));
        }
        Ok(None)
    }

    pub(super) fn skip_challenged(
        &self,
        scope: &str,
        id: &str,
        revision: u64,
        job: &str,
        release: bool,
        pinned: bool,
    ) -> Result<()> {
        if let Some(error) = self.failure()? {
            return Err(error);
        }
        let stale = || invalid("批次或可用替补已变化，请刷新后重新核对。");
        let batch = self
            .store
            .automation_batch()?
            .filter(|b| b.id == id && b.revision == revision)
            .ok_or_else(stale)?;
        let member = batch
            .members
            .iter()
            .find(|m| m.job_id.as_deref() == Some(job))
            .ok_or_else(stale)?;
        let access = self.store.source_access(&batch)?;
        if pinned != access.is_some()
            || access
                .as_ref()
                .is_some_and(|a| a.streak != 3 || a.pinned.as_deref() != Some(job))
        {
            return Err(stale());
        }
        if !pinned && !batch.challenge_skip_allowed() {
            return Err(invalid("本批已达到人机验证跳过上限，请先恢复来源访问。"));
        }
        // Same order as manual admission: account, driver, workspace. Do not
        // hold the driver during a membership refresh.
        self.resource_authority()?.with_resource_source(scope, || {
            let driver = self
                .driver
                .lock()
                .map_err(|e| Error::internal("worker driver", e))?;
            if *driver || self.busy()? {
                return Err(invalid("请等待当前任务安全停止后再跳过。"));
            }
            let candidates = self.pipeline_candidates(&batch, member)?;
            if release != candidates.is_empty() {
                return Err(stale());
            }
            self.store.skip_pipeline_source(
                id,
                revision,
                job,
                candidates.first().map(|c| c.id.as_str()),
                pinned,
            )
        })?;
        let mut event = Event::new("publisher", "source_decision");
        event.correlation_id = Some(job.to_owned());
        event.data = json!({
            "batch_id":id, "task_id":job, "theater":batch.theater.as_str(), "stage":"paused",
            "streak":access.as_ref().map(|a| a.streak),
            "decision":if release { "user_released" } else { "user_replaced" },
        });
        emit(event);
        Ok(())
    }
}

impl Execution {
    // Decide before the legacy finalizer can pause the queue or expose a transient
    // attention item. One terminal result per dispatched source, including transfer failures.
    pub(in crate::publisher::execution) fn resolve_source_block(
        &self,
        id: &str,
        error: &Error,
    ) -> Result<bool> {
        if !matches!(
            error.code.as_str(),
            "source_metadata_bot_challenge"
                | "download_bot_challenge"
                | "source_metadata_access_denied"
                | "download_access_denied"
        ) {
            return Ok(false);
        }
        let Some(batch) = self
            .store
            .automation_batch()?
            .filter(|b| b.state == AutomationState::Running && b.manual_retry.is_none())
        else {
            return Ok(false);
        };
        let Some(member) = batch.members.iter().find(|m| {
            m.job_id.as_deref() == Some(id) && m.state == MemberState::Running && m.lane != "resume"
        }) else {
            return Ok(false);
        };
        let Some(access) = self.store.source_access(&batch)? else {
            return Ok(false);
        };
        let candidates = if access.streak < 2 && access.pinned.is_none() {
            self.pipeline_candidates(&batch, member)?
        } else {
            Vec::new()
        };
        let (streak, decision) =
            self.resource_authority()?
                .with_resource_source(&batch.scope, || {
                    let _driver = self
                        .driver
                        .lock()
                        .map_err(|e| Error::internal("worker driver", e))?;
                    check_stop(&self.queue.cancellation())?;
                    self.store
                        .settle_source_block(&batch, id, error, &candidates)
                })?;
        self.automation
            .source_recheck
            .lock()
            .map_err(|e| Error::internal("source recheck", e))?
            .take_if(|job| job == id);
        if matches!(decision, "paused" | "recheck_blocked") {
            self.pause_source_queue()?;
        }
        let mut event = Event::new("publisher", "source_decision");
        event.correlation_id = Some(id.to_string());
        event.data = json!({"batch_id":batch.id,"task_id":id,"theater":batch.theater.as_str(),
            "stage":if error.code.starts_with("download_"){"download"}else{"metadata"},
            "streak":streak,"decision":decision,"recheck":access.pinned.is_some(),
            "check_seconds":batch.pipeline.as_ref().and_then(|p|p.check_seconds.get(&member.target.channel_id)).copied().unwrap_or_default()});
        event.failure(&error.code, None);
        emit(event);
        Ok(true)
    }
}
