import type { ServiceSettings } from '../../../../contracts/publisher';
import { taskChannel, taskVisibility } from '../domain/task-presentation';
import { ConfirmationDialog, Notice } from './ui';
import type { ReadyTaskPublish } from '../api/task-workspace';
import { Send } from 'lucide-react';
import { useState } from 'react';

export function TaskPublishDialog({
  previews,
  channels,
  busy,
  error,
  confirm,
  close,
  skip = 0,
  batch = false,
  trigger,
}: {
  previews: ReadyTaskPublish[];
  channels: ServiceSettings['channels'];
  busy: boolean;
  error: string;
  confirm: () => void;
  close: () => void;
  skip?: number;
  batch?: boolean;
  trigger: HTMLElement | null;
}) {
  const [images, setImages] = useState<Record<string, 'loaded' | 'failed'>>({});
  const waitingForCover = previews.some(
    ({ cover_data_url, guard }) => cover_data_url && images[guard.cover_digest] !== 'loaded',
  );
  return (
    <ConfirmationDialog
      title={batch ? '确认批量发布到 YouTube' : '确认发布到 YouTube'}
      icon={<Send size={20} aria-hidden="true" />}
      className="task-publish-dialog"
      busy={busy}
      cancel={close}
      confirm={confirm}
      confirmLabel="确认发布"
      confirmDisabled={waitingForCover}
      returnFocus={trigger}
    >
      {batch && (
        <p>
          将执行符合条件的 {previews.length} 项{skip > 0 && `（跳过其余 ${skip} 项）`}。
        </p>
      )}
      <ul className="task-publish-targets">
        {previews.map(({ job, guard, cover_data_url, rendered_description }) => (
          <li key={job.id}>
            <strong>{job.title || job.name}</strong>
            <span>
              {taskChannel(job, channels)?.name || job.channel_id || '尚未选择频道'} ·{' '}
              {taskVisibility[guard.visibility]} ·{' '}
              {guard.audience === 'kids' ? '专为儿童制作' : '不是专为儿童制作'}
            </span>
            {cover_data_url && (
              <img
                className="task-confirm-cover"
                src={cover_data_url}
                width={256}
                height={144}
                alt={`${job.title}的发布封面`}
                onLoad={() =>
                  setImages((current) => ({ ...current, [guard.cover_digest]: 'loaded' }))
                }
                onError={() =>
                  setImages((current) => ({ ...current, [guard.cover_digest]: 'failed' }))
                }
              />
            )}
            {cover_data_url && images[guard.cover_digest] === 'failed' && (
              <Notice tone="error">封面无法显示，请取消发布并重新导入图片。</Notice>
            )}
            {rendered_description && (
              <p className="task-confirm-description">{rendered_description}</p>
            )}
            {!!job.source_tags?.length && <span>后台关键词：{job.source_tags.join('、')}</span>}
          </li>
        ))}
      </ul>
      <p className="hint">确认即表示已核对发布内容和目标频道，并拥有所需的发布授权。</p>
      <p className="hint">视频将先以私享方式上传，处理成功后应用所选可见性。</p>
      {error && <Notice tone="error">{error}</Notice>}
    </ConfirmationDialog>
  );
}
