'use client';

import { DiscoveryTools, CreatorControls } from './discovery-controls';
import Link from 'next/link';
import { useSWRConfig } from 'swr';
import { useState } from 'react';
import { ArrowUpRight, RefreshCw, Search, UsersRound } from 'lucide-react';
import { Button, Input, Select, StatusBadge } from '@gitroom/frontend/components/matrix/ui';
import { type Station, shortId } from './station-data';
import { type Creator, type Work, date, sourceNames, providers } from './collection-data';
import {
  useSourceInfo,
  useSearch,
  sourceQuery,
  useSourcePage,
  type SourcePage,
  SourceStatus,
} from './station-query';
import './collection-insights.css';

const progress = { COMPLETE: '目录已读完', UNREAD: '目录未读取', INCOMPLETE: '目录未读完' };

export function DiscoveryPanel({ stations }: { stations: Station[] }) {
  const { mutate } = useSWRConfig();
  const source = useSourceInfo();
  const search = useSearch();
  const [tools, showTools] = useState(false);
  const [stationId, setStation] = useState('');
  const filtered = !!(search.value || stationId);
  const rows = useSourcePage<SourcePage<Creator>>(
    'creators',
    { query: search.value, stationId },
    source.ready && !search.pending,
  );
  const clear = () => {
    setStation('');
    search.setQuery('');
    rows.select(1);
  };
  return (
    <section className="vh-box vh-source vh-catalog" aria-label="发现与作品目录">
      <header className="vh-headrow">
        <div className="vh-row">
          <h2>发现与作品目录</h2>
          {rows.data && <span className="vh-count">{rows.data.total} 位</span>}
          {source.data && (
            <StatusBadge state={source.ready ? source.data.provider : 'offline'}>
              {providers[source.data.provider]}
            </StatusBadge>
          )}
        </div>
        <div className="vh-row">
          <Button secondary aria-expanded={tools} onClick={() => showTools(!tools)}>
            发现成效与策略
          </Button>
          <Link href="/collection">
            采集原单 <ArrowUpRight size={14} aria-hidden />
          </Link>
          <Button
            secondary
            disabled={rows.isValidating || source.isValidating}
            onClick={() => void mutate(sourceQuery)}
          >
            <RefreshCw size={15} aria-hidden />
            刷新采集
          </Button>
        </div>
      </header>
      {tools && source.ready && <DiscoveryTools />}
      {source.notice ? (
        <SourceStatus error={source.error} retry={() => void source.mutate()}>
          {source.notice}
        </SourceStatus>
      ) : (
        <>
          <div className="vh-source-filters">
            <Input
              disableForm
              removeError
              type="search"
              maxLength={256}
              label=""
              icon={<Search size={15} />}
              aria-label="查询发现记录"
              name="find"
              placeholder="昵称、UID、主页标识或工作站"
              value={search.query}
              onChange={(e) => {
                search.setQuery(e.target.value);
                rows.select(1);
              }}
            />
            <Select
              label=""
              aria-label="发现记录归属工作站"
              name="owner"
              value={stationId}
              disableForm
              hideErrors
              onChange={(e) => {
                setStation(e.target.value);
                rows.select(1);
              }}
            >
              <option value="">全部工作站</option>
              <option value="none">未分配</option>
              {stations.map((s) => (
                <option key={s.workstationId} value={s.workstationId}>
                  {s.displayName ?? s.deviceName} · {shortId(s.workstationId)}
                </option>
              ))}
            </Select>
            <Button variant="quiet" disabled={!stationId && !search.query} onClick={clear}>
              清除筛选
            </Button>
          </div>
          {rows.error ? (
            <SourceStatus error={rows.error} retry={() => void rows.mutate()}>
              无法核对发现记录，已隐藏旧数据。
            </SourceStatus>
          ) : !rows.data ? (
            <SourceStatus>正在查询发现记录…</SourceStatus>
          ) : !rows.data.items.length ? (
            <div className="vh-empty">
              <UsersRound size={24} aria-hidden />
              <p>
                {filtered
                  ? '没有匹配的发现记录，请调整筛选条件。'
                  : '工作站确认发现结果后在这里显示。'}
              </p>
            </div>
          ) : (
            rows.data.items.map((row) => <CreatorEntry key={row.uid} row={row} />)
          )}
          {rows.pagination('发现记录分页')}
        </>
      )}
    </section>
  );
}

