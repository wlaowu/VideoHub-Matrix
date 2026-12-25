import { useEffect, useState } from 'react';
import { api, useQuery } from './member-api';

export interface AdminPlatformSummary {
  members: {
    total_active: number;
    authorized_active: number;
    pending_review: number;
    new_this_week: number;
    daily_new_7d: number[];
  };
  cards: {
    active_count: number;
    unused_count: number;
    pending_sync_count: number;
    new_this_week: number;
    daily_issued_7d: number[];
  };
  orders: {
    today_points: string;
    today_cny: string;
    total_paid_points: string;
    total_paid_cny: string;
    total_refunded_points: string;
    total_refunded_cny: string;
    net_paid_points: string;
    net_paid_cny: string;
    paid_count: number;
    pending_count: number;
    issue_count: number;
    daily_points_7d: number[];
  };
  resources: {
    candidate_count: number;
    published_count: number;
    channel_count: number;
    active_job_count: number;
    waiting_job_count: number;
  };
}

const summaryListeners = new Set<() => void>();
let globalSummaryVersion = 0;

export function refreshAdminSummary() {
  globalSummaryVersion += 1;
  for (const listener of summaryListeners) listener();
}

export function useAdminSummary(extraVersion = 0) {
  const [tick, setTick] = useState(globalSummaryVersion);
  useEffect(() => {
    const onRefresh = () => setTick(globalSummaryVersion);
    summaryListeners.add(onRefresh);
    return () => {
      summaryListeners.delete(onRefresh);
    };
  }, []);
  return useQuery<AdminPlatformSummary>('/summary', tick + extraVersion);
}

export type AdminExportKind = 'members' | 'operations' | 'archives' | 'cards' | 'orders';

export async function downloadAdminCsv(
  kind: AdminExportKind,
  params?: Record<string, string | undefined>,
) {
  const query = new URLSearchParams({ kind });
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value) query.set(key, value);
    }
  }
  const response = await fetch('/admin-api/export?' + query.toString(), {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'text/csv' },
  });
  if (!response.ok) {
    await api('/summary');
    throw new Error('导出审计 CSV 失败，请稍后重试。');
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] || `videohub-${kind}.csv`;
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return { truncated: filename.endsWith('-truncated-5000.csv') };
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}
