import { useEffect, useRef, useState } from 'react';
import type { AutomationBatch } from '../../../../contracts/resource-automation';
import type { PublicationDraft } from '../../../../contracts/publication-copy';
import { publicationCopy } from '../api/publication-copy';
import { publisherError } from '../api/publisher';
import { countPublicationHashtags } from '../domain/publication-copy';
import type { PublisherState } from '../hooks/usePublisher';
import { useDraftRegistration } from '../hooks/useDraftNavigation';
import { Button, StatusLabel, TextArea, TextField } from './ui';
import '../styles/publication.css';
import { SourceMetadataDetails } from './SourceMetadataDetails';
import { sourceModeLabels, materialModeLabels } from '../../../../contracts/source-metadata';
import { CleanupReportView } from './SourceCleanupView';
import { GenerationFee } from './PublisherBillingPrices';

export function PublicationBatchCopy({
  batch,
  member,
  value,
  state,
  readOnly,
  reportDirty,
}: {
  batch: AutomationBatch;
  member: string;
  value: PublicationDraft;
  state: PublisherState;
  readOnly: boolean;
  reportDirty: (value: boolean) => void;
}) {
  const [draft, setDraft] = useState(value.content);
  const [tags, setTags] = useState(value.content.hashtags.map((t) => `#${t}`).join(' '));
  const [facts, setFacts] = useState(value.input.facts);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const generation = useRef(0);
  const baseline = JSON.stringify(value.content);
  const mode = value.profile.resource_mode ?? 'channel_rules';
  const contentDirty =
    JSON.stringify(draft) !== baseline ||
    tags !== value.content.hashtags.map((t) => `#${t}`).join(' ');
  const dirty = contentDirty || facts !== value.input.facts;
  useEffect(() => {
    reportDirty(dirty);
    return () => reportDirty(false);
  }, [dirty, reportDirty]);
  useEffect(() => {
    generation.current++;
    setPreview('');
  }, [JSON.stringify(draft)]);
  useEffect(() => {
    if (!dirty) {
      setDraft(value.content);
      setFacts(value.input.facts);
      setTags(value.content.hashtags.map((t) => `#${t}`).join(' '));
    }
  }, [baseline, dirty, value.content]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const save = async () => {
    if (!dirty) return true;
    setError('');
    const result = await state.perform(async () => {
      try {
        let revision = batch.revision;
        let reply: Awaited<ReturnType<typeof publicationCopy>> | undefined;
        if (facts !== value.input.facts) {
          reply = await publicationCopy({
            kind: 'batch_evidence',
            batch: batch.id,
            revision,
            member,
            facts,
          });
          revision++;
        }
        if (contentDirty) {
          reply = await publicationCopy({
            kind: 'batch_edit',
            batch: batch.id,
            revision,
            member,
            content: draft,
          });
        }
        return reply;
      } catch (cause) {
        setError(publisherError(cause));
        throw cause;
      }
    });
    if (result.ok && result.value?.draft) {
      setDraft(result.value.draft.content);
      setFacts(result.value.draft.input.facts);
      setTags(result.value.draft.content.hashtags.map((t) => `#${t}`).join(' '));
    }
    return result.ok;
  };
  const discard = () => {
    setDraft(value.content);
    setFacts(value.input.facts);
    setTags(value.content.hashtags.map((t) => `#${t}`).join(' '));
    setError('');
  };
  useDraftRegistration(dirty, save, discard);
  const generate = async () => {
    if (!(await save())) return;
    setError('');
    await state.perform(async () => {
      try {
        return await publicationCopy({
          kind: 'batch_generate',
          batch: batch.id,
          revision: batch.revision,
          member,
        });
      } catch (cause) {
        setError(publisherError(cause));
        throw cause;
      }
    });
  };
  const showPreview = async () => {
    const id = ++generation.current;
    setError('');
    try {
      const reply = await publicationCopy({ kind: 'render', content: draft });
      if (id === generation.current) setPreview(reply.description ?? '');
    } catch (cause) {
      if (id === generation.current) setError(publisherError(cause));
    }
  };
  return (
    <section className="publication-batch-tools" aria-label="本条发布文案">
      <header className="publication-tools-heading">
        <h3>本条发布文案</h3>
        {value.state === 'ready' && <StatusLabel tone="success">文案已就绪</StatusLabel>}
      </header>
      <p className="hint">
        {value.profile.material_mode
          ? materialModeLabels[value.profile.material_mode]
          : value.input.text_policy
            ? '统一 AI 文字清理'
            : sourceModeLabels[mode]}{' '}
        ·{' '}
        {value.profile.material_mode
          ? value.profile.material_mode === 'reuse_source'
            ? '原海报和名称，简介按需清理'
            : '原海报、名称和简介共同参考，生成三份新素材'
          : value.input.text_policy
            ? '逐条清理来源宣传与可选增强'
            : mode === 'source_original'
              ? '无需 AI 生成'
              : mode === 'source_with_channel'
                ? '文字 AI 清理原频道宣传'
                : '使用频道文案规则'}
      </p>
      {(value.input.text_policy ||
        (mode === 'source_with_channel' && !!value.input.source_metadata?.description?.trim())) && (
        <GenerationFee
          compact
          operations={
            value.profile.material_mode === 'ai_regenerate' ? ['title', 'cover'] : ['title']
          }
        />
      )}
      {(value.cleanup?.needs_review || value.description_state === 'manual') &&
        value.state === 'attention' && (
          <Button
            disabled={readOnly || state.busy || dirty}
            onClick={() =>
              void state.perform(
                () =>
                  publicationCopy({
                    kind: 'batch_cleanup_review',
                    batch: batch.id,
                    revision: batch.revision,
                    member,
                    fingerprint: value.fingerprint,
                  }),
                setError,
              )
            }
          >
            已核对，采用本条结果
          </Button>
        )}
      {value.state !== 'ready' && <p className="notice">{value.message || '文案待生成'}</p>}
      <fieldset disabled={readOnly || state.busy} className="publication-fields">
        <TextField
          label="本条发布标题"
          value={draft.title}
          onChange={(e) => {
            setPreview('');
            setDraft({ ...draft, title: e.target.value });
          }}
        />
        <TextArea
          label="本条说明正文"
          rows={4}
          value={draft.body}
          onChange={(e) => {
            setPreview('');
            setDraft({ ...draft, body: e.target.value });
          }}
        />
        <TextArea
          label="本条话题标签"
          rows={2}
          spellCheck={false}
          value={tags}
          hint={`公开话题标签 ${countPublicationHashtags(draft.title, draft.body, draft.hashtags)} / 60 个，包含标题和正文。`}
          onChange={(e) => {
            setTags(e.target.value);
            setPreview('');
            setDraft({ ...draft, hashtags: e.target.value.split(/[\s,，;；]+/u).filter(Boolean) });
          }}
        />
        {(value.input.text_policy || mode !== 'channel_rules') && (
          <TextArea
            label="本条后台关键词"
            rows={2}
            spellCheck={false}
            value={(draft.keywords ?? []).join(', ')}
            hint="逗号分隔，关键词不会拼入简介。"
            onChange={(event) =>
              setDraft({
                ...draft,
                keywords: event.target.value
                  .split(/[,，\n]/u)
                  .map((word) => word.trim())
                  .filter(Boolean),
              })
            }
          />
        )}
        {(value.input.text_policy || mode === 'channel_rules') && value.profile.ai_intro && (
          <TextArea
            label="本条真实剧情依据"
            rows={5}
            value={facts}
            hint="AI剧情导语至少需要30字真实依据。修改后先保存，再重试生成。"
            onChange={(e) => setFacts(e.target.value)}
          />
        )}
      </fieldset>
      <details className="publication-batch-evidence">
        <summary>原资料与处理记录</summary>
        {value.cleanup && <CleanupReportView draft={value} />}
        <SourceMetadataDetails
          materialMode={value.profile.material_mode}
          mode={mode}
          metadata={value.input.source_metadata}
          unified={!!value.input.text_policy}
        />
      </details>
      <div className="form-actions">
        {!readOnly && (
          <>
            <Button variant="primary" disabled={!dirty || state.busy} onClick={() => void save()}>
              保存本条文案
            </Button>
            <Button disabled={!dirty || state.busy} onClick={discard}>
              放弃本条修改
            </Button>
            <Button
              disabled={
                dirty ||
                state.busy ||
                (!value.input.text_policy &&
                  mode === 'channel_rules' &&
                  !(value.profile.ai_title || value.profile.ai_intro || value.profile.ai_tags))
              }
              onClick={() => void generate()}
            >
              {!value.input.source_metadata && (value.input.text_policy || mode !== 'channel_rules')
                ? '重新读取原资料'
                : '重新处理本条文案'}
            </Button>
          </>
        )}
        <Button disabled={state.busy} onClick={() => void showPreview()}>
          预览本条完整文案
        </Button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {preview && (
        <div className="publication-rendered">
          <p>{preview}</p>
          <small>
            <span translate="no">{new TextEncoder().encode(preview).length} / 5000</span> 字节 ·
            公开话题标签{' '}
            <span translate="no">{countPublicationHashtags(draft.title, preview)} / 60</span> 个
          </small>
        </div>
      )}
    </section>
  );
}
