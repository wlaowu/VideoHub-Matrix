import { useEffect, useId, useState, type ReactNode } from 'react';
import { LoaderCircle, Sparkles } from 'lucide-react';
import type { JobView } from '../../../../contracts/publisher';
import { countPublicationHashtags } from '../domain/publication-copy';
import {
  classifyTaskBucket,
  formatTaskDuration,
  hasGeneratedAiCopy,
} from '../domain/task-presentation';
import { useJobPreview } from '../hooks/useJobPreview';
import { publisherApi, publisherError } from '../api/publisher';
import { ResourceThumbnail } from './ResourcePresentation';
import { Button, ConfirmationDialog } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';

type PreviewImage = { data: string; width: number; height: number };
type PreviewSelection = {
  kind: 'reference' | 'cover';
  trigger: HTMLButtonElement;
  catalog?: PreviewImage;
};

function TaskOriginalPreview({
  jobId,
  selection,
  close,
}: {
  jobId: string;
  selection: PreviewSelection;
  close: () => void;
}) {
  const [image, setImage] = useState<PreviewImage | null>(selection.catalog ?? null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (selection.catalog) return;
    let current = true;
    void publisherApi.previewOriginal(jobId, selection.kind).then(
      (result) => {
        if (!current) return;
        if (result) setImage(result);
        else setError('原图已不可用，请返回任务重新读取。');
      },
      (cause: unknown) => {
        if (current) setError(publisherError(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [jobId, selection]);
  const title = selection.kind === 'reference' ? '原片剧照' : '发布封面';
  return (
    <ConfirmationDialog
      title={title}
      icon={null}
      className="task-original-dialog"
      busy={false}
      cancel={close}
      cancelLabel="关闭"
      returnFocus={selection.trigger}
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : image ? (
        <figure>
          <img
            src={image.data}
            alt={title}
            width={image.width}
            height={image.height}
            crossOrigin={selection.catalog ? 'anonymous' : undefined}
            referrerPolicy="no-referrer"
            onError={() => setError('原图已不可用，请返回任务重新读取。')}
          />
          <figcaption translate="no">
            {image.width} × {image.height}
          </figcaption>
        </figure>
      ) : (
        <p className="task-original-status" role="status">
          <LoaderCircle size={15} className="ui-spin" aria-hidden="true" />
          正在读取原图…
        </p>
      )}
    </ConfirmationDialog>
  );
}

export function TaskComparison({
  job,
  youtube,
  coverActions,
  children,
}: {
  job: JobView;
  youtube: boolean;
  coverActions?: ReactNode;
  children?: ReactNode;
}) {
  const source = useJobPreview(
    job.id,
    job.reference_path || job.source_cover_path || '',
    'reference',
  );
  const cover = useJobPreview(job.id, job.cover_path);
  const [original, setOriginal] = useState<PreviewSelection | null>(null);
  const topicsHeading = useId();
  const sourceTitle = job.resource?.title || job.source_title || job.name;
  const sourceDescription =
    job.resource?.description || job.source_metadata?.description || job.facts;
  const active = classifyTaskBucket(job) === 'active';
  const generated = hasGeneratedAiCopy(job, youtube);
  const seconds = job.duration;

  return (
    <div className="task-compare-grid">
      <section className="task-source-card" aria-label="原片信息">
        <header className="task-compare-heading">
          <h2>原片信息</h2>
          <span>采集源对照</span>
        </header>
        <div className="task-compare-media">
          {source.image ? (
            <PrimitiveButton
              type="button"
              variant="ghost"
              size="none"
              className="task-compare-preview-trigger"
              aria-label="放大原片剧照"
              onClick={(event) => setOriginal({ kind: 'reference', trigger: event.currentTarget })}
            >
              <img src={source.image} width={960} height={540} alt="原片剧照" />
            </PrimitiveButton>
          ) : (
            <ResourceThumbnail
              url={job.resource?.thumbnail || job.source_metadata?.thumbnail || null}
              title="原片剧照"
              openPreview={(image, trigger) =>
                setOriginal({
                  kind: 'reference',
                  trigger,
                  catalog: {
                    data: image.currentSrc,
                    width: image.naturalWidth,
                    height: image.naturalHeight,
                  },
                })
              }
            />
          )}
          {seconds != null && seconds > 0 && Number.isFinite(seconds) && (
            <span className="task-thumb-duration">{formatTaskDuration(seconds)}</span>
          )}
        </div>
        <div className="task-source-text">
          <h3>原剧名</h3>
          <p>{sourceTitle}</p>
          <h3>原视频简介</h3>
          <p className="task-source-description" tabIndex={0}>
            {sourceDescription || '原片暂无文字简介'}
          </p>
        </div>
      </section>
      <section className="task-output-card" aria-label="AI 爆款成品">
        <header className="task-compare-heading">
          <h2>AI 爆款成品</h2>
          <span data-ready={generated || undefined} data-active={active || undefined}>
            {active ? '处理中' : generated ? '已生成' : '待一键生成'}
          </span>
        </header>
        <div className="task-compare-media">
          {cover.image ? (
            <PrimitiveButton
              type="button"
              variant="ghost"
              size="none"
              className="task-compare-preview-trigger"
              aria-label="放大发布封面"
              onClick={(event) => setOriginal({ kind: 'cover', trigger: event.currentTarget })}
            >
              <img src={cover.image} width={960} height={540} alt="发布封面预览" />
            </PrimitiveButton>
          ) : (
            <div className="task-compare-placeholder" data-active={active || undefined}>
              {cover.error ? (
                <Button variant="ghost" onClick={() => void cover.show('cover')}>
                  重试封面预览
                </Button>
              ) : (
                <div className="task-placeholder-inner">
                  <span className="task-placeholder-emblem" aria-hidden="true">
                    <Sparkles size={17} strokeWidth={1.75} />
                  </span>
                  <span className="task-placeholder-label">
                    {cover.loading
                      ? '正在读取封面…'
                      : active && job.stage === 'cover'
                        ? '正在合成 16:9 压字角标海报…'
                        : '待生成 16:9 海报'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
        {coverActions}
        {children ?? (
          <div className="task-source-text">
            <h3>发布标题</h3>
            <p>{(generated && job.title.trim()) || '待生成'}</p>
            <h3>视频简介</h3>
            <p className="task-source-description">{job.description || '待生成'}</p>
            <div className="quick-ai-slot" role="group" aria-labelledby={topicsHeading}>
              <div className="editor-label-row">
                <h3 id={topicsHeading}>发布话题标签</h3>
                <span className="hint">
                  {countPublicationHashtags(job.title, job.description, job.hashtags)} / 60
                </span>
              </div>
              <p className="task-output-hashtags" tabIndex={0}>
                {job.hashtags.length
                  ? job.hashtags.map((tag) => `#${tag}`).join(' ')
                  : '暂无单独设置的话题标签'}
              </p>
            </div>
          </div>
        )}
      </section>
      {original && (
        <TaskOriginalPreview jobId={job.id} selection={original} close={() => setOriginal(null)} />
      )}
    </div>
  );
}
