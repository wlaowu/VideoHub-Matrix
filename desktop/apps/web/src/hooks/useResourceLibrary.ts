import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Theater,
  ResourceQuery,
  ResourceResult,
} from '../../../../contracts/resource-library';
import {
  createResourceReader,
  resourceFailure,
  type ResourceReader,
} from '../api/resource-library';

const directCatalogRecheckMs = 60_000;

export function useResourceReader(
  scope: string,
  generation = 0,
  youtube = false,
  theater: Theater = 'zh',
) {
  const reader = useMemo(
    () => createResourceReader(scope, youtube, theater),
    [scope, generation, youtube, theater],
  );
  useEffect(() => () => reader.close(), [reader]);
  return reader;
}
export function useResourceQuery(
  reader: ResourceReader,
  query: ResourceQuery | null,
  revision = 0,
  onDenied?: (message: string) => void,
  cache?: { active: boolean; detailId?: string },
) {
  const key = JSON.stringify(query);
  const [expiryRevision, setExpiryRevision] = useState(0);
  const [poll, setPoll] = useState(0);
  const active = cache?.active;
  const networkActive = useRef(active);
  networkActive.current = active;
  const wasActive = useRef(active);
  const suspended = !reader.direct && active === false;
  const directCatalog =
    reader.direct &&
    active &&
    (query?.kind === 'discovery' || (query?.kind === 'videos' && !query.filters.videoId));
  const intent = useRef({ reader, key, revision, poll, detailId: cache?.detailId });
  const expiryRetry = useRef({ reader, key, revision, used: false });
  const [state, setState] = useState<{
    reader: ResourceReader;
    key: string;
    revision: number;
    data: ResourceResult | null;
    busy: boolean;
    error: ReturnType<typeof resourceFailure> | null;
    expired: boolean;
    deadline?: number;
    revalidateAt?: number;
  }>({
    reader,
    key,
    revision,
    data: null,
    busy: query?.kind === 'summary',
    error: null,
    expired: false,
  });
  useEffect(() => {
    if (!query) {
      // A suspended query has no reusable protected snapshot. Returning to the
      // same filters must still read again, including after its timer was freed.
      setState({ reader, key, revision, data: null, busy: false, error: null, expired: false });
      return;
    }
    if (suspended) {
      if (query.kind !== 'summary') return;
      // Suspending network work must not suspend the server's visibility deadline.
      setState((previous) => ({ ...previous, busy: false }));
      if (state.reader !== reader || state.key !== key || state.deadline === undefined) return;
      const deadline = window.setTimeout(
        () => {
          setState((previous) =>
            previous.reader === reader &&
            previous.key === key &&
            previous.deadline === state.deadline
              ? { ...previous, data: null, busy: false, expired: true, deadline: undefined }
              : previous,
          );
        },
        Math.max(0, state.deadline - performance.now()),
      );
      return () => window.clearTimeout(deadline);
    }
    if (
      expiryRetry.current.reader !== reader ||
      expiryRetry.current.key !== key ||
      expiryRetry.current.revision !== revision
    )
      expiryRetry.current = { reader, key, revision, used: false };
    let live = true;
    let accept = true;
    let settled = false;
    let timer: number | undefined;
    setState((previous) => {
      const same = previous.reader === reader && previous.key === key;
      const expiredSnapshot =
        (query.kind === 'summary' || reader.direct) &&
        previous.deadline !== undefined &&
        previous.deadline <= performance.now();
      return {
        reader,
        key,
        revision,
        data: same && !expiredSnapshot ? previous.data : null,
        busy: true,
        error: null,
        expired: same && (previous.expired || expiredSnapshot),
        deadline: same && !expiredSnapshot ? previous.deadline : undefined,
        revalidateAt: same ? previous.revalidateAt : undefined,
      };
    });
    const action =
      intent.current.reader === reader &&
      intent.current.key === key &&
      intent.current.revision !== revision
        ? 'reload'
        : intent.current.poll !== poll || intent.current.detailId !== cache?.detailId
          ? 'check'
          : 'load';
    intent.current = { reader, key, revision, poll, detailId: cache?.detailId };
    const request = reader.read(query, cache ? { action, detailId: cache.detailId } : undefined);
    const revalidate = () => {
      if (!live || (reader.direct && networkActive.current === false)) return;
      if (query.kind === 'summary' && !navigator.onLine) {
        setState((previous) => ({
          ...previous,
          busy: false,
          error: resourceFailure({ code: 'resource_network' }),
        }));
        return;
      }
      setExpiryRevision((value) => value + 1);
    };
    const schedule = (deadline: number, revalidateAt: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => {
          if (!live) return;
          if (query.kind === 'summary' && networkActive.current === false) {
            setState((previous) => ({
              ...previous,
              data: null,
              busy: false,
              expired: true,
              deadline: undefined,
            }));
            return;
          }
          const renewingSummary = query.kind === 'summary' && !settled;
          const readingSummary =
            query.kind === 'summary' &&
            navigator.onLine &&
            (!reader.direct || networkActive.current !== false);
          if (query.kind !== 'summary') {
            accept = false;
            request.release();
          }
          setState({
            reader,
            key,
            revision,
            data: null,
            busy: renewingSummary || readingSummary,
            error:
              renewingSummary || readingSummary
                ? null
                : resourceFailure({ code: 'resource_expired' }),
            expired: true,
            revalidateAt,
          });
          // Clear expired numbers, while allowing the already-running renewal
          // to finish. Its newer snapshot has an independently validated lease.
          if (renewingSummary) return;
          // Receipt time plus the full server delta is an upper bound on expiry.
          // Clear conservatively first, then revalidate once the server must have
          // crossed that deadline, without using the Windows wall clock.
          timer = window.setTimeout(revalidate, Math.max(0, revalidateAt - performance.now()));
        },
        Math.max(0, deadline - performance.now()),
      );
    };
    // Refresh failures may retain content, but can never renew its original deadline.
    if (
      state.reader === reader &&
      state.key === key &&
      state.deadline !== undefined &&
      state.data &&
      !(
        (state.data.kind === 'videos' || state.data.kind === 'discovery') &&
        state.data.data.cache?.supported
      )
    )
      schedule(state.deadline, state.revalidateAt ?? state.deadline);
    void request.promise.then(
      (data) => {
        settled = true;
        if (!live || !accept) return;
        expiryRetry.current.used = false;
        window.clearTimeout(timer);
        const deadline =
          data.kind === 'summary'
            ? performance.now() + data.data.validForMs
            : (data.kind === 'videos' || data.kind === 'discovery') &&
                (data.data.items.length || data.data.cache?.supported)
              ? performance.now() + data.data.validForMs
              : undefined;
        const revalidateAt =
          data.kind === 'summary'
            ? performance.now() + Date.parse(data.data.validUntil) - Date.parse(data.data.asOf)
            : (data.kind === 'videos' || data.kind === 'discovery') &&
                (data.data.items.length || data.data.cache?.supported)
              ? performance.now() +
                Date.parse(data.data.validUntil) -
                Date.parse(data.data.serverTime)
              : undefined;
        setState({
          reader,
          key,
          revision,
          data,
          busy: false,
          error: null,
          expired: false,
          deadline,
          revalidateAt,
        });
        if (
          deadline !== undefined &&
          revalidateAt !== undefined &&
          !((data.kind === 'videos' || data.kind === 'discovery') && data.data.cache?.supported)
        )
          schedule(deadline, revalidateAt);
      },
      (cause: unknown) => {
        settled = true;
        if (!live || !accept) return;
        const error = resourceFailure(cause);
        if (
          error.denied ||
          ['resource_not_found', 'resource_expired', 'resource_summary_unsupported'].includes(
            error.code,
          )
        )
          window.clearTimeout(timer);
        if (error.denied) onDenied?.(error.message);
        setState((previous) => ({
          reader,
          key,
          revision,
          data:
            error.denied ||
            ['resource_not_found', 'resource_expired', 'resource_summary_unsupported'].includes(
              error.code,
            ) ||
            ((previous.data?.kind === 'videos' || previous.data?.kind === 'discovery') &&
              previous.data.data.cache?.supported &&
              // A failed refresh cannot renew the last successful visibility lease.
              (![
                'resource_busy',
                'resource_cancelled',
                'resource_network',
                'resource_timeout',
                'resource_rate_limited',
              ].includes(error.code) ||
                previous.deadline === undefined ||
                previous.deadline <= performance.now()))
              ? null
              : previous.data,
          busy: false,
          error,
          expired: error.code === 'resource_expired' || previous.expired,
          deadline: error.code === 'resource_summary_unsupported' ? undefined : previous.deadline,
          revalidateAt:
            error.code === 'resource_summary_unsupported' ? undefined : previous.revalidateAt,
        }));
        // A response can itself expire in flight after a deadline revalidation.
        // Permit one fresh authoritative read, bounded by this query generation.
        if (error.code === 'resource_expired' && !expiryRetry.current.used) {
          expiryRetry.current.used = true;
          timer = window.setTimeout(
            revalidate,
            Math.max(0, (state.revalidateAt ?? 0) - performance.now()),
          );
        }
      },
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
      request.release();
    };
    // key captures the complete, validated query rather than an unstable object reference.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reader, key, revision, expiryRevision, poll, suspended, cache?.detailId]);
  useEffect(() => {
    const resumed = wasActive.current === false && active === true;
    wasActive.current = active;
    // Focus and visibility events share one foreground transition. An in-flight
    // read already checks current data, including an initial load from before blur.
    if (reader.direct && resumed && query && !state.busy && navigator.onLine)
      setPoll((value) => value + 1);
  }, [reader.direct, active, key, state.busy]);
  useEffect(() => {
    if (!directCatalog || state.busy || state.reader !== reader || state.key !== key) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) setPoll((value) => value + 1);
    }, directCatalogRecheckMs);
    return () => window.clearInterval(timer);
  }, [directCatalog, reader, key, state.busy, state.reader, state.key]);
  useEffect(() => {
    if (
      state.data?.kind !== 'summary' ||
      state.reader !== reader ||
      state.key !== key ||
      state.deadline === undefined ||
      state.busy ||
      state.error ||
      !cache?.active
    )
      return;
    const remaining = state.deadline - performance.now();
    // Short leases can end at midnight or a resource expiry. Do not repeatedly
    // prefetch against that same boundary; use the existing bounded expiry read.
    if (remaining < 20000) return;
    const timer = window.setTimeout(() => {
      if (navigator.onLine) setPoll((value) => value + 1);
    }, remaining - 10000);
    return () => window.clearTimeout(timer);
  }, [state, reader, key, cache?.active]);
  useEffect(() => {
    const page =
      state.data?.kind === 'videos' || state.data?.kind === 'discovery' ? state.data.data : null;
    if (
      !page?.cache?.supported ||
      state.reader !== reader ||
      state.key !== key ||
      state.deadline === undefined
    )
      return;
    const deadline = window.setTimeout(
      () => {
        setState((previous) => ({
          ...previous,
          data: null,
          busy: false,
          expired: true,
          error: resourceFailure({ code: 'resource_expired' }),
        }));
        if (cache?.active) setExpiryRevision((value) => value + 1);
      },
      Math.max(0, state.deadline - performance.now()),
    );
    const timer =
      cache?.active && !state.busy && navigator.onLine
        ? window.setTimeout(
            () => setPoll((value) => value + 1),
            Math.max(1000, page.cache.checkAfterMs),
          )
        : undefined;
    return () => {
      window.clearTimeout(deadline);
      window.clearTimeout(timer);
    };
  }, [state, reader, key, cache?.active]);
  useEffect(() => {
    if (!cache) return;
    const resume = () => {
      if (cache.active && !(query?.kind === 'summary' && state.busy)) setPoll((value) => value + 1);
    };
    window.addEventListener('online', resume);
    return () => window.removeEventListener('online', resume);
  }, [cache?.active, query?.kind, state.busy]);
  if (
    query &&
    (query.kind === 'summary' || reader.direct) &&
    state.reader === reader &&
    state.key === key &&
    state.deadline !== undefined &&
    state.deadline <= performance.now()
  )
    return { ...state, data: null, expired: true };
  return query && state.reader === reader && state.key === key
    ? state
    : { data: null, busy: !!query, error: null, revision, expired: false };
}
