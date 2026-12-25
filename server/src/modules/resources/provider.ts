import { z } from 'zod';
import { resourceSchemas } from '../../../packages/business-contracts/src/resource-library-v1.ts';

export type Method = 'search' | 'videos' | 'channels' | 'playlistItems';
export type Params = Record<string, string | number | null | undefined>;
export type Fetcher = (url: URL, options: RequestInit) => Promise<Response>;
const decimal = (v?: string) => (v && /^\d{1,20}$/.test(v) ? v : null);
const stamp = () => new Date().toISOString();
function normalizeIsoStamp(value?: string) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  )
    return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
}
const itemSchema = z.object({
  id: z
    .union([
      z.string(),
      z.object({ videoId: z.string().optional(), channelId: z.string().optional() }),
    ])
    .optional(),
  snippet: z
    .object({
      title: z.string().optional(),
      description: z.string().optional(),
      channelId: z.string().optional(),
      channelTitle: z.string().optional(),
      publishedAt: z.string().optional(),
      country: z.string().nullish(),
      defaultAudioLanguage: z.string().nullish(),
      defaultLanguage: z.string().nullish(),
      liveBroadcastContent: z.string().optional(),
      tags: z.array(z.string()).optional(),
      thumbnails: z.record(z.string(), z.object({ url: z.string().optional() })).optional(),
    })
    .optional(),
  statistics: z
    .object({
      viewCount: z.string().optional(),
      subscriberCount: z.string().optional(),
      hiddenSubscriberCount: z.boolean().optional(),
      videoCount: z.string().optional(),
    })
    .optional(),
  contentDetails: z
    .object({
      duration: z.string().optional(),
      relatedPlaylists: z.object({ uploads: z.string().optional() }).optional(),
      videoId: z.string().optional(),
      videoPublishedAt: z.string().optional(),
    })
    .optional(),
  status: z
    .object({ privacyStatus: z.string().optional(), uploadStatus: z.string().optional() })
    .optional(),
});
type Item = z.infer<typeof itemSchema>;
const pageSchema = z.object({
  kind: z.string().optional(),
  items: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
  nextPageToken: z.string().max(2048).optional(),
  pageInfo: z
    .object({ totalResults: z.number().int(), resultsPerPage: z.number().int().min(0).max(50) })
    .optional(),
  error: z.never().optional(),
});
const kinds = {
  videos: 'video',
  channels: 'channel',
  playlistItems: 'playlistItem',
  search: 'search',
};
export type FaultCategory = 'credential' | 'source' | 'quota' | 'transient' | 'input' | 'rejected';
export class ProviderError extends Error {
  category!: FaultCategory;
  reason!: string;
  method!: Method;
  params!: Params;
  retryAfter!: number;
  quotaBucket?: 'search' | 'data';
  constructor(
    category: FaultCategory,
    reason: string,
    method: Method,
    params: Params,
    retryAfter = 0,
  ) {
    super(
      {
        credential: 'RESOURCE_CREDENTIAL_REJECTED',
        source: 'RESOURCE_SOURCE_UNAVAILABLE',
        quota: 'RESOURCE_QUOTA_EXHAUSTED',
        transient: 'RESOURCE_UPSTREAM_UNAVAILABLE',
        input: 'RESOURCE_UPSTREAM_REJECTED',
        rejected: 'RESOURCE_UPSTREAM_REJECTED',
      }[category],
    );
    Object.assign(this, { category, reason, method, params, retryAfter });
  }
}
// Only explicit quota metadata is evidence of a bucket. A method name, free
// text, generic daily limit or an unrecognised metric can describe the whole project.
function quotaBucket(details: unknown[], method: Method) {
  const values = new Set<'search' | 'data'>();
  for (const detail of details) {
    const info = z
      .object({
        '@type': z.literal('type.googleapis.com/google.rpc.ErrorInfo'),
        metadata: z.object({
          service: z.literal('youtube.googleapis.com'),
          quota_metric: z.string().optional(),
          quota_limit: z.string().optional(),
        }),
      })
      .safeParse(detail).data;
    if (!info) continue;
    const { quota_metric, quota_limit } = info.metadata;
    for (const value of [quota_metric, quota_limit]) {
      if (!value) continue;
      if (
        /^(?:youtube\.googleapis\.com\/)?(?:search[._-]?(?:list[._-]?)?(?:queries|requests|calls)|search\.list)(?:PerDay(?:PerProject)?)?$/i.test(
          value,
        )
      )
        values.add('search');
      else if (
        /^(?:youtube\.googleapis\.com\/)?(?:data[._-]?units|other[._-]?requests)(?:PerDay(?:PerProject)?)?$/i.test(
          value,
        )
      )
        values.add('data');
      else return;
    }
  }
  const bucket = method === 'search' ? 'search' : 'data';
  if (values.size === 1 && values.has(bucket)) return bucket;
}

