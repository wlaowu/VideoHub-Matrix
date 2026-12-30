import { Fragment, useId, useState, useSyncExternalStore } from 'react';
import {
  ArrowRight,
  ChevronDown,
  Compass,
  ChevronUp,
  CircleUserRound,
  ContactRound,
  Music2,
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
import { href, rehearsal } from './routes';
import { StationArt } from './StationArt';

const pageSize = 8;

function subscribeWidth(notify: () => void) {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

function visibleColumns() {
  return window.innerWidth <= 480 ? 2 : window.innerWidth <= 900 ? 3 : 4;
}

type Props = { snapshot: DeviceView; home?: boolean; info?: boolean; practice?: boolean };

export function AssignmentList({ snapshot: v, home, info, practice: allowed }: Props) {
  const practice = allowed ? rehearsal : null;
  const columns = useSyncExternalStore(subscribeWidth, visibleColumns, () => 4);
  const detailId = useId();
  const [selected, setSelected] = useState(1);
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState('');
  const filter = query.trim().toLowerCase();
  const rows = v.assignments.filter(
    (a) => a.creatorUid.includes(filter) || a.assignmentId.toLowerCase().includes(filter),
  );
  const page = Math.max(1, Math.min(selected, Math.ceil(rows.length / pageSize)));
  const connected = v.phase === 'CONNECTED';
  return (
    <Surface flush className="station-list">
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
            {!home && <span>{v.assignments.length}</span>}
          </h2>
          <div className="station-search">
            <SearchInput
              aria-label="搜索博主 UID 或分配编号"
              placeholder="搜索博主 UID 或分配编号"
              value={query}
              onChange={(e) => {
                setQuery(e.currentTarget.value);
                setSelected(1);
                setOpened('');
              }}
            />
          </div>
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
                  博主 UID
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
                return (
                  <Fragment key={a.assignmentId}>
                    <TableRow>
                      <TableCell>
                        <div className="station-person">
                          <span aria-hidden="true">
                            <CircleUserRound size={20} />
                          </span>
                          <bdi translate="no">
                            {info || a.creatorUid.length <= 16
                              ? a.creatorUid
                              : a.creatorUid.slice(0, 6) + '…' + a.creatorUid.slice(-6)}
                          </bdi>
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
                        <Button
                          density="compact"
                          variant="row"
                          aria-label={(expanded ? '收起分配详情 ' : '查看分配详情 ') + a.creatorUid}
                          aria-expanded={expanded}
                          aria-controls={expanded ? detailId : undefined}
                          onClick={() => setOpened(expanded ? '' : a.assignmentId)}
                        >
                          {expanded ? '收起' : '详情'}
                          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </Button>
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
                            <dd>{v.deviceName}</dd>
                            <dt>分配编号</dt>
                            <dd translate="no">{a.assignmentId}</dd>
                          </dl>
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
              }}
            >
              清空搜索
            </Button>
          }
        />
      ) : (
        <div className="station-empty">
          <StationArt mode="empty" />
          <h3>{connected ? '还没有负责的博主' : '上次确认时暂无分配'}</h3>
          <p>
            {!connected
              ? '恢复连接后将重新核对本机归属。'
              : practice
                ? practice.description
                : '前往“发现博主”，了解如何搜索博主或导入主页。'}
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
                {practice?.enter ?? '发现博主'}
              </Button>
              {practice && <small>{practice.note}</small>}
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
          <span>共 {rows.length} 位博主</span>
          {connected && (
            <a href={href('discover')}>
              <Compass size={15} />
              {practice?.enter ?? '发现博主'}
            </a>
          )}
        </div>
      )}
    </Surface>
  );
}

export function Summary({ snapshot: v }: { snapshot: DeviceView }) {
  return (
    <section className="station-summary" aria-label="分配概览">
      <div>
        <div className="station-summary-title">
          <ContactRound size={17} />
          {v.phase === 'CONNECTED' ? '已同步博主' : '上次确认的博主'}
        </div>
        <div className="station-count">
          <strong>{v.assignments.length}</strong> 位
        </div>
        <a href={href('mine')}>
          查看我的博主 <ArrowRight size={15} />
        </a>
      </div>
      <StationArt mode="paired" />
    </section>
  );
}
