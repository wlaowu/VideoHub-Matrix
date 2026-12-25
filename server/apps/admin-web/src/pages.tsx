import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  Check,
  Clock3,
  Coins,
  Copy,
  Download,
  KeyRound,
  PackageCheck,
  Plus,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useConfirm } from '@videobuddy/platform-ui/components/ui/ConfirmDialog';
import {
  downloadAdminCsv,
  refreshAdminSummary,
  useAdminSummary,
  type AdminExportKind,
} from './admin-summary';
import { api, useQuery, type NavigateFn } from './member-api';
import { brand } from './brand';
import { isUnknownAdminResult } from './api';
import { ModelAccess, type AuthorizationResponse } from './ModelAccess';
import { MemberFinance, SettlementEntries, SplitCellNumber } from './MemberFinance';
import { OrderRefunds, type AdminOrder, type OrderState } from './OrderRefunds';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardState,
  col,
  Data,
  DataTable,
  Form,
  formatTime,
  Link,
  Modal,
  Notice,
  PageHeader,
  Pagination,
  SearchForm,
  Segmented,
  Select,
  TextField,
  Toggle,
  useMutation,
  type CardStateKind,
  type RevisionValue,
  type TableColumn,
} from './shared';

export interface AdminCollectionPageProps {
  location: URL;
  navigate: NavigateFn;
  query: string;
  page: number;
}

interface AdminCard {
  id: string;
  days: number;
  key_id?: string | null;
  confirmed_revision?: RevisionValue | null;
  sync_error?: string | null;
  sync_pending?: boolean;
  closing_at?: string | null;
  enabled: boolean;
  revision: RevisionValue;
  email?: string;
  deleted_at?: string;
  activated_at?: string;
  expires_at?: string;
  state: CardStateKind;
  device_bound: boolean;
}
type CardDraft = Partial<AdminCard> & Pick<AdminCard, 'days' | 'enabled'>;
type ReviewState = 'pending' | 'approved' | 'rejected';
interface AdminMember {
  id: string;
  email: string;
  label: string;
  archived: boolean;
  profile_revision: RevisionValue;
  created_at: string;
  review: ReviewState;
  card: AdminCard | null;
  key_id?: string | null;
  sync_pending?: boolean;
  provisioning_issue?: string;
  closing_at?: string | null;
  close_issue?: string | null;
}
interface ArchivedMemberRow {
  id: string;
  email: string;
  card_id: string | null;
  closed_at: string;
  operator: string;
  outcome?: string;
}
interface MemberOperationRow {
  id: string;
  member_id: string;
  email: string;
  action: string;
  details: string;
  operator: string;
  created_at: string;
}
interface PaginatedItems<T> {
  items: T[];
  has_next: boolean;
}

interface IssuedCard {
  id: string;
  code: string;
}

type CardSaveResult =
  | (AdminCard & { code?: undefined; items?: undefined })
  | (IssuedCard & { items?: undefined })
  | { items: IssuedCard[]; code?: undefined };

function Heading({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <PageHeader
      className="max-[761px]:[&>.ui-page-header-copy]:basis-full!"
      title={title}
      description={description}
      actions={children}
    />
  );
}

function renderBentoValue(value: string): ReactNode {
  const match = /^(¥\s*)?([0-9,]+)(\.[0-9]+)?(\s+\S.*)?$/.exec(value.trim());
  if (!match) return value;
  const [, prefix, whole, fraction, unit] = match;
  return (
    <>
      {prefix && <span className="story-bento-prefix">{prefix.trim()}</span>}
      <span>{whole}</span>
      {fraction && <span className="story-bento-fraction">{fraction}</span>}
      {unit && <span className="story-bento-unit">{unit.trim()}</span>}
    </>
  );
}

function formatDecimalDisplay(raw: string | undefined, minFractionDigits = 1, prefix = ''): string {
  if (raw === undefined) return '—';
  const trimmed = raw.trim() || '0';
  const [wholeRaw = '0', fracRaw = ''] = trimmed.split('.');
  const formattedWhole = /^\d+$/.test(wholeRaw)
    ? BigInt(wholeRaw).toLocaleString('en-US')
    : wholeRaw;
  const frac = fracRaw.padEnd(minFractionDigits, '0');
  const p = prefix || '';
  return minFractionDigits > 0 || frac ? `${p}${formattedWhole}.${frac}` : `${p}${formattedWhole}`;
}

type BentoIconTone = 'emerald' | 'teal' | 'indigo' | 'amber' | 'slate';

interface BentoItem {
  label: string;
  value: string;
  sub?: string;
  icon: LucideIcon;
  iconTone?: BentoIconTone;
  badge?: {
    kind: 'chip' | 'pill';
    tone?: 'ok' | 'warn' | 'neutral';
    label: string;
    live?: boolean;
  };
  onClick?: () => void;
}

function BentoStrip({ items }: { items: BentoItem[] }) {
  return (
    <div className="story-bento-strip" role="region" aria-label="本页数据概览">
      {items.map((item) => {
        const Icon = item.icon;
        const inner = (
          <>
            <span
              className="story-bento-icon"
              data-tone={item.iconTone || 'emerald'}
              aria-hidden="true"
            >
              <Icon size={16.5} strokeWidth={1.8} />
            </span>
            <div className="story-bento-body">
              <span className="story-bento-label">{item.label}</span>
              <div className="story-bento-foot">
                <strong className="story-bento-value" translate="no">
                  {renderBentoValue(item.value)}
                </strong>
                {item.badge?.kind === 'pill' ? (
                  <span className="story-bento-pill" data-tone={item.badge.tone || 'neutral'}>
                    <span
                      className={'story-bento-pill-dot' + (item.badge.live ? ' vb-live-dot' : '')}
                    />
                    <span>{item.badge.label}</span>
                  </span>
                ) : item.badge?.kind === 'chip' ? (
                  <span className="story-bento-chip" data-tone={item.badge.tone || 'neutral'}>
                    {item.badge.label}
                  </span>
                ) : item.sub ? (
                  <span className="story-bento-sub">{item.sub}</span>
                ) : null}
              </div>
            </div>
          </>
        );
        return item.onClick ? (
          <Button
            key={item.label}
            type="button"
            variant="ghost"
            size="none"
            className="story-bento-card"
            onClick={item.onClick}
          >
            {inner}
          </Button>
        ) : (
          <div key={item.label} className="story-bento-card">
            {inner}
          </div>
        );
      })}
    </div>
  );
}

function ExportCsvButton({
  kind,
  params,
  onFeedback,
}: {
  kind: AdminExportKind;
  params?: Record<string, string | undefined>;
  onFeedback: (notice: ReactNode) => void;
}) {
  const [exporting, setExporting] = useState(false);
  return (
    <Button
      title="按当前筛选导出，最多 5000 条"
      busy={exporting}
      disabled={exporting}
      onClick={() => {
        onFeedback(null);
        setExporting(true);
        void downloadAdminCsv(kind, params)
          .then(({ truncated }) => {
            if (truncated)
              onFeedback(
                <Notice tone="warning">
                  CSV 已截断，仅导出前 5000 条记录。请缩小筛选范围后重新导出。
                </Notice>,
              );
          })
          .catch((err: unknown) => {
            onFeedback(<Alert>{err instanceof Error ? err.message : '导出审计 CSV 失败'}</Alert>);
          })
          .finally(() => setExporting(false));
      }}
    >
      <Download size={15} aria-hidden="true" />
      导出审计 CSV
    </Button>
  );
}

function renderTime(value?: string | number | Date | null) {
  const text = formatTime(value);
  if (text === '—') return <span className="subtle">—</span>;
  const spaceIndex = text.indexOf(' ');
  if (spaceIndex < 0)
    return (
      <span className="story-time-cell" translate="no">
        {text}
      </span>
    );
  return (
    <span className="story-time-cell" translate="no">
      <span>{text.slice(0, spaceIndex)}</span>{' '}
      <span className="story-time-clock">{text.slice(spaceIndex + 1)}</span>
    </span>
  );
}

