'use client';

import { useEffect, useRef, useState } from 'react';
import { useSWRConfig } from 'swr';
import { Activity, Gauge, PauseCircle, PlayCircle, TriangleAlert } from 'lucide-react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Input } from '@gitroom/frontend/components/matrix/ui';
import {
  collectionPath,
  type Settings,
  type Snapshot,
  causes,
  endpoints,
  money,
  warnings,
  date,
} from './collection-data';

type Rates = Pick<Settings, 'accountRate' | 'endpointRate'>;
type Change = Rates & { paused: boolean; revision: string };
type Draft = { revision: string; accountRate: string; endpointRate: string };
type Action = '保存' | '暂停' | '恢复';
type Proposal = { action: Action; after: Change; before: Settings };
type Props = { data: Snapshot; reload: () => Promise<Snapshot | undefined> };
const rate = (text: string) =>
  /^[1-9]\d{0,9}$/.test(text) && Number(text) <= 2147483647 ? Number(text) : null;
const asDraft = (s: Settings): Draft => ({
  revision: s.revision,
  accountRate: String(s.accountRate),
  endpointRate: String(s.endpointRate),
});
const validRate = (n: number) => Number.isInteger(n) && n > 0 && n <= 2147483647;
const equal = (a: Change, b: Change) =>
  a.accountRate === b.accountRate && a.endpointRate === b.endpointRate && a.paused === b.paused;

export function CollectionPolicy({ data, reload }: Props) {
  const s = data.settings;
  if (
    !s ||
    !s.revision ||
    !validRate(s.accountRate) ||
    !validRate(s.endpointRate) ||
    typeof s.paused !== 'boolean' ||
    typeof s.shared !== 'boolean' ||
    !data.account
  )
    return (
      <section role="alert" className="vh-box vh-empty">
        未取得可核实的采集设置，请刷新后重试。
      </section>
    );
  return (
    <div className="vh-policy-grid">
      <Editor settings={s} reload={reload} />
      <section className="vh-box vh-policy-info" aria-labelledby="policy-environment">
        <h2 id="policy-environment">当前采集环境</h2>
        <dl>
          <div>
            <dt>策略版本</dt>
            <dd>{data.policyVersion}</dd>
          </div>
          <div>
            <dt>采集批次</dt>
            <dd>{data.batchId}</dd>
          </div>
          <div>
            <dt>凭据版本</dt>
            <dd>{data.keyVersion}</dd>
          </div>
          <div>
            <dt>共享账号余额</dt>
            <dd>{money(data.account.balanceUsdMicros)}</dd>
          </div>
          <div>
            <dt>余额状态</dt>
            <dd>{warnings[data.account.warning]}</dd>
          </div>
          <div>
            <dt>最近成功更新</dt>
            <dd>{date(data.account.lastSuccess)}</dd>
          </div>
        </dl>
        <h3>接口与账号限制</h3>
        {!data.alerts.length && <p className="vh-muted">暂无生效中的接口或账号限制。</p>}
        {data.alerts.map((a) => (
          <p className="vh-policy-restriction" key={a.scope + a.reason}>
            {a.scope === 'account' ? '共享账号' : endpoints[a.scope] ?? '相关接口'} ·{' '}
            {causes[a.reason] ?? '受限'}
            <br />
            {a.until ? '截止 ' + date(a.until) : '等待恢复'}
          </p>
        ))}
        <p className="vh-muted">恢复采集不会解除余额耗尽、权限不足或接口限流等限制。</p>
      </section>
    </div>
  );
}

