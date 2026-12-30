import { Fragment, useState } from 'react';
import { Clock3, Plus, Search, Settings2, Users } from 'lucide-react';
import {
  Button,
  TextField,
  SearchInput,
  Segmented,
  Toggle,
  Pagination,
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableCell,
  TableRow,
} from '../../components/ui';
import { CatalogDetail, CatalogProgress } from './CatalogDetail';
import { homepageId, previewStatus } from './catalog';
import {
  creatorBlocked,
  previewBlocked,
  type Creator,
  type Source,
  type Workspace,
} from './useStation';

const labels: Record<Source | 'IMPORT', string> = {
  SEARCH: '关键词',
  IMPORT: '指定 UID',
  HOT: '热门发现',
  SIMILAR: '相似推荐',
};
const modes = (['SEARCH', 'IMPORT', 'HOT', 'SIMILAR'] as const).map((value) => ({
  value,
  label: labels[value],
}));
const fields = {
  SEARCH: '搜索关键词',
  IMPORT: '博主 UID',
  HOT: '热门主题',
  SIMILAR: '相似推荐种子',
};
const pageSize = 15;

function ProfilePreview({
  workspace,
  id,
  onConfirm,
}: {
  workspace: Workspace;
  id: string;
  onConfirm: () => void;
}) {
  const { preview, state, online, locked, station, send } = workspace;
  if (workspace.busy) return <p role="status">正在核对博主资料和归属…</p>;
  if (!preview || preview.secUserId !== id || !online)
    return <p role="status">预览失效或身份待核对，请重新预览。</p>;
  const creators = state?.creators ?? [];
  const status = previewStatus(preview, creators, station);
  const owner = creators.find((c) => c.uid === preview.uid)?.owner;
  const messages = {
    conflict: '身份待核对，不能添加采集。',
    blocked: '命中矩阵限制，禁止采集。',
    mine: '本机已添加，无需重复添加。',
    other: '已由其他工作站负责，无需重复添加。',
    available: '确认账号后添加到本机。',
  };
  return (
    <div className="rc-preview" role="status">
      <div>
        <strong>{preview.displayName}</strong>
        <p translate="no">UID {preview.uid}</p>
      </div>
      <div>
        归属 {owner ?? '未分配'}
        <p>{messages[status]}</p>
      </div>
      {status === 'available' && (
        <Button
          variant="primary"
          disabled={locked}
          onClick={() => {
            onConfirm();
            send({ action: 'claim', body: { uid: preview.uid }, preview });
          }}
        >
          <Plus size={16} />
          添加采集
        </Button>
      )}
      {status === 'other' && (
        <a href={workspace.embedded ? '#station/creators' : '#recovery/creators'}>查看全部博主</a>
      )}
      {status === 'mine' && (
        <a href={workspace.embedded ? '#station/practice-mine' : '#recovery/mine'}>
          {workspace.embedded ? '查看演练博主' : '查看我的博主'}
        </a>
      )}
    </div>
  );
}

function inputError(
  query: string,
  id: string | null | undefined,
  direct: boolean,
  restricted: boolean,
) {
  if (!query || id) return '';
  if (id === null) return '无法解析链接，请粘贴标准 HTTPS 抖音博主主页。';
  if (restricted) return '命中矩阵限制，禁止采集。';
  if (direct && !/^\d+$/.test(query)) return 'UID 只能包含数字。';
  if (query.trim() !== query || /[\u0000-\u001f]/u.test(query)) return '请移除首尾空白或控制字符。';
  return new TextEncoder().encode(query).length > 256 ? '输入过长，请缩短后再试。' : '';
}

