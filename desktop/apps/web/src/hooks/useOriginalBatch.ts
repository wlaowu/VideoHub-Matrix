import { useEffect, useState } from 'react';
import type { JobView } from '../../../../contracts/publisher';
import type { AutomationBatch } from '../../../../contracts/resource-automation';
import { resourceAutomation } from '../api/resource-automation';
import { publisherError } from '../api/publisher';
import { batchContainsJob } from '../domain/automation-member';

// The normal workspace snapshot carries only the current or most recent batch.
export function useOriginalBatch(
  job: JobView | undefined,
  current: AutomationBatch | null | undefined,
  busy: boolean,
) {
  const live = job && batchContainsJob(current, job.id) ? current : undefined;
  const jobId =
    !live && job && (job.batch_owned || job.automation_member !== undefined) ? job.id : undefined;
  const [read, setRead] = useState<{ job: string; batch?: AutomationBatch; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!jobId || busy) return;
    let active = true;
    let reading = false;
    const load = async () => {
      if (reading) return;
      reading = true;
      try {
        const reply = await resourceAutomation({ kind: 'job_batch', job: jobId });
        const batch = reply.automation.batch;
        if (!batch || !batchContainsJob(batch, jobId))
          throw { code: 'automation_job_readonly', message: '未找到此任务的原批次。' };
        if (active) setRead({ job: jobId, batch });
      } catch (cause) {
        if (active) setRead({ job: jobId, error: publisherError(cause) });
      } finally {
        reading = false;
      }
    };
    void load();
    const timer = window.setInterval(load, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [jobId, busy, attempt]);
  return {
    batch: live ?? (read?.job === jobId ? read?.batch : undefined),
    error: jobId && read?.job === jobId ? read.error : undefined,
    refresh: () => setAttempt((n) => n + 1),
  };
}
