import { theaterSchema } from './resource-library.ts';
import {
  publicationDraftSchema,
  publicationProfileSchema,
  publicationSettingsSchema,
} from './publication-copy.ts';
import { z } from 'zod';
import { sourceModeSchema, materialModeSchema } from './source-metadata.ts';

const genre = z.enum(['live_action', 'animation', 'ai_animation']).nullable();
const durationBoundary = z.number().int().min(60).max(86400).multipleOf(60).nullable();
export const automationSelectionPolicySchema = z
  .object({
    hot_percent: z.number().int().min(0).max(100),
    min_duration_seconds: durationBoundary.default(null),
    max_duration_seconds: durationBoundary.default(null),
  })
  .strict()
  .refine(
    (value) =>
      value.min_duration_seconds == null ||
      value.max_duration_seconds == null ||
      value.min_duration_seconds <= value.max_duration_seconds,
    { message: '最短时长须小于等于最长时长。', path: ['max_duration_seconds'] },
  );
export type AutomationSelectionPolicy = z.infer<typeof automationSelectionPolicySchema>;
const selectionEvidenceSchema = z
  .object({
    catalog_published_at: z.iso.datetime({ offset: false }).nullable().optional(),
    first_ingested_at: z.iso.datetime({ offset: false }).nullable().optional(),
    version: z.literal(1),
    policy: automationSelectionPolicySchema,
    inherited: z.boolean(),
    phase: z.number().int().min(0).max(99),
    duration_seconds: z.number().int().nonnegative().safe().nullable(),
    source_lane: z.enum(['hot', 'fresh']),
  })
  .strict()
  .refine(
    (value) =>
      (value.policy.hot_percent !== 0 || value.source_lane === 'fresh') &&
      (value.policy.hot_percent !== 100 || value.source_lane === 'hot') &&
      ((value.policy.min_duration_seconds == null && value.policy.max_duration_seconds == null) ||
        (value.duration_seconds != null &&
          value.duration_seconds > 0 &&
          (value.policy.min_duration_seconds == null ||
            value.duration_seconds >= value.policy.min_duration_seconds) &&
          (value.policy.max_duration_seconds == null ||
            value.duration_seconds <= value.policy.max_duration_seconds))),
    '选片策略与时长证据不一致。',
  );
export const automationChannelSchema = z
  .object({
    theater: theaterSchema.optional(),
    selection_override: automationSelectionPolicySchema.nullable().optional(),
    account_id: z.string().min(1),
    channel_id: z.string().min(1),
    application_id: z.string().default(''),
    account_label: z.string().default(''),
    channel_name: z.string().default(''),
    target: z.number().int().min(1).max(50),
    genre,
    visibility: z.enum(['private', 'unlisted', 'public']),
    audience: z.enum(['', 'kids', 'general']),
  })
  .strict();
export const automationConfigSchema = z
  .object({
    selection_defaults: automationSelectionPolicySchema.nullable().optional(),
    channels: z
      .array(automationChannelSchema)
      .max(50)
      .refine((channels) => new Set(channels.map((c) => c.channel_id)).size === channels.length),
  })
  .strict();
export const resourceSnapshotSchema = z
  .object({
    theater: theaterSchema.optional(),
    id: z.string(),
    url: z.string(),
    title: z.string(),
    description: z.string(),
    thumbnail: z.string(),
    published_at: z.string(),
    fetched_at: z.string(),
  })
  .strict();
export const automationMemberSchema = z
  .object({
    selection: selectionEvidenceSchema.nullable().optional(),
    id: z.string(),
    target: automationChannelSchema,
    resource: resourceSnapshotSchema,
    lane: z.string(),
    reason: z.string(),
    job_id: z.string().nullable(),
    state: z.enum(['pending', 'running', 'done', 'attention', 'deferred', 'released']),
    message: z.string(),
    cursor_advanced: z.boolean(),
    upload_recovery: z.enum(['bound_video', 'requires_approval']).optional(),
    job_fingerprint: z.string().nullable().optional(),
    publication: publicationDraftSchema.optional(),
    publication_genre: genre.optional(),
    publication_confirmed: z.boolean().optional(),
  })
  .strict();
