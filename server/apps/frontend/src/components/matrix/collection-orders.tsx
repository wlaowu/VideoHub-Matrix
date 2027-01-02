'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { ChevronDown, ClipboardList, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import useSWR from 'swr';
import {
  Button,
  Input,
  Pagination,
  Select,
  StatusBadge,
} from '@gitroom/frontend/components/matrix/ui';
import { shortId } from './station-data';
import {
  type History,
  type HistoryJob,
  type Read,
  type StationStats,
  type View,
  collectionPath,
  refreshOptions,
  date,
  endpoints,
  money,
  states,
  causes,
} from './collection-data';

const routes = { orders: '/collection', issues: '/collection/issues', usage: '/collection/usage' };
const progress = {
  READY: '等待放行',
  SENT: '已放行，待回执',
  PAGE: '页面已采纳',
  EVIDENCE: '已留证',
  SUPERSEDED: '未发许可已失效',
  UNKNOWN: '等待核实',
};
type ListView = Exclude<View, 'settings'>;
type Filter = { query: string; stationId: string; state: string; page: number };
const pageSize = 20;
const blank = (view: ListView): Filter => ({
  query: '',
  stationId: '',
  state: view === 'issues' ? 'fault' : '',
  page: 1,
});
const allowed = (view: ListView) =>
  view === 'issues' ? ['fault', 'REVIEW', 'FAILED'] : ['', 'fault', ...Object.keys(states)];
const filterLabel: Record<string, string> = { '': '全部状态', fault: '仅异常', ...states };
function requestParts(filter: Filter, view: ListView) {
  const parts = new URLSearchParams();
  if (filter.query) parts.set('query', filter.query);
  if (filter.stationId) parts.set('stationId', filter.stationId);
  if (filter.state && filter.state !== blank(view).state) parts.set('state', filter.state);
  if (filter.page > 1) parts.set('page', String(filter.page));
  return parts;
}
function url(view: ListView, filter: Filter) {
  const query = requestParts(filter, view).toString();
  return routes[view] + (query ? '?' + query : '');
}
function Criteria({
  view,
  filter,
  stations,
  update,
}: {
  view: ListView;
  filter: Filter;
  stations: StationStats[];
  update: (value: Filter) => void;
}) {
  const [query, setQuery] = useState(filter.query);
  const queryInput = useRef<HTMLInputElement>(null);
  function submit(patch: Partial<Filter> = {}) {
    update({ ...filter, query: query.trim(), page: 1, ...patch });
  }
  return (
    <form
      className="vh-order-filters"
      role="search"
      aria-label="检索采集记录"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Input
        type="search"
        name="query"
        ref={queryInput}
        label=""
        aria-label="查找编号"
        maxLength={256}
        placeholder="请求号、原单号、执行号或 UID"
        disableForm
        removeError
        icon={<Search size={16} />}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <Select
        label=""
        name="stationId"
        aria-label="执行工作站"
        disableForm
        hideErrors
        value={filter.stationId}
        onChange={(event) => submit({ stationId: event.target.value })}
      >
        <option value="">全部工作站</option>
        {filter.stationId && !stations.some((s) => s.workstationId === filter.stationId) && (
          <option value={filter.stationId}>工作站 {shortId(filter.stationId)}</option>
        )}
        {stations.map((station) => (
          <option value={station.workstationId} key={station.workstationId}>
            {station.name} · {shortId(station.workstationId)}
          </option>
        ))}
      </Select>
      <Select
        label=""
        name="state"
        aria-label="原单状态"
        disableForm
        hideErrors
        value={filter.state}
        onChange={(event) => submit({ state: event.target.value })}
      >
        {allowed(view).map((state) => (
          <option key={state} value={state}>
            {filterLabel[state]}
          </option>
        ))}
      </Select>
      <div className="vh-row">
        <Button type="submit">查询</Button>
        <Button
          type="button"
          variant="quiet"
          onClick={() => {
            setQuery('');
            update(blank(view));
            queryInput.current?.focus();
          }}
        >
          清空筛选
        </Button>
      </div>
    </form>
  );
}

