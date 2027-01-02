'use client';

import React, { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  AccessDeniedState,
  Button,
  Checkbox,
  Input,
  MatrixLoadingState,
} from '@gitroom/frontend/components/matrix/ui';

interface PerSocial {
  provider: string;
  count: number;
}

interface StatsBlock {
  total: number;
  perSocial: PerSocial[];
}

interface StatsResponse {
  from: string;
  to: string;
  errors: StatsBlock;
  posts: StatsBlock;
  connected: StatsBlock;
  publishingAccounts?: StatsBlock;
  scheduledAccounts?: StatsBlock;
  publishingChannels?: StatsBlock;
  scheduledChannels?: StatsBlock;
  activeOrgsBySource?: StatsBlock;
  connectedClients?: StatsBlock;
}

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};

const today = () => new Date().toISOString().slice(0, 10);

const startOfWeek = () => {
  const d = new Date();
  // ISO week: Monday = 0
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
};

const startOfMonth = () => {
  const d = new Date();
  d.setDate(1);
  return d.toISOString().slice(0, 10);
};

const PRESETS: { label: string; range: () => { from: string; to: string } }[] = [
  { label: 'Today', range: () => ({ from: today(), to: today() }) },
  { label: 'This week', range: () => ({ from: startOfWeek(), to: today() }) },
  { label: 'This month', range: () => ({ from: startOfMonth(), to: today() }) },
  { label: 'Last 7 days', range: () => ({ from: isoDaysAgo(7), to: today() }) },
  { label: 'Last 30 days', range: () => ({ from: isoDaysAgo(30), to: today() }) },
];

const useStats = (params: { from: string; to: string; unknownOnly: boolean }) => {
  const fetch = useFetch();
  const query = new URLSearchParams({
    from: params.from,
    to: params.to,
    ...(params.unknownOnly ? { unknownOnly: 'true' } : {}),
  });
  const key = `/admin/stats?${query.toString()}`;
  return useSWR<StatsResponse>(
    key,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load stats');
      }
      return res.json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    },
  );
};

const SummaryCard: FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="border border-newTableBorder rounded-[8px] p-[16px] bg-newBgColorInner">
    <div className="text-[12px] opacity-70">{label}</div>
    <div className="text-[28px] font-[600]">{value.toLocaleString()}</div>
  </div>
);

const PerSocialTable: FC<{ title: string; block: StatsBlock }> = ({ title, block }) => (
  <div className="border border-newTableBorder rounded-[8px] overflow-hidden">
    <div className="grid grid-cols-[1fr_120px] gap-[12px] px-[12px] py-[10px] bg-newBgColorInner text-[12px] uppercase opacity-70 border-b border-newTableBorder">
      <div>{title}</div>
      <div className="text-right">Count</div>
    </div>
    {block.perSocial.length === 0 ? (
      <div className="px-[12px] py-[10px] text-[13px] opacity-70">No data for this timeframe.</div>
    ) : (
      block.perSocial.map((row) => (
        <div
          key={row.provider}
          className="grid grid-cols-[1fr_120px] gap-[12px] px-[12px] py-[10px] text-[13px] border-b border-newTableBorder last:border-b-0"
        >
          <div className="capitalize">{row.provider}</div>
          <div className="text-right">{row.count.toLocaleString()}</div>
        </div>
      ))
    )}
  </div>
);

