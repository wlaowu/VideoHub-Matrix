import { orderAmount } from '../../../src/infra/decimal';
import { isUnknownAdminResult } from './api';
import { useState } from 'react';
import { api, useQuery } from './member-api';
import {
  Alert,
  Badge,
  Button,
  Data,
  Form,
  formatTime,
  Pagination,
  TextField,
  useMutation,
} from './shared';

export type OrderState = 'draft' | 'unknown' | 'rejected' | 'paid';

export interface AdminOrder {
  id: string;
  member_id?: string;
  key_id?: string;
  email: string;
  points: string;
  rate: string;
  amount: string;
  created_at: string;
  state: OrderState;
  receipt?: string;
  issue?: string;
}

export type RefundState =
  'freezing' | 'frozen' | 'resolving' | 'transferred' | 'cancelled' | 'rejected';

export interface AdminRefund {
  id: string;
  order_id: string;
  points: string;
  amount: string;
  reason: string;
  created_at: string;
  state: RefundState;
  review?: 'pending' | 'transferred' | 'cancelled';
  outcome: string;
  reference: string;
  issue: string;
}

interface RefundListResponse {
  items: AdminRefund[];
  has_next: boolean;
}

const stateLabels: Record<RefundState, string> = {
  freezing: '冻结待核对',
  frozen: '已冻结',
  resolving: '结果待核对',
  transferred: '已退款',
  cancelled: '已取消',
  rejected: '退款未受理',
};

const stateTones: Record<RefundState, 'good' | 'warn' | 'error' | 'neutral'> = {
  freezing: 'warn',
  frozen: 'warn',
  resolving: 'warn',
  transferred: 'good',
  cancelled: 'neutral',
  rejected: 'error',
};

