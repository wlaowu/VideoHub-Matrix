import { Link } from './shared';
import { ResourceFailureInfo } from './ResourceFailureInfo';
import { Card, Modal, StatusLabel, Tooltip } from '@videobuddy/platform-ui';
import { ResourceTheater } from './resource-library-api';
import { useContext, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCheck,
  Eye,
  Film,
  FolderCheck,
  Info,
  Pencil,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { Button } from './components/console-controls';
import { time } from './labels';
import type {
  ResourceChannel,
  ResourceVideo,
  ResourceRule,
} from '@videobuddy/business-contracts/resource-library-v1';
import {
  ResourceThumbnail,
  ResourcePublishedTime,
  ResourceState,
  ResourceChannelState,
  ResourcePublicationState,
  ResourceAutomaticPublication,
  candidatePublishBlockReason,
  resourceNumber,
  resourceDuration,
  resourceDate,
  resourceGenres,
} from './resource-library-presentation';

export function ResourceChannelGallery({
  items,
  actions,
}: {
  items: ResourceChannel[];
  actions: (item: ResourceChannel) => ReactNode;
}) {
  return (
    <div className="resource-channel-grid" role="list" aria-label="频道资源">
      {items.map((channel) => (
        <div key={channel.id} role="listitem" className="vb-tray">
          <Card
            title={
              <span className="resource-card-identity">
                <span aria-hidden="true">
                  <ResourceThumbnail src={channel.thumbnail} title={channel.title} channel />
                </span>
                <Tooltip content={channel.title}>
                  <span>{channel.title}</span>
                </Tooltip>
              </span>
            }
            titleAs="h3"
            density="compact"
            className="resource-channel-tile"
            actions={actions(channel)}
          >
            <div className="resource-channel-profile">
              <ResourceChannelState channel={channel} compact inline />
              {channel.failureStates?.[0] && (
                <ResourceFailureInfo failure={channel.failureStates[0]} compact />
              )}
            </div>
            <dl className="resource-channel-stat-grid">
              <div>
                <dt>
                  <Users size={12.5} aria-hidden="true" />
                  订阅人数
                </dt>
                <Tooltip content={channel.subscriberCount ?? '未公开'}>
                  <dd>{resourceNumber(channel.subscriberCount)}</dd>
                </Tooltip>
              </div>
              <div>
                <dt>
                  <Video size={12.5} aria-hidden="true" />
                  公开视频
                </dt>
                <dd>{resourceNumber(channel.videoCount)}</dd>
              </div>
              <div>
                <dt>
                  <FolderCheck size={12.5} aria-hidden="true" />
                  已收录
                </dt>
                <dd>{channel.collectedCount}</dd>
              </div>
              <div>
                <dt>
                  <Sparkles size={12.5} aria-hidden="true" />
                  客户端可见
                </dt>
                <dd>{channel.publishedCount}</dd>
              </div>
            </dl>
            <div className="resource-channel-timeline">
              <span>
                <span>采集</span>
                <Tooltip content={time(channel.fetchedAt)}>
                  <time dateTime={channel.fetchedAt ?? undefined}>
                    {resourceDate(channel.fetchedAt)}
                  </time>
                </Tooltip>
              </span>
              <span>
                <span>同步</span>
                {channel.lastScanAt ? (
                  <Tooltip content={time(channel.lastScanAt)}>
                    <time dateTime={channel.lastScanAt}>{resourceDate(channel.lastScanAt)}</time>
                  </Tooltip>
                ) : (
                  <span>待首次同步</span>
                )}
              </span>
            </div>
            <div className="resource-tile-footer">
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="resource-tile-source-btn"
                title="在 YouTube 查看频道"
              >
                <Link
                  href={channel.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={'在 YouTube 查看 ' + channel.title}
                >
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </Button>
              <div className="resource-actions ml-auto">
                <Button asChild variant="secondary" size="sm">
                  <Link
                    href={'/admin/resource-library/channels?ui.channel=' + channel.id}
                    aria-label={'查看 ' + channel.title + ' 的资源'}
                  >
                    查看资源
                    <ArrowRight size={13.5} aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </div>
          </Card>
        </div>
      ))}
    </div>
  );
}

export function ResourceVideoGallery({
  items,
  selection,
  onEdit,
  canEdit,
  onView,
  showPublication = false,
  selectedIds = [],
  additionalInfo,
  actions,
  onPublish,
  compact = false,
  serverNowMs = Date.now(),
}: {
  items: ResourceVideo[];
  selection?: (item: ResourceVideo) => ReactNode;
  onEdit?: (item: ResourceVideo) => void;
  canEdit: boolean;
  onView?: (item: ResourceVideo) => void;
  showPublication?: boolean;
  selectedIds?: readonly string[];
  additionalInfo?: (item: ResourceVideo) => ReactNode;
  actions?: (item: ResourceVideo) => ReactNode;
  onPublish?: (item: ResourceVideo) => void;
  compact?: boolean;
  serverNowMs?: number;
}) {
  const theater = useContext(ResourceTheater);
  const [matchModalVideo, setMatchModalVideo] = useState<ResourceVideo | null>(null);

  return (
    <>
      <div className="resource-video-grid" role="list" aria-label="视频资源">
        {items.map((video) => {
          const matchSummary = video.matches.map((match) => match.terms.join(' + ')).join(' / ');
          const publish =
            video.state === 'rejected' || video.state === 'unpublished' ? onPublish : undefined;
          const publishBlock = candidatePublishBlockReason(video, serverNowMs);
          return (
            <div key={video.id} role="listitem" className="vb-tray">
              <Card
                className="resource-media-tile"
                density="compact"
                flush
                selected={selectedIds.includes(video.id)}
              >
                <div className="resource-media-cover">
                  <Link
                    href={video.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={'在 YouTube 查看 ' + video.title}
                  >
                    <ResourceThumbnail src={video.thumbnail} title={video.title} />
                  </Link>
                  <span className="resource-media-genre-pill">{resourceGenres[video.genre]}</span>
                  {selection && <div className="resource-media-selection">{selection(video)}</div>}
                  <span className="resource-media-duration" translate="no">
                    {resourceDuration(video.durationSeconds)}
                  </span>
                </div>

                <div className="resource-media-body">
                  <h3 className="resource-media-heading">
                    {onView ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="none"
                        className="resource-media-heading-btn h-auto min-h-0 whitespace-normal"
                        onClick={() => onView(video)}
                      >
                        {video.curatedTitle || video.title}
                      </Button>
                    ) : (
                      video.curatedTitle || video.title
                    )}
                  </h3>

                  <div className="resource-media-source">
                    <Tooltip content={video.channelTitle} overflowOnly>
                      <p className="resource-media-channel">{video.channelTitle}</p>
                    </Tooltip>
                    <span>
                      <Eye size={12.5} aria-hidden="true" />
                      {resourceNumber(video.viewCount)}
                    </span>
                  </div>

                  <div className="resource-media-meta-box">
                    <div className="resource-media-meta-top">
                      {showPublication ? (
                        <ResourcePublicationState video={video} compact />
                      ) : (
                        <>
                          <ResourceState value={video.state} compact inline />
                          {video.sourceHold && (
                            <span>
                              {video.sourceHold === 'review' ? '来源待核验' : '来源已隔离'}
                            </span>
                          )}
                          {!video.available && <span className="resource-muted">来源不可访问</span>}
                          {video.available && publishBlock === 'video_expired' && (
                            <span className="resource-muted">已超过服务端可见期</span>
                          )}
                        </>
                      )}
                      <ResourceAutomaticPublication video={video} theater={theater} />
                    </div>

                    <dl
                      className={
                        compact
                          ? 'resource-video-times resource-video-times-compact'
                          : 'resource-video-times'
                      }
                    >
                      <div>
                        <dt>发布</dt>
                        <dd>
                          <ResourcePublishedTime value={video.publishedAt} />
                        </dd>
                      </div>
                      <div className={compact ? 'resource-collected-time' : undefined}>
                        <dt>入库</dt>
                        <dd>
                          <Tooltip content={compact ? undefined : time(video.collectedAt)}>
                            <time dateTime={video.collectedAt ?? undefined}>
                              {video.collectedAt ? resourceDate(video.collectedAt) : '未记录'}
                            </time>
                          </Tooltip>
                        </dd>
                      </div>
                    </dl>

                    {!compact && !matchSummary && (
                      <span className="resource-muted">无规则命中记录</span>
                    )}
                    {!compact && matchSummary && (
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        className="resource-match-pill"
                        onClick={() => setMatchModalVideo(video)}
                        aria-label={`查看《${video.curatedTitle || video.title}》筛选命中说明`}
                      >
                        <CheckCheck size={13} aria-hidden="true" />
                        <span>命中：{matchSummary}</span>
                        <small>详情</small>
                      </Button>
                    )}
                  </div>

                  {additionalInfo?.(video)}
                </div>

                <div className="resource-tile-footer">
                  <div className="resource-tile-footer-left">
                    <Button
                      asChild
                      variant="ghost"
                      size="sm"
                      className="resource-tile-source-btn"
                      title="在 YouTube 查看来源"
                    >
                      <Link
                        href={video.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={'查看来源：' + video.title}
                      >
                        <ArrowUpRight size={13.5} aria-hidden="true" />
                      </Link>
                    </Button>
                    {publish && onEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="resource-tile-source-btn"
                        disabled={!canEdit}
                        title="整理资料"
                        aria-label="整理资料"
                        onClick={() => onEdit(video)}
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </Button>
                    )}
                    {actions?.(video)}
                  </div>
                  <div className="resource-actions ml-auto">
                    {onView && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="resource-tile-compact-btn"
                        onClick={() => onView(video)}
                        aria-label="查看详情"
                      >
                        详情
                      </Button>
                    )}
                    {publish ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="resource-tile-compact-btn"
                        disabled={!canEdit || Boolean(publishBlock)}
                        title={
                          publishBlock === 'source_restricted'
                            ? '该片源已隔离，请核对厂商和来源。'
                            : publishBlock === 'source_unavailable'
                              ? '来源不可访问，无法发布'
                              : publishBlock === 'video_expired'
                                ? '已超过服务端可见期，无法发布'
                                : undefined
                        }
                        onClick={() => publish(video)}
                      >
                        {video.state === 'unpublished' ? '重新发布' : '纠正并发布'}
                      </Button>
                    ) : (
                      !showPublication &&
                      onEdit && (
                        <Button
                          size="sm"
                          className="resource-tile-compact-btn"
                          disabled={!canEdit}
                          onClick={() => onEdit(video)}
                        >
                          整理资料
                        </Button>
                      )
                    )}
                  </div>
                </div>
              </Card>
            </div>
          );
        })}
      </div>

      {matchModalVideo && (
        <Modal
          title="筛选规则命中明细"
          description={matchModalVideo.curatedTitle || matchModalVideo.title}
          onClose={() => setMatchModalVideo(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-cards resource-spec-cards-single">
              {matchModalVideo.matches.map((match, idx) => (
                <div key={match.ruleId + '-' + idx}>
                  <div className="resource-match-modal-head">
                    <strong>{match.ruleName}</strong>
                    <StatusLabel size="compact" tone="success">
                      {resourceGenres[match.genre]}
                    </StatusLabel>
                  </div>
                  <div className="resource-rule-groups">
                    <div>
                      <small className="resource-rule-group-label">命中词</small>
                      {match.terms.map((term, i) => (
                        <span key={term + '-' + i}>
                          {i > 0 && <small aria-hidden="true">+&nbsp;</small>}
                          {term}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="primary" onClick={() => setMatchModalVideo(null)}>
              关闭
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function ResourceRuleCards({
  rules,
  canEdit,
  onEdit,
  onDelete,
}: {
  rules: ResourceRule[];
  canEdit: boolean;
  onEdit: (rule: ResourceRule) => void;
  onDelete: (rule: ResourceRule) => void;
}) {
  const [inspectingRule, setInspectingRule] = useState<ResourceRule | null>(null);

  return (
    <>
      <div className="resource-rule-grid">
        {rules.map((rule) => {
          const Icon =
            rule.genre === 'ai_animation' ? BookOpen : rule.genre === 'animation' ? Video : Film;
          return (
            <div key={rule.id} className="vb-tray">
              <Card
                title={
                  <span className="resource-rule-heading-title">
                    <span className="resource-rule-icon" aria-hidden="true">
                      <Icon size={15} />
                    </span>
                    <span>{rule.name}</span>
                  </span>
                }
                titleAs="h3"
                className="resource-rule-tile"
                density="compact"
                actions={
                  <StatusLabel size="compact" tone={rule.enabled ? 'success' : 'neutral'}>
                    {rule.enabled ? '已启用' : '已暂停'}
                  </StatusLabel>
                }
              >
                <div className="resource-rule-meta">
                  <strong>{resourceGenres[rule.genre]}</strong>
                  <span aria-hidden="true">·</span>
                  <span>{rule.field === 'title' ? '仅匹配标题' : '匹配标题与简介'}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="resource-spec-trigger ml-auto"
                    onClick={() => setInspectingRule(rule)}
                  >
                    <Info size={13} aria-hidden="true" />
                    完整条件
                  </Button>
                </div>

                <div className="resource-rule-body">
                  <div className="resource-rule-groups" aria-label={rule.name + '命中词组'}>
                    {rule.include.slice(0, 3).map((group, index) => (
                      <div key={index} aria-label={'第 ' + (index + 1) + ' 组，同时满足'}>
                        <small className="resource-rule-group-label">{index ? '或' : '匹配'}</small>
                        {group.map((term, i) => (
                          <span key={term + '-' + i}>
                            {i > 0 && <small aria-hidden="true">+&nbsp;</small>}
                            {term}
                          </span>
                        ))}
                      </div>
                    ))}
                    {rule.include.length > 3 && (
                      <small className="resource-rule-more">
                        另有 {rule.include.length - 3} 组关键词
                      </small>
                    )}
                  </div>
                </div>

                <div className="resource-rule-limits">
                  <span>
                    {rule.include.length} 组词 · {rule.exclude.length} 排除词
                  </span>
                  <span>
                    {rule.minDuration === null && rule.maxDuration === null
                      ? '时长不限'
                      : `${rule.minDuration ?? 0}–${rule.maxDuration ?? '不限'} 秒`}
                  </span>
                  <span>
                    {rule.minViews === null
                      ? '播放量不限'
                      : '播放量 ≥ ' + resourceNumber(rule.minViews)}
                  </span>
                </div>

                <div className="resource-tile-footer">
                  <span className="resource-muted">仅影响后续采集</span>
                  <div className="resource-actions ml-auto">
                    <Button
                      size="sm"
                      variant="danger"
                      className="resource-video-delete-btn"
                      disabled={!canEdit}
                      onClick={() => onDelete(rule)}
                    >
                      删除规则
                    </Button>
                    <Button size="sm" disabled={!canEdit} onClick={() => onEdit(rule)}>
                      编辑规则
                    </Button>
                  </div>
                </div>
              </Card>
            </div>
          );
        })}
      </div>

      {inspectingRule && (
        <Modal
          title={'完整匹配条件 · ' + inspectingRule.name}
          description={`${resourceGenres[inspectingRule.genre]} · ${inspectingRule.field === 'title' ? '仅匹配视频标题' : '匹配视频标题与简介'} · 排除词仅匹配标题`}
          wide
          onClose={() => setInspectingRule(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-callout">
              <strong>
                命中关键词组（共 {inspectingRule.include.length} 组，满足任一组即命中）
              </strong>
              <div className="resource-rule-groups resource-rule-all-groups">
                {inspectingRule.include.map((group, index) => (
                  <div key={index}>
                    <small className="resource-rule-group-label">{index ? '或' : '匹配'}</small>
                    {group.map((term, i) => (
                      <span key={term + '-' + i}>
                        {i > 0 && <small aria-hidden="true">+&nbsp;</small>}
                        {term}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="resource-spec-cards">
              <div>
                <strong>标题排除词（{inspectingRule.exclude.length} 个）</strong>
                <div className="resource-rule-excludes">
                  {inspectingRule.exclude.length ? (
                    inspectingRule.exclude.map((term, index) => (
                      <span key={term + '-' + index}>{term}</span>
                    ))
                  ) : (
                    <span>未设置排除词</span>
                  )}
                </div>
              </div>
              <div>
                <strong>时长与播放量门槛</strong>
                <p>
                  时长：
                  {inspectingRule.minDuration === null && inspectingRule.maxDuration === null
                    ? '不限时长'
                    : `${inspectingRule.minDuration ?? 0} 秒 ～ ${inspectingRule.maxDuration ?? '不限'} 秒`}
                  <br />
                  播放量：
                  {inspectingRule.minViews === null
                    ? '不限播放量'
                    : '累计播放量 ≥ ' + resourceNumber(inspectingRule.minViews)}
                </p>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            {canEdit && (
              <Button
                onClick={() => {
                  const target = inspectingRule;
                  setInspectingRule(null);
                  onEdit(target);
                }}
              >
                编辑此规则
              </Button>
            )}
            <Button variant="primary" onClick={() => setInspectingRule(null)}>
              关闭
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
