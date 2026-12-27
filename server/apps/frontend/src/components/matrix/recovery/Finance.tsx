import { useState } from 'react';
import { Wallet, ClipboardList, SlidersHorizontal } from 'lucide-react';
import { Input, Select } from '@gitroom/frontend/components/matrix/ui';
import { Confirm } from './Confirm';
import { type Policy, type Order, type Controls, type ViewProps, timestamp } from './snapshot';
import styles from './recovery.module.css';

// Keep monetary values decimal across the UI and the JSON boundary.
function dollars(value: string | null) {
  if (value === null) return '';
  const raw = value.padStart(7, '0');
  const fraction = raw.slice(-6).replace(/0+$/, '');
  return raw.slice(0, -6) + (fraction ? '.' + fraction : '');
}
function micros(value: string) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) return undefined;
  const [whole, fraction = ''] = value.split('.');
  const result = (whole + fraction.padEnd(6, '0')).replace(/^0+(?=\d)/, '');
  if (result.length > 19 || (result.length === 19 && result > '9223372036854775807'))
    return undefined;
  return result;
}
const money = (value: string | null, empty = '—') =>
  value === null ? empty : '$' + dollars(value);
const rate = (text: string) =>
  /^[1-9]\d*$/.test(text) && Number(text) <= 2147483647 ? Number(text) : undefined;
const limit = (text: string) => (text === '' ? null : micros(text));
const amountHint = '请输入非负美元金额，最多六位小数';

