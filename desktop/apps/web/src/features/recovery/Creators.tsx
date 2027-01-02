import { useRef, useState } from 'react';
import { ArrowRight, AtSign, ChevronDown, ChevronUp, Compass, Plus, Users } from 'lucide-react';
import {
  Button,
  EmptyState,
  SearchInput,
  Segmented,
  Pagination,
  Surface,
  StatusLabel,
} from '../../components/ui';
import type { Creator } from '../../api/collection';
import { CreatorDirectory } from './CreatorDirectory';
import { CatalogDetail, CatalogProgress } from './CatalogDetail';
import { href } from '../device/routes';
import { canSend, owns, type Workspace } from './useStation';
import { Discovery, boards, labels } from './Discovery';
const pageSize = 12;
function CreatorLine({ creator: c, workspace }: { creator: Creator; workspace: Workspace }) {
  const [expanded, setExpanded] = useState(false);
  const mine = owns(workspace, c);
  const assigned = workspace.assignments.some((a) => a.creatorUid === c.uid);
  const from = c.sources[c.sources.length - 1] ?? 'IMPORT';
  const cmd = { action: 'claim', uid: c.uid, source: from } as const;
  const leads =
    workspace.state?.local?.pages.flatMap((p) =>
      p.hits.filter((h) => h.uid === c.uid).map((h) => ({ ...h, topic: p.query })),
    ) ?? [];
  const topics = Array.from(
    new Set(
      leads.map(
        (h) =>
          boards.find((b) => 'HOT:' + b.value === h.topic)?.label ??
          h.topic.replace(/^SIMILAR:/, '相似 · '),
      ),
    ),
  );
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
          {c.catalog ? (
            <CatalogProgress
              catalog={c.catalog}
              gap={workspace.state?.local?.tracking.some((t) => t.uid === c.uid && t.gapCount > 0)}
            />
          ) : (
            <p>未读取作品目录</p>
          )}
          <p>历史完成 {c.completed} 次</p>
          {leads.length > 0 && (
            <details>
              <summary>
                命中 {new Set(leads.map((h) => h.workId)).size} 部作品
                <ChevronDown size={14} aria-hidden />
              </summary>
              <p>{topics.join('、')}</p>
              {Array.from(new Set(leads.map((h) => h.workId))).map((id) => (
                <div key={id} className="discovery-toolbar">
                  <p>作品 {id}</p>
                  <Button
                    density="compact"
                    onClick={() =>
                      workspace.send({ action: 'focusWork', creatorUid: c.uid, workId: id })
                    }
                  >
                    聚焦作品
                  </Button>
                </div>
              ))}
              <p>主页 {leads[0].secUserId}</p>
              {leads[0].account && <p>抖音号 {leads[0].account}</p>}
            </details>
          )}
        </div>
        <div className="collection-tools">
          {c.catalog?.blocked ? (
            <StatusLabel tone="warning">禁止采集</StatusLabel>
          ) : mine ? (
            <>
              <a href={href('mine')}>
                我的博主 <ArrowRight size={14} />
              </a>
              {c.assignmentId && (
                <Button
                  density="compact"
                  variant="row"
                  onClick={() =>
                    workspace.send({
                      action: 'releaseAssignments',
                      assignments: [{ creatorUid: c.uid, assignmentId: c.assignmentId! }],
                    })
                  }
                >
                  释放分配
                </Button>
              )}
            </>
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
  const [source, setSource] = useState('ALL');
  const [filter, setFilter] = useState('');
  const [selected, setPage] = useState(1);
  const discover = page === 'discover';
  if (!discover && workspace.state?.local && workspace.state.provider !== 'disabled')
    return <CreatorDirectory workspace={workspace} key={workspace.station} />;
  const term = filter.trim().toLowerCase();
  const rows = (workspace.state?.creators ?? [])
    .filter((c) => source === 'ALL' || c.sources.some((s) => s === source))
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
      {discover && <Discovery key={workspace.station} workspace={workspace} />}
      {workspace.state && (
        <Surface flush className="collection-list">
          {!discover && (
            <div className="collection-head">
              <Segmented
                label="按来源筛选"
                value={source}
                options={[
                  { value: 'ALL', label: '全部来源' },
                  ...Object.entries(labels).map(([value, label]) => ({ value, label })),
                ]}
                onChange={(v) => {
                  setSource(v);
                  setPage(1);
                }}
              />
            </div>
          )}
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
