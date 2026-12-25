import { SourceNetworkButton } from './SourceNetwork';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import { publisherApi } from '../api/publisher';
import { resourceAutomation } from '../api/resource-automation';
import { publishManualTasks } from '../api/task-workspace';
import { sourceAccessSummary, sourceChecks, type SourceCheck } from '../domain/source-verification';
import type { PublisherState } from '../hooks/usePublisher';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button } from './ui';
import { OverlayVisibilityContext } from './ui/OverlayVisibility';
import '../styles/source-verification.css';

const VerificationContext = createContext<{
  checks: SourceCheck[];
  show: (key: string) => void;
}>({ checks: [], show: () => undefined });

export function useSourceVerification() {
  const { checks, show } = useContext(VerificationContext);
  return (target: { job: string } | { batch: string | undefined }) => {
    const check = checks.find((c) =>
      'job' in target
        ? c.job.id === target.job && !c.batch
        : c.batch && c.batch.id === target.batch,
    );
    return check ? () => show(check.key) : undefined;
  };
}

export function WorkspaceOverlays({
  state,
  visible,
  scope,
  dirty,
  blocked,
  children,
}: {
  state: PublisherState;
  visible: boolean;
  scope?: string | null;
  dirty: boolean;
  blocked: boolean;
  children: ReactNode;
}) {
  const [selected, show] = useState<string | null>(null);
  const checks = useMemo(
    () => (scope && state.snapshot ? sourceChecks(state.snapshot) : []),
    [scope, state.snapshot],
  );
  const previous = useRef<{ scope: string; keys: Set<string> } | null>(null);
  const current = checks.find((c) => c.key === selected);
  // A polling snapshot must neither re-open a dismissed failure nor carry a
  // previous account's action into the next session. Existing errors stay actionable.
  useEffect(() => {
    if (!scope) {
      previous.current = null;
      show(null);
      return;
    }
    if (!current && selected) show(null);
    const last = previous.current;
    const keys = new Set(checks.map((check) => check.occurrence));
    if (!last || last.scope !== scope) {
      previous.current = { scope, keys };
      return;
    }
    if (current) {
      last.keys.add(current.occurrence);
      return;
    }
    // Leave new failures pending until the blocking dialog has closed. Polling
    // will re-evaluate the live snapshot, so stale tasks never get a prompt.
    if (
      blocked ||
      dirty ||
      state.readError ||
      document.querySelector('dialog[open]:not(.automation-progress-dialog)')
    )
      return;
    const fresh = checks.find((check) => !last.keys.has(check.occurrence));
    previous.current = { scope, keys };
    if (fresh) show(fresh.key);
  }, [scope, blocked, dirty, state.readError, checks, current, selected]);
  return (
    <OverlayVisibilityContext.Provider value={visible}>
      <VerificationContext.Provider value={{ checks, show }}>
        {children}
        {current && scope && (
          <VerificationDialog
            key={current.key}
            check={current}
            scope={scope}
            state={state}
            blocked={blocked}
            dirty={dirty}
            close={() => show((key) => (key === current.key ? null : key))}
          />
        )}
      </VerificationContext.Provider>
    </OverlayVisibilityContext.Provider>
  );
}

