import { useRef, useState } from 'react';
import { Pagination } from '@videobuddy/platform-ui/components/ui/Pagination';
import { BookOpen, Compass, Copy, FileText, RefreshCw, Tv, Users } from 'lucide-react';
import { useQuery } from './member-api';
import { Badge, Button, Card, Data, PageHeader, SearchForm, Segmented, Select } from './shared';
import './channel-references.css';

const categories = { live_action: '短剧', ai_animation: 'AI 真人剧', animation: '动漫' };
const theaters = [
  { value: 'zh', label: '中文剧场' },
  { value: 'en', label: '英文剧场' },
] as const;

type Theater = (typeof theaters)[number]['value'];
type Channel = {
  channel_id: string;
  title: string;
  description: string;
  genre: keyof typeof categories | null;
  subscriber_count: string | null;
};
type ChannelPage = {
  items: Channel[];
  total: number;
  page: number;
  page_size: number;
};

function formatCompactSubscribers(values: (string | null)[]): string {
  let max = 0n;
  for (const raw of values) {
    if (!raw) continue;
    try {
      const parsed = BigInt(raw);
      if (parsed > max) max = parsed;
    } catch {
      // ignore malformed count
    }
  }
  if (max === 0n) return '—';
  if (max >= 100_000_000n) {
    return `${(Number(max / 1_000_000n) / 100).toFixed(1)}亿`;
  }
  if (max >= 10_000n) {
    const wan = Number(max / 1000n) / 10;
    return `${wan >= 100 ? Math.round(wan).toLocaleString('en-US') : wan.toFixed(1)}万`;
  }
  return max.toLocaleString('en-US');
}

function channelInitial(title: string): string {
  const first = Array.from(title.trim())[0];
  return first ? first.toUpperCase() : '#';
}

function ChannelRow({ channel }: { channel: Channel }) {
  const [feedback, setFeedback] = useState('');
  async function copy(field: 'title' | 'description') {
    setFeedback('');
    try {
      await navigator.clipboard.writeText(channel[field]);
      setFeedback(field === 'title' ? '频道名称已复制' : '频道简介已复制');
    } catch {
      setFeedback('复制失败，请手动选中文本复制。');
    }
  }
  return (
    <li className="reference-item">
      <span className="reference-avatar" data-genre={channel.genre ?? 'default'} aria-hidden="true">
        {channelInitial(channel.title)}
      </span>
      <div className="reference-item-main">
        <div className="reference-item-top">
          <div className="reference-list-heading">
            <h2>{channel.title}</h2>
            {channel.genre && <Badge>{categories[channel.genre]}</Badge>}
            {channel.subscriber_count && (
              <span className="reference-count reference-subscribers">
                <Users size={12} aria-hidden="true" />
                {BigInt(channel.subscriber_count).toLocaleString('zh-CN')} 粉丝
              </span>
            )}
          </div>
          <div className="reference-copy">
            <span className="reference-feedback" role="status">
              {feedback}
            </span>
            <div className="reference-copy-actions">
              <Button
                variant="secondary"
                size="sm"
                className="reference-copy-btn"
                onClick={() => void copy('title')}
              >
                <Copy size={12.5} aria-hidden="true" />
                复制名称
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="reference-copy-btn"
                onClick={() => void copy('description')}
              >
                <FileText size={12.5} aria-hidden="true" />
                复制简介
              </Button>
            </div>
          </div>
        </div>
        <p className="reference-description">{channel.description}</p>
      </div>
    </li>
  );
}

