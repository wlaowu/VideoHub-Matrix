import { useRef, useState, type FormEvent } from 'react';
import { MonitorDown, RefreshCw, Upload } from 'lucide-react';
import { TextArea } from '@videobuddy/platform-ui/components/ui';
import { AdminError, call, isUnknownAdminResult } from './api';
import {
  releases,
  statistics,
  submitRelease,
  type Release,
  type ReleaseAction,
  type Releases,
} from './desktop-releases';
import {
  Alert,
  Badge,
  Button,
  Card,
  Data,
  DataTable,
  Form,
  Modal,
  Notice,
  PageHeader,
  TextField,
  Toggle,
  col,
  formatTime,
} from './shared';
import { useAdminDraft } from './useAdminDraft';
import { useResourceQuery } from './useResourceQuery';
import './desktop-releases.css';

const labels = { draft: '草稿', current: '当前', history: '历史', withdrawn: '已撤回' };
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
function sizeLabel(size: number) {
  return size < 1024 * 1024
    ? numbers.format(size) + ' B'
    : numbers.format(size / 1024 ** 2) + ' MiB';
}

function Coverage({ current, refresh }: { current: string | null; refresh: number }) {
  const query = useResourceQuery(
    (signal) => call('desktop-releases/statistics', statistics, undefined, signal),
    'desktop-releases/statistics',
    refresh,
  );
  return (
    <div className="vb-tray">
      <Card title="版本覆盖率" subtitle="最近 7 天有版本记录的会员">
        <Data query={{ ...query, data: query.data ?? undefined }} onRetry={query.refresh}>
          {({ items }) => {
            const total = items.reduce((sum, item) => sum + item.count, 0);
            if (!total) return <p className="release-muted">暂无会员版本记录</p>;
            const active = items.find((item) => item.version === current)?.count ?? 0;
            return (
              <section className="release-coverage tabular-nums" aria-label="会员版本分布">
                {current && (
                  <div className="release-share">
                    <span>当前版本占比</span>
                    <strong>{percent.format(active / total)}</strong>
                  </div>
                )}
                <ul>
                  {items.map(({ version, count }) => (
                    <li key={version} data-current={version === current}>
                      <span translate="no">{version || '未知版本'}</span>
                      <span>{numbers.format(count)} 人</span>
                      <span>{percent.format(count / total)}</span>
                      <progress max={total} value={count} aria-label={version + ' 会员占比'} />
                    </li>
                  ))}
                </ul>
                <p className="release-muted">共 {numbers.format(total)} 人</p>
              </section>
            );
          }}
        </Data>
      </Card>
    </div>
  );
}

const titles = {
  upload: '上传版本',
  publish: '发布版本',
  withdraw: '撤回当前版本',
  'delete-draft': '删除草稿',
  detail: '版本详情',
};