export function OrderRefunds({
  order,
  onPendingChange,
}: {
  order: AdminOrder;
  onPendingChange: (pending: boolean) => void;
}) {
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const path = '/orders/' + order.id + '/refunds';
  const query = useQuery<RefundListResponse>(path + '?page=' + page, version);
  const refresh = () => setVersion((n) => n + 1);
  return (
    <section className="story-section-divider" aria-label="原单退款">
      <div className="flex items-center justify-between gap-3">
        <h3>原单退款</h3>
        {!draft && (
          <Button size="sm" onClick={() => setDraft(crypto.randomUUID())}>
            发起退款
          </Button>
        )}
      </div>
      <Data query={query} onRetry={refresh}>
        {(data) =>
          data.items.length > 0 ? (
            <div className="story-form-stack">
              {data.items.map((refund) => (
                <RefundItem
                  key={refund.id}
                  value={refund}
                  path={path}
                  refresh={refresh}
                  onPendingChange={onPendingChange}
                />
              ))}
              {(page > 1 || data.has_next) && (
                <Pagination
                  page={page}
                  hasNext={data.has_next}
                  onPrevious={() => setPage(page - 1)}
                  onNext={() => setPage(page + 1)}
                />
              )}
            </div>
          ) : !draft ? (
            <p className="subtle">暂无原单退款记录。</p>
          ) : null
        }
      </Data>
      {draft && (
        <RefundForm
          id={draft}
          order={order}
          path={path}
          onPendingChange={onPendingChange}
          close={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            setPage(1);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function micros(amount: string) {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

function RefundForm({
  id,
  order,
  path,
  close,
  onSaved,
  onPendingChange,
}: {
  id: string;
  order: AdminOrder;
  path: string;
  close: () => void;
  onSaved: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const m = useMutation();
  let amount: string | undefined;
  try {
    amount = orderAmount(points, order.rate);
  } catch {
    // Invalid input has no exact six-decimal yuan amount.
  }
  const reasonSize = new TextEncoder().encode(reason.trim()).length;
  const valid = Boolean(
    amount && micros(amount) <= micros(order.amount) && reasonSize > 0 && reasonSize <= 1000,
  );
  return (
    <Form
      className="story-subcard"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void m.run(async () => {
          onPendingChange(true);
          try {
            await api(path, { data: { id, points, reason } });
            onSaved();
          } catch (error: unknown) {
            if (isUnknownAdminResult(error)) setAttempted(true);
            throw error;
          } finally {
            onPendingChange(false);
          }
        });
      }}
    >
      <TextField
        label="退回的原充值积分"
        inputMode="decimal"
        value={points}
        onChange={(e) => setPoints(e.target.value)}
        disabled={attempted || m.pending}
        required
      />
      <TextField
        label="退款原因"
        value={reason}
        maxLength={1000}
        onChange={(e) => setReason(e.target.value)}
        disabled={attempted || m.pending}
        required
      />
      <dl className="story-form-summary">
        <div>
          <dt>原单汇率</dt>
          <dd>{order.rate} 分 / 元</dd>
        </div>
        <div>
          <dt>拟退人民币</dt>
          <dd>{amount ? '¥ ' + amount : '—'}</dd>
        </div>
      </dl>
      <Alert>{m.error}</Alert>
      <div className="story-action-row story-action-row-end">
        <Button disabled={m.pending} onClick={close}>
          {attempted ? '关闭并核对原单' : '取消'}
        </Button>
        <Button type="submit" variant="primary" disabled={!valid || m.pending}>
          {m.pending ? '正在核对' : attempted ? '重试原退款单' : '确认冻结额度'}
        </Button>
      </div>
    </Form>
  );
}

function RefundItem({
  value,
  path,
  refresh,
  onPendingChange,
}: {
  value: AdminRefund;
  path: string;
  refresh: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [choice, setChoice] = useState<'' | 'transferred' | 'cancelled'>('');
  const [reference, setReference] = useState('');
  const referenceSize = new TextEncoder().encode(reference.trim()).length;
  const validReference = referenceSize > 0 && referenceSize <= 128;
  const m = useMutation();
  const target = path + '/' + value.id;
  function update(action: 'retry' | 'resolve' | 'review', data: object) {
    void m.run(async () => {
      onPendingChange(true);
      try {
        await api(target + '/' + action, { data });
        setChoice('');
        setReference('');
        refresh();
      } finally {
        onPendingChange(false);
      }
    });
  }
  return (
    <section className="story-subcard" aria-label={'退款单 ' + value.id}>
      <dl className="story-form-summary">
        <div>
          <dt>退款单号</dt>
          <dd className="identifier">{value.id}</dd>
        </div>
        <div>
          <dt>状态</dt>
          <dd>
            <Badge tone={stateTones[value.state]}>{stateLabels[value.state]}</Badge>
          </dd>
        </div>
        <div>
          <dt>原充值积分</dt>
          <dd>{value.points}</dd>
        </div>
        <div>
          <dt>退款金额</dt>
          <dd>¥ {value.amount}</dd>
        </div>
        <div>
          <dt>发起时间</dt>
          <dd>{formatTime(value.created_at)}</dd>
        </div>
        <div>
          <dt>退款原因</dt>
          <dd>{value.reason}</dd>
        </div>
        {value.reference && (
          <div>
            <dt>核对凭据</dt>
            <dd>{value.reference}</dd>
          </div>
        )}
      </dl>
      <Alert>{m.error || value.issue}</Alert>
      {value.review && (
        <div className="story-form-stack">
          <Button size="sm" disabled={m.pending} onClick={() => update('retry', {})}>
            仅查询中转状态
          </Button>
          {value.review !== 'pending' && (
            <Form
              className="story-form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (validReference) update('review', { outcome: value.review, reference });
              }}
            >
              <TextField
                label="人工核对凭据编号"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                maxLength={128}
                required
                disabled={m.pending}
              />
              <Button type="submit" disabled={!validReference || m.pending}>
                {value.review === 'transferred'
                  ? '已核实转账，登记已退款'
                  : '已核实未转账，登记已取消'}
              </Button>
            </Form>
          )}
        </div>
      )}
      {!value.review && value.state === 'frozen' && (
        <>
          <div className="story-callout">
            <p>
              额度已冻结。线下退还 ¥ {value.amount} 后，请登记转账凭据并确认。未转款时可取消冻结。
            </p>
          </div>
          {choice ? (
            <Form
              className="story-form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!validReference) return;
                update('resolve', { outcome: choice, reference });
              }}
            >
              <TextField
                label={choice === 'transferred' ? '线下转账凭据' : '未转款核对说明'}
                value={reference}
                maxLength={128}
                onChange={(e) => setReference(e.target.value)}
                required
                disabled={m.pending}
              />
              <div className="story-action-row story-action-row-end">
                <Button
                  disabled={m.pending}
                  onClick={() => {
                    setChoice('');
                    setReference('');
                  }}
                >
                  返回
                </Button>
                <Button type="submit" variant="primary" disabled={m.pending || !validReference}>
                  {choice === 'transferred' ? '确认已退还充值款' : '确认取消退款'}
                </Button>
              </div>
            </Form>
          ) : (
            <div className="story-action-row story-action-row-end">
              <Button
                variant="ghost"
                size="sm"
                disabled={m.pending}
                onClick={() => update('retry', {})}
              >
                核对退款状态
              </Button>
              <Button size="sm" disabled={m.pending} onClick={() => setChoice('cancelled')}>
                取消退款
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={m.pending}
                onClick={() => setChoice('transferred')}
              >
                登记线下退款
              </Button>
            </div>
          )}
        </>
      )}
      {!value.review && (value.state === 'freezing' || value.state === 'resolving') && (
        <div className="story-action-row story-action-row-end">
          <Button size="sm" disabled={m.pending} onClick={() => update('retry', {})}>
            核对或重试原退款单
          </Button>
        </div>
      )}
    </section>
  );
}
