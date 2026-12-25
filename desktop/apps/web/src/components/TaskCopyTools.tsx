import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FileText } from 'lucide-react';
import type { Job, JobView } from '../../../../contracts/publisher';
import type {
  PublicationCommand,
  PublicationContent,
  PublicationDraft,
} from '../../../../contracts/publication-copy';
import { publicationCopy } from '../api/publication-copy';
import { publisherError } from '../api/publisher';
import { hasPublicationToReplace } from '../domain/publication-copy';
import type { PublisherState } from '../hooks/usePublisher';
import { Button, ConfirmationDialog, Notice } from './ui';
import '../styles/publication.css';

type ApplyCopy = Extract<PublicationCommand, { kind: 'apply' | 'use_original' }>;

export function TaskCopyTools({
  job,
  state,
  content,
  runEdit,
  adopted,
  disabled,
  dirty,
  keywordBlock,
  textBlocked,
  compact = false,
  children,
}: {
  job: JobView;
  state: PublisherState;
  content: PublicationContent;
  runEdit: <T>(
    operation: (latest: Job) => Promise<T>,
    unreview?: boolean,
  ) => Promise<T | undefined>;
  adopted: (job: Job) => void;
  disabled: boolean;
  dirty: boolean;
  keywordBlock: boolean;
  textBlocked: boolean;
  compact?: boolean;
  children: (tools: {
    apply: (command: ApplyCopy, trigger: HTMLElement) => void;
    exceptions: ReactNode;
  }) => ReactNode;
}) {
  const [replace, setReplace] = useState<ApplyCopy | null>(null);
  const [copyError, setCopyError] = useState('');
  const [keywordError, setKeywordError] = useState(false);
  const [inspectError, setInspectError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState<PublicationDraft | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const inspect = Boolean(
    job.text_policy &&
    job.publication &&
    (!job.text_approval_valid || textBlocked) &&
    !job.upload_locked &&
    !job.youtube_id,
  );
  useEffect(() => {
    let current = true;
    setDraft(null);
    setInspectError('');
    if (inspect) {
      void publicationCopy({ kind: 'inspect', job: job.id }).then(
        (reply) => {
          if (current) setDraft(reply.draft);
        },
        (cause: unknown) => {
          if (current) setInspectError(publisherError(cause));
        },
      );
    }
    return () => {
      current = false;
    };
  }, [inspect, job.id, job.publication?.revision, job.publication?.draft_id, refresh]);

  const execute = async (command: ApplyCopy) => {
    const reply = await runEdit(async () => {
      try {
        return await publicationCopy(command);
      } catch (cause) {
        if (
          state.snapshot?.workspace_features.includes('source_keywords_adjustment_v1') &&
          typeof cause === 'object' &&
          cause !== null &&
          'code' in cause &&
          cause.code === 'source_tags_limit'
        ) {
          setKeywordError(true);
        } else setCopyError(publisherError(cause));
        setReplace(null);
        return null;
      }
    }, true);
    if (reply?.job) {
      adopted(reply.job);
      setReplace(null);
      setKeywordError(false);
    }
  };
  const trimKeywords = async () => {
    setKeywordError(true);
    const reply = await runEdit(async () => {
      const plan = (await publicationCopy({ kind: 'preview_keywords', job: job.id }))
        .keyword_adjustment;
      if (!plan) throw new Error('未取得关键词整理方案，请重新检查。');
      return publicationCopy({
        kind: 'apply_keywords',
        job: job.id,
        fingerprint: plan.fingerprint,
        regenerate: false,
      });
    }, true);
    if (!reply) return;
    setKeywordError(false);
    if (reply.job) adopted(reply.job);
    if (reply.draft) setDraft(reply.draft);
  };
  const review = async (seen: PublicationDraft) => {
    const result = await state.perform(
      () =>
        publicationCopy({
          kind: 'review_cleanup',
          job: job.id,
          draft: seen.id,
          revision: seen.revision,
          fingerprint: seen.fingerprint,
        }),
      undefined,
      state.snapshot?.account.session_scope ?? undefined,
    );
    if (result.ok && result.value.job) adopted(result.value.job);
    else setRefresh((value) => value + 1);
  };
  const pendingManual = draft?.state === 'pending' && draft.profile.material_mode && !draft.cleanup;
  const reviewContent = pendingManual
    ? { title: job.title, body: job.description, hashtags: job.hashtags, keywords: job.source_tags }
    : draft?.content;
  const needsReview =
    inspect &&
    draft &&
    (pendingManual ||
      draft.state === 'attention' ||
      (draft.state === 'ready' &&
        (textBlocked || draft.description_state === 'manual' || draft.cleanup?.needs_review))) &&
    reviewContent?.title.trim();
  const showKeywords = keywordBlock || keywordError;
  return (
    <>
      {children({
        apply: (command, element) => {
          trigger.current = element;
          if (dirty) {
            void execute(command);
            return;
          }
          if (hasPublicationToReplace(job, content)) setReplace(command);
          else void execute(command);
        },
        exceptions: (
          <>
            {inspectError && (
              <Notice tone="error">
                {inspectError}{' '}
                <Button onClick={() => setRefresh((value) => value + 1)}>重新读取待核对文案</Button>
              </Notice>
            )}
            {needsReview && draft && reviewContent && (
              <section className={compact ? 'quick-review-bar' : undefined} aria-label="待核对文案">
                {compact ? (
                  <>
                    <div className="quick-review-copy">
                      <span>请确认采用上方标题与简介后发布</span>
                      {draft.cleanup?.findings
                        .filter((item) => item.action === 'review')
                        .map((item, index) => (
                          <small key={index}>
                            {item.original} · {item.reason}
                          </small>
                        ))}
                    </div>
                    <Button
                      id="job-review-text"
                      disabled={disabled || dirty}
                      onClick={() => void review(draft)}
                    >
                      确认采用当前文字
                    </Button>
                  </>
                ) : (
                  <>
                    <p>请核对本次采用的标题、简介和标签。</p>
                    <strong>{reviewContent.title}</strong>
                    <p>{reviewContent.body}</p>
                    {!!reviewContent.hashtags.length && <p>{reviewContent.hashtags.join(' ')}</p>}
                    {!!reviewContent.keywords?.length && (
                      <p>后台关键词：{reviewContent.keywords.join('、')}</p>
                    )}
                    {draft.cleanup?.findings
                      .filter((item) => item.action === 'review')
                      .map((item, index) => (
                        <p key={index}>
                          {item.original} · {item.reason}
                        </p>
                      ))}
                    <Button
                      id="job-review-text"
                      disabled={disabled || dirty}
                      onClick={() => void review(draft)}
                    >
                      确认采用当前文字
                    </Button>
                  </>
                )}
              </section>
            )}
            {showKeywords && (
              <Button
                id="job-trim-keywords"
                disabled={disabled || dirty}
                onClick={() => void trimKeywords()}
              >
                自动裁剪超限关键词
              </Button>
            )}
          </>
        ),
      })}
      {copyError && (
        <ConfirmationDialog
          title="文案操作未完成"
          icon={<FileText size={20} aria-hidden="true" />}
          className="publication-feedback-dialog"
          busy={false}
          cancel={() => setCopyError('')}
          cancelLabel="关闭"
          returnFocus={trigger.current}
        >
          <Notice tone="error">{copyError}</Notice>
        </ConfirmationDialog>
      )}
      {replace && (
        <ConfirmationDialog
          title="确认更新已有文案"
          busy={state.busy}
          cancel={() => setReplace(null)}
          confirmLabel="继续更新"
          confirm={() => void execute(replace)}
          returnFocus={trigger.current}
        >
          <p>新的处理结果可能替换现有发布文案。</p>
          {state.error && <Notice tone="error">{state.error}</Notice>}
        </ConfirmationDialog>
      )}
    </>
  );
}
