import { useState } from 'react';
import { useQuery } from './member-api';
import { PageHeader, Button, Card, Data, formatTime, Badge } from './shared';
import { AdminSecurity } from './AdminSecurity';
import './operations.css';

type Status = {
  postgres: string;
  schema: string;
  uptime: number;
  credential: boolean;
  verified_at: string | null;
  power: boolean;
  updates: boolean;
  mail: 'configured' | 'disabled' | 'error';
  backup: { state: 'disabled' | 'unknown' | 'recent' | 'stale'; at: string | null };
  collector: number | null;
  finance: number | null;
  finance_health: 'idle' | 'ok' | 'attention' | 'failed' | null;
  finance_success: number | null;
  closures: number;
  manual_refunds: number;
  oldest_pending_at: string | null;
  provisioning: number;
  licenses: number;
  payments: number;
  refunds: number;
  waiting: number;
  failed: number;
};
function Overview({ state: s }: { state: Status }) {
  const count = (n: number) => <Badge tone={n ? 'warn' : 'good'}>{n} 项</Badge>;
  const configured = (enabled: boolean) => (enabled ? '已配置' : '未配置');
  const backup = {
    disabled: '未接入',
    unknown: '记录不可读',
    recent: '最近成功',
    stale: '超过 36 小时',
  }[s.backup.state];
  return (
    <dl className="operations-grid">
      <div>
        <dt>数据库</dt>
        <dd>
          PostgreSQL {s.postgres} · {s.schema.split('_')[0]}
        </dd>
      </div>
      <div>
        <dt>进程在线</dt>
        <dd>
          {Math.floor(s.uptime / 3600)} 小时 {Math.floor(s.uptime / 60) % 60} 分钟
        </dd>
      </div>
      <div>
        <dt>数据库备份</dt>
        <dd>
          <Badge tone={s.backup.state === 'recent' ? 'good' : 'warn'}>{backup}</Badge>{' '}
          {s.backup.at && formatTime(s.backup.at)}
        </dd>
      </div>
      <div>
        <dt>发信服务</dt>
        <dd>{s.mail === 'error' ? '读取失败' : configured(s.mail === 'configured')}</dd>
      </div>
      <div>
        <dt>在线升级</dt>
        <dd>{configured(s.updates)}</dd>
      </div>
      <div>
        <dt>PowerTokens</dt>
        <dd>{configured(s.power)}</dd>
      </div>
      <div>
        <dt>采集凭据</dt>
        <dd>{s.credential ? (s.verified_at ? '已验证' : '待验证') : '未配置'}</dd>
      </div>
      <div>
        <dt>采集巡检最近完成</dt>
        <dd>{formatTime(s.collector)}</dd>
      </div>
      <div>
        <dt>账务巡检最近完成</dt>
        <dd>{s.power ? formatTime(s.finance) : '未开启'}</dd>
      </div>
      <div>
        <dt>最近一轮账务核对</dt>
        <dd>
          {!s.power ? (
            '未开启'
          ) : !s.finance_health ? (
            '尚未完成'
          ) : (
            <Badge
              tone={
                s.finance_health === 'failed'
                  ? 'error'
                  : s.finance_health === 'attention'
                    ? 'warn'
                    : s.finance_health === 'idle'
                      ? 'neutral'
                      : 'good'
              }
            >
              {
                {
                  failed: '核对异常',
                  attention: '有待核对事项',
                  idle: '本轮无自动任务',
                  ok: '本轮核对正常',
                }[s.finance_health]
              }
            </Badge>
          )}
        </dd>
      </div>
      <div>
        <dt>最近正常核对</dt>
        <dd>{formatTime(s.finance_success)}</dd>
      </div>
      <div>
        <dt>等待采集配额</dt>
        <dd>{count(s.waiting)}</dd>
      </div>
      <div>
        <dt>近 24 小时采集失败</dt>
        <dd>{count(s.failed)}</dd>
      </div>
      <div>
        <dt>待确认开户</dt>
        <dd>{count(s.provisioning)}</dd>
      </div>
      <div>
        <dt>待同步授权</dt>
        <dd>{count(s.licenses)}</dd>
      </div>
      <div>
        <dt>待确认充值</dt>
        <dd>{count(s.payments)}</dd>
      </div>
      <div>
        <dt>退款同步中</dt>
        <dd>{count(s.refunds)}</dd>
      </div>
      <div>
        <dt>退款待人工处理</dt>
        <dd>{count(s.manual_refunds)}</dd>
      </div>
      <div>
        <dt>待关户</dt>
        <dd>{count(s.closures)}</dd>
      </div>
      <div>
        <dt>最早未决账务</dt>
        <dd>{formatTime(s.oldest_pending_at)}</dd>
      </div>
    </dl>
  );
}
export default function OperationsPage() {
  const [tick, setTick] = useState(0),
    query = useQuery<Status>('/operations', tick);
  const refresh = () => setTick((v) => v + 1);
  return (
    <section className="operations-page">
      <PageHeader
        title="运行与安全"
        description="查看服务状态、设置管理员验证方式和核对操作记录。"
        actions={
          <Button busy={query.loading} onClick={refresh}>
            刷新状态
          </Button>
        }
      />
      <Data query={query} onRetry={refresh}>
        {(state) => (
          <div className="vb-tray">
            <Card
              className="story-collection"
              title="运行状态"
              subtitle="时间按北京时间显示。配置状态仅表示本机已设置，刷新不会调用外部服务。"
            >
              <Overview state={state} />
            </Card>
          </div>
        )}
      </Data>
      <AdminSecurity />
    </section>
  );
}
