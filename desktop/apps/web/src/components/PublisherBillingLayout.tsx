import type { ReactNode } from 'react';
import { Wallet } from 'lucide-react';
import type { BillingTab } from '../hooks/usePublisherBilling';
import { Button, DateField, Select } from './ui';
import { publisherCreditNames } from '../../../../contracts/publisher-billing';

const balanceLabels = ['赠送 · 优先使用', '充值积分', '历史积分', '冻结积分', '累计消费'];
const recordTabs = [
  ['ledger', '积分明细'],
  ['history', 'AI 生成记录'],
  ['packages', '充值套餐'],
  ['orders', '订单记录'],
] as const;

export function BillingOverview({
  available,
  breakdown,
  breakdownLabels = balanceLabels,
  subtitle = '软件账号专属钱包',
  feedback,
}: {
  available?: string;
  breakdown?: readonly (string | undefined)[];
  breakdownLabels?: readonly string[];
  subtitle?: string | null;
  feedback?: ReactNode;
}) {
  return (
    <section className="billing-overview billing-surface" aria-label="积分概览">
      <header className="billing-section-heading">
        <h2>
          <Wallet size={18} aria-hidden="true" />
          视频发布积分
        </h2>
        {subtitle && <span className="hint">{subtitle}</span>}
      </header>
      {available !== undefined && (
        <div className="publisher-billing-balance">
          <div className="billing-available">
            <span>可用积分</span>
            <strong>{available}</strong>
          </div>
          <dl>
            {breakdownLabels.map((label, index) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{breakdown?.[index] ?? '—'}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {feedback}
    </section>
  );
}

export function BillingRecords({
  active,
  onChange,
  disabled,
  children,
}: {
  active: BillingTab;
  onChange?: (tab: BillingTab) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="billing-surface billing-records" aria-label="发布业务记录">
      <nav className="page-tabs billing-tabs" aria-label="发布积分内容">
        {recordTabs.map(([value, label]) => (
          <Button
            key={value}
            aria-pressed={active === value}
            disabled={disabled || (!onChange && active !== value)}
            onClick={onChange ? () => onChange(value) : undefined}
          >
            {label}
          </Button>
        ))}
      </nav>
      <div className="billing-records-body">{children}</div>
    </section>
  );
}

export function BillingLedgerFilters({
  filters = { category: '', from: '', to: '' },
  disabled = false,
  error,
  onChange,
}: {
  filters?: { category: string; from: string; to: string };
  disabled?: boolean;
  error?: string;
  onChange?: (filters: { category: string; from: string; to: string }) => void;
}) {
  return (
    <div className="billing-filters">
      <Select
        label="流水分类"
        value={filters.category}
        disabled={disabled || !onChange}
        onValueChange={(value) => onChange?.({ ...filters, category: value })}
      >
        <option value="">全部类型</option>
        {Object.entries(publisherCreditNames).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </Select>
      <DateField
        label="开始日期"
        value={filters.from}
        disabled={disabled || !onChange}
        onValueChange={(value) => onChange?.({ ...filters, from: value })}
      />
      <DateField
        label="结束日期"
        error={error}
        value={filters.to}
        disabled={disabled || !onChange}
        onValueChange={(value) => onChange?.({ ...filters, to: value })}
      />
      <Button
        variant="ghost"
        disabled={!onChange || (!filters.category && !filters.from && !filters.to)}
        onClick={() => onChange?.({ category: '', from: '', to: '' })}
      >
        重置筛选
      </Button>
    </div>
  );
}
