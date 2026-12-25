import { Link } from './shared';
import { useEffect, useState } from 'react';
import { AsyncContent, Notice } from '@videobuddy/platform-ui';
import type {
  ResourceCommand,
  ResourceJob,
} from '@videobuddy/business-contracts/resource-library-v1';
import { Button } from './components/console-controls';
import { useResourceApi } from './resource-library-api';
import { useResourceQuery } from './useResourceQuery';
import {
  ResourceThumbnail,
  ResourcePublishedTime,
  resourceErrors,
} from './resource-library-presentation';
type Input = ResourceCommand extends infer C
  ? C extends ResourceCommand
    ? Omit<C, 'theater' | 'requestId' | 'reason'>
    : never
  : never;
export type ResourceTaskCommand = (
  input: Input,
  reason: string,
) => Promise<{ resourceId: string } | null>;
function useTask(id: string) {
  const api = useResourceApi();
  const [revision, setRevision] = useState(0);
  const result = useResourceQuery(
    (signal) =>
      api.jobs(
        { jobId: id, includeContext: '1', includeProgress: '1', includeSources: '1' },
        signal,
      ),
    'source-task:' + id,
    revision,
    { enabled: Boolean(id) },
  );
  const job = result.data?.items[0];
  useEffect(() => {
    if (
      !id ||
      result.loading ||
      result.error ||
      !job ||
      (!['queued', 'running', 'waiting_quota'].includes(job.state) &&
        !['syncing', 'verifying', 'waiting'].includes(job.flow?.state ?? ''))
    )
      return;
    let requested = false;
    const refresh = () => {
      if (requested || document.visibilityState !== 'visible') return;
      requested = true;
      clearTimeout(timer);
      setRevision((value) => value + 1);
    };
    const timer = setTimeout(
      refresh,
      job.state === 'waiting_quota' || job.flow?.state === 'waiting' ? 60000 : 1500,
    );
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [id, result.loading, result.error, job]);
  return { ...result, job };
}
export function VideoSupplementAction({
  video,
  disabled,
  run,
}: {
  video: { id: string; url: string; channelId: string };
  disabled: boolean;
  run: ResourceTaskCommand;
}) {
  const [id, setId] = useState(''),
    task = useTask(id),
    job = task.job;
  return (
    <div className="resource-source-action">
      <Button
        size="sm"
        disabled={disabled}
        onClick={async () => {
          const result = await run({ action: 'import', links: [video.url] }, '仅收录所选视频');
          if (result) setId(result.resourceId);
        }}
      >
        仅收录此视频
      </Button>
      {job && (
        <Notice tone={job.excluded || job.state === 'failed' ? 'warning' : 'info'}>
          {job.state === 'waiting_quota'
            ? '等待配额，断点已保留'
            : job.state === 'failed'
              ? resourceErrors[job.errorCode ?? ''] || '视频不可访问或收录失败'
              : job.state === 'succeeded'
                ? job.excluded
                  ? '被规则排除（沿用任务当时记录）'
                  : job.progress?.duplicates
                    ? '已收录或已有审核决定，未重复采集'
                    : job.progress?.addedVideos
                      ? '视频已收录'
                      : '本轮未新增视频'
                : '正在检查视频'}
          {job.state === 'succeeded' && !job.excluded && (
            <Button asChild variant="ghost" size="sm">
              <Link
                href={
                  '/admin/resource-library/channels?ui.channel=' +
                  video.channelId +
                  '&ui.video=' +
                  video.id
                }
              >
                查看资源
              </Link>
            </Button>
          )}
          {['succeeded', 'failed'].includes(job.state) && (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={async () => {
                const result = await run(
                  { action: 'import', links: [video.url], forceRefresh: true },
                  '明确重新检查所选视频',
                );
                if (result) setId(result.resourceId);
              }}
            >
              重新检查
            </Button>
          )}
        </Notice>
      )}
    </div>
  );
}
function ChannelResult({
  channel,
  disabled,
  run,
}: {
  channel: NonNullable<ResourceJob['channelResults']>[number];
  disabled: boolean;
  run: ResourceTaskCommand;
}) {
  const [expanded, setExpanded] = useState(false),
    [previewId, setPreviewId] = useState(''),
    [collectId, setCollectId] = useState('');
  const preview = useTask(previewId),
    collection = useTask(collectId),
    flow = collection.job?.flow;
  async function expand() {
    setExpanded((value) => !value);
    if (!expanded && !previewId) {
      const result = await run(
        { action: 'channel.preview', channelId: channel.id },
        '按需查看频道视频预览',
      );
      if (result) setPreviewId(result.resourceId);
    }
  }
  return (
    <article className="resource-result resource-channel-result">
      <div className="resource-channel-result-heading">
        <ResourceThumbnail src={channel.thumbnail} title={channel.title} channel />
        <div>
          <strong>{channel.title || channel.id}</strong>
          <small>
            {channel.collected || collection.job?.progress?.addedChannels
              ? '已加入频道来源'
              : '尚未加入频道'}
          </small>
        </div>
      </div>
      <p>{channel.description || '暂无频道简介'}</p>
      <div className="resource-actions">
        <Button
          variant="primary"
          size="sm"
          disabled={disabled}
          onClick={async () => {
            const result = await run(
              { action: 'channel.collect', channelId: channel.id },
              '核验并采集此频道',
            );
            if (result) setCollectId(result.resourceId);
          }}
        >
          采集此频道
        </Button>
        {(channel.collected || flow?.channelId) && (
          <Button
            size="sm"
            disabled={disabled}
            onClick={() =>
              void run({ action: 'sync', channelId: channel.id }, '明确重新同步此频道')
            }
          >
            立即重新同步
          </Button>
        )}
        <Button
          size="sm"
          disabled={disabled}
          aria-expanded={expanded}
          onClick={() => void expand()}
        >
          {expanded ? '收起视频' : '展开查看视频'}
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href={channel.url} target="_blank" rel="noreferrer">
            YouTube 来源
          </Link>
        </Button>
      </div>
      {collection.job && (
        <Notice tone={collection.job.excluded || flow?.state === 'failed' ? 'warning' : 'info'}>
          <div className="resource-source-feedback">
            <p>
              {collection.job.excluded
                ? '频道历史核验未通过，未加入来源'
                : flow?.state === 'syncing'
                  ? '频道已加入，视频同步中'
                  : flow?.state === 'waiting'
                    ? '等待配额，核验或同步断点已保留'
                    : flow?.state === 'completed'
                      ? flow.addedVideos === 0
                        ? '频道已加入，当前无可收录视频'
                        : '频道采集已完成'
                      : flow?.state === 'failed'
                        ? '频道流程未完成，请查看任务'
                        : flow?.state === 'cancelled'
                          ? '频道流程已取消'
                          : '正在核对频道历史内容'}
            </p>
            <div className="resource-actions">
              <Button asChild variant="ghost" size="sm">
                <Link href={'/admin/resource-library/jobs?ui.job=' + collectId}>查看该任务</Link>
              </Button>
              {flow?.channelId && (
                <Button asChild variant="ghost" size="sm">
                  <Link href={'/admin/resource-library/channels?ui.channel=' + flow.channelId}>
                    查看频道资源
                  </Link>
                </Button>
              )}
            </div>
          </div>
        </Notice>
      )}
      {expanded && (
        <section aria-label={channel.title + '的视频预览'}>
          {preview.job?.preview && (
            <p className="resource-muted">
              {preview.job.preview.source === 'local' ? '库内采集快照' : 'YouTube 按需预览'} ·
              资料不会自动更新
            </p>
          )}
          <p className="resource-muted">
            手动预览展示最新上传与近期热门各最多 3 条。正式采集使用上传列表，首次回溯近 30 天、最多
            3 页。
          </p>
          <AsyncContent
            loading={
              preview.loading ||
              Boolean(preview.job && ['queued', 'running'].includes(preview.job.state))
            }
            error={preview.error}
            hasData={Boolean(preview.job?.preview)}
            onRetry={preview.refresh}
          >
            {preview.job?.preview?.items.map((item) => (
              <div className="resource-channel-preview-item" key={item.video.id}>
                <ResourceThumbnail src={item.video.thumbnail} title={item.video.title} />
                <div>
                  <strong>{item.video.title}</strong>
                  <small>
                    {item.lanes
                      .map((lane) => (lane === 'latest' ? '最近上传' : '近 30 天热门'))
                      .join(' · ')}{' '}
                    · YouTube 发布时间 <ResourcePublishedTime value={item.video.publishedAt} />
                  </small>
                  <small>
                    {item.matches.length
                      ? '匹配：' + item.matches.map((match) => match.ruleName).join('、')
                      : '当前规则未匹配；频道核验仍会检查历史内容'}
                  </small>
                </div>
              </div>
            ))}
            {preview.job?.preview && !preview.job.preview.items.length && (
              <p>当前没有可预览的视频。</p>
            )}
          </AsyncContent>
          {preview.job?.state === 'waiting_quota' && <Notice>等待配额后继续预览。</Notice>}
          {preview.job?.errorCode && (
            <Notice tone="warning">
              {resourceErrors[preview.job.errorCode] || '预览尚未完成，请查看任务。'}
            </Notice>
          )}
        </section>
      )}
    </article>
  );
}
export function ResourceChannelSearch({
  channels,
  disabled,
  run,
}: {
  channels: NonNullable<ResourceJob['channelResults']>;
  disabled: boolean;
  run: ResourceTaskCommand;
}) {
  return (
    <div className="resource-channel-search-grid">
      {channels.map((channel) => (
        <ChannelResult key={channel.id} channel={channel} disabled={disabled} run={run} />
      ))}
    </div>
  );
}
