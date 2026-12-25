import { useEffect, useRef, useState } from 'react';
import { isReadAccessDenied } from './read-query-state';
import {
  resourceQueryCache,
  resourceMetadata,
  type ResourceQueryOptions,
} from './resource-query-cache';

type QueryResult<T> = {
  key: string;
  data: T | null;
  error: string;
  loading: boolean;
  loaded: boolean;
};
export function useResourceQuery<T>(
  load: (signal: AbortSignal) => Promise<T>,
  key: string,
  revision: number | string = 0,
  { enabled = true, cache }: { enabled?: boolean; cache?: ResourceQueryOptions } = {},
) {
  key = cache ? cache.scope + ':' + key : key;
  const cacheOptions = useRef(cache);
  cacheOptions.current = cache;
  const previousRead = useRef<{ key: string; revision: number | string; retry: number } | null>(
    null,
  );
  const settledRead = useRef<{ key: string; revision: number | string } | null>(null);
  const loader = useRef(load);
  loader.current = load;
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<QueryResult<T>>({
    key,
    data: null,
    error: '',
    loading: enabled,
    loaded: false,
  });
  useEffect(() => {
    const controller = new AbortController();
    if (!enabled) {
      setResult({ key, data: null, error: '', loading: false, loaded: false });
      return () => controller.abort();
    }
    setResult((previous) => ({
      key,
      data: previous.key === key ? previous.data : null,
      loaded: previous.key === key && previous.loaded,
      error: '',
      loading: true,
    }));
    const options = cacheOptions.current;
    const previous = previousRead.current;
    const force = Boolean(
      previous &&
      previous.key === key &&
      (previous.revision !== revision || previous.retry !== retry),
    );
    previousRead.current = { key, revision, retry };
    const cached = options
      ? resourceQueryCache.acquire(
          options.scope,
          options.version + ':' + key,
          async (signal) => {
            const data = await loader.current(signal);
            const actual = data && typeof data === 'object' ? resourceMetadata(data) : undefined;
            if (actual && !options.scope.endsWith(':' + actual.namespace))
              throw new Error('资源库环境已变化，请刷新。');
            return data;
          },
          {
            force,
            validUntil: options.validUntil,
            deadline: (value) => {
              const actual =
                value && typeof value === 'object' ? resourceMetadata(value) : undefined;
              return actual
                ? actual.receivedAt + Math.max(0, actual.validUntil - actual.serverTime)
                : 0;
            },
            admit: (value) => {
              const actual =
                value && typeof value === 'object' ? resourceMetadata(value) : undefined;
              return actual?.versions === options.version;
            },
          },
        )
      : null;
    if (cached?.data) setResult({ key, data: cached.data, loaded: true, error: '', loading: true });
    // Promise.resolve also routes synchronous loader failures through the same terminal state.
    const run = loader.current;
    void Promise.resolve()
      .then(() => (cached ? cached.promise : run(controller.signal)))
      .then((data) => {
        if (!controller.signal.aborted) {
          settledRead.current = { key, revision };
          setResult({ key, data, loaded: true, error: '', loading: false });
        }
      })
      .catch((error: unknown) => {
        if (isReadAccessDenied(error)) resourceQueryCache.clear();
        if (!controller.signal.aborted)
          setResult((previous) => ({
            key,
            data: previous.key === key && !isReadAccessDenied(error) ? previous.data : null,
            loaded: previous.key === key && !isReadAccessDenied(error) && previous.loaded,
            error: error instanceof Error ? error.message : '数据查询失败，请重试。',
            loading: false,
          }));
      });
    return () => {
      controller.abort();
      cached?.release();
    };
  }, [key, revision, retry, enabled]);
  const current = !enabled
    ? { key, data: null, error: '', loading: false, loaded: false }
    : result.key === key
      ? result
      : { key, data: null, error: '', loading: true, loaded: false };
  return {
    ...current,
    settledRevision: settledRead.current?.key === key ? settledRead.current.revision : null,
    initialLoading: current.loading && !current.loaded,
    refreshing: current.loading && current.loaded,
    refresh: () => setRetry((value) => value + 1),
  };
}
