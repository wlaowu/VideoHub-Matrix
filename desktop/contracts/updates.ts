import { z } from 'zod';

export const updateActionSchema = z.enum([
  'status',
  'check',
  'automatic',
  'download',
  'cancel',
  'install',
]);
export type UpdateAction = z.infer<typeof updateActionSchema>;
export const updateStatusSchema = z.object({
  admission: z.enum([
    'development',
    'signed_out',
    'license_required',
    'pending',
    'checking',
    'required',
    'allowed',
    'failed',
  ]),
  error_code: z.string().nullable(),
  last_attempted: z.number().int().nonnegative().nullable(),
  phase: z.enum([
    'development',
    'idle',
    'checking',
    'latest',
    'available',
    'waiting',
    'downloading',
    'verifying',
    'ready',
    'preparing',
    'installing',
    'updated',
    'failed',
    'cancelled',
  ]),
  current_version: z.string().min(1),
  target_version: z.string().nullable(),
  notes: z.string(),
  downloaded: z.number().int().nonnegative(),
  total: z.number().int().positive().nullable(),
  bytes_per_second: z.number().nonnegative().nullable(),
  remaining_seconds: z.number().int().nonnegative().nullable(),
  message: z.string(),
  last_checked: z.number().int().nonnegative().nullable(),
});
export type UpdateStatus = z.infer<typeof updateStatusSchema>;
