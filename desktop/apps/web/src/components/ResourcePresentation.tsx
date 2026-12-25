import { useCallback, useEffect, useState } from 'react';
import { ImageOff, LoaderCircle, RefreshCw } from 'lucide-react';
import type { ResourceVideo } from '../../../../contracts/resource-library';
import { Button, IconButton } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';

export const resourceGenres = {
  live_action: '真人短剧',
  animation: '漫剧 / 动画',
  ai_animation: 'AI漫剧',
};
export const resourceTitle = (video: Pick<ResourceVideo, 'curatedTitle' | 'title'>) =>
  video.curatedTitle?.trim() || video.title;
export const resourceDate = (value: string | null, full = false) =>
  value
    ? new Date(value).toLocaleString(
        'zh-CN',
        full
          ? {
              dateStyle: 'medium',
              timeStyle: 'medium',
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            }
          : { year: 'numeric', month: '2-digit', day: '2-digit' },
      )
    : '未记录';
export const resourceCount = (value: string | null) =>
  value === null ? '未知' : BigInt(value).toLocaleString('zh-CN');
export function ResourceTimestamp({
  value,
  compact = false,
}: {
  value: string | null;
  compact?: boolean;
}) {
  if (!value) return <span>未记录</span>;
  const date = new Date(value);
  return (
    <time dateTime={value} className="resource-timestamp" translate="no">
      <span>
        {date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })}
      </span>
      {!compact && (
        <>
          {' '}
          <span>
            {date.toLocaleTimeString('zh-CN', {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </span>
        </>
      )}
    </time>
  );
}
export function resourceDuration(value: number | null) {
  if (value === null) return '时长未知';
  const h = Math.floor(value / 3600),
    m = Math.floor((value % 3600) / 60),
    s = value % 60;
  return [...(h ? [h] : []), h ? String(m).padStart(2, '0') : m, String(s).padStart(2, '0')].join(
    ':',
  );
}
export function ResourceThumbnail({
  url,
  title,
  avatar = false,
  retryVersion = 0,
  fallbacks = [],
  openPreview,
}: {
  url: string | null;
  title: string;
  avatar?: boolean;
  retryVersion?: number;
  fallbacks?: readonly (string | null | undefined)[];
  openPreview?: (image: HTMLImageElement, trigger: HTMLButtonElement) => void;
}) {
  return (
    <div className={avatar ? 'resource-avatar' : 'resource-thumbnail'}>
      {url ? (
        <ResourceImage
          key={`${url}:${fallbacks.join('|')}:${retryVersion}`}
          url={url}
          fallbacks={fallbacks}
          title={title}
          avatar={avatar}
          openPreview={openPreview}
        />
      ) : (
        <span className="resource-image-fallback">
          <ImageOff size={24} aria-hidden="true" />
          <span>{avatar ? '暂无头像' : '暂无封面'}</span>
        </span>
      )}
    </div>
  );
}

function ResourceImage({
  url,
  fallbacks,
  title,
  avatar,
  openPreview,
}: {
  url: string;
  fallbacks: readonly (string | null | undefined)[];
  title: string;
  avatar: boolean;
  openPreview?: (image: HTMLImageElement, trigger: HTMLButtonElement) => void;
}) {
  const sources = [...new Set([url, ...fallbacks].filter((value): value is string => !!value))];
  const [sourceIndex, setSourceIndex] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [cycle, setCycle] = useState(0);
  const retry = useCallback(() => {
    setCycle((value) => value + 1);
    setAttempt(0);
    setSourceIndex(0);
    setStatus('loading');
  }, []);
  useEffect(() => {
    if (status !== 'failed' || attempt >= 2) return;
    // A short network interruption must not permanently replace a valid cover with an empty state.
    const timer = window.setTimeout(
      () => {
        setAttempt((value) => value + 1);
        setStatus('loading');
      },
      attempt === 0 ? 1000 : 3000,
    );
    return () => window.clearTimeout(timer);
  }, [status, attempt]);
  useEffect(() => {
    if (status !== 'failed') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [status, retry]);
  const failed = status === 'failed' && attempt >= 2;
  const label = avatar ? '头像' : '封面';
  const image = (
    <img
      key={`${cycle}:${attempt}`}
      src={sources[sourceIndex]}
      alt={title}
      width={avatar ? 48 : 320}
      height={avatar ? 48 : 180}
      loading="lazy"
      decoding="async"
      crossOrigin="anonymous"
      referrerPolicy="no-referrer"
      className={status === 'loading' ? 'resource-image-pending' : undefined}
      onLoad={() => setStatus('loaded')}
      onError={() => {
        if (sourceIndex + 1 < sources.length) setSourceIndex((index) => index + 1);
        else setStatus('failed');
      }}
    />
  );
  return (
    <>
      {status === 'loaded' && openPreview ? (
        <PrimitiveButton
          type="button"
          variant="ghost"
          size="none"
          className="task-compare-preview-trigger"
          aria-label={`放大${title}`}
          onClick={(event) => {
            const image = event.currentTarget.querySelector('img');
            if (image?.naturalWidth) openPreview(image, event.currentTarget);
          }}
        >
          {image}
        </PrimitiveButton>
      ) : status !== 'failed' ? (
        image
      ) : null}
      {status !== 'loaded' && (
        <span className="resource-image-fallback">
          {failed ? (
            <ImageOff size={24} aria-hidden="true" />
          ) : (
            <LoaderCircle size={20} className="ui-spin" aria-hidden="true" />
          )}
          <span>{failed ? `${label}加载失败` : `正在加载${label}…`}</span>
          {failed &&
            (avatar ? (
              <IconButton label="重新加载头像" variant="ghost" onClick={retry}>
                <RefreshCw size={16} aria-hidden="true" />
              </IconButton>
            ) : (
              <Button
                variant="ghost"
                className="resource-image-retry"
                aria-label="重新加载封面"
                onClick={retry}
              >
                <RefreshCw size={13} aria-hidden="true" />
                重新加载
              </Button>
            ))}
        </span>
      )}
    </>
  );
}
