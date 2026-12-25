import { useEffect, useId, useRef, useState } from 'react';
import {
  youtubeAccess,
  youtubeAccountError,
  type ChannelReferenceQuery,
  type ChannelReferencesPage,
} from '../api/youtubeAccess';
import { useTransientMessage } from '../hooks/useTransientMessage';
import { Button, Notice, Pagination, SelectControl } from './ui';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/primitives/dialog';

const genres = { live_action: '短剧', ai_animation: 'AI 真人剧', animation: '动漫' };
const isGenre = (value: string): value is keyof typeof genres => Object.hasOwn(genres, value);
const number = new Intl.NumberFormat('zh-CN');

export function ChannelReferencesDialog({
  theater: initialTheater,
  close,
  trigger,
}: {
  theater: ChannelReferenceQuery['theater'];
  close: () => void;
  trigger: HTMLButtonElement | null;
}) {
  const [query, setQuery] = useState<ChannelReferenceQuery>({ theater: initialTheater, page: 1 });
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<
    | { query: ChannelReferenceQuery; page: ChannelReferencesPage }
    | { query: ChannelReferenceQuery; error: string }
    | null
  >(null);
  const [message, setMessage] = useTransientMessage();
  const list = useRef<HTMLDivElement>(null);
  const genreId = useId();
  useEffect(() => {
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      void youtubeAccess.channelReferences(query).then(
        (page) => {
          if (!live) return;
          const last = Math.max(1, Math.ceil(page.total / page.page_size));
          if (page.page > last) {
            setQuery((current) => (current === query ? { ...query, page: last } : current));
            return;
          }
          setResult({ query, page });
        },
        (cause: unknown) => {
          if (live)
            setResult({ query, error: youtubeAccountError(cause, '暂时无法读取频道参考。') });
        },
      );
    });
    return () => {
      live = false;
    };
  }, [query, attempt]);

  const current = result?.query === query ? result : null;
  const page = current && 'page' in current ? current.page : null;
  function change(next: ChannelReferenceQuery) {
    setQuery(next);
    setMessage('');
    list.current?.scrollTo(0, 0);
  }
  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(`已复制${label}`);
    } catch {
      setMessage('无法访问剪贴板，请手动选中文字复制。');
    }
  }

  return (
    <Dialog
      open
      modal
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="channel-reference-dialog"
        showCloseButton
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>频道参考</DialogTitle>
        </DialogHeader>
        <div className="channel-reference-filters">
          <div className="channel-reference-theaters" role="group" aria-label="剧场">
            {(['zh', 'en'] as const).map((theater) => (
              <Button
                key={theater}
                variant="ghost"
                aria-pressed={query.theater === theater}
                onClick={() => {
                  if (theater !== query.theater) change({ ...query, theater, page: 1 });
                }}
              >
                {theater === 'zh' ? '中文剧场' : '英文剧场'}
              </Button>
            ))}
          </div>
          <div className="channel-reference-genre">
            <label htmlFor={genreId}>赛道</label>
            <SelectControl
              id={genreId}
              value={query.genre ?? ''}
              onValueChange={(value) =>
                change({ ...query, genre: isGenre(value) ? value : undefined, page: 1 })
              }
            >
              <option value="">全部赛道</option>
              {Object.entries(genres).map(([genre, label]) => (
                <option key={genre} value={genre}>
                  {label}
                </option>
              ))}
            </SelectControl>
          </div>
        </div>
        <div ref={list} className="channel-reference-list" aria-busy={!current}>
          {!current && <Notice>正在读取频道参考…</Notice>}
          {current && 'error' in current && (
            <Notice tone="error">
              {current.error}{' '}
              <Button
                onClick={() => {
                  setResult(null);
                  retry((version) => version + 1);
                }}
              >
                重试
              </Button>
            </Notice>
          )}
          {page?.items.length === 0 && <Notice>当前筛选下暂无频道参考。</Notice>}
          {page?.items.map((item) => (
            <article className="vb-tray channel-reference-item" key={item.channel_id}>
              <header>
                <div>
                  <h3>{item.title}</h3>
                  <div className="channel-reference-meta">
                    {item.genre && <span>{genres[item.genre]}</span>}
                    {item.subscriber_count !== null && (
                      <span>
                        粉丝{' '}
                        <span translate="no">{number.format(BigInt(item.subscriber_count))}</span>
                      </span>
                    )}
                  </div>
                </div>
                <div className="channel-reference-copy">
                  <Button variant="ghost" onClick={() => void copy(item.title, '名称')}>
                    复制名称
                  </Button>
                  <Button variant="ghost" onClick={() => void copy(item.description, '简介')}>
                    复制简介
                  </Button>
                </div>
              </header>
              <p>{item.description}</p>
            </article>
          ))}
        </div>
        <p className="channel-reference-feedback" role="status" aria-live="polite">
          {message}
        </p>
        {page && page.total > page.page_size && (
          <Pagination
            label="频道参考"
            page={page.page}
            pageSize={page.page_size}
            total={page.total}
            itemCount={page.items.length}
            onChange={(page) => change({ ...query, page })}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
