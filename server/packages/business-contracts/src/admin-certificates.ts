import { z } from 'zod';

export const certificateThresholds = z
  .strictObject({
    warningDays: z.number().int().min(7).max(60),
    criticalDays: z.number().int().min(1).max(14),
  })
  .refine((value) => value.warningDays > value.criticalDays);

const command = {
  requestId: z
    .uuid()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  reason: z.string().trim().min(2).max(240),
};
const settings = certificateThresholds.shape;
export const certificateCommand = z.discriminatedUnion('operation', [
  z.strictObject({ ...command, operation: z.literal('renew') }),
  z.strictObject({ ...command, operation: z.literal('test') }),
  z
    .strictObject({ ...command, ...settings, operation: z.literal('settings') })
    .refine((value) => value.warningDays > value.criticalDays),
]);
export type CertificateCommand = z.infer<typeof certificateCommand>;

const date = z.iso.datetime();
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const workerError = z.enum([
  'CERTIFICATE_READ_FAILED',
  'CERTIFICATE_TLS_UNAVAILABLE',
  'CERTIFICATE_NOT_DEPLOYED',
  'CERTIFICATE_OPERATION_FAILED',
  'CERTIFICATE_OPERATION_INTERRUPTED',
  'CERTIFICATE_COOLDOWN',
]);
export const certificateReceipt = z.strictObject({
  id: z.uuid(),
  operation: z.enum(['renew', 'test', 'settings']),
  requestedAt: date,
  startedAt: date,
  finishedAt: date.nullable(),
  state: z.enum(['running', 'succeeded', 'not_due', 'failed', 'throttled']),
  error: workerError.nullable(),
});
export const certificateSnapshot = z.strictObject({
  version: z.literal(1),
  domain: z.string().max(253),
  checkedAt: date,
  managed: z
    .strictObject({
      issuer: z.string().max(480),
      serial: z.string().regex(/^[A-Fa-f0-9]{1,128}$/),
      fingerprint,
      validFrom: date,
      validUntil: date,
      hostnameMatches: z.boolean(),
    })
    .nullable(),
  servedFingerprint: fingerprint.nullable(),
  error: workerError.nullable(),
  thresholds: certificateThresholds,
  autoRenewEnabled: z.boolean(),
  nextAutoRenewAt: date.nullable(),
  automatic: z.array(certificateReceipt).max(20),
});

export const certificateJob = certificateReceipt.omit({ startedAt: true, state: true }).extend({
  startedAt: date.nullable(),
  state: z.enum([
    'awaiting_dispatch',
    'queued',
    'expired',
    'running',
    'succeeded',
    'not_due',
    'failed',
    'throttled',
  ]),
  source: z.enum(['automatic', 'admin']),
  reason: z.string().nullable(),
});

export const certificateStatus = z.strictObject({
  state: z.enum(['not_configured', 'unavailable', 'stale', 'ready']),
  severity: z.enum(['unknown', 'healthy', 'warning', 'critical', 'expired', 'attention']),
  serverNow: date,
  remainingSeconds: z.number().int().nullable(),
  canManage: z.boolean(),
  worker: certificateSnapshot.nullable(),
  jobs: z.array(certificateJob).max(20),
});
export type CertificateStatus = z.infer<typeof certificateStatus>;
export type CertificateJob = z.infer<typeof certificateJob>;
