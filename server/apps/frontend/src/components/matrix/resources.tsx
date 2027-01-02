'use client';
import { useState, useRef, useEffect } from 'react';
import { RefreshCw, Search, Star, LibraryBig } from 'lucide-react';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { isMatrixAdmin } from '@gitroom/frontend/matrix/web';
import {
  AccessDeniedState,
  Button,
  Input,
  Select,
  StatusBadge,
  Table,
  MatrixLoadingState,
} from '@gitroom/frontend/components/matrix/ui';
import { SourceStatus, useSearch, useSourcePage, type SourcePage } from './station-query';
import './stations.css';
import './collection.css';
import './collection-insights.css';
import './resources.css';

type Work = {
  workId: string;
  creatorUid: string;
  displayName: string | null;
  workstationId: string | null;
  owner: string | null;
  ownerMachineName?: string | null;
  firstDisplayNameSnapshot?: string | null;
  title: string | null;
  episode: number | null;
  mixId: string | null;
  mixName: string | null;
  publishedAt: string | null;
  catalogued: boolean;
  focused: boolean;
  source: string | null;
  firstStationId: string | null;
  firstSeen: string | null;
  durationMs: number | null;
  details: {
    topics?: string[] | null;
    suggestWords?: string[] | null;
    pinned?: boolean | null;
    workType?: string | null;
    homePosition?: number | null;
    mixPosition?: number | null;
  } | null;
};
const sources = new Map([
  ['SEARCH', '关键词搜索'],
  ['IMPORT', '指定导入'],
  ['SIMILAR', '相似推荐'],
  ['HOT', '热榜'],
  ['CATALOG', '主页目录'],
]);
export function ResourceLibrary() {
  const user = useUser();
  return isMatrixAdmin(user) ? (
    <Resources />
  ) : (
    <AccessDeniedState title="无法查看作品资源库" description="请使用当前矩阵的管理员账号。" />
  );
}
function Resources() {
  const search = useSearch();
  const [active, selectWork] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [filter, choose] = useState('ALL');
  const short = /^https?:\/\/v\.douyin\.com\//i.test(search.value);
  const page = useSourcePage<SourcePage<Work>>(
    'resources',
    { query: search.value, filter },
    !search.pending && !short,
  );
  const clear = () => {
    selectWork('');
    choose('ALL');
    search.setQuery('');
    page.select(1);
    searchBox.current?.focus();
  };
  const data = page.data;
  const selected = data?.items.find((w) => w.workId === active);
  useEffect(() => {
    selectWork('');
  }, [page.page, search.value, filter]);
  const close = () => {
    selectWork('');
    opener.current?.focus();
  };
  return (
    <section className="vh-flow vh-source vh-assets">
      <header className="vh-heading">
        <div>
          <h1>作品资源库</h1>
          <p className="vh-muted">
            在当前矩阵中查找源作品、发现线索和负责工作站。查询不会调用 TikHub。
          </p>
        </div>
        <Button
          secondary
          disabled={page.isValidating || search.pending || short}
          onClick={() => void page.mutate()}
        >
          <RefreshCw size={15} aria-hidden />
          刷新
        </Button>
      </header>
      <section className="vh-box" aria-label="查找作品">
        <div className="vh-source-filters" role="search" aria-label="作品筛选">
          <Input
            disableForm
            removeError
            type="search"
            name="resource-query"
            ref={searchBox}
            aria-label="搜索作品"
            icon={<Search size={15} />}
            maxLength={512}
            label=""
            placeholder="作品 ID、完整视频链接、标题、合集或博主…"
            value={search.query}
            onChange={(e) => {
              search.setQuery(e.target.value);
              page.select(1);
            }}
          />
          <Select
            disableForm
            hideErrors
            label=""
            name="resource-filter"
            aria-label="收录范围"
            value={filter}
            onChange={(e) => {
              choose(e.target.value);
              page.select(1);
            }}
          >
            <option value="ALL">全部作品</option>
            <option value="FOCUS">重点关注</option>
            <option value="LEAD">仅有线索</option>
            <option value="CATALOG">已收录</option>
          </Select>
          <Button variant="quiet" disabled={!search.query && filter === 'ALL'} onClick={clear}>
            清除筛选
          </Button>
        </div>
        {short ? (
          <SourceStatus>
            短链接需要解析。请在工作站导入，或粘贴包含作品 ID 的完整链接。
          </SourceStatus>
        ) : page.error ? (
          <SourceStatus error={page.error} retry={() => void page.mutate()}>
            读取失败，请检查链接或重新读取。
          </SourceStatus>
        ) : !data ? (
          <MatrixLoadingState label="正在查找作品…" />
        ) : (
          <>
            <div className="vh-headrow">
              <div className="vh-row">
                <LibraryBig size={17} aria-hidden />
                <h2 aria-live="polite">共 {data.total} 条作品</h2>
              </div>
              <span className="vh-muted">目录收录、文件可用和成片入库分别核验</span>
            </div>
            {selected && <ResourceDetail key={selected.workId} work={selected} close={close} />}
            {!data.items.length ? (
              <div className="vh-empty" role="status">
                <span className="vh-empty-icon">
                  <LibraryBig size={24} aria-hidden />
                </span>
                <h3>{search.value || filter !== 'ALL' ? '未找到结果' : '尚未收录作品'}</h3>
                <p>
                  {search.value || filter !== 'ALL'
                    ? '没有匹配的作品，请调整筛选条件。'
                    : '工作站确认发现结果后，作品会出现在这里。'}
                </p>
              </div>
            ) : (
              <Table label="矩阵作品记录" minWidth={960}>
                <colgroup>
                  <col className="vh-asset-title" />
                  <col className="vh-asset-creator" />
                  <col />
                  <col />
                  <col />
                  <col className="vh-asset-status" />
                  <col className="vh-asset-action" />
                </colgroup>
                <thead>
                  <tr>
                    {[
                      '作品 / 作品 ID',
                      '博主 / UID',
                      '合集与集号',
                      '首次来源',
                      '负责工作站',
                      '收录情况',
                      '操作',
                    ].map((h) => (
                      <th scope="col" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((w) => (
                    <tr key={w.workId} data-selected={selected?.workId === w.workId}>
                      <td>
                        <strong translate="no">
                          {w.focused && <Star size={14} aria-label="重点关注" />}
                          {w.title || '标题待补充'}
                        </strong>
                        <small className="vh-muted" translate="no">
                          {w.workId}
                        </small>
                      </td>
                      <td>
                        {w.displayName || '昵称待核实'}
                        <small className="vh-muted" translate="no">
                          {w.creatorUid}
                        </small>
                      </td>
                      <td>
                        {w.mixName || w.mixId || '暂无合集资料'}
                        <small className="vh-muted">
                          {w.episode == null ? '集号未知' : `第 ${w.episode} 集`}
                        </small>
                      </td>
                      <td>
                        {sources.get(w.source ?? '') ?? '未记录'}
                        <small className="vh-muted">
                          {w.publishedAt
                            ? new Date(w.publishedAt).toLocaleDateString('zh-CN') + ' 发布'
                            : '发布时间未知'}
                        </small>
                      </td>
                      <td>
                        {w.owner ?? (w.workstationId ? '已分配' : '未分配')}
                        {w.workstationId && (
                          <small className="vh-muted" translate="no">
                            {w.ownerMachineName ? `${w.ownerMachineName} · ` : ''}
                            {w.workstationId.slice(0, 8)}
                          </small>
                        )}
                      </td>
                      <td>
                        <StatusBadge state={w.catalogued ? 'CONFIRMED' : 'PENDING'}>
                          {w.catalogued ? '已收录' : '仅有线索'}
                        </StatusBadge>
                        {w.focused && <small className="vh-muted">重点关注</small>}
                      </td>
                      <td>
                        <Button
                          variant="quiet"
                          aria-label={'查看作品 ' + w.workId}
                          aria-expanded={active === w.workId}
                          aria-controls={active === w.workId ? 'matrix-work-detail' : undefined}
                          onClick={(e) => {
                            opener.current = e.currentTarget;
                            selectWork(active === w.workId ? '' : w.workId);
                          }}
                        >
                          {active === w.workId ? '收起' : '详情'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            {page.pagination('作品分页')}
          </>
        )}
      </section>
    </section>
  );
}

type SourceHit = {
  source: string;
  station: string | null;
  workstationId: string;
  createdAt: string;
  day: string | null;
  keyword: string | null;
  boardId: string | null;
  kind: string | null;
  seedUid: string | null;
  seedWorkId: string | null;
};
function origin(hit: SourceHit) {
  if (hit.boardId) return `${hit.day} · 榜单 ${hit.boardId}`;
  if (hit.seedWorkId) return '种子作品 ' + hit.seedWorkId;
  if (hit.seedUid) return '种子博主 ' + hit.seedUid;
  if (hit.keyword) return hit.keyword;
  return (
    ({ VIDEO: '视频分享', SHORT_LINK: '短链接', PROFILE: '博主主页' } as Record<string, string>)[
      hit.kind ?? ''
    ] ?? ''
  );
}
function ResourceDetail({ work, close }: { work: Work; close: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const events = useSourcePage<SourcePage<SourceHit>>(
    'resource-events',
    { workId: work.workId },
    true,
    5,
  );
  const meta = work.details;
  return (
    <section
      ref={ref}
      tabIndex={-1}
      id="matrix-work-detail"
      className="vh-work-detail"
      aria-label="作品详情"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <div className="vh-row">
        <div>
          <h3 translate="no">{work.title || '标题待补充'}</h3>
          <span className="vh-muted" translate="no">
            作品 ID · {work.workId}
          </span>
        </div>
        <Button secondary onClick={close}>
          收起详情
        </Button>
      </div>
      <dl>
        <div className="vh-work-station">
          <dt>当前负责工作站</dt>
          <dd translate="no">
            <bdi>{work.owner ?? (work.workstationId ? '已分配' : '未分配')}</bdi>
            {work.workstationId && (
              <small className="vh-station-number">{work.workstationId}</small>
            )}
          </dd>
        </div>
        <div className="vh-work-station">
          <dt>首次贡献工作站</dt>
          <dd translate="no">
            {work.firstStationId ? (
              <>
                <bdi>{work.firstDisplayNameSnapshot ?? '历史名称未知'}</bdi>
                <small className="vh-station-number">{work.firstStationId}</small>
              </>
            ) : (
              '暂无记录'
            )}
          </dd>
        </div>
        <div>
          <dt>首次发现</dt>
          <dd>{work.firstSeen ? new Date(work.firstSeen).toLocaleString('zh-CN') : '暂无记录'}</dd>
        </div>
        <div>
          <dt>时长与置顶</dt>
          <dd>
            {work.durationMs != null ? `${(work.durationMs / 1000).toFixed(1)} 秒` : '时长未知'} ·{' '}
            {meta?.pinned == null ? '置顶未知' : meta.pinned ? '已置顶' : '未置顶'}
          </dd>
        </div>
        <div>
          <dt>下载与成片入库</dt>
          <dd>暂无可核验记录</dd>
        </div>
        {meta?.topics?.length ? (
          <div>
            <dt>话题</dt>
            <dd>{meta.topics.join('、')}</dd>
          </div>
        ) : null}
        {meta?.suggestWords?.length ? (
          <div>
            <dt>搜索推荐词</dt>
            <dd>{meta.suggestWords.join('、')}</dd>
          </div>
        ) : null}
        {meta?.homePosition != null && (
          <div>
            <dt>主页位置</dt>
            <dd>{meta.homePosition}</dd>
          </div>
        )}
        {meta?.mixPosition != null && (
          <div>
            <dt>合集位置</dt>
            <dd>{meta.mixPosition}</dd>
          </div>
        )}
      </dl>
      <h3>发现历程</h3>
      {events.error ? (
        <SourceStatus error={events.error} retry={() => void events.mutate()}>
          发现记录读取失败
        </SourceStatus>
      ) : !events.data ? (
        <MatrixLoadingState label="正在读取发现历程…" />
      ) : !events.data.items.length ? (
        <p className="vh-muted">暂无来源记录，保留已有目录信息。</p>
      ) : (
        <ol>
          {events.data.items.map((e, i) => (
            <li key={e.createdAt + e.workstationId + i}>
              <time dateTime={e.createdAt}>{new Date(e.createdAt).toLocaleString('zh-CN')}</time>
              <strong>{sources.get(e.source) ?? '来源待核实'}</strong>
              <span>{origin(e)}</span>
              <span>
                <bdi>{e.station ?? '历史名称未知'}</bdi>
                <small className="vh-station-number" translate="no">
                  {e.workstationId}
                </small>
              </span>
            </li>
          ))}
        </ol>
      )}
      {events.pagination('发现历程分页')}
    </section>
  );
}