function ReleaseDialog({
  action,
  data,
  close,
  reload,
}: {
  action: ReleaseAction;
  data: Releases;
  close: () => void;
  reload: (message: string, warning?: boolean) => void;
}) {
  const item = action.type === 'upload' ? null : action.item;
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [mandatory, setMandatory] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [reconcile, setReconcile] = useState('');
  const locked = useRef(false);
  const confirmLeave = useAdminDraft(
    action.type === 'publish' && (notes !== item?.notes || mandatory),
    '版本发布',
    pending,
  );
  async function cancel() {
    if (locked.current) return;
    if (reconcile) reload(reconcile, true);
    else if (await confirmLeave()) close();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || reconcile || action.type === 'detail') return;
    locked.current = true;
    setPending(true);
    setError('');
    try {
      await submitRelease(action, data.revision, new FormData(event.currentTarget), mandatory);
      const messages = {
        upload: '安装包已上传，请在版本历史中核对状态。',
        publish: '已发布版本 ' + item?.version,
        withdraw: '已撤回版本 ' + item?.version,
        'delete-draft': '已删除草稿 ' + item?.version,
      };
      reload(messages[action.type]);
    } catch (failure) {
      if (isUnknownAdminResult(failure)) setReconcile('操作结果未确认，请核对版本历史后再操作。');
      else if (failure instanceof AdminError && failure.status === 409)
        setReconcile(failure.message + ' 请核对最新版本记录。');
      else setError(failure instanceof Error ? failure.message : '提交失败，请检查后重试。');
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={titles[action.type] + (item ? ' ' + item.version : '')}
      closeDisabled={pending}
      onClose={() => void cancel()}
    >
      <Form method="post" onSubmit={submit}>
        <div className="modal-body release-fields">
          {action.type === 'upload' && (
            <>
              <TextField
                label="安装包 (.exe)"
                name="installer"
                type="file"
                accept=".exe"
                hint="最大 768 MiB。上传后保存为草稿。"
                required
                disabled={pending || !!reconcile}
              />
              <TextField
                label="配套 JSON (.json)"
                name="metadata"
                type="file"
                accept=".json"
                hint="选择与安装包一同生成的签名文件。"
                required
                disabled={pending || !!reconcile}
              />
            </>
          )}
          {action.type === 'publish' && (
            <>
              <TextArea
                label="更新说明"
                name="notes"
                rows={5}
                required
                maxLength={8000}
                readOnly={!!reconcile}
                value={notes}
                onChange={(event) => {
                  const text = event.target.value;
                  event.target.setCustomValidity(text && !text.trim() ? '请输入更新说明。' : '');
                  setNotes(text);
                }}
                disabled={pending}
              />
              <Toggle
                label="强制更新"
                value={mandatory}
                onChange={setMandatory}
                disabled={pending || !!reconcile}
                hint={'普通发布保持最低支持版本 ' + (data.minimum_version ?? '0.0.0') + '。'}
              />
              {mandatory && (
                <Notice tone="warning">
                  最低支持版本将升至 {item?.version}，旧版用户必须更新。
                </Notice>
              )}
            </>
          )}
          {action.type === 'withdraw' && (
            <Notice tone="warning">
              撤回后将恢复上一发布版本。若没有可恢复的版本，客户端将不再收到更新。
            </Notice>
          )}
          {action.type === 'delete-draft' && (
            <Notice tone="warning">
              删除后将移除这条草稿并清理对应的安装包。此操作无法撤销，不影响已安装的客户端。
            </Notice>
          )}
          {item && (
            <dl className="release-details">
              {action.type === 'detail' && (
                <>
                  <div>
                    <dt>上传时间</dt>
                    <dd>{formatTime(item.created_at)}</dd>
                  </div>
                  <div>
                    <dt>发布时间</dt>
                    <dd>{formatTime(item.published_at)}</dd>
                  </div>
                  <div>
                    <dt>更新说明</dt>
                    <dd>{item.notes || '暂无说明'}</dd>
                  </div>
                </>
              )}
              <div>
                <dt>安装包大小</dt>
                <dd>{sizeLabel(item.size)}</dd>
              </div>
              <div>
                <dt>SHA-256</dt>
                <dd translate="no">{item.sha256}</dd>
              </div>
            </dl>
          )}
          <Alert>{error}</Alert>
          {reconcile && (
            <Notice tone="warning">
              {reconcile}
              {action.type === 'publish' && ' 关闭前可复制更新说明。'}
            </Notice>
          )}
        </div>
        {reconcile ? (
          <div className="modal-footer">
            <Button variant="primary" onClick={() => void cancel()}>
              核对版本历史
            </Button>
          </div>
        ) : (
          action.type !== 'detail' && (
            <div className="modal-footer">
              <Button disabled={pending} onClick={() => void cancel()}>
                取消
              </Button>
              <Button
                type="submit"
                busy={pending}
                variant={
                  action.type === 'withdraw' || action.type === 'delete-draft' || mandatory
                    ? 'danger'
                    : 'primary'
                }
              >
                {action.type === 'upload'
                  ? pending
                    ? '上传中…'
                    : '上传草稿'
                  : action.type === 'withdraw'
                    ? '确认撤回'
                    : action.type === 'delete-draft'
                      ? '确认删除'
                      : mandatory
                        ? '确认强制发布'
                        : '普通发布'}
              </Button>
            </div>
          )
        )}
      </Form>
    </Modal>
  );
}

