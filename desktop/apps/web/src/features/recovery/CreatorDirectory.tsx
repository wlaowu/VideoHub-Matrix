import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, RefreshCw, Star, Users } from 'lucide-react';
import {
  Button,
  CheckboxInput,
  EmptyState,
  LoadingState,
  Notice,
  Pagination,
  SearchInput,
  SelectControl,
  StatusLabel,
  Surface,
} from '../../components/ui';
import { detailPage, directoryPage, releases, type DirectoryRow } from '../../api/creatorDirectory';
import { canSend, owns, type Workspace } from './useStation';
import { href } from '../device/routes';
const pageSize = 12;
const sources = { IMPORT: '指定导入', SEARCH: '关键词', SIMILAR: '相似推荐', HOT: '热榜' };
const screening = {
  PASSED: '初筛通过',
  FILTERED: '自动已过滤',
  PENDING: '待评估',
  REVIEW: '待审核',
};
const releaseState = {
  RELEASED: '已退回',
  BUSY: '仍有未决任务',
  STALE: '原分配已失效',
  BLOCKED: '受限，无法退回',
};
const filters = {
  ALL: '全部归属与状态',
  MINE: '本机负责',
  OTHER: '其他站负责',
  AVAILABLE: '可领取',
  FILTERED: '自动已过滤',
  REVIEW: '待审核',
  PAUSED: '已暂停',
};
const localTime = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false });
function SharedHistory({ row, workspace }: { row: DirectoryRow; workspace: Workspace }) {
  const [page, go] = useState(1);
  const [detail, setDetail] = useState<ReturnType<typeof detailPage.parse>>();
  const [failed, fail] = useState(false);
  const [generation, reload] = useState(0);
  const uid = row.uid;
  const read = workspace.read;
  useEffect(() => {
    let valid = true;
    fail(false);
    setDetail(undefined);
    read({ action: 'creatorDetail', creatorUid: uid, page, pageSize: 10 })
      .then((v) => {
        const value = detailPage.parse(v);
        if (value.creatorUid !== uid || value.page !== page || value.pageSize !== 10) throw Error();
        if (valid) setDetail(value);
      })
      .catch(() => {
        if (valid) fail(true);
      });
    return () => {
      valid = false;
    };
  }, [uid, page, read, generation, workspace.state]);
  if (failed)
    return (
      <Notice tone="error">
        未能核对历史记录。{' '}
        <Button density="compact" onClick={() => reload((g) => g + 1)}>
          重新读取
        </Button>
      </Notice>
    );
  if (!detail || detail.page !== page) return <LoadingState label="正在读取博主详情…" />;
  const a = detail.assessment;
  const tracking = row.control.tracking;
  return (
    <section className="directory-history" aria-label={'博主详情 ' + uid}>
      <div className="directory-facts">
        <span>已确认 {detail.total} 部作品</span>
        <span>重点关注 {detail.focus.length} 部</span>
        <span>待修复 {row.control.issues} 项</span>
        <span>
          {row.control.hasGap
            ? '目录有缺口'
            : row.control.lastCheckedAt
              ? '最近核对 ' + localTime(row.control.lastCheckedAt)
              : '尚无完整核对记录'}
        </span>
        {row.control.trackingPaused ? (
          <StatusLabel tone="warning">跟踪已暂停</StatusLabel>
        ) : tracking?.currentRunId ? (
          <StatusLabel tone="neutral">正在核对目录</StatusLabel>
        ) : tracking?.nextCheckAt != null ? (
          <span>下次核对参考时间 {localTime(tracking.nextCheckAt)}</span>
        ) : null}
      </div>
      {a && (
        <p>
          <strong>{screening[a.outcome]}</strong>　质量 {a.quality} · 适配 {a.fit} ·{' '}
          {a.workIds.length} 份样本　{[...a.topics, ...a.contentTypes].join('、')}　{a.reason}
        </p>
      )}
      {row.control.reason && <p>管理记录 · {row.control.reason}</p>}
      {detail.sources.length > 0 && (
        <details>
          <summary>
            <ChevronDown size={14} aria-hidden />
            发现历程 · 最近 {detail.sources.length} 条
          </summary>
          {detail.sources.map((h, i) => (
            <p key={h.createdAt + '-' + i}>
              {localTime(h.createdAt)} · {sources[h.source]} {h.first ? '首次发现' : ''}{' '}
              {h.keyword ?? h.seedWorkId ?? h.seedUid ?? h.boardId ?? h.workId} · 工作站{' '}
              {h.workstationId.slice(0, 8)}
            </p>
          ))}
        </details>
      )}
      {detail.focus.length > 0 && <p>重点作品　{detail.focus.join('、')}</p>}
      {detail.items.map((w) => (
        <div key={w.workId} className="directory-work">
          <div>
            <strong>{w.title ?? '标题待补充'}</strong>
            <p translate="no">{w.workId}</p>
          </div>
          <span>{w.publishedAt ? localTime(Date.parse(w.publishedAt)) : '发布时间未知'}</span>
          <span>{w.episode ? `第 ${w.episode} 集` : '集号未知'}</span>
          {detail.focus.includes(w.workId) ? (
            <StatusLabel tone="success">已关注</StatusLabel>
          ) : (
            <Button
              density="compact"
              variant="row"
              disabled={
                workspace.locked || row.control.blocked || row.control.screening === 'REVIEW'
              }
              aria-label={'关注作品 ' + w.workId}
              onClick={() =>
                workspace.send({ action: 'focusWork', creatorUid: uid, workId: w.workId })
              }
            >
              <Star size={14} />
              关注
            </Button>
          )}
        </div>
      ))}
      {detail.total > 10 && (
        <Pagination label="目录作品" page={page} total={detail.total} pageSize={10} onChange={go} />
      )}
    </section>
  );
}

