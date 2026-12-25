import { useEffect, useRef, useState } from 'react';
import { Trash2, RefreshCw } from 'lucide-react';
import { batchContainsJob, ownsAutomationJob, stableBatch } from '../domain/automation-member';
import type { AutomationBatch } from '../../../../contracts/resource-automation';
import type { DeletePreview, DeletedJob } from '../../../../contracts/local-workspace';
import { localWorkspaceApi, previewDeletionSelection } from '../api/local-workspace';
import { publisherError } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button, CheckboxInput } from './ui';
import '../styles/local-workspace.css';
import { UploadRecovery } from './UploadRecovery';

export function TaskDeletionDialog({
  ids,
  state,
  cancel,
  onDeleted,
  returnFocus,
  originalBatch,
}: {
  ids: string[] | null;
  state: PublisherState;
  cancel: () => void;
  onDeleted?: (count: number) => void;
  returnFocus?: HTMLElement | null;
  originalBatch?: AutomationBatch | null;
}) {
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [records, setRecords] = useState<DeletedJob[] | null>(null);
  const [cleanup, setCleanup] = useState(false);
  const [loading, setLoading] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState<{ id: string; message: string }[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [recovering, setRecovering] = useState<string | null>(null);
  const [retainingIds, setRetainingIds] = useState<string[] | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [ownerScope] = useState(state.snapshot?.account.session_scope);
  const scopeChanged = ownerScope !== state.snapshot?.account.session_scope;
  const selectedJobs = state.snapshot?.jobs.filter((job) => ids?.includes(job.id)) ?? [];
  const visibleBatch = state.snapshot?.automation?.batch;
  const owner = (id: string) =>
    batchContainsJob(visibleBatch, id)
      ? visibleBatch
      : batchContainsJob(originalBatch, id)
        ? originalBatch
        : undefined;
  const readOnly = selectedJobs.some((job) => {
    if (!ownsAutomationJob(visibleBatch, job) && !batchContainsJob(originalBatch, job.id))
      return false;
    const batch = owner(job.id);
    return !batch || !['ended', 'completed'].includes(batch.state) || !!batch.manual_retry;
  });
  const recoverable = state.snapshot?.workspace_features.includes('missing_uploaded_reset_v1')
    ? selectedJobs.filter((job) => {
        const batch = owner(job.id);
        return (
          job.youtube_id &&
          job.upload_locked &&
          ['error', 'paused'].includes(job.state) &&
          (!batch || stableBatch(batch, !!state.backgroundWork?.tasks || !!state.readError))
        );
      })
    : [];
  const recoveryJob = recoverable.find((job) => job.id === recovering);
  const retainable = state.snapshot?.workspace_features.includes('retained_upload_deletion_v1')
    ? selectedJobs.filter((job) => job.upload_locked && blocked.some((item) => item.id === job.id))
    : [];
  const mounted = useRef(false);
  const submitting = useRef(false);
  const showingRecords = ids === null || records !== null;
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    mounted.current = true;
    setLoading(true);
    setPreview(null);
    setError('');
    setBlocked([]);
    if (scopeChanged || readOnly) {
      setLoading(false);
      setError(
        readOnly
          ? '任务由原自动批次管理，请先结束该批次。'
          : '登录身份已变化，请关闭后重新选择任务。',
      );
      return () => {
        controller.abort();
        mounted.current = false;
      };
    }
    void (
      retainingIds
        ? localWorkspaceApi.previewRetainedUploadDeletion(retainingIds).then((value) => {
            if (active) setPreview(value);
          })
        : ids
          ? previewDeletionSelection(ids, controller.signal).then((value) => {
              if (!active) return;
              setPreview(value.preview);
              setBlocked(value.blocked);
              if (!value.preview) setError(value.blocked[0]?.message ?? '暂无可删除的任务。');
            })
          : localWorkspaceApi.deleted().then((value) => {
              if (active) setRecords(value.filter((record) => record.files.length > 0));
            })
    )
      .catch((cause: unknown) => {
        if (active) setError(publisherError(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
      mounted.current = false;
    };
  }, [ids, attempt, retainingIds, scopeChanged, readOnly]);
  const remove = async () => {
    if (
      !preview ||
      submitting.current ||
      !!state.readError ||
      readOnly ||
      scopeChanged ||
      (retainingIds && !acknowledged)
    )
      return;
    submitting.current = true;
    setCommitting(true);
    setError('');
    const result = await state.perform(
      () =>
        retainingIds
          ? localWorkspaceApi.deleteRetainingUpload(preview.ids, preview.token)
          : localWorkspaceApi.delete(preview.ids, preview.token, cleanup),
      setError,
    );
    submitting.current = false;
    if (mounted.current) setCommitting(false);
    if (!result.ok || !mounted.current) return;
    onDeleted?.(result.value.deleted);
    const pending = result.value.records.filter((r) => r.files.some((f) => f.state !== 'cleaned'));
    if (pending.length) setRecords(result.value.records);
    else cancel();
  };
  const retry = async (id: string) => {
    setError('');
    const result = await state.perform(() => localWorkspaceApi.retryCleanup(id), setError);
    if (result.ok && mounted.current)
      setRecords((items) => items?.map((r) => (r.id === id ? result.value : r)) ?? null);
  };
  if (recoveryJob && !readOnly)
    return (
      <UploadRecovery
        originalBatch={!!owner(recoveryJob.id)}
        key={JSON.stringify([recoveryJob.id, owner(recoveryJob.id)?.revision])}
        job={recoveryJob}
        state={state}
        close={() => {
          setRecovering(null);
          setAttempt((value) => value + 1);
        }}
      />
    );
  return (
    <ConfirmationDialog
      key={retainingIds ? 'retained-upload' : 'ordinary-delete'}
      title={showingRecords ? '文件清理记录' : retainingIds ? '仅删除本机任务？' : '删除所选任务？'}
      className={`task-deletion-dialog${showingRecords ? '' : ' task-deletion-confirm'}`}
      icon={<Trash2 size={20} aria-hidden="true" />}
      returnFocus={returnFocus}
      busy={state.busy || committing}
      cancel={
        retainingIds
          ? () => {
              setRetainingIds(null);
              setAcknowledged(false);
            }
          : cancel
      }
      cancelLabel={showingRecords ? '完成' : '取消'}
      confirm={showingRecords ? undefined : () => void remove()}
      confirmLabel={
        retainingIds
          ? '确认删除本机任务'
          : blocked.length && preview
            ? `删除可删除的 ${preview.ids.length} 项`
            : '删除任务'
      }
      confirmVariant="danger"
      confirmDisabled={
        !!state.readError ||
        readOnly ||
        loading ||
        !preview ||
        Boolean(error) ||
        (Boolean(retainingIds) && !acknowledged)
      }
    >
      {loading && <p role="status">正在核对任务与文件归属…</p>}
      {!showingRecords && !preview && !loading && ids && !retainingIds && blocked.length === 0 && (
        <>
          <p>当前删除范围为已选择的 {ids.length} 项任务，包含其他页面或筛选前保留的选择。</p>
          <ul className="deletion-names">
            {selectedJobs.map((job) => (
              <li key={job.id}>{job.title || job.name}</li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
          <Button variant="ghost" onClick={() => setAttempt((v) => v + 1)}>
            重新核对
          </Button>
        </div>
      )}
      {blocked.length > 0 && (
        <section aria-label="暂不可删除的任务">
          {!preview && ids && (
            <p>当前删除范围为已选择的 {ids.length} 项任务，包含其他页面或筛选前保留的选择。</p>
          )}
          <p className="hint">
            {preview
              ? `以下 ${blocked.length} 项继续保留，可先删除其他任务。`
              : `以下 ${blocked.length} 项仍有保护记录。`}
          </p>
          <ul className="deletion-names">
            {blocked.map((item) => (
              <li key={item.id}>
                <strong>
                  {selectedJobs.find((job) => job.id === item.id)?.title || '未命名任务'}
                </strong>
                <p className="hint">{item.message}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!retainingIds && retainable.length > 0 && !loading && (
        <section className="retained-upload-choice" aria-label="本机删除方式">
          <strong>不再继续这条上传？</strong>
          <p className="hint">
            可保留上传证据并删除本机任务，无需先连接原 Google
            账号。远端视频保持原状；素材、防重和配额记录保留。
          </p>
          <Button
            variant="secondary"
            disabled={state.busy || scopeChanged}
            onClick={() => {
              setAcknowledged(false);
              setRetainingIds(retainable.map((job) => job.id));
            }}
          >
            保留上传记录并删除本机任务
          </Button>
        </section>
      )}
      {!retainingIds && (error || blocked.length > 0) && recoverable.length > 0 && (
        <div>
          <p className="hint">
            待核对任务不能直接删除。若已在Studio删除原视频，请先核对并解除旧关联；素材和历史保留，不会自动重传。
          </p>
          {recoverable.map((job, index) => (
            <Button key={job.id} variant="secondary" onClick={() => setRecovering(job.id)}>
              {recoverable.length === 1 ? '核对上传结果' : `核对第${index + 1}条待处理上传`}
            </Button>
          ))}
        </div>
      )}
      {retainingIds && (
        <section className="retained-upload-choice" aria-label="本机删除确认">
          <p>
            将移除所选 {retainingIds.length} 项本机任务，并安全保留原账号、频道、视频 ID
            及上传检查点。
          </p>
          <ul className="deletion-names">
            {selectedJobs
              .filter((job) => retainingIds.includes(job.id))
              .map((job) => (
                <li key={job.id}>{job.title || job.name}</li>
              ))}
          </ul>
          <p className="hint">
            此操作不会删除 YouTube
            视频、不会认定发布成功，也不会自动重传或改用其他账号。原素材保留；完成后可移除不再使用的本机
            Google 账号。
          </p>
          <label className="cleanup-option">
            <CheckboxInput
              checked={acknowledged}
              disabled={state.busy}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            我了解远端视频可能仍存在，仅删除本机任务，不删除或重传视频。
          </label>
        </section>
      )}
      {!records && preview && !retainingIds && (
        <>
          <p>将删除 {preview.ids.length} 项任务，来源防重与已发布记录继续保留。</p>
          <ul className="deletion-names">
            {preview.names.map((name, index) => (
              <li key={preview.ids[index]}>{name || '未命名任务'}</li>
            ))}
          </ul>
          <label className="cleanup-option">
            <CheckboxInput
              checked={cleanup}
              disabled={state.busy}
              onChange={(e) => setCleanup(e.target.checked)}
            />
            同时清理软件生成的文件
          </label>
          <p className="hint">默认保留文件。导入的原视频、外部原图以及归属不明的文件均保留。</p>
          {cleanup && (
            <div className="cleanup-files">
              <p>
                {preview.files.length
                  ? `可清理 ${preview.files.length} 个已登记文件`
                  : '当前没有可安全清理的文件'}
              </p>
              {preview.files.map((file) => (
                <p className="ui-technical-text" translate="no" key={file.path}>
                  {file.path}
                </p>
              ))}
            </div>
          )}
        </>
      )}
      {records && (
        <>
          {ids && <p role="status">任务已删除，以下为实际文件清理结果。</p>}
          {!records.length && <p className="hint">暂无需要查看的文件清理记录。</p>}
          {records.map((record) => (
            <section className="cleanup-record" key={record.id}>
              <h3>{record.name || '已删除任务'}</h3>
              {record.files.map((file) => (
                <div key={file.path}>
                  <p className="ui-technical-text" translate="no">
                    {file.path}
                  </p>
                  <p className={file.state === 'cleaned' ? 'hint' : 'cleanup-warning'}>
                    {file.message || '等待清理'}
                  </p>
                </div>
              ))}
              {record.files.some((file) => ['failed', 'pending'].includes(file.state)) && (
                <Button disabled={state.busy} onClick={() => void retry(record.id)}>
                  <RefreshCw size={15} aria-hidden="true" />
                  重试清理
                </Button>
              )}
            </section>
          ))}
        </>
      )}
    </ConfirmationDialog>
  );
}
