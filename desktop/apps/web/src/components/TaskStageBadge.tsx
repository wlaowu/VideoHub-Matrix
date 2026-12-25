import type { JobView } from '../../../../contracts/publisher';
import { classifyTaskBucket, taskBuckets } from '../domain/task-presentation';
import { StatusLabel } from './ui';

export function TaskStageBadge({ job }: { job: JobView }) {
  const stage = classifyTaskBucket(job);
  return (
    <StatusLabel
      tone={
        stage === 'attention'
          ? 'warning'
          : stage === 'done' || stage === 'publishable'
            ? 'success'
            : 'neutral'
      }
      pending={stage === 'active'}
    >
      {taskBuckets[stage]}
    </StatusLabel>
  );
}
