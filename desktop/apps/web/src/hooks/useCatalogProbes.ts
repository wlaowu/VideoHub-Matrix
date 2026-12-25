import { useEffect, useMemo, useState } from 'react';
import type { CatalogVideo, Theater } from '../../../../contracts/resource-library';
import type { CatalogProbe } from '../../../../contracts/source-network';
import { cancelResourceRequest, resourceFailure } from '../api/resource-library';
import { probeCatalogSource } from '../api/source-network';

export type CatalogProbePage = {
  scope: string;
  theater: Theater;
  view: string;
  refresh: boolean;
  items: CatalogVideo[];
  foreground: boolean;
  online: boolean;
  ready: boolean;
  loading: boolean;
  denied: (message: string) => void;
  invalidated: (id: string, reload: boolean, passive: boolean) => void;
};

type Results = ReadonlyMap<string, CatalogProbe | null>;
const empty: Results = new Map();

export function useCatalogProbes(
  {
    scope,
    theater,
    view,
    refresh,
    items,
    foreground,
    online,
    ready,
    loading,
    denied,
    invalidated,
  }: CatalogProbePage,
  authorized: boolean,
  occupied: boolean,
  proxy?: string,
) {
  // A -> B -> A is three visits. Renewing a still-visible page is the same visit.
  const available = authorized && online && ready && !occupied;
  const visit = useMemo(() => Symbol(), [scope, theater, view, proxy, available]);
  const [batch, setBatch] = useState<{ visit: symbol; results: Results; limited: boolean }>();
  const current = batch?.visit === visit ? batch : undefined;
  const results = current?.results ?? empty;
  const ids = available
    ? items
        .filter((item) => !/^\[(private|deleted) video\]$/i.test(item.title.trim()))
        .map((item) => item.id)
    : [];
  // Only a user action on this page can start origin requests.
  const waiting = current && ids.find((id) => !results.has(id));
  // Do not interrupt a read on every periodic lease renewal. An explicit refresh
  // has a new visit and must wait for its own rows before dispatch.
  const paused = !foreground || current?.limited;
  const id = paused ? undefined : waiting;

  useEffect(() => {
    if (!id) return;
    let live = true;
    let request: string | undefined;
    let timer: number;
    const finish = (report: CatalogProbe | null, limited = false) => {
      if (!live) return;
      request = undefined;
      setBatch({
        visit,
        results: new Map(results).set(id, report),
        limited: limited || report?.youtube === 'limited' || report?.source === 'rate_limited',
      });
    };
    const run = (retry: boolean) => {
      request = crypto.randomUUID();
      void probeCatalogSource(scope, theater, id, request, refresh).then(
        (report) => finish(report),
        (cause: unknown) => {
          if (!live) return;
          request = undefined;
          const failure = resourceFailure(cause);
          if (failure.denied) {
            denied(failure.message);
            return;
          }
          // The previous page may still hold the native slot. Only retry a
          // rejected admission, never an actual source response.
          if (failure.code === 'resource_busy' && !retry) {
            timer = window.setTimeout(() => run(true), 1000);
            return;
          }
          if (failure.code === 'resource_not_found') invalidated(id, false, true);
          finish(null, failure.code === 'resource_rate_limited');
        },
      );
    };
    timer = window.setTimeout(() => run(false), results.size ? 0 : 150);
    return () => {
      live = false;
      window.clearTimeout(timer);
      if (request) cancelResourceRequest(request);
    };
  }, [visit, id, scope, theater, refresh, results, denied, invalidated]);

  return {
    ids,
    results,
    active: id,
    limited: current?.limited && !!waiting,
    started: !!current,
    canStart: available && foreground && !loading && ids.length > 0,
    start: () => setBatch({ visit, results: empty, limited: false }),
    stop: () => setBatch(undefined),
  };
}
