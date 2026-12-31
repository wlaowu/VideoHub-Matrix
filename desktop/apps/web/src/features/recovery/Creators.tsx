import { useRef, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  ChevronDown,
  ChevronUp,
  Compass,
  Plus,
  Search,
  Users,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  TextField,
  SearchInput,
  Segmented,
  Pagination,
  Surface,
  StatusLabel,
} from '../../components/ui';
import type { Creator, Source } from '../../api/collection';
import { CatalogDetail, CatalogProgress } from './CatalogDetail';
import { href } from '../device/routes';
import { homepageId, previewStatus } from './catalog';
import { canSend, owns, type Workspace } from './useStation';

const labels: Record<Source, string> = {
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
  HOT: '榜单编号',
  SIMILAR: '种子博主 UID',
};
const examples = {
  SEARCH: '输入关键词或粘贴抖音主页链接',
  IMPORT: '输入数字 UID，保留前导零',
  HOT: '低粉爆款 1002 · 高完播率 1003 · 高涨粉率 1004',
  SIMILAR: '输入数字 UID，查找相似博主',
};
const pageSize = 12;

function ProfilePreview({
  workspace,
  id,
  onConfirm,
}: {
  workspace: Workspace;
  id: string;
  onConfirm: () => void;
}) {
  const { state, station, send, busy } = workspace;
  const preview = state?.preview;
  if (busy) return <p role="status">正在核对博主资料和归属…</p>;
  if (!state || !preview || preview.secUserId !== id)
    return <p role="status">预览已失效，请重新预览。</p>;
  const owner = state.creators.find((c) => c.uid === preview.uid)?.owner;
  const existing = workspace.assignments.some((a) => a.creatorUid === preview.uid);
  const status = previewStatus(preview, state.creators, station);
  const messages = {
    conflict: '身份待核对，不能添加采集。',
    blocked: '命中矩阵限制，禁止采集。',
    mine: '本机已添加，无需重复添加。',
    other: '已由其他工作站负责，无需重复添加。',
    available: existing ? '本机已分配，请同步后查看。' : '确认账号后添加到本机。',
  };
  const cmd = { action: 'claim', uid: preview.uid, source: 'IMPORT' } as const;
  return (
    <div className="collection-preview" role="status">
      <div className="collection-account">
        <AtSign size={20} />
        <div>
          <strong>{preview.displayName}</strong>
          <p translate="no">UID {preview.uid}</p>
        </div>
      </div>
      <div>
        <strong>
          归属 {owner ?? (existing ? '本工作站' : status === 'other' ? '其他工作站' : '未分配')}
        </strong>
        <p>{messages[status]}</p>
      </div>
      {status === 'available' && !existing && (
        <Button
          variant="primary"
          disabled={!canSend(workspace, cmd)}
          onClick={() => {
            onConfirm();
            send(cmd);
          }}
        >
          <Plus size={16} />
          添加采集
        </Button>
      )}
      {status === 'other' && <a href={href('creators')}>查看全部博主</a>}
      {(status === 'mine' || existing) && <a href={href('mine')}>查看我的博主</a>}
    </div>
  );
}
function inputError(mode: Source, query: string, id: string | null | undefined) {
  if (!query || id) return '';
  if (id === null) return '无法解析链接，请粘贴标准 HTTPS 抖音博主主页。';
  if (query.trim() !== query || /[\u0000-\u001f]/u.test(query)) return '请移除首尾空白或控制字符。';
  if (mode === 'HOT' && !['1002', '1003', '1004'].includes(query))
    return '可用榜单编号为 1002、1003、1004。';
  if (mode !== 'SEARCH' && !/^\d+$/.test(query)) return fields[mode] + '只能包含数字。';
  if (/^(HOT|SIMILAR):/i.test(query)) return '请选择热门发现或相似推荐后输入编号。';
  const prefix = mode === 'HOT' || mode === 'SIMILAR' ? mode + ':' : '';
  return new TextEncoder().encode(prefix + query).length > 256 ? '输入过长，请缩短后再试。' : '';
}