function RecordDetail({ job, usage }: { job: HistoryJob; usage: boolean }) {
  // The order may have been confirmed after its first receipt recorded a fault.
  const fault = job.fault ? causes[job.fault] ?? '异常响应' : null;
  const reason = fault && job.state === 'CONFIRMED' ? '历史异常 · ' + fault : fault;
  const estimated = money(job.sent && job.state === 'CONFIRMED' ? job.estimatedUsdMicros : null);
  const charged = money(job.sent ? job.actualUsdMicros : null);
  return (
    <details className="vh-entry vh-order-item" aria-label={'执行 ' + job.executionId}>
      <summary>
        <span className="vh-order-heading">
          <b>{endpoints[job.endpoint] ?? '采集查询'}</b>
          <small>{job.uid ? 'UID ' + job.uid : '请求 ' + shortId(job.id)}</small>
        </span>
        <span className="vh-order-station">
          <b>
            {job.station ?? '历史名称未知'} · {shortId(job.workstationId)}
          </b>
          <small>{date(job.createdAt)}</small>
        </span>
        <StatusBadge state={job.state}>{states[job.state]}</StatusBadge>
        {usage ? (
          <span className="vh-order-price">
            预计 {estimated}
            <small>实扣 {charged}</small>
          </span>
        ) : (
          <span className="vh-order-phase" data-fault={!!reason}>
            {reason || progress[job.progress]}
            {reason && job.fault && /^\d{3}$/.test(job.fault) && <small>HTTP {job.fault}</small>}
          </span>
        )}
        <span className="vh-order-caret" aria-hidden>
          <ChevronDown size={17} />
        </span>
      </summary>
      <div className="vh-detail vh-order-detail">
        <div className="vh-facts">
          <strong>预计{estimated}</strong>
          <strong>实扣{charged}</strong>
          <span>{job.sent ? '已放行' : '未放行'}</span>
          <span>{progress[job.progress]}</span>
          {job.cursor !== null && <span>请求游标 {job.cursor}</span>}
        </div>
        <div className="vh-order-identifiers">
          <span>原单 {job.orderId}</span>
          <span>执行 {job.executionId}</span>
          <span>请求 {job.id}</span>
          <span>工作站 {job.workstationId}</span>
          <span>
            原单工作站 {job.orderDisplayNameSnapshot ?? '历史名称未知'}
            {job.orderWorkstationId ? ' · ' + job.orderWorkstationId : ''}
          </span>
          <span>请求时名称 {job.requestDisplayNameSnapshot ?? '历史名称未知'}</span>
          <span>首份回执 {job.receiptId ?? '尚未收到'}</span>
          <span>首次收到 {date(job.receivedAt)}</span>
        </div>
        {usage && reason && (
          <span className="vh-order-phase" data-fault>
            {reason}
          </span>
        )}
        {job.state === 'REVIEW' && (
          <p className="vh-muted">结果尚未确认。请保留原单，等待工作站同步，不要重复采集。</p>
        )}
      </div>
    </details>
  );
}