function failure(status: number, body: unknown, method: Method, params: Params, headers: Headers) {
  const errors = z
    .object({
      error: z.object({
        errors: z.array(z.object({ reason: z.string().optional() })).optional(),
        details: z
          .array(
            z.object({
              reason: z.string().optional(),
              '@type': z.unknown().optional(),
              metadata: z.unknown().optional(),
            }),
          )
          .optional(),
      }),
    })
    .safeParse(body).data?.error;
  const reasons = [...(errors?.errors ?? []), ...(errors?.details ?? [])].map((x) => x.reason);
  const has = (re: RegExp) => reasons.find((r) => r && re.test(r));
  const quota = has(/^(quotaExceeded|dailyLimitExceeded|QUOTA_EXCEEDED)$/);
  const source = has(
    /^(playlistNotFound|channelNotFound|videoNotFound|playlistItemsNotAccessible|channelForbidden|playlistForbidden)$/,
  );
  const key = has(
    /^(keyInvalid|accessNotConfigured|ipRefererBlocked|API_KEY_(INVALID|SERVICE_BLOCKED|HTTP_REFERRER_BLOCKED|IP_ADDRESS_BLOCKED|EXPIRED)|SERVICE_DISABLED)$/,
  );
  const retry = headers.get('retry-after');
  const retryAt =
    retry && (/^\d+$/.test(retry) ? Date.now() + 1000 * Number(retry) : Date.parse(retry));
  const context = [method, params, Math.min(Number(retryAt) || 0, 8640000000000000)] as const;
  if (quota) {
    const error = new ProviderError('quota', quota, ...context);
    error.quotaBucket = quotaBucket(errors?.details ?? [], method);
    return error;
  }
  if (status === 429 || status >= 500 || has(/^(rateLimitExceeded|userRateLimitExceeded)$/))
    return new ProviderError(
      'transient',
      status === 429 ? 'rateLimited' : 'upstreamUnavailable',
      ...context,
    );
  if (source || status === 404)
    return new ProviderError('source', source ?? 'resourceNotFound', ...context);
  if (key || status === 401)
    return new ProviderError('credential', key ?? 'authenticationRequired', ...context);
  return new ProviderError(status === 400 ? 'input' : 'rejected', 'upstreamRejected', ...context);
}
function thumbnail(images: NonNullable<Item['snippet']>['thumbnails']) {
  for (const key of ['maxres', 'standard', 'high', 'medium', 'default']) {
    const value = images?.[key]?.url;
    if (!value || !URL.canParse(value)) continue;
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      ['i.ytimg.com', 'yt3.ggpht.com', 'yt3.googleusercontent.com'].includes(url.hostname)
    )
      return url.href;
  }
  return null;
}
export function videoMetadata(item: Item) {
  const s = item.snippet;
  const duration = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(
    item.contentDetails?.duration ?? '',
  );
  const metadata = resourceSchemas.Video.parse({
    id: item.id,
    channelId: s?.channelId,
    channelTitle: s?.channelTitle ?? '',
    title: s?.title ?? '',
    description: s?.description ?? '',
    thumbnail: thumbnail(s?.thumbnails),
    url: 'https://www.youtube.com/watch?v=' + item.id,
    durationSeconds: duration
      ? Number(duration[1] ?? 0) * 86400 +
        Number(duration[2] ?? 0) * 3600 +
        Number(duration[3] ?? 0) * 60 +
        Number(duration[4] ?? 0)
      : null,
    viewCount: decimal(item.statistics?.viewCount),
    publishedAt: normalizeIsoStamp(s?.publishedAt),
    language: s?.defaultAudioLanguage ?? s?.defaultLanguage ?? null,
    fetchedAt: stamp(),
  });
  return {
    ...metadata,
    audioLanguage: s?.defaultAudioLanguage ?? null,
    textLanguage: s?.defaultLanguage ?? null,
    eligibility: {
      public:
        item.status?.privacyStatus === 'public' &&
        !['failed', 'rejected', 'deleted'].includes(item.status.uploadStatus ?? ''),
      live: ['live', 'upcoming'].includes(s?.liveBroadcastContent ?? ''),
      shorts: /(?:^|\s)#shorts\b/i.test([s?.title, s?.description, ...(s?.tags ?? [])].join(' ')),
      needsFormatReview: metadata.durationSeconds === null || metadata.durationSeconds <= 2400,
    },
  };
}
export type Video = ReturnType<typeof videoMetadata>;
export type Entry = {
  country?: string | null;
  defaultLanguage?: string | null;
  metadata: z.infer<typeof resourceSchemas.Channel>;
  uploads: string | null;
};
export const publicVideo = (v: Video) => resourceSchemas.Video.strip().parse(v);

