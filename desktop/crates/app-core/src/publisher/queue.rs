use super::{Action, Error, JobState, Result, Stage, Workspace, validate_publish};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashSet, VecDeque},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

mod publish;
pub use publish::{TaskPublishGuard, TaskPublishPreview};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BatchAction {
    Prepare,
    Upload,
    Resume,
}

#[derive(Default)]
struct QueueState {
    pending: VecDeque<(String, Action)>,
    active: Option<String>,
}

/// One queue per application; switching workspaces is allowed only while idle.
#[derive(Default)]
pub struct TaskQueue {
    state: Mutex<QueueState>,
    stop: Arc<AtomicBool>,
}

impl TaskQueue {
    fn admission(&self) -> Result<std::sync::MutexGuard<'_, QueueState>> {
        let state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        if state.active.is_some() && self.stop.load(Ordering::SeqCst) {
            return Err(Error::business("job_busy", "请等待当前任务停止后再继续。"));
        }
        Ok(state)
    }

    pub(crate) fn reset_cancellation(&self) -> Result<()> {
        if self.busy()? {
            return Err(Error::business("job_busy", "当前任务尚未停止。"));
        }
        self.stop.store(false, Ordering::SeqCst);
        Ok(())
    }
    pub fn contains(&self, id: &str) -> Result<bool> {
        let state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        Ok(state.active.as_deref() == Some(id) || state.pending.iter().any(|p| p.0 == id))
    }
    pub fn active(&self) -> Result<Option<String>> {
        Ok(self
            .state
            .lock()
            .map_err(|e| Error::internal("queue", e))?
            .active
            .clone())
    }
    pub(super) fn pending_count(&self) -> Result<usize> {
        Ok(self
            .state
            .lock()
            .map_err(|e| Error::internal("queue", e))?
            .pending
            .len())
    }
    pub fn busy(&self) -> Result<bool> {
        let s = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        Ok(s.active.is_some() || !s.pending.is_empty())
    }
    pub fn cancellation(&self) -> Arc<AtomicBool> {
        self.stop.clone()
    }
    pub fn submit(&self, store: &Workspace, plan: Vec<(String, Action)>) -> Result<usize> {
        if plan.is_empty()
            || plan.len() > 50
            || plan.iter().map(|p| &p.0).collect::<HashSet<_>>().len() != plan.len()
        {
            return Err(Error::business(
                "invalid_batch",
                "每批请选择 1 至 50 个不同任务。",
            ));
        }
        let mut state = self.admission()?;
        let mut resumed = Vec::new();
        for (id, action) in &plan {
            state.can_submit_id(id)?;
            let job = store.get(id)?;
            if *action == Action::Cover
                && (job.material_mode == Some(super::MaterialMode::ReuseSource)
                    || (job.text_policy == Some(super::ResourceTextPolicy::MaterialModesV1)
                        && job.material_mode.is_none()))
            {
                return Err(Error::business(
                    "cover_mode",
                    "当前素材模式不支持 AI 生成封面。",
                ));
            }
            let automatic = store.pipeline_member(id)?.is_some();
            if job.archived {
                return Err(Error::business(
                    "job_archived",
                    "请先恢复归档任务，再继续执行。",
                ));
            }
            if job.demo {
                return Err(Error::business(
                    "demo_readonly",
                    "演示任务不能调用外部服务，请选择真实素材。",
                ));
            }
            if job.stage == Stage::Complete {
                return Err(Error::business(
                    "already_published",
                    "该视频已完成发布，请在 YouTube Studio 修改，避免意外重复发布。",
                ));
            }
            if !matches!(*action, Action::Upload | Action::ResourcePublish)
                && store.upload_locked(&job)?
            {
                return Err(Error::business(
                    "upload_locked",
                    "该视频已绑定上传会话，请继续上传或先核对上传结果。",
                ));
            }
            if *action == Action::ResourcePublish
                && (job.resource.is_none()
                    || !job.rights
                    || (!automatic && !job.reviewed && job.original_publication.is_none()))
            {
                return Err(Error::business(
                    "publish_validation",
                    "请先确认本批资源与发布授权。",
                ));
            }
            if *action == Action::ResourcePublish
                && !automatic
                && job.text_policy.is_some()
                && job.cleanup_approval.as_deref()
                    != Some(&super::publication::cleanup::job_fingerprint(&job)?)
            {
                return Err(Error::business(
                    "publish_validation",
                    "请先完成统一文字清理并检查本次内容。",
                ));
            }
            if *action == Action::ResourcePublish
                && let Some(approval) = &job.original_publication
            {
                approval.validate(&job)?;
            }
            if *action == Action::Upload {
                validate_publish(&job)?;
            }
            if matches!(job.state, JobState::Paused | JobState::Error) {
                let mut event =
                    crate::diagnostic_events::Event::new("publisher", "task_resume_queued");
                event.correlation_id = Some(id.clone());
                event.data = serde_json::json!({
                    "task_id": id, "previous_stage": job.stage, "previous_state": job.state,
                    "previous_error_code": job.error_code, "action": action,
                });
                resumed.push(event);
            }
        }
        // A database transaction commits every member before the worker can observe the batch.
        store.enqueue(&plan)?;
        let count = plan.len();
        state.pending.extend(plan);
        drop(state);
        for event in resumed {
            crate::diagnostic_events::emit(event);
        }
        Ok(count)
    }
    pub fn batch(&self, store: &Workspace, ids: Vec<String>, action: BatchAction) -> Result<usize> {
        let mut plan = Vec::new();
        for id in ids {
            let step = match action {
                BatchAction::Prepare => Action::Prepare,
                BatchAction::Upload => Action::Upload,
                BatchAction::Resume => {
                    let job = store.get(&id)?;
                    if !matches!(job.state, JobState::Paused | JobState::Error) {
                        return Err(Error::business(
                            "invalid_resume",
                            "继续操作只适用于失败或已暂停的任务。",
                        ));
                    }
                    job.action.ok_or_else(|| {
                        Error::business("invalid_resume", "任务没有可继续的步骤。")
                    })?
                }
            };
            if matches!(step, Action::Upload | Action::ResourcePublish) {
                store.require_legacy_publish()?;
            }
            plan.push((id, step));
        }
        self.submit(store, plan)
    }
    pub fn next(&self) -> Result<Option<(String, Action)>> {
        let mut state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        if state.active.is_some() {
            return Ok(None);
        }
        let next = state.pending.pop_front();
        if let Some((id, _)) = &next {
            state.active = Some(id.clone());
            self.stop.store(false, Ordering::SeqCst);
        }
        Ok(next)
    }
    pub fn finish(&self, id: &str) -> Result<()> {
        let mut state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        if state.active.as_deref() == Some(id) {
            state.active = None;
        }
        Ok(())
    }
    pub fn pause(&self, store: &Workspace) -> Result<()> {
        let mut state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        self.stop.store(true, Ordering::SeqCst);
        if let Some(id) = &state.active {
            store.update(id, |j| {
                j.message = "正在暂停，已完成结果和请求编号会保留。".into();
                Ok(())
            })?;
        }
        for (id, _) in &state.pending {
            store.update(id, |j| {
                j.state = JobState::Paused;
                j.message = "队列已暂停".into();
                Ok(())
            })?;
            pause_event(id, "queue_paused");
        }
        state.pending.clear();
        Ok(())
    }
    pub fn pause_uploads(&self, store: &Workspace, account: Option<&str>) -> Result<()> {
        self.pause_pending(
            store,
            |_, action| Ok(matches!(action, Action::Upload | Action::ResourcePublish)),
            account,
            "上传已暂停，请核对发布频道授权与上传配额后继续。",
            "channel_upload_paused",
        )
    }
    pub(super) fn pause_pending(
        &self,
        store: &Workspace,
        affected: impl Fn(&str, Action) -> Result<bool>,
        account: Option<&str>,
        message: &str,
        reason: &str,
    ) -> Result<()> {
        let mut state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        let mut index = 0;
        while let Some((id, action)) = state.pending.get(index) {
            if !affected(id, *action)?
                || (account.is_some() && Some(store.get(id)?.google_account_id.as_str()) != account)
            {
                index += 1;
                continue;
            }
            store.update(id, |j| {
                j.state = JobState::Paused;
                j.message = message.into();
                Ok(())
            })?;
            pause_event(id, reason);
            state.pending.remove(index);
        }
        Ok(())
    }
}

fn pause_event(id: &str, reason: &str) {
    let mut event = crate::diagnostic_events::Event::new("publisher", "task_paused");
    event.correlation_id = Some(id.to_owned());
    event.warning = true;
    event.data = serde_json::json!({ "task_id": id });
    event.failure(reason, None);
    crate::diagnostic_events::emit(event);
}