function Discovery({ workspace }: { workspace: Workspace }) {
  const [mode, setMode] = useState<keyof typeof labels>('SEARCH');
  const [inputs, setInputs] = useState({ SEARCH: '', IMPORT: '', HOT: '', SIMILAR: '' });
  const [requested, setRequested] = useState(false);
  const query = inputs[mode];
  const id = mode === 'SEARCH' ? homepageId(query) : undefined;
  const direct = mode === 'IMPORT';
  const { state, locked, online, blocked, send } = workspace;
  const existing = direct ? state?.creators?.find((c) => c.uid === query) : undefined;
  const error = inputError(query, id, direct, !!existing?.catalog?.blocked);
  const canSubmit = direct ? !locked && online : id ? !previewBlocked(workspace, id) : !blocked;
  const ready = !!query && !error && canSubmit;
  return (
    <section className="rc-box rc-discovery">
      <Segmented
        label="发现方式"
        options={modes}
        value={mode}
        onChange={(value) => {
          setRequested(false);
          setMode(value);
        }}
        disabled={workspace.busy}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          if (id) {
            setRequested(true);
            send({ action: 'previewCreator', body: { secUserId: id } });
            return;
          }
          send(
            mode === 'IMPORT'
              ? { action: 'claim', body: { uid: query } }
              : { action: 'search', body: { query, source: mode } },
          );
        }}
      >
        <TextField
          label={fields[mode]}
          value={query}
          error={error}
          disabled={workspace.busy}
          inputMode={direct ? 'numeric' : 'text'}
          placeholder={
            direct
              ? '输入数字 UID，保留前导零'
              : mode === 'SEARCH'
                ? '输入关键词或粘贴抖音主页链接'
                : '输入' + fields[mode]
          }
          onChange={(e) => {
            setRequested(false);
            setInputs({ ...inputs, [mode]: e.target.value });
          }}
        />
        <Button variant="primary" type="submit" disabled={!ready}>
          {direct ? <Plus size={16} /> : <Search size={16} />}
          {direct ? '指定导入' : id ? '预览博主' : '模拟发现'}
        </Button>
      </form>
      {id && requested ? (
        <ProfilePreview workspace={workspace} id={id} onConfirm={() => setRequested(false)} />
      ) : (
        <p role="status">
          {id
            ? '预览仅核对账号和归属，不会自动添加采集。'
            : existing
              ? '矩阵已有此博主，' +
                (existing.owner
                  ? '归属 ' + existing.owner + '，重复添加不会创建新任务。'
                  : '尚未分配。')
              : direct
                ? '按 UID 添加到本机。重复添加只核对已有归属。'
                : '发现结果汇入矩阵共享库。浏览不会自动添加采集。'}
        </p>
      )}
    </section>
  );
}

function Progress({ creator, workspace }: { creator: Creator; workspace: Workspace }) {
  const job =
    creator.owner === workspace.station &&
    workspace.state?.jobs.find((j) => j.uid === creator.uid && !j.done);
  if (!job && creator.catalog) return null;
  if (job)
    return (
      <>
        {creator.catalog && ' · '}
        {job.settled ? '异常已核账' : job.fault ? '异常待核对' : job.sent ? '等待回执' : '等待执行'}
      </>
    );
  return (
    <>
      {!creator.owner
        ? '未分配'
        : creator.owner !== workspace.station
          ? '由其他站管理'
          : creator.completed
            ? '已有采集记录'
            : '暂无进度'}
    </>
  );
}

function RowAction({
  creator,
  workspace,
  mine,
}: {
  creator: Creator;
  workspace: Workspace;
  mine: boolean;
}) {
  const { uid, assignmentId, owner } = creator;
  const { station, send, locked, online } = workspace;
  if (!owner && workspace.state?.preview?.uid === uid) return <span>请核对主页预览</span>;
  if (!owner)
    return (
      <Button
        density="compact"
        aria-label={'添加采集 ' + uid}
        disabled={locked || !online}
        onClick={() => send({ action: 'claim', body: { uid } })}
      >
        添加采集
      </Button>
    );
  if (!mine) return <span>{owner === station ? '已添加' : '已归他机'}</span>;
  if (owner !== station || !assignmentId?.trim()) return <span>待核验分配</span>;
  return (
    <Button
      density="compact"
      aria-label={'立即采集 ' + uid}
      disabled={creatorBlocked(workspace, creator)}
      onClick={() => send({ action: 'collectCreator', body: { uid, assignmentId } })}
    >
      立即采集
    </Button>
  );
}

