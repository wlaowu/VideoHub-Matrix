import { useState } from 'react';
import { ArrowLeftRight, Coins, Plus, Wallet as WalletIcon } from 'lucide-react';
import { orderAmount } from '../../../src/infra/decimal';
import { AdminError, isUnknownAdminResult } from './api';
import { api, useQuery, type NavigateFn } from './member-api';
import type { AdminOrder } from './OrderRefunds';
import {
  Alert,
  Button,
  Card,
  col,
  Data,
  DataTable,
  Form,
  formatTime,
  Modal,
  Pagination,
  TextField,
  useMutation,
} from './shared';

interface WalletResponse {
  points: string;
  available_cny: string;
  rate: string;
}

interface LedgerEntry {
  id: string;
  kind: string;
  created_at: string;
  amount_cny: string;
  rate: string;
  points: string;
}

interface LedgerResponse {
  entries: LedgerEntry[];
  next_cursor?: string;
}

interface MemberIdentity {
  id: string;
  email: string;
  key_id?: string | null;
}

const entryKinds: Record<string, string> = {
  receipt: '充值',
  consumption: '消费',
  usage: '消费',
  refund: '退款',
};

export function SplitCellNumber({
  value,
  positiveTint = false,
}: {
  value: string;
  positiveTint?: boolean;
}) {
  const dot = value.indexOf('.');
  const intPart = dot >= 0 ? value.slice(0, dot) : value;
  const fracPart = dot >= 0 ? value.slice(dot) : '';
  const tone =
    positiveTint && value.startsWith('+')
      ? 'positive'
      : positiveTint && value.startsWith('-')
        ? 'negative'
        : undefined;
  return (
    <span className="story-split-cell" data-tone={tone} translate="no">
      <span>{intPart}</span>
      {fracPart && <span className="story-split-cell-frac">{fracPart}</span>}
    </span>
  );
}

export function SettlementEntries({
  path,
  version,
  refresh,
  archived = false,
  hasKey = true,
}: {
  path: string;
  version: number;
  refresh: () => void;
  archived?: boolean;
  hasKey?: boolean;
}) {
  const title = archived ? '历史结算流水' : '结算流水';
  if (!hasKey) {
    return (
      <div className="vb-tray">
        <Card title={title}>
          <p className="subtle">该用户未绑定 PowerTokens Key。</p>
        </Card>
      </div>
    );
  }
  return (
    <div className="vb-tray">
      <Card className="story-collection" title={title}>
        <LedgerTable path={path} version={version} refresh={refresh} title={title} />
      </Card>
    </div>
  );
}

function LedgerTable({
  path,
  version,
  refresh,
  title,
}: {
  path: string;
  version: number;
  refresh: () => void;
  title: string;
}) {
  const [cursors, setCursors] = useState(['']);
  const before = cursors.at(-1) ?? '';
  const result = useQuery<LedgerResponse>(
    path + (before ? '?' + new URLSearchParams({ before }) : ''),
    version,
  );
  return (
    <>
      <Data
        query={result}
        onRetry={refresh}
        empty={result.data?.entries.length === 0}
        emptyDescription="充值、消费和退款结算后会显示在这里。"
      >
        {(data) => (
          <DataTable<LedgerEntry>
            label={title}
            rows={data.entries}
            density="compact"
            busy={result.loading}
            rowKey={(entry) => entry.kind + ':' + entry.id}
            columns={[
              col('time', '交易时间', (entry) => formatTime(entry.created_at), 165),
              col('kind', '类型', (entry) => entryKinds[entry.kind] ?? entry.kind, 80),
              col(
                'id',
                '交易编号',
                (entry) => (
                  <span className="identifier identifier-pill" title={entry.id} translate="no">
                    {entry.id}
                  </span>
                ),
                185,
              ),
              col(
                'amount',
                '金额（元）',
                (entry) => <SplitCellNumber value={entry.amount_cny} />,
                115,
              ),
              col('rate', '展示汇率', (entry) => <span translate="no">{entry.rate}</span>, 100),
              col(
                'points',
                '积分变动',
                (entry) => <SplitCellNumber value={entry.points} positiveTint />,
                110,
              ),
            ]}
          />
        )}
      </Data>
      {(cursors.length > 1 || result.data?.next_cursor) && (
        <Pagination
          page={cursors.length}
          hasNext={Boolean(result.data?.next_cursor) && !result.loading}
          onPrevious={() => setCursors((current) => current.slice(0, -1))}
          onNext={() => {
            const next = result.data?.next_cursor;
            if (next) setCursors((current) => [...current, next]);
          }}
        />
      )}
    </>
  );
}

export function MemberFinance({
  path,
  member,
  canRecharge,
  version,
  refresh,
  navigate,
}: {
  path: string;
  member: MemberIdentity;
  canRecharge: boolean;
  version: number;
  refresh: () => void;
  navigate: NavigateFn;
}) {
  if (!member.key_id)
    return (
      <div className="vb-tray">
        <Card title="积分账户">
          <p className="subtle">完成 PowerTokens 开户后，可查看余额和结算流水。</p>
        </Card>
      </div>
    );
  return (
    <>
      <Wallet
        path={path}
        version={version}
        member={member}
        canRecharge={canRecharge}
        refresh={refresh}
        navigate={navigate}
      />
      <SettlementEntries path={path + '/entries'} version={version} refresh={refresh} />
    </>
  );
}

