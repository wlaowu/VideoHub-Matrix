use super::*;

impl Execution {
    pub(in crate::publisher::execution) fn retry_automation_selection(
        self: &Arc<Self>,
        id: &str,
        revision: u64,
        members: &[String],
    ) -> Result<()> {
        if let Some(error) = self.failure()? {
            return Err(error);
        }
        let scope = self.resource_scope()?;
        let batch = self
            .store
            .automation_batch()?
            .filter(|batch| batch.id == id)
            .ok_or_else(|| invalid("当前批次已变化，请刷新。"))?;
        if self
            .store
            .source_access(&batch)?
            .is_some_and(|s| s.pinned.is_some())
        {
            return Err(invalid("请先复核受阻原片，或结束本批。"));
        }
        self.fresh_clock(&uuid::Uuid::new_v4().to_string(), &scope, batch.theater)?;
        let driver = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        if batch.state != AutomationState::Running && (*driver || self.queue.busy()?) {
            return Err(invalid("请等待当前任务安全停止后再重试。"));
        }
        if self.publication_work.load(Ordering::SeqCst) {
            return Err(invalid("请等待当前文案处理结束。"));
        }
        self.store
            .retry_automation_members(id, revision, members, &scope)?;
        if batch.state != AutomationState::Running {
            self.queue.reset_cancellation()?;
        }
        drop(driver);
        self.start_driver()
    }
}