function CreatorList({
  workspace,
  rows,
  mine,
  discover,
}: {
  workspace: Workspace;
  rows: Creator[];
  mine: boolean;
  discover: boolean;
}) {
  const [opened, setOpened] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const filtered = rows
    .filter((c) => c.uid.includes(filter.trim()))
    .sort((a, b) => b.lastSeen - a.lastSeen);
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  return (
    <section className="rc-box rc-creators">
      <div className="rc-list-title">
        <h2>
          <Users size={18} />
          {mine ? '本机归属' : discover ? '最近发现' : '矩阵共享库'}
          <span>{filtered.length}</span>
        </h2>
        <SearchInput
          aria-label="按 UID 筛选博主"
          placeholder="按 UID 筛选"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setPage(1);
          }}
        />
      </div>
      {visible.length ? (
        <>
          <div className="rc-table" tabIndex={0} role="region" aria-label="博主列表">
            <Table density="compact">
              <TableHeader>
                <TableRow>
                  {[
                    '博主 UID / 来源',
                    '归属工作站',
                    '采集进度',
                    '历史完成',
                    'AI 评级',
                    '最近发现',
                    '操作',
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((c) => (
                  <Fragment key={c.uid}>
                    <TableRow>
                      <TableCell>
                        {c.catalog ? (
                          <>
                            <strong>{c.catalog.displayName}</strong>
                            <p className="rc-account-id" translate="no">
                              {c.uid}
                            </p>
                          </>
                        ) : (
                          <strong translate="no">{c.uid}</strong>
                        )}
                        <p>
                          {c.sources
                            .map((source) =>
                              c.catalog && source === 'IMPORT'
                                ? '主页导入'
                                : (modes.find((m) => m.value === source)?.label ?? '未知来源'),
                            )
                            .join('、') || '暂无来源'}
                        </p>
                      </TableCell>
                      <TableCell>{c.owner ?? '未分配'}</TableCell>
                      <TableCell>
                        {c.catalog && <CatalogProgress catalog={c.catalog} />}
                        <Progress creator={c} workspace={workspace} />
                      </TableCell>
                      <TableCell>
                        {Number.isSafeInteger(c.completed) ? c.completed + ' 次' : '暂无记录'}
                      </TableCell>
                      <TableCell>暂无评级</TableCell>
                      <TableCell>
                        {c.lastSeen
                          ? new Date(c.lastSeen).toLocaleString('zh-CN', { hour12: false })
                          : '—'}
                      </TableCell>
                      <TableCell>
                        {c.catalog ? (
                          <Button
                            density="compact"
                            aria-expanded={opened === c.uid}
                            aria-label={'作品目录 ' + c.uid}
                            onClick={() => setOpened(opened === c.uid ? '' : c.uid)}
                          >
                            作品目录
                          </Button>
                        ) : (
                          <RowAction creator={c} workspace={workspace} mine={mine} />
                        )}
                      </TableCell>
                    </TableRow>
                    {c.catalog && opened === c.uid && (
                      <TableRow>
                        <TableCell colSpan={7}>
                          <CatalogDetail creator={c} workspace={workspace} mine={mine} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
          {filtered.length > pageSize && (
            <Pagination
              label="博主"
              pageSize={pageSize}
              total={filtered.length}
              page={current}
              onChange={setPage}
            />
          )}
        </>
      ) : (
        <div className="rc-empty">
          <Users size={30} />
          <strong>{filter ? '没有匹配的博主' : mine ? '本机暂无博主' : '矩阵暂无博主'}</strong>
          {!discover && !filter && (
            <a href={workspace.embedded ? '#station/discover' : '#recovery/discover'}>前往发现页</a>
          )}
        </div>
      )}
    </section>
  );
}

export function Creators({ workspace, route }: { workspace: Workspace; route: string }) {
  const { state, station, send, locked, online } = workspace;
  if (!state) return <p role="status">等待站点快照</p>;
  if (route === '#recovery/settings') {
    const auto = state.settings?.autoCollect;
    return (
      <section className="rc-box rc-settings">
        <h2>
          <Settings2 size={18} />
          新增归属
        </h2>
        {typeof auto === 'boolean' ? (
          <Toggle
            label="首次添加后自动采集"
            hint="仅对新归属生效。重复添加、查看和筛选不会触发采集。"
            checked={auto}
            disabled={locked || !online}
            onChange={(e) => send({ action: 'settings', body: { autoCollect: e.target.checked } })}
          />
        ) : (
          <p>当前调试服务未提供采集设置。</p>
        )}
        {state.stations?.map((item) => (
          <div className="rc-station-row" key={item.name}>
            <strong>
              {item.name}
              {station === item.name ? ' · 当前' : ''}
            </strong>
            <span>{item.disabled ? '已禁用' : item.offline ? '已断网' : '已启用'}</span>
            <span>{item.creators} 位博主</span>
            <span>
              <Clock3 size={14} />{' '}
              {item.beat
                ? '最近心跳 ' + new Date(item.beat).toLocaleTimeString('zh-CN')
                : '暂无心跳'}
            </span>
          </div>
        ))}
      </section>
    );
  }
  if (!state.creators) return <p role="status">当前调试服务未提供博主数据。</p>;
  const mine = route === '#recovery/mine';
  const discover = route === '#recovery/discover';
  const rows = state.creators.filter((c) => !mine || c.owner === station);
  return (
    <div className="rc-library">
      {discover && <Discovery workspace={workspace} />}
      <CreatorList workspace={workspace} rows={rows} mine={mine} discover={discover} />
    </div>
  );
}