const emailCol = col<{ email?: string | null }>(
  'email',
  '用户',
  (x) =>
    x.email ? (
      <span className="story-user-cell">
        <span className="story-user-email" translate="no">
          {x.email}
        </span>
      </span>
    ) : (
      <span className="subtle">—</span>
    ),
  168,
);
const keyCol = col<{ id: string }>(
  'id',
  '编号',
  (x) => (
    <span className="identifier identifier-pill" title={x.id} translate="no">
      {x.id}
    </span>
  ),
  94,
);
const updatedCol = col<{ created_at?: string | null }>(
  'created_at',
  '创建时间',
  (x) => renderTime(x.created_at),
  112,
);

const reviewLabels = { pending: '待审核', approved: '已通过', rejected: '未通过' } as const;
const reviewTones = { pending: 'warning', approved: 'success', rejected: 'error' } as const;

function reviewFilter(value: string | null): ReviewState | '' {
  return value === 'pending' || value === 'approved' || value === 'rejected' ? value : '';
}

function ReviewBadge({ state }: { state: ReviewState }) {
  return <Badge tone={reviewTones[state]}>{reviewLabels[state]}</Badge>;
}

function MemberState({ member }: { member: AdminMember }) {
  if (member.archived) return <Badge>已归档</Badge>;
  if (member.closing_at) return <Badge tone="warning">待关户</Badge>;
  if (!member.card) return <Badge>未绑卡</Badge>;
  if (pendingRevocation(member)) return <Badge tone="warning">撤权待核对</Badge>;
  if (member.card.state === 'active' && member.card.device_bound === false)
    return <Badge>待绑设备</Badge>;
  return <CardState card={member.card} />;
}