export function CreatorDirectory({ workspace }: { workspace: Workspace }) {
  const searchBox = useRef<HTMLInputElement>(null);
  const [term, input] = useState('');
  const [page, go] = useState(1);
  const [filter, choose] = useState('ALL');
  const [source, select] = useState('ALL');
  const [generation, reload] = useState(0);
  const [failure, fail] = useState(false);
  const [expanded, expand] = useState('');
  const [checked, check] = useState<string[]>([]);
  const [loaded, store] = useState<{ key: string; data: ReturnType<typeof directoryPage.parse> }>();
  const read = workspace.read;
  const query = term.trim();
  const key = JSON.stringify([page, query, filter, source, generation]);
  const original = useRef(new Map<string, string>());
  const data = loaded?.key === key ? loaded.data : undefined;
  useEffect(() => {
    let valid = true;
    fail(false);
    store(undefined);
    const timer = setTimeout(
      () => {
        read({ action: 'directory', page, pageSize, filter, query, source })
          .then((value) => {
            const d = directoryPage.parse(value);
            if (
              d.page !== page ||
              d.pageSize !== pageSize ||
              d.items.some((c) => !!c.assignmentId && !owns(workspace, c))
            )
              throw Error();
            if (!valid) return;
            if (page > 1 && !d.items.length) {
              go(Math.max(1, Math.ceil(d.total / pageSize)));
              return;
            }
            store({ key, data: d });
          })
          .catch(() => {
            if (valid) fail(true);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [key, read, workspace.state]);
  function reset() {
    go(1);
    check([]);
    expand('');
  }
  const rows = data?.items ?? [];
  const mine = rows.filter((c) => owns(workspace, c));
  const chosen = mine.filter((c) => c.assignmentId && checked.includes(c.assignmentId));
  function release(selected: DirectoryRow[]) {
    const assignments = selected.flatMap((c) =>
      c.assignmentId ? [{ assignmentId: c.assignmentId, creatorUid: c.uid }] : [],
    );
    if (!assignments.length || workspace.locked) return;
    original.current = new Map(assignments.map((a) => [a.assignmentId, a.creatorUid]));
    check([]);
    workspace.send({ action: 'releaseAssignments', assignments });
  }
  const feedback = releases.safeParse(workspace.state?.local?.lastAction);
  return (
    <Surface flush className="collection-list creator-directory">
      <div className="collection-head">
        <h2>
          <Users size={18} />
          矩阵博主 <span aria-live="polite">{data?.total ?? '…'}</span>
        </h2>
        <div className="discovery-toolbar">
          <SearchInput
            ref={searchBox}
            value={term}
            aria-label="按 UID 筛选博主"
            placeholder="UID、昵称、抖音号或工作站…"
            maxLength={256}
            onChange={(e) => {
              input(e.target.value);
              reset();
            }}
          />
          <SelectControl
            aria-label="按来源筛选"
            density="compact"
            value={source}
            onValueChange={(v) => {
              select(v);
              reset();
            }}
          >
            <option value="ALL">全部来源</option>
            {Object.entries(sources).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </SelectControl>
          <SelectControl
            aria-label="归属与状态"
            density="compact"
            value={filter}
            onValueChange={(v) => {
              choose(v);
              reset();
            }}
          >
            {Object.entries(filters).map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </SelectControl>
          <Button
            density="compact"
            onClick={() => reload((v) => v + 1)}
            disabled={workspace.locked}
          >
            <RefreshCw size={14} />
            刷新目录
          </Button>
        </div>
      </div>
      {feedback.success && (
        <Notice announce>
          {feedback.data.results.map((r) => (
            <p key={r.assignmentId}>
              {original.current.get(r.assignmentId) ?? r.assignmentId.slice(0, 8)} ·{' '}
              {releaseState[r.state]}
            </p>
          ))}
        </Notice>
      )}
      {mine.length > 0 && (
        <div className="directory-selection">
          <label>
            <CheckboxInput
              disabled={workspace.locked}
              checked={chosen.length === mine.length}
              indeterminate={!!chosen.length && chosen.length < mine.length}
              onChange={(e) =>
                check(
                  e.target.checked
                    ? mine.flatMap((c) => (c.assignmentId ? [c.assignmentId] : []))
                    : [],
                )
              }
            />
            选择本页本机博主
          </label>
          <Button
            density="compact"
            disabled={workspace.locked || !chosen.length}
            onClick={() => release(chosen)}
          >
            批量退回 {chosen.length || ''}
          </Button>
          <span>保留本地素材与采集记录</span>
        </div>
      )}
      {failure ? (
        <Notice tone="error">当前无法核对矩阵目录，请刷新重试。</Notice>
      ) : !data ? (
        <LoadingState centered label="正在读取矩阵目录…" />
      ) : !rows.length ? (
        <EmptyState
          icon={<Users size={22} />}
          title="没有匹配的博主"
          description="可调整筛选条件，或前往发现博主。"
          actions={
            <Button
              onClick={() => {
                input('');
                choose('ALL');
                select('ALL');
                reset();
                searchBox.current?.focus();
              }}
            >
              清空筛选
            </Button>
          }
        />
      ) : (
        <ul className="directory-rows">
          {rows.map((c) => {
            const id = c.assignmentId;
            const from = c.sources.at(-1) ?? 'IMPORT';
            const cmd = { action: 'claim', uid: c.uid, source: from } as const;
            const active = expanded === c.uid;
            const restricted =
              c.control.blocked || c.control.screening === 'REVIEW' || c.catalog?.blocked;
            return (
              <li key={c.uid}>
                <div className="directory-row" data-expanded={active}>
                  <div className="directory-identity">
                    {id && (
                      <CheckboxInput
                        aria-label={'选择博主 ' + c.uid}
                        disabled={workspace.locked}
                        checked={checked.includes(id)}
                        onChange={(e) =>
                          check(
                            e.target.checked ? [...checked, id] : checked.filter((v) => v !== id),
                          )
                        }
                      />
                    )}
                    <div>
                      <strong>{c.catalog?.displayName ?? '昵称待核实'}</strong>
                      <p translate="no">UID {c.uid}</p>
                    </div>
                  </div>
                  <div>
                    {c.workstationId === workspace.station
                      ? '本工作站'
                      : (c.owner ?? (c.workstationId ? '已分配' : '未分配'))}
                    <p>{c.sources.map((s) => sources[s]).join(' · ') || '来源待核实'}</p>
                  </div>
                  <div>
                    <StatusLabel
                      tone={
                        restricted
                          ? 'warning'
                          : c.assessment?.outcome === 'PASSED'
                            ? 'success'
                            : 'neutral'
                      }
                    >
                      {c.control.blocked
                        ? '黑名单'
                        : c.control.screening === 'REVIEW'
                          ? '待审核'
                          : c.assessment
                            ? screening[c.assessment.outcome]
                            : c.control.screening === 'PASSED'
                              ? '已允许采集'
                              : '待评估'}
                    </StatusLabel>
                    <p>
                      {c.assessment
                        ? `质量 ${c.assessment.quality} · 适配 ${c.assessment.fit}`
                        : '暂无评级'}
                    </p>
                  </div>
                  <div>
                    {c.control.hasGap
                      ? '目录有缺口'
                      : c.catalog?.status === 'COMPLETE'
                        ? '已读完'
                        : c.catalog?.pages
                          ? `已读 ${c.catalog.pages} 页`
                          : '尚未读取'}
                    <p>{c.completed} 次采集记录</p>
                  </div>
                  <div className="collection-tools">
                    {id ? (
                      <>
                        <a href={href('mine')}>我的博主</a>
                        <Button
                          density="compact"
                          variant="row"
                          disabled={workspace.locked}
                          onClick={() => release([c])}
                        >
                          退回
                        </Button>
                      </>
                    ) : !c.workstationId && !restricted && c.eligible ? (
                      <Button
                        density="compact"
                        disabled={!canSend(workspace, cmd)}
                        onClick={() => workspace.send(cmd)}
                      >
                        添加采集
                      </Button>
                    ) : null}
                    <Button
                      variant="row"
                      density="compact"
                      aria-label={'博主详情 ' + c.uid}
                      aria-expanded={active}
                      onClick={() => expand(active ? '' : c.uid)}
                    >
                      <BookOpen size={14} />
                      详情{active ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </Button>
                  </div>
                </div>
                {active && <SharedHistory row={c} workspace={workspace} />}
              </li>
            );
          })}
        </ul>
      )}
      {data && data.total > pageSize && (
        <Pagination
          label="博主"
          pageSize={pageSize}
          total={data.total}
          page={page}
          onChange={(p) => {
            go(p);
            check([]);
            expand('');
          }}
        />
      )}
    </Surface>
  );
}
