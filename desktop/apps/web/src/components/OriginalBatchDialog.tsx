import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { resourceAutomation } from '../api/resource-automation';
import { useOriginalBatch } from '../hooks/useOriginalBatch';
import type { PublisherState } from '../hooks/usePublisher';
import { AutomationBatchDialog } from './AutomationBatchDialog';
import { ConfirmationDialog } from './ui';

export function OriginalBatchDialog({
  jobId,
  snapshot,
  state,
  close,
  openJob,
}: {
  jobId: string;
  snapshot: PublisherSnapshot;
  state: PublisherState;
  close: () => void;
  openJob?: (id: string) => void;
}) {
  const job = snapshot.jobs.find((j) => j.id === jobId);
  const original = useOriginalBatch(job, snapshot.automation?.batch, state.busy);
  const batch = original.batch;
  if (!batch || !snapshot.automation)
    return (
      <ConfirmationDialog title="查看原批次" busy={false} cancel={close} cancelLabel="返回">
        <p role="status">{original.error || (job ? '正在读取原批次…' : '此任务已移除。')}</p>
      </ConfirmationDialog>
    );
  return (
    <AutomationBatchDialog
      key={batch.id}
      automation={{ ...snapshot.automation, batch }}
      jobs={snapshot.jobs}
      initialJob={jobId}
      openJob={openJob}
      state={state}
      busy={state.busy}
      executionBusy={!!state.readError || !!state.backgroundWork?.tasks}
      error={state.error}
      retrySupported={snapshot.workspace_features.includes('automation_retry_v1')}
      endedRetrySupported={snapshot.workspace_features.includes('automation_ended_retry_v1')}
      close={close}
      execute={async (command) => {
        const result = await state.perform(
          () => resourceAutomation(command),
          undefined,
          snapshot.account.session_scope ?? undefined,
        );
        original.refresh();
        return result.ok;
      }}
    />
  );
}
