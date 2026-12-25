import { z } from 'zod';

export const recoveryCredentialsSchema = z
  .object({
    email: z.string().max(254).email(),
    password: z.string().min(1).max(128),
    sessionScope: z.string().min(1).max(128).nullable(),
  })
  .strict();
export const recoveryConfirmationSchema = z
  .object({
    credentials: recoveryCredentialsSchema,
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    operationId: z.string().uuid(),
    code: z.string().regex(/^\d{6}$/),
  })
  .strict();
export const licenseStatusSchema = z
  .object({
    accountId: z.string().min(1).max(128),
    sessionId: z.string().min(1).max(128),
    reason: z.enum([
      'available',
      'operator',
      'registered',
      'expired',
      'suspended',
      'revoked',
      'device_mismatch',
      'unmanaged',
    ]),
    expiresAt: z.string().datetime().nullable(),
    recoveryAvailable: z.boolean(),
  })
  .strict();
export const recoveryCodeSchema = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: z.string().datetime().nullable(),
    delivery: z.enum(['email', 'development-inbox']),
    retryAfterSeconds: z.number().int().min(0).max(3600),
  })
  .strict();
export const recoveryResultSchema = z
  .object({
    loggedIn: z.boolean(),
    expiresAt: z.string().datetime().nullable(),
    message: z.string().min(1).max(400),
  })
  .strict();
export type RecoveryCredentials = z.infer<typeof recoveryCredentialsSchema>;
export type RecoveryConfirmation = z.infer<typeof recoveryConfirmationSchema>;
export type LicenseStatus = z.infer<typeof licenseStatusSchema>;