export function youtubeProvider(
  fetcher: Fetcher,
  signal: AbortSignal | undefined,
  reserve: (method: Method, params: Params) => Promise<string>,
  theater: 'zh' | 'en',
) {
  async function request(method: Method, params: Params) {
    if (method === 'search' && theater === 'en')
      params = { ...params, relevanceLanguage: 'en', regionCode: params.regionCode ?? 'US' };
    const url = new URL('https://www.googleapis.com/youtube/v3/' + method);
    for (const [k, v] of Object.entries(params))
      if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, String(v));
    url.searchParams.set('key', await reserve(method, params));
    const timeout = AbortSignal.timeout(15000);
    try {
      const response = await fetcher(url, {
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { accept: 'application/json' },
      });
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      if (reader)
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > 2 * 1024 * 1024) {
              await reader.cancel();
              throw Error();
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
      let raw: unknown;
      try {
        raw = JSON.parse(Buffer.concat(chunks).toString());
      } catch {
        if (response.ok) throw Error();
      }
      if (!response.ok) throw failure(response.status, raw, method, params, response.headers);
      const p = pageSchema.parse(raw);
      if (p.kind && p.kind !== 'youtube#' + kinds[method] + 'ListResponse') throw Error();
      if (!p.items && (p.pageInfo?.totalResults !== 0 || p.nextPageToken)) throw Error();
      const rawItems = p.items ?? [];
      if ((method === 'videos' || method === 'channels') && params.id) {
        const requested = String(params.id).split(',');
        if (
          p.nextPageToken ||
          new Set(rawItems.map((i) => i.id)).size !== rawItems.length ||
          rawItems.some((i) => typeof i.id !== 'string' || !requested.includes(i.id))
        )
          throw Error();
      }
      const items: Item[] = [];
      for (const rawItem of rawItems) {
        const parsed = itemSchema.safeParse(rawItem);
        if (parsed.success) items.push(parsed.data);
      }
      if (rawItems.length > 0 && items.length === 0) throw Error();
      return {
        items,
        nextPageToken: p.nextPageToken ?? null,
        completeVideoList:
          method === 'videos' &&
          p.kind === 'youtube#videoListResponse' &&
          p.pageInfo?.totalResults === items.length &&
          rawItems.length === items.length &&
          !p.nextPageToken,
      };
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError('transient', 'upstreamUnavailable', method, params);
    }
  }
  async function searchPage(q: string, opts: Params = {}, type = 'video') {
    const p = await request('search', {
      part: 'snippet',
      type,
      q,
      maxResults: 50,
      ...opts,
      ...(type === 'video' ? { videoDuration: 'long' } : {}),
    });
    return {
      nextPageToken: p.nextPageToken,
      ids: [
        ...new Set(
          p.items.flatMap((i) => {
            const id =
              typeof i.id === 'object' && (type === 'video' ? i.id.videoId : i.id.channelId);
            return id && (type === 'video' ? /^[\w-]{11}$/ : /^UC[\w-]{22}$/).test(id) ? [id] : [];
          }),
        ),
      ],
    };
  }
  return {
    request,
    searchPage,
    searchChannelsPage: (q: string, token?: string, regionCode?: string) =>
      searchPage(q, { pageToken: token, regionCode }, 'channel'),
    playlist: (playlistId: string, pageToken?: string | null) =>
      request('playlistItems', { part: 'contentDetails', playlistId, maxResults: 50, pageToken }),
    async videos(ids: string[]) {
      if (!ids.length) return [];
      const reqParams = {
        part: 'snippet,statistics,contentDetails,status',
        id: ids.join(','),
        maxResults: 50,
      };
      const p = await request('videos', reqParams);
      const publicItems = p.items.filter(
        (i) => !i.status?.privacyStatus || i.status.privacyStatus === 'public',
      );
      const parsed: Video[] = [];
      for (const item of publicItems) {
        try {
          parsed.push(videoMetadata(item));
        } catch {
          // Isolate minority malformed items; fail if every returned item is invalid.
        }
      }
      if (publicItems.length > 0 && parsed.length === 0)
        throw new ProviderError('transient', 'upstreamInvalid', 'videos', reqParams);
      return parsed;
    },
    async channels(params: Params): Promise<Entry[]> {
      const reqParams = {
        part: 'snippet,statistics,contentDetails',
        ...params,
        maxResults: 50,
      };
      const p = await request('channels', reqParams);
      const parsed: Entry[] = [];
      for (const i of p.items) {
        try {
          parsed.push({
            country: i.snippet?.country ?? null,
            defaultLanguage: i.snippet?.defaultLanguage ?? null,
            metadata: resourceSchemas.Channel.parse({
              id: i.id,
              title: i.snippet?.title ?? '',
              description: i.snippet?.description ?? '',
              thumbnail: thumbnail(i.snippet?.thumbnails),
              url: 'https://www.youtube.com/channel/' + i.id,
              subscriberCount: i.statistics?.hiddenSubscriberCount
                ? null
                : decimal(i.statistics?.subscriberCount),
              videoCount: decimal(i.statistics?.videoCount),
              fetchedAt: stamp(),
            }),
            uploads: i.contentDetails?.relatedPlaylists?.uploads ?? null,
          });
        } catch {
          // Isolate minority malformed channel entries; fail if every returned item is invalid.
        }
      }
      if (p.items.length > 0 && parsed.length === 0)
        throw new ProviderError('transient', 'upstreamInvalid', 'channels', reqParams);
      return parsed;
    },
  };
}
export type Provider = ReturnType<typeof youtubeProvider>;
