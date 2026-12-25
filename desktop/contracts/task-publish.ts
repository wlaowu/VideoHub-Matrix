import { z } from 'zod';
import { jobSchema } from './publisher';
import { publishPreflightSchema } from './publish-preflight';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const taskPublishGuardSchema = z
  .object({
    job_id: z.string().min(1),
    google_account_id: z.string(),
    channel_id: z.string().min(1),
    audience: z.enum(['kids', 'general']),
    visibility: jobSchema.shape.visibility,
    draft_id: z.string().nullable(),
    draft_revision: z.number().int().nonnegative().nullable(),
    text_digest: digest,
    cover_digest: digest,
    state_digest: digest,
  })
  .strict();

const ready = z
  .object({
    ready: z.literal(true),
    job: jobSchema,
    guard: taskPublishGuardSchema,
    rendered_description: z.string(),
    cover_data_url: z
      .string()
      .regex(/^data:image\/(?:jpeg|png|webp);base64,/)
      .nullable(),
  })
  .strict();
export const taskPublishPreviewSchema = z.discriminatedUnion('ready', [
  ready,
  publishPreflightSchema.options[1],
]);
export type TaskPublishGuard = z.infer<typeof taskPublishGuardSchema>;
export type ReadyTaskPublish = z.infer<typeof ready>;
