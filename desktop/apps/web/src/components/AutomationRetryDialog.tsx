import type { AutomationBatch } from '../../../../contracts/resource-automation';
import type { JobView } from '../../../../contracts/publisher';
import { useState } from 'react';
import { CheckboxInput, ConfirmationDialog } from './ui';
import { JobReadiness } from './JobReadiness';
import { canRetryAutomationMember } from '../domain/automation-member';

export function AutomationRetryDialog({
  batch,
  revision,
  members,
  jobs,
  busy,
  error,
  confirm,
  cancel,
  returnFocus,
}: {
  batch: AutomationBatch;
  revision: number;
  members: string[];
  jobs: JobView[];
  busy: boolean;
  error: string;
  confirm: () => void;
  cancel: () => void;
  returnFocus: HTMLElement | null;
}) {
  const selected = batch.members.filter((member) => members.includes(member.id));
  const [approved, setApproved] = useState(false);
  const needsApproval = selected.some((m) => m.upload_recovery === 'requires_approval');
  const invalid =
    batch.revision !== revision ||
    !!batch.manual_retry ||
    selected.length !== members.length ||
    selected.some(
      (member) =>
        !canRetryAutomationMember(
          batch,
          member,
          jobs.find((job) => job.id === member.job_id),
        ),
    );
  return (
    <ConfirmationDialog
      title={members.length === 1 ? '确认重试此任务' : '确认批量重试'}
      busy={busy}
      cancel={cancel}
      confirm={confirm}
      confirmLabel={`确认重试 ${members.length} 条`}
      confirmDisabled={invalid || !members.length || (needsApproval && !approved)}
      className="automation-retry-dialog"
      returnFocus={returnFocus}
    >
      <p>
        本次重试 {members.length}{' '}
        条，沿用原任务的账号、频道与发布设置。已有素材会复用，上传先核对原会话的服务端断点。
      </p>
      <p className="hint">
        {batch.state === 'ended'
          ? '本次仅重试选中的原失败任务，完成后本批保持结束，其余任务保持原状态。'
          : batch.state === 'running'
            ? '所选任务安排在当前待开始任务之后，按原队列串行处理。'
            : '本次只运行选中的失败任务，其余待开始任务继续保持暂停。'}
      </p>
      {needsApproval && (
        <label>
          <CheckboxInput
            checked={approved}
            onChange={(event) => setApproved(event.target.checked)}
          />
          我已核对 Studio，批准为下列已解除旧关联的任务重新上传。
        </label>
      )}
      {selected.map((member) => {
        const job = jobs.find((job) => job.id === member.job_id);
        return (
          <section className="automation-retry-item" key={member.id}>
            <strong>{member.resource.title}</strong>
            <p>
              {member.target.account_label || '原授权账号'} · {member.target.channel_name} ·{' '}
              {{ private: '私享', unlisted: '不公开', public: '公开' }[member.target.visibility]}
              {' · '}
              {member.target.audience === 'kids' ? '为儿童制作' : '非儿童制作'}
            </p>
            <p className="hint">{member.message || '将重新校验原任务的恢复条件。'}</p>
            {member.upload_recovery === 'requires_approval' && <p>需重新批准上传</p>}
            {member.upload_recovery === 'bound_video' && (
              <p>已绑定原视频，将仅补做封面和发布核验。</p>
            )}
            {job && <JobReadiness job={job} />}
          </section>
        );
      })}
      {invalid && (
        <p className="error" role="alert">
          任务状态已变化，请返回清单重新选择。
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </ConfirmationDialog>
  );
}