function Wallet({
  path,
  member,
  version,
  canRecharge,
  refresh,
  navigate,
}: {
  path: string;
  member: MemberIdentity;
  version: number;
  canRecharge: boolean;
  refresh: () => void;
  navigate: NavigateFn;
}) {
  const wallet = useQuery<WalletResponse>(path + '/wallet', version);
  const [rechargeRate, setRechargeRate] = useState<string | null>(null);
  const rate = wallet.data?.rate;
  return (
    <>
      <div className="vb-tray">
        <Card
          title="积分账户"
          actions={
            canRecharge && (
              <Button
                variant="primary"
                disabled={
                  wallet.loading || wallet.version !== version || Boolean(wallet.error) || !rate
                }
                onClick={() => rate && setRechargeRate(rate)}
              >
                <Plus size={16} aria-hidden="true" /> 登记积分
              </Button>
            )
          }
        >
          <Data query={wallet} onRetry={refresh}>
            {(data) => (
              <dl className="story-wallet-metrics">
                <div data-featured="true">
                  <span className="story-wallet-icon" data-tone="emerald" aria-hidden="true">
                    <Coins size={16} strokeWidth={1.8} />
                  </span>
                  <div className="story-wallet-body">
                    <dt>可用积分</dt>
                    <dd translate="no">{data.points}</dd>
                  </div>
                </div>
                <div>
                  <span className="story-wallet-icon" data-tone="teal" aria-hidden="true">
                    <WalletIcon size={16} strokeWidth={1.8} />
                  </span>
                  <div className="story-wallet-body">
                    <dt>可用人民币</dt>
                    <dd translate="no">¥ {data.available_cny}</dd>
                  </div>
                </div>
                <div>
                  <span className="story-wallet-icon" data-tone="indigo" aria-hidden="true">
                    <ArrowLeftRight size={16} strokeWidth={1.8} />
                  </span>
                  <div className="story-wallet-body">
                    <dt>现行汇率</dt>
                    <dd translate="no">{data.rate} 分 / 元</dd>
                  </div>
                </div>
              </dl>
            )}
          </Data>
        </Card>
      </div>
      {rechargeRate && (
        <RechargeModal
          member={member}
          rate={rechargeRate}
          close={() => setRechargeRate(null)}
          onSaved={(order) => {
            setRechargeRate(null);
            void navigate('/admin/orders?' + new URLSearchParams({ q: order.id }));
          }}
        />
      )}
    </>
  );
}

function RechargeModal({
  member,
  rate,
  close,
  onSaved,
}: {
  member: MemberIdentity;
  rate: string;
  close: () => void;
  onSaved: (order: AdminOrder) => void;
}) {
  const [points, setPoints] = useState('');
  const [id] = useState(() => crypto.randomUUID());
  const [uncertain, setUncertain] = useState(false);
  const [rateChanged, setRateChanged] = useState(false);
  const mutation = useMutation();
  let amount: string | undefined;
  try {
    amount = orderAmount(points, rate);
  } catch {
    // Invalid input has no exact six-decimal yuan amount.
  }
  return (
    <Modal
      title="新建充值单"
      closeDisabled={mutation.pending}
      initialFocus="#recharge-points"
      onClose={close}
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          if (!amount || rateChanged) return;
          void mutation.run(async () => {
            try {
              onSaved(
                await api<AdminOrder>('/orders', {
                  data: { id, member_id: member.id, points, rate },
                }),
              );
            } catch (error: unknown) {
              if (isUnknownAdminResult(error)) setUncertain(true);
              if (error instanceof AdminError && error.code === 'RATE_CHANGED')
                setRateChanged(true);
              throw error;
            }
          });
        }}
      >
        <div className="modal-body story-form-stack">
          <div className="story-entity-banner">
            <div className="story-entity-banner-meta">
              <span className="subtle">充值账户</span>
              <strong>{member.email}</strong>
            </div>
          </div>
          <TextField
            id="recharge-points"
            label="充值积分"
            inputMode="decimal"
            required
            value={points}
            disabled={mutation.pending || uncertain || rateChanged}
            onChange={(e) => setPoints(e.target.value.trim())}
          />
          <dl className="story-form-summary">
            <div>
              <dt>下单汇率</dt>
              <dd>{rate} 分 / 元</dd>
            </div>
            <div>
              <dt>应入账人民币</dt>
              <dd>{amount ? '¥ ' + amount : '—'}</dd>
            </div>
          </dl>
          {points && !amount && (
            <Alert>请输入正数积分，换算后的人民币金额须精确到最多六位小数。</Alert>
          )}
          {uncertain && <p className="identifier">原订单号 {id}</p>}
          <Alert>{mutation.error}</Alert>
          {rateChanged && <p>请关闭此窗口，刷新积分账户后核对新汇率。</p>}
        </div>
        <div className="modal-footer">
          <Button onClick={close} disabled={mutation.pending}>
            {uncertain ? '关闭并核对原单' : '取消'}
          </Button>
          <Button
            variant="primary"
            type="submit"
            disabled={!amount || rateChanged}
            busy={mutation.pending}
          >
            {uncertain ? '核对或重试原单' : '保存充值单'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