function Collection<T extends { id: string }>({
  section,
  path,
  props,
  label,
  placeholder,
  columns,
  actions,
  actionWidth = 80,
  version,
  refresh,
  emptyDescription,
  renderOverview,
  headerTabs,
}: {
  section: string;
  path: string;
  props: AdminCollectionPageProps;
  label: string;
  placeholder: string;
  columns: TableColumn<T>[];
  actions?: (row: T) => ReactNode;
  actionWidth?: number;
  version: number;
  refresh: () => void;
  emptyDescription: string;
  renderOverview?: (items: T[]) => ReactNode;
  headerTabs?: ReactNode;
}) {
  const { query, page, navigate } = props;
  const reviewId = useId();
  const filterable = path === '/members';
  const review = filterable ? reviewFilter(props.location.searchParams.get('review')) : '';
  const search = (q: string, p = 1, state = review) => {
    const params = new URLSearchParams();
    const view = props.location.searchParams.get('view');
    if (section === 'members' && view) params.set('view', view);
    if (q) params.set('q', q);
    if (state) params.set('review', state);
    if (p > 1) params.set('page', String(p));
    void navigate('/admin/' + section + (params.size ? '?' + params : ''));
  };
  const parameters = new URLSearchParams({ q: query, page: String(page) });
  if (review) parameters.set('review', review);
  const data = useQuery<PaginatedItems<T>>(path + '?' + parameters, version);
  return (
    <>
      {data.data && renderOverview?.(data.data.items)}
      <div className="vb-tray">
        <Card className="story-collection">
          <div className="story-collection-bar">
            <div className="story-collection-bar-left">
              {headerTabs ?? (
                <>
                  <h2 className="story-collection-title">{label}</h2>
                  {data.data && (
                    <span className="story-count-chip" aria-hidden="true" translate="no">
                      {data.data.items.length} 条记录
                    </span>
                  )}
                </>
              )}
            </div>
            <search className="story-toolbar story-toolbar-inline" aria-label={label + '筛选'}>
              <SearchForm value={query} onSearch={search} placeholder={placeholder} />
              {filterable && (
                <div className="story-filter-select">
                  <Select
                    id={reviewId}
                    name="review"
                    label="审核状态"
                    layout="inline"
                    value={review}
                    onValueChange={(next) => search(query, 1, reviewFilter(next))}
                  >
                    <option value="">全部状态</option>
                    {Object.entries(reviewLabels).map(([state, title]) => (
                      <option key={state} value={state}>
                        {title}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="story-refresh-button"
                aria-label="刷新列表"
                onClick={refresh}
              >
                <RefreshCw size={14.5} aria-hidden="true" />
              </Button>
            </search>
          </div>
          <Data
            query={data}
            onRetry={refresh}
            empty={data.data?.items.length === 0}
            emptyDescription={query || review ? '没有匹配当前搜索条件的记录。' : emptyDescription}
          >
            {(value) => (
              <>
                <DataTable
                  label={label}
                  columns={columns}
                  rows={value.items}
                  actions={actions}
                  stickyActions
                  className={filterable ? 'max-sm:[&_.ui-table-actions]:static!' : undefined}
                  actionWidth={actionWidth}
                  density="compact"
                  busy={data.loading}
                />
                <Pagination
                  page={page}
                  hasNext={value.has_next}
                  onPrevious={() => search(query, page - 1)}
                  onNext={() => search(query, page + 1)}
                />
              </>
            )}
          </Data>
        </Card>
      </div>
    </>
  );
}

function useVersion(): [number, () => void] {
  const [version, setVersion] = useState(0);
  return [
    version,
    () => {
      setVersion((n) => n + 1);
      refreshAdminSummary();
    },
  ];
}

let memberListNotice: string | null = null;
const memberActions: Record<string, string> = {
  created: '新增用户',
  registered: '自助注册',
  legacy_created: '建立会员',
  label_changed: '修改备注名',
  duration_changed: '修改授权天数',
  enabled: '启用授权',
  disabled: '停用授权',
  card_deleted: '删除卡密',
  deleted: '归档会员',
  archived: '归档会员',
  recharge_created: '登记积分',
  recharge_paid: '充值入账',
  refund_reviewed: '人工核对退款',
  refund_review_required: '退款异常待核对',
  refund_created: '发起退款',
  refund_frozen: '冻结退款额度',
  refund_transferred: '确认线下退款',
  refund_cancelled: '取消退款',
  refund_rejected: '退款未受理',
  closure_requested: '申请关户',
  card_changed: '更换卡密',
  review_approved: '通过审核',
  review_rejected: '拒绝申请',
  device_released: '解绑设备',
  device_recovered: '恢复本机授权',
};

const memberEmailCol = col<AdminMember>(
  'email',
  '用户',
  (m) => (
    <span className="story-user-cell">
      <span className="story-user-meta">
        <span className="story-user-email" title={m.email} translate="no">
          {m.email}
        </span>
        <span className="story-user-sub" aria-hidden="true">
          {m.closing_at
            ? '待关户核对中'
            : m.review === 'pending'
              ? '新注册工作台准入申请'
              : m.review === 'rejected'
                ? '准入申请未通过'
                : m.card
                  ? `${m.card.days} 天授权 · ${m.card.device_bound ? '已绑设备' : '待绑设备'}`
                  : '已准入 · 待绑定授权卡密'}
        </span>
      </span>
    </span>
  ),
  196,
);

export function UsersPage(props: AdminCollectionPageProps) {
  const [version, refresh] = useVersion();
  const summary = useAdminSummary(version);
  const [notice, setNotice] = useState<string | null>(() => memberListNotice);
  const [exportNotice, setExportNotice] = useState<ReactNode>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const quickMutation = useMutation();
  const [approvalWarning, setApprovalWarning] = useState('');
  useEffect(() => {
    memberListNotice = null;
  }, []);
  const rawView = props.location.searchParams.get('view');
  const view: 'members' | 'operations' | 'archives' =
    rawView === 'operations' || rawView === 'archives' ? rawView : 'members';
  const selectView = (tab: 'members' | 'operations' | 'archives') =>
    void props.navigate('/admin/members' + (tab === 'members' ? '' : '?view=' + tab));
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<string | null>(null);
  const reviewFilterParam = reviewFilter(props.location.searchParams.get('review'));

  const s = summary.data;
  const pendingCount = s?.members.pending_review ?? 0;
  const activeAuth = s?.members.authorized_active;
  const newWeek = s?.members.new_this_week ?? 0;
  const todayPts = s?.orders.today_points;
  const totalCny = s?.orders.net_paid_cny;

  const viewTabs = (
    <Segmented
      label="用户管理视图"
      variant="line"
      value={view}
      onChange={selectView}
      options={[
        { value: 'members', label: '用户列表' },
        { value: 'operations', label: '操作记录' },
        { value: 'archives', label: '已归档用户' },
      ]}
    />
  );

  const paidOrders = s?.orders.paid_count ?? 0;

  return (
    <>
      <Heading title="用户管理" description="工作台注册准入审核、活跃设备吊销与独立结算账户绑定">
        <ExportCsvButton
          kind={view}
          params={{
            q: props.query || undefined,
            review: view === 'members' ? reviewFilterParam || undefined : undefined,
          }}
          onFeedback={setExportNotice}
        />
        <Button onClick={() => void props.navigate('/admin/cards?issue=1')}>
          <KeyRound size={14} aria-hidden="true" /> 批量签发卡密
        </Button>
        <Button variant="primary" onClick={() => setCreating(true)}>
          <Plus size={15} aria-hidden="true" /> 新增用户
        </Button>
      </Heading>
      {notice && <Notice tone="success">{notice}</Notice>}
      {approvalWarning && <Notice tone="warning">{approvalWarning}</Notice>}
      {exportNotice}
      <Alert>{quickMutation.error || summary.error}</Alert>
      <BentoStrip
        items={[
          {
            label: '今日入账总积分',
            value: formatDecimalDisplay(todayPts, 1),
            icon: Coins,
            iconTone: 'emerald',
            sub: s ? `累计入账 ${paidOrders} 笔` : undefined,
          },
          {
            label: '累计净充值',
            value: formatDecimalDisplay(totalCny, 2, '¥'),
            icon: Wallet,
            iconTone: 'teal',
            sub: s
              ? `已退款 ${formatDecimalDisplay(s.orders.total_refunded_cny, 2, '¥')}`
              : undefined,
          },
          {
            label: '活跃已授权会员',
            value: activeAuth === undefined ? '—' : `${activeAuth.toLocaleString('en-US')} 人`,
            icon: Users,
            iconTone: 'indigo',
            sub: s ? `本周新增 +${newWeek}` : undefined,
          },
          {
            label: '待审核准入申请',
            value: s ? `${pendingCount.toLocaleString('en-US')} 单` : '—',
            icon: ShieldAlert,
            iconTone: pendingCount > 0 ? 'amber' : 'slate',
            badge:
              pendingCount > 0
                ? { kind: 'pill', tone: 'warn', label: '待处理', live: true }
                : undefined,
            sub: !s || pendingCount > 0 ? undefined : '当前无待审队列',
            onClick:
              pendingCount > 0
                ? () => void props.navigate('/admin/members?review=pending')
                : undefined,
          },
        ]}
      />
      {view === 'archives' ? (
        <Collection<ArchivedMemberRow>
          section="members"
          path="/members/archives"
          props={props}
          label="已归档用户"
          headerTabs={viewTabs}
          placeholder="搜索邮箱或用户编号"
          version={version}
          refresh={refresh}
          emptyDescription="已完成删除的用户会显示在这里。"
          columns={[
            emailCol,
            keyCol,
            col('operator', '归档人', (m) => m.operator, 120),
            col('outcome', '中转核对', (m) => closureOutcomes[m.outcome || ''] || '—', 165),
            col('closed_at', '归档时间', (m) => renderTime(m.closed_at), 156),
          ]}
          actionWidth={108}
          actions={(m) => (
            <Button asChild variant="ghost" size="sm">
              <Link
                className="table-link"
                href={'/admin/members/' + m.id + props.location.search}
                navigate={props.navigate}
              >
                查看详情
              </Link>
            </Button>
          )}
        />
      ) : view === 'operations' ? (
        <Collection<MemberOperationRow>
          section="members"
          path="/members/operations"
          props={props}
          label="操作记录"
          headerTabs={viewTabs}
          placeholder="搜索邮箱、用户编号或操作人"
          columns={[
            emailCol,
            col(
              'member_id',
              '用户编号',
              (m) => (
                <span className="identifier identifier-pill" title={m.member_id} translate="no">
                  {m.member_id}
                </span>
              ),
              180,
            ),
            col('action', '操作', (m) => memberActions[m.action] || m.action, 125),
            col('details', '说明', (m) => m.details || '—', 200),
            col('operator', '操作人', (m) => m.operator, 105),
            updatedCol,
          ]}
          version={version}
          refresh={refresh}
          emptyDescription="用户资料和授权的操作会显示在这里。"
        />
      ) : (
        <Collection<AdminMember>
          section="members"
          path="/members"
          props={props}
          label="用户列表"
          headerTabs={viewTabs}
          placeholder="搜索邮箱、备注名或用户编号"
          columns={[
            memberEmailCol,
            col('review', '注册审核', (m) => <ReviewBadge state={m.review} />, 86),
            col('label', '客户备注名', (m) => m.label || <span className="subtle">—</span>, 86),
            { ...keyCol, width: 82 },
            col('state', '账号状态', (m) => <MemberState member={m} />, 108),
            col('expiry', '到期时间', (m) => renderTime(m.card?.expires_at), 120),
            { ...updatedCol, width: 120 },
          ]}
          actions={(m) => (
            <div className="story-row-actions member-row-actions">
              <Button asChild variant="ghost" size="sm">
                <Link
                  className="table-link"
                  href={'/admin/members/' + m.id + props.location.search}
                  navigate={props.navigate}
                >
                  详情
                </Link>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setManaging(m.id)}
                aria-label={'管理用户 ' + m.email}
              >
                管理
              </Button>
              <MemberRemoval
                member={m}
                compact
                onResult={(msg) => {
                  setApprovalWarning('');
                  setNotice(msg);
                  refresh();
                }}
              />
              {m.review === 'pending' && !m.archived && !m.closing_at && (
                <Button
                  size="sm"
                  className="story-approve-button"
                  aria-label={'批准准入 ' + m.email}
                  busy={approvingId === m.id && quickMutation.pending}
                  disabled={quickMutation.pending}
                  onClick={() => {
                    setApprovingId(m.id);
                    void quickMutation
                      .run(async () => {
                        setApprovalWarning('');
                        const result = await api<{ key_error?: string }>(
                          '/members/' + m.id + '/review',
                          {
                            data: { state: 'approved' },
                          },
                        );
                        setApprovalWarning(result.key_error ?? '');
                        setNotice(`已批准 ${m.email} 的工作台准入申请。`);
                        refresh();
                      })
                      .finally(() => setApprovingId(null));
                  }}
                >
                  <Check size={13.5} aria-hidden="true" /> 批准准入
                </Button>
              )}
            </div>
          )}
          actionWidth={196}
          version={version}
          refresh={refresh}
          emptyDescription={`用户在 ${brand.product} 完成注册后会显示在这里。`}
        />
      )}
      {creating && (
        <CreateMemberModal
          close={() => {
            setCreating(false);
            refresh();
          }}
          openMember={(id) => {
            setCreating(false);
            void props.navigate('/admin/members/' + encodeURIComponent(id) + props.location.search);
          }}
        />
      )}
      {managing && (
        <MemberManagementModal
          id={managing}
          close={() => setManaging(null)}
          onChange={refresh}
          onDeleted={(msg) => {
            setManaging(null);
            setApprovalWarning('');
            setNotice(msg);
            refresh();
          }}
        />
      )}
    </>
  );
}

function MemberEditFields({
  member,
  apply,
  busy,
}: {
  member: AdminMember;
  apply: (route: string, data: unknown, message: string) => void;
  busy: boolean;
}) {
  const [label, setLabel] = useState(member.label || '');
  const card = member.card;
  const [days, setDays] = useState(String(card?.days ?? ''));
  return (
    <div className="story-form-stack">
      <Form
        className="story-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          apply(
            '/members/' + member.id + '/edit',
            { label, profile_revision: member.profile_revision },
            '客户备注名已保存。',
          );
        }}
      >
        <TextField
          label="客户备注名"
          placeholder="填写便于识别的客户或团队名称…"
          value={label}
          maxLength={80}
          disabled={busy}
          onChange={(e) => setLabel(e.target.value)}
        />
        <Button type="submit" disabled={busy || label.trim() === (member.label || '')}>
          保存备注名
        </Button>
      </Form>
      {card && !card.deleted_at && (
        <Form
          className="story-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            apply(
              '/cards/' + card.id,
              { days: Number(days), enabled: card.enabled, revision: card.revision },
              '授权天数已保存。',
            );
          }}
        >
          <TextField
            label="授权总天数"
            type="number"
            min={1}
            max={3652058}
            required
            value={days}
            disabled={busy}
            onChange={(e) => setDays(e.target.value)}
          />
          <Button type="submit" disabled={busy || Number(days) === card.days}>
            保存授权天数
          </Button>
        </Form>
      )}
    </div>
  );
}

