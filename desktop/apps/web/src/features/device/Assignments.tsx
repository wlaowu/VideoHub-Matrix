import { stationLabel } from '../../api/device';
import { Fragment, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  ChevronDown,
  Compass,
  ChevronUp,
  ContactRound,
  CircleAlert,
  ListChecks,
  Music2,
  UserRound,
  Search,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  Pagination,
  SearchInput,
  Surface,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui';
import type { DeviceView } from '../../api/device';
import { href } from './routes';
import { creatorBlocked, owns, type Workspace } from '../recovery/useStation';
import { CatalogDetail } from '../recovery/CatalogDetail';
import { StationArt } from './StationArt';

const pageSize = 8;

function subscribeWidth(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

function visibleColumns() {
  return window.innerWidth <= 480 ? 2 : window.innerWidth <= 900 ? 3 : 4;
}

type Props = { snapshot: DeviceView; home?: boolean; info?: boolean; workspace?: Workspace };

export function AssignmentList({ snapshot: v, home, info, workspace }: Props) {
  const columns = useSyncExternalStore(subscribeWidth, visibleColumns, () => 4);
  const detailId = useId();
  const search = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(1);
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState('');
  const filter = query.trim().toLowerCase();
  const rows = v.assignments.filter(
    (a) =>
      a.creatorUid.includes(filter) ||
      a.assignmentId.toLowerCase().includes(filter) ||
      !!workspace?.state?.creators.some(
        (c) =>
          c.uid === a.creatorUid &&
          owns(workspace, c) &&
          (c.catalog?.displayName.toLowerCase().includes(filter) ||
            c.sources.some((s) =>
              ({ SEARCH: '关键词', IMPORT: '指定导入', HOT: '热门榜单', SIMILAR: '相似推荐' })[
                s
              ].includes(filter),
            )),
      ),
  );
  const page = Math.max(1, Math.min(selected, Math.ceil(rows.length / pageSize)));
  const connected = v.phase === 'CONNECTED';
  return (
    <Surface flush className="station-list" data-collect={!!workspace} data-info={!!info}>
      {!!v.assignments.length && (
        <div className="station-list-head">
          <h2>
            {connected
              ? info
                ? '本机任务分配'
                : home
                  ? '本机博主'
                  : '博主列表'
              : '上次确认的分配'}{' '}
            <span>{v.assignments.length}</span>
          </h2>
          <div className="station-search">
            <SearchInput
              ref={search}
              aria-label="搜索博主 UID 或分配编号"
              placeholder={info ? '搜索博主 UID 或分配编号…' : '搜索昵称、UID、来源或分配编号…'}
              value={query}
              onChange={(e) => {
                setQuery(e.currentTarget.value);
                setSelected(1);
                setOpened('');
              }}
            />
          </div>
          {home && connected && (
            <a className="station-find" href={href('discover')}>
              <Compass size={16} aria-hidden />
              发现博主
            </a>
          )}
        </div>
      )}
      {v.retired > 0 && (
        <p className="station-removed" role="status">
          已移出 {v.retired} 项，转派或撤销的原任务已暂停。
        </p>
      )}
      {rows.length ? (
        <div className="station-table" role="region" aria-label="本机任务分配" tabIndex={0}>
          <Table density="compact">
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="station-id-col">
                  {info ? '博主 UID' : '博主 / UID'}
                </TableHead>
                {columns >= 3 && (
                  <TableHead scope="col" className="station-source-col">
                    平台
                  </TableHead>
                )}
                {columns === 4 && (
                  <TableHead scope="col" className="station-owner-col">
                    {info ? '分配编号' : '归属'}
                  </TableHead>
                )}
                <TableHead scope="col" className="station-action-col">
                  操作
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice((page - 1) * pageSize, page * pageSize).map((a) => {
                const expanded = opened === a.assignmentId;
                const creator = workspace?.state?.creators.find(
                  (c) => c.uid === a.creatorUid && owns(workspace, c),
                );
                const catalog = creator?.catalog;
                return (
                  <Fragment key={a.assignmentId}>
                    <TableRow data-selected={expanded}>
                      <TableCell>
                        <div className="station-person">
                          <span aria-hidden="true">
                            {catalog?.displayName?.trim() ? (
                              Array.from(catalog.displayName.trim())[0].toUpperCase()
                            ) : (
                              <UserRound size={16} />
                            )}
                          </span>
                          <div>
                            {catalog && (
                              <strong className="station-author">{catalog.displayName}</strong>
                            )}
                            <bdi translate="no" title={a.creatorUid}>
                              {a.creatorUid}
                            </bdi>
                          </div>
                        </div>
                      </TableCell>
                      {columns >= 3 && (
                        <TableCell className="station-source-col">
                          <span className="station-platform">
                            <Music2 size={14} aria-hidden="true" />
                            抖音
                          </span>
                        </TableCell>
                      )}
                      {columns === 4 && (
                        <TableCell className="station-owner-col">
                          {info ? (
                            <bdi className="station-owner" translate="no">
                              {a.assignmentId}
                            </bdi>
                          ) : (
                            <span className="station-owner">本工作站</span>
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        <div className="station-actions">
                          {workspace &&
                            creator &&
                            (catalog ? (
                              <Button
                                density="compact"
                                variant="row"
                                aria-label={'作品目录 ' + creator.uid}
                                aria-expanded={expanded}
                                aria-controls={expanded ? detailId : undefined}
                                onClick={() => setOpened(expanded ? '' : a.assignmentId)}
                              >
                                <BookOpen size={14} aria-hidden="true" />
                                作品目录
                              </Button>
                            ) : (
                              <Button
                                density="compact"
                                variant="row"
                                aria-label={'立即采集 ' + creator.uid}
                                disabled={creatorBlocked(workspace, creator)}
                                onClick={() =>
                                  workspace.send({
                                    action: 'collectCreator',
                                    uid: creator.uid,
                                    assignmentId: a.assignmentId,
                                  })
                                }
                              >
                                立即采集
                              </Button>
                            ))}
                          <Button
                            density="compact"
                            variant="ghost"
                            aria-label={
                              (expanded ? '收起分配详情 ' : '查看分配详情 ') + a.creatorUid
                            }
                            aria-expanded={expanded}
                            aria-controls={expanded ? detailId : undefined}
                            onClick={() => setOpened(expanded ? '' : a.assignmentId)}
                          >
                            {expanded ? '收起' : '详情'}
                            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                    {expanded && (
                      <TableRow>
                        <TableCell id={detailId} colSpan={columns}>
                          <dl className="station-assignment">
                            <dt>博主 UID</dt>
                            <dd translate="no">{a.creatorUid}</dd>
                            <dt>平台</dt>
                            <dd>抖音</dd>
                            <dt>归属</dt>
                            <dd>{stationLabel(v)}</dd>
                            <dt>分配编号</dt>
                            <dd translate="no">{a.assignmentId}</dd>
                          </dl>
                          {workspace && creator && catalog && (
                            <CatalogDetail workspace={workspace} creator={creator} mine />
                          )}
                          {workspace && connected && !creator && (
                            <p>采集信息待核对，当前仅可查看分配。</p>
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : filter ? (
        <EmptyState
          icon={<Search />}
          title="未找到匹配的博主"
          description="请检查博主 UID 或分配编号。"
          actions={
            <Button
              density="compact"
              onClick={() => {
                setQuery('');
                setSelected(1);
                search.current?.focus();
              }}
            >
              清空搜索
            </Button>
          }
        />
      ) : (
        <div className="station-empty">
          <StationArt mode="empty" />
          <h2>{connected ? '还没有负责的博主' : '上次确认时暂无分配'}</h2>
          <p>
            {!connected
              ? '恢复连接后将重新核对本机归属。'
              : '通过关键词搜索博主，或粘贴抖音主页链接预览账号。'}
          </p>
          {connected && (
            <div className="station-empty-action">
              <Button
                variant="primary"
                onClick={() => {
                  window.location.hash = href('discover');
                }}
              >
                <Compass size={16} />
                发现博主
              </Button>
            </div>
          )}
        </div>
      )}
      {rows.length > pageSize && (
        <div className="station-pages">
          <Pagination
            label="任务分配"
            pageSize={pageSize}
            total={rows.length}
            page={page}
            onChange={(n) => {
              setSelected(n);
              setOpened('');
            }}
          />
        </div>
      )}
      {home && v.assignments.length > 0 && rows.length <= pageSize && (
        <div className="station-list-end">
          <span>
            {filter ? '匹配' : '共'} {rows.length} 位博主
          </span>
        </div>
      )}
    </Surface>
  );
}

// The overview reflects the same local snapshot as the task and exception lists.
// Missing or partial reads must never appear as a confirmed zero for this station.
export function Summary({
  snapshot: v,
  collection,
}: {
  snapshot: DeviceView;
  collection?: Workspace['state'];
}) {
  const current =
    v.phase === 'CONNECTED' && collection?.workstationId === v.workstationId
      ? collection
      : undefined;
  const active = current?.jobs.filter((job) => job.state === 'PENDING').length;
  const issues = current?.jobs.filter(
    (job) => job.state === 'FAILED' || job.state === 'REVIEW',
  ).length;
  const scope = current?.truncated ? ' · 当前快照' : '';
  return (
    <section className="station-summary" aria-label="分配概览">
      <a href={href('mine')}>
        <span className="station-summary-title">
          <ContactRound size={16} aria-hidden />
          {v.phase === 'CONNECTED' ? '已同步博主' : '上次确认的博主'}
        </span>
        <strong translate="no">{v.assignments.length}</strong>
        <span>
          查看我的博主 <ArrowRight size={14} aria-hidden />
        </span>
      </a>
      <a href={href('tasks')}>
        <span className="station-summary-title">
          <ListChecks size={16} aria-hidden />
          采集任务{scope}
        </span>
        <strong translate="no">{active ?? '—'}</strong>
        <span>
          {current ? '查看进行中' : '查看采集任务'} <ArrowRight size={14} aria-hidden />
        </span>
      </a>
      <a href={href('issues')} data-attention={!!issues}>
        <span className="station-summary-title">
          <CircleAlert size={16} aria-hidden />
          异常任务{scope}
        </span>
        <strong translate="no">{issues ?? '—'}</strong>
        <span>
          查看异常任务 <ArrowRight size={14} aria-hidden />
        </span>
      </a>
      <a href={href('info')}>
        <span className="station-summary-title">
          <Activity size={16} aria-hidden />
          最近心跳
        </span>
        {v.lastHeartbeat ? (
          <time dateTime={v.lastHeartbeat} translate="no">
            {new Date(v.lastHeartbeat).toLocaleString('zh-CN', { hour12: false })}
          </time>
        ) : (
          <span className="station-no-heartbeat">暂无记录</span>
        )}
        <span>
          查看工作站信息 <ArrowRight size={14} aria-hidden />
        </span>
      </a>
    </section>
  );
}
