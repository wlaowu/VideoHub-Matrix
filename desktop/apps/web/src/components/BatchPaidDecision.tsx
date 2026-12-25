import { useRef, useState } from 'react';
import type { JobView } from '../../../../contracts/publisher';
import type { AutomationBatch } from '../../../../contracts/resource-automation';
import type { PaidRequest } from '../../../../contracts/publication-copy';
import { publicationCopy } from '../api/publication-copy';
import { useTaskPaidStatus } from '../hooks/useTaskPaidStatus';
import type { PublisherState } from '../hooks/usePublisher';
import { TaskPaidRequests } from './TaskPaidRequests';
import { Button, ConfirmationDialog } from './ui';

export function BatchPaidDecision({
  batch,
  member,
  job,
  state,
  close,
}: {
  batch: AutomationBatch;
  member: AutomationBatch['members'][number];
  job: JobView;
  state: PublisherState;
  close: () => void;
}) {
  const [revision] = useState(batch.revision);
  const [error, setError] = useState('');
  const submitted = useRef(false);
  const paid = useTaskPaidStatus(job, true, state.busy, false);
  const stale = batch.revision !== revision;
  const resolve = async (request: PaidRequest, retry: boolean) => {
    if (
      submitted.current ||
      stale ||
      state.busy ||
      paid.error ||
      (retry && request.image_fetch_state === 'unavailable')
    )
      return;
    submitted.current = true;
    const result = await state.perform(
      () =>
        publicationCopy({
          kind: 'batch_resolve_paid',
          batch: batch.id,
          revision,
          member: member.id,
          job: job.id,
          target: request.target,
          key: request.key,
          retry,
        }),
      setError,
      state.snapshot?.account.session_scope ?? undefined,
    );
    if (result.ok) close();
    else {
      submitted.current = false;
      paid.refresh();
    }
  };
  return (
    <ConfirmationDialog
      title="核对本批付费请求"
      busy={state.busy}
      cancel={close}
      cancelLabel="返回本批"
    >
      <p>{job.title || job.name}</p>
      <TaskPaidRequests
        requests={paid.requests}
        reason={job.message}
        disabled={state.busy || stale || !!paid.error}
        allowCoverRetry={job.material_mode !== 'reuse_source'}
        abandonLabel="放弃本次生成"
        resolve={resolve}
      />
      {!paid.loaded && !paid.error && <p role="status">正在读取原请求…</p>}
      {paid.loaded && !paid.requests.length && !paid.error && <p>此任务没有待裁决的付费请求。</p>}
      {stale && <p role="alert">批次已变更，请返回本批重新核对。</p>}
      {(error || paid.error) && <p role="alert">{error || paid.error}</p>}
      {paid.error && (
        <Button disabled={state.busy} onClick={paid.refresh}>
          重新读取
        </Button>
      )}
    </ConfirmationDialog>
  );
}
