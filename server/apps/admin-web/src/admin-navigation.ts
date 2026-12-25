const marker = '__videobuddyNavigation';
type Draft = { label: string; dirty: boolean; pending: boolean };
type Entry = { href: string; index: number; state: Record<string, unknown> };
type Prompt = (request: { message: string; locked: boolean }) => Promise<boolean>;
const drafts = new Map<symbol, Draft>();
const listeners = new Set<() => void>();
let committed: Entry | null = null;
let prompt: Prompt | null = null;
let asking: Promise<boolean> | null = null;
let traversal: {
  phase: 'restoring' | 'confirming' | 'replaying';
  target: Entry;
  delta: number;
} | null = null;
const currentHref = () => location.pathname + location.search + location.hash;
function entry(): Entry {
  const state = history.state && typeof history.state === 'object' ? history.state : {};
  return {
    href: currentHref(),
    index: Number.isInteger(state[marker]) ? state[marker] : (committed?.index ?? 0),
    state,
  };
}
function publish(next = entry()) {
  committed = next;
  for (const listener of listeners) listener();
}
export const getAdminLocation = () => committed?.href ?? currentHref();
export function subscribeAdminLocation(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function businessQuery(search: string) {
  return new URLSearchParams(
    [...new URLSearchParams(search)].filter(([key]) => !key.startsWith('ui.') && key !== 'preview'),
  );
}
function sameWorkspace(from: string, to: string) {
  const left = new URL(from, location.origin),
    right = new URL(to, location.origin);
  return (
    left.pathname === right.pathname &&
    businessQuery(left.search).toString() === businessQuery(right.search).toString()
  );
}
export function registerAdminDraft(id: symbol, draft: Draft) {
  if (draft.dirty || draft.pending) drafts.set(id, draft);
  else drafts.delete(id);
  return () => {
    drafts.delete(id);
  };
}
export function confirmAdminLeave(id?: symbol): Promise<boolean> {
  const active = id
    ? [drafts.get(id)].filter((value): value is Draft => Boolean(value))
    : [...drafts.values()];
  if (!active.length) return Promise.resolve(true);
  if (asking || !prompt) return Promise.resolve(false);
  const locked = active.some((draft) => draft.pending);
  const names = [...new Set(active.map((draft) => draft.label))].join('、');
  asking = prompt({
    locked,
    message: locked
      ? `${names}正在提交或等待结果核对，请完成核对后再离开。`
      : `${names}有未保存修改，离开后将丢弃这些修改。`,
  })
    .then((result) => !locked && result)
    .finally(() => {
      asking = null;
    });
  return asking;
}
export function replaceAdminUrl(href: string) {
  const current = entry();
  history.replaceState({ ...current.state, [marker]: current.index }, '', href);
  publish();
}
export function patchAdminQuery(patch: Record<string, string | null>) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  void navigateAdmin(url.href);
}

export function theaterHref(href: string, current: string) {
  if (!href.startsWith('/admin/resource-library')) return href;
  const from = new URL(current, location.origin);
  const url = new URL(href, location.origin);
  if (
    from.pathname.startsWith('/admin/resource-library') &&
    !url.searchParams.has('theater') &&
    from.searchParams.get('theater') === 'en'
  )
    url.searchParams.set('theater', 'en');
  return url.pathname + url.search + url.hash;
}
/** One history entry point for authenticated management pages, including portal links. */
export async function navigateAdmin(href: string) {
  const dest = new URL(href, location.href);
  const url =
    dest.origin === location.origin
      ? new URL(
          theaterHref(dest.pathname + dest.search + dest.hash, currentHref()),
          location.origin,
        )
      : dest;
  if (!isWorkspaceUrl(url) || traversal || asking) return;
  const next = url.pathname + url.search + url.hash;
  const from = currentHref();
  if (next === from) return;
  if (!sameWorkspace(from, next) && !(await confirmAdminLeave())) return;
  if (currentHref() !== from) return;
  history.pushState({ [marker]: entry().index + 1 }, '', next);
  publish();
}
function pop() {
  const target = entry();
  if (!committed) {
    publish(target);
    return;
  }
  if (traversal) {
    const movement = traversal;
    if (movement.phase === 'restoring' && target.href === committed.href) {
      movement.phase = 'confirming';
      void confirmAdminLeave().then((allowed) => {
        if (traversal !== movement) return;
        if (allowed) {
          movement.phase = 'replaying';
          history.go(-movement.delta);
        } else traversal = null;
      });
    } else if (movement.phase === 'replaying' && target.href === movement.target.href) {
      traversal = null;
      publish(target);
    } else {
      const delta = committed.index - target.index;
      if (delta) history.go(delta);
      else history.replaceState(committed.state, '', committed.href);
    }
    return;
  }
  if (!drafts.size || sameWorkspace(committed.href, target.href)) {
    publish(target);
    return;
  }
  const delta = committed.index - target.index;
  if (delta) {
    traversal = { phase: 'restoring', target, delta };
    history.go(delta);
  } else {
    history.replaceState(committed.state, '', committed.href);
    void confirmAdminLeave().then((allowed) => {
      if (allowed) {
        history.replaceState(target.state, '', target.href);
        publish(target);
      }
    });
  }
}
export function startAdminNavigation(ask: Prompt) {
  prompt = ask;
  const initial = entry();
  history.replaceState({ ...initial.state, [marker]: initial.index }, '', initial.href);
  publish();
  const unload = (event: BeforeUnloadEvent) => {
    if (drafts.size) {
      event.preventDefault();
      event.returnValue = '';
    }
  };
  window.addEventListener('popstate', pop);
  window.addEventListener('beforeunload', unload);
  return () => {
    window.removeEventListener('popstate', pop);
    window.removeEventListener('beforeunload', unload);
    prompt = null;
    traversal = null;
  };
}

function isWorkspaceUrl(url: URL) {
  const route = url.pathname;
  return url.origin === location.origin && (route === '/admin' || route.startsWith('/admin/'));
}

export function handleAdminLinkClick(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (
    !(link instanceof HTMLAnchorElement) ||
    link.hasAttribute('download') ||
    link.hasAttribute('data-native-navigation') ||
    (link.target && link.target.toLowerCase() !== '_self') ||
    link.relList.contains('external')
  )
    return;
  const url = new URL(link.href);
  if (!isWorkspaceUrl(url)) return;
  // Keep in-page anchors and the skip link under the browser's normal focus behavior.
  if (url.hash && url.pathname === location.pathname && url.search === location.search) return;
  event.preventDefault();
  navigateAdmin(url.href);
}
