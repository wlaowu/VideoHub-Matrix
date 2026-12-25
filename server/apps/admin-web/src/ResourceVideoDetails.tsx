import { useContext } from 'react';
import { ResourceTheater } from './resource-library-api';
import { Link } from './shared';
import type {
  ResourceVideo,
  RankedVideo,
} from '@videobuddy/business-contracts/resource-library-v1';
import { Drawer } from '@videobuddy/platform-ui/components/ui/Drawer';
import { Button } from './components/console-controls';
import { ArrowUpRight } from 'lucide-react';
import { time } from './labels';
import { StatusLabel } from '@videobuddy/platform-ui';
import { HelpDisclosure, InfoList, KeyFacts } from './components/console-content';
import {
  ResourceThumbnail,
  ResourcePublishedTime,
  ResourcePublicationState,
  ResourceState,
  resourceGenres,
  resourceDuration,
  reviewReasons,
} from './resource-library-presentation';

export function ResourceVideoDetails({
  video,
  onClose,
}: {
  video: ResourceVideo & Partial<Pick<RankedVideo, 'statisticsFetchedAt' | 'statisticsSource'>>;
  onClose: () => void;
}) {
  const theater = useContext(ResourceTheater);
  return (
    <Drawer
      title="资源详情"
      onClose={onClose}
      footer={
        <>
          <Button asChild variant="ghost">
            <Link href={video.url} target="_blank" rel="noreferrer">
              在 YouTube 查看 <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </Button>
          <Button onClick={onClose}>关闭详情</Button>
        </>
      }
    >
      <div className="resource-video-details">
        <div className="resource-detail-hero">
          <div className="resource-detail-cover">
            <ResourceThumbnail src={video.thumbnail} title={video.title} />
            <span className="resource-media-duration">
              {resourceDuration(video.durationSeconds)}
            </span>
          </div>
          <div className="resource-detail-identity">
            <div className="resource-media-status">
              <span>{resourceGenres[video.genre]}</span>
              <ResourceState value={video.state} compact inline />
            </div>
            <h3>{video.curatedTitle || video.title}</h3>
            <div className="resource-detail-availability">
              <ResourcePublicationState video={video} compact />
              {video.available && <span>· 采集时可访问</span>}
            </div>
          </div>
        </div>
        <section className="resource-detail-section" aria-label="资源信息">
          <h3>资源信息</h3>
          <dl className="resource-detail-facts">
            {video.sourceHold && (
              <>
                <div>
                  <dt>视频 ID</dt>
                  <dd>
                    <code>{video.id}</code>
                  </dd>
                </div>
                <div>
                  <dt>频道 ID</dt>
                  <dd>
                    <code>{video.channelId}</code>
                  </dd>
                </div>
              </>
            )}
            <div>
              <dt>所属频道</dt>
              <dd>
                <Link href={'/admin/resource-library/channels?ui.channel=' + video.channelId}>
                  {video.channelTitle}
                </Link>
              </dd>
            </div>
            <div>
              <dt>时长</dt>
              <dd>{resourceDuration(video.durationSeconds)}</dd>
            </div>
            <div>
              <dt>累计播放量</dt>
              <dd>
                {video.viewCount === null
                  ? '未公开'
                  : BigInt(video.viewCount).toLocaleString('zh-CN')}
              </dd>
            </div>
            <div>
              <dt>内部剧名</dt>
              <dd>{video.curatedTitle || '未设置'}</dd>
            </div>
          </dl>
        </section>
        <section className="resource-detail-section" aria-label="发布时间与统计">
          <h3>发布时间与统计</h3>
          <dl className="resource-detail-times">
            <div>
              <dt>YouTube 发布时间</dt>
              <dd>
                <ResourcePublishedTime value={video.publishedAt} />
              </dd>
            </div>
            <div>
              <dt>入库时间</dt>
              <dd>
                <time dateTime={video.collectedAt ?? undefined}>{time(video.collectedAt)}</time>
              </dd>
            </div>
            {video.statisticsFetchedAt && (
              <div>
                <dt>播放量统计时间</dt>
                <dd>
                  <time dateTime={video.statisticsFetchedAt}>
                    {time(video.statisticsFetchedAt)}
                  </time>
                  <span className="resource-muted">
                    {video.statisticsSource === 'checked' ? '已核对' : '原采集时统计'}
                  </span>
                </dd>
              </div>
            )}
          </dl>
        </section>
        {video.automation && (
          <section className="resource-detail-section" aria-label="自动审核依据">
            <h3>自动审核依据</h3>
            <StatusLabel
              appearance="inline"
              size="compact"
              tone={
                video.automation.state === 'published'
                  ? 'success'
                  : video.automation.state === 'rejected'
                    ? 'warning'
                    : 'neutral'
              }
            >
              {video.automation.state === 'published'
                ? '自动审核通过'
                : video.automation.state === 'rejected'
                  ? '自动审核未通过'
                  : '历史候选'}
            </StatusLabel>
            {video.automation.state === 'published' ? (
              <p>审核时符合自动发布条件</p>
            ) : (
              <InfoList items={reviewReasons(video.automation.reasons, theater)} />
            )}
            <KeyFacts
              items={[
                {
                  label: '审核时间',
                  value: (
                    <time dateTime={video.automation.checkedAt}>
                      {time(video.automation.checkedAt)}
                    </time>
                  ),
                },
                { label: '筛选规则版本', value: video.automation.rulesRevision },
                { label: '发布策略版本', value: video.automation.policyRevision },
              ]}
            />
            {video.automation.taskId && (
              <Link href={'/admin/resource-library/jobs?ui.job=' + video.automation.taskId}>
                查看原采集任务
              </Link>
            )}
          </section>
        )}
        {video.needsFormatReview && (
          <p className="resource-muted">
            短片格式未能确认，自动流程将其排除；时长不代表是否为 Shorts。
          </p>
        )}
        <section
          className="resource-detail-section resource-detail-description"
          aria-label="视频简介"
        >
          <h3>视频简介</h3>
          <p>{video.description || '暂无视频简介。'}</p>
        </section>
        <HelpDisclosure title="更多来源信息">
          <dl className="resource-detail-times">
            <div>
              <dt>YouTube 原标题</dt>
              <dd>{video.title}</dd>
            </div>
            <div>
              <dt>资料采集时间</dt>
              <dd>
                <time dateTime={video.fetchedAt}>{time(video.fetchedAt)}</time>
              </dd>
            </div>
            {video.expiresAt && (
              <div>
                <dt>退出客户端目录</dt>
                <dd>
                  <time dateTime={video.expiresAt}>{time(video.expiresAt)}</time>
                </dd>
              </div>
            )}
            <div>
              {video.admissionEvidence?.length ? (
                <>
                  <dt>英文准入依据</dt>
                  <dd>{video.admissionEvidence.join(' · ')}</dd>
                </>
              ) : null}
              <dt>筛选命中说明</dt>
              <dd>
                {video.matches
                  .map((match) => match.ruleName + '：' + match.terms.join(' + '))
                  .join('；') || '无规则命中记录'}
              </dd>
            </div>
          </dl>
        </HelpDisclosure>
      </div>
    </Drawer>
  );
}
