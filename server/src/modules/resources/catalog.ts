import {
  theaterSchema,
  type Theater,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import {
  resourceCatalogQuery,
  resourceSchemas,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { cleanResourceSourceText, SOURCE_TEXT_POLICY } from './source-text.ts';
import type { Db, Tx } from '../../db/client.ts';
import {
  videos,
  channels,
  observations,
  resourceCache,
  resourceSettings,
} from '../../db/schema/resources.ts';
import { requireActiveAccount } from '../account/access.ts';
import { visible as published, type Profile } from './status.ts';
import { assertResponse, HttpFailure } from '../../http/failure.ts';

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');
const likeContains = (column: unknown, term: string) =>
  sql`${column} ilike ${'%' + escapeLike(term) + '%'} escape '\\'`;

const iso = (value: string) => new Date(value).toISOString();
const weekMs = 7 * 86400000;
// Older readers require the exact first-ingestion deadline. Only the presentation
// window varies by capability. Both paths use the same access and moderation filters.
function catalogWindow(now: number, rolling: boolean) {
  return {
    rolling,
    visible: rolling
      ? published
      : and(published, gt(videos.createdAt, sql`now()-interval '168 hours'`)),
    expires: (created: string) => (rolling ? now + 300000 : Date.parse(created) + weekMs),
    namespace: (key: string, theater: Theater) =>
      'v1:' +
      createHash('sha256')
        .update(
          JSON.stringify([
            'youtube-pg',
            key,
            theater,
            SOURCE_TEXT_POLICY,
            ...(rolling ? ['rolling-v1'] : []),
          ]),
        )
        .digest('hex'),
  };
}
type CatalogWindow = ReturnType<typeof catalogWindow>;
// Renewal must not look like a change to content.
function pageContent<T extends { items: { expiresAt: string }[] }>(data: T, window: CatalogWindow) {
  return window.rolling
    ? { ...data, items: data.items.map((item) => ({ ...item, expiresAt: undefined })) }
    : data;
}
const envelope = (profile: Profile, data: unknown) => ({
  protocolVersion: 5,
  profile,
  resourceLibraryVersion: 1,
  data,
});
type Query = z.infer<typeof resourceCatalogQuery>;
async function summary(
  window: CatalogWindow,
  tx: Tx,
  profile: Profile,
  now: number,
  theater: Theater,
) {
  const today = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
  const listed = (start: number) =>
    sql<string>`(count(*) filter(where ${videos.catalogPublishedAt} between ${new Date(start).toISOString()}::timestamptz and now()))::text`;
  const byGenre = (v: string) => sql<string>`(count(*) filter(where ${videos.genre}=${v}))::text`;
  const [stats] = await tx
    .select({
      total: sql<string>`count(*)::text`,
      today: listed(today),
      week: listed(now - weekMs),
      liveAction: byGenre('live_action'),
      animation: byGenre('animation'),
      aiAnimation: byGenre('ai_animation'),
      unknownListing: sql<string>`(count(*) filter(where ${videos.catalogPublishedAt} is null))::text`,
      first: sql<string | null>`min(${videos.createdAt})::text`,
    })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, theater), eq(channels.id, videos.channelId)))
    .where(and(eq(videos.theater, theater), window.visible));
  const { first, ...counts } = stats;
  return assertResponse(
    resourceSchemas.PublicSummary,
    envelope(profile, {
      version: 2,
      timezone: 'Asia/Shanghai',
      asOf: new Date(now).toISOString(),
      todayStart: new Date(today).toISOString(),
      weekStart: new Date(now - weekMs).toISOString(),
      validUntil: new Date(
        Math.min(
          now + 60000,
          today + 86400000,
          !window.rolling && first ? window.expires(first) : Infinity,
        ),
      ).toISOString(),
      counts,
    }),
  );
}
type Video = typeof videos.$inferSelect;
function publicVideo(video: Video) {
  const raw = resourceSchemas.Video.strip().parse(video.metadata);
  return {
    ...raw,
    ...cleanResourceSourceText(raw),
    genre: video.genre,
    curatedTitle:
      video.curatedTitle === null
        ? null
        : cleanResourceSourceText({ ...raw, title: video.curatedTitle }).title,
  };
}
function catalogVideo(video: Video, window: CatalogWindow) {
  return {
    ...publicVideo(video),
    catalogPublishedAt: video.catalogPublishedAt && iso(video.catalogPublishedAt),
    firstIngestedAt: iso(video.createdAt),
    expiresAt: new Date(window.expires(video.createdAt)).toISOString(),
  };
}
async function discovery(
  window: CatalogWindow,
  tx: Tx,
  profile: Profile,
  input: Record<string, string>,
  now: number,
  authorizationValidUntil: string,
) {
  const { theater, board, page, pageSize } = resourceSchemas.DiscoveryQuery.parse(input);
  const observation = (oldest: boolean) =>
    tx
      .select({ at: observations.observedAt, views: observations.viewCount })
      .from(observations)
      .where(
        and(
          eq(observations.theater, theater),
          eq(observations.videoId, videos.id),
          gte(observations.observedAt, sql`now()-interval '168 hours'`),
          lte(observations.observedAt, sql`now()`),
        ),
      )
      .orderBy(oldest ? asc(observations.observedAt) : desc(observations.observedAt))
      .limit(1)
      .as(oldest ? 'earliest' : 'latest');
  const first = observation(true),
    last = observation(false);
  const where = and(
    window.visible,
    board === 'growth7d'
      ? gt(last.at, first.at)
      : board === 'views'
        ? isNotNull(videos.viewCount)
        : isNotNull(videos.catalogPublishedAt),
  );
  const growth = sql`${last.views} - ${first.views}`;
  const order =
    board === 'latest'
      ? [desc(videos.catalogPublishedAt), desc(videos.publishedAt)]
      : board === 'growth7d'
        ? [desc(growth), sql`${videos.viewCount} desc nulls last`, desc(last.at)]
        : [desc(videos.viewCount), sql`${videos.catalogPublishedAt} desc nulls last`];
  const read = () =>
    tx
      .select({
        video: videos,
        start: first.at,
        end: last.at,
        growth: sql<string | null>`(${growth})::text`.as('view_growth'),
      })
      .from(videos)
      .innerJoin(channels, and(eq(channels.theater, theater), eq(channels.id, videos.channelId)))
      .leftJoinLateral(first, sql`true`)
      .leftJoinLateral(last, sql`true`)
      .where(and(eq(videos.theater, theater), where));
  const [{ total }] = await tx.select({ total: count() }).from(read().as('rankable'));
  const offset = (page - 1) * pageSize;
  const rows = await read()
    .orderBy(...order, asc(videos.id))
    .limit(pageSize)
    .offset(offset);
  const [cache] = await tx.select().from(resourceCache).where(eq(resourceCache.theater, theater));
  const items = rows.map((row) => catalogVideo(row.video, window)),
    data = { page, pageSize, total, items };
  const metrics = rows.map((row, i) => ({
    id: row.video.id,
    rank: offset + i + 1,
    observedFrom: row.start && iso(row.start),
    observedTo: row.end && iso(row.end),
    checkedAt: row.end && iso(row.end),
    growth: row.start && row.end && row.start !== row.end ? row.growth : null,
  }));
  const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
  const namespace = window.namespace(cache.namespace, theater),
    serverTime = new Date(now).toISOString();
  return assertResponse(resourceSchemas.PublicDiscoveryPage, {
    ...envelope(profile, data),
    resourceCacheVersion: 1,
    requestId: randomUUID(),
    namespace,
    pageVersion: digest([namespace, board, pageContent(data, window), metrics]),
    catalogVersion: cache.catalogVersion.toString(),
    serverTime,
    freshForMs: 60000,
    maxStaleAgeMs: 300000,
    authorizationValidUntil,
    validUntil: items.length
      ? new Date(Math.min(...items.map((x) => Date.parse(x.expiresAt)))).toISOString()
      : null,
    discovery: {
      version: 1,
      board,
      asOf: serverTime,
      windowStart: new Date(now - weekMs).toISOString(),
      metrics,
    },
  });
}
async function videoPage(
  window: CatalogWindow,
  tx: Tx,
  profile: Profile,
  query: Query,
  detail: boolean,
  now: number,
) {
  const q = query.q.normalize('NFKC').toLowerCase();
  const filter = and(
    window.visible,
    query.videoId ? eq(videos.id, query.videoId) : undefined,
    query.channelId ? eq(videos.channelId, query.channelId) : undefined,
    query.genre ? eq(videos.genre, query.genre) : undefined,
    q ? or(likeContains(videos.searchText, q), likeContains(channels.searchText, q)) : undefined,
    query.publishedAfter ? gte(videos.publishedAt, query.publishedAfter) : undefined,
    query.publishedBefore ? lte(videos.publishedAt, query.publishedBefore) : undefined,
    query.minDuration !== undefined ? gte(videos.durationSeconds, query.minDuration) : undefined,
    query.maxDuration !== undefined ? lte(videos.durationSeconds, query.maxDuration) : undefined,
    query.minViews !== undefined ? gte(videos.viewCount, query.minViews) : undefined,
  );
  const ordering = {
    newest: [desc(videos.publishedAt)],
    views: [sql`${videos.viewCount} desc nulls last`],
    duration: [sql`${videos.durationSeconds} desc nulls last`],
    listed: [sql`${videos.catalogPublishedAt} desc nulls last`, desc(videos.publishedAt)],
  };
  const [{ total }] = await tx
    .select({ total: count() })
    .from(videos)
    .innerJoin(
      channels,
      and(eq(channels.theater, query.theater), eq(channels.id, videos.channelId)),
    )
    .where(and(eq(videos.theater, query.theater), filter));
  const rows = await tx
    .select({ video: videos })
    .from(videos)
    .innerJoin(
      channels,
      and(eq(channels.theater, query.theater), eq(channels.id, videos.channelId)),
    )
    .where(and(eq(videos.theater, query.theater), filter))
    .orderBy(...ordering[query.sort], asc(videos.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  if (detail && rows.length !== 1) throw new HttpFailure(404, 'RESOURCE_NOT_FOUND');
  const items = rows.map(({ video }) => {
    return detail ? publicVideo(video) : catalogVideo(video, window);
  });
  const result = envelope(profile, { items, total, page: query.page, pageSize: query.pageSize });
  return detail
    ? assertResponse(resourceSchemas.PublicVideos, result)
    : assertResponse(resourceSchemas.PublicCatalogVideos, {
        ...result,
        serverTime: new Date(now).toISOString(),
        validUntil: new Date(
          rows.length ? Math.min(...rows.map(({ video }) => window.expires(video.createdAt))) : now,
        ).toISOString(),
      });
}
async function channelPage(
  window: CatalogWindow,
  tx: Tx,
  profile: Profile,
  query: Query,
  detail: boolean,
) {
  const q = query.q.normalize('NFKC').toLowerCase();
  const filter = and(
    window.visible,
    query.channelId ? eq(channels.id, query.channelId) : undefined,
    q ? likeContains(channels.searchText, q) : undefined,
  );
  const [{ total }] = await tx
    .select({ total: sql<number>`count(distinct ${channels.id})`.mapWith(Number) })
    .from(channels)
    .innerJoin(videos, and(eq(videos.theater, query.theater), eq(channels.id, videos.channelId)))
    .where(and(eq(channels.theater, query.theater), filter));
  const rows = await tx
    .select({ id: channels.id, metadata: channels.metadata, publishedCount: count() })
    .from(channels)
    .innerJoin(videos, and(eq(videos.theater, query.theater), eq(channels.id, videos.channelId)))
    .where(and(eq(channels.theater, query.theater), filter))
    .groupBy(channels.theater, channels.id)
    .orderBy(desc(channels.createdAt), asc(channels.id))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  if (detail && rows.length !== 1) throw new HttpFailure(404, 'RESOURCE_NOT_FOUND');
  return assertResponse(
    resourceSchemas.PublicChannels,
    envelope(profile, {
      items: rows.map((row) => ({
        ...resourceSchemas.Channel.strip().parse(row.metadata),
        publishedCount: row.publishedCount,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    }),
  );
}
async function cachedCatalogPage(
  window: CatalogWindow,
  tx: Tx,
  profile: Profile,
  params: Record<string, string>,
  now: number,
  deadline: string,
) {
  const query = resourceSchemas.CachePageQuery.parse(params);
  if (query.includeAutomation) throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
  const page = assertResponse(
    resourceSchemas.PublicCatalogVideos,
    await videoPage(window, tx, profile, query, false, now),
  );
  const [state] = await tx
    .select()
    .from(resourceCache)
    .where(eq(resourceCache.theater, query.theater));
  const ids = [...new Set(page.data.items.map((item) => item.channelId))];
  const facts = ids.length
    ? await tx
        .select({
          id: channels.id,
          state: channels.state,
          metadata: channels.metadata,
          fetchedAt: channels.fetchedAt,
        })
        .from(channels)
        .where(and(eq(channels.theater, query.theater), inArray(channels.id, ids)))
        .orderBy(asc(channels.id))
    : [];
  const digest = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const namespace = window.namespace(state.namespace, query.theater);
  return assertResponse(resourceSchemas.PublicCachePage, {
    ...page,
    namespace,
    pageVersion: digest([namespace, query, pageContent(page.data, window), facts]),
    resourceCacheVersion: 1,
    requestId: randomUUID(),
    catalogVersion: String(state.catalogVersion),
    freshForMs: 60000,
    maxStaleAgeMs: 300000,
    authorizationValidUntil: deadline,
    validUntil: page.data.items.length ? page.validUntil : null,
  });
}
async function checkPage(
  window: CatalogWindow,
  tx: Tx,
  profile: Profile,
  params: Record<string, string>,
  now: number,
  deadline: string,
  ranked: boolean,
) {
  (ranked ? resourceSchemas.DiscoveryCheckQuery : resourceSchemas.CacheCheckQuery).parse(params);
  const { namespace, pageVersion, observedIds, ...query } = params;
  const { data, ...metadata } = ranked
    ? await discovery(window, tx, profile, query, now, deadline)
    : await cachedCatalogPage(window, tx, profile, query, now, deadline);
  const theater = theaterSchema.parse(params.theater);
  const ids = observedIds ? observedIds.split(',') : [];
  const rows = ids.length
    ? await tx
        .select({ id: videos.id, created: videos.createdAt })
        .from(videos)
        .innerJoin(channels, and(eq(channels.theater, theater), eq(videos.channelId, channels.id)))
        .where(and(eq(videos.theater, theater), window.visible, inArray(videos.id, ids)))
        .orderBy(asc(videos.id))
    : [];
  const visibleItems = rows.map((r) => ({
    id: r.id,
    expiresAt: new Date(window.expires(r.created)).toISOString(),
  }));
  return assertResponse(
    ranked ? resourceSchemas.PublicDiscoveryCheck : resourceSchemas.PublicCacheCheck,
    {
      ...metadata,
      changed: namespace !== metadata.namespace || pageVersion !== metadata.pageVersion,
      validUntil: visibleItems.length
        ? new Date(Math.min(...visibleItems.map((i) => Date.parse(i.expiresAt)))).toISOString()
        : null,
      unavailableIds: ids.filter((id) => !visibleItems.some((i) => i.id === id)),
      visibleItems,
    },
  );
}
export async function readCatalog(
  db: Db,
  profile: Profile,
  auth: string | undefined,
  input: unknown,
  rolling = false,
) {
  return db.transaction(
    async (tx) => {
      const { validUntil: deadline } = await requireActiveAccount({ db: tx }, auth);
      const { kind = 'videos', ...params } = z.record(z.string(), z.string()).parse(input);
      const theater = theaterSchema.parse(params.theater);
      const [settings] = await tx
        .select({ config: resourceSettings.config, now: sql<string>`now()::text` })
        .from(resourceSettings)
        .where(eq(resourceSettings.theater, theater));
      if (!settings?.config.enabled) throw new HttpFailure(503, 'RESOURCE_DISABLED');

      const now = Date.parse(settings.now);
      const window = catalogWindow(now, rolling);
      if (kind === 'cachePage')
        return cachedCatalogPage(window, tx, profile, params, now, deadline);
      if (kind === 'cacheCheck' || kind === 'discoveryCheck')
        return checkPage(window, tx, profile, params, now, deadline, kind === 'discoveryCheck');
      if (kind === 'discoveryCapabilities') {
        z.object({ theater: theaterSchema }).strict().parse(params);
        return assertResponse(
          resourceSchemas.PublicDiscoveryCapabilities,
          envelope(profile, { version: 1, boards: ['latest', 'views', 'growth7d'], ready: true }),
        );
      }
      if (kind === 'discovery' || kind === 'discoveryPage')
        return discovery(window, tx, profile, params, now, deadline);
      if (kind === 'summary') {
        z.object({ theater: theaterSchema }).strict().parse(params);
        return summary(window, tx, profile, now, theater);
      }
      if (!['video', 'videos', 'channel', 'channels'].includes(kind))
        throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
      const query = resourceCatalogQuery.parse(params);
      if (query.includeAutomation) throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
      if ((kind === 'video' && !query.videoId) || (kind === 'channel' && !query.channelId))
        throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
      return kind === 'channel' || kind === 'channels'
        ? channelPage(window, tx, profile, query, kind === 'channel')
        : videoPage(window, tx, profile, query, kind === 'video', now);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
