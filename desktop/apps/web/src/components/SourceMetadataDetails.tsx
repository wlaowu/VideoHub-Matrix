import type { Job } from '../../../../contracts/publisher';
import {
  sourceModeLabels,
  materialModeLabels,
  type MaterialMode,
  type SourceMode,
} from '../../../../contracts/source-metadata';

export function SourceMetadataDetails({
  mode,
  metadata,
  unified = false,
  materialMode,
}: {
  mode: SourceMode;
  metadata: Job['source_metadata'];
  unified?: boolean;
  materialMode?: MaterialMode;
}) {
  if (!unified && mode === 'channel_rules') return null;
  return (
    <details className="source-metadata-details">
      <summary>
        {materialMode
          ? materialModeLabels[materialMode]
          : unified
            ? '统一 AI 文字清理'
            : sourceModeLabels[mode]}{' '}
        · {metadata ? '查看原视频资料' : '原资料待准备'}
      </summary>
      {metadata ? (
        <div className="source-metadata-content">
          <p className="hint">
            来源：{metadata.channel ?? '原频道未知'} · 读取时间：
            {new Date(metadata.fetched_at * 1000).toLocaleString()}
          </p>
          <dl>
            <dt>原始标题</dt>
            <dd>{metadata.title ?? '尚未读取'}</dd>
            <dt>完整原简介</dt>
            <dd>
              {metadata.description === null ? '尚未读取' : metadata.description || '原简介为空'}
            </dd>
            <dt>原封面</dt>
            <dd>{metadata.thumbnail ?? '尚未读取，可手动导入'}</dd>
            <dt>原后台关键词</dt>
            <dd>
              {metadata.tags === null ? '来源未提供' : metadata.tags.join('、') || '无关键词'}
            </dd>
          </dl>
          <p className="hint">此处保留原资料，上传采用上方已保存并检查的发布内容。</p>
        </div>
      ) : (
        <p className="hint">
          点击上方「AI 一键生成素材」后将自动读取原片资料并由系统统一提示词生成发布内容。
        </p>
      )}
    </details>
  );
}
