use super::*;
use crate::publisher::UploadSession;

impl Workspace {
    /// Checked while the execution driver excludes Studio decisions and other admissions.
    pub(in crate::publisher) fn automation_member_blocker(
        &self,
        member: &AutomationMember,
        job: &Job,
        explicit_retry: bool,
    ) -> Result<Option<Error>> {
        if member.upload_recovery == Some(UploadRecovery::RequiresApproval) && !explicit_retry {
            return Ok(Some(invalid(
                "旧上传关联已解除，请在原批次选中本项，重新确认后上传。",
            )));
        }
        if member.upload_recovery == Some(UploadRecovery::BoundVideo)
            && !crate::publisher::rules::valid_video_id(&job.youtube_id)
        {
            return Ok(Some(invalid(
                "已核对的视频关联已变化，请重新核对 Studio 上传结果。",
            )));
        }
        if job.youtube_id.is_empty()
            && self
                .secret::<UploadSession>(&format!("upload_{}", job.id))?
                .is_some_and(|s| s.creating && s.url.is_empty())
        {
            return Ok(Some(invalid(
                "上传创建结果不明，请先核对 Studio 上传结果。",
            )));
        }
        let unknown = || {
            Some(Error::business(
                "ai_request_pending",
                "上次生成结果未确认，请在原批次按请求来源和请求编号核对后选择如何继续。",
            ))
        };
        if !self.pending_paid_task(job)?.is_empty()
            || self.pending_paid_draft_text(job)?.is_some()
            || job.platform_ai_requests.values().any(|r| {
                !matches!(
                    r.state,
                    crate::publisher::PlatformRequestState::Succeeded
                        | crate::publisher::PlatformRequestState::Failed
                )
            })
        {
            return Ok(unknown());
        }
        let draft = self.job_cover_draft(job)?;
        if let Some(draft) = draft.as_ref()
            && let Some(r) = &draft.cover_request
            && matches!(
                r.state,
                crate::publisher::RequestState::Received | crate::publisher::RequestState::Pending
            )
        {
            // A durable response can be installed locally through the original draft.
            let path = self.publication_reference_folder(&draft.id)?.join(format!(
                "cover-received-{}.bin",
                crate::publisher::compatibility::digest(r.key.as_bytes())
            ));
            if !path.metadata().is_ok_and(|m| m.is_file() && m.len() > 0) {
                return Ok(unknown());
            }
        }
        if job.error_code == "ai_result_unknown" {
            // Legacy failures may carry only an error code. A receipt from a different
            // stage is not evidence that the failed stage completed.
            let accounted_for = match job.stage {
                crate::publisher::Stage::Text => {
                    job.ai_requests.contains_key("text")
                        || if let Some(binding) = &job.publication {
                            self.publication_request(&binding.draft_id)?
                                .is_some_and(|r| !r.pending())
                        } else {
                            false
                        }
                }
                crate::publisher::Stage::Cover => {
                    job.ai_requests.contains_key("cover")
                        || draft.as_ref().is_some_and(|d| d.cover_request.is_some())
                }
                _ => false,
            };
            if !accounted_for {
                return Ok(unknown());
            }
        }
        Ok(None)
    }