const closureOutcomes: Record<string, string> = {
  never_provisioned: '未开通过中转账户',
  relay_binding_absent: '中转无绑定',
  relay_closed: '中转账户已关闭',
  shared_account_retained: '已解除绑定，共用账户保留',
};

function MemberRemoval({
  member,
  busy,
  compact = false,
  danger = false,
  onResult,
}: {
  member: AdminMember;
  busy?: boolean;
  compact?: boolean;
  danger?: boolean;
  onResult: (message: string, completed: boolean) => void;
}) {
  const confirm = useConfirm();
  const mutation = useMutation();
  const [confirming, setConfirming] = useState(false);
  const closing = Boolean(member.closing_at);
  const direct = !member.card && !member.key_id && !closing;
  const label = closing ? '重试关户核对' : '归档会员';
  async function remove() {
    setConfirming(true);
    const accepted = await confirm(
      direct
        ? '归档将注销会员会话，并核对是否曾开通 PowerTokens。'
        : '归档将撤销软件授权和设备会话，并核对 PowerTokens 绑定。中转余额、欠款或未完成结算可能需要继续处理。',
      {
        title: label,
        description: member.email,
        confirmLabel: closing ? '确认重试' : '确认归档',
      },
    );
    setConfirming(false);
    if (!accepted) return;
    await mutation.run(async () => {
      const result = await api<{
        completed: boolean;
        closed: boolean;
        outcome?: string;
        close_issue?: string;
      }>('/members/' + member.id + '/delete', {
        data: {
          profile_revision: member.profile_revision,
          ...(member.card && { revision: member.card.revision }),
        },
      });
      const completed = result.completed ?? result.closed;
      const outcome = closureOutcomes[result.outcome || ''];
      onResult(
        completed
          ? direct || !outcome
            ? '会员已归档。'
            : '会员已归档。' + outcome + '。'
          : '软件授权已撤销，等待关户核对。' + (result.close_issue || '请稍后重试。'),
        completed,
      );
    });
  }
  return (
    <>
      <Button
        variant={danger ? 'danger' : 'ghost'}
        size={compact ? 'sm' : 'default'}
        disabled={busy || confirming}
        busy={mutation.pending}
        onClick={() => void remove()}
      >
        {label}
      </Button>
      <Alert>{mutation.error}</Alert>
    </>
  );
}