function Discovery({ workspace }: { workspace: Workspace }) {
  const [mode, setMode] = useState<Source>('SEARCH');
  const [inputs, setInputs] = useState({ SEARCH: '', IMPORT: '', HOT: '', SIMILAR: '' });
  const [requested, setRequested] = useState(false);
  const query = inputs[mode];
  const id = mode === 'SEARCH' ? homepageId(query) : undefined;
  const direct = mode === 'IMPORT';
  const { state, send, busy } = workspace;
  const existing = direct ? state?.creators.find((c) => c.uid === query) : undefined;
  const error = inputError(mode, query, id);
  const cmd = id
    ? ({ action: 'previewCreator', secUserId: id } as const)
    : mode === 'IMPORT'
      ? ({ action: 'claim', uid: query, source: mode } as const)
      : ({ action: 'search', query, source: mode } as const);
  const ready = !!query && !error && canSend(workspace, cmd);
  const mine = direct && workspace.assignments.some((a) => a.creatorUid === query);
  return (
    <Surface className="collection-discovery">
      <Segmented
        label="发现方式"
        options={modes}
        value={mode}
        onChange={(value) => {
          setRequested(false);
          setMode(value);
        }}
        disabled={busy}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          setRequested(!!id);
          send(cmd);
        }}
      >
        <TextField
          label={fields[mode]}
          value={query}
          error={error}
          disabled={busy}
          inputMode={mode === 'SEARCH' ? 'text' : 'numeric'}
          placeholder={examples[mode]}
          onChange={(e) => {
            setRequested(false);
            setInputs({ ...inputs, [mode]: e.target.value });
          }}
        />
        <Button variant="primary" type="submit" disabled={!ready}>
          {direct ? <Plus size={16} /> : <Search size={16} />}
          {direct ? '指定导入' : id ? '预览博主' : '搜索博主'}
        </Button>
      </form>
      {id && requested ? (
        <ProfilePreview workspace={workspace} id={id} onConfirm={() => setRequested(false)} />
      ) : (
        <p role="status">
          {id
            ? '预览仅核对账号和归属，不会自动添加采集。'
            : existing?.catalog?.blocked
              ? '命中矩阵限制，禁止采集。'
              : mine
                ? '已有本机分配，请在“我的博主”查看。'
                : existing?.owner
                  ? '已有归属，当前由 ' + existing.owner + ' 负责。'
                  : direct
                    ? '仅使用已核实的博主 UID。抖音号请通过主页链接查询。'
                    : '搜索或预览后再确认添加，浏览不会占用博主。'}
        </p>
      )}
    </Surface>
  );
}