    pub(in crate::publisher) fn retry_automation_members(
        &self,
        id: &str,
        revision: u64,
        members: &[String],
        scope: &str,
    ) -> Result<AutomationBatch> {
        let selected: BTreeSet<_> = members.iter().collect();
        if members.is_empty() || members.len() > 500 || selected.len() != members.len() {
            return Err(invalid("请选择不同的失败任务，最多500条。"));
        }
        let snapshot = {
            let data = self.lock()?;
            read_batch(&data.connection, id)?
        };
        if snapshot.revision != revision {
            return Err(invalid("批次已变化，请刷新后重试。"));
        }
        for member in snapshot.members.iter().filter(|m| selected.contains(&m.id)) {
            if let Some(job_id) = &member.job_id
                && let Some(error) =
                    self.automation_member_blocker(member, &self.get(job_id)?, true)?
            {
                return Err(error);
            }
        }
        let mut data = self.lock()?;
        let secrets = self.secret_map(&data)?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut batch = read_batch(&tx, id)?;
        self.validate_batch_binding(&tx, &batch)?;
        if batch.revision != revision
            || !matches!(
                batch.state,
                AutomationState::Running
                    | AutomationState::Paused
                    | AutomationState::Attention
                    | AutomationState::Ended
            )
            || batch.manual_retry.is_some()
        {
            return Err(invalid("批次已变化或已有重试在执行，请刷新本批进度。"));
        }
        let ended = batch.state == AutomationState::Ended;
        if ended {
            let mut query = tx.prepare("SELECT body FROM automation_batches WHERE id<>?1")?;
            for body in query.query_map([id], |row| row.get::<_, String>(0))? {
                let other: AutomationBatch = serde_json::from_str(&body?)?;
                if !matches!(
                    other.state,
                    AutomationState::Ended | AutomationState::Completed
                ) {
                    return Err(invalid("已有其他批次，请先处理该批次后再重试原任务。"));
                }
            }
        }
        for member_id in members {
            let member = batch
                .members
                .iter_mut()
                .find(|member| member.id == *member_id)
                .ok_or_else(|| invalid("选中的任务已不属于本批，请刷新。"))?;
            let retryable = if ended {
                member.job_id.is_some()
                    && !matches!(member.state, MemberState::Done | MemberState::Released)
            } else {
                matches!(member.state, MemberState::Attention | MemberState::Deferred)
            };
            if !retryable {
                return Err(invalid(
                    "请选择待处理的失败任务，已完成、排队和执行中的任务无需重试。",
                ));
            }
            if batch.publication_version == Some(1)
                && member.job_id.is_none()
                && (!member.publication_confirmed
                    || member.publication.as_ref().is_none_or(|draft| {
                        draft.state != crate::publisher::publication::PublicationState::Ready
                    }))
            {
                return Err(invalid("选中项的发布文案尚未确认，请先完善并核对。"));
            }
            if let Some(job_id) = &member.job_id {
                let mut job = self.read_job(&tx, job_id)?;
                if ended
                    && job.state != JobState::Error
                    && member.upload_recovery.is_none()
                    && !member.approved_upload(&job)
                {
                    return Err(invalid("已结束批次只能重试仍待处理的原失败任务。"));
                }
                if job.archived
                    || job.state == JobState::Done
                    || job.demo
                    || job.state.busy()
                    || job.google_account_id != member.target.account_id
                    || job.channel_id != member.target.channel_id
                {
                    return Err(invalid(
                        "原任务正在执行、已归档或资料已变化，请到任务详情核对。",
                    ));
                }
                if let Some(expected) = &member.job_fingerprint
                    && job_fingerprint(&job)? != *expected
                {
                    return Err(invalid("原任务资料已修改，请到任务详情核对。"));
                }
                if let Some(value) = secrets.get(&format!("upload_{job_id}")) {
                    let session: UploadSession = serde_json::from_value(value.clone())?;
                    if job.youtube_id.is_empty() && session.creating && session.url.is_empty() {
                        return Err(invalid(
                            "选中项的上传创建结果不明，请先到原任务核对上传结果。",
                        ));
                    }
                }
                if member.upload_recovery == Some(UploadRecovery::RequiresApproval) {
                    if job.state != JobState::Draft
                        || job.reviewed
                        || !job.youtube_id.is_empty()
                        || secrets.contains_key(&format!("upload_{job_id}"))
                        || member.job_fingerprint.is_none()
                        || job.automation_member.as_deref() != Some(member.id.as_str())
                        || job.visibility != member.target.visibility
                        || job.audience != member.target.audience
                    {
                        return Err(invalid("重传检查点已变化，请重新核对原批次与上传状态。"));
                    }
                    job.reviewed = true;
                    crate::publisher::validate_publish(&job)?;
                    // Preserve the inspected materials at admission, including after a restart.
                    job.action = Some(Action::Upload);
                    member.job_fingerprint = Some(job_fingerprint(&job)?);
                    member.upload_recovery = None;
                    tx.execute(
                        "UPDATE jobs SET body=?1 WHERE id=?2",
                        params![serde_json::to_string(&job)?, job_id],
                    )?;
                }
            }
        }
        let return_state = batch.state.clone();
        for member in &mut batch.members {
            if selected.contains(&member.id) {
                member.state = MemberState::Pending;
                member.message = "已加入手动重试，将从原检查点继续。".into();
                batch.blocked_accounts.remove(&member.target.account_id);
                // An explicit new attempt gets a fresh finite network budget. Other jobs'
                // backoff and the original request / media checkpoints remain authoritative.
                if let Some(job) = &member.job_id
                    && let Some(pipeline) = &mut batch.pipeline
                {
                    pipeline.retries.remove(job);
                    pipeline.retry_not_before.remove(job);
                }
            }
        }
        batch.manual_retry = Some(AutomationRetry {
            members: members.to_vec(),
            return_state,
        });
        batch.scope = scope.into();
        batch.state = AutomationState::Running;
        batch.message = format!("已安排{}条任务手动重试。", members.len());
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(batch)
    }
}
