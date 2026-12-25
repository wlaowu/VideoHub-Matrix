use super::*;
use crate::publisher::{Audience, Job, PublishBlocker, PublishTarget, Visibility};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TaskPublishGuard {
    pub job_id: String,
    pub google_account_id: String,
    pub channel_id: String,
    pub audience: Audience,
    pub visibility: Visibility,
    pub draft_id: Option<String>,
    pub draft_revision: Option<u32>,
    pub text_digest: String,
    pub cover_digest: String,
    pub state_digest: String,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum TaskPublishPreview {
    Ready {
        ready: bool,
        job: Box<Job>,
        guard: TaskPublishGuard,
        cover_data_url: Option<String>,
        rendered_description: String,
    },
    Blocked {
        ready: bool,
        blocker: PublishBlocker,
    },
}

impl TaskPublishPreview {
    pub fn blocked(error: Error, target: PublishTarget) -> Result<Self> {
        if error.diagnostic.is_some() {
            return Err(error);
        }
        Ok(Self::Blocked {
            ready: false,
            blocker: PublishBlocker {
                code: error.code,
                message: error.message,
                target,
            },
        })
    }
}

impl QueueState {
    pub(super) fn can_submit_id(&self, id: &str) -> Result<()> {
        if self.active.as_deref() == Some(id) || self.pending.iter().any(|(queued, _)| queued == id)
        {
            return Err(Error::business(
                "job_busy",
                "该任务正在处理或排队，请勿重复启动。",
            ));
        }
        Ok(())
    }
}

impl TaskQueue {
    pub(in crate::publisher) fn publish_new_resource(
        &self,
        store: &Workspace,
        job: Job,
        genre: crate::publisher::resource_library::ResourceGenre,
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<String> {
        let mut state = self.admission()?;
        let entry = store.enqueue_new_resource(job, genre, scope, check_scope)?;
        let id = entry.0.clone();
        state.pending.push_back(entry);
        Ok(id)
    }

    pub(in crate::publisher) fn publish_manual_tasks(
        &self,
        store: &Workspace,
        ids: &[String],
        scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<usize> {
        if ids.is_empty() || ids.len() > 50 || ids.iter().collect::<HashSet<_>>().len() != ids.len()
        {
            return Err(Error::business(
                "invalid_batch",
                "每批请选择 1 至 50 个不同任务。",
            ));
        }
        let mut state = self.admission()?;
        for id in ids {
            state.can_submit_id(id)?;
        }
        state
            .pending
            .extend(store.enqueue_manual_publish(ids, scope, check_scope)?);
        Ok(ids.len())
    }
    pub fn preview_task_publish(
        &self,
        store: &Workspace,
        id: &str,
        session_scope: &str,
    ) -> Result<TaskPublishPreview> {
        let state = self.state.lock().map_err(|e| Error::internal("queue", e))?;
        if let Err(error) = state.can_submit_id(id) {
            return TaskPublishPreview::blocked(error, PublishTarget::Publish);
        }
        store.preview_task_publish(id, session_scope)
    }

    pub fn confirm_task_publish(
        &self,
        store: &Workspace,
        jobs: &[TaskPublishGuard],
        session_scope: &str,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<usize> {
        if jobs.is_empty()
            || jobs.len() > 50
            || jobs.iter().map(|j| &j.job_id).collect::<HashSet<_>>().len() != jobs.len()
        {
            return Err(Error::business(
                "invalid_batch",
                "每批请选择 1 至 50 个不同任务。",
            ));
        }
        let mut state = self.admission()?;
        for guard in jobs {
            state.can_submit_id(&guard.job_id)?;
        }
        store.confirm_task_publish(jobs, session_scope, check_scope)?;
        state
            .pending
            .extend(jobs.iter().map(|g| (g.job_id.clone(), Action::Upload)));
        Ok(jobs.len())
    }
}