function CreatorEntry({ row }: { row: Creator }) {
  const [open, setOpen] = useState(false);
  const catalog = row.catalog;
  const total = catalog?.total ?? catalog?.items.length;
  return (
    <article className="vh-creator" aria-label={'博主 ' + row.uid}>
      <div className="vh-creator-line">
        <div>
          <h3>{catalog?.displayName ?? '抖音用户 ' + shortId(row.uid)}</h3>
          <small>UID {row.uid}</small>
          <small>
            {row.sources.map((source) => sourceNames[source] ?? '其他').join('、') || '来源未记录'}{' '}
            · 最近发现 {date(row.lastSeen)}
          </small>
        </div>
        <div>
          <b>{row.owner ?? '未分配'}</b>
          {row.workstationId && (
            <small title={row.workstationId}>
              {row.ownerMachineName ?? '工作站'} · {shortId(row.workstationId)}
            </small>
          )}
          <small>已完成 {row.completed} 条</small>
        </div>
        {catalog ? (
          <div>
            <span>{catalog.screening === 'PASSED' ? '初筛已通过' : '等待初筛'}</span>
            {catalog.blocked && <StatusBadge state="DISABLED">已限制采集</StatusBadge>}
            <small>
              {row.control?.completion === 'NO_VISIBLE'
                ? '暂无可见作品'
                : row.control?.completion === 'NO_NEW'
                ? '暂无新内容'
                : row.control?.issues || row.control?.hasGap
                ? '目录待核对'
                : progress[catalog.status] ?? '目录状态未知'}
            </small>
          </div>
        ) : (
          <span className="vh-muted">暂无主页资料</span>
        )}
      </div>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          {catalog ? '已读 ' + catalog.pages + ' 页 · 去重作品 ' + total + ' 部' : '查看标识'}
        </summary>
        <div className="vh-facts">
          {catalog && <span>主页标识 {catalog.secUserId}</span>}
          {row.workstationId && <span>工作站 {row.workstationId}</span>}
          <Link href={'/collection?query=' + encodeURIComponent(row.uid)}>
            查看采集原单
            <ArrowUpRight size={14} aria-hidden />
          </Link>
        </div>
        {open && row.control && <CreatorControls row={row} />}
        {open &&
          catalog &&
          (total && total > catalog.items.length ? (
            <Works uid={row.uid} />
          ) : (
            <WorkItems items={catalog.items} />
          ))}
      </details>
    </article>
  );
}

function Works({ uid }: { uid: string }) {
  const result = useSourcePage<SourcePage<Work>>('works', { uid }, true);
  if (result.error)
    return (
      <SourceStatus error={result.error} retry={() => void result.mutate()}>
        读取作品目录失败，请重试。
      </SourceStatus>
    );
  return (
    <div className="vh-source-works">
      {result.data ? (
        <WorkItems items={result.data.items} />
      ) : (
        <SourceStatus>正在加载作品目录…</SourceStatus>
      )}
      {result.pagination('作品目录分页')}
    </div>
  );
}

function WorkItems({ items }: { items: Work[] }) {
  if (!items.length) return <p className="vh-muted">暂无已确认的作品。</p>;
  return (
    <>
      {items.map((item) => (
        <div className="vh-work-item" key={item.workId}>
          <b>
            {item.title ?? '标题未知'}
            {item.pinned ? ' · 置顶' : ''}
          </b>
          <span>
            {item.episode === null ? '分集未知' : '第 ' + item.episode + ' 集'} ·{' '}
            {item.durationMs === null ? '时长未知' : item.durationMs / 1000 + ' 秒'}
          </span>
          <time dateTime={item.publishedAt ?? undefined}>
            {item.publishedAt ? date(item.publishedAt) : '发布时间未知'}
          </time>
          <small>
            作品 {item.workId} · 合集 {item.mixName ?? item.mixId ?? '未知'} · 主页位置{' '}
            {item.homePosition ?? '未知'} · 合集位置 {item.mixPosition ?? '未知'} · 类型{' '}
            {item.workType ?? '未知'} · 话题 {item.topics?.join('、') ?? '未知'} · 推荐词{' '}
            {item.suggestWords?.join('、') ?? '未知'}
          </small>
        </div>
      ))}
    </>
  );
}
