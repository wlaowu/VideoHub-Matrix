import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../apps/web/src/components/ui';
import { useTaskPaidStatus } from '../../apps/web/src/hooks/useTaskPaidStatus';
import { previewJob } from './fixtures';

// Keep the same component mounted across jobs to exercise the hook's identity boundary.
function PaidStatusFixture() {
  const [id, setId] = useState('first');
  const status = useTaskPaidStatus(previewJob(id, id), true, false, false);
  return (
    <section aria-label="请求状态测试">
      <Button onClick={status.refresh}>读取状态</Button>
      <Button onClick={() => setId('second')}>切换任务</Button>
      <output>
        {JSON.stringify({
          id,
          keys: status.requests.map((r) => r.key),
          poster: status.poster ?? null,
          error: status.error,
        })}
      </output>
    </section>
  );
}
export function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  createRoot(host).render(<PaidStatusFixture />);
}
