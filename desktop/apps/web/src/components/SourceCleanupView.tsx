import type { PublicationDraft } from '../../../../contracts/publication-copy';

export function CleanupReportView({ draft }: { draft: PublicationDraft }) {
  const source = draft.input.source_metadata;
  return (
    <div className="publication-cleanup-report">
      <div className="publication-cleanup-columns">
        <section>
          <h3>原视频资料</h3>
          <strong>{!source ? '原标题尚未读取' : (source.title ?? '来源未提供原标题')}</strong>
          <p className="publication-rendered">
            {!source
              ? '原资料尚未读取'
              : source.description === null
                ? '来源未提供完整说明'
                : source.description || '原说明为空'}
          </p>
          <p className="hint">
            后台关键词{' '}
            {!source
              ? '尚未读取'
              : source.tags == null
                ? '来源未提供'
                : source.tags.length
                  ? source.tags.join('、')
                  : '原关键词为空'}
          </p>
        </section>
        <section>
          <h3>本次发布内容</h3>
          <p className="hint">目标频道 {draft.input.channel_name || '未提供'}</p>
          <strong>{draft.content.title}</strong>
          <p className="publication-rendered">{draft.content.body || '正文为空'}</p>
          <p>{draft.content.hashtags.map((v) => `#${v}`).join(' ')}</p>
          <p className="hint">后台关键词 {draft.content.keywords?.join('、') || '无'}</p>
          {draft.profile.material_mode &&
            source?.tags &&
            JSON.stringify(source.tags) !== JSON.stringify(draft.content.keywords ?? []) && (
              <p className="hint">
                后台关键词已按上传限制整理为 {draft.content.keywords?.length ?? 0}{' '}
                项，包含系统来源标记的长度预算。原关键词保留在左侧。
              </p>
            )}
        </section>
      </div>
      {draft.profile.material_mode === 'ai_regenerate' && (
        <section>
          <h3>新海报</h3>
          <p className="hint">
            {draft.cover_path
              ? '海报已保存，可在任务编辑区查看。'
              : '海报尚未完成，已完成的文字成果会保留。'}
          </p>
          {draft.cover_prompt && <p className="publication-rendered">{draft.cover_prompt}</p>}
        </section>
      )}
      <h3>处理与核对记录</h3>
      <p className="hint">
        {draft.profile.material_mode === 'ai_regenerate'
          ? '本次共同参考原海报、名称和简介生成三份素材。'
          : draft.profile.material_mode
            ? '本次仅识别原简介中的宣传。'
            : '本次检查标题、视频说明、公开标签与后台关键词。'}
        原频道 {source?.channel ?? '未提供'}，作者 {source?.identity?.uploader ?? '未提供'}。
      </p>
      {draft.cleanup ? (
        draft.cleanup.findings.length ? (
          <ul>
            {draft.cleanup.findings.map((item, index) => (
              <li key={index}>
                <strong>
                  {
                    { title: '标题', body: '说明', hashtags: '公开标签', keywords: '后台关键词' }[
                      item.field
                    ]
                  }{' '}
                  ·{' '}
                  {item.action === 'removed'
                    ? '已清理'
                    : item.action === 'replaced'
                      ? '已替换'
                      : item.action === 'review'
                        ? '需要核对'
                        : '已保留'}
                </strong>
                <p>{item.original}</p>
                {item.action === 'replaced' && (
                  <p>
                    替换为 <strong>{item.replacement}</strong>
                  </p>
                )}
                <p className="hint">{item.reason}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            {draft.description_state === 'empty'
              ? '原简介为空或宣传已全部清理，空简介可正常使用。'
              : draft.description_state === 'unchanged'
                ? '未发现宣传，原简介逐字保留。'
                : '本次未报告需要清理的来源宣传。'}
          </p>
        )
      ) : (
        <p className="hint">清理结果尚未生成。</p>
      )}
    </div>
  );
}
