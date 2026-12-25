import { useState } from 'react';
import type { Job, RecoveryInspection } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { ConfirmationDialog } from './ConfirmationDialog';
import { CheckboxInput, Input } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
export function UploadRecovery({
  job,
  state,
  close,
  originalBatch = false,
}: {
  job: Job;
  state: PublisherState;
  close: () => void;
  originalBatch?: boolean;
}) {
  const knownVideo = Boolean(job.youtube_id);
  const [video, setVideo] = useState('');
  const [title, setTitle] = useState('');
  const [absent, setAbsent] = useState(false);
  const [inspection, setInspection] = useState<RecoveryInspection | null>(null);
  const [confirming, setConfirming] = useState<'bind' | 'reset' | null>(null);
  const [error, setError] = useState('');
  const confirm = async () => {
    if (!confirming) {
      close();
      return;
    }
    setError('');
    const result = await state.perform(
      () =>
        confirming === 'bind' && inspection
          ? publisherApi.bindRecovery(job.id, inspection.ticket)
          : publisherApi.resetUpload(job.id, title, absent),
      setError,
    );
    if (result.ok) close();
    else {
      setConfirming(null);
      setInspection(null);
    }
  };
  return (
    <ConfirmationDialog
      title="核对上传结果"
      busy={state.busy}
      cancel={() => (confirming ? setConfirming(null) : close())}
      confirm={() => void confirm()}
      confirmLabel={
        confirming === 'bind'
          ? '确认绑定视频'
          : confirming === 'reset'
            ? knownVideo
              ? '确认解除旧关联'
              : '确认解除旧会话'
            : '关闭'
      }
    >
      {originalBatch && (
        <p>
          核对后请回到原批次。绑定已有视频将只补做剩余发布步骤；解除旧关联后，需要在原批次重新批准上传。
        </p>
      )}
      {confirming ? (
        <p>
          {confirming === 'bind'
            ? '确认这是当前任务已经上传的视频？绑定后将只补做封面和发布步骤。'
            : knownVideo
              ? '将复查绑定频道中的原视频。只有视频查询为空才解除本机关联，素材和原上传记录保留；不会自动重传或删除平台视频。之后可删除本机任务，或重新审核后上传。'
              : '这将解除本机保存的旧上传会话。判断错误可能导致重复上传，确认已核对 Studio？'}
        </p>
      ) : (
        <>
          <p>
            {knownVideo
              ? '已保存原视频ID；如果已在Studio删除，可复查后解除旧关联。视频仍存在或查询失败时会保留原记录。'
              : '先到 Studio 核对。已有视频可绑定继续；没有视频时才考虑重新创建。'}
          </p>
          {knownVideo ? (
            <p>
              原视频ID：
              <span className="ui-technical-text" translate="no">
                {job.youtube_id}
              </span>
            </p>
          ) : (
            <>
              <div className="field">
                <label htmlFor="recover-video">已上传视频的 ID 或链接</label>
                <Input
                  id="recover-video"
                  value={video}
                  disabled={state.busy}
                  onChange={(event) => {
                    setVideo(event.target.value);
                    setInspection(null);
                  }}
                  name="recover-video"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <PrimitiveButton
                disabled={state.busy}
                onClick={() =>
                  void (async () => {
                    setError('');
                    const result = await state.perform(
                      () => publisherApi.inspectRecovery(job.id, video),
                      setError,
                    );
                    setInspection(result.ok ? result.value : null);
                  })()
                }
              >
                检查视频
              </PrimitiveButton>
              {inspection && (
                <div className="notice">
                  <p>已核对：{inspection.title}</p>
                  <p>
                    视频 ID：{inspection.video_id}
                    <br />
                    频道：{inspection.channel_id}
                    <br />
                    可见性：私享
                    <br />
                    时长：{inspection.duration}
                  </p>
                  <PrimitiveButton disabled={state.busy} onClick={() => setConfirming('bind')}>
                    绑定并保留待继续状态
                  </PrimitiveButton>
                </div>
              )}
            </>
          )}
          <hr />
          <div className="field">
            <label htmlFor="recover-title">
              {knownVideo ? '完整任务标题（解除旧关联时填写）' : '完整任务标题（解除旧会话时填写）'}
            </label>
            <Input
              id="recover-title"
              value={title}
              disabled={state.busy}
              onChange={(event) => setTitle(event.target.value)}
              name="recover-title"
              autoComplete="off"
            />
          </div>
          <label className="check">
            <CheckboxInput
              checked={absent}
              disabled={state.busy}
              onChange={(event) => setAbsent(event.target.checked)}
              name="selected-tasks"
            />
            我已在 Studio 人工核对，确认该视频不存在。
          </label>
          <PrimitiveButton
            disabled={state.busy}
            onClick={() => {
              if (!absent) setError('请先在 Studio 人工核对，并勾选确认视频不存在。');
              else if (title !== job.title) setError('请输入完整任务标题，未解除上传记录。');
              else {
                setError('');
                setConfirming('reset');
              }
            }}
          >
            {knownVideo ? '解除旧视频关联' : '解除旧上传会话'}
          </PrimitiveButton>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </ConfirmationDialog>
  );
}