function VerificationDialog({
  check,
  scope,
  state,
  dirty,
  blocked,
  close,
}: {
  check: SourceCheck;
  scope: string;
  state: PublisherState;
  dirty: boolean;
  blocked: boolean;
  close: () => void;
}) {
  const { job, batch, skipMode, access } = check;
  const [confirmEnd, setConfirmEnd] = useState(false);
  const streak = access?.streak === 3;
  const [confirmSkip, setConfirmSkip] = useState(false);
  const canSkip = skipMode === 'replace' || skipMode === 'release';
  const networkFailure = job.error_code === 'source_recheck_failed';
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const disabled = blocked || !!state.readError || dirty;
  const run = async (action: 'open' | 'resume' | 'skip' | 'end') => {
    if (disabled || pending.current) return;
    pending.current = true;
    setError('');
    const result = await state.perform(
      async () => {
        if (action === 'open') return publisherApi.openSourceVerification(job.id, scope);
        if (action === 'skip') {
          if (!batch || !canSkip || !confirmSkip) throw new Error('批次已变化，请重新核对。');
          return resourceAutomation({
            kind: access ? 'defer_source' : 'skip_challenged',
            scope,
            id: batch.id,
            revision: batch.revision,
            job: job.id,
            release: skipMode === 'release',
          });
        }
        if (batch)
          return resourceAutomation({
            kind: 'control',
            id: batch.id,
            revision: batch.revision,
            action: action === 'end' ? 'end' : 'resume',
          });
        if (job.action === 'download' || job.action === 'prepare')
          return publisherApi.runJob(job.id, job.action, scope);
        return publishManualTasks([job.id], scope);
      },
      setError,
      scope,
    );
    pending.current = false;
    if (!result.ok) return;
    if (action === 'open') setOpened(true);
    else close();
  };
  const browserActions = (
    <div className="source-network-entry">
      <Button type="button" disabled={disabled} onClick={() => void run('open')}>
        打开 YouTube <ExternalLink size={14} aria-hidden="true" />
      </Button>
      <SourceNetworkButton snapshot={state.snapshot} disabled={disabled || state.busy} />
    </div>
  );
  return (
    <ConfirmationDialog
      title={
        confirmEnd
          ? '确认结束本批'
          : confirmSkip
            ? access
              ? skipMode === 'release'
                ? '确认留空本名额'
                : '确认更换片源'
              : '确认跳过本片'
            : streak
              ? '连续 3 条片源访问受限'
              : networkFailure
                ? '原片访问检测未通过'
                : '需要验证 YouTube 访问'
      }
      className="source-verification"
      icon={<ShieldCheck size={21} aria-hidden="true" />}
      busy={state.busy}
      cancel={
        confirmEnd || confirmSkip
          ? () => {
              setConfirmEnd(false);
              setConfirmSkip(false);
              setError('');
            }
          : close
      }
      cancelLabel={confirmSkip || confirmEnd ? '返回' : '稍后处理'}
      extraActions={
        access && !confirmEnd && !confirmSkip ? (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              setError('');
              setConfirmEnd(true);
            }}
          >
            结束本批
          </Button>
        ) : (
          canSkip &&
          !confirmSkip && (
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => {
                setError('');
                setConfirmSkip(true);
              }}
            >
              跳过本片
            </Button>
          )
        )
      }
      confirm={() => void run(confirmEnd ? 'end' : confirmSkip ? 'skip' : 'resume')}
      confirmLabel={
        confirmEnd
          ? '结束本批'
          : confirmSkip
            ? skipMode === 'release'
              ? '跳过并留空'
              : access
                ? '确认换片'
                : '跳过并补选'
            : '重新检测并继续'
      }
      confirmDisabled={disabled}
    >
      <div className="source-verification-summary">
        <span>{batch ? '批次已暂停' : '任务已停止'}</span>
        <strong>{job.resource?.title || job.source_title || job.title || job.name}</strong>
      </div>
      <p className="source-verification-facts">
        {sourceAccessSummary(job)}
        {access && <> · 自动补选 {access.replacements} 次 · 原片已保留</>}
      </p>
      {confirmEnd ? (
        <p className="source-verification-choice">
          尚未执行的资源预留将释放，已有任务、文件和上传记录保留。
        </p>
      ) : confirmSkip ? (
        <div className="source-verification-choice">
          <strong>
            {skipMode === 'release'
              ? '本批没有可用的替补，本名额留空。'
              : '按原频道规则从已确认的候选中补选一部。'}
          </strong>
          <p>
            原任务将归档，不能在本批恢复。
            {skipMode === 'release'
              ? '剩余任务保持暂停，若没有剩余任务则结束本批。'
              : '补选后仍暂停，核对清单后再继续。'}
          </p>
        </div>
      ) : (
        <>
          {streak && canSkip && (
            <div className="source-alternative">
              <div>
                <strong>
                  {skipMode === 'release' ? '没有符合规则的备选' : '可按原频道规则换片'}
                </strong>
                <p>核对后再继续。再次受限会立即暂停。</p>
              </div>
              <Button
                variant="secondary"
                type="button"
                disabled={disabled}
                onClick={() => {
                  setError('');
                  setConfirmSkip(true);
                }}
              >
                {skipMode === 'release' ? '留空本名额' : '换一部'}
              </Button>
            </div>
          )}
          {access ? (
            <div className="source-recheck">
              <strong>{networkFailure ? '检查网络与代理' : '确认 YouTube 访问已恢复'}</strong>
              <p>
                普通浏览器登录不会自动同步。可在「应用设置」配置下载登录。重新检测只尝试原片，通过后按计划继续发布。
              </p>
              {browserActions}
            </div>
          ) : (
            <ol className="source-verification-steps">
              <li>
                <div>
                  <strong>{networkFailure ? '检查网络与代理' : '在浏览器中验证'}</strong>
                  <p>
                    {networkFailure
                      ? '请确认当前网络可以访问 YouTube，再重新检测。'
                      : '请在 YouTube 官网按提示操作。此入口不会读取浏览器的登录信息。下载登录请在「应用设置」单独配置。'}
                  </p>
                  {browserActions}
                </div>
              </li>
              <li>
                <div>
                  <strong>返回这里检测原片</strong>
                  <p>
                    {batch
                      ? '检测通过后继续原批次，按原计划处理并发布。'
                      : job.action === 'resource_publish'
                        ? '检测通过后继续处理并发布这条任务。'
                        : '检测通过后继续原任务。'}
                    浏览器通过验证后，原片仍可能受限。请在访问条件恢复后再试。
                  </p>
                </div>
              </li>
            </ol>
          )}
          {skipMode === 'limit' && (
            <p className="source-verification-choice">
              本批因人机验证已跳过 2 部。请先恢复来源访问，再检测原片。
            </p>
          )}
          {skipMode === 'protected' && !networkFailure && (
            <p className="source-verification-choice">请保留本片及已有处理记录，在原任务上继续。</p>
          )}
        </>
      )}
      {error || state.readError || dirty ? (
        <p className="error" role="alert">
          {error || state.readError || '请先保存或放弃未保存的修改。'}
        </p>
      ) : (
        !confirmSkip &&
        opened && (
          <p className="source-verification-status" role="status">
            已打开浏览器，尚未重新检测原片。
          </p>
        )
      )}
    </ConfirmationDialog>
  );
}