function Editor({ settings, reload }: { settings: Settings; reload: Props['reload'] }) {
  const request = useFetch();
  const { mutate } = useSWRConfig();
  const [draft, setDraft] = useState<Draft>();
  const [pending, confirm] = useState<Proposal>();
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [mustRead, setMustRead] = useState(false);
  const lock = useRef(false);
  const current = draft ?? asDraft(settings);
  const a = rate(current.accountRate),
    e = rate(current.endpointRate);
  const changed =
    current.accountRate !== String(settings.accountRate) ||
    current.endpointRate !== String(settings.endpointRate);
  const stale = !!draft && draft.revision !== settings.revision;
  const busy = working || !!pending || settings.shared || mustRead || stale;
  const anchor = useRef<HTMLElement | null>(null);
  const review = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!pending) return;
    review.current?.querySelector('button')?.focus();
    return () => anchor.current?.focus({ preventScroll: true });
  }, [pending]);
  function edit(patch: Partial<Draft>) {
    setDraft({ ...current, ...patch });
    setNotice('');
    setFailure('');
  }
  function prepare(action: Action) {
    if (busy || lock.current || !a || !e) return;
    const placing = action === '保存';
    if (placing !== changed) return;
    anchor.current = document.activeElement as HTMLElement;
    setNotice('');
    setFailure('');
    confirm({
      action,
      before: settings,
      after: {
        accountRate: a,
        endpointRate: e,
        paused: placing ? settings.paused : !settings.paused,
        revision: settings.revision,
      },
    });
  }
  async function reset() {
    if (lock.current) return;
    setWorking(true);
    lock.current = true;
    try {
      const fresh = await reload();
      if (!fresh?.settings) throw Error();
      setDraft(undefined);
      setMustRead(false);
      setFailure('');
      setNotice('已载入最新设置。');
    } catch {
      setFailure('无法核实最新设置，请稍后刷新。');
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }
  async function submit({ action, after }: Proposal) {
    if (lock.current) return;
    if (settings.revision !== after.revision || settings.shared) {
      confirm(undefined);
      setMustRead(true);
      setFailure('设置已变化，请载入最新设置后再操作。');
      return;
    }
    lock.current = true;
    setWorking(true);
    try {
      const res = await request(collectionPath + '/settings', {
        method: 'POST',
        body: JSON.stringify({ version: 1, ...after }),
      });
      if (!res.ok) {
        setMustRead(true);
        setFailure(
          res.status === 409
            ? '设置已变化，本次未生效。请载入最新设置。'
            : res.status === 403
            ? '当前账号没有修改权限，请重新核对权限。'
            : '设置未确认，请载入最新设置后核对。',
        );
        return;
      }
      const result = await res.json();
      if (result?.version !== 1 || !result.settings?.revision || !equal(result.settings, after))
        throw Error();
      const saved = (await reload())?.settings;
      if (!saved || saved.revision !== result.settings.revision || !equal(saved, after)) {
        setFailure('提交后设置已变化，请载入最新设置核对。');
        setMustRead(true);
        return;
      }
      setDraft(undefined);
      setNotice(
        action === '保存'
          ? '采集设置已保存。'
          : action === '暂停'
          ? '已暂停新增采集请求。'
          : '已恢复新增采集请求的核验。',
      );
      void mutate('/matrix/workstations');
    } catch {
      setMustRead(true);
      setFailure('连接中断或回执未确认，请载入最新设置核对，避免重复提交。');
    } finally {
      lock.current = false;
      setWorking(false);
      confirm(undefined);
    }
  }
  const readOnly = settings.shared;
  return (
    <div className="vh-flow">
      <section className="vh-box vh-policy-run">
        <div className="vh-name">
          <span className="vh-symbol" data-tone={settings.paused ? 'amber' : 'green'}>
            <Activity size={20} />
          </span>
          <div>
            <h2>新增采集请求</h2>
            <p>
              {settings.paused
                ? '管理员已暂停新增放行。'
                : '管理员未暂停采集，发送前仍会核对资格和接口限制。'}
            </p>
          </div>
        </div>
        <Button
          secondary
          disabled={busy || changed}
          onClick={() => prepare(settings.paused ? '恢复' : '暂停')}
        >
          {settings.paused ? <PlayCircle size={16} /> : <PauseCircle size={16} />}
          {settings.paused ? '恢复采集' : '暂停采集'}
        </Button>
      </section>
      <form
        className="vh-box vh-policy-editor"
        onSubmit={(event) => {
          event.preventDefault();
          prepare('保存');
        }}
      >
        <div className="vh-name">
          <Gauge size={19} />
          <h2>请求频率</h2>
        </div>
        <p>本矩阵所有工作站共用。每个请求同时计入账号与对应接口的限流窗口。</p>
        {readOnly && (
          <p role="status" className="vh-policy-restriction">
            此账号由多个矩阵共用，当前仅可查看。
          </p>
        )}
        <div className="vh-rate-fields">
          <Input
            type="text"
            inputMode="numeric"
            disableForm
            name="accountRate"
            disabled={busy}
            label="账号限流（次/秒）"
            maxLength={10}
            value={current.accountRate}
            onChange={(event) => edit({ accountRate: event.target.value })}
            error={a === null ? '请输入 1 至 2147483647 的整数。' : ''}
          />
          <Input
            type="text"
            inputMode="numeric"
            disableForm
            name="endpointRate"
            disabled={busy}
            label="接口限流（次/秒）"
            maxLength={10}
            value={current.endpointRate}
            onChange={(event) => edit({ endpointRate: event.target.value })}
            error={e === null ? '请输入 1 至 2147483647 的整数。' : ''}
          />
        </div>
        <div className="vh-policy-actions">
          {changed && !readOnly && (
            <span className="vh-muted">请先保存或撤销修改，再切换采集状态。</span>
          )}
          {changed && !readOnly && (
            <Button
              type="button"
              variant="quiet"
              disabled={busy}
              onClick={() => {
                setDraft(undefined);
                setFailure('');
              }}
            >
              撤销修改
            </Button>
          )}
          <Button type="submit" disabled={busy || !a || !e || !changed}>
            保存采集设置
          </Button>
        </div>
      </form>
      {pending && (
        <section
          ref={review}
          className="vh-box vh-review"
          aria-label="核对采集设置"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !working) confirm(undefined);
          }}
        >
          <div className="vh-name">
            <TriangleAlert size={18} />
            <h2>
              确认{pending.action}采集{pending.action === '保存' ? '设置' : ''}？
            </h2>
          </div>
          <p>
            {pending.action === '保存'
              ? '账号每秒 ' +
                pending.before.accountRate +
                ' → ' +
                pending.after.accountRate +
                ' 次，接口每秒 ' +
                pending.before.endpointRate +
                ' → ' +
                pending.after.endpointRate +
                ' 次。不会改变暂停状态。'
              : pending.after.paused
              ? '暂停所有工作站的新请求。已放行的请求不撤销，工作站仍可查询并补报回执。'
              : '恢复后，所有工作站的新请求按当前规则核验，不会重新发送已放行的原单。'}
          </p>
          <div className="vh-row">
            <Button secondary disabled={working} onClick={() => confirm(undefined)}>
              取消
            </Button>
            <Button loading={working} onClick={() => void submit(pending)}>
              确认{pending.action}
            </Button>
          </div>
        </section>
      )}
      {notice && !stale && (
        <p className="vh-policy-note" role="status">
          {notice}
        </p>
      )}
      {(stale || failure || mustRead) && !pending && (
        <div className="vh-box vh-review" role="alert">
          <p>{failure || '原设置已变化，输入暂未覆盖，请载入最新设置后重新编辑。'}</p>
          <Button secondary loading={working} onClick={() => void reset()}>
            载入最新设置
          </Button>
        </div>
      )}
    </div>
  );
}
