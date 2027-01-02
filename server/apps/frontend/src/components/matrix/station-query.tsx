import { useEffect, useState, type ReactNode } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Pagination } from '@gitroom/frontend/components/matrix/ui';
import { collectionPath, loadSnapshot, refreshOptions, type Snapshot } from './collection-data';

export type SourcePage<T> = {
  version: 1;
  page: number;
  pageSize: number;
  total: number;
  items: T[];
};

export const sourceQuery = (key: unknown) =>
  typeof key === 'string' && (key === collectionPath || key.startsWith(collectionPath + '/'));

export function useSearch() {
  const [query, setQuery] = useState('');
  const [value, setValue] = useState('');
  const trimmed = query.trim();
  useEffect(() => {
    if (value === trimmed) return;
    const timer = setTimeout(() => setValue(trimmed), 260);
    return () => clearTimeout(timer);
  }, [trimmed, value]);
  return { query, setQuery, value, pending: trimmed !== value };
}

// Keep collection reads separate from the roster. A missing provider must
// never take approval, reassignment, or the workstation audit offline.
function useSource<T>(key: string | null, valid: (data: T) => boolean) {
  const request = useFetch();
  const { data, error, mutate, isValidating } = useSWR<T>(
    key,
    async (path: string) => {
      const response = await request(path, { method: 'GET', cache: 'no-store' });
      if (!response.ok) throw Error('无法读取采集数据');
      const result = await response.json();
      if (result?.version !== 1 || !valid(result)) throw Error('采集数据格式有误');
      return result;
    },
    refreshOptions,
  );
  return { data: error || !key ? undefined : data, error, mutate, isValidating };
}

export function useSourceInfo() {
  const request = useFetch();
  const result = useSWR<Snapshot>(collectionPath, () => loadSnapshot(request), refreshOptions);
  const state = {
    data: result.error ? undefined : result.data,
    error: result.error,
    mutate: result.mutate,
    isValidating: result.isValidating,
  };
  const configuration = state.data?.configuration;
  const notice = state.error
    ? '无法核实采集配置，请刷新后重试。'
    : !state.data
    ? '正在读取采集配置…'
    : configuration === 'READY'
    ? ''
    : configuration === 'UNCONFIGURED'
    ? '尚未配置采集策略'
    : configuration === 'DISABLED'
    ? '采集数据源已关闭'
    : '数据源与当前环境不一致';
  return { ...state, notice, ready: !!state.data && !notice };
}

export function useSourcePage<T extends SourcePage<unknown>>(
  name: 'history' | 'creators' | 'works' | 'resources' | 'resource-events',
  filters: Record<string, string>,
  enabled: boolean,
  pageSize = 20,
) {
  const [page, select] = useState(1);
  // Preserve only the pager during navigation. Never show a previous page's
  // records while a new query is pending, or after permission is revoked.
  const [paging, setPaging] = useState<number>();
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  for (const [field, value] of Object.entries(filters)) if (value) params.set(field, value);
  const state = useSource<T>(
    enabled ? collectionPath + '/' + name + '?' + params.toString() : null,
    (data) =>
      data.page === page &&
      data.pageSize === pageSize &&
      Number.isSafeInteger(data.total) &&
      data.total >= 0 &&
      Array.isArray(data.items) &&
      (name !== 'history' ||
        ('counts' in data &&
          !!data.counts &&
          'events' in data &&
          Array.isArray(data.events) &&
          'stations' in data &&
          Array.isArray(data.stations))),
  );
  const pages = state.data
    ? Math.max(1, Math.ceil(state.data.total / pageSize))
    : enabled && !state.error
    ? paging
    : undefined;
  useEffect(() => {
    if (pages && page > pages) select(pages);
    if (paging && (!enabled || state.error || state.data)) setPaging(undefined);
  }, [page, pages, paging, enabled, state.data, state.error]);
  const pagination = (label: string) =>
    pages && pages > 1 ? (
      <Pagination
        variant="compact"
        labels={{ pagination: label, previous: '上一页', next: '下一页', page: '页码', of: '/' }}
        page={page}
        totalPages={pages}
        disabled={!state.data}
        onChange={(target) => {
          setPaging(pages);
          select(target);
        }}
      />
    ) : null;
  return { ...state, page, select, pagination };
}

export function SourceStatus({
  children,
  error,
  retry,
}: {
  children: ReactNode;
  error?: unknown;
  retry?: () => void;
}) {
  return (
    <div role={error ? 'alert' : 'status'} className="vh-read-status">
      <span>{children}</span>
      {error && retry ? (
        <Button secondary onClick={retry}>
          重新读取
        </Button>
      ) : null}
    </div>
  );
}
