import { useEffect, useState } from 'react';
import type { JobView } from '../../../../contracts/publisher';
import type { PaidRequest } from '../../../../contracts/publication-copy';
import { publicationCopy } from '../api/publication-copy';
import { publisherError } from '../api/publisher';

export function useTaskPaidStatus(job: JobView, enabled: boolean, busy: boolean, blocked: boolean) {
  const [status, setStatus] = useState<{
    jobId: string;
    requests: PaidRequest[];
    poster?: boolean;
    coverRecovery?: boolean;
    error: string;
  }>();
  const [revision, setRevision] = useState(0);
  const requests = JSON.stringify(job.ai_requests);
  useEffect(() => {
    if (!enabled || busy) return;
    let current = true;
    void publicationCopy({ kind: 'paid_status', job: job.id }).then(
      (reply) => {
        if (!current) return;
        setStatus({
          jobId: job.id,
          requests: reply.paid_requests ?? [],
          poster: reply.source_poster_available,
          coverRecovery: reply.cover_recovery_available,
          error: '',
        });
      },
      (cause) => {
        if (!current) return;
        setStatus((previous) => ({
          jobId: job.id,
          requests: previous?.jobId === job.id ? previous.requests : [],
          poster: previous?.jobId === job.id ? previous.poster : undefined,
          error: publisherError(cause),
        }));
      },
    );
    return () => {
      current = false;
    };
  }, [
    enabled,
    busy,
    blocked,
    revision,
    job.id,
    job.state,
    job.stage,
    job.error_code,
    job.reference_path,
    job.publication?.draft_id,
    job.publication?.revision,
    requests,
  ]);
  const current = enabled && status?.jobId === job.id ? status : undefined;
  return {
    loaded: current !== undefined,
    requests: current?.requests ?? [],
    poster: current?.poster,
    coverRecovery: current?.coverRecovery === true && current.error === '',
    error: current?.error ?? '',
    refresh: () => setRevision((value) => value + 1),
  };
}
