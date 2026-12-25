import { z } from 'zod';

export const theaterSchema = z.enum(['zh', 'en']);
export type Theater = z.infer<typeof theaterSchema>;

const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const date = z.iso.datetime({ offset: false });
const count = z
  .string()
  .regex(/^\d{1,20}$/)
  .nullable();
const page = z.number().int().min(1).max(100000);
const genre = z.enum(['live_action', 'animation', 'ai_animation']);
export const resourceErrorCodeSchema = z.enum([
  'resource_input',
  'resource_protocol',
  'resource_session',
  'resource_access',
  'resource_denied',
  'resource_unavailable_denied',
  'resource_scope',
  'resource_unavailable',
  'resource_discovery_unsupported',
  'resource_summary_unsupported',
  'resource_not_found',
  'resource_version',
  'resource_rate_limited',
  'resource_busy',
  'resource_timeout',
  'resource_network',
  'resource_redirect',
  'resource_cancelled',
  'resource_expired',
]);
// Native errors and local cancellation share the same code; never render raw diagnostics.
export const resourceErrorSchema = z.object({
  code: resourceErrorCodeSchema,
  message: z.string().optional(),
});
export type ResourceError = z.infer<typeof resourceErrorSchema>;
const image = z
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (['i.ytimg.com', 'img.youtube.com', 'yt3.ggpht.com', 'yt3.googleusercontent.com'].includes(
        url.hostname,
      ) ||
        /^i[1-9]\.ytimg\.com$/.test(url.hostname))
    );
  })
  .nullable();
// Publisher channel avatars use the same image origins as the desktop CSP.
export const youtubeImageSchema = image;
const source = z.url().refine((value) => {
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    ['youtube.com', 'www.youtube.com'].includes(url.hostname)
  );
});
export const catalogFiltersSchema = z
  .strictObject({
    page,
    q: z.string().trim().max(100),
    sort: z.enum(['listed', 'newest', 'views', 'duration']),
    genre: genre.nullable().optional(),
    channelId: channelId.nullable().optional(),
    videoId: videoId.nullable().optional(),
    publishedAfter: date.nullable().optional(),
    publishedBefore: date.nullable().optional(),
    minDuration: z.number().int().min(0).max(86400).nullable().optional(),
    maxDuration: z.number().int().min(0).max(86400).nullable().optional(),
    minViews: z
      .string()
      .regex(/^\d{1,15}$/)
      .nullable()
      .optional(),
  })
  .refine(
    (v) => !(v.minDuration != null && v.maxDuration != null && v.minDuration > v.maxDuration),
    '最小时长不能超过最大时长',
  )
  .refine(
    (v) =>
      !(
        v.publishedAfter &&
        v.publishedBefore &&
        Date.parse(v.publishedAfter) > Date.parse(v.publishedBefore)
      ),
    '开始日期不能晚于结束日期',
  );
