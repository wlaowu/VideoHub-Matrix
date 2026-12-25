import { theaterSchema } from './resource-library.ts';
import { aiChannelsSchema, aiChannelsStatusSchema, aiPresetSchema } from './ai-channels.ts';
import { publicationBindingSchema } from './publication-copy.ts';
import { z } from 'zod';
import {
  sourceMetadataSchema,
  sourceModeSchema,
  materialModeSchema,
  resourceTextPolicySchema,
} from './source-metadata.ts';
import { automationSnapshotSchema, resourceSnapshotSchema } from './resource-automation.ts';
import { youtubeImageSchema } from './resource-library.ts';

export const accountStatusSchema = z
  .object({
    workspace_provider: z.literal('youtube').optional(),
    profile_key: z.string().nullable(),
    session_scope: z.string().nullable().optional(),
    logged_in: z.boolean(),
    has_saved_session: z.boolean(),
    online: z.boolean(),
    message: z.string(),
    legacy_available: z.boolean(),
    legacy_source_required: z.boolean().default(false),
    expires_at: z.string().nullable(),
    account: z.object({ id: z.string(), email: z.string() }).strict().nullable(),
    access: z
      .object({
        state: z.enum(['registered', 'active', 'suspended']),
        expiresAt: z.string().nullable(),
        operatorExempt: z.boolean(),
        canStart: z.boolean(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type AccountStatus = z.infer<typeof accountStatusSchema>;
export const jobStateSchema = z.enum([
  'draft',
  'queued',
  'running',
  'waiting',
  'ready',
  'paused',
  'error',
  'done',
]);
export const stageSchema = z.enum([
  '',
  'download',
  'reference',
  'text',
  'cover',
  'creating',
  'uploading',
  'uploaded',
  'thumbnail',
  'processing',
  'publishing',
  'complete',
]);
export const actionSchema = z.enum([
  'download',
  'reference',
  'text',
  'cover',
  'prepare',
  'upload',
  'resource_publish',
]);
export type Action = z.infer<typeof actionSchema>;
export const batchActionSchema = z.enum(['prepare', 'upload', 'resume']);
export type BatchAction = z.infer<typeof batchActionSchema>;
export const recoveryInspectionSchema = z
  .object({
    ticket: z.string(),
    video_id: z.string(),
    title: z.string(),
    channel_id: z.string(),
    visibility: z.literal('private'),
    duration: z.string(),
  })
  .strict();
export type RecoveryInspection = z.infer<typeof recoveryInspectionSchema>;
const visibility = z.enum(['private', 'unlisted', 'public']);
const generationRequest = z
  .object({
    prompt_version: z.number().int().nonnegative().default(0),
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
  .strict();
const platformReceipt = z
  .object({
    requestId: z.string(),
    taskId: z.string(),
    operation: z.enum(['title', 'cover', 'avatar', 'banner']),
    state: z.enum(['prepared', 'queued', 'running', 'succeeded', 'failed', 'unknown']),
    mode: z.enum(['unpriced', 'trial', 'exempt', 'live']),
    chargedCredits: z.number().int().nonnegative(),
  })
  .passthrough();
const bounds = z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number().int()]);
export const jobSchema = z
  .object({
    // Allows the UI to hot-reload while the previous Rust process awaits a safe restart.
    theater: theaterSchema.optional(),
    overlay_text: z.string().optional(),
    archived: z.boolean().default(false),
    material_mode: materialModeSchema.optional(),
    text_policy: resourceTextPolicySchema.optional(),
    cleanup_approval: z.string().optional(),
    publish_enqueue_nonce: z.string().optional(),
    // Persisted by the native upload transaction, including verified completion.
    upload_reset_nonce: z
      .string()
      .regex(/^[0-9a-f]{32}$/)
      .optional(),
    source_mode: sourceModeSchema.optional(),
    original_publication: z
      .object({ request: z.string(), settings_fingerprint: z.string() })
      .strict()
      .optional(),
    source_metadata: sourceMetadataSchema.optional(),
    source_cover_path: z.string().optional(),
    source_download_mismatch: z.boolean().optional(),
    source_tags: z.array(z.string()).optional(),
    resource: resourceSnapshotSchema.optional(),
    automation_member: z.string().optional(),
    id: z.string(),
    name: z.string(),
    state: jobStateSchema,
    message: z.string(),
    progress: z.number(),
    title: z.string(),
    description: z.string(),
    hashtags: z.array(z.string()).default([]),
    publication: publicationBindingSchema.optional(),
    publication_required: z.boolean().default(false),
    facts: z.string(),
    cover_prompt: z.string(),
    source_url: z.string(),
    source_title: z.string(),
    video_path: z.string(),
    cover_path: z.string(),
    reference_path: z.string(),
    channel_id: z.string(),
    google_account_id: z.string(),
    visibility,
    audience: z.enum(['', 'kids', 'general']),
    rights: z.boolean(),
    reviewed: z.boolean(),
    youtube_id: z.string(),
    stage: stageSchema,
    created: z.number(),
    work_dir: z.string(),
    resolution: z.string(),
    duration: z.number().nullable(),
    views: z.number().nullable(),
    demo: z.boolean(),
    owner_id: z.string().nullable(),
    product_id: z.string().nullable(),
    history: z.array(
      z
        .object({ at: z.number(), state: jobStateSchema, stage: stageSchema, message: z.string() })
        .strict(),
    ),
    action: actionSchema.nullable(),
    error_code: z.string(),
    run_started_at: z.number(),
    stage_started_at: z.number(),
    stage_timeout: z.number(),
    stage_index: z.number(),
    stage_count: z.number(),
    progress_known: z.boolean(),
    ai_requests: z.record(z.string(), generationRequest),
    platform_ai_requests: z.record(z.string(), platformReceipt).optional(),
    actual_visibility: visibility.nullable(),
    cover_uploaded: z.boolean(),
  })
  .strict();
export type Job = z.infer<typeof jobSchema>;
export const jobEditSchema = jobSchema
  .pick({
    material_mode: true,
    title: true,
    source_mode: true,
    source_tags: true,
    description: true,
    hashtags: true,
    facts: true,
    cover_prompt: true,
    channel_id: true,
    google_account_id: true,
    visibility: true,
    audience: true,
    rights: true,
    reviewed: true,
  })
  .partial()
  .extend({ hashtags: z.array(z.string()).optional() })
  .extend({ publication_required: z.boolean().optional() })
  .strict();
export type JobEdit = z.infer<typeof jobEditSchema>;
const decimalBytes = z.string().regex(/^(0|[1-9][0-9]*)$/);
const transferMetricsSchema = z
  .object({
    measurement_version: z.union([z.literal(1), z.literal(2)]).default(1),
    direction: z.enum(['download', 'upload']),
    transfer_active: z.boolean().default(false),
    received_bytes: decimalBytes.nullable(),
    total_bytes: decimalBytes.nullable(),
    total_estimated: z.boolean().default(false),
    local_bytes: decimalBytes.nullable(),
    speed_bps: z.number().finite().nonnegative().nullable(),
    average_bps: z.number().finite().nonnegative().nullable(),
    eta_seconds: z.number().finite().nonnegative().nullable(),
    updated_at: z.number().finite().nonnegative(),
    confirmed_at: z.number().finite().nonnegative().nullable(),
    retry: z.number().int().nonnegative(),
    retry_at: z.number().finite().nonnegative().nullable(),
    warning: z.boolean(),
  })
  .strict()
  .nullable();

export const processDetailsSchema = z
  .object({
    steps: z
      .array(
        z
          .object({
            stage: stageSchema,
            started_at: z.number().finite().nonnegative(),
            ended_at: z.number().finite().nonnegative().nullable(),
            state: z.enum(['running', 'complete', 'paused', 'failed']),
            message: z.string(),
            transfer: transferMetricsSchema,
          })
          .strict(),
      )
      .max(80),
    transfer: transferMetricsSchema,
    cleanup: z
      .object({
        state: z.enum(['scheduled', 'retained', 'cleaned']),
        due_at: z.number().finite().nonnegative().nullable(),
        message: z.string(),
        attempts: z.number().int().nonnegative().default(0),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ProcessDetails = z.infer<typeof processDetailsSchema>;
export const jobViewSchema = jobSchema.extend({
  batch_owned: z.boolean().optional(),
  text_approval_valid: z.boolean().optional(),
  video_available: z.boolean().optional(),
  cover_available: z.boolean().optional(),
  upload_locked: z.boolean(),
  process: processDetailsSchema.optional(),
});
export type JobView = z.infer<typeof jobViewSchema>;
export const archiveJobsSchema = z
  .object({
    ids: z
      .array(z.string().regex(/^[a-fA-F0-9]{32}$/))
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length),
    archived: z.boolean(),
  })
  .strict();
const channel = z
  .object({
    id: z.string(),
    name: z.string(),
    account_id: z.string(),
    account_label: z.string(),
    thumbnail_url: youtubeImageSchema.optional(),
  })
  .strict();
const healthPart = z.object({ ok: z.boolean(), message: z.string() }).strict();
export const serviceSettingsSchema = z
  .object({
    local_video_dir: z.string().optional(),
    local_video_notice: z.string().optional(),
    output_dir: z.string(),
    proxy: z.string(),
    text_provider: z.enum(['local', 'api', 'platform']),
    text_model: z.string(),
    image_model: z.string(),
    ai_base_url: z.string(),
    channels: z.array(channel),
    selected_channel: z.string(),
    channel_theater: z
      .object({ channel_id: z.string(), theater: theaterSchema })
      .strict()
      .optional(),
    channel_audience: z
      .object({ channel_id: z.string().min(1), audience: z.enum(['kids', 'general']) })
      .strict()
      .optional(),
    google_accounts: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          channels: z.array(channel),
          state: z.enum(['connected', 'expired', 'disconnected']),
          updated_at: z.number(),
        })
        .strict(),
    ),
    selected_google_account: z.string(),
    google_binding_released: z.boolean().optional(),
    selected_google_application: z.string().default(''),
    google_removals: z.array(z.string()).default([]),
    google_notice: z.string(),
    ffmpeg_path: z.string(),
    google_needs_channel: z.boolean(),
    channel_branding: z
      .object({
        id: z.string(),
        name: z.string(),
        style: z.string(),
        output_dir: z.string(),
        requests: z.record(z.string(), generationRequest),
        platform_ai_requests: z.record(z.string(), platformReceipt).optional(),
        state: z.string(),
        asset: z.string(),
        active_asset: z.string(),
        started_at: z.number(),
        message: z.string(),
        avatar_path: z.string(),
        banner_path: z.string(),
        banner_needs_refresh: z.boolean(),
        banner_safe_layout: z
          .object({
            version: z.literal(1),
            safe_box: bounds,
            text_box: bounds.nullable(),
            avatar_box: bounds.nullable(),
          })
          .strict()
          .nullable()
          .optional(),
        banner_local_revision: z.string().optional(),
      })
      .strict()
      .nullable(),
    ai_channels: aiChannelsSchema.optional(),
    ai_channel_status: aiChannelsStatusSchema.optional(),
    ai_health: z
      .object({
        checked_at: z.number(),
        signature: z.array(z.string()),
        state: z.string(),
        text: healthPart,
        image: healthPart,
      })
      .strict()
      .nullable(),
    ai_last_generation: z
      .object({ step: z.string(), state: z.string(), code: z.string(), at: z.number() })
      .strict()
      .nullable(),
    diagnostics: z
      .object({
        checked_at: z.number(),
        checks: z.array(healthPart.extend({ name: z.string() })),
        text_models: z.array(z.string()),
        image_models: z.array(z.string()),
      })
      .strict()
      .nullable(),
    google_status_sync: z.boolean(),
    google_status_notice: z.string(),
    google_status_synced_at: z.number().nullable(),
    google_status_attempted: z.boolean(),
    google_status_destination: z.string(),
    google_status_key_fingerprint: z.string(),
    publisher_installation_id: z.string(),
    legacy_claim_fingerprint: z.string(),
  })
  .strict();
export type ServiceSettings = z.infer<typeof serviceSettingsSchema>;
export const serviceEditSchema = serviceSettingsSchema
  .pick({
    proxy: true,
    text_provider: true,
    text_model: true,
    image_model: true,
    selected_channel: true,
    channel_theater: true,
    channel_audience: true,
    ai_base_url: true,
    ai_channels: true,
  })
  .partial();
export type ServiceEdit = z.infer<typeof serviceEditSchema>;
export const googleAuthorizationSchema = z
  .object({
    waiting: z.boolean(),
    phase: z.string(),
    expires_at: z.number(),
    attempt_id: z.string().nullable().default(null),
    result: z
      .discriminatedUnion('state', [
        z
          .object({ state: z.literal('connected'), attempt_id: z.string(), account_id: z.string() })
          .strict(),
        z
          .object({ state: z.literal('error'), attempt_id: z.string(), message: z.string() })
          .strict(),
        z.object({ state: z.literal('cancelled'), attempt_id: z.string() }).strict(),
      ])
      .nullable()
      .default(null),
    failure: z
      .object({
        stage: z.enum(['callback', 'token_exchange', 'channels', 'save_account']),
        kind: z.enum(['network', 'service', 'validation', 'local']),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export const googleSetupSchema = z
  .object({
    state: z.enum([
      'idle',
      'waiting',
      'received',
      'complete',
      'error',
      'cancelled',
      'timeout',
      'ambiguous',
    ]),
    message: z.string(),
    seconds_left: z.number().nonnegative(),
    attempt_id: z.string().nullable(),
    request_id: z.string().nullable().default(null),
  })
  .strict();
export const publisherSnapshotSchema = z
  .object({
    account: accountStatusSchema,
    workspace_ready: z.boolean(),
    direct_branding: z.boolean().optional(),
    automation: automationSnapshotSchema.nullable().default(null),
    workspace_features: z.array(z.string()).default([]),
    background_work: z.object({ tasks: z.boolean(), branding: z.boolean() }).strict(),
    jobs: z.array(jobViewSchema),
    settings: serviceSettingsSchema.nullable(),
    active: z.string().nullable(),
    has_api_key: z.boolean(),
    has_google_client: z.boolean(),
    google_applications: z
      .array(
        z.object({ client_id: z.string(), label: z.string(), updated_at: z.number() }).strict(),
      )
      .default([]),
    google_setup: googleSetupSchema.nullable().default(null),
    execution_error: z.object({ code: z.string(), message: z.string() }).strict().nullable(),
    background_error: z.object({ code: z.string(), message: z.string() }).strict().nullable(),
    google_authorization: googleAuthorizationSchema.nullable(),
  })
  .strict();
export type PublisherSnapshot = z.infer<typeof publisherSnapshotSchema>;
export const logoutSchema = z
  .object({ local_cleared: z.boolean(), remote_revoked: z.boolean(), message: z.string() })
  .strict();
export const claimSchema = z
  .object({ imported: z.number().int().nonnegative(), already_claimed: z.boolean() })
  .strict();

export type { PublishPreflight } from './publish-preflight.ts';
