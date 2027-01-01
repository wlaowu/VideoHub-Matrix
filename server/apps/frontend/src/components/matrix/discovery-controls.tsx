'use client';
import { useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Input, Select } from '@gitroom/frontend/components/matrix/ui';
import { collectionPath, date, money, sourceNames, type Creator } from './collection-data';
import { sourceQuery } from './station-query';
import './discovery-controls.css';

type Strategy = {
  version: 1;
  revision: number;
  keywords: string[];
  topics: string[];
  days: number;
  sampleSize: number;
  automatic: boolean;
  similar: boolean;
  hot: boolean;
  rules: string;
  prompt: string;
};
type Stats = {
  source: string;
  discovered: number;
  passedEvents: number;
  cohortPassed: number;
  passRate: number | null;
  laterHits: number;
  downloads: number | null;
  ingested: number | null;
  actualUsdMicros: string | null;
};
type Range = 'today' | 'week' | 'all';
type Summary = { strategy: Strategy; stats: Record<Range, Stats[]> & { asOf: string } };
type Issue = { executionId: string; itemIndex: number; itemCount: number; reason: string };
function useRead<T>(path: string | null) {
  const request = useFetch();
  return useSWR<T>(
    path ? collectionPath + path : null,
    async (url) => {
      const r = await request(url, { method: 'GET', cache: 'no-store' });
      if (!r.ok) throw Error();
      return r.json();
    },
    { shouldRetryOnError: false, revalidateOnMount: true },
  );
}
function useSave() {
  const request = useFetch();
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function submit(path: string, input: object) {
    if (busy) return false;
    setBusy(true);
    setMessage('');
    try {
      const res = await request(collectionPath + path, {
        method: 'POST',
        body: JSON.stringify(input),
      });
      if (!res.ok) {
        setMessage(
          res.status === 409
            ? '记录已变化，请刷新后重新核对。'
            : res.status === 403
            ? '当前权限或策略不允许此操作。'
            : '请检查填写的内容。',
        );
        return false;
      }
      await mutate(sourceQuery);
      setMessage(path === '/strategy' ? '发现策略已保存。' : '已更新该博主。');
      return true;
    } catch {
      setMessage('结果未确认，请刷新核对。');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, message, submit };
}
export function DiscoveryTools() {
  const [range, select] = useState<Range>('today');
  const { data, error, mutate } = useRead<Summary>('/discovery');
  if (error)
    return (
      <div role="alert">
        无法读取发现策略。
        <Button secondary onClick={() => void mutate()}>
          重新读取
        </Button>
      </div>
    );
  if (!data) return <p role="status">正在核对发现记录…</p>;
  return (
    <section className="vh-dash" aria-label="矩阵发现成效">
      <div className="vh-row">
        <h3>来源贡献</h3>
        <Select
          disableForm
          hideErrors
          name="period"
          label=""
          aria-label="统计范围"
          value={range}
          onChange={(e) => select(e.target.value as Range)}
        >
          <option value="today">今日</option>
          <option value="week">近 7 天</option>
          <option value="all">累计</option>
        </Select>
      </div>
      <div className="vh-dash-metrics">
        {data.stats[range].map((row) => (
          <section key={row.source}>
            <b>{sourceNames[row.source]}</b>
            <strong>
              {row.discovered} <small>新增</small>
            </strong>
            <div>
              同批通过 {row.cohortPassed} ·{' '}
              {row.passRate === null ? '—' : (row.passRate * 100).toFixed(1) + '%'}
            </div>
            <div>期间首次通过 {row.passedEvents}</div>
            <div>
              <span>后续命中</span> {row.laterHits}
            </div>
            <div>来源实扣 {money(row.actualUsdMicros)}</div>
          </section>
        ))}
      </div>
      <p className="vh-muted">
        截至{' '}
        {new Date(data.stats.asOf).toLocaleString('zh-CN', {
          hour12: false,
          timeZone: 'Asia/Shanghai',
        })}
        （北京时间）。同批通过率按本期新增博主计算。按来源执行去重，实扣凭证不完整时显示「—」。下载和入库待接入。
      </p>
      <Editor current={data.strategy} />
    </section>
  );
}
function Editor({ current }: { current: Strategy }) {
  const [edit, set] = useState<Strategy>();
  const { busy, submit, message } = useSave();
  const value = edit ?? current;
  const [words, setWords] = useState<{ topics: string; keywords: string }>();
  const lists = words ?? { topics: value.topics.join('、'), keywords: value.keywords.join('、') };
  const parse = (raw: string) =>
    Array.from(
      new Set(
        raw
          .split(/[、，,]/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
  const reset = () => {
    set(undefined);
    setWords(undefined);
  };
  const change = (data: Partial<Strategy>) => set({ ...value, ...data });
  const stale = current.revision !== value.revision;
  return (
    <section className="vh-strategy" aria-label="发现策略">
      <h3>矩阵发现策略</h3>
      <div className="vh-dash-form">
        {(['topics', 'keywords'] as const).map((k) => (
          <Input
            key={k}
            label={k === 'topics' ? '题材' : '搜索关键词'}
            placeholder="多项用顿号分隔"
            disableForm
            removeError
            name={k}
            value={lists[k]}
            onChange={(e) => {
              change({});
              setWords({ ...lists, [k]: e.target.value });
            }}
          />
        ))}
        {(['days', 'sampleSize'] as const).map((k) => (
          <Input
            key={k}
            type="number"
            disableForm
            removeError
            name={k}
            label={k === 'days' ? '增量周期（天）' : '初筛样本数（1–20）'}
            value={value[k] || ''}
            onChange={(e) => change({ [k]: Number(e.target.value) })}
          />
        ))}
        {(['automatic', 'similar', 'hot'] as const).map((k, i) => (
          <Select
            key={k}
            disableForm
            hideErrors
            name={k}
            label={['自动发现', '相似推荐', '热门追踪'][i]}
            value={String(value[k])}
            onChange={(e) => change({ [k]: e.target.value === 'true' })}
          >
            <option value="true">开启</option>
            <option value="false">关闭</option>
          </Select>
        ))}
      </div>
      {(['rules', 'prompt'] as const).map((k) => (
        <Input
          key={k}
          label={k === 'rules' ? '筛选规则' : '初筛提示词'}
          disableForm
          removeError
          name={k}
          maxLength={8192}
          value={value[k]}
          onChange={(e) => change({ [k]: e.target.value })}
        />
      ))}
      <div className="vh-row">
        <Button
          disabled={
            busy ||
            !edit ||
            stale ||
            !Number.isInteger(value.days) ||
            value.days < 1 ||
            value.days > 3650 ||
            !Number.isInteger(value.sampleSize) ||
            value.sampleSize < 1 ||
            value.sampleSize > 20
          }
          onClick={async () => {
            if (
              await submit('/strategy', {
                ...value,
                topics: parse(lists.topics),
                keywords: parse(lists.keywords),
              })
            )
              reset();
          }}
        >
          保存发现策略
        </Button>
        <Button secondary disabled={busy || !edit} onClick={reset}>
          放弃修改
        </Button>
        <span role="status">{stale ? '策略已更新，请放弃旧修改后重新核对。' : message}</span>
      </div>
    </section>
  );
}
const labels = { BLOCK: '加入黑名单', REVIEW: '转待审核', RESTORE: '恢复采集', PASS: '通过初筛' };
type Action = keyof typeof labels;
export function CreatorControls({ row }: { row: Creator }) {
  const c = row.control!;
  const [pending, choose] = useState<Action>();
  const [reason, input] = useState('');
  const { submit, message, busy } = useSave();
  const { data, error } = useRead<{ items: Issue[] }>(
    c.issues ? '/issues?uid=' + encodeURIComponent(row.uid) : null,
  );
  const stopped = c.blocked || c.screening === 'REVIEW';
  const actions: Action[] = c.blocked
    ? ['RESTORE']
    : stopped
    ? ['RESTORE', 'BLOCK']
    : c.screening === 'PASSED'
    ? ['REVIEW', 'BLOCK']
    : ['PASS', 'REVIEW', 'BLOCK'];
  return (
    <section className="vh-control" aria-label="博主管理">
      <div className="vh-row">
        <b>{c.blocked ? '已加入黑名单' : stopped ? '待审核' : '采集权限'}</b>
        {c.reason && <span>{c.reason}</span>}
        {c.firstSource && (
          <span>
            首次来源 · {sourceNames[c.firstSource]}
            {c.firstStationId && (
              <span title={c.firstStationId}>
                {' '}
                · {c.firstDisplayNameSnapshot ?? '历史名称未知'} · {c.firstStationId.slice(0, 8)}
              </span>
            )}
          </span>
        )}
        <span>上次完整核对 · {date(c.lastCheckedAt)}</span>
      </div>
      {c.hasGap && <p>目录存在缺口，等待下次核对。</p>}
      {c.issues > 0 && (
        <div role="status">
          <b>{c.issues} 条待修复</b> · 请检查接口数据格式。
          {error
            ? '暂时无法定位异常项。'
            : data?.items.map((i) => (
                <div key={i.executionId + ':' + i.itemIndex}>
                  原页第 {i.itemIndex + 1} / {i.itemCount} 条 ·{' '}
                  {i.reason === 'DUPLICATE_ID'
                    ? '重复身份字段'
                    : i.reason === 'IDENTITY_CONFLICT'
                    ? '作品归属冲突'
                    : '作品标识缺失或无效'}{' '}
                  · 执行 {i.executionId}
                </div>
              ))}
        </div>
      )}
      {!pending ? (
        <div className="vh-row">
          {actions.map((k) => (
            <Button key={k} secondary disabled={busy} onClick={() => choose(k)}>
              {labels[k]}
            </Button>
          ))}
        </div>
      ) : (
        <>
          <p>
            {pending === 'RESTORE'
              ? '恢复后按当前策略重新核验，不重放旧任务。'
              : pending === 'PASS'
              ? '通过后允许持有站申请历史目录。'
              : '仅暂停该博主的后续采集，保留已有资料。'}
          </p>
          {(pending === 'BLOCK' || pending === 'REVIEW') && (
            <Input
              disableForm
              removeError
              name="moderationReason"
              label="原因（选填）"
              maxLength={256}
              value={reason}
              onChange={(e) => input(e.target.value)}
            />
          )}
          <div className="vh-row">
            <Button
              disabled={busy}
              onClick={async () => {
                if (
                  await submit('/moderation', {
                    version: 1,
                    uid: row.uid,
                    revision: c.revision,
                    action: pending,
                    ...(['REVIEW', 'BLOCK'].includes(pending) && reason.trim()
                      ? { reason: reason.trim() }
                      : {}),
                  })
                ) {
                  choose(undefined);
                  input('');
                }
              }}
            >
              确认{labels[pending]}
            </Button>
            <Button secondary disabled={busy} onClick={() => choose(undefined)}>
              取消
            </Button>
          </div>
        </>
      )}
      <span role="status">{message}</span>
    </section>
  );
}
