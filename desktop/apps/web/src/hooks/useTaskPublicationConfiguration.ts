import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublicationSettings } from '../../../../contracts/publication-copy';
import { publicationCopy } from '../api/publication-copy';
import { publisherError } from '../api/publisher';

export function useTaskPublicationConfiguration(identity: string, enabled: boolean) {
  const [value, setValue] = useState<{
    identity: string;
    settings: PublicationSettings | null;
    error: string;
  } | null>(null);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const request = ++generation.current;
    setValue(null);
    if (!enabled) return;
    void publicationCopy({ kind: 'read' })
      .then((reply) => {
        if (request === generation.current)
          setValue({ identity, settings: reply.settings, error: '' });
      })
      .catch((cause: unknown) => {
        if (request === generation.current)
          setValue({ identity, settings: null, error: publisherError(cause) });
      });
    return () => {
      generation.current++;
    };
  }, [identity, enabled, reload]);
  const refresh = useCallback(() => setReload((current) => current + 1), []);
  const accept = (settings: PublicationSettings) => {
    generation.current++;
    setValue({ identity, settings, error: '' });
  };
  const current = enabled && value?.identity === identity ? value : null;
  return {
    settings: current?.settings ?? null,
    error: current?.error ?? '',
    loading: enabled && !current,
    refresh,
    accept,
  };
}

export type TaskPublicationConfiguration = ReturnType<typeof useTaskPublicationConfiguration>;
