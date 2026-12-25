use super::*;
use crate::publisher::{ai::task_generation::TaskAsset, publication::PaidTarget};

impl Execution {
    pub(in crate::publisher) fn resolve_paid_task(
        &self,
        job: &Job,
        target: PaidTarget,
        key: &str,
        retry: bool,
    ) -> Result<()> {
        let asset = TaskAsset::lookup(job, target, key)?;
        if retry {
            self.ai.generate_task(
                &self.store,
                job,
                asset,
                Some(key),
                Some(self.media.as_ref()),
                &self.publication_stop,
            )
        } else {
            self.store.abandon_paid_task(job, asset, key)
        }
    }
}
