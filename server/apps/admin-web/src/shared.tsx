import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { theaterHref, getAdminLocation, subscribeAdminLocation } from './admin-navigation';
import { Anchor } from '@videobuddy/platform-ui';
import { Inbox, Search } from 'lucide-react';
import { Button, TextField } from '@videobuddy/platform-ui/console/controls';
import { DataTable, type TableColumn } from '@videobuddy/platform-ui/components/ui/DataTable';
import { CursorPagination } from '@videobuddy/platform-ui/components/ui/CursorPagination';
import {
  Card,
  Modal,
  Notice,
  Segmented,
  Select,
  Toggle,
} from '@videobuddy/platform-ui/components/ui';
import { AsyncContent } from '@videobuddy/platform-ui/components/ui/AsyncContent';
import { EmptyState } from '@videobuddy/platform-ui/components/ui/EmptyState';
import { Form } from '@videobuddy/platform-ui/components/ui/Form';
import { PageHeader } from '@videobuddy/platform-ui/components/ui/PageHeader';
import { StatusLabel } from '@videobuddy/platform-ui/components/ui/StatusLabel';
import type { NavigateFn, QueryState } from './member-api';

export {
  Button,
  TextField,
  DataTable,
  Card,
  Form,
  Modal,
  Notice,
  PageHeader,
  Segmented,
  Select,
  Toggle,
};
export type { TableColumn };

export type CardStateKind = 'deleted' | 'unused' | 'active' | 'disabled' | 'expired';
export type RevisionValue = number | bigint;

export const formatTime = (value?: string | number | Date | null): string =>
  value
    ? new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Shanghai',
      }).format(new Date(value))
    : '—';

export const col = <T,>(
  key: string,
  title: string,
  render: (row: T) => ReactNode,
  width?: number,
  align?: 'left' | 'center' | 'right',
): TableColumn<T> => ({ key, title, render, width, align });

export function Alert({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <Notice tone="error">{children}</Notice>;
}

export function Data<T>({
  query,
  children,
  empty,
  emptyDescription,
  onRetry,
  layout,
}: {
  query: QueryState<T>;
  children: (data: T) => ReactNode;
  empty?: boolean;
  emptyDescription?: string;
  onRetry?: () => void;
  layout?: 'flow' | 'stack';
}) {
  const data = query.data;
  const hasData = data !== undefined;
  return (
    <AsyncContent
      loading={query.loading}
      error={query.error}
      hasData={hasData}
      onRetry={onRetry}
      layout={layout}
    >
      {data !== undefined &&
        (empty ? (
          <EmptyState icon={<Inbox size={22} />} title="暂无记录" description={emptyDescription} />
        ) : (
          children(data)
        ))}
    </AsyncContent>
  );
}

export function SearchForm({
  value,
  onSearch,
  placeholder,
}: {
  value: string;
  onSearch: (query: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Form
      className="story-search"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text.trim());
      }}
    >
      <TextField
        label="搜索"
        layout="hidden"
        icon={<Search size={14.5} aria-hidden="true" />}
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
      />
      <Button type="submit">查询</Button>
    </Form>
  );
}

export function Pagination({
  page,
  hasNext,
  onPrevious,
  onNext,
}: {
  page: number;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <CursorPagination
      label="列表分页"
      page={page}
      hasPrevious={page > 1}
      hasNext={hasNext}
      onPrevious={onPrevious}
      onNext={onNext}
    />
  );
}

export type BadgeTone = 'neutral' | 'good' | 'warn' | 'success' | 'warning' | 'error';

const badgeToneMap: Record<BadgeTone, 'neutral' | 'success' | 'warning' | 'error'> = {
  neutral: 'neutral',
  good: 'success',
  warn: 'warning',
  success: 'success',
  warning: 'warning',
  error: 'error',
};

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <StatusLabel size="compact" tone={badgeToneMap[tone]}>
      {children}
    </StatusLabel>
  );
}

const cardLabels: Record<CardStateKind, string> = {
  deleted: '已删除',
  unused: '未激活',
  active: '有效',
  disabled: '已停用',
  expired: '已到期',
};

export function CardState({ card }: { card: { state?: CardStateKind | string } }) {
  const label =
    card.state && card.state in cardLabels ? cardLabels[card.state as CardStateKind] : card.state;
  return (
    <Badge tone={card.state === 'active' ? 'good' : card.state === 'unused' ? 'neutral' : 'warn'}>
      {label}
    </Badge>
  );
}

export function Link({
  href,
  navigate,
  children,
  onClick,
  ...props
}: Omit<React.ComponentProps<typeof Anchor>, 'href'> & {
  href: string;
  navigate?: NavigateFn;
}) {
  const current = useSyncExternalStore(subscribeAdminLocation, getAdminLocation);
  const destination = theaterHref(href, current);
  return (
    <Anchor
      {...props}
      href={destination}
      onClick={(event) => {
        onClick?.(event);
        if (
          navigate &&
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault();
          void navigate(destination);
        }
      }}
    >
      {children}
    </Anchor>
  );
}

export function useMutation() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const run = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    if (locked.current) return undefined;
    locked.current = true;
    setPending(true);
    setError('');
    try {
      return await work();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      locked.current = false;
      setPending(false);
    }
  };
  return { pending, error, run };
}
