import { useState } from 'react';
import { CircleAlert, FileSearch, RotateCcw } from 'lucide-react';
import type { PaidRequest } from '../../../../contracts/publication-copy';
import { Button, ConfirmationDialog } from './ui';
import { aiProviderNames } from '../domain/ai-providers';

const labels = {
  draft_text: '草稿文案',
  draft_cover: '草稿海报',
  task_text: '任务文案',
  task_cover: '任务封面',
};

const titles = {
  draft_text: 'AI 文案待核对',
  draft_cover: 'AI 海报封面待核对',
  task_text: 'AI 任务文案待核对',
  task_cover: 'AI 任务封面待核对',
};

export type PaidResolution = { request: PaidRequest; retry: boolean };

function describeFailure(request: PaidRequest, reason?: string): string {
  if (request.image_fetch_state === 'available') {
    const provider =
      request.ai_preset && request.ai_preset !== 'platform'
        ? aiProviderNames[request.ai_preset]
        : '上游 AI 服务';
    return `封面图片已在${provider}生成完毕，可以继续读取原图片，无需重新生成。`;
  }
  if (request.image_fetch_state === 'unavailable') {
    return '原图片文件缺失或临时地址已过期，无法继续读取。请先核对原记录，或改用手工封面。';
  }
  const cleaned = reason?.trim() ?? '';
  if (
    cleaned &&
    !cleaned.includes('核对结算流水') &&
    !cleaned.includes('请求编号') &&
    !cleaned.startsWith('素材已导入') &&
    !cleaned.startsWith('正在') &&
    cleaned !== '处理已暂停'
  ) {
    return cleaned;
  }
  if (request.ai_preset && request.ai_preset !== 'platform') {
    return `${aiProviderNames[request.ai_preset]} 原请求结果尚未确认，请先向服务商核对。`;
  }
  return '原请求结果尚未确认，已保留请求记录，请先核对再决定是否重新生成。';
}

export function TaskPaidRequests({
  requests,
  reason,
  disabled,
  allowCoverRetry,
  abandonLabel = '改用手工素材',
  resolve,
  resolution,
}: {
  requests: PaidRequest[];
  reason?: string;
  disabled: boolean;
  allowCoverRetry: boolean;
  abandonLabel?: string;
  resolve: (request: PaidRequest, retry: boolean) => void;
  resolution?: PaidResolution | null;
}) {
  const [review, setReview] = useState<PaidRequest | null>(null);
  const original = requests.find(
    (request) =>
      review?.target === request.target && review.key === request.key && !request.image_fetch_state,
  );
  if (!requests.length) return null;
  return (
    <section
      className="task-error-banner"
      aria-label="AI 素材生成异常"
      id="job-paid-requests"
      tabIndex={-1}
    >
      {requests.map((request) => {
        const waiting =
          resolution?.request.key === request.key && resolution.request.target === request.target
            ? resolution
            : null;
        const progress = waiting?.retry
          ? request.image_fetch_state === 'available'
            ? '正在读取原图片…'
            : '正在重新生成…'
          : '正在确认手工处理…';
        const canRetry =
          request.image_fetch_state !== 'unavailable' &&
          (Boolean(request.image_fetch_state) ||
            allowCoverRetry ||
            !request.target.endsWith('_cover'));
        return (
          <div
            className="task-error-banner-row"
            role="group"
            aria-label={labels[request.target]}
            key={request.target + ':' + request.key}
          >
            <span className="task-error-banner-icon" aria-hidden="true">
              <CircleAlert size={16} aria-hidden="true" />
            </span>
            <div className="task-error-banner-copy">
              <strong>
                {request.image_fetch_state ? '封面图片读取中断' : titles[request.target]}
              </strong>
              {waiting ? (
                <p role="status">{progress}</p>
              ) : (
                <p role="alert">{describeFailure(request, reason)}</p>
              )}
            </div>
            <div className="task-error-banner-actions">
              {request.image_fetch_state !== 'unavailable' && (
                <Button
                  variant="ghost"
                  className="task-error-retry-btn"
                  disabled={disabled || !canRetry}
                  busy={waiting?.retry}
                  busyLabel={progress}
                  onClick={() =>
                    request.image_fetch_state === 'available'
                      ? resolve(request, true)
                      : setReview(request)
                  }
                >
                  {request.image_fetch_state === 'available' ? (
                    <>
                      <RotateCcw size={13.5} aria-hidden="true" />
                      继续读取原图片
                    </>
                  ) : (
                    <>
                      <FileSearch size={13.5} aria-hidden="true" />
                      核对原请求
                    </>
                  )}
                </Button>
              )}
              <Button
                variant="ghost"
                className="task-error-manual-btn"
                disabled={disabled}
                busy={waiting?.retry === false}
                busyLabel={progress}
                onClick={() => resolve(request, false)}
              >
                {abandonLabel}
              </Button>
            </div>
          </div>
        );
      })}
      {original && (
        <ConfirmationDialog
          title="核对 AI 原请求"
          busy={false}
          cancelLabel="返回"
          cancel={() => setReview(null)}
          confirmLabel="确认重新生成"
          confirmDisabled={disabled || (!allowCoverRetry && original.target.endsWith('_cover'))}
          confirm={() => {
            setReview(null);
            resolve(original, true);
          }}
        >
          <p>
            {labels[original.target]} ·{' '}
            {original.ai_preset && original.ai_preset !== 'platform'
              ? aiProviderNames[original.ai_preset]
              : 'AI 服务'}
          </p>
          <dl className="paid-request-ids">
            <dt>本机请求编号</dt>
            <dd translate="no">{original.key}</dd>
            {original.upstream_request_id && (
              <>
                <dt>上游请求编号</dt>
                <dd translate="no">{original.upstream_request_id}</dd>
              </>
            )}
          </dl>
          <p>
            这里只显示本机保存的记录。请凭编号向
            {original.ai_preset && original.ai_preset !== 'platform' ? '服务商' : '客服'}
            核对结果与费用。
          </p>
          <p>
            <strong>重新生成会发起新请求，可能再次计费。</strong>尚未核实请先返回。
          </p>
        </ConfirmationDialog>
      )}
    </section>
  );
}