export const discoveryBoardSchema = z.enum(['latest', 'views', 'growth7d']);
export type DiscoveryBoard = z.infer<typeof discoveryBoardSchema>;
const discoveryContextSchema = z.strictObject({
  version: z.literal(1),
  board: discoveryBoardSchema,
  asOf: date,
  windowStart: date,
  metrics: z
    .array(
      z.strictObject({
        id: videoId,
        rank: z.number().int().positive().safe(),
        checkedAt: date.nullable(),
        growth: z
          .string()
          .regex(/^-?\d{1,20}$/)
          .nullable(),
        observedFrom: date.nullable(),
        observedTo: date.nullable(),
      }),
    )
    .max(20),
});
export const resourceQuerySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('summary') }),
  z.strictObject({ kind: z.literal('discovery'), board: discoveryBoardSchema, page }),
  z.strictObject({ kind: z.literal('videos'), filters: catalogFiltersSchema }),
  z.strictObject({ kind: z.literal('video'), id: videoId }),
  z.strictObject({ kind: z.literal('channels'), page, q: z.string().trim().max(100) }),
  z.strictObject({ kind: z.literal('channel'), id: channelId }),
]);
const videoFields = {
  id: videoId,
  channelId,
  channelTitle: z.string(),
  title: z.string(),
  description: z.string(),
  thumbnail: image,
  url: source,
  durationSeconds: z.number().int().nonnegative().safe().nullable(),
  viewCount: count,
  publishedAt: date,
  language: z.string().nullable(),
  fetchedAt: date,
  curatedTitle: z.string().nullable(),
  genre,
};
export const resourceVideoSchema = z.strictObject(videoFields);
export const catalogVideoSchema = z.strictObject({
  ...videoFields,
  catalogPublishedAt: date.nullable(),
  firstIngestedAt: date,
  expiresAt: date,
});
export const resourceChannelSchema = z.strictObject({
  id: channelId,
  title: z.string(),
  description: z.string(),
  thumbnail: image,
  url: source,
  subscriberCount: count,
  videoCount: count,
  fetchedAt: date,
  publishedCount: z.number().int().nonnegative().safe(),
});
const pagination = {
  page,
  pageSize: z.number().int().min(1).max(100),
  total: z.number().int().nonnegative().safe(),
};
export const catalogPageSchema = z.strictObject({
  discovery: discoveryContextSchema.optional(),
  ...pagination,
  items: z.array(catalogVideoSchema).max(100),
  serverTime: date,
  cache: z
    .strictObject({
      supported: z.boolean(),
      updateAvailable: z.boolean(),
      stale: z.boolean(),
      contentAt: date,
      checkedAt: date,
      checkAfterMs: z.number().int().nonnegative().safe(),
      unavailableIds: z.array(videoId).max(21),
      warning: z.string().nullable(),
    })
    .optional(),
  validUntil: date,
  validForMs: z
    .number()
    .int()
    .min(0)
    .max(7 * 86400000),
});
const summaryCount = z.string().regex(/^(0|[1-9]\d{0,19})$/);
export const resourceSummarySchema = z
  .strictObject({
    version: z.literal(2),
    timezone: z.literal('Asia/Shanghai'),
    asOf: date,
    todayStart: date,
    weekStart: date,
    validUntil: date,
    validForMs: z.number().int().positive().max(60000),
    counts: z.strictObject({
      total: summaryCount,
      today: summaryCount,
      week: summaryCount,
      liveAction: summaryCount,
      animation: summaryCount,
      aiAnimation: summaryCount,
      unknownListing: summaryCount,
    }),
  })
  .refine((data) => {
    const server = Date.parse(data.asOf);
    const day = 86400000;
    const today = Math.floor((server + 8 * 3600000) / day) * day - 8 * 3600000;
    const until = Date.parse(data.validUntil);
    const c = data.counts;
    if (!Object.values(c).every((value) => /^(0|[1-9]\d{0,19})$/.test(value))) return false;
    return (
      Date.parse(data.todayStart) === today &&
      Date.parse(data.weekStart) === server - 7 * day &&
      until > server &&
      until <= Math.min(server + 60000, today + day) &&
      data.validForMs <= until - server &&
      BigInt(c.liveAction) + BigInt(c.animation) + BigInt(c.aiAnimation) === BigInt(c.total) &&
      BigInt(c.today) <= BigInt(c.week) &&
      BigInt(c.week) + BigInt(c.unknownListing) <= BigInt(c.total)
    );
  }, '资源统计口径不一致');
export type ResourceSummary = z.infer<typeof resourceSummarySchema>;
export const resourceResultSchema = z.strictObject({
  scope: z.string().min(1),
  request_id: z.uuid(),
  result: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('summary'), data: resourceSummarySchema }),
    z.strictObject({ kind: z.literal('videos'), data: catalogPageSchema }),
    z.strictObject({ kind: z.literal('discovery'), data: catalogPageSchema }),
    z.strictObject({
      kind: z.literal('video'),
      data: z.strictObject({ ...pagination, items: z.array(resourceVideoSchema).length(1) }),
    }),
    z.strictObject({
      kind: z.literal('channels'),
      data: z.strictObject({ ...pagination, items: z.array(resourceChannelSchema).max(100) }),
    }),
    z.strictObject({
      kind: z.literal('channel'),
      data: z.strictObject({ ...pagination, items: z.array(resourceChannelSchema).length(1) }),
    }),
  ]),
});
export type CatalogFilters = z.infer<typeof catalogFiltersSchema>;
export type ResourceQuery = z.infer<typeof resourceQuerySchema>;
export type ResourceResult = z.infer<typeof resourceResultSchema>['result'];
export type CatalogVideo = z.infer<typeof catalogVideoSchema>;
export type ResourceVideo = z.infer<typeof resourceVideoSchema>;
export type ResourceChannel = z.infer<typeof resourceChannelSchema>;
