import { theaterSchema } from './resource-library.ts';
import { aiPresetSchema } from './ai-channels.ts';
import { z } from 'zod';
import {
  sourceMetadataSchema,
  sourceModeSchema,
  resourceTextPolicySchema,
  materialModeSchema,
} from './source-metadata.ts';

export const titlePrefixSchema = z
  .string()
  .min(1)
  .max(80)
  .refine(
    (value) =>
      value.trim().length > 0 && Array.from(value).length <= 40 && !/[\p{Cc}<>{}#＃]/u.test(value),
    '固定开头须为1至40字，不能包含换行、话题标签或模板变量。',
  );

export const coverBadgeValues = [
  'HOT',
  'TOP_1',
  'VIRAL_ZH',
  'ONGOING_ZH',
  'COMPLETE_ZH',
  'NEW_ZH',
  'FULL',
  'FULL_EP',
  'NEW',
] as const;
export const coverBadgePolicyValues = ['AUTO', 'NONE', ...coverBadgeValues] as const;
export type CoverBadgePolicy = (typeof coverBadgePolicyValues)[number];

export const publicationProfileSchema = z
  .object({
    title_prefix: titlePrefixSchema.optional(),
    cover_badge_policy: z.enum(coverBadgePolicyValues).optional(),
    material_mode: materialModeSchema.optional(),
    generation_notes: z.string().max(4000).optional(),
    text_policy: resourceTextPolicySchema.optional(),
    append_template: z.boolean().optional(),
    resource_mode: sourceModeSchema.optional(),
    template: z.string().max(5000),
    fixed_tags: z.array(z.string().max(81)).max(60),
    tag_target: z.number().int().min(1).max(60),
    ai_title: z.boolean(),
    ai_intro: z.boolean(),
    ai_tags: z.boolean(),
  })
  .strict();
const revision = z.number().int().min(0).max(4294967295);
export const publicationSettingsSchema = z
  .object({
    version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    migration_sources: z.record(z.string(), sourceModeSchema).optional(),
    profiles: z.array(
      z
        .object({ scope: z.string(), revision, profile: publicationProfileSchema.nullable() })
        .strict(),
    ),
  })
  .strict();
export const publicationContentSchema = z
  .object({
    title: z.string(),
    body: z.string(),
    hashtags: z.array(z.string()).max(60),
    keywords: z.array(z.string()).optional(),
  })
  .strict();
export const cleanupReportSchema = z
  .object({
    version: z.literal(3).optional(),
    needs_review: z.boolean(),
    findings: z
      .array(
        z
          .object({
            field: z.enum(['title', 'body', 'hashtags', 'keywords']),
            original: z.string().max(20000),
            action: z.enum(['removed', 'replaced', 'review', 'retained']),
            replacement: z.string().max(1000).optional(),
            reason: z.string().max(1000),
          })
          .strict(),
      )
      .max(200),
  })
  .strict()
  .superRefine((report, context) => {
    report.findings.forEach((finding, index) => {
      if (
        (finding.action === 'replaced') !== (finding.replacement !== undefined) ||
        (finding.action === 'replaced' && report.version !== 3)
      )
        context.addIssue({
          code: 'custom',
          path: ['findings', index],
          message: '替换报告版本或替换内容不一致。',
        });
      if (finding.action === 'review' && !report.needs_review)
        context.addIssue({
          code: 'custom',
          path: ['findings', index],
          message: '待核对项目缺少核对状态。',
        });
    });
  });
export const publicationInputSchema = z
  .object({
    theater: theaterSchema.optional(),
    material_mode: materialModeSchema.optional(),
    text_policy: resourceTextPolicySchema.optional(),
    source_keywords_approval: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    source_id: z.string().default(''),
    source_mode: sourceModeSchema.optional(),
    source_metadata: sourceMetadataSchema.optional(),
    automation_policy: z.literal(1).optional(),
    title: z.string().max(20000),
    facts: z.string().max(20000),
    genre: z.enum(['live_action', 'animation', 'ai_animation']).nullable(),
    channel_id: z.string(),
    channel_name: z.string(),
  })
  .strict();
export const publicationBindingSchema = z
  .object({
    draft_id: z.string(),
    revision,
    channel_id: z.string(),
    profile_revision: revision,
  })
  .strict();
export const publicationDraftSchema = z
  .object({
    overlay_text: z.string().optional(),
    cover_badge: z.enum(coverBadgeValues).optional(),
    cover_path: z.string().optional(),
    poster_reference: z.string().optional(),
    cover_request: z
      .object({
        prompt_version: z.number().int().optional(),
        fingerprint: z.string(),
        key: z.string(),
        state: z.enum(['pending', 'received', 'failed', 'complete']),
        outcome: z
          .enum([
            'not_sent',
            'confirmed_pre_execution_rejected',
            'sent_outcome_unknown',
            'received_pending_install',
            'received_local_rule_rejected',
          ])
          .optional(),
        supersedes: z.string().optional(),
        upstream_request_id: z.string().optional(),
        ai_preset: aiPresetSchema.optional(),
        abandoned: z.boolean().optional(),
        source_sha256: z.string().optional(),
      })
      .strict()
      .optional(),
    cover_prompt: z.string().optional(),
    description_state: z
      .enum(['unchanged', 'cleaned', 'empty', 'review', 'generated', 'manual'])
      .optional(),
    cleanup: cleanupReportSchema.optional(),
    cleanup_reviewed: z.string().optional(),
    id: z.string(),
    revision,
    fingerprint: z.string(),
    profile_revision: revision,
    profile: publicationProfileSchema,
    input: publicationInputSchema,
    state: z.enum(['pending', 'generating', 'ready', 'attention', 'unknown']),
    content: publicationContentSchema,
    message: z.string(),
  })
  .strict();
const paidTargetSchema = z.enum(['draft_text', 'draft_cover', 'task_text', 'task_cover']);
export const paidRequestSchema = z
  .object({
    target: paidTargetSchema,
    key: z.string().min(1),
    upstream_request_id: z.string().nullish(),
    ai_preset: aiPresetSchema.optional(),
    image_fetch_state: z.enum(['available', 'unavailable']).optional(),
  })
  .strict();
export type PaidRequest = z.infer<typeof paidRequestSchema>;

export const publicationCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read') }).strict(),
  z
    .object({
      kind: z.literal('publish_cleaned'),
      job: z.string(),
      fingerprint: z.string(),
      visibility: z.enum(['private', 'unlisted', 'public']),
      audience: z.enum(['general', 'kids']),
      rights: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('paid_status'), job: z.string() }).strict(),
  z
    .object({
      kind: z.literal('resolve_paid'),
      job: z.string(),
      target: paidTargetSchema,
      key: z.string().min(1),
      retry: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batch_resolve_paid'),
      batch: z.string().min(1),
      revision: z.number().int().positive(),
      member: z.string().min(1),
      job: z.string().min(1),
      target: paidTargetSchema,
      key: z.string().min(1),
      retry: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal('inspect'), job: z.string() }).strict(),
  z.object({ kind: z.literal('use_original'), job: z.string() }).strict(),
  z.object({ kind: z.literal('use_video_frame'), job: z.string() }).strict(),
  z.object({ kind: z.literal('use_cover_as_reference'), job: z.string() }).strict(),
  z
    .object({
      kind: z.literal('review_cleanup'),
      job: z.string(),
      draft: z.string(),
      revision,
      fingerprint: z.string(),
    })
    .strict(),
  z.object({ kind: z.literal('preview_conversion'), job: z.string() }).strict(),
  z.object({ kind: z.literal('convert'), job: z.string(), fingerprint: z.string() }).strict(),
  z
    .object({
      kind: z.literal('batch_cleanup_review'),
      batch: z.string(),
      revision: z.number().int().positive(),
      member: z.string(),
      fingerprint: z.string(),
    })
    .strict(),
  z.object({ kind: z.literal('cancel') }).strict(),
  z
    .object({
      kind: z.literal('save'),
      scope: z.string(),
      revision,
      profile: publicationProfileSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('preview'),
      input: publicationInputSchema,
      profile: publicationProfileSchema,
    })
    .strict(),
  z.object({ kind: z.literal('render'), content: publicationContentSchema }).strict(),
  z.object({ kind: z.literal('apply'), job: z.string(), regenerate: z.boolean() }).strict(),
  z.object({ kind: z.literal('preview_keywords'), job: z.string() }).strict(),
  z
    .object({
      kind: z.literal('apply_keywords'),
      job: z.string(),
      regenerate: z.boolean(),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batch_generate'),
      batch: z.string(),
      revision: z.number().int().positive(),
      member: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batch_review'),
      batch: z.string(),
      revision: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batch_evidence'),
      batch: z.string(),
      revision: z.number().int().positive(),
      member: z.string(),
      facts: z.string().max(20000),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batch_edit'),
      batch: z.string(),
      revision: z.number().int().positive(),
      member: z.string(),
      content: publicationContentSchema,
    })
    .strict(),
]);
export type PublicationProfile = z.infer<typeof publicationProfileSchema>;
export type PublicationSettings = z.infer<typeof publicationSettingsSchema>;
export type PublicationContent = z.infer<typeof publicationContentSchema>;
export type PublicationDraft = z.infer<typeof publicationDraftSchema>;
export type PublicationCommand = z.infer<typeof publicationCommandSchema>;

export const sourceKeywordPlanSchema = z
  .object({
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    original_count: z.number().int().min(0).max(1000),
    original_length: z.number().int().min(0).max(2000000),
    upload_length: z.number().int().min(0).max(500),
    limit: z.literal(500),
    kept: z.array(z.string().max(2000)).max(1000),
    removed: z
      .array(
        z
          .object({
            keyword: z.string().max(2000),
            reason: z.enum(['empty', 'duplicate', 'invalid', 'reserved', 'limit']),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict()
  .refine(
    (plan) => plan.kept.length + plan.removed.length === plan.original_count,
    '关键词数量不一致',
  );
export type SourceKeywordPlan = z.infer<typeof sourceKeywordPlanSchema>;
