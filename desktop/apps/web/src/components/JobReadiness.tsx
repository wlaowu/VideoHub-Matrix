import type { JobView } from '../../../../contracts/publisher';
import { StatusLabel } from './ui';
import '../styles/job-readiness.css';

export function jobMediaMissing(job: JobView) {
  return (
    (job.video_available ?? (job.video_path ? undefined : false)) === false ||
    (job.cover_available ?? (job.cover_path ? undefined : false)) === false
  );
}

export function JobReadiness({ job }: { job: JobView }) {
  const video = job.video_available ?? (job.video_path ? undefined : false);
  const cover = job.cover_available ?? (job.cover_path ? undefined : false);
  const downloading = ['running', 'waiting'].includes(job.state) && job.stage === 'download';
  return (
    <section className="job-readiness" aria-label="素材就绪状态">
      <h3>素材检查</h3>
      <ul className="job-readiness-items">
        <li>
          <StatusLabel
            pending={downloading}
            tone={
              downloading ? 'neutral' : video ? 'success' : video === false ? 'warning' : 'neutral'
            }
          >
            {downloading
              ? '视频下载中'
              : video
                ? '视频已就绪'
                : video === false
                  ? job.video_path
                    ? '视频文件不可用'
                    : '视频待下载'
                  : '视频待核实'}
          </StatusLabel>
          {video === false && !downloading && (
            <p className="hint">请先补齐完整视频，再继续上传。</p>
          )}
        </li>
        <li>
          <StatusLabel tone={cover ? 'success' : cover === false ? 'warning' : 'neutral'}>
            {cover ? '封面已就绪' : cover === false ? '封面待补齐' : '封面待核实'}
          </StatusLabel>
          {cover === false && <p className="hint">请先导入或生成发布封面，再继续上传。</p>}
        </li>
        <li>
          <StatusLabel tone={job.title.trim() ? 'neutral' : 'warning'}>
            {job.text_policy
              ? job.text_approval_valid
                ? '文字已核对'
                : '文字待清理或检查'
              : job.title.trim()
                ? '文案已填写'
                : '文案待补充'}
          </StatusLabel>
        </li>
      </ul>
    </section>
  );
}