export function DesktopReleasesPage() {
  const [refresh, setRefresh] = useState(0);
  const [action, setAction] = useState<ReleaseAction | null>(null);
  const [notice, setNotice] = useState({ message: '', warning: false });
  const query = useResourceQuery(
    (signal) => call('desktop-releases', releases, undefined, signal),
    'desktop-releases',
    refresh,
  );
  function reload(message = '', warning = false) {
    setAction(null);
    setNotice({ message, warning });
    setRefresh((value) => value + 1);
  }
  const disabled = query.loading || !!query.error || query.settledRevision !== refresh;
  return (
    <>
      <PageHeader
        title="客户端版本"
        description="管理 Windows 安装包、更新策略与会员版本分布。"
        actions={
          <>
            <Button busy={query.loading} onClick={() => reload()}>
              <RefreshCw size={15} aria-hidden="true" />
              刷新
            </Button>
            {query.data?.configured && (
              <Button
                variant="primary"
                disabled={disabled}
                onClick={() => setAction({ type: 'upload' })}
              >
                <Upload size={15} aria-hidden="true" />
                上传版本
              </Button>
            )}
          </>
        }
      />
      {notice.message && (
        <Notice tone={notice.warning ? 'warning' : 'success'}>{notice.message}</Notice>
      )}
      <Data query={{ ...query, data: query.data ?? undefined }} onRetry={() => reload()}>
        {(data) =>
          !data.configured ? (
            <div className="vb-tray">
              <Card title="桌面版本发布未配置">
                <p>请先在服务端配置安装包目录和签名验证公钥。</p>
              </Card>
            </div>
          ) : (
            <div className="release-layout">
              <section className="vb-tray release-summary" aria-label="发布状态">
                <MonitorDown size={22} aria-hidden="true" />
                <div>
                  <span>当前版本</span>
                  <strong>{data.current ?? '暂无发布'}</strong>
                </div>
                <div>
                  <span>最低支持版本</span>
                  <strong>{data.minimum_version ?? '—'}</strong>
                </div>
              </section>
              <div className="release-columns">
                <div className="vb-tray">
                  <Card title="版本历史" flush className="story-collection">
                    {!data.items.length ? (
                      <p className="release-empty">暂无版本，上传安装包和配套 JSON 后可发布。</p>
                    ) : (
                      <DataTable
                        label="版本历史"
                        rows={data.items}
                        density="compact"
                        columns={[
                          col<Release>(
                            'version',
                            '版本号',
                            (row) => <strong translate="no">{row.version}</strong>,
                            106,
                          ),
                          col<Release>(
                            'state',
                            '状态',
                            (row) => (
                              <Badge
                                tone={
                                  row.state === 'current'
                                    ? 'good'
                                    : row.state === 'draft'
                                      ? 'warn'
                                      : 'neutral'
                                }
                              >
                                {labels[row.state]}
                              </Badge>
                            ),
                            86,
                          ),
                          col<Release>('size', '安装包', (row) => sizeLabel(row.size), 110),
                          col<Release>(
                            'time',
                            '发布时间',
                            (row) => formatTime(row.published_at),
                            168,
                          ),
                          col<Release>(
                            'notes',
                            '更新说明',
                            (row) => <span className="release-notes">{row.notes || '—'}</span>,
                            180,
                          ),
                        ]}
                        actionWidth={200}
                        actions={(item) => (
                          <div className="story-row-actions">
                            <Button
                              variant="ghost"
                              onClick={() => setAction({ type: 'detail', item })}
                            >
                              详情
                            </Button>
                            {item.state === 'draft' && (
                              <>
                                <Button
                                  variant="ghost"
                                  disabled={disabled}
                                  onClick={() => setAction({ type: 'publish', item })}
                                >
                                  发布
                                </Button>
                                <Button
                                  variant="ghost"
                                  className="release-delete"
                                  disabled={disabled}
                                  onClick={() => setAction({ type: 'delete-draft', item })}
                                >
                                  删除草稿
                                </Button>
                              </>
                            )}
                            {item.state === 'current' && item.version === data.current && (
                              <Button
                                variant="ghost"
                                disabled={disabled}
                                onClick={() => setAction({ type: 'withdraw', item })}
                              >
                                撤回
                              </Button>
                            )}
                          </div>
                        )}
                      />
                    )}
                  </Card>
                </div>
                <Coverage current={data.current} refresh={refresh} />
              </div>
              {action && (
                <ReleaseDialog
                  action={action}
                  data={data}
                  close={() => setAction(null)}
                  reload={reload}
                />
              )}
            </div>
          )
        }
      </Data>
    </>
  );
}