export default function ChannelReferencesPage() {
  const [theater, setTheater] = useState<Theater>('zh');
  const [genre, setGenre] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const listStart = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams({ theater, page: String(page) });
  if (genre) params.set('genre', genre);
  if (keyword) params.set('q', keyword);
  const query = useQuery<ChannelPage>(`/channel-references?${params}`, version);
  const snapshot = query.data;
  const totalPages = snapshot ? Math.max(1, Math.ceil(snapshot.total / snapshot.page_size)) : 1;
  const peakSubscribers = snapshot
    ? formatCompactSubscribers(snapshot.items.map((item) => item.subscriber_count))
    : '—';

  return (
    <section className="channel-reference-page">
      <PageHeader
        title="频道参考库"
        description="按剧场与赛道查找频道名称和原始简介。"
        actions={
          <>
            <Segmented
              label="剧场"
              className="resource-theater-switch"
              value={theater}
              options={theaters}
              onChange={(value) => {
                setTheater(value);
                setPage(1);
              }}
            />
            <Button onClick={() => setVersion((current) => current + 1)} busy={query.loading}>
              <RefreshCw size={14.5} aria-hidden="true" />
              刷新
            </Button>
          </>
        }
      />

      {snapshot && (
        <div className="story-bento-strip" role="region" aria-label="频道参考概览">
          <div className="story-bento-card">
            <span className="story-bento-icon" data-tone="emerald" aria-hidden="true">
              <BookOpen size={16.5} strokeWidth={1.8} />
            </span>
            <div className="story-bento-body">
              <span className="story-bento-label">匹配参考频道</span>
              <div className="story-bento-foot">
                <strong className="story-bento-value" translate="no">
                  <span>{snapshot.total.toLocaleString('en-US')}</span>
                  <span className="story-bento-unit">个</span>
                </strong>
                <span className="story-bento-sub">
                  {theater === 'zh' ? '中文剧场样本库' : '英文剧场样本库'}
                </span>
              </div>
            </div>
          </div>
          <div className="story-bento-card">
            <span className="story-bento-icon" data-tone="teal" aria-hidden="true">
              <Tv size={16.5} strokeWidth={1.8} />
            </span>
            <div className="story-bento-body">
              <span className="story-bento-label">本页呈现条目</span>
              <div className="story-bento-foot">
                <strong className="story-bento-value" translate="no">
                  <span>{snapshot.items.length}</span>
                  <span className="story-bento-unit">条</span>
                </strong>
                <span className="story-bento-sub">
                  {genre
                    ? `赛道：${categories[genre as keyof typeof categories]}`
                    : '全赛道原始简介'}
                </span>
              </div>
            </div>
          </div>
          <div className="story-bento-card">
            <span className="story-bento-icon" data-tone="indigo" aria-hidden="true">
              <Users size={16.5} strokeWidth={1.8} />
            </span>
            <div className="story-bento-body">
              <span className="story-bento-label">本页头部粉丝量</span>
              <div className="story-bento-foot">
                <strong className="story-bento-value" translate="no">
                  <span>{peakSubscribers}</span>
                </strong>
                <span className="story-bento-sub">对标频道订阅规模</span>
              </div>
            </div>
          </div>
          <div className="story-bento-card">
            <span className="story-bento-icon" data-tone="slate" aria-hidden="true">
              <Compass size={16.5} strokeWidth={1.8} />
            </span>
            <div className="story-bento-body">
              <span className="story-bento-label">目录分页进度</span>
              <div className="story-bento-foot">
                <strong className="story-bento-value" translate="no">
                  <span>{snapshot.page}</span>
                  <span className="story-bento-fraction"> / {totalPages}</span>
                </strong>
                <span className="story-bento-sub">每页 {snapshot.page_size} 个频道</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="vb-tray">
        <Card flush className="reference-collection-card">
          <div className="reference-filters">
            <div className="reference-filters-controls">
              <SearchForm
                value={keyword}
                placeholder="搜索频道名称或原始简介…"
                onSearch={(value) => {
                  setKeyword(value);
                  setPage(1);
                }}
              />
              <div className="reference-genre-select">
                <Select
                  label="赛道"
                  value={genre}
                  onValueChange={(value) => {
                    setGenre(value);
                    setPage(1);
                  }}
                >
                  <option value="">全部赛道</option>
                  {Object.entries(categories).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              {(genre || keyword) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="reference-reset-btn"
                  onClick={() => {
                    setGenre('');
                    setKeyword('');
                    setPage(1);
                  }}
                >
                  重置筛选
                </Button>
              )}
            </div>
            <span className="reference-toolbar-note">
              {theater === 'zh' ? '中文剧场' : '英文剧场'} · 支持一键复制纯文本名称与原始简介
            </span>
          </div>
          <Data query={query} onRetry={() => setVersion((current) => current + 1)}>
            {(data) => {
              const multiplePages = data.page > 1 || data.total > data.page_size;
              const pagination = {
                page: data.page,
                pageSize: data.page_size,
                total: data.total,
                unit: '个频道',
              };
              return (
                <>
                  <div className="reference-list-start" ref={listStart}>
                    {multiplePages ? (
                      <Pagination {...pagination} label="频道列表顶部" onChange={setPage} />
                    ) : (
                      <span className="reference-metadata reference-count">
                        共 {data.total} 个频道
                      </span>
                    )}
                  </div>
                  {data.items.length ? (
                    <ul className="reference-list" aria-label="频道参考列表">
                      {data.items.map((channel) => (
                        <ChannelRow key={channel.channel_id} channel={channel} />
                      ))}
                    </ul>
                  ) : (
                    <div className="reference-empty">暂无符合条件的频道。</div>
                  )}
                  {multiplePages && (
                    <div className="reference-list-footer">
                      <Pagination
                        {...pagination}
                        label="频道列表底部"
                        onChange={(value) => {
                          listStart.current?.scrollIntoView({ block: 'start' });
                          setPage(value);
                        }}
                      />
                    </div>
                  )}
                </>
              );
            }}
          </Data>
        </Card>
      </div>
    </section>
  );
}