function CreatorLine({ creator: c, workspace }: { creator: Creator; workspace: Workspace }) {
  const [expanded, setExpanded] = useState(false);
  const mine = owns(workspace, c);
  const assigned = workspace.assignments.some((a) => a.creatorUid === c.uid);
  const from = c.sources[c.sources.length - 1] ?? 'IMPORT';
  const cmd = { action: 'claim', uid: c.uid, source: from } as const;
  const match = workspace.state?.preview?.uid === c.uid;
  const other = !!c.workstationId && c.workstationId !== workspace.station;
  return (
    <li className="collection-row">
      <div className="collection-line">
        <div className="collection-account">
          <span className="collection-avatar" aria-hidden>
            <AtSign size={17} />
          </span>
          <div>
            <strong translate="no">{c.catalog?.displayName ?? c.uid}</strong>
            {c.catalog && <p translate="no">UID {c.uid}</p>}
            <p>
              {c.sources
                .map((s) => (s === 'IMPORT' && c.catalog ? '主页导入' : labels[s]))
                .join('、') || '暂无来源'}
            </p>
          </div>
        </div>
        <div>
          <strong>{mine ? '本工作站' : (c.owner ?? (other ? '其他工作站' : '未分配'))}</strong>
          <p>
            {other
              ? '已归他机'
              : mine
                ? '本机已添加'
                : assigned || c.workstationId
                  ? '待核验分配'
                  : '可认领'}
          </p>
        </div>
        <div className="collection-meta">
          {c.catalog ? <CatalogProgress catalog={c.catalog} /> : <p>未读取作品目录</p>}
          <p>历史完成 {c.completed} 次</p>
        </div>
        <div className="collection-tools">
          {c.catalog?.blocked ? (
            <StatusLabel tone="warning">禁止采集</StatusLabel>
          ) : mine ? (
            <a href={href('mine')}>
              我的博主 <ArrowRight size={14} />
            </a>
          ) : !other && !assigned && !c.workstationId ? (
            match ? (
              <span>请核对主页预览</span>
            ) : (
              <Button
                density="compact"
                aria-label={'添加采集 ' + c.uid}
                disabled={!canSend(workspace, cmd)}
                onClick={() => workspace.send(cmd)}
              >
                <Plus size={14} />
                添加采集
              </Button>
            )
          ) : null}
          {c.catalog && (
            <Button
              variant="row"
              density="compact"
              aria-label={'作品目录 ' + c.uid}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              作品目录{expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </Button>
          )}
        </div>
      </div>
      {expanded && c.catalog && <CatalogDetail creator={c} workspace={workspace} mine={mine} />}
    </li>
  );
}

export function Creators({
  workspace,
  page,
}: {
  workspace: Workspace;
  page: 'creators' | 'discover';
}) {
  const search = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState('');
  const [selected, setPage] = useState(1);
  const discover = page === 'discover';
  const term = filter.trim().toLowerCase();
  const rows = (workspace.state?.creators ?? [])
    .filter(
      (c) =>
        c.uid.includes(term) ||
        c.catalog?.displayName.toLowerCase().includes(term) ||
        c.owner?.toLowerCase().includes(term),
    )
    .sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0));
  const current = Math.min(selected, Math.max(1, Math.ceil(rows.length / pageSize)));
  return (
    <>
      {discover && <Discovery workspace={workspace} />}
      {workspace.state && (
        <Surface flush className="collection-list">
          <div className="collection-head">
            <h2>
              <Users size={18} />
              {discover ? '最近发现' : '矩阵博主'}
              <span aria-live="polite" aria-atomic="true">
                {rows.length}
              </span>
            </h2>
            {(!!workspace.state.creators.length || !!filter) && (
              <SearchInput
                ref={search}
                aria-label="按 UID 筛选博主"
                placeholder="筛选 UID、昵称或工作站"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(1);
                }}
              />
            )}
          </div>
          {rows.length ? (
            <>
              <div className="collection-columns collection-author-columns" aria-hidden="true">
                <span>博主 / 来源</span>
                <span>归属</span>
                <span>目录进度</span>
                <span>操作</span>
              </div>
              <ul>
                {rows.slice((current - 1) * pageSize, current * pageSize).map((c) => (
                  <CreatorLine key={c.uid} creator={c} workspace={workspace} />
                ))}
              </ul>
            </>
          ) : (
            <EmptyState
              icon={<Compass size={25} />}
              title={filter ? '没有匹配的博主' : '暂无博主记录'}
              description={
                filter ? '请调整筛选条件。' : '可用关键词发现博主，也可以直接导入抖音主页。'
              }
              actions={
                filter ? (
                  <Button
                    density="compact"
                    onClick={() => {
                      setFilter('');
                      search.current?.focus();
                      setPage(1);
                    }}
                  >
                    清空搜索
                  </Button>
                ) : !discover ? (
                  <a href={href('discover')}>前往发现页</a>
                ) : null
              }
            />
          )}
          {rows.length > pageSize && (
            <Pagination
              label="博主"
              pageSize={pageSize}
              total={rows.length}
              page={current}
              onChange={setPage}
            />
          )}
        </Surface>
      )}
    </>
  );
}
