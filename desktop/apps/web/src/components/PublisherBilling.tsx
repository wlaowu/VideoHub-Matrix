import { useState } from 'react';
import { Copy, FileClock, Hash, RefreshCw, ReceiptText } from 'lucide-react';
import { Button, StatusLabel, Pagination } from './ui';
import { ConfirmationDialog } from './ConfirmationDialog';
import { useBillingCenter } from './PublisherBillingPrices';
import { useTransientMessage } from '../hooks/useTransientMessage';
import {
  publisherBillingPageSize,
  type BillingQueryState,
  type BillingRecordTab,
} from '../hooks/usePublisherBilling';
import { publisherCreditNames } from '../../../../contracts/publisher-billing';
import { BillingLedgerFilters, BillingOverview, BillingRecords } from './PublisherBillingLayout';
import './publisher-billing.css';
import { PublisherCreditTrend } from './PublisherCreditTrend';
const operations = [
  ['title', '文案', '次'],
  ['cover', '视频封面', '张'],
  ['avatar', '频道头像', '张'],
  ['banner', '频道横幅', '张'],
] as const;
const payment = {
  unpaid: '待付款',
  unknown: '付款待核对',
  paid: '已付款',
  closed: '已关闭',
  refunded: '已原路退款',
};
const credit = {
  pending: '待到账',
  applied: '已到账',
  review: '到账待核对',
  refunded: '积分已扣回',
};
const names = {
  prepared: '待派发',
  queued: '排队中',
  running: '生成中',
  succeeded: '已生成',
  failed: '未完成',
  unknown: '结果待确认',
};
const date = (value: string) => new Date(value).toLocaleString('zh-CN');
function ReadFeedback({
  state,
  retry,
  showTime = true,
}: {
  state: BillingQueryState;
  retry: () => void;
  showTime?: boolean;
}) {
  return (
    <div className="billing-read-feedback" aria-live="polite">
      {state.busy && <p role="status">正在读取…</p>}
      {state.error && (
        <div className="billing-query-error">
          <p className="error" role="alert">
            {state.error}
          </p>
          <Button onClick={retry}>
            <RefreshCw size={14} aria-hidden="true" />
            重试读取
          </Button>
        </div>
      )}
      {showTime && state.loadedAt && !state.busy && (
        <p className="hint">
          上次读取 {new Date(state.loadedAt).toLocaleTimeString('zh-CN')}
          {state.stale ? ' · 有待刷新内容' : ''}
        </p>
      )}
    </div>
  );
}
export function PublisherBilling({
  workspaceReady,
  exempt,
  openJob,
  jobIds,
  publicationJobs = {},
}: {
  workspaceReady: boolean;
  exempt: boolean;
  openJob: (id: string) => void;
  jobIds: string[];
  publicationJobs?: Record<string, string>;
}) {
  const billing = useBillingCenter();
  const { config, wallet, packages, ledger, history, orders, tab, statuses } = billing;
  const pageItems = <T,>(items: T[], kind: BillingRecordTab) =>
    items.slice(
      (billing.recordPages[kind] - 1) * publisherBillingPageSize,
      billing.recordPages[kind] * publisherBillingPageSize,
    );
  const pagination = (kind: BillingRecordTab, label: string) => {
    const data = { ledger, history, orders }[kind];
    const count = data?.items.length ?? 0;
    const page = billing.recordPages[kind];
    const itemCount = Math.min(
      publisherBillingPageSize,
      Math.max(0, count - (page - 1) * publisherBillingPageSize),
    );
    return (
      <Pagination
        label={label}
        page={page}
        pageSize={publisherBillingPageSize}
        total={data?.nextCursor || statuses[kind].error ? undefined : count}
        itemCount={data?.nextCursor || statuses[kind].error ? itemCount : undefined}
        hasNextPage={
          !statuses[kind].error && (page * publisherBillingPageSize < count || !!data?.nextCursor)
        }
        disabled={statuses[kind].busy || billing.mutationBusy}
        onChange={(value) => void billing.changeRecordPage(kind, value)}
      />
    );
  };
  const [packId, setPackId] = useState<string | null>(null);
  const [packagePage, setPackagePage] = useState(1);
  const currentPackagePage = Math.min(
    packagePage,
    Math.max(1, Math.ceil((packages?.items.length ?? 0) / publisherBillingPageSize)),
  );
  const [copied, setCopied] = useTransientMessage();
  const [copyError, setCopyError] = useState('');
  const pack = packages?.items.find((item) => item.id === packId);
  const copy = async (value: string) => {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(value);
      setCopied('编号已复制。');
    } catch {
      setCopyError('复制未完成，可选中完整编号后复制。');
    }
  };
  const identifier = (label: string, value: string) => (
    <span className="billing-identifier">
      <span className="ui-technical-text" translate="no">
        {label} {value}
      </span>
      <Button variant="ghost" aria-label={'复制' + label} onClick={() => void copy(value)}>
        <Copy size={13} aria-hidden="true" />
      </Button>
    </span>
  );
  return (
    <section className="publisher-billing" aria-label="发布积分与充值">
      {copied && (
        <p className="notice" role="status">
          {copied}
        </p>
      )}
      {copyError && (
        <p className="error" role="alert">
          {copyError}
        </p>
      )}
      {billing.message && (
        <p className="notice" role="status">
          {billing.message}
        </p>
      )}
      {billing.storageError && (
        <div className="billing-query-error">
          <p className="error" role="alert">
            {billing.storageError}
          </p>
          <Button onClick={billing.readPending}>重试读取本机充值记录</Button>
        </div>
      )}
      {billing.error && !billing.orderOpen && !pack && (
        <p className="error" role="alert">
          {billing.error}
        </p>
      )}
      <BillingOverview
        available={wallet?.availableCredits.toLocaleString()}
        breakdown={
          wallet
            ? [
                wallet.giftCredits.toLocaleString(),
                wallet.paidCredits.toLocaleString(),
                wallet.legacyCredits.toLocaleString(),
                wallet.heldCredits.toLocaleString(),
                wallet.spentCredits.toLocaleString(),
              ]
            : undefined
        }
        feedback={
          <ReadFeedback state={statuses.wallet} retry={() => void billing.query('wallet')} />
        }
      />
      <PublisherCreditTrend />
      <section className="billing-surface publisher-price-section" aria-label="当前生成价格">
        <header className="billing-section-heading">
          <h2>AI 成果定价</h2>
          {config && (
            <StatusLabel tone={!exempt && config.mode === 'live' ? 'warning' : 'neutral'}>
              {exempt
                ? '内部豁免 · 不扣积分'
                : config.mode === 'live'
                  ? '正式计费'
                  : '试算 · 不扣积分'}
            </StatusLabel>
          )}
        </header>
        {config && (
          <>
            <dl className="publisher-prices">
              {operations.map(([key, label, unit]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    {config.prices[key] === null ? (
                      '未配置'
                    ) : config.prices[key] === 0 ? (
                      '免费'
                    ) : (
                      <>
                        {config.prices[key]}
                        <small>积分 / {unit}</small>
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="hint">
              标题、导语、标签任意组合计一次文案；封面提示词包含在封面价中。平台确认可用成果后结算，未采用或上传失败按已生成成果计费。
            </p>
            <div className="publisher-billing-actions">
              <span className="publisher-billing-id">版本 {config.version}</span>
              <span className="hint">价格自动更新</span>
            </div>
          </>
        )}
        <ReadFeedback state={statuses.config} retry={() => void billing.query('config')} />
      </section>
      <BillingRecords active={tab} onChange={billing.chooseTab} disabled={billing.mutationBusy}>
        {billing.pending && (
          <aside className="publisher-pending-checkout">
            <FileClock size={19} aria-hidden="true" />
            <div>
              <strong>上一笔充值创建结果待核对</strong>
              <p className="hint">沿原编号查询或重试创建后，可继续选择套餐。</p>
              <div className="publisher-billing-actions">
                <Button disabled={billing.mutationBusy} onClick={() => void billing.checkPending()}>
                  按原编号查询
                </Button>
                <Button
                  disabled={billing.mutationBusy || !workspaceReady}
                  onClick={() =>
                    billing.pending && void billing.purchase(billing.pending.option_id)
                  }
                >
                  用原编号重试创建
                </Button>
              </div>
            </div>
          </aside>
        )}
        {tab === 'ledger' && (
          <>
            <BillingLedgerFilters
              filters={billing.filters}
              disabled={billing.mutationBusy}
              error={billing.filterError}
              onChange={billing.changeFilters}
            />
            <ReadFeedback state={statuses.ledger} retry={() => billing.retryRecords('ledger')} />
            <div className="account-record-list">
              {ledger &&
                pageItems(ledger.items, 'ledger').map((row) => (
                  <article key={row.id}>
                    <header className="publisher-ledger-heading">
                      <strong>{publisherCreditNames[row.category]}</strong>
                      <span className={row.delta > 0 ? 'billing-positive' : ''}>
                        {row.delta > 0 ? '+' : ''}
                        {row.delta.toLocaleString()} 积分
                      </span>
                    </header>
                    <p>{row.description}</p>
                    <p className="hint">
                      {date(row.createdAt)} · 变动前 {row.balanceBefore.toLocaleString()} · 变动后{' '}
                      {row.balanceAfter.toLocaleString()} · 可用余额{' '}
                      {row.availableAfter.toLocaleString()}
                    </p>
                    {row.heldDelta !== 0 && (
                      <p className="hint">
                        {row.heldDelta > 0 ? '冻结' : '解除冻结'}{' '}
                        {Math.abs(row.heldDelta).toLocaleString()} 积分 · 当前冻结{' '}
                        {row.heldAfter.toLocaleString()}
                      </p>
                    )}
                    <div className="publisher-billing-links">
                      {row.taskId &&
                        (jobIds.includes(row.taskId) ? (
                          <Button variant="ghost" onClick={() => openJob(row.taskId ?? '')}>
                            查看关联任务
                          </Button>
                        ) : (
                          identifier('任务编号', row.taskId)
                        ))}
                      {row.orderId && (
                        <Button
                          disabled={billing.mutationBusy}
                          onClick={() => void billing.readOrder(row.orderId ?? '')}
                        >
                          查看关联订单
                        </Button>
                      )}
                      {row.reversalOf && identifier('原流水', row.reversalOf)}
                    </div>
                  </article>
                ))}
            </div>
            {ledger && !ledger.items.length && !statuses.ledger.busy && (
              <p className="billing-empty">
                <Hash size={24} aria-hidden="true" />
                当前条件下暂无积分流水。
              </p>
            )}
            {pagination('ledger', '积分明细')}
          </>
        )}
        {tab === 'history' && (
          <>
            <ReadFeedback state={statuses.history} retry={() => billing.retryRecords('history')} />
            <div className="account-record-list">
              {history &&
                pageItems(history.items, 'history').map((row) => (
                  <article key={row.requestId}>
                    <header className="publisher-ledger-heading">
                      <strong>
                        {operations.find(([key]) => key === row.operation)?.[1]}
                        {row.phase === 'prompt' ? ' · 封面提示词准备' : ''}
                      </strong>
                      <StatusLabel
                        tone={
                          row.state === 'succeeded'
                            ? 'success'
                            : row.state === 'failed'
                              ? 'error'
                              : 'neutral'
                        }
                      >
                        {names[row.state]}
                      </StatusLabel>
                    </header>
                    <p>
                      {row.mode === 'trial'
                        ? '试算 · 不扣积分'
                        : row.mode === 'exempt'
                          ? '内部豁免'
                          : row.mode === 'unpriced'
                            ? '尚未定价'
                            : row.chargedCredits > 0 || row.state === 'succeeded'
                              ? `已结算 ${row.chargedCredits} 积分`
                              : '尚未结算'}{' '}
                      · 报价 {row.quotedCredits} 积分
                    </p>
                    <p className="hint">
                      {date(row.createdAt)} · 版本 {row.priceVersion} · 总用量{' '}
                      {row.usage.totalTokens === null
                        ? '未提供'
                        : row.usage.totalTokens.toLocaleString() + ' tokens'}
                    </p>
                    <p className="hint">
                      输入 Token {row.usage.inputTokens ?? '未提供'} · 输出 Token{' '}
                      {row.usage.outputTokens ?? '未提供'}
                    </p>
                    {identifier('请求编号', row.requestId)}
                    {row.state === 'unknown' && (
                      <p className="hint">结果仍待平台核对，请沿原请求继续。</p>
                    )}
                    {(jobIds.includes(row.taskId) || publicationJobs[row.taskId]) && (
                      <Button
                        variant="ghost"
                        onClick={() => openJob(publicationJobs[row.taskId] ?? row.taskId)}
                      >
                        查看关联任务
                      </Button>
                    )}
                  </article>
                ))}
            </div>
            {history && !history.items.length && !statuses.history.busy && (
              <p className="billing-empty">
                <FileClock size={24} aria-hidden="true" />
                暂无 AI 生成记录。
              </p>
            )}
            {pagination('history', 'AI 生成记录')}
          </>
        )}
        {tab === 'packages' && (
          <>
            <ReadFeedback state={statuses.packages} retry={() => void billing.query('packages')} />
            {packages && (
              <>
                <p className="hint">
                  {packages.reason}赠送积分长期有效，优先使用。发布积分用于视频发布业务。
                </p>
                <div className="publisher-packages">
                  {packages.items
                    .slice(
                      (currentPackagePage - 1) * publisherBillingPageSize,
                      currentPackagePage * publisherBillingPageSize,
                    )
                    .map((item) => (
                      <article key={item.id}>
                        <h3>{item.name}</h3>
                        <strong className="publisher-package-price">
                          ¥{(item.amountMinor / 100).toFixed(2)}
                        </strong>
                        <p>
                          到账 <strong>{item.totalCredits.toLocaleString()}</strong> 积分
                        </p>
                        <p className="hint">
                          基础 {item.baseCredits.toLocaleString()} + 赠送{' '}
                          {item.bonusCredits.toLocaleString()}
                        </p>
                        <Button
                          disabled={
                            billing.mutationBusy ||
                            !workspaceReady ||
                            !packages.available ||
                            !!billing.pending ||
                            !!billing.storageError
                          }
                          onClick={() => setPackId(item.id)}
                        >
                          {packages.available ? '选择此套餐' : '付款暂未开放'}
                        </Button>
                      </article>
                    ))}
                </div>
                <Pagination
                  label="充值套餐"
                  page={currentPackagePage}
                  pageSize={publisherBillingPageSize}
                  total={packages.items.length}
                  disabled={billing.mutationBusy}
                  onChange={setPackagePage}
                />
                {!packages.items.length && <p className="billing-empty">尚无上架套餐。</p>}
                {!workspaceReady && <p className="hint">工作区暂不可用，恢复后可创建充值订单。</p>}
              </>
            )}
          </>
        )}
        {tab === 'orders' && (
          <>
            <ReadFeedback state={statuses.orders} retry={() => billing.retryRecords('orders')} />
            <div className="account-record-list">
              {orders &&
                pageItems(orders.items, 'orders').map((item) => (
                  <article key={item.id}>
                    <header className="publisher-ledger-heading">
                      <strong>
                        ¥{(item.amountMinor / 100).toFixed(2)} ·{' '}
                        {item.totalCredits.toLocaleString()} 积分
                      </strong>
                      <StatusLabel
                        tone={
                          item.paymentState === 'paid' && item.creditState === 'applied'
                            ? 'success'
                            : 'neutral'
                        }
                      >
                        {payment[item.paymentState]} · {credit[item.creditState]}
                      </StatusLabel>
                    </header>
                    <p className="hint">
                      基础 {item.baseCredits} + 赠送 {item.bonusCredits} · {date(item.createdAt)}
                    </p>
                    {identifier('订单编号', item.id)}
                    <Button
                      disabled={billing.mutationBusy}
                      onClick={() => void billing.readOrder(item.id)}
                    >
                      核对原订单
                    </Button>
                  </article>
                ))}
            </div>
            {orders && !orders.items.length && !statuses.orders.busy && (
              <p className="billing-empty">
                <ReceiptText size={24} aria-hidden="true" />
                暂无发布业务充值订单。
              </p>
            )}
            {pagination('orders', '订单记录')}
          </>
        )}
      </BillingRecords>
      {pack && (
        <ConfirmationDialog
          title="确认充值套餐"
          busy={billing.mutationBusy}
          cancel={() => setPackId(null)}
          confirmLabel="创建充值订单"
          confirm={() =>
            void billing.purchase(pack.id).then((ok) => {
              if (ok) setPackId(null);
            })
          }
        >
          {billing.error && (
            <p className="error" role="alert">
              {billing.error}
            </p>
          )}
          <p>
            {pack.name} · ¥{(pack.amountMinor / 100).toFixed(2)}
          </p>
          <p>
            基础 {pack.baseCredits} + 赠送 {pack.bonusCredits} = 到账 {pack.totalCredits} 积分
          </p>
          <p className="hint">订单保存本次价格，付款与到账分别核对。</p>
        </ConfirmationDialog>
      )}
      {billing.orderOpen && (
        <ConfirmationDialog
          title="发布充值订单"
          icon={<ReceiptText size={20} aria-hidden="true" />}
          busy={billing.mutationBusy}
          cancel={billing.closeOrder}
          cancelLabel="关闭"
          confirmLabel="查询付款与到账"
          confirmDisabled={!billing.orderId || billing.detailBusy}
          confirm={() => billing.orderId && void billing.readOrder(billing.orderId, true)}
          extraActions={
            billing.order?.canPay && (
              <Button
                disabled={billing.mutationBusy || billing.detailBusy || !workspaceReady}
                onClick={() => billing.order && void billing.pay(billing.order.id)}
              >
                前往原订单付款
              </Button>
            )
          }
        >
          {billing.detailBusy && <p role="status">正在读取原订单…</p>}
          {!billing.order && billing.orderId && identifier('订单编号', billing.orderId)}
          {billing.error && (
            <p className="error" role="alert">
              {billing.error}
            </p>
          )}
          {billing.order && (
            <>
              <StatusLabel tone={billing.order.creditState === 'applied' ? 'success' : 'neutral'}>
                {payment[billing.order.paymentState]} · {credit[billing.order.creditState]}
              </StatusLabel>
              <p>
                ¥{(billing.order.amountMinor / 100).toFixed(2)} · 到账 {billing.order.totalCredits}{' '}
                积分
              </p>
              <p className="hint">
                基础 {billing.order.baseCredits} + 赠送 {billing.order.bonusCredits}
              </p>
              {identifier('订单编号', billing.order.id)}
              <p className="hint">
                创建 {date(billing.order.createdAt)} · 价格版本 {billing.order.priceVersion}
              </p>
              {billing.order.paymentState === 'paid' && billing.order.creditState !== 'applied' && (
                <p role="status">付款已确认，积分仍在核对到账。请继续查询原订单。</p>
              )}
              {billing.order.paymentState === 'refunded' && (
                <p className="hint">平台已返回退款状态。新版接口暂未提供逐笔退款明细。</p>
              )}
            </>
          )}
        </ConfirmationDialog>
      )}
    </section>
  );
}
