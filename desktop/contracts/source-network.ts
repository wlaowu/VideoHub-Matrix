import { z } from 'zod';

const reason = z.enum([
  'ok',
  'bot_challenge',
  'access_denied',
  'access_required',
  'cookie_invalid',
  'origin_required',
  'region_restricted',
  'content_blocked',
  'rate_limited',
  'unavailable',
  'proxy_auth',
  'connection_timeout',
  'timeout',
  'dns_failed',
  'certificate_failed',
  'connection_failed',
  'format_unavailable',
  'other',
]);
const elapsed = z.number().int().nonnegative();
const measurement = z.strictObject({
  route: z.enum(['application', 'system', 'environment', 'direct', 'unknown']),
  status: z.enum([
    'ok',
    'redirect',
    'denied',
    'limited',
    'proxy_auth',
    'timeout',
    'connection',
    'route_error',
    'unexpected',
  ]),
  elapsed_ms: elapsed,
  identity: z
    .strictObject({
      ip: z.union([z.ipv4(), z.ipv6()]),
      country: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .nullable(),
      org: z.string().min(1).max(160).nullable(),
    })
    .nullable(),
});

export const networkReportSchema = z.strictObject({
  context: z.strictObject({
    network_hint: z.string().min(1).max(100),
    downloader_version: z.string().regex(/^(?:unknown|[0-9.]{1,20})$/),
    latest: z
      .strictObject({
        stage: z.enum(['metadata', 'preflight', 'download']),
        reason,
        at: z.number().positive().max(8640000000000),
        elapsed_ms: elapsed,
      })
      .nullable(),
  }),
  checks: z
    .strictObject({ egress: measurement, youtube: measurement })
    .refine(
      ({ egress, youtube }) =>
        youtube.identity === null && (egress.status === 'ok') === (egress.identity !== null),
    )
    .nullable(),
});
export type NetworkReport = z.infer<typeof networkReportSchema>;
export type Measurement = z.infer<typeof measurement>;
export type SourceReason = z.infer<typeof reason>;

export const catalogProbeSchema = z
  .strictObject({
    youtube: measurement.shape.status,
    source: reason.nullable(),
    cached: z.boolean().optional(),
  })
  .refine(({ youtube, source }) => (youtube === 'ok') === (source !== null));
export type CatalogProbe = z.infer<typeof catalogProbeSchema>;
