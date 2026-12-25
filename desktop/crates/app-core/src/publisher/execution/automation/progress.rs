use super::*;

impl Execution {
    pub(super) fn current_preparation(&self, request: &str) -> Result<Option<PreparationProgress>> {
        Ok(self
            .automation
            .planning
            .lock()
            .map_err(|error| Error::internal("automation progress", error))?
            .as_ref()
            .filter(|progress| progress.request == request)
            .cloned())
    }

    pub(super) fn update_preparation(
        &self,
        request: &str,
        update: impl FnOnce(&mut PreparationProgress),
    ) -> Result<()> {
        let mut planning = self
            .automation
            .planning
            .lock()
            .map_err(|error| Error::internal("automation progress", error))?;
        let progress = planning
            .as_mut()
            .filter(|progress| progress.request == request)
            .ok_or_else(media::cancelled)?;
        update(progress);
        Ok(())
    }

    pub(super) fn preparation_item(
        &self,
        request: &str,
        stage: PreparationStage,
        index: usize,
        total: usize,
        member: &AutomationMember,
    ) -> Result<()> {
        self.update_preparation(request, |progress| {
            progress.stage = stage;
            progress.screening = None;
            progress.processed = index;
            progress.total = Some(total);
            progress.channel = Some(member.target.channel_name.clone());
            progress.resource = Some(member.resource.title.clone());
        })
    }
}