const pipelineSchema = z
  .object({
    version: z.union([z.literal(2), z.literal(3)]),
    settings_fingerprint: z.string(),
    retry_not_before: z.record(z.string(), z.number().nonnegative()).default({}),
    retries: z.record(z.string(), z.number().int().min(0).max(255)).default({}),
    check_seconds: z.record(z.string(), z.number().nonnegative()).default({}),
    replacements: z.array(automationMemberSchema).max(500),
    attempts: z
      .array(
        z
          .object({
            slot: z.string(),
            resource: z.string(),
            job: z.string().nullable(),
            code: z.string(),
            message: z.string(),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict()
  .refine(
    (pipeline) =>
      pipeline.version === 3 || Object.values(pipeline.retries).every((count) => count <= 2),
  );
export const automationBatchSchema = z
  .object({
    theater: theaterSchema.optional(),
    selection_config: automationConfigSchema.nullable().optional(),
    id: z.string(),
    request_id: z.string().default(''),
    revision: z.number().int().positive(),
    digest: z.string(),
    state: z.enum(['preview', 'countdown', 'running', 'paused', 'attention', 'completed', 'ended']),
    created_at: z.number(),
    expires_at: z.number(),
    algorithm: z.number().int().min(1).max(2),
    publication_version: z.literal(1).optional(),
    pipeline: pipelineSchema.optional(),
    seed: z.string(),
    scope: z.string(),
    members: z.array(automationMemberSchema).max(500),
    blocked_accounts: z.array(z.string()),
    message: z.string(),
    requested: z.number().int(),
    warnings: z.array(z.string()).default([]),
    manual_retry: z
      .object({
        members: z.array(z.string()).min(1).max(500),
        return_state: z.enum(['running', 'paused', 'attention', 'ended']),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((batch, context) => {
    if (batch.algorithm !== 2) return;
    if (!batch.selection_config) {
      context.addIssue({
        code: 'custom',
        path: ['selection_config'],
        message: '本批缺少冻结的选片配置。',
      });
    }
    const members = [...batch.members, ...(batch.pipeline?.replacements ?? [])];
    for (const member of members) {
      if (member.lane !== 'resume' && !member.selection) {
        context.addIssue({
          code: 'custom',
          path: ['members'],
          message: '本批缺少选片规则和时长证据。',
        });
      }
    }
  });
export const resourceUsageSchema = z
  .object({
    theater: theaterSchema.optional(),
    resource_id: z.string(),
    job_id: z.string().nullable(),
    channel_id: z.string(),
    state: z.enum([
      'assigned',
      'downloading',
      'downloaded',
      'uploading',
      'published',
      'attention',
      'deleted',
    ]),
    message: z.string(),
  })
  .strict();
export const automationSnapshotSchema = z
  .object({
    source_access: z
      .object({
        streak: z.number().int().min(0).max(3),
        pinned: z.string().min(1).nullable(),
        replacements: z.number().int().min(0).max(1000),
      })
      .strict()
      .optional(),
    source_skip: z
      .object({
        job: z.string().min(1),
        mode: z.enum(['replace', 'release', 'limit', 'protected']),
      })
      .strict()
      .optional(),
    recovery_wait: z
      .object({
        stage: z.enum(['platform', 'channel', 'service', 'upload']),
        seconds_left: z.number().int().nonnegative(),
        affected: z.number().int().positive(),
      })
      .strict()
      .optional(),
    config: automationConfigSchema,
    batch: automationBatchSchema.nullable(),
    usage: z.array(resourceUsageSchema),
    daily: z.array(
      z
        .object({
          channel_id: z.string(),
          target: z.number().int(),
          uploaded: z.number().int().nonnegative(),
          unknown: z.number().int().nonnegative(),
          reserved: z.number().int().nonnegative(),
          external: z.number().int().nonnegative(),
          remaining: z.number().int().nonnegative(),
        })
        .strict(),
    ),
    day: z.string(),
    trusted_time: z.boolean(),
    preparing: z.boolean(),
    preparation_request: z.string().nullable().optional(),
    seconds_left: z.number().int().nonnegative(),
  })
  .strict();
const baseline = z
  .object({
    channel_id: z.string(),
    count: z.number().int().min(0).max(10000),
    acknowledge_unknown: z.boolean(),
  })
  .strict();
export const automationCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('job_batch'), job: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('preparation_progress'),
      request: z.uuid(),
      scope: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.literal('publish_original'),
      request: z.uuid(),
      scope: z.string().min(1),
      resource: z.string(),
      account: z.string().min(1),
      channel: z.string().min(1),
      visibility: z.enum(['private', 'public', 'unlisted']),
      audience: z.enum(['kids', 'general']),
      rights: z.literal(true),
      reviewed: z.literal(true),
    })
    .strict(),
  z
    .object({
      kind: z.literal('retry'),
      id: z.string().min(1),
      revision: z.number().int().positive(),
      members: z
        .array(z.string().min(1))
        .min(1)
        .max(500)
        .refine((ids) => new Set(ids).size === ids.length),
    })
    .strict(),
  z
    .object({
      kind: z.literal('save_strategy'),
      scope: z.string().min(1),
      expected: automationConfigSchema,
      config: automationConfigSchema,
      revision: z.number().int().nonnegative(),
      profile: publicationProfileSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('direct_publish'),
      theater: theaterSchema,
      scope: z.string().min(1),
      request: z.uuid(),
      resource: z.string().min(1),
      account: z.string().min(1),
      channel: z.string().min(1),
    })
    .strict(),
  z.object({ kind: z.literal('save'), config: automationConfigSchema }).strict(),
  z
    .object({
      kind: z.literal('prepare'),
      pipeline_version: z.union([z.literal(2), z.literal(3)]).optional(),
      request: z.uuid(),
      scope: z.string().min(1),
    })
    .strict(),
  z.object({ kind: z.literal('cancel_preparation'), request: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('confirm'),
      id: z.string(),
      revision: z.number().int().positive(),
      digest: z.string(),
      rights: z.boolean(),
      reviewed: z.boolean(),
      baselines: z.array(baseline).max(50),
    })
    .strict(),
  z
    .object({
      kind: z.enum(['skip_challenged', 'defer_source']),
      id: z.string().min(1),
      scope: z.string().min(1),
      job: z.string().min(1),
      revision: z.number().int().positive(),
      release: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('control'),
      id: z.string(),
      revision: z.number().int().positive(),
      action: z.enum(['cancel', 'pause', 'resume', 'end']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('manual'),
      theater: theaterSchema.optional(),
      material_mode: materialModeSchema.optional(),
      source_mode: sourceModeSchema.optional(),
      request: z.uuid(),
      scope: z.string().min(1),
      resource: z.string(),
      account: z.string().min(1),
      channel: z.string().min(1),
    })
    .strict(),
]);
export const automationPreparationSchema = z
  .object({
    request: z.uuid(),
    stage: z.enum(['checking', 'catalog', 'source_check', 'metadata', 'materials', 'finalizing']),
    processed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().nullable(),
    catalog_pages: z.number().int().nonnegative(),
    catalog_count: z.number().int().nonnegative(),
    screening: z
      .object({
        skipped: z.number().int().nonnegative(),
        round: z.number().int().positive().optional(),
        high_restriction: z.boolean().optional(),
        timed_out: z.number().int().nonnegative().optional(),
        probe_seconds: z.number().int().min(1).max(60).optional(),
        consecutive_blocked: z.number().int().min(0).max(100).optional(),
        challenged: z.number().int().nonnegative(),
        denied: z.number().int().nonnegative(),
      })
      .strict()
      .optional(),
    channel: z.string().nullable(),
    resource: z.string().nullable(),
  })
  .strict();
export const automationReplySchema = z
  .object({
    automation: automationSnapshotSchema,
    job_id: z.string().nullable(),
    preparation_progress: automationPreparationSchema.nullable().optional(),
    publication_settings: publicationSettingsSchema.optional(),
  })
  .strict();
export type AutomationCommand = z.infer<typeof automationCommandSchema>;
export type AutomationChannel = z.infer<typeof automationChannelSchema>;
export type AutomationConfig = z.infer<typeof automationConfigSchema>;
export type AutomationBatch = z.infer<typeof automationBatchSchema>;
export type AutomationSnapshot = z.infer<typeof automationSnapshotSchema>;
export type ResourceUsage = z.infer<typeof resourceUsageSchema>;
export type AutomationPreparation = z.infer<typeof automationPreparationSchema>;
