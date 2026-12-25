import { useRef, useState, type FormEvent } from 'react';
import { FlaskConical, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@videobuddy/platform-ui/console/primitives/tabs';
import {
  certificateCommand,
  certificateJob,
  type CertificateCommand,
  type CertificateJob,
} from '../../../packages/business-contracts/src/admin-certificates';
import { AdminError, adminRequest, isUnknownAdminResult } from './api';
import { useCertificateMonitor } from './CertificateMonitor';
import { useAdminDraft } from './useAdminDraft';
import {
  Alert,
  Button,
  Card,
  Data,
  DataTable,
  Form,
  Modal,
  Notice,
  PageHeader,
  TextField,
  col,
  formatTime,
} from './shared';
import './certificates.css';

const operations = { renew: '检查并续期', test: '测试续期', settings: '保存提醒设置' };
const jobLabels = {
  awaiting_dispatch: '待提交到宿主机',
  queued: '等待执行',
  running: '执行中',
  succeeded: '已完成',
  not_due: '尚未到续期窗口',
  failed: '执行失败',
  throttled: '续期操作冷却中',
  expired: '提交已过期',
};
const errorLabels = {
  CERTIFICATE_READ_FAILED: '读取托管证书失败。',
  CERTIFICATE_TLS_UNAVAILABLE: '宿主 Nginx 的 TLS 握手未通过。',
  CERTIFICATE_NOT_DEPLOYED: 'Nginx 提供的证书与托管证书不一致，或域名无法验证。',
  CERTIFICATE_OPERATION_FAILED: '续期或部署检查失败。请核对宿主机日志。',
  CERTIFICATE_OPERATION_INTERRUPTED: '执行中断。请核对证书状态后再发起操作。',
  CERTIFICATE_COOLDOWN: '续期或演练仍在冷却中。',
};
const severityLabels = {
  unknown: '状态待确认',
  healthy: '证书有效',
  warning: '进入提醒范围',
  critical: '即将到期',
  expired: '证书已到期',
  attention: '需要检查',
};

export default function CertificatesPage() {
  const monitor = useCertificateMonitor();
  const { data } = monitor;
  const worker = data?.worker;
  const managed = worker?.managed;
  const actionReady = Boolean(data?.canManage && !monitor.error);
  const remaining = data?.remainingSeconds;
  const seconds = Math.max(0, remaining ?? 0);
  const [action, setAction] = useState<CertificateCommand['operation'] | null>(null);
  const [reason, setReason] = useState('');
  const [thresholds, setThresholds] = useState({ warningDays: '30', criticalDays: '7' });
  const [uncertain, setUncertain] = useState<CertificateCommand | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [failure, setFailure] = useState('');
  const [message, setMessage] = useState('');
  const [detail, setDetail] = useState<CertificateJob | null>(null);
  const [detailError, setDetailError] = useState('');
  const dirty = Boolean(
    action &&
    (reason.trim() ||
      (action === 'settings' &&
        (thresholds.warningDays !== String(worker?.thresholds.warningDays ?? 30) ||
          thresholds.criticalDays !== String(worker?.thresholds.criticalDays ?? 7)))),
  );
  const confirmLeave = useAdminDraft(dirty && !uncertain, '证书操作', busy);

  async function retryDispatch(job: CertificateJob) {
    if (locked.current || !actionReady) return;
    locked.current = true;
    setBusy(true);
    setDetailError('');
    try {
      setDetail(certificateJob.parse(await adminRequest('/certificates/commands/' + job.id, {})));
      monitor.refresh();
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : '操作结果未确认。');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function begin(next: CertificateCommand['operation']) {
    setFailure('');
    setMessage('');
    setReason('');
    setThresholds({
      warningDays: String(worker?.thresholds.warningDays ?? 30),
      criticalDays: String(worker?.thresholds.criticalDays ?? 7),
    });
    setAction(next);
  }

  async function closeAction() {
    if (uncertain || (await confirmLeave())) setAction(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || !action || (!actionReady && !uncertain)) return;
    const parsed = certificateCommand.safeParse(
      uncertain ?? {
        requestId: crypto.randomUUID(),
        operation: action,
        reason,
        ...(action === 'settings' && {
          warningDays: Number(thresholds.warningDays),
          criticalDays: Number(thresholds.criticalDays),
        }),
      },
    );
    if (!parsed.success) {
      setFailure('请填写操作原因，并确认一般提醒为 7–60 天、紧急提醒为 1–14 天且更接近到期。');
      return;
    }
    locked.current = true;
    setBusy(true);
    setFailure('');
    try {
      let job: CertificateJob | undefined;
      if (uncertain) {
        try {
          job = certificateJob.parse(
            await adminRequest('/certificates/commands/' + parsed.data.requestId),
          );
        } catch (error) {
          if (!(error instanceof AdminError) || error.status !== 404) throw error;
        }
      }
      if (!job || job.state === 'awaiting_dispatch')
        job = certificateJob.parse(await adminRequest('/certificates/commands', parsed.data));
      setMessage(`${operations[job.operation]} · ${jobLabels[job.state]}`);
      setUncertain(null);
      setAction(null);
      monitor.refresh();
    } catch (error) {
      if (uncertain || isUnknownAdminResult(error) || !(error instanceof AdminError))
        setUncertain(parsed.data);
      setFailure(error instanceof Error ? error.message : '请按原编号核对操作结果。');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="证书管理"
        description="查看站点 TLS 有效期、宿主 Nginx 部署状态与续期记录。"
        actions={
          <Button busy={monitor.loading} onClick={monitor.refresh}>
            <RefreshCw size={15} aria-hidden="true" />
            刷新状态
          </Button>
        }
      />
      <Data query={monitor} onRetry={monitor.refresh}>
        {(status) =>
          status.state === 'not_configured' ? (
            <div className="vb-tray">
              <Card title="证书管理未配置">
                <p>上线时由运维接入证书巡检后，这里将显示站点证书与续期状态。</p>
              </Card>
            </div>
          ) : (
            <>
              {(status.state !== 'ready' || worker?.error || monitor.error) && (
                <Notice tone="warning">
                  {monitor.error ||
                    (status.state === 'stale'
                      ? '巡检数据已过时，请核对宿主机任务。'
                      : status.state === 'unavailable'
                        ? '暂未收到可用的宿主机巡检结果。'
                        : worker?.error && errorLabels[worker.error])}
                </Notice>
              )}
              {message && <Notice tone="success">{message}</Notice>}
              <section className="vb-tray certificate-overview" aria-label="证书有效期">
                <div>
                  <ShieldCheck size={19} aria-hidden="true" />
                  <div>
                    <h2>{worker?.domain ?? '站点 HTTPS'}</h2>
                    <span>{monitor.error ? '状态待确认' : severityLabels[status.severity]}</span>
                  </div>
                </div>
                <div>
                  <div>
                    <strong className="tabular-nums">
                      {remaining == null ? '—' : Math.floor(seconds / 86400)}
                    </strong>{' '}
                    天{' '}
                    <span className="tabular-nums">
                      {remaining == null ? '—' : Math.floor((seconds % 86400) / 3600)}
                    </span>{' '}
                    小时
                  </div>
                  <span>剩余有效期</span>
                </div>
              </section>
              <Tabs defaultValue="overview">
                <TabsList variant="line" aria-label="证书管理视图">
                  <TabsTrigger value="overview">证书概况</TabsTrigger>
                  <TabsTrigger value="history">执行记录</TabsTrigger>
                  <TabsTrigger value="reminders">提醒设置</TabsTrigger>
                </TabsList>
                <TabsContent value="overview" className="certificate-grid">
                  <div className="vb-tray">
                    <Card title="托管证书">
                      <dl className="certificate-facts">
                        <div>
                          <dt>签发机构</dt>
                          <dd>{managed?.issuer ?? '—'}</dd>
                        </div>
                        <div>
                          <dt>宿主 Nginx 证书</dt>
                          <dd>
                            {!worker?.servedFingerprint || !managed
                              ? '待确认'
                              : worker.servedFingerprint === managed.fingerprint
                                ? '与托管证书一致'
                                : '与托管证书不一致'}
                          </dd>
                        </div>
                        <div>
                          <dt>生效时间</dt>
                          <dd className="tabular-nums">{formatTime(managed?.validFrom)}</dd>
                        </div>
                        <div>
                          <dt>到期时间</dt>
                          <dd className="tabular-nums">{formatTime(managed?.validUntil)}</dd>
                        </div>
                      </dl>
                      {managed && (
                        <details>
                          <summary>证书标识</summary>
                          <dl className="certificate-facts certificate-identities">
                            <div>
                              <dt>序列号</dt>
                              <dd translate="no">{managed.serial}</dd>
                            </div>
                            <div>
                              <dt>托管指纹 SHA-256</dt>
                              <dd translate="no">{managed.fingerprint}</dd>
                            </div>
                            <div>
                              <dt>Nginx 指纹 SHA-256</dt>
                              <dd translate="no">{worker?.servedFingerprint ?? '—'}</dd>
                            </div>
                          </dl>
                        </details>
                      )}
                    </Card>
                  </div>
                  <div className="vb-tray">
                    <Card title="续期管理">
                      <dl className="certificate-facts">
                        <div>
                          <dt>本站自动续期</dt>
                          <dd>
                            {worker ? (worker.autoRenewEnabled ? '已启用' : '未启用') : '待确认'}
                          </dd>
                        </div>
                        <div>
                          <dt>最近巡检</dt>
                          <dd className="tabular-nums">{formatTime(worker?.checkedAt)}</dd>
                        </div>
                        <div>
                          <dt>下次自动检查</dt>
                          <dd className="tabular-nums">{formatTime(worker?.nextAutoRenewAt)}</dd>
                        </div>
                      </dl>
                      {!actionReady && status.state === 'ready' && managed && !monitor.error && (
                        <p>续期任务入口尚未接入，此环境只提供查看。</p>
                      )}
                      <div className="certificate-actions">
                        <Button
                          variant="primary"
                          disabled={!actionReady || !!uncertain}
                          onClick={() => begin('renew')}
                        >
                          检查并续期
                        </Button>
                        <Button
                          disabled={!actionReady || !!uncertain}
                          onClick={() => begin('test')}
                        >
                          <FlaskConical size={15} aria-hidden="true" />
                          测试续期
                        </Button>
                      </div>
                    </Card>
                  </div>
                </TabsContent>
                <TabsContent value="history">
                  <div className="vb-tray">
                    {status.jobs.length ? (
                      <DataTable
                        label="证书执行记录"
                        density="compact"
                        rows={status.jobs}
                        onOpen={(row) => {
                          setDetailError('');
                          setDetail(row);
                        }}
                        columns={[
                          col<CertificateJob>(
                            'time',
                            '提交时间',
                            (row) => (
                              <span className="tabular-nums">{formatTime(row.requestedAt)}</span>
                            ),
                            150,
                          ),
                          col<CertificateJob>(
                            'operation',
                            '操作类型',
                            (row) => operations[row.operation],
                            115,
                          ),
                          col<CertificateJob>(
                            'source',
                            '来源',
                            (row) => (row.source === 'automatic' ? '自动巡检' : '管理员'),
                            84,
                          ),
                          col<CertificateJob>('result', '状态', (row) => jobLabels[row.state], 145),
                        ]}
                      />
                    ) : (
                      <Card title="暂无执行记录">
                        <p>手动操作和自动续期结果会显示在这里。</p>
                      </Card>
                    )}
                  </div>
                </TabsContent>
                <TabsContent value="reminders">
                  <div className="vb-tray">
                    <Card title="到期提醒">
                      <dl className="certificate-facts">
                        <div>
                          <dt>一般提醒</dt>
                          <dd>{worker ? `提前 ${worker.thresholds.warningDays} 天` : '—'}</dd>
                        </div>
                        <div>
                          <dt>紧急提醒</dt>
                          <dd>{worker ? `提前 ${worker.thresholds.criticalDays} 天` : '—'}</dd>
                        </div>
                      </dl>
                      <p>提醒显示在管理台。证书过期或站点失联时，需要通过独立渠道获知。</p>
                      <Button
                        disabled={!actionReady || !!uncertain}
                        onClick={() => begin('settings')}
                      >
                        修改提醒
                      </Button>
                    </Card>
                  </div>
                </TabsContent>
              </Tabs>
            </>
          )
        }
      </Data>
      {uncertain && !action && (
        <Notice tone="warning">
          有一项操作待核对。{' '}
          <Button onClick={() => setAction(uncertain.operation)}>继续核对</Button>
        </Notice>
      )}
      {action && (
        <Modal
          title={operations[action]}
          description={
            action === 'test'
              ? '用 ACME 测试环境验证续期流程。'
              : action === 'renew'
                ? '由宿主机检查续期窗口，证书有变化时核对 Nginx 部署。'
                : '调整管理台的站内到期提醒。'
          }
          onClose={() => {
            if (!busy) void closeAction();
          }}
        >
          <Form method="post" action="/admin-api/certificates/commands" onSubmit={submit}>
            <div className="modal-body">
              {action === 'settings' && (
                <div className="certificate-grid">
                  <TextField
                    label="一般提醒天数"
                    name="warningDays"
                    inputMode="numeric"
                    autoComplete="off"
                    type="number"
                    min={7}
                    max={60}
                    value={thresholds.warningDays}
                    disabled={busy || !!uncertain}
                    onChange={(event) =>
                      setThresholds({ ...thresholds, warningDays: event.target.value })
                    }
                    required
                  />
                  <TextField
                    label="紧急提醒天数"
                    name="criticalDays"
                    inputMode="numeric"
                    autoComplete="off"
                    type="number"
                    min={1}
                    max={14}
                    value={thresholds.criticalDays}
                    disabled={busy || !!uncertain}
                    onChange={(event) =>
                      setThresholds({ ...thresholds, criticalDays: event.target.value })
                    }
                    required
                  />
                </div>
              )}
              <TextField
                label="操作原因"
                name="reason"
                autoComplete="off"
                value={reason}
                disabled={busy || !!uncertain}
                minLength={2}
                maxLength={240}
                onChange={(event) => setReason(event.target.value)}
                required
              />
              {uncertain && (
                <Notice tone="warning">
                  原任务编号 <code translate="no">{uncertain.requestId}</code>
                </Notice>
              )}
              <Alert>{failure}</Alert>
            </div>
            <div className="modal-footer">
              <Button type="button" disabled={busy} onClick={() => void closeAction()}>
                {uncertain ? '稍后核对' : '取消'}
              </Button>
              <Button
                type="submit"
                variant="primary"
                busy={busy}
                disabled={!actionReady && !uncertain}
              >
                {uncertain ? '核对原任务' : '确认提交'}
              </Button>
            </div>
          </Form>
        </Modal>
      )}
      {detail && (
        <Modal
          title="执行详情"
          onClose={() => {
            if (!busy) setDetail(null);
          }}
        >
          <div className="modal-body">
            <dl className="certificate-facts certificate-identities">
              <div>
                <dt>任务编号</dt>
                <dd translate="no">{detail.id}</dd>
              </div>
              <div>
                <dt>结果</dt>
                <dd>{jobLabels[detail.state]}</dd>
              </div>
              <div>
                <dt>操作原因</dt>
                <dd>{detail.reason ?? '自动检查'}</dd>
              </div>
              <div>
                <dt>完成时间</dt>
                <dd className="tabular-nums">{formatTime(detail.finishedAt)}</dd>
              </div>
            </dl>
            {detail.error && <Notice tone="warning">{errorLabels[detail.error]}</Notice>}
            <Alert>{detailError}</Alert>
            {detail.state === 'awaiting_dispatch' && (
              <Button
                disabled={!actionReady}
                busy={busy}
                onClick={() => void retryDispatch(detail)}
              >
                投递原任务
              </Button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