function MemberManagementModal({
  id,
  close,
  onChange,
  onDeleted,
}: {
  id: string;
  close: () => void;
  onChange: () => void;
  onDeleted: (msg: string) => void;
}) {
  const [version, refresh] = useVersion();
  const user = useQuery<AdminMember>('/members/' + id, version);
  const mutation = useMutation();
  const confirm = useConfirm();
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');
  const apply = (route: string, data: unknown, message: string) =>
    void mutation.run(async () => {
      setWarning('');
      const result = await api<{ sync_pending?: boolean; key_error?: string }>(route, { data });
      if (result.sync_pending && route.startsWith('/cards/'))
        setWarning(result.key_error || '中转授权待核对，请稍后刷新用户详情。');
      setNotice(message);
      refresh();
      onChange();
    });
  return (
    <Modal
      title="管理用户"
      description="修改客户备注名、卡密授权天数与账户归档状态。"
      onClose={() => {
        if (!mutation.pending) close();
      }}
    >
      <div className="modal-body story-form-stack">
        <Data query={user} onRetry={refresh}>
          {(m) => {
            const card = m.card;
            return (
              <div className="story-form-stack">
                <div className="story-entity-banner">
                  <div className="story-entity-banner-meta">
                    <strong translate="no">{m.email}</strong>
                    <span className="identifier" translate="no">
                      {m.id}
                    </span>
                  </div>
                  <MemberState member={m} />
                </div>
                {!m.archived && (
                  <>
                    {!m.closing_at && (
                      <MemberEditFields
                        key={String(m.profile_revision) + '/' + String(card?.revision ?? '')}
                        member={m}
                        apply={apply}
                        busy={mutation.pending || user.loading}
                      />
                    )}
                    {m.closing_at && (
                      <Notice tone="warning">{m.close_issue || '等待关户核对。'}</Notice>
                    )}
                    <div className="story-account-controls">
                      <span className="subtle">账户与授权控制</span>
                      <div className="story-action-row">
                        {card && !card.deleted_at && !m.closing_at && (
                          <Button
                            disabled={mutation.pending || user.loading}
                            onClick={async () => {
                              if (
                                card.enabled &&
                                !(await confirm('停用后，会员将无法使用此卡访问托管模型。', {
                                  title: '停用用户',
                                  description: m.email,
                                  confirmLabel: '确认停用',
                                }))
                              )
                                return;
                              apply(
                                '/cards/' + card.id,
                                {
                                  revision: card.revision,
                                  days: card.days,
                                  enabled: !card.enabled,
                                },
                                card.enabled ? '已停用软件授权。' : '已恢复软件授权。',
                              );
                            }}
                          >
                            {card.enabled ? '停用用户' : '恢复软件授权'}
                          </Button>
                        )}
                        <MemberRemoval
                          member={m}
                          danger
                          busy={mutation.pending || user.loading}
                          onResult={(message, completed) => {
                            setWarning('');
                            if (completed) onDeleted(message);
                            else {
                              setNotice(message);
                              refresh();
                              onChange();
                            }
                          }}
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          }}
        </Data>
        <Alert>{mutation.error}</Alert>
        {warning && <Notice tone="warning">{warning}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
      </div>
      <div className="modal-footer">
        <Button onClick={close} disabled={mutation.pending}>
          关闭
        </Button>
      </div>
    </Modal>
  );
}

function CreateMemberModal({
  close,
  openMember,
}: {
  close: () => void;
  openMember: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [email, setEmail] = useState('');
  const [card, setCard] = useState('');
  const cardId = useId();
  const cards = useQuery<PaginatedItems<AdminCard>>(
    '/cards?' + new URLSearchParams({ available: '1', q: query }),
  );
  const mutation = useMutation();
  const validCard = !card || (!cards.loading && cards.data?.items.some((item) => item.id === card));
  return (
    <Modal
      title="新增用户"
      onClose={() => {
        if (!mutation.pending) close();
      }}
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
          if (!validCard) return;
          void mutation.run(async () => {
            const member = await api<{ id: string }>('/members', {
              data: { email, ...(card && { card_id: card }) },
            });
            openMember(member.id);
          });
        }}
      >
        <div className="modal-body story-form-stack">
          <div className="story-callout">
            <p>新增用户会直接通过审核并申请 PowerTokens 开户。若关联卡密，授权从创建时起算。</p>
            <p>用户可在客户端通过找回密码设置初始密码。</p>
          </div>
          <TextField
            label="用户邮箱"
            type="email"
            spellCheck={false}
            autoCapitalize="none"
            placeholder="例如 name@example.com…"
            required
            value={email}
            disabled={mutation.pending}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label="搜索卡编号"
            spellCheck={false}
            placeholder="按卡编号筛选可用卡密…"
            value={query}
            disabled={mutation.pending}
            onChange={(e) => {
              setQuery(e.target.value);
              setCard('');
            }}
          />
          <Select
            id={cardId}
            name="card_id"
            label="关联卡密"
            value={card}
            disabled={cards.loading || mutation.pending}
            onValueChange={(next) => setCard(next)}
          >
            <option value="">{cards.loading ? '正在查询卡密…' : '稍后由用户激活'}</option>
            {cards.data?.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id} · {item.days} 天
              </option>
            ))}
          </Select>
          {cards.data?.items.length === 0 && (
            <p className="subtle">暂无符合条件的可用卡密，可稍后由用户激活。</p>
          )}
          {cards.data?.has_next && <p className="subtle">还有更多可用卡密，可按卡编号缩小范围。</p>}
          <Alert>{cards.error || mutation.error}</Alert>
        </div>
        <div className="modal-footer">
          <Button onClick={close} disabled={mutation.pending}>
            取消
          </Button>
          <Button variant="primary" type="submit" busy={mutation.pending} disabled={!validCard}>
            创建会员
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

function DeviceRecovery({
  member,
  disabled,
  onDone,
}: {
  member: AdminMember;
  disabled: boolean;
  onDone: (warning: string) => void;
}) {
  const [input, setInput] = useState<string | null>(null);
  const mutation = useMutation();
  const code = (input ?? '').replaceAll(' ', '').toUpperCase();
  const valid = /^[A-F0-9]{12}$/.test(code);
  function close() {
    if (!mutation.pending) setInput(null);
  }
  return (
    <>
      <Button disabled={disabled} onClick={() => setInput('')}>
        恢复本机授权
      </Button>
      {input !== null && (
        <Modal title="恢复本机授权" onClose={close}>
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              if (!valid || disabled) return;
              void mutation.run(async () => {
                const result = await api<{ key_error?: string }>(
                  '/members/' + member.id + '/recover-device',
                  { data: { code } },
                );
                setInput(null);
                onDone(result.key_error ?? '');
              });
            }}
          >
            <div className="modal-body story-form-stack">
              <div className="story-callout">
                <p>请先核实 {member.email} 的用户身份，核对本人客户端显示的恢复码。</p>
                <p>确认后仅保留这次登录，其他设备将退出。原卡密和到期时间不变。</p>
              </div>
              <TextField
                name="recovery"
                label="客户端恢复码"
                placeholder="例如 1234 ABCD 5678…"
                required
                spellCheck={false}
                autoComplete="off"
                maxLength={16}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={mutation.pending}
              />
              <Alert>{mutation.error}</Alert>
            </div>
            <div className="modal-footer">
              <Button onClick={close} disabled={mutation.pending}>
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!valid || disabled}
                busy={mutation.pending}
              >
                确认恢复
              </Button>
            </div>
          </Form>
        </Modal>
      )}
    </>
  );
}

function MemberReview({
  member,
  refresh,
  busy,
}: {
  member: AdminMember;
  refresh: () => void;
  busy: boolean;
}) {
  const mutation = useMutation();
  const confirm = useConfirm();
  const [notice, setNotice] = useState('');
  const [keyError, setKeyError] = useState('');
  const path = '/members/' + member.id;
  const disabled = busy || mutation.pending;

  function save(action: 'review' | 'release-device', data: object, message: string) {
    void mutation.run(async () => {
      setNotice('');
      setKeyError('');
      const result = await api<{ key_ready?: boolean; key_error?: string; sync_pending?: boolean }>(
        path + '/' + action,
        {
          data,
        },
      );
      refresh();
      setNotice(message);
      if (result.sync_pending || result.key_ready === false)
        setKeyError(result.key_error || '中转开户待确认，请在 PowerTokens 授权中重试。');
    });
  }

  async function release() {
    if (
      await confirm(
        '原设备将失去访问权限。用户可在新设备上输入原卡密重新绑定，卡密到期时间不变。',
        {
          title: '解绑设备',
          description: member.email,
          confirmLabel: '确认解绑',
        },
      )
    ) {
      save('release-device', {}, '设备已解绑。');
    }
  }

  return (
    <div className="vb-tray">
      <Card
        title="注册审核"
        actions={
          !member.archived &&
          !member.closing_at && (
            <div className="story-user-actions">
              {member.review !== 'approved' && (
                <Button
                  variant="primary"
                  disabled={disabled}
                  onClick={() => save('review', { state: 'approved' }, '注册审核已通过。')}
                >
                  通过审核
                </Button>
              )}
              {member.review === 'approved' && (
                <Button
                  disabled={disabled}
                  onClick={async () => {
                    if (
                      await confirm('撤销后，用户将失去工作台访问权限，系统会向中转申请撤权。', {
                        title: '撤销审核',
                        description: member.email,
                        confirmLabel: '确认撤销',
                      })
                    )
                      save('review', { state: 'rejected' }, '已撤销注册审核。');
                  }}
                >
                  撤销审核
                </Button>
              )}
              {member.review === 'pending' && (
                <Button
                  disabled={disabled}
                  onClick={() => save('review', { state: 'rejected' }, '已拒绝注册申请。')}
                >
                  拒绝申请
                </Button>
              )}
              {member.review === 'approved' &&
                member.card?.device_bound &&
                member.card.state === 'active' && (
                  <DeviceRecovery
                    key={member.id}
                    member={member}
                    disabled={disabled}
                    onDone={(warning) => {
                      setNotice(
                        warning ? '本机授权已恢复，模型密钥轮换待确认。' : '本机授权已恢复。',
                      );
                      setKeyError(warning);
                      refresh();
                    }}
                  />
                )}
              {member.card?.device_bound && !member.card.deleted_at && (
                <Button disabled={disabled} onClick={() => void release()}>
                  解绑设备
                </Button>
              )}
            </div>
          )
        }
      >
        <div className="story-form-stack">
          <div className="story-status-row">
            <ReviewBadge state={member.review} />
            <span className="subtle">
              {member.review === 'approved' && member.card?.device_bound
                ? '当前已绑定客户端设备'
                : member.review === 'approved'
                  ? '已获准登录客户端工作台'
                  : member.review === 'pending'
                    ? '等待管理员审核注册申请'
                    : '注册申请未通过审核'}
            </span>
          </div>
          <Alert>{mutation.error}</Alert>
          {notice && <Notice tone="success">{notice}</Notice>}
          {keyError && <Notice tone="warning">{keyError}</Notice>}
        </div>
      </Card>
    </div>
  );
}

