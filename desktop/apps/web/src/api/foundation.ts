import { z } from 'zod';

export const errorCategory = z.enum([
  'INVALID',
  'PERMISSION',
  'CONFLICT',
  'TIMEOUT',
  'RATE_LIMITED',
  'STORAGE',
  'NETWORK',
  'PROTOCOL',
  'UNAVAILABLE',
  'UNKNOWN',
]);
export const userState = z.enum(['READY', 'REVIEW', 'PAUSED', 'OFFLINE', 'DENIED', 'UNKNOWN']);
export const foundationError = z.object({
  category: errorCategory,
  code: z.string().min(1).max(96),
  retryable: z.boolean(),
  userState,
});

export const taskEvent = z.object({
  eventId: z.string().regex(/^[\w.-]{1,256}$/),
  taskId: z.string().regex(/^[\w.-]{1,256}$/),
  kind: z.enum([
    'CREATED',
    'STARTED',
    'PROGRESS',
    'WAITING',
    'PAUSED',
    'RESUMED',
    'COMPLETED',
    'FAILED',
    'RECONCILED',
  ]),
  state: z.enum(['QUEUED', 'RUNNING', 'WAITING', 'PAUSED', 'COMPLETED', 'FAILED', 'UNKNOWN']),
  atMs: z.number().int().nonnegative(),
  requestId: z
    .string()
    .regex(/^[\w.-]{1,256}$/)
    .optional(),
  executionId: z
    .string()
    .regex(/^[\w.-]{1,256}$/)
    .optional(),
  error: foundationError.optional(),
});

export const featureFlags = z.object({
  catalogFallback: z.boolean(),
  sourceClassification: z.boolean(),
  foundationHealth: z.boolean(),
});
export const policySnapshot = z.object({
  schemaVersion: z.literal(1),
  revision: z.string().regex(/^[\w.-]{1,256}$/),
  environment: z.enum(['DEVELOPMENT', 'PRODUCTION']),
  flags: featureFlags,
  capturedAtMs: z.number().int().positive(),
});

const healthCheck = z.object({
  state: z.enum(['HEALTHY', 'DEGRADED', 'UNAVAILABLE', 'UNKNOWN']),
  checkedAtMs: z.number().int().nonnegative(),
  code: z.string().max(96).optional(),
});
export const healthSnapshot = z.object({
  version: z.literal(1),
  checkedAtMs: z.number().int().nonnegative(),
  components: z.object({
    desktop: healthCheck,
    daemon: healthCheck,
    sqlite: healthCheck,
    network: healthCheck,
    server: healthCheck,
    supplier: healthCheck,
    disk: healthCheck,
  }),
});

const mapping: Record<
  string,
  {
    category: z.infer<typeof errorCategory>;
    retryable: boolean;
    userState: z.infer<typeof userState>;
  }
> = {
  invalid: { category: 'INVALID', retryable: false, userState: 'REVIEW' },
  denied: { category: 'PERMISSION', retryable: false, userState: 'DENIED' },
  disabled: { category: 'PERMISSION', retryable: false, userState: 'DENIED' },
  stale: { category: 'CONFLICT', retryable: false, userState: 'REVIEW' },
  conflict: { category: 'CONFLICT', retryable: false, userState: 'REVIEW' },
  busy: { category: 'RATE_LIMITED', retryable: true, userState: 'PAUSED' },
  rate_limited: { category: 'RATE_LIMITED', retryable: true, userState: 'PAUSED' },
  timeout: { category: 'TIMEOUT', retryable: true, userState: 'REVIEW' },
  unavailable: { category: 'NETWORK', retryable: true, userState: 'OFFLINE' },
  storage: { category: 'STORAGE', retryable: true, userState: 'REVIEW' },
  storageBusy: { category: 'STORAGE', retryable: true, userState: 'REVIEW' },
  protocol: { category: 'PROTOCOL', retryable: false, userState: 'REVIEW' },
  unknown_version: { category: 'PROTOCOL', retryable: false, userState: 'REVIEW' },
};

export function classifyError(code: string) {
  const value = mapping[code] ?? {
    category: 'UNKNOWN' as const,
    retryable: false,
    userState: 'UNKNOWN' as const,
  };
  return foundationError.parse({ ...value, code: code.slice(0, 96) });
}
