import Link from 'next/link';
import { useState } from 'react';
import { ArrowUpRight, History as Timeline, Search } from 'lucide-react';
import { Input, Select } from '@gitroom/frontend/components/matrix/ui';
import { type History, type HistoryEvent, date, causes, states } from './collection-data';
import { type Station, shortId } from './station-data';
import { SourceStatus, useSearch, useSourceInfo, useSourcePage } from './station-query';

const eventNames = {
  ORDER: '登记原单',
  TIMEOUT: '执行超时',
  EVIDENCE: '收到异常证据',
  PAGE: '收到页面回执',
};

function EventLine({ event }: { event: HistoryEvent }) {
  const path = new URLSearchParams({ stationId: event.stationId, query: event.executionId });
  return (
    <details className="vh-entry">
      <summary>
        <time dateTime={new Date(event.at).toISOString()}>{date(event.at)}</time>
        <span>
          {event.station ?? '历史名称未知'} · {shortId(event.stationId)}
        </span>
        <span>
          <b>{eventNames[event.kind]}</b>
          {event.fault && (
            <small>
              {/^\d{3}$/.test(event.fault) ? event.fault + ' · ' : ''}
              {causes[event.fault] ?? '异常待核实'}
            </small>
          )}
        </span>
        <span className="vh-more">事件详情</span>
      </summary>
      <div className="vh-detail vh-facts">
        <span>工作站 {event.stationId}</span>
        {event.uid && <span>UID {event.uid}</span>}
        <span>原单 {event.orderId}</span>
        <span>请求 {event.requestId}</span>
        <span>执行 {event.executionId}</span>
        <Link href={'/collection?' + path}>
          查看采集原单
          <ArrowUpRight size={14} aria-hidden />
        </Link>
      </div>
    </details>
  );
}

export function CollectionEvents({ stations }: { stations: Station[] }) {
  const source = useSourceInfo();
  const [stationId, setStation] = useState('');
  const [state, setState] = useState('');
  const search = useSearch();
  const results = useSourcePage<History>(
    'history',
    { stationId, state, query: search.value },
    source.ready && !search.pending,
  );
  const data = results.data;
  return (
    <section className="vh-box vh-collection-events" id="collection-events" aria-label="采集事件">
      <header className="vh-headrow">
        <h2>采集事件</h2>
        <Link href="/collection">
          采集原单 <ArrowUpRight size={14} aria-hidden />
        </Link>
      </header>
      {source.notice ? (
        <SourceStatus error={source.error} retry={() => void source.mutate()}>
          {source.notice}
        </SourceStatus>
      ) : (
        <>
          <div className="vh-source-filters">
            <Input
              label=""
              disableForm
              removeError
              icon={<Search size={15} />}
              aria-label="查找采集事件"
              name="eventQuery"
              type="search"
              maxLength={256}
              placeholder="原单号、执行号、请求号或 UID"
              value={search.query}
              onChange={(event) => {
                search.setQuery(event.target.value);
                results.select(1);
              }}
            />
            <Select
              label=""
              aria-label="事件工作站"
              name="eventStation"
              disableForm
              hideErrors
              value={stationId}
              onChange={(event) => {
                setStation(event.target.value);
                results.select(1);
              }}
            >
              <option value="">全部工作站</option>
              {(data?.stations ?? stations).map((s) => (
                <option key={s.workstationId} value={s.workstationId}>
                  {'name' in s ? s.name : s.deviceName} · {shortId(s.workstationId)}
                </option>
              ))}
            </Select>
            <Select
              label=""
              aria-label="事件原单状态"
              name="eventState"
              disableForm
              hideErrors
              value={state}
              onChange={(event) => {
                setState(event.target.value);
                results.select(1);
              }}
            >
              <option value="">全部状态</option>
              <option value="fault">仅异常</option>
              {Object.entries(states).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Select>
          </div>
          {results.error ? (
            <SourceStatus error={results.error} retry={() => void results.mutate()}>
              无法读取采集事件，已隐藏旧记录。
            </SourceStatus>
          ) : !data ? (
            <SourceStatus>正在核对采集事件…</SourceStatus>
          ) : !data.events.length ? (
            <div className="vh-empty">
              <Timeline aria-hidden size={24} />
              <p>暂无匹配的采集事件</p>
            </div>
          ) : (
            <>
              <p className="vh-event-note">
                共 {data.total} 次执行，按执行翻页。本页 {data.events.length}{' '}
                条事件按发生时间倒序排列。
              </p>
              {data.events.map((item) => (
                <EventLine key={item.id} event={item} />
              ))}
            </>
          )}
          {results.pagination('采集事件分页')}
        </>
      )}
    </section>
  );
}
