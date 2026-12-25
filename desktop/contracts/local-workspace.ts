import { z } from 'zod';

export const localIdsSchema = z
  .array(z.string().regex(/^[a-fA-F0-9]{32}$/))
  .min(1)
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length);
export const localVideoCandidateSchema = z
  .object({
    id: z.string(),
    directory: z.string(),
    path: z.string(),
    name: z.string(),
    size: z.string().regex(/^\d+$/),
    modified: z.string().regex(/^\d+$/),
    state: z.enum(['new', 'missing', 'imported', 'ignored', 'deleted']),
    ready: z.boolean(),
    message: z.string(),
    job_id: z.string().nullable(),
    observed_at: z.number().finite(),
    checked_at: z.number().finite().optional(),
  })
  .strict();
export const localVideoInboxSchema = z
  .object({
    directory: z.string(),
    message: z.string(),
    candidates: z.array(localVideoCandidateSchema),
  })
  .strict();
export const localImportSchema = z
  .object({
    ids: localIdsSchema,
    channel_id: z.string(),
    reimport: z.boolean(),
  })
  .strict();
export const cleanupFileSchema = z
  .object({
    path: z.string(),
    folder: z.string(),
    size: z.number().int().nonnegative(),
    modified: z.string(),
    sha256: z.string(),
    state: z.enum(['pending', 'cleaned', 'retained', 'failed']),
    message: z.string(),
    attempts: z.number().int().nonnegative(),
  })
  .strict();
export const deletedJobSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    deleted_at: z.number().finite(),
    deletion_token: z.string(),
    files: z.array(cleanupFileSchema),
  })
  .strict();
export const deletePreviewSchema = z
  .object({
    ids: localIdsSchema,
    names: z.array(z.string()),
    files: z.array(cleanupFileSchema),
    token: z.string(),
  })
  .strict();
export const deleteRequestSchema = z
  .object({ ids: localIdsSchema, token: z.string().min(1), cleanup: z.boolean() })
  .strict();
// Explicit local-only consent uses a separate IPC; ordinary delete cannot drop an unresolved upload.
export const retainedUploadDeleteRequestSchema = z
  .object({ ids: localIdsSchema, token: z.string().min(1) })
  .strict();
export const deleteResultSchema = z
  .object({ deleted: z.number().int().nonnegative(), records: z.array(deletedJobSchema) })
  .strict();
export type LocalVideoInbox = z.infer<typeof localVideoInboxSchema>;
export type LocalImportRequest = z.infer<typeof localImportSchema>;
export type DeletePreview = z.infer<typeof deletePreviewSchema>;
export type DeletedJob = z.infer<typeof deletedJobSchema>;
