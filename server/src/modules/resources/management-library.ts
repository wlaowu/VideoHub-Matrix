import { and, asc, count, desc, eq, gt, gte, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { type z } from 'zod';
import { resourceSchemas as schema } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Tx } from '../../db/client.ts';
import {
  channels,
  discoveries,
  observations,
  resourceJobs,
  videos,
} from '../../db/schema/resources.ts';
import { visible } from './status.ts';
import { dailyBudget, effectiveLimit, statisticsLimit } from './quota.ts';
import { failureStates, probeEligibility } from './management-failures.ts';
import { iso, type SettingsRow } from './management-state.ts';
import { cleanResourceSourceText } from './source-text.ts';
import { normalized } from './classification.ts';
import { dailyCounts } from './daily-counts.ts';
import { nextDay, policy } from './policy.ts';

import { longResource, minDurationExclusive } from './duration-policy.ts';

type Query = z.infer<typeof schema.Query>;
type RankingQuery = z.infer<typeof schema.RankingQuery>;
type Video = typeof videos.$inferSelect;
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');
const likeContains = (column: unknown, term: string) =>
  sql`${column} ilike ${'%' + escapeLike(term) + '%'} escape '\\'`;
function videoItem(v: Video) {
  const raw = schema.Video.strip().parse(v.metadata);
  return {
    ...raw,
    ...cleanResourceSourceText(raw),
    viewCount: v.viewCount,
    curatedTitle:
      v.curatedTitle === null
        ? null
        : cleanResourceSourceText({ ...raw, title: v.curatedTitle }).title,
    genre: v.genre,
    state: v.state,
    ...(v.sourceHold ? { sourceHold: v.sourceHold } : {}),
    available: v.available,
    revision: Number(v.revision),
    source: v.source,
    admissionEvidence: v.metadata._legacyEnglishMatch
      ? ['旧中文库英文关键词命中，待复核']
      : v.metadata._admission,
    matches: v.matches.filter((m) => schema.StoredVideo.shape.matches.element.safeParse(m).success),
    collectedAt: iso(v.createdAt),
    needsFormatReview: Boolean(v.metadata._needsFormatReview),
  };
}
export async function automationView(tx: Tx, row: SettingsRow, day: string, version?: string) {
  const [stats] = await tx
    .select({
      activeChannels: sql<number>`count(*) filter(where ${channels.state}='active')`.mapWith(
        Number,
      ),
      pausedChannels: sql<number>`count(*) filter(where ${channels.state}<>'active')`.mapWith(
        Number,
      ),
    })
    .from(channels)
    .where(eq(channels.theater, row.theater));
  const a = policy(row).automation ?? {};
  return {
    enabled: a.enabled ?? false,
    revision: a.revision ?? 0,
    ...stats,
    popularIntervalDays: 7,
    popularDailyLimit: 15,
    popularRequestsUsed: a.popularDay === day ? (a.popularUsed ?? 0) : 0,
    discoverySearchReserve: row.config.discoverySearchReserve,
    publication: {
      minDurationExclusive,
      titleOnly: row.theater !== 'en',
      manualImports: version === '2',
    },
    exploration: { searchLimit: 3, dataLimit: 30, verificationLimit: 10, admissionLimit: 5 },
  };
}
export async function channelList(tx: Tx, q: Query, row: SettingsRow) {
  const filter = and(
    q.channelId ? eq(channels.id, q.channelId) : undefined,
    q.q ? likeContains(channels.searchText, normalized(q.q)) : undefined,
    q.state ? sql`${channels.state}::text=${q.state}` : undefined,
  );
  const [{ total }] = await tx
    .select({ total: count() })
    .from(channels)
    .where(and(eq(channels.theater, row.theater), filter));
  const selected = await tx
    .select()
    .from(channels)
    .where(and(eq(channels.theater, row.theater), filter))
    .orderBy(desc(channels.createdAt), asc(channels.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const ids = selected.map((r) => r.id);
  const counts = ids.length
    ? await tx
        .select({
          id: videos.channelId,
          genre: videos.genre,
          n: count(),
          published: sql<number>`count(*) filter(where ${visible})`.mapWith(Number),
        })
        .from(videos)
        .innerJoin(
          channels,
          and(eq(channels.theater, videos.theater), eq(channels.id, videos.channelId)),
        )
        .where(and(eq(videos.theater, row.theater), inArray(videos.channelId, ids), longResource))
        .groupBy(videos.channelId, videos.genre)
        .orderBy(desc(count()), asc(videos.genre))
    : [];
  const channel = sql<string>`${resourceJobs.params}->>'channelId'`,
    lane = q.includeAutomation
      ? sql<string>`case when ${resourceJobs.params}->>'lane'='popular' then 'popular' else 'latest' end`
      : sql<string>`'latest'::text`;
  const jobs =
    q.includeProgress && ids.length
      ? await tx
          .selectDistinctOn([channel, lane], {
            id: resourceJobs.id,
            state: resourceJobs.state,
            updatedAt: resourceJobs.updatedAt,
            channel,
            lane,
          })
          .from(resourceJobs)
          .where(
            and(
              eq(resourceJobs.theater, row.theater),
              eq(resourceJobs.kind, 'sync'),
              inArray(channel, ids),
            ),
          )
          .orderBy(channel, lane, desc(resourceJobs.createdAt), asc(resourceJobs.id))
      : [];
  const allowed = q.includeFailureState ? await probeEligibility(tx, row) : new Set<string>();
  const items = selected.map((c) => {
    const m = schema.Channel.strip().parse(c.metadata),
      local = counts.filter((r) => r.id === c.id);
    const rules = row.rules.filter((r) => r.enabled),
      text = normalized(m.title + '\n' + m.description);
    const named = [
      ...new Set(
        rules
          .filter((r) => r.include.some((g) => g.every((t) => text.includes(normalized(t)))))
          .map((r) => r.genre),
      ),
    ];
    const genres = named.length === 1 ? named : local.map((r) => r.genre);
    const matching = rules.filter((r) => genres.includes(r.genre)),
      queries = new Set<string>();
    for (let n = 0; n < 3; n++)
      for (const rule of matching) {
        const query = rule.include[n]?.join(' ');
        if (queries.size < 3 && query && query.length <= 100) queries.add(query);
      }
    const collection = Object.fromEntries(
      jobs
        .filter((j) => j.channel === c.id)
        .map((j) => [
          j.lane === 'popular' ? 'popularCollection' : 'collection',
          { jobId: j.id, state: j.state, updatedAt: iso(j.updatedAt) },
        ]),
    );
    return {
      ...m,
      state: c.state,
      ...(c.sourceBlocked ? { sourceBlocked: true } : {}),
      revision: Number(c.revision),
      lastScanAt: c.lastScanAt ? iso(c.lastScanAt) : null,
      collectedCount: local.reduce((a, r) => a + r.n, 0),
      publishedCount: row.config.enabled ? local.reduce((a, r) => a + r.published, 0) : 0,
      ...collection,
      ...(q.includeFailureState ? { failureStates: failureStates(row, allowed, c.id) } : {}),
      ...(q.includeAutomation
        ? {
            explorationQueries: [...queries],
            explorationBasis:
              named.length === 1 ? 'channel_metadata' : local.length ? 'library_genre' : 'unknown',
          }
        : {}),
    };
  });
  return { items, page: q.page, pageSize: q.pageSize, total };
}
const textFilter = (q: string) =>
  q
    ? or(likeContains(videos.searchText, normalized(q)), likeContains(videos.curatedTitle, q))
    : undefined;
export async function videoList(
  tx: Tx,
  q: Query,
  candidates: boolean,
  row: SettingsRow,
  now: number,
) {
  const state = q.state ?? (candidates ? 'candidate' : undefined);
  const filter = and(
    longResource,
    state ? sql`${videos.state}::text=${state}` : undefined,
    q.sourceHold
      ? sql`case when ${channels.sourceBlocked} then 'blocked' else ${videos.sourceHold} end = ${q.sourceHold}`
      : undefined,
    q.channelId ? eq(videos.channelId, q.channelId) : undefined,
    q.videoId ? eq(videos.id, q.videoId) : undefined,
    q.genre ? eq(videos.genre, q.genre) : undefined,
    textFilter(q.q),
    q.minViews !== undefined ? gte(videos.viewCount, q.minViews) : undefined,
    q.minDuration !== undefined ? gte(videos.durationSeconds, q.minDuration) : undefined,
    q.maxDuration !== undefined ? lte(videos.durationSeconds, q.maxDuration) : undefined,
    q.publishedAfter ? gte(videos.publishedAt, q.publishedAfter) : undefined,
    q.publishedBefore ? lte(videos.publishedAt, q.publishedBefore) : undefined,
  );
  const sort = {
    newest: desc(videos.publishedAt),
    collected: desc(videos.createdAt),
    views: sql`${videos.viewCount} desc nulls last`,
    duration: sql`${videos.durationSeconds} desc nulls last`,
  };
  const [{ total }] = await tx
    .select({ total: count() })
    .from(videos)
    .innerJoin(
      channels,
      and(eq(channels.theater, videos.theater), eq(channels.id, videos.channelId)),
    )
    .where(and(eq(videos.theater, row.theater), filter));
  const selected = await tx
    .select({ video: videos, channelState: channels.state, channelBlocked: channels.sourceBlocked })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, row.theater), eq(videos.channelId, channels.id)))
    .where(and(eq(videos.theater, row.theater), filter))
    .orderBy(sort[q.sort], asc(videos.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const ids = selected.map((r) => r.video.id);
  const decisions = new Map<string, z.infer<typeof schema.StoredVideo>['automation']>();
  if (q.includeAutomation && ids.length) {
    const results = await tx
      .select({ id: discoveries.videoId, decision: discoveries.reviewSummary })
      .from(discoveries)
      .where(and(eq(discoveries.theater, row.theater), inArray(discoveries.videoId, ids)));
    for (const r of results) {
      const parsed = schema.StoredVideo.shape.automation.unwrap().strip().safeParse(r.decision);
      if (!parsed.success) continue;
      const d = parsed.data;
      decisions.set(String(r.id), {
        ...d,
        state: q.includeAutomation === '1' && d.state === 'rejected' ? 'candidate' : d.state,
      });
    }
  }
  const items = selected.map(({ video: v, channelState, channelBlocked }) => {
    if (channelBlocked) v.sourceHold = 'blocked';
    if (q.includeAutomation && v.metadata._recheck) {
      const review = schema.StoredVideo.shape.automation.unwrap().safeParse(v.metadata._recheck);
      if (review.success) decisions.set(v.id, review.data);
      else decisions.delete(v.id);
    }
    const reasons: string[] = [];
    if (!row.config.enabled) reasons.push('library_disabled');
    if (v.state !== 'published') reasons.push('not_published');
    if (!v.available) reasons.push('source_unavailable');
    if (v.sourceHold) reasons.push('source_restricted');
    if (channelState === 'hidden') reasons.push('channel_hidden');
    return {
      ...videoItem(v),
      ...(decisions.has(v.id) ? { automation: decisions.get(v.id) } : {}),
      ...(q.includePublication
        ? { publication: { visible: !reasons.length, reasons, checkedAt: iso(now) } }
        : {}),
    };
  });
  return { items, page: q.page, pageSize: q.pageSize, total };
}

export async function rankings(
  tx: Tx,
  q: RankingQuery,
  row: SettingsRow,
  day: string,
  now: number,
) {
  const days = q.days ?? (q.board === 'latest' ? 3 : 30),
    offset = (q.page - 1) * q.pageSize;
  const filter = and(
    longResource,
    q.scope === 'history'
      ? or(
          eq(videos.state, 'published'),
          and(eq(videos.state, 'unpublished'), sql`${videos.catalogPublishedAt} is not null`),
        )
      : row.config.enabled
        ? visible
        : sql`false`,
    gte(videos.publishedAt, sql`now()-${days * 24} * interval '1 hour'`),
    lte(videos.publishedAt, sql`now()`),
    q.state ? eq(videos.state, q.state) : undefined,
    q.genre ? eq(videos.genre, q.genre) : undefined,
    textFilter(q.q),
  );
  const [{ total }] = await tx
    .select({ total: count() })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, row.theater), eq(channels.id, videos.channelId)))
    .where(and(eq(videos.theater, row.theater), filter));
  const selected = await tx
    .select({
      v: videos,
      channelState: channels.state,
      channelBlocked: channels.sourceBlocked,
    })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, row.theater), eq(channels.id, videos.channelId)))
    .where(and(eq(videos.theater, row.theater), filter))
    .orderBy(
      q.board === 'views' ? sql`${videos.viewCount} desc nulls last` : desc(videos.publishedAt),
      asc(videos.id),
    )
    .limit(q.pageSize)
    .offset(offset);
  // A status-only check is not a new playback count. Read observations for this
  // page only, excluding the original sample and any superseded values.
  const checked = new Map<string, string>();
  if (selected.length) {
    const samples = await tx
      .select({ id: observations.videoId, at: sql<string>`max(${observations.observedAt})::text` })
      .from(observations)
      .innerJoin(
        videos,
        and(eq(videos.theater, observations.theater), eq(videos.id, observations.videoId)),
      )
      .where(
        and(
          eq(observations.theater, row.theater),
          inArray(
            observations.videoId,
            selected.map(({ v }) => v.id),
          ),
          gt(observations.observedAt, videos.fetchedAt),
          eq(observations.viewCount, videos.viewCount),
        ),
      )
      .groupBy(observations.videoId);
    for (const sample of samples) checked.set(sample.id, iso(sample.at));
  }
  const [job] = await tx
    .select({
      id: resourceJobs.id,
      state: resourceJobs.state,
      errorCode: resourceJobs.errorCode,
      count: sql<number>`coalesce(jsonb_array_length(${resourceJobs.cursor}->'statistics'),0)`,
    })
    .from(resourceJobs)
    .where(
      and(
        eq(resourceJobs.theater, row.theater),
        eq(resourceJobs.kind, 'refresh'),
        sql`${resourceJobs.params}->>'purpose'='statistics-refresh' and ${resourceJobs.params}->>'quotaDate'=${day}`,
      ),
    )
    .orderBy(desc(resourceJobs.createdAt), asc(resourceJobs.id))
    .limit(1);
  const { usage } = await dailyBudget(tx, day, true);
  const other = usage[row.theater === 'zh' ? 'en' : 'zh'].statistics;
  const requestsUsed = usage[row.theater].statistics;
  const projectRequestLimit = 120;
  const limit = Math.min(
    statisticsLimit(row.theater, effectiveLimit(row.config, 'data')),
    Math.max(0, projectRequestLimit - other),
  );
  let state: string = !row.config.enabled
    ? 'disabled'
    : limit === 0
      ? 'paused'
      : (job?.state ?? 'idle');
  if (state === 'queued') {
    const [ordinary] = await tx
      .select({ id: resourceJobs.id })
      .from(resourceJobs)
      .where(
        and(
          eq(resourceJobs.theater, row.theater),
          inArray(resourceJobs.state, ['queued', 'running', 'waiting_quota']),
          ne(resourceJobs.kind, 'refresh'),
          lte(resourceJobs.nextAttemptAt, sql`now()`),
        ),
      )
      .limit(1);
    if (ordinary) state = 'waiting_acquisition';
  }
  const items = selected.map(({ v, channelState, channelBlocked }, n) => {
    if (channelBlocked) v.sourceHold = 'blocked';
    const reasons: string[] = [];
    if (!row.config.enabled) reasons.push('library_disabled');
    if (v.state !== 'published') reasons.push('not_published');
    if (!v.available) reasons.push('source_unavailable');
    if (v.sourceHold) reasons.push('source_restricted');
    if (channelState === 'hidden') reasons.push('channel_hidden');
    return {
      ...videoItem(v),
      rank: offset + n + 1,
      publication: { visible: !reasons.length, reasons, checkedAt: iso(now) },
      statisticsFetchedAt: checked.get(v.id) ?? iso(v.metadata.fetchedAt as string),
      statisticsSource: checked.has(v.id) ? 'checked' : 'collected',
    };
  });
  return {
    items,
    page: q.page,
    pageSize: q.pageSize,
    total,
    statistics: {
      date: day,
      state,
      jobId: job?.id ?? null,
      errorCode: job?.errorCode ?? null,
      requestsUsed,
      projectRequestsUsed: requestsUsed + other,
      projectRequestLimit,
      requestLimit: limit,
      checkedCount: job?.count ?? 0,
      nextResetAt: iso(nextDay(now)),
    },
    ...(q.includeDaily ? { daily: await dailyCounts(tx, row, now, q.includeDaily) } : {}),
  };
}
