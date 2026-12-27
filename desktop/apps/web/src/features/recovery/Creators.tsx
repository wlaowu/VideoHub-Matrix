import { useState } from 'react';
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
import type { Creator, Source, Workspace } from './useStation';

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

function Discovery({ workspace }: { workspace: Workspace }) {
  const [mode, setMode] = useState<keyof typeof labels>('SEARCH');
  const [inputs, setInputs] = useState({ SEARCH: '', IMPORT: '', HOT: '', SIMILAR: '' });
  const query = inputs[mode];
  const direct = mode === 'IMPORT';
  const { state, locked, online, blocked, send } = workspace;
  const existing = direct && state?.creators?.find((c) => c.uid === query);
  const error = !query
    ? ''
    : direct && !/^\d+$/.test(query)
      ? 'UID 只能包含数字。'
      : query.trim() !== query || /[\u0000-\u001f]/u.test(query)
        ? '请移除首尾空白或控制字符。'
        : new TextEncoder().encode(query).length > 256
          ? '输入过长，请缩短后再试。'
          : '';
  const ready = !!query && !error && (direct ? !locked && online : !blocked);
  return (
    <section className="rc-box rc-discovery">
      <Segmented
        label="发现方式"
        options={modes}
        value={mode}
        onChange={setMode}
        disabled={workspace.busy}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready)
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
          placeholder={direct ? '输入数字 UID，保留前导零' : '输入' + fields[mode]}
          onChange={(e) => setInputs({ ...inputs, [mode]: e.target.value })}
        />
        <Button variant="primary" type="submit" disabled={!ready}>
          {direct ? <Plus size={16} /> : <Search size={16} />}
          {direct ? '指定导入' : '模拟发现'}
        </Button>
      </form>
      <p role="status">
        {existing
          ? '矩阵已有此博主，' +
            (existing.owner
              ? '归属 ' + existing.owner + '，重复添加不会创建新任务。'
              : '尚未分配。')
          : direct
            ? '按 UID 添加到本机。重复添加只核对已有归属。'
            : '发现结果汇入矩阵共享库。浏览不会自动添加采集。'}
      </p>
    </section>
  );
}

function Progress({ creator, workspace }: { creator: Creator; workspace: Workspace }) {
  const job =
    creator.owner === workspace.station &&
    workspace.state?.jobs.find((j) => j.uid === creator.uid && !j.done);
  if (job)
    return (
      <>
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
  const { station, send, locked, online, blocked } = workspace;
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
      disabled={blocked}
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
                  <TableRow key={c.uid}>
                    <TableCell>
                      <strong translate="no">{c.uid}</strong>
                      <p>
                        {c.sources
                          .map(
                            (source) => modes.find((m) => m.value === source)?.label ?? '未知来源',
                          )
                          .join('、') || '暂无来源'}
                      </p>
                    </TableCell>
                    <TableCell>{c.owner ?? '未分配'}</TableCell>
                    <TableCell>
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
                      <RowAction creator={c} workspace={workspace} mine={mine} />
                    </TableCell>
                  </TableRow>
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
          {!discover && !filter && <a href="#recovery/discover">前往发现页</a>}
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