export const AdminStatsComponent: FC = () => {
  const user = useUser();

  const [fromInput, setFromInput] = useState(today());
  const [toInput, setToInput] = useState(today());
  const [range, setRange] = useState({ from: today(), to: today() });
  const [unknownOnly, setUnknownOnly] = useState(false);

  const { data, isLoading, error } = useStats({ ...range, unknownOnly });

  const applyRange = useCallback((next: { from: string; to: string }) => {
    setFromInput(next.from);
    setToInput(next.to);
    setRange(next);
  }, []);

  if (!user?.isSuperAdmin) {
    return (
      <AccessDeniedState
        title="无法查看管理统计"
        description="当前账号没有管理员统计权限。"
        destination="/overview"
        destinationLabel="返回运营总览"
      />
    );
  }

  return (
    <div className="flex flex-col gap-[16px] text-textColor">
      <div className="flex items-center justify-between">
        <div className="text-[20px] font-[600]">Admin Stats</div>
        {data && (
          <div className="text-[13px] opacity-70">
            {new Date(data.from).toLocaleDateString()} — {new Date(data.to).toLocaleDateString()}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-[8px]">
        {PRESETS.map((preset) => {
          const next = preset.range();
          const active = range.from === next.from && range.to === next.to;
          return (
            <Button
              key={preset.label}
              type="button"
              secondary={!active}
              onClick={() => applyRange(next)}
            >
              {preset.label}
            </Button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-[12px] items-end bg-newBgColorInner border border-newTableBorder rounded-[8px] p-[12px]">
        <Input
          label="From"
          name="admin-stats-from"
          disableForm
          removeError
          type="date"
          value={fromInput}
          max={toInput}
          onChange={(e) => setFromInput(e.target.value)}
          className="w-[160px] min-w-0"
        />
        <Input
          label="To"
          name="admin-stats-to"
          disableForm
          removeError
          type="date"
          value={toInput}
          min={fromInput}
          max={today()}
          onChange={(e) => setToInput(e.target.value)}
          className="w-[160px] min-w-0"
        />
        <Button
          onClick={() => setRange({ from: fromInput, to: toInput })}
          disabled={!fromInput || !toInput || fromInput > toInput}
        >
          Apply
        </Button>

        <span title='Only count errors whose message matches "message":"Unknown Error" (affects the error stats only)'>
          <Checkbox
            label="Unknown errors only"
            checked={unknownOnly}
            onChange={(e) => setUnknownOnly(e.target.checked)}
          />
        </span>
      </div>

      {isLoading ? (
        <MatrixLoadingState label="正在读取统计…" />
      ) : error || !data ? (
        <div className="vh-box vh-empty" role="alert">
          无法读取统计数据，请刷新后重试。
        </div>
      ) : (
        <div className="overflow-x-auto pb-[8px] scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor flex flex-col gap-[16px]">
          <div className="flex gap-[12px]">
            <div className="flex-1 min-w-[220px] shrink-0">
              <SummaryCard label="Total posts published" value={data.posts.total} />
            </div>
            <div className="flex-1 min-w-[220px] shrink-0">
              <SummaryCard label="Total connected accounts" value={data.connected.total} />
            </div>
            <div className="flex-1 min-w-[220px] shrink-0">
              <SummaryCard
                label={unknownOnly ? 'Total unknown errors' : 'Total errors'}
                value={data.errors.total}
              />
            </div>
            {data.publishingChannels && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <SummaryCard
                  label="Unique channels - published (all platforms combined)"
                  value={data.publishingChannels.total}
                />
              </div>
            )}
            {data.scheduledChannels && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <SummaryCard
                  label="Unique channels - scheduled (all platforms combined)"
                  value={data.scheduledChannels.total}
                />
              </div>
            )}
            {data.publishingAccounts && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <SummaryCard
                  label="Unique users - published (all platforms combined)"
                  value={data.publishingAccounts.total}
                />
              </div>
            )}
            {data.scheduledAccounts && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <SummaryCard
                  label="Unique users - scheduled (all platforms combined)"
                  value={data.scheduledAccounts.total}
                />
              </div>
            )}
            {data.activeOrgsBySource && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <SummaryCard
                  label="Unique users - active (all sources combined)"
                  value={data.activeOrgsBySource.total}
                />
              </div>
            )}
            {data.connectedClients && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <SummaryCard
                  label="Connected clients (all clients combined)"
                  value={data.connectedClients.total}
                />
              </div>
            )}
          </div>

          <div className="flex gap-[12px] items-start">
            <div className="flex-1 min-w-[220px] shrink-0">
              <PerSocialTable title="Posts published per social" block={data.posts} />
            </div>
            <div className="flex-1 min-w-[220px] shrink-0">
              <PerSocialTable title="Connected accounts per social" block={data.connected} />
            </div>
            <div className="flex-1 min-w-[220px] shrink-0">
              <PerSocialTable
                title={unknownOnly ? 'Unknown errors per social' : 'Errors per social'}
                block={data.errors}
              />
            </div>
            {data.publishingChannels && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <PerSocialTable
                  title="Unique channels - published"
                  block={data.publishingChannels}
                />
              </div>
            )}
            {data.scheduledChannels && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <PerSocialTable
                  title="Unique channels - scheduled"
                  block={data.scheduledChannels}
                />
              </div>
            )}
            {data.publishingAccounts && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <PerSocialTable title="Unique users - published" block={data.publishingAccounts} />
              </div>
            )}
            {data.scheduledAccounts && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <PerSocialTable title="Unique users - scheduled" block={data.scheduledAccounts} />
              </div>
            )}
            {data.activeOrgsBySource && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <PerSocialTable title="Active users per source" block={data.activeOrgsBySource} />
              </div>
            )}
            {data.connectedClients && (
              <div className="flex-1 min-w-[220px] shrink-0">
                <PerSocialTable title="Connected clients per name" block={data.connectedClients} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
