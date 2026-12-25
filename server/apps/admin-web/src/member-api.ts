import { useEffect, useState, useSyncExternalStore } from 'react';
import { getAdminLocation, navigateAdmin, subscribeAdminLocation } from './admin-navigation';
import { adminRequest } from './api';

export type NavigateFn = (href: string) => void | Promise<void>;

export interface QueryState<T> {
  path?: string;
  version?: number;
  data?: T;
  error?: string;
  loading: boolean;
}

export const api = <T = any>(
  path: string,
  { data, signal }: { data?: unknown; signal?: AbortSignal } = {},
): Promise<T> => adminRequest(path, data, signal) as Promise<T>;

export function useQuery<T = any>(path: string, version = 0): QueryState<T> {
  const [state, setState] = useState<QueryState<T>>({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState((previous) => ({
      path,
      version,
      data: previous.path === path ? previous.data : undefined,
      loading: true,
    }));
    api<T>(path, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setState({ path, version, data, loading: false });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error);
          setState((previous) => ({ ...previous, error: message, loading: false }));
        }
      },
    );
    return () => controller.abort();
  }, [path, version]);
  return state.path === path ? state : { loading: true };
}

export function useLocation(): [URL, typeof navigateAdmin] {
  const location = useSyncExternalStore(subscribeAdminLocation, getAdminLocation);
  return [new URL(location, window.location.origin), navigateAdmin];
}