export function UserPage({ id, navigate, location }: AdminCollectionPageProps & { id: string }) {
  const [version, refresh] = useVersion();
  const path = '/members/' + encodeURIComponent(id);
  const user = useQuery<AdminMember>(path, version);
  const [managing, setManaging] = useState(false);
  return (
    <>
      <Heading title="用户详情" description="查看注册审核、会员授权和中转结算流水。">
        <Button asChild variant="ghost">
          <Link href={'/admin/members' + location.search} navigate={navigate}>
            <ArrowLeft size={16} aria-hidden="true" />
            返回用户管理
          </Link>
        </Button>
        <Button onClick={refresh}>
          <RefreshCw size={15} aria-hidden="true" />
          刷新
        </Button>
      </Heading>
      <Data query={user} onRetry={refresh}>
        {(m) => {
          const reviewBusy = user.version !== version || user.loading || Boolean(user.error);
          const showActiveFinance =
            !m.archived && Boolean(m.review === 'approved' || m.key_id || m.closing_at);
          return (
            <div className="story-form-stack">
              <div className="vb-tray">
                <Card className="story-profile-hero">
                  <div className="story-profile-head">
                    <div className="story-profile-identity">
                      <span className="story-profile-avatar" aria-hidden="true">
                        {m.email.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="story-profile-copy">
                        <h2>{m.email}</h2>
                        <div className="story-profile-sub">
                          <span className="identifier identifier-pill" title={m.id}>
                            {m.id}
                          </span>
                        </div>
                      </div>
                    </div>
                    {!m.archived && <Button onClick={() => setManaging(true)}>管理用户</Button>}
                  </div>
                  <dl className="story-facts story-facts-tiles">
                    <div>
                      <dt>账号状态</dt>
                      <dd>
                        <MemberState member={m} />
                      </dd>
                    </div>
                    <div>
                      <dt>注册时间</dt>
                      <dd>{formatTime(m.created_at)}</dd>
                    </div>
                    <div>
                      <dt>到期时间</dt>
                      <dd>{formatTime(m.card?.expires_at)}</dd>
                    </div>
                    {m.closing_at && (
                      <div>
                        <dt>待关户原因</dt>
                        <dd>{m.close_issue || '正在核对'}</dd>
                      </div>
                    )}
                    <div>
                      <dt>客户备注名</dt>
                      <dd>{m.label || '—'}</dd>
                    </div>
                    <div>
                      <dt>关联卡密</dt>
                      <dd>
                        {m.card ? (
                          <Link
                            className="identifier identifier-pill story-facts-link"
                            title={m.card.id}
                            href={'/admin/cards?' + new URLSearchParams({ q: m.card.id })}
                            navigate={navigate}
                          >
                            {m.card.id}
                          </Link>
                        ) : (
                          '未绑定'
                        )}
                      </dd>
                    </div>
                  </dl>
                </Card>
              </div>
              {showActiveFinance ? (
                <ActiveMemberFinance
                  member={m}
                  path={path}
                  version={version}
                  refresh={refresh}
                  navigate={navigate}
                  reviewCard={<MemberReview member={m} refresh={refresh} busy={reviewBusy} />}
                />
              ) : (
                <>
                  <MemberReview member={m} refresh={refresh} busy={reviewBusy} />
                  {m.archived && (
                    <SettlementEntries
                      path={'/members/archives/' + encodeURIComponent(id) + '/entries'}
                      version={version}
                      refresh={refresh}
                      archived
                      hasKey={Boolean(m.key_id)}
                    />
                  )}
                </>
              )}
            </div>
          );
        }}
      </Data>
      {managing && (
        <MemberManagementModal
          id={id}
          close={() => setManaging(false)}
          onChange={refresh}
          onDeleted={(msg) => {
            setManaging(false);
            memberListNotice = msg;
            void navigate('/admin/members?view=archives');
          }}
        />
      )}
    </>
  );
}

function ActiveMemberFinance({
  member,
  path,
  version,
  refresh,
  navigate,
  reviewCard,
}: {
  member: AdminMember;
  path: string;
  version: number;
  refresh: () => void;
  navigate: NavigateFn;
  reviewCard: ReactNode;
}) {
  const authorization = useQuery<AuthorizationResponse>(path + '/authorization', version);
  return (
    <>
      <div className="story-detail-grid">
        {reviewCard}
        <ModelAccess
          path={path}
          authorization={authorization}
          syncPending={Boolean(
            member.sync_pending || (member.card && cardSyncPending(member.card)),
          )}
          revokeCardId={member.key_id && pendingRevocation(member) ? member.card?.id : undefined}
          bindingConflict={member.provisioning_issue === 'binding_conflict'}
          hasKey={Boolean(member.key_id)}
          canOpen={member.review === 'approved' && !member.closing_at}
          refresh={refresh}
        />
      </div>
      <MemberFinance
        path={path}
        member={member}
        canRecharge={
          member.review === 'approved' &&
          !member.closing_at &&
          authorization.version === version &&
          !authorization.loading &&
          !authorization.error &&
          !['missing', 'binding_conflict', 'unavailable'].includes(
            authorization.data?.state ?? '',
          ) &&
          !['deleted', 'disabled'].includes(authorization.data?.account_state ?? '')
        }
        version={version}
        refresh={refresh}
        navigate={navigate}
      />
    </>
  );
}

function pendingRevocation(member: AdminMember) {
  const card = member.card;
  return Boolean(
    card &&
    cardSyncPending(card) &&
    (member.review !== 'approved' ||
      !card.enabled ||
      (member.key_id && !card.device_bound) ||
      card.deleted_at),
  );
}

function cardSyncPending(card: CardDraft) {
  if (card.sync_pending != null) return card.sync_pending && !card.closing_at;
  return Boolean(
    card.key_id &&
    !card.closing_at &&
    (card.sync_error ||
      (card.confirmed_revision != null && card.confirmed_revision !== card.revision)),
  );
}

function CardSyncStatus({ card }: { card: CardDraft }) {
  if (card.closing_at) return <Badge tone="warning">待关户</Badge>;
  if (!card.key_id)
    return cardSyncPending(card) ? <Badge tone="warning">开户待确认</Badge> : <span>—</span>;
  return cardSyncPending(card) ? (
    <Badge tone="warning">待同步</Badge>
  ) : (
    <Badge tone="success">已确认</Badge>
  );
}

export function CardsPage(props: AdminCollectionPageProps) {
  const [version, refresh] = useVersion();
  const [editing, setEditing] = useState<CardDraft | null>(() =>
    props.location.searchParams.get('issue') === '1' ? { days: 30, enabled: true } : null,
  );
  const summary = useAdminSummary(version);
  const [code, setCode] = useState('');
  const [banner, setBanner] = useState('');
  const [syncWarning, setSyncWarning] = useState('');
  const [exportNotice, setExportNotice] = useState<ReactNode>(null);
  const [copied, setCopied] = useState(false);
  const mutation = useMutation();
  useEffect(() => {
    if (props.location.searchParams.get('issue') === '1') {
      setEditing({ days: 30, enabled: true });
      const next = new URLSearchParams(props.location.searchParams);
      next.delete('issue');
      void props.navigate('/admin/cards' + (next.size ? '?' + next : ''));
    }
  }, [props]);
  return (
    <>
      <Heading
        title="卡密管理"
        description="批量签发软件授权卡密批次、哈希脱敏存储与中转版本同步追踪。"
      >
        <ExportCsvButton
          kind="cards"
          params={{ q: props.query || undefined }}
          onFeedback={setExportNotice}
        />
        <Button variant="primary" onClick={() => setEditing({ days: 30, enabled: true })}>
          <KeyRound size={15} aria-hidden="true" /> 创建卡密
        </Button>
      </Heading>
      {banner && <Notice>{banner}</Notice>}
      {syncWarning && <Notice tone="warning">{syncWarning}</Notice>}
      {exportNotice}
      <Alert>{mutation.error || summary.error}</Alert>
      <Collection<AdminCard>
        section="cards"
        props={props}
        path="/cards"
        label="卡密列表"
        placeholder="搜索卡编号或用户邮箱"
        renderOverview={(items) => {
          const s = summary.data;
          const activeCount =
            s?.cards.active_count ?? items.filter((c) => c.state === 'active').length;
          const unusedCount =
            s?.cards.unused_count ?? items.filter((c) => c.state === 'unused').length;
          const newWeek = s?.cards.new_this_week ?? items.length;
          const pendingSync = s?.cards.pending_sync_count ?? 0;
          return (
            <BentoStrip
              items={[
                {
                  label: '生效授权卡密',
                  value: `${activeCount.toLocaleString('en-US')} 张`,
                  icon: KeyRound,
                  iconTone: 'emerald',
                  sub: '已起算且未过期',
                },
                {
                  label: '待激活库存',
                  value: `${unusedCount.toLocaleString('en-US')} 张`,
                  icon: PackageCheck,
                  iconTone: 'teal',
                  sub: '可随时分发激活',
                },
                {
                  label: '近 7 日签发',
                  value: `${newWeek.toLocaleString('en-US')} 张`,
                  icon: Sparkles,
                  iconTone: 'indigo',
                  sub: 'SHA-256 哈希脱敏',
                },
                {
                  label: '中转版本同步',
                  value: s ? `${pendingSync.toLocaleString('en-US')} 张` : '—',
                  icon: RefreshCw,
                  iconTone: pendingSync > 0 ? 'amber' : 'slate',
                  badge:
                    pendingSync > 0
                      ? { kind: 'pill', tone: 'warn', label: '待同步', live: true }
                      : undefined,
                  sub: !s || pendingSync > 0 ? undefined : '暂无待同步卡密',
                },
              ]}
            />
          );
        }}
        columns={[
          { ...keyCol, width: 158 },
          emailCol,
          col(
            'days',
            '授权天数',
            (c) => (
              <span className="story-days-pill" translate="no">
                {c.days} 天
              </span>
            ),
            80,
          ),
          col('state', '本地授权', (c) => <CardState card={c} />, 102),
          col('sync', '中转同步', (c) => <CardSyncStatus card={c} />, 102),
          col('activated', '起算时间', (c) => renderTime(c.activated_at), 124),
          col('expires', '到期时间', (c) => renderTime(c.expires_at), 124),
        ]}
        actionWidth={68}
        actions={(c) => (
          <Button
            variant="ghost"
            size="sm"
            disabled={mutation.pending}
            onClick={() =>
              void mutation.run(async () => setEditing(await api<AdminCard>('/cards/' + c.id)))
            }
            aria-label={'管理卡密 ' + c.id}
          >
            管理
          </Button>
        )}
        version={version}
        refresh={refresh}
        emptyDescription={`创建首张卡密后，将卡密交给需要开通 ${brand.product} 的用户。`}
      />
      {editing && (
        <CardModal
          card={editing}
          close={() => setEditing(null)}
          onSaved={(record) => {
            setEditing(null);
            refresh();
            setBanner('');
            setSyncWarning('');
            if ('items' in record && record.items) {
              setCopied(false);
              setCode(record.items.map((item) => item.code).join('\n'));
            } else if ('code' in record && record.code) {
              setCopied(false);
              setCode(record.code);
            } else if ('deleted_at' in record && record.deleted_at) {
              if (cardSyncPending(record))
                setSyncWarning('卡密已在本地删除，中转撤权待核对。请在用户详情中核对授权。');
              else setBanner('卡密已删除，设备授权已撤销。');
            } else if ('revision' in record && cardSyncPending(record)) {
              setSyncWarning('中转授权待核对。请稍后刷新或重试同步。');
            } else {
              setBanner('卡密授权设置已保存');
            }
          }}
        />
      )}
      {code && (
        <Modal
          title="复制卡密"
          description="离开此窗口后，管理台将只显示卡编号，请妥善保存兑换码。"
          onClose={() => setCode('')}
        >
          <div className="modal-body story-form-stack">
            <p className="copy-code" tabIndex={0}>
              {code}
            </p>
            <Alert>{mutation.error}</Alert>
            {copied && <Notice tone="success">已复制到剪贴板</Notice>}
          </div>
          <div className="modal-footer">
            <Button onClick={() => setCode('')}>完成</Button>
            <Button
              variant="primary"
              onClick={() =>
                void mutation.run(async () => {
                  await navigator.clipboard.writeText(code);
                  setCopied(true);
                })
              }
            >
              <Copy size={15} aria-hidden="true" /> 复制
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function CardModal({
  card,
  close,
  onSaved,
}: {
  card: CardDraft;
  close: () => void;
  onSaved: (result: CardSaveResult) => void;
}) {
  const [days, setDays] = useState(String(card.days));
  const [count, setCount] = useState('1');
  const [enabled, setEnabled] = useState(card.enabled);
  const mutation = useMutation();
  const confirm = useConfirm();
  const pendingSync = cardSyncPending(card);
  const locked = Boolean(card.deleted_at || card.closing_at);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (
      card.id &&
      card.enabled &&
      !enabled &&
      !(await confirm('停用确认后，会员无法使用此卡访问托管模型，账户余额继续保留。', {
        title: '停用卡密',
        description: card.email || card.id,
        confirmLabel: '确认停用',
      }))
    )
      return;
    await mutation.run(async () =>
      onSaved(
        await api<CardSaveResult>(card.id ? '/cards/' + card.id : '/cards', {
          data: card.id
            ? { days: Number(days), enabled, revision: card.revision }
            : {
                days: Number(days),
                ...(Number(count) > 1 ? { count: Number(count) } : {}),
              },
        }),
      ),
    );
  };
  const remove = async () => {
    if (
      !card.id ||
      !(await confirm('此卡将永久失效，绑定设备的会话会被撤销。用户与积分流水保留。', {
        title: '删除卡密',
        description: card.email || card.id,
        confirmLabel: '确认永久删除',
      }))
    )
      return;
    const cardId = card.id;
    await mutation.run(async () =>
      onSaved(
        await api<AdminCard>('/cards/' + cardId + '/delete', { data: { revision: card.revision } }),
      ),
    );
  };
  return (
    <Modal
      title={card.id ? '管理卡密' : '创建卡密'}
      onClose={() => {
        if (!mutation.pending) close();
      }}
    >
      <Form onSubmit={(e) => void save(e)}>
        <div className="modal-body story-form-stack">
          {card.id && (
            <div className="story-subcard">
              <div className="story-entity-banner-meta">
                <span className="subtle">卡编号</span>
                <span className="identifier" translate="no">
                  {card.id}
                </span>
              </div>
              <dl className="story-facts">
                <div>
                  <dt>绑定用户</dt>
                  <dd>{card.email || '尚未绑定'}</dd>
                </div>
                <div>
                  <dt>软件授权</dt>
                  <dd>
                    <CardState card={card} />
                  </dd>
                </div>
                <div>
                  <dt>中转同步</dt>
                  <dd>
                    <CardSyncStatus card={card} />
                  </dd>
                </div>
                <div>
                  <dt>到期时间</dt>
                  <dd>{formatTime(card.expires_at)}</dd>
                </div>
              </dl>
            </div>
          )}
          <TextField
            label="授权总天数"
            type="number"
            min={1}
            required
            hint={
              card.activated_at
                ? `授权从 ${formatTime(card.activated_at)} 起算。`
                : '首次绑定或激活卡密时开始计算有效期。'
            }
            disabled={mutation.pending || locked}
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
          {!card.id && (
            <TextField
              label="发卡数量"
              type="number"
              required
              min={1}
              max={100}
              hint="单次最多可批量签发 100 张卡密。"
              value={count}
              disabled={mutation.pending}
              onChange={(e) => setCount(e.target.value)}
            />
          )}
          {card.id && (
            <Toggle
              label="启用卡密"
              hint="关闭后将暂停该卡密的模型访问权限，账户余额保留。"
              value={enabled}
              disabled={mutation.pending || locked}
              onChange={setEnabled}
            />
          )}
          {card.id && pendingSync && card.sync_error && <Alert>{card.sync_error}</Alert>}
          <Alert>{mutation.error}</Alert>
        </div>
        <div className="modal-footer">
          {card.id && !locked && (
            <Button
              type="button"
              variant="danger"
              className="mr-auto"
              disabled={mutation.pending}
              onClick={() => void remove()}
            >
              删除卡密
            </Button>
          )}
          <Button onClick={close} disabled={mutation.pending}>
            取消
          </Button>
          {card.id && card.key_id && pendingSync && (
            <Button
              busy={mutation.pending}
              onClick={() =>
                void mutation.run(async () =>
                  onSaved(await api<AdminCard>('/cards/' + card.id + '/sync', { data: {} })),
                )
              }
            >
              重试同步
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            busy={mutation.pending}
            disabled={mutation.pending || locked}
          >
            {mutation.pending ? '保存中…' : '保存'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

const orderState: Record<OrderState, string> = {
  draft: '待提交',
  unknown: '结果待核对',
  rejected: '中转已拒绝',
  paid: '已入账',
};

export function OrdersPage(props: AdminCollectionPageProps) {
  const [version, refresh] = useVersion();
  const summary = useAdminSummary(version);
  const [record, setRecord] = useState<AdminOrder | null>(null);
  const [exportNotice, setExportNotice] = useState<ReactNode>(null);
  return (
    <>
      <Heading
        title="积分充值单"
        description="实时追踪积分充值入账、上游 PowerTokens 额度结算与短事务 CAS 审计。"
      >
        <ExportCsvButton
          kind="orders"
          params={{ q: props.query || undefined }}
          onFeedback={setExportNotice}
        />
        <Button variant="primary" onClick={() => void props.navigate('/admin/members')}>
          <Plus size={16} aria-hidden="true" /> 选择用户登记积分
        </Button>
      </Heading>
      {exportNotice}
      <Alert>{summary.error}</Alert>
      <Collection<AdminOrder>
        section="orders"
        props={props}
        path="/orders"
        label="流水与充值单记录"
        placeholder="检索订单号、收据或会员邮箱"
        renderOverview={() => {
          const orders = summary.data?.orders;
          const pendingCount = orders?.pending_count ?? 0;
          const issueCount = orders?.issue_count ?? 0;
          return (
            <BentoStrip
              items={[
                {
                  label: '今日入账总积分',
                  value: formatDecimalDisplay(orders?.today_points, 1),
                  icon: Coins,
                  iconTone: 'emerald',
                  sub: orders
                    ? `今日 ${formatDecimalDisplay(orders.today_cny, 2, '¥')}`
                    : undefined,
                },
                {
                  label: '累计净充值',
                  value: formatDecimalDisplay(orders?.net_paid_cny, 2, '¥'),
                  icon: Wallet,
                  iconTone: 'teal',
                  sub: orders
                    ? `已退款 ${formatDecimalDisplay(orders.total_refunded_cny, 2, '¥')}`
                    : undefined,
                },
                {
                  label: '已结算充值单',
                  value: orders ? `${orders.paid_count.toLocaleString('en-US')} 笔` : '—',
                  icon: ReceiptText,
                  iconTone: 'indigo',
                  sub: orders
                    ? `累计入账 ${formatDecimalDisplay(orders.total_paid_cny, 2, '¥')}`
                    : undefined,
                },
                {
                  label: '待核对单据',
                  value: orders ? `${pendingCount.toLocaleString('en-US')} 笔` : '—',
                  icon: Clock3,
                  iconTone: pendingCount > 0 ? 'amber' : 'slate',
                  badge:
                    issueCount > 0
                      ? { kind: 'pill', tone: 'warn', label: `${issueCount} 异常`, live: true }
                      : undefined,
                  sub: orders ? '草稿与结果待核对' : undefined,
                },
              ]}
            />
          );
        }}
        columns={[
          { ...keyCol, width: 196 },
          { ...emailCol, width: 164 },
          col('points', '下单积分', (x) => <SplitCellNumber value={x.points} />, 84),
          col('rate', '下单汇率', (x) => <span translate="no">{x.rate}</span>, 78),
          col(
            'amount',
            '金额（元）',
            (x) => (
              <span className="story-amount-cell">
                <SplitCellNumber value={x.amount} />
              </span>
            ),
            92,
          ),
          col(
            'state',
            '入账状态',
            (x) => (
              <Badge tone={x.state === 'paid' ? 'good' : x.state === 'draft' ? 'neutral' : 'warn'}>
                {orderState[x.state]}
              </Badge>
            ),
            116,
          ),
          { ...updatedCol, width: 132 },
        ]}
        actionWidth={66}
        actions={(x) => (
          <Button variant="ghost" size="sm" onClick={() => setRecord(x)}>
            详情
          </Button>
        )}
        version={version}
        refresh={refresh}
        emptyDescription="可从用户详情中的积分账户创建充值单。"
      />
      {record && (
        <OrderModal
          record={record}
          onChange={setRecord}
          onClose={() => setRecord(null)}
          onSuccess={refresh}
        />
      )}
    </>
  );
}

function OrderModal({
  record,
  onChange,
  onClose,
  onSuccess,
}: {
  record: AdminOrder;
  onChange: (next: AdminOrder) => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const m = useMutation();
  const [refundWrites, setRefundWrites] = useState(0);
  const refundPending = refundWrites > 0;
  return (
    <Modal
      title="充值单详情"
      wide
      closeDisabled={m.pending || refundPending}
      onClose={() => {
        if (!m.pending) onClose();
      }}
    >
      <div className="modal-body story-form-stack">
        <div className="story-entity-banner">
          <div className="story-entity-banner-meta">
            <strong translate="no">{record.email}</strong>
            <span className="identifier" translate="no">
              订单号 {record.id}
            </span>
          </div>
        </div>
        <dl className="story-form-summary">
          <div>
            <dt>下单积分 / 汇率</dt>
            <dd>
              {record.points} / {record.rate}
            </dd>
          </div>
          <div>
            <dt>人民币金额</dt>
            <dd>¥ {record.amount}</dd>
          </div>
          <div>
            <dt>状态</dt>
            <dd>
              <Badge
                tone={
                  record.state === 'paid' ? 'good' : record.state === 'draft' ? 'neutral' : 'warn'
                }
              >
                {orderState[record.state]}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>中转收据</dt>
            <dd className="identifier" translate="no">
              {record.receipt || '—'}
            </dd>
          </div>
        </dl>
        <Alert>{m.error || record.issue}</Alert>
        {record.state === 'paid' && (
          <OrderRefunds
            order={record}
            onPendingChange={(pending) => {
              setRefundWrites((count) => count + (pending ? 1 : -1));
              if (!pending) refreshAdminSummary();
            }}
          />
        )}
      </div>
      <div className="modal-footer">
        <Button disabled={m.pending || refundPending} onClick={onClose}>
          关闭
        </Button>
        {record.state !== 'paid' && (
          <Button
            variant="primary"
            disabled={m.pending}
            onClick={() =>
              void m.run(async () => {
                try {
                  onChange(await api<AdminOrder>('/orders/' + record.id + '/submit', { data: {} }));
                  onSuccess();
                } catch (error: unknown) {
                  if (isUnknownAdminResult(error)) {
                    const message = error instanceof Error ? error.message : String(error);
                    onChange({ ...record, state: 'unknown', issue: message });
                    onSuccess();
                  }
                  throw error;
                }
              })
            }
          >
            {m.pending ? '正在核对' : record.state === 'draft' ? '确认入账' : '重试原单'}
          </Button>
        )}
      </div>
    </Modal>
  );
}
