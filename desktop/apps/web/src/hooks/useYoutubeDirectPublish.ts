import { useEffect, useRef, useState } from 'react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import type { Theater } from '../../../../contracts/resource-library';
import { resourceAutomation } from '../api/resource-automation';
import { publishManualTasks } from '../api/task-workspace';
import { activeBoundChannel, selectedTheater } from '../domain/channel-binding';
import type { PublisherState } from './usePublisher';

type PublishAttempt = {
  request?: string;
  jobId?: string;
  queued?: boolean;
  error?: string;
};

export function useYoutubeDirectPublish(
  snapshot: PublisherSnapshot | undefined,
  state: PublisherState | undefined,
  theater: Theater,
) {
  const scope = snapshot?.account.session_scope ?? '';
  const prefix = scope + ':' + theater + ':';
  const activeOwner = useRef(prefix);
  activeOwner.current = prefix;
  const [records, setRecords] = useState<Record<string, PublishAttempt>>({});
  const [startingKey, setStartingKey] = useState<string | null>(null);
  const running = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const enabled = snapshot?.account.workspace_provider === 'youtube';
  const channel = activeBoundChannel(snapshot?.settings);
  const setup = !channel ? 'binding' : !selectedTheater(snapshot?.settings) ? 'theater' : null;

  const activeJobId = (id: string | null | undefined) =>
    id && snapshot?.jobs.some((job) => job.id === id && !job.archived) ? id : undefined;
  const attempts = Object.fromEntries(
    Object.entries(records)
      .filter(
        ([key, attempt]) =>
          key.startsWith(prefix) && (!attempt.jobId || activeJobId(attempt.jobId)),
      )
      .map(([key, attempt]) => [key.slice(prefix.length), attempt]),
  );
  const startingId = startingKey?.startsWith(prefix) ? startingKey.slice(prefix.length) : null;

  function ownsAttempt() {
    return mounted.current && activeOwner.current === prefix;
  }

  function update(id: string, patch: PublishAttempt) {
    if (ownsAttempt()) {
      const key = prefix + id;
      setRecords((previous) => ({ ...previous, [key]: { ...previous[key], ...patch } }));
    }
  }

  async function start(id: string, associatedId?: string) {
    if (!enabled || !snapshot || !state || state.busy || running.current || attempts[id]?.queued)
      return;
    if (setup || !channel) {
      update(id, {
        error: setup === 'binding' ? '请先绑定 YouTube 频道' : '请先到「发布频道」设置内容剧场',
      });
      return;
    }
    let jobId = activeJobId(associatedId) || attempts[id]?.jobId;
    const request = attempts[id]?.request ?? crypto.randomUUID();
    running.current = true;
    setStartingKey(prefix + id);
    update(id, { request, jobId, queued: false, error: undefined });
    try {
      const result = await state.perform(
        async () => {
          if (!jobId) {
            const added = await resourceAutomation({
              kind: 'direct_publish',
              theater,
              request,
              scope,
              resource: id,
              account: channel.account_id,
              channel: channel.id,
            });
            jobId = added.job_id ?? '';
            if (!jobId) throw { code: 'job_missing', message: '任务未能建立，请重试。' };
          } else {
            // A linked task needs the usual checkpoint and paid-receipt checks.
            await publishManualTasks([jobId], scope);
          }
          update(id, { jobId });
          return jobId;
        },
        (error) => update(id, { error }),
        scope,
        { allowNavigation: true },
      );
      if (result.ok) update(id, { queued: true });
    } finally {
      running.current = false;
      if (mounted.current) setStartingKey(null);
    }
  }

  return { activeJobId, attempts, startingId, setup, start };
}