function Settings({ policy, controls }: { policy: Policy; controls: Controls }) {
  const [day, setDay] = useState(dollars(policy.daily));
  const [month, setMonth] = useState(dollars(policy.monthly));
  const [account, setAccount] = useState(String(policy.accountRate));
  const [endpoint, setEndpoint] = useState(String(policy.endpointRate));
  const [paused, setPaused] = useState(policy.paused);
  const daily = limit(day),
    monthly = limit(month),
    accountRate = rate(account),
    endpointRate = rate(endpoint);
  const body: Policy | undefined =
    daily !== undefined && monthly !== undefined && accountRate && endpointRate
      ? { daily, monthly, accountRate, endpointRate, paused }
      : undefined;
  const changed =
    body && Object.entries(body).some(([key, value]) => policy[key as keyof Policy] !== value);
  return (
    <section className={styles.panel}>
      <h2>
        <SlidersHorizontal size={18} />
        共享采集策略
      </h2>
      <p>预算留空表示不设上限，填 0 时暂停新增费用。设置按北京时间结算，修改不会清除已有占用。</p>
      <div className={styles.fields}>
        <Input
          disableForm
          name="daily"
          label="每日预算（美元）"
          inputMode="decimal"
          placeholder="不设上限"
          value={day}
          onChange={(e) => setDay(e.target.value)}
          error={daily === undefined ? amountHint : undefined}
        />
        <Input
          disableForm
          name="monthly"
          label="每月预算（美元）"
          inputMode="decimal"
          placeholder="不设上限"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          error={monthly === undefined ? amountHint : undefined}
        />
        <Input
          disableForm
          name="accountRate"
          label="账号限流（次/秒）"
          inputMode="numeric"
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          error={!accountRate ? '请输入有效正整数' : undefined}
        />
        <Input
          disableForm
          name="endpointRate"
          label="接口限流（次/秒）"
          inputMode="numeric"
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          error={!endpointRate ? '请输入有效正整数' : undefined}
        />
        <Select
          disableForm
          name="paused"
          label="新增采集请求"
          value={paused ? 'pause' : 'allow'}
          onChange={(e) => setPaused(e.target.value === 'pause')}
        >
          <option value="allow">按预算和限流核验</option>
          <option value="pause">暂停新请求</option>
        </Select>
      </div>
      <div className={styles.actions}>
        <Confirm
          key={JSON.stringify(body)}
          label="保存采集设置"
          disabled={!changed || controls.disabled}
          detail={
            body
              ? '两个工作站共用此策略。每日 ' +
                money(body.daily, '不设上限') +
                '，每月 ' +
                money(body.monthly, '不设上限') +
                '。账号每秒 ' +
                accountRate +
                ' 次，单接口每秒 ' +
                endpointRate +
                ' 次。' +
                (paused ? '暂停新增采集请求。' : '允许新请求进入核验。')
              : ''
          }
          confirm={() => body && controls.write({ action: 'policy', body })}
        />
      </div>
    </section>
  );
}
export function Finance({ data, controls, edit }: ViewProps & { edit: boolean }) {
  const f = data?.finance;
  if (!f)
    return (
      <section className={styles.panel}>
        <p>{data ? '当前服务未提供账号费用与策略。' : '正在同步采集账号…'}</p>
      </section>
    );
  const key = JSON.stringify([f.daily, f.monthly, f.accountRate, f.endpointRate, f.paused]);
  return (
    <>
      <section className={styles.panel}>
        <div className={styles.heading}>
          <h2>
            <Wallet size={19} />
            共享采集账号
          </h2>
          <span className={styles.tag} data-state={f.paused ? '待核账' : '已完成'}>
            {f.paused ? '已暂停新请求' : '按策略核验'}
          </span>
        </div>
        <div className={styles.amounts}>
          <div>
            模拟余额<strong>{money(f.balance, '未知')}</strong>
          </div>
          <div>
            今日占用<strong>{money(f.today)}</strong>每日预算 {money(f.daily, '不设上限')}
          </div>
          <div>
            本月占用<strong>{money(f.month)}</strong>每月预算 {money(f.monthly, '不设上限')}
          </div>
        </div>
        <p>
          密钥版本 {f.keyVersion}　·　账号 {f.accountRate} 次/秒　·　接口 {f.endpointRate} 次/秒
        </p>
      </section>
      {edit && <Settings key={key} policy={f} controls={controls} />}
    </>
  );
}
const states: Record<string, string> = {
  IN_FLIGHT: '执行中',
  TIMEOUT_UNKNOWN: '超时待查',
  REVIEW: '待复核',
  PAGE: '已收页',
  EVIDENCE: '仅补证',
};
function Charge({ order, controls }: { order: Order; controls: Controls }) {
  const [text, setText] = useState('');
  const [evidence, setEvidence] = useState('');
  const amount = micros(text);
  const valid = /^[a-zA-Z0-9._-]{1,256}$/.test(evidence);
  return (
    <>
      <div className={styles.fields}>
        <Input
          disableForm
          name="amount"
          inputMode="decimal"
          label="实扣金额（美元）"
          placeholder="最多六位小数"
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={text && amount === undefined ? amountHint : undefined}
        />
        <Input
          disableForm
          name="evidence"
          label="凭证编号"
          placeholder="模拟账单凭证"
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          error={evidence && !valid ? '仅限英文字母、数字及 . _ -' : undefined}
        />
      </div>
      <Confirm
        key={JSON.stringify([evidence, text])}
        label="模拟核账"
        disabled={controls.disabled || !valid || amount === undefined}
        detail={
          '将凭证 ' +
          evidence +
          ' 对应的 $' +
          text +
          ' 记为执行 ' +
          order.executionId +
          ' 的实扣金额。核账后不能重复登记，不会发起采集。'
        }
        confirm={() =>
          amount !== undefined &&
          valid &&
          controls.write({
            action: 'charge',
            body: { executionId: order.executionId, evidence, amount },
          })
        }
      />
    </>
  );
}
export function Orders({ data, controls }: ViewProps) {
  const [query, setQuery] = useState('');
  const [station, setStation] = useState('');
  const [expanded, setExpanded] = useState<string>();
  if (!data?.orders) return null;
  const rows = data.orders.filter(
    (o) =>
      (!station || o.station === station) &&
      [o.requestId, o.executionId, o.orderId].some((id) => id.includes(query.trim())),
  );
  return (
    <section className={styles.panel}>
      <div className={styles.heading}>
        <h2>
          <ClipboardList size={18} />
          原单明细 <small>{rows.length} 次执行</small>
        </h2>
        <div className={styles.filters}>
          <Input
            disableForm
            removeError
            name="number"
            label="查找编号"
            placeholder="请求、原单或执行编号"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            disableForm
            hideErrors
            name="station"
            label="执行工作站"
            value={station}
            onChange={(e) => setStation(e.target.value)}
          >
            <option value="">全部工作站</option>
            {data.stations?.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </Select>
        </div>
      </div>
      <p>同一原单的多次执行分别核账。金额均为美元，— 表示暂无记录。</p>
      {!rows.length && (
        <p className={styles.empty}>
          {data.orders.length ? '没有匹配的执行记录。' : '暂无采集原单。'}
        </p>
      )}
      {rows.map((o) => (
        <details
          key={o.executionId}
          className={styles.record}
          open={expanded === o.executionId}
          aria-label={'执行 ' + o.executionId}
        >
          <summary
            onClick={(event) => {
              event.preventDefault();
              setExpanded(expanded === o.executionId ? undefined : o.executionId);
            }}
          >
            {o.endpoint === 'mock.creator.profile' && '身份查询　'}
            {o.endpoint === 'mock.catalog.page' && '作品目录　'}
            {o.station}　{timestamp(o.createdAt)}　
            {o.actual !== null && o.state === 'REVIEW' ? '异常留证' : states[o.state] ?? o.state}　
            {o.actual === null ? '未核账' : '已核账 ' + money(o.actual)}
            <strong>原单 {o.orderId}</strong>
          </summary>
          <p>请求编号　{o.requestId}</p>
          <p>执行编号　{o.executionId}</p>
          <div className={styles.amounts}>
            <div>
              预留<strong>{money(o.reserved)}</strong>
            </div>
            <div>
              预计<strong>{money(o.estimate)}</strong>
            </div>
            <div>
              实扣<strong>{money(o.actual)}</strong>
            </div>
          </div>
          {expanded === o.executionId &&
            o.actual === null &&
            ['PAGE', 'REVIEW'].includes(o.state) && <Charge order={o} controls={controls} />}
        </details>
      ))}
    </section>
  );
}
