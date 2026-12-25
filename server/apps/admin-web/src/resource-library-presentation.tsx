import { Link } from './shared';
import { Tooltip } from '@videobuddy/platform-ui';
import { time } from './labels';
import { useState } from 'react';
import { StatusLabel } from '@videobuddy/platform-ui';
import { Clapperboard, Users } from 'lucide-react';
import type {
  ResourceVideo,
  Theater,
  ResourceChannel,
} from '@videobuddy/business-contracts/resource-library-v1';

export const resourceGenres = {
  live_action: '真人短剧',
  animation: '动漫',
  ai_animation: 'AI 真人剧',
};
export const reviewCriteria = {
  zh: '视频标题须命中至少一条分类规则',
  en: '须符合英文剧集要求并命中分类规则。若仅简介命中规则，须有英语音轨或文字证据且语言一致',
} satisfies Record<Theater, string>;

export const resourceStates: Record<string, string> = {
  candidate: '历史候选',
  published: '已发布',
  rejected: '未通过',
  unpublished: '已下架',
  active: '已启用',
  paused: '已暂停',
  hidden: '已隐藏',
  queued: '排队中',
  running: '执行中',
  waiting_quota: '等待配额',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
export const resourceKinds: Record<string, string> = {
  search: '关键词搜索',
  import: '链接导入',
  sync: '频道同步',
  refresh: '资料刷新',
  discovery: '自动发现',
  test: '连接测试',
};
export const resourceErrors: Record<string, string> = {
  INVALID_INPUT: '输入参数格式或数值范围无效，请检查后重试。',
  RESOURCE_INPUT_INVALID: '资源查询或操作参数无效，请检查筛选条件。',
  RESOURCE_LINK_INVALID: '请输入有效的 YouTube 频道、视频或 @handle 链接。',
  REVISION_CONFLICT: '配置或资源已被其他操作更新，请刷新并核对最新状态后重试。',
  REQUEST_ID_CONFLICT: '请求标识冲突，请重新提交操作。',
  RESOURCE_RESERVE_INVALID: '发现预留搜索次数不能超过每日搜索预算。',
  RESOURCE_UNAVAILABLE: '所选视频包含来源不可访问或不在可见期内的项目，请刷新后重新选择。',
  RESOURCE_SOURCE_UNCONFIRMED: '尚未确认原片公开且符合收录条件，请重新核验视频资料后再发布。',
  RESOURCE_DURATION_TOO_SHORT: '视频必须超过 40 分钟。其他符合条件的链接继续处理。',
  RESOURCE_DURATION_UNKNOWN: '暂未取得视频时长，24 小时后可重新核验。',
  RESOURCE_LIVE_UNSUPPORTED: '直播中或预约直播的视频暂不收录。',
  RESOURCE_SHORTS_UNSUPPORTED: '资源库不收录 YouTube Shorts。',
  RESOURCE_RULE_DURATION_RANGE: '最长时长必须超过 40 分钟，或留空。',
  DUPLICATE_VIDEO: '同一批次不能包含重复的视频。',
  DUPLICATE_RULE: '筛选规则标识不能重复。',
  RESOURCE_VAULT_UNAVAILABLE: '平台加密主密钥未就绪，暂不能保存或使用 API 凭据。',
  RESOURCE_DISABLED: '当前剧场尚未启用采集，请先在规则与设置中开启资源库开关。',
  RESOURCE_CHANNEL_NOT_EMPTY: '该频道下仍有已收录视频，请先清理视频后再删除频道。',
  RESOURCE_JOB_BUSY: '该任务正在排队或执行中，无需重复重试。',
  RESOURCE_JOB_FINISHED: '该任务已结束，无法取消。',
  RESOURCE_FAILURE_NOT_FOUND: '对应故障已恢复或不存在。',
  RESOURCE_PROBE_NO_SOURCE: '当前剧场暂无可用于检测该接口的关键词或启用频道。',
  JSON_INVALID: '提交的数据格式无效。',
  BODY_TOO_LARGE: '提交内容超出大小限制。',
  RESPONSE_VALIDATION_FAILED: '服务响应格式校验未通过，请稍后重试。',
  SERVICE_UNAVAILABLE: '服务暂时不可用，请稍后重试。',
  RESOURCE_POPULAR_DAILY_LIMIT: '热门采集达到今日上限，最新检查继续运行。',
  RESOURCE_EXPLORATION_LIMIT: '本次探索达到上限，未核验部分不作合格判断。',
  RESOURCE_AUTOMATION_DISABLED: '请先启用频道自动化。',
  RESOURCE_STATISTICS_DAILY_LIMIT: '播放量核对当日子额度已用完，等待下一配额日。',
  RESOURCE_STATISTICS_DEFERRED: '等待采集任务空闲，最新资源采集优先。',
  RESOURCE_STATISTICS_DAY_CLOSED: '该日核对已结束，下一配额日使用新的统计任务。',
  RESOURCE_THEATER_BUDGET: '当前剧场可用额度已用完，等待预算调整或下一配额日。',
  RESOURCE_MODULE_BUDGET: '本模块当日预算已用完，等待下一配额日。',
  RESOURCE_DISCOVERY_RESERVE: '搜索预算已为频道发现预留，发现完成后继续核对可用预算。',
  RESOURCE_DISCOVERY_QUERIES_REQUIRED: '请先在规则与设置中保存发现关键词。',
  RESOURCE_DISCOVERY_BUSY: '已有单轮发现正在执行，请完成后再启动持续发现。',
  RESOURCE_DISCOVERY_DAILY_LIMIT:
    '持续发现当日请求份额已用完，保留断点等待下一配额日，其他任务仍按总预算执行。',
  RESOURCE_QUOTA_EXHAUSTED: 'YouTube 项目配额不足，等待下一配额日。',
  RESOURCE_CREDENTIAL_REJECTED: '凭据或 API 配置被拒绝，连接验证成功后恢复。',
  RESOURCE_CIRCUIT_OPEN: '相关请求已暂停，等待故障恢复检测。',
  RESOURCE_SOURCE_UNAVAILABLE: '来源不存在或不可访问，已停止重复请求。',
  RESOURCE_UPSTREAM_REJECTED: '上游拒绝请求，原因待核对；已停止自动重发。',
  RESOURCE_PROBE_COOLDOWN: '请等待检测冷却、预算或当前检测完成。',
  RESOURCE_REQUEST_OUTCOME_UNKNOWN: '上次请求未能确认结果，已延长等待。',
  RESOURCE_CREDENTIAL_VALIDATION_REQUIRED: '请在规则与设置中测试连接。',
  RESOURCE_UPSTREAM_UNAVAILABLE: 'YouTube 暂时无法连接，正在按退避时间等待。',
  RESOURCE_NOT_FOUND: '来源资料不可公开访问。',
  RESOURCE_CHANNEL_CAPACITY: '已达到频道采集上限。',
  RESOURCE_CHANNEL_PAUSED: '频道已暂停或隐藏。',
  RESOURCE_CREDENTIAL_REQUIRED: '请先配置 API 凭据。',
  RESOURCE_RULES_CHANGED: '规则已变化，请重新核验频道。',
  RESOURCE_CREDENTIAL_CHANGED: '凭据已更换，请使用当前凭据重试。',
  RESOURCE_POLICY_CHANGED: '旧资料刷新或旧范围任务已停用，请创建新的采集任务。',
};
export const resourceNumber = (value: string | number | null) =>
  value === null
    ? '未公开'
    : new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(
        Number(value),
      );
export const resourceDuration = (seconds: number | null) =>
  seconds === null
    ? '时长未知'
    : `${Math.floor(seconds / 3600) ? Math.floor(seconds / 3600) + ':' : ''}${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
export const resourceDate = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(value),
  );
// Author publication is separate from collection, scan and task timestamps.
export function ResourcePublishedTime({ value }: { value?: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <span>未获取</span>;
  return <time dateTime={value}>{time(value)}</time>;
}
export function ResourceThumbnail({
  src,
  title,
  channel = false,
}: {
  src: string | null;
  title: string;
  channel?: boolean;
}) {
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const empty = !src || failedFor === src;
  return (
    <Tooltip content={!src ? '暂无图片' : failedFor === src ? '图片暂不可用' : title}>
      <span
        aria-hidden="true"
        className={channel ? 'resource-avatar' : 'resource-thumbnail'}
        data-empty={!channel && empty ? 'true' : undefined}
      >
        {!empty ? (
          <img
            src={src}
            alt=""
            width={channel ? 88 : 640}
            height={channel ? 88 : 360}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedFor(src)}
          />
        ) : channel ? (
          <Users size={17} aria-hidden="true" />
        ) : (
          <span className="resource-thumb-emblem">
            <Clapperboard size={14} aria-hidden="true" />
          </span>
        )}
      </span>
    </Tooltip>
  );
}
export function ResourceState({
  value,
  compact = false,
  inline = false,
}: {
  value: string;
  compact?: boolean;
  inline?: boolean;
}) {
  return (
    <StatusLabel
      tone={
        ['published', 'succeeded', 'active'].includes(value)
          ? 'success'
          : ['failed', 'rejected'].includes(value)
            ? 'error'
            : value === 'waiting_quota'
              ? 'warning'
              : 'neutral'
      }
      pending={value === 'running'}
      size={compact ? 'compact' : 'default'}
      appearance={inline ? 'inline' : 'badge'}
    >
      {resourceStates[value] ?? value}
    </StatusLabel>
  );
}

export function ResourceChannelState({
  channel,
  compact = false,
  inline = false,
}: {
  channel: ResourceChannel;
  compact?: boolean;
  inline?: boolean;
}) {
  return (
    <span className="resource-actions">
      <ResourceState value={channel.state} compact={compact} inline={inline} />
      {channel.sourceBlocked ? (
        <span>来源已停采</span>
      ) : (
        channel.collection && (
          <Link
            href={'/admin/resource-library/jobs?ui.job=' + channel.collection.jobId}
            className={inline ? 'resource-channel-task-link' : undefined}
          >
            {inline ? (
              <>
                <span>{channel.popularCollection ? '最新检查' : '最近任务'}</span>
                <ResourceState value={channel.collection.state} compact={compact} inline />
              </>
            ) : (
              <>最近任务：{resourceStates[channel.collection.state] ?? channel.collection.state}</>
            )}
          </Link>
        )
      )}
      {channel.popularCollection && (
        <Link
          className="resource-channel-task-link"
          href={'/admin/resource-library/jobs?ui.job=' + channel.popularCollection.jobId}
        >
          历史热门检查：
          {resourceStates[channel.popularCollection.state] ?? channel.popularCollection.state}
        </Link>
      )}
    </span>
  );
}

const publicationReasons: Record<string, string> = {
  library_disabled: '资源库已关闭',
  not_published: '资源尚未发布',
  source_unavailable: '来源不可访问',
  source_restricted: '来源已隔离',
  channel_hidden: '所属频道已隐藏',
  video_expired: '已超过服务端可见期',
  channel_expired: '频道资料已过期',
};
export function candidatePublishBlockReason(
  video: Pick<ResourceVideo, 'available' | 'expiresAt' | 'sourceHold'>,
  serverNowMs: number,
): 'source_restricted' | 'source_unavailable' | 'video_expired' | null {
  if (video.sourceHold) return 'source_restricted';
  if (!video.available) return 'source_unavailable';
  if (video.expiresAt && Date.parse(video.expiresAt) <= serverNowMs) return 'video_expired';
  return null;
}
export const canPublishCandidate = (
  video: Pick<ResourceVideo, 'available' | 'expiresAt' | 'sourceHold'>,
  serverNowMs: number,
) => candidatePublishBlockReason(video, serverNowMs) === null;
export function ResourcePublicationState({
  video,
  compact = false,
}: {
  video: ResourceVideo;
  compact?: boolean;
}) {
  const publication = video.publication;
  let label = '展示状态待核对';
  if (video.sourceHold) label = video.sourceHold === 'review' ? '来源待核验' : '来源已隔离';
  else if (publication?.visible) label = '客户端可见';
  else if (publication) {
    if (video.state === 'unpublished') label = '已下架';
    else if (video.state === 'published')
      label = publication.reasons.includes('video_expired') ? '已过展示期' : '已撤显';
    else label = '暂不展示';
  }
  const reasons = (publication?.reasons ?? []).filter(
    (reason) => !(reason === 'not_published' && video.state === 'unpublished'),
  );
  return (
    <div className="resource-publication-status">
      <StatusLabel
        size="compact"
        appearance="inline"
        title={
          compact && publication ? '展示状态核对时间 ' + time(publication.checkedAt) : undefined
        }
        tone={!publication ? 'neutral' : publication.visible ? 'success' : 'warning'}
      >
        {label}
      </StatusLabel>
      {!compact && (
        <span className="resource-source-snapshot">
          {video.available ? '采集时可访问' : '采集时不可访问'}
        </span>
      )}

      {reasons.length > 0 && (
        <span className="resource-muted">
          {reasons.map((reason) => publicationReasons[reason]).join('；')}
        </span>
      )}
      {!compact && <span className="resource-muted">资料采集 {time(video.fetchedAt)}</span>}
    </div>
  );
}

const automaticPublicationReasons: Record<string, string> = {
  manual_mode: '历史审核模式',
  manual_import: '历史补录视频',
  missing_title: '标题不完整',
  missing_thumbnail: '缺少合法封面',
  missing_published_at: '缺少发布时间',
  format_review: '时长须超过 40 分钟，且须为非直播、非 Shorts 视频',
  source_unconfirmed: '采集时来源状态未确认',
  genre_conflict: '旧规则的多分类限制（已取消）',
  rules_not_matched: '未通过采集规则',
  evidence_missing: '缺少可核验的采集依据',
  channel_inactive: '频道已停采或不符合收录条件',
  video_expired: '资源已超出展示期限',
  source_unavailable: '来源当前不可访问',
  language_mismatch: '音轨或文字不符合英文剧场要求',
  previously_removed: '保留原驳回或下架决定',
};
export function reviewReasons(reasons: string[], theater: Theater) {
  if (!reasons.length) return ['未记录具体原因'];
  return reasons.map((reason) => {
    if (reason === 'title_not_matched')
      return theater === 'en' ? '标题未命中且简介缺少充分的英文剧集依据' : '标题未命中分类规则';
    return automaticPublicationReasons[reason] ?? '其他排除原因';
  });
}
export function ResourceAutomaticPublication({
  video,
  theater,
}: {
  video: ResourceVideo;
  theater: Theater;
}) {
  if (video.state !== 'rejected' && video.state !== 'candidate') return null;
  if (video.automation?.state !== video.state) return null;
  return (
    <span className="resource-muted">
      {video.state === 'rejected' ? '自动排除：' : '历史候选：'}
      {reviewReasons(video.automation.reasons, theater).join('；')}
    </span>
  );
}
