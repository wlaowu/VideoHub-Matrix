import { useAccountRecords } from '../hooks/useAccountRecords';
import { Button } from './ui';
import { ConfirmationDialog } from './ConfirmationDialog';
import { RefreshCw, ReceiptText } from 'lucide-react';
const operations = {
  title: '标题与简介',
  cover: '视频封面',
  avatar: '频道头像',
  banner: '频道横幅',
};
const statuses = {
  prepared: '待派发',
  queued: '排队中',
  running: '生成中',
  succeeded: '已生成',
  failed: '未完成',
  unknown: '结果待确认',
};
const modes = { unpriced: '未定价', trial: '试算', exempt: '内部豁免', live: '已计费' };
const payment = {
  unpaid: '待支付',
  unknown: '支付结果待确认',
  paid: '已支付',
  closed: '已关闭',
  refunded: '已退款',
};
const credit = { pending: '待入账', applied: '已到账', review: '需要核对', refunded: '原单已退款' };
const refunds = {
  pending: '退款已提交',
  unknown: '退款结果确认中',
  confirmed: '渠道已退款，账本结清中',
  succeeded: '退款完成',
  failed: '退款失败',
  review: '退款需要核对',
};
const ledgerKinds: Record<string, string> = {
  adjustment: '积分调整',
  reserve: '预占',
  settle: '结算',
  release: '释放',
  refund: '退款',
  recharge: '充值到账',
  recharge_refund_hold: '退款冻结',
  recharge_refund_release: '退款解冻',
  recharge_refund_settle: '原单退款结清',
};
const date = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '时间未提供' : d.toLocaleString('zh-CN');
};
export function LegacyAccountRecords({
  account,
  profile,
  ready,
}: {
  account: string;
  profile: string;
  ready: boolean;
}) {
  const records = useAccountRecords(account, profile, ready);
  const { data, tab } = records;
  const rows = tab === 'history' ? data.history : tab === 'ledger' ? data.ledger : data.orders;
  const cursor =
    tab === 'history'
      ? data.historyCursor
      : tab === 'ledger'
        ? data.ledgerCursor
        : data.ordersCursor;
  return (
    <section className="account-sheet account-records" aria-labelledby="account-records-heading">
      <header className="account-records-heading">
        <h2 id="account-records-heading">
          <ReceiptText size={18} aria-hidden="true" />
          积分与业务记录
        </h2>
        <Button disabled={!ready || records.busy} onClick={() => void records.load()}>
          <RefreshCw size={15} aria-hidden="true" />
          {records.busy ? '正在读取…' : '刷新业务记录'}
        </Button>
      </header>
      {data.summary && (
        <dl className="account-metrics">
          {[
            ['可用积分', data.summary.availableCredits],
            ['冻结积分', data.summary.heldCredits],
            ['累计消费', data.summary.spentCredits],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="account-record-tabs" role="group" aria-label="业务记录类型">
        {(['history', 'ledger', 'orders'] as const).map((t) => (
          <Button
            key={t}
            aria-pressed={tab === t}
            disabled={records.busy}
            onClick={() => records.chooseTab(t)}
          >
            {{ history: 'AI 生成记录', ledger: '积分流水', orders: '业务订单' }[t]}
          </Button>
        ))}
      </div>
      <p className="hint">
        这里显示当前软件账号的平台业务记录。外部 API
        的调用与用量请到对应服务查看；列表为空不代表没有生成。
      </p>
      <p className="hint" role="status">
        {records.busy ? '正在读取当前发布业务记录…' : records.notice}
      </p>
      {records.error && (
        <p className="error" role="alert">
          {records.error}
        </p>
      )}
      <div className="account-record-list" aria-busy={records.busy}>
        {tab === 'history' &&
          data.history.map((row, index) => (
            <article key={`${row.requestId}-${index}`}>
              <strong>
                {operations[row.operation]} · {statuses[row.state]}
              </strong>
              <p>
                {date(row.createdAt)} · {modes[row.mode]} · 已扣 {row.chargedCredits} 积分
              </p>
              <p>
                总用量{' '}
                {row.usage.totalTokens == null
                  ? '未提供'
                  : `${row.usage.totalTokens.toLocaleString()} tokens`}{' '}
                · 请求 {row.requestId}
              </p>
            </article>
          ))}
        {tab === 'ledger' &&
          data.ledger.map((row, index) => (
            <article key={`${row.version}-${index}`}>
              <strong>
                {ledgerKinds[row.kind] ?? row.kind} · {row.availableDelta > 0 ? '+' : ''}
                {row.availableDelta} 积分
              </strong>
              <p>
                {date(row.createdAt)} · 可用余额 {row.availableAfter} · 版本 {row.version}
              </p>
            </article>
          ))}
        {tab === 'orders' &&
          data.orders.map((row) => (
            <article key={row.id}>
              <strong>
                {row.credits} 积分 · ¥{(row.amountMinor / 100).toFixed(2)} ·{' '}
                {payment[row.paymentState]}
              </strong>
              <p>
                {date(row.createdAt)} · {credit[row.creditState]}
              </p>
              <p>订单 {row.id}</p>
              <Button onClick={() => void records.openDetail(row.id)}>查看订单与退款</Button>
            </article>
          ))}
        {rows.length === 0 && <p className="hint">尚无记录，或尚未刷新。</p>}
      </div>
      <footer className="account-records-footer">
        <Button
          disabled={!ready || records.busy || cursor === null}
          onClick={() => void records.load(true)}
        >
          加载更多记录
        </Button>
      </footer>
      {records.detailId && (
        <ConfirmationDialog
          title="订单与退款"
          icon={<ReceiptText size={20} aria-hidden="true" />}
          busy={false}
          cancel={records.closeDetail}
          cancelLabel="关闭"
          confirmLabel="刷新订单"
          confirmDisabled={records.detailBusy}
          confirm={() => void records.openDetail(records.detailId ?? '')}
        >
          {records.detailBusy && <p role="status">正在读取当前账号的原订单与退款状态…</p>}
          {records.detailError && (
            <p className="error" role="alert">
              {records.detailError}
            </p>
          )}
          {records.detail && (
            <>
              <p>
                <strong>
                  {payment[records.detail.data.order.paymentState]} ·{' '}
                  {credit[records.detail.data.order.creditState]}
                </strong>
              </p>
              <p>
                ¥{(records.detail.data.order.amountMinor / 100).toFixed(2)} ·{' '}
                {records.detail.data.order.credits} 积分
              </p>
              <p className="hint">
                订单 {records.detail.data.order.id} · {date(records.detail.data.order.createdAt)}
              </p>
              {records.detail.data.refunds.map((row) => (
                <article className="notice" key={row.id}>
                  <strong>{refunds[row.state]}</strong>
                  <p>
                    ¥{(row.amountMinor / 100).toFixed(2)} · {row.credits} 积分
                  </p>
                  <small>原单退款 {row.id}</small>
                </article>
              ))}
              {records.detail.data.refunds.length === 0 && (
                <p className="hint">暂无原单退款记录。</p>
              )}
            </>
          )}
        </ConfirmationDialog>
      )}
    </section>
  );
}

export function AccountRecords(props: { account: string; profile: string; ready: boolean }) {
  return <LegacyAccountRecords {...props} />;
}
