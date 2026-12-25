import { Link } from './shared';
import { Notice, Button, StatusLabel } from '@videobuddy/platform-ui';
import type { ResourceJob } from '@videobuddy/business-contracts/resource-library-v1';
import { time } from './labels';

type FailureState = NonNullable<ResourceJob['failureStates']>[number];
const descriptions: Record<FailureState['category'], string> = {
  source: '来源不存在或不可访问，已停止重复请求。',
  credential: '凭据或 API 配置被拒绝，连接验证成功后恢复。',
  transient: '上游连接暂时失败，正在按退避时间等待。',
  quota: 'YouTube 项目配额不足，等待项目配额日恢复。',
  input: '请求输入被拒绝，请修正输入后重新提交。',
  rejected: '上游拒绝请求，原因待核对；已停止自动重发。',
};
const methods = {
  search: '搜索',
  channels: '频道资料',
  videos: '视频资料',
  playlistItems: '上传列表',
};
const scopes: Record<FailureState['scope'], string> = {
  credential: '共用采集连接',
  quota: '共用 YouTube 项目',
  endpoint: '中英文剧场',
  channel: '本剧场的相关频道',
  playlist: '本剧场的相关上传列表',
  video: '本剧场的相关视频',
  operation: '本次操作',
};
const reasons: Record<string, string> = {
  upstreamUnavailable: '连接上游失败或响应异常',
  upstreamInvalid: '上游返回的资料格式异常',
  requestOutcomeUnknown: '上次请求未收到可确认的结果',
  rateLimited: '上游暂时限制请求频率',
  playlistNotFound: '上游找不到此上传列表',
  playlistItemsNotAccessible: '上游限制访问此上传列表',
  playlistForbidden: '上游拒绝访问此上传列表',
  channelNotFound: '上游找不到此频道',
  channelForbidden: '上游拒绝访问此频道',
};
export function ResourceFailureInfo({
  failure,
  compact = false,
  canManage = false,
  blocked = false,
  onProbe,
}: {
  failure: FailureState;
  compact?: boolean;
  canManage?: boolean;
  blocked?: boolean;
  onProbe?: (id: string) => void;
}) {
  const recovery =
    failure.phase === 'half_open'
      ? '正在检测恢复'
      : failure.probeJobId
        ? '已提交检测'
        : failure.nextProbeAt
          ? '下次探测 ' + time(failure.nextProbeAt)
          : failure.category === 'credential'
            ? '连接验证成功后恢复'
            : '等待修正或核对原因';
  if (compact)
    return (
      <span>
        <span>{descriptions[failure.category]}</span>
        <small className="resource-muted">{recovery}</small>
      </span>
    );
  return (
    <Notice tone="warning">
      <div className="resource-failure-banner">
        <div className="resource-failure-copy">
          <div className="resource-failure-title">
            <strong>
              {failure.scope === 'endpoint' && failure.method
                ? methods[failure.method] + '接口故障'
                : '当前故障保护'}
            </strong>
            <StatusLabel tone="warning" size="compact">
              {failure.phase === 'half_open'
                ? '检测中'
                : failure.probeJobId
                  ? '已提交检测'
                  : '已暂停相关请求'}
            </StatusLabel>
          </div>
          <p>
            {Object.hasOwn(reasons, failure.reason)
              ? reasons[failure.reason]
              : descriptions[failure.category]}
          </p>
          <small className="resource-muted">
            {scopes[failure.scope]} · 连续失败 {failure.consecutiveFailures} 次 · 上次{' '}
            {time(failure.lastFailureAt)}
            {failure.method && failure.scope !== 'endpoint' ? (
              <>
                {' '}
                · {['credential', 'quota'].includes(failure.scope) ? '最近失败接口' : '接口'}{' '}
                {methods[failure.method]}
              </>
            ) : null}
          </small>
        </div>
        <div className="resource-failure-actions">
          {failure.phase !== 'half_open' && !failure.probeJobId && <small>{recovery}</small>}
          {failure.category === 'credential' && (
            <Link href="/admin/resource-library/settings">前往规则与设置测试连接</Link>
          )}
          {canManage && onProbe && ['source', 'transient'].includes(failure.category) && (
            <Button
              size="sm"
              disabled={blocked || !failure.canProbe}
              onClick={() => onProbe(failure.id)}
            >
              检测一次
            </Button>
          )}
        </div>
      </div>
    </Notice>
  );
}
