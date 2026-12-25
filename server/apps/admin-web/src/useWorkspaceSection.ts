import { useState, useSyncExternalStore } from 'react';
import { getAdminLocation, patchAdminQuery, subscribeAdminLocation } from './admin-navigation';

export function sectionKey(label: string) {
  let hash = 2166136261;
  for (const character of label) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return 'ui.' + (hash >>> 0).toString(36);
}
export function useWorkspaceSection<T extends string>(
  label: string,
  initial: T,
  allowed: readonly T[],
  persist = true,
) {
  const href = useSyncExternalStore(subscribeAdminLocation, getAdminLocation);
  const [local, setLocal] = useState(initial);
  const key = sectionKey(label);
  const current = new URL(href, location.origin).searchParams.get(key);
  const value = persist
    ? current && allowed.includes(current as T)
      ? (current as T)
      : initial
    : local;
  const setValue = (next: string) => {
    if (!allowed.includes(next as T)) return;
    if (persist) patchAdminQuery({ [key]: next === initial ? null : next });
    else setLocal(next as T);
  };
  return [value, setValue] as const;
}