async function loadHistory(read: Read, path: string, page: number): Promise<History> {
  const response = await read(path, { method: 'GET', cache: 'no-store' });
  if (!response.ok) throw Error('暂时无法查询采集记录');
  const data = await response.json();
  if (
    data?.version !== 1 ||
    data.page !== page ||
    data.pageSize !== pageSize ||
    !Number.isSafeInteger(data.total) ||
    data.total < 0 ||
    !Array.isArray(data.items) ||
    !Array.isArray(data.stations) ||
    !data.counts
  )
    throw Error('采集记录不可用');
  return data;
}
export function CollectionOrders({
  read,
  view,
  reload,
  refreshing,
}: {
  read: Read;
  view: ListView;
  reload: () => Promise<unknown>;
  refreshing: boolean;
}) {
  const params = useSearchParams();
  const rawPage = Number(params.get('page'));
  const state = params.get('state') ?? '';
  const filter = {
    page:
      Number.isSafeInteger(rawPage) && rawPage > 0 && (rawPage - 1) * pageSize <= 2147483647
        ? rawPage
        : 1,
    query: params.get('query') ?? '',
    stationId: params.get('stationId') ?? '',
    state: allowed(view).includes(state) ? state : blank(view).state,
  };
  const path =
    collectionPath +
    '/history?' +
    new URLSearchParams({
      ...filter,
      page: String(filter.page),
      pageSize: String(pageSize),
    });
  const { data, error, mutate, isValidating } = useSWR(
    path,
    () => loadHistory(read, path, filter.page),
    refreshOptions,
  );
  const pages = data ? Math.ceil(data.total / pageSize) : 0;
  const update = (value: Filter) => {
    const next = url(view, value);
    if (next === window.location.pathname + window.location.search) void mutate();
    else window.history.pushState(null, '', next);
  };
  const usage = view === 'usage';
  const issues = view === 'issues';
  const filtered = !!filter.query || !!filter.stationId || filter.state !== blank(view).state;
  const title = usage ? '消费明细' : issues ? '异常执行' : '执行记录';
  return (
    <section className="vh-box vh-order-list" aria-label={title}>
      <header className="vh-headrow">
        <div className="vh-row">
          <h2>
            {title}
            {data && !error && <span className="vh-count">{data.total}</span>}
          </h2>
          {data && !error && !issues && (
            <Link href="/collection/issues">异常原单 {data.counts.fault}</Link>
          )}
          {issues && <span className="vh-muted">包含失败、待核实及有异常回执的记录</span>}
          {usage && <span className="vh-muted">仅筛选下方明细，上方统计为矩阵合计</span>}
        </div>
        <Button
          secondary
          disabled={isValidating || refreshing}
          onClick={() => void Promise.all([mutate(), reload()])}
        >
          <RefreshCw size={15} aria-hidden />
          刷新采集
        </Button>
      </header>
      <Criteria
        key={path}
        view={view}
        filter={filter}
        stations={!error && data ? data.stations : []}
        update={update}
      />
      {error ? (
        <div className="vh-empty" role="alert">
          采集记录未能加载，请核对筛选条件并刷新。
        </div>
      ) : !data ? (
        <div className="vh-empty" role="status">
          正在核对采集记录…
        </div>
      ) : data.items.length === 0 ? (
        <div className="vh-empty">
          <span className="vh-empty-icon">
            {issues ? (
              <ShieldCheck size={26} aria-hidden />
            ) : (
              <ClipboardList size={26} aria-hidden />
            )}
          </span>
          <h3>
            {filter.page > 1
              ? '当前页暂无记录'
              : filtered
              ? '没有匹配的原单'
              : issues
              ? '暂无异常原单'
              : usage
              ? '暂无消费记录'
              : '暂无原单'}
          </h3>
          {filter.page > 1 ? (
            <Button secondary onClick={() => update({ ...filter, page: 1 })}>
              返回第一页
            </Button>
          ) : filtered ? (
            <p>试试其他编号或清空筛选条件。</p>
          ) : issues ? (
            <p>所有工作站的异常回执将在此汇总。</p>
          ) : (
            <p>工作站首次发起采集后，可在这里核对请求和回执。</p>
          )}
        </div>
      ) : (
        <>
          <div className="vh-order-labels" aria-hidden="true">
            <span>采集环节 / 标识</span>
            <span>执行工作站 / 请求时间</span>
            <span>原单状态</span>
            <span>{usage ? '消费金额（美元）' : '当前进度 / 异常'}</span>
          </div>
          {data.items.map((job) => (
            <RecordDetail job={job} key={job.executionId} usage={usage} />
          ))}
          {pages > 1 && (
            <Pagination
              variant="compact"
              page={data.page}
              totalPages={pages}
              disabled={isValidating}
              onChange={(page) => update({ ...filter, page })}
              labels={{
                pagination: '原单分页',
                previous: '上一页',
                next: '下一页',
                page: '页码',
                of: '/',
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
