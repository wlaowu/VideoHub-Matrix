import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';

import type { TaskBucket } from '../domain/task-presentation';

type View = {
  selected: string | null;
  selection: Set<string>;
  search: string;
  filter: TaskBucket;
  channel: string;
  sort: 'newest' | 'oldest' | 'title' | 'active';
  page: number;
  scroll: number;
};
const empty = (): View => ({
  selected: null,
  selection: new Set(),
  search: '',
  filter: 'all',
  channel: '',
  sort: 'newest',
  page: 1,
  scroll: 0,
});

export function useWorkspaceView(snapshot: PublisherSnapshot | null) {
  const profile = snapshot?.account.profile_key ?? null;
  const [saved, setSaved] = useState<{ profile: string | null; view: View }>(() => ({
    profile,
    view: empty(),
  }));
  const identity = useRef(profile);
  identity.current = profile;
  const ids = new Set(snapshot?.jobs.map((job) => job.id));
  const available = useRef(ids);
  available.current = ids;
  const normalize = useCallback(
    (view: View): View => ({
      ...view,
      selected: view.selected && available.current.has(view.selected) ? view.selected : null,
      selection: new Set([...view.selection].filter((id) => available.current.has(id))),
    }),
    [],
  );
  useEffect(() => {
    setSaved((current) => {
      if (current.profile !== profile) return { profile, view: empty() };
      const next = normalize(current.view);
      return next.selected === current.view.selected &&
        next.selection.size === current.view.selection.size
        ? current
        : { profile, view: next };
    });
  }, [profile, snapshot?.jobs, normalize]);
  const change = useCallback(
    <K extends keyof View>(key: K, update: SetStateAction<View[K]>) => {
      setSaved((current) => {
        // A late result from an unmounted account page cannot restore its selection.
        if (identity.current !== profile) return current;
        const view = normalize(current.profile === profile ? current.view : empty());
        const value = typeof update === 'function' ? update(view[key]) : update;
        return { profile, view: { ...view, [key]: value } };
      });
    },
    [profile, normalize],
  );
  const view = normalize(saved.profile === profile ? saved.view : empty());
  return {
    ...view,
    setSelected: (value: SetStateAction<View['selected']>) => change('selected', value),
    setSelection: (value: SetStateAction<View['selection']>) => change('selection', value),
    setSearch: (value: string) => change('search', value),
    setFilter: (value: View['filter']) => change('filter', value),
    setChannel: (value: string) => change('channel', value),
    setSort: (value: View['sort']) => change('sort', value),
    setPage: (value: number) => change('page', value),
    setScroll: (value: number) => change('scroll', value),
  };
}
export type WorkspaceView = ReturnType<typeof useWorkspaceView>;
