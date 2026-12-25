import { deniedChannel } from './source-policy.ts';
import { channelCapacityReached } from './theaters.ts';
import {
  enqueueBoundedChannelSync,
  enqueueDueScans,
  findActiveChannelSync,
} from './channel-scans.ts';
import {
  activeEnglishScanHours,
  type Theater,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { and, eq, inArray, isNull, or, sql, desc } from 'drizzle-orm';
import type { ResourceJob } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Db, Tx } from '../../db/client.ts';
import {
  channels,
  videos,
  resourceJobs,
  discoveries,
  resourceSettings,
  resourceDecisions,
  observations,
  resourceRemovals,
  resourceCache,
} from '../../db/schema/resources.ts';
import {
  reviewVideo,
  normalized,
  englishChannelExcluded,
  englishAdmission,
} from './classification.ts';
import type { Entry, Provider, Video } from './provider.ts';
import { publicVideo } from './provider.ts';
import { resourceHash, policy, WorkError, type Lease, type Settings } from './policy.ts';
import type { Params } from './management-state.ts';
import { discoveryChannels, historicalSourceUnavailable } from './discovery-sources.ts';
import {
  activeDurationExclusion,
  durationExclusion,
  excludedVideoIds,
  exclusionErrors,
  rememberDurationExclusions,
} from './duration-policy.ts';

export type Candidate = {
  id: string;
  evidence?: string;
  durationEvidence?: number;
  metadata?: Entry['metadata'];
  uploads?: string | null;
  country?: string | null;
  defaultLanguage?: string | null;
  qualified?: boolean;
  rejected?: boolean;
  rulesRevision?: string;
  playlistToken?: string;
  playlistTokens?: string[];
  nextPlaylistToken?: string | null;
  ids?: string[];
};
type Identity = {
  kind: string;
  id: string;
  title: string | null;
  thumbnail: string | null;
  publishedAt?: string;
};
export type Cursor = Record<string, unknown> & {
  index?: number;
  ids?: string[];
  pageToken?: string | null;
  tokens?: string[];
  since?: number;
  until?: number;
  phase?: string;
  pages?: number;
  added?: number;
  olderAdded?: number;
  latestMatch?: number;
  backfill?: boolean;
  coverageGap?: boolean;
  uploads?: string | null;
  page?: { ids: string[]; nextPageToken: string | null };
  fetched?: Video[];
  durationImportError?: string;
  waitingAuthors?: Entry[];
  channelIds?: string[];
  entries?: Entry[];
  sources?: Record<string, Identity>;
  verifications?: Record<string, Candidate>;
  discoveryEvents?: Record<string, number>;
  publicationDecisions?: Record<string, unknown>;
  reviewOutcomes?: Record<string, unknown>;
  statistics?: { id: string; viewCount: string; checkedAt: number }[];
  statisticsRequests?: number;
  statusPending?: { id: string; missing: boolean; revision: string; fetched: string }[];
  nextIndex?: number;
  previewState?: { entry?: Entry; latest?: string[]; popular?: string[] };
};
export const identity = (kind: string, meta: Video | Entry['metadata']) => ({
  kind,
  id: meta.id,
  title: meta.title || null,
  thumbnail: meta.thumbnail,
  ...('publishedAt' in meta ? { publishedAt: meta.publishedAt } : {}),
});
type Progress = NonNullable<ResourceJob['progress']>;
export type DiscoverySummary = NonNullable<Progress['discovery']>;
type Counts = Progress & { version: number; scanned: number; matched: number; excluded: number };
export type Work = {
  db: Db;
  j: Lease;
  params: Params;
  cursor: Cursor;
  counts: Counts;
  settings: Settings;
  youtube: Provider;
  done: boolean;
  results: unknown[];
  nextAt: number;
  error: string | null;
  apply: ((tx: Tx, current: Settings) => Promise<void>)[];
};
export function makeContext(db: Db, j: Lease, settings: Settings, youtube: Provider): Work {
  const params: Params = j.params,
    cursor: Cursor = j.cursor;
  const counts: Counts = {
    version: 2,
    scanned: 0,
    matched: 0,
    excluded: 0,
    addedVideos: 0,
    addedChannels: 0,
    duplicates: 0,
    deferred: 0,
    unavailable: 0,
    completedInputs: 0,
    totalInputs: params.inputs?.length ?? 0,
    phase: 'running',
    relatedJobs: [] as string[],
    ...j.counts,
  };
  return {
    db,
    j,
    params,
    cursor,
    counts,
    settings,
    youtube,
    done: true,
    results: j.results,
    nextAt: 0,
    error: null,
    apply: [],
  };
}
export async function catalogChanged(tx: Tx, theater: Theater) {
  await tx
    .update(resourceCache)
    .set({ catalogVersion: sql`${resourceCache.catalogVersion}+1` })
    .where(eq(resourceCache.theater, theater));
}
export async function tombstone(
  db: Db | Tx,
  theater: Theater,
  kind: 'channel' | 'video',
  id: string,
) {
  const [row] = await db
    .select({
      seq: resourceRemovals.seq,
      priorRevision: resourceRemovals.priorRevision,
      removedAt: resourceRemovals.removedAt,
      priorState: resourceRemovals.priorState,
    })
    .from(resourceRemovals)
    .where(
      and(
        eq(resourceRemovals.theater, theater),
        eq(resourceRemovals.kind, kind),
        eq(resourceRemovals.resourceHash, resourceHash(id)),
        isNull(resourceRemovals.restoredAt),
      ),
    );
  return row;
}
export const watermark = (w: Work) =>
  BigInt(String(w.j.kind === 'import' ? (w.params.restoreThrough ?? 0) : 0));
async function restored(tx: Tx, row: { seq: bigint } | undefined) {
  if (row)
    await tx
      .update(resourceRemovals)
      .set({ restoredAt: sql`now()` })
      .where(eq(resourceRemovals.seq, row.seq));
}
export async function admit(tx: Tx, w: Work, current: Settings, entry: Entry, child: boolean) {
  const id = entry.metadata.id;
  if (deniedChannel(current.config, id, entry.metadata.title)) return false;
  if (current.theater === 'en' && englishChannelExcluded(entry)) return false;
  const [present] = await tx
    .select()
    .from(channels)
    .where(and(eq(channels.theater, w.settings.theater), eq(channels.id, id)));
  if (present) {
    if (present.sourceBlocked) return false;
    if (child) {
      w.counts.duplicates++;
      const activeSync =
        present.state === 'active' ? await findActiveChannelSync(tx, w.settings.theater, id) : null;
      if (activeSync) {
        if (!w.counts.relatedJobs.includes(activeSync.id)) w.counts.relatedJobs.push(activeSync.id);
      } else {
        const [previous] = await tx
          .select({ id: resourceJobs.id, state: resourceJobs.state })
          .from(resourceJobs)
          .where(
            and(
              eq(resourceJobs.theater, w.settings.theater),
              eq(resourceJobs.kind, 'sync'),
              sql`${resourceJobs.params}->>'channelId'=${id}`,
            ),
          )
          .orderBy(desc(resourceJobs.createdAt))
          .limit(1);
        if (
          present.state === 'active' &&
          (w.params.forceRefresh ||
            w.params.purpose === 'channel-collect' ||
            !previous ||
            previous.state !== 'succeeded')
        ) {
          const syncId = await enqueueBoundedChannelSync(tx, current, id);
          if (!w.counts.relatedJobs.includes(syncId)) w.counts.relatedJobs.push(syncId);
        } else if (previous && !w.counts.relatedJobs.includes(previous.id)) {
          w.counts.relatedJobs.push(previous.id);
        }
      }
    }
    return present.state === 'active';
  }
  const removal = await tombstone(tx, w.settings.theater, 'channel', id);
  if (removal && (!child || removal.seq > watermark(w))) return false;
  if (await channelCapacityReached(tx, current)) return false;
  await tx.insert(channels).values({
    theater: w.settings.theater,
    id,
    metadata: {
      ...entry.metadata,
      _uploads: entry.uploads,
      _country: entry.country ?? null,
      _defaultLanguage: entry.defaultLanguage ?? null,
    },
    searchText: normalized(entry.metadata.title + ' ' + entry.metadata.description),
    revision: removal ? removal.priorRevision + 2n : 1n,
    scanParentId: child ? w.j.id : null,
  });
  await restored(tx, removal);
  w.counts.addedChannels++;
  if (child) {
    const [job] = await enqueueDueScans(tx, current, id);
    if (job) w.counts.relatedJobs.push(job.id);
  }
  await catalogChanged(tx, w.settings.theater);
  return true;
}
async function knownOrRemoved(tx: Tx, settings: Settings, id: string) {
  const [known] = await tx
    .select({ id: channels.id })
    .from(channels)
    .where(and(eq(channels.theater, settings.theater), eq(channels.id, id)));
  return known || (await tombstone(tx, settings.theater, 'channel', id));
}
export async function freshIds(
  db: Db | Tx,
  theater: Theater,
  ids: string[],
  through = 0n,
  source = 'discovery',
) {
  if (!ids.length) return [];
  const hashes = ids.map(resourceHash);
  const existing = await db
    .select({ id: videos.id })
    .from(videos)
    .where(and(eq(videos.theater, theater), inArray(videos.id, ids)));
  const decisions = await db
    .select({ hash: resourceDecisions.resourceHash })
    .from(resourceDecisions)
    .where(
      and(eq(resourceDecisions.theater, theater), inArray(resourceDecisions.resourceHash, hashes)),
    );
  const removed = await db
    .select({ hash: resourceRemovals.resourceHash })
    .from(resourceRemovals)
    .where(
      and(
        eq(resourceRemovals.theater, theater),
        eq(resourceRemovals.kind, 'video'),
        isNull(resourceRemovals.restoredAt),
        or(
          activeDurationExclusion,
          and(isNull(resourceRemovals.policyReason), sql`${resourceRemovals.seq}>${through}`),
        ),
        inArray(resourceRemovals.resourceHash, hashes),
      ),
    );
  // A rule-based exclusion expires on a rules edit. Manual decisions above never expire.
  const rejected =
    source !== 'import'
      ? await db
          .select({ id: discoveries.videoId })
          .from(discoveries)
          .innerJoin(resourceSettings, eq(resourceSettings.theater, discoveries.theater))
          .where(
            and(
              eq(discoveries.theater, theater),
              inArray(discoveries.videoId, ids),
              eq(discoveries.excludedRevision, resourceSettings.rulesRevision),
              or(isNull(discoveries.recheckAt), sql`${discoveries.recheckAt}>now()`),
              // Latest ignores view thresholds. A low-view search result must
              // not prevent publication through an eligible uploads playlist.
              source === 'latest'
                ? sql`(${discoveries.reviewSummary}->>'latestEligible') is distinct from 'true'`
                : undefined,
            ),
          )
      : [];
  const seen = new Set([...decisions, ...removed].map((r) => r.hash));
  for (const r of [...existing, ...rejected]) seen.add(resourceHash(r.id));
  return [...new Set(ids)].filter((id) => !seen.has(resourceHash(id)));
}
async function noteDiscovery(
  tx: Tx,
  current: Settings,
  id: string,
  now: number,
  rejected: boolean,
  transient: boolean,
) {
  const excludedRevision = rejected ? current.rulesRevision : null;
  const recheckAt = transient ? sql`now()+interval '24 hours'` : null;
  const [row] = await tx
    .insert(discoveries)
    .values({
      theater: current.theater,
      videoId: id,
      firstSeenAt: new Date(now).toISOString(),
      excludedRevision,
      recheckAt,
    })
    .onConflictDoUpdate({
      target: [discoveries.theater, discoveries.videoId],
      set: { excludedRevision, recheckAt },
    })
    .returning({ first: discoveries.firstSeenAt, ingested: discoveries.firstIngestedAt });
  return row;
}

// Only an explicit import may recheck a previously published source withdrawn
// by status monitoring. Preserve the original publication and attribution.
async function recheckWithdrawn(w: Work, id: string) {
  const theater = w.settings.theater;
  const eligible = and(
    eq(videos.theater, theater),
    eq(videos.id, id),
    eq(videos.state, 'published'),
    eq(videos.available, false),
    isNull(videos.sourceHold),
  );
  const [previous] = await w.db
    .select({ revision: videos.revision, channel: videos.channelId, created: videos.createdAt })
    .from(videos)
    .where(eligible);
  if (!previous) return false;
  const [video] = await w.youtube.videos([id]);
  if (
    !video ||
    video.id !== id ||
    video.channelId !== previous.channel ||
    durationExclusion(video) ||
    !video.eligibility.public
  )
    throw new WorkError('RESOURCE_UNAVAILABLE');
  w.apply.push(async (tx, current) => {
    const [channel] = await tx
      .select()
      .from(channels)
      .where(
        and(
          eq(channels.theater, theater),
          eq(channels.id, previous.channel),
          eq(channels.state, 'active'),
          eq(channels.sourceBlocked, false),
        ),
      );
    if (!channel) throw new WorkError('RESOURCE_CHANNEL_PAUSED');
    const country =
      typeof channel.metadata._country === 'string' ? channel.metadata._country : null;
    const admission =
      theater === 'en'
        ? englishAdmission(
            video,
            country,
            current.config.verifiedEnglishChannels.includes(previous.channel),
          )
        : null;
    if (
      (admission &&
        englishChannelExcluded({ country, metadata: { title: channel.metadata.title } })) ||
      reviewVideo(video, current.rules, 'import', admission).state !== 'published'
    )
      throw new WorkError('RESOURCE_UNAVAILABLE');
    // A withdrawn listing may return with different attribution. Keep the
    // original metadata and apply the same gate to the fresh evidence.
    const [decision] = await tx
      .select({
        hold: sql<string | null>`resource_video_hold(${resourceSettings.config}->'sourcePolicy',
        resource_brand_patterns(${resourceSettings.config}->'sourcePolicy'),
        ${video.channelId}, ${id}, ${JSON.stringify(publicVideo(video))}::jsonb)`,
      })
      .from(resourceSettings)
      .where(eq(resourceSettings.theater, theater));
    if (!decision || decision.hold) throw new WorkError('RESOURCE_UNAVAILABLE');
    const changed = await tx
      .update(videos)
      .set({
        available: true,
        revision: sql`${videos.revision}+1`,
        statusPending: null,
        statusCheckedAt: sql`now()`,
        durationSeconds: video.durationSeconds,
        metadata: sql`jsonb_set(${videos.metadata},'{durationSeconds}',to_jsonb(${video.durationSeconds}::integer))`,
      })
      .where(
        and(
          eligible,
          eq(videos.revision, previous.revision),
          eq(videos.createdAt, previous.created),
        ),
      );
    if (!changed.rowCount) throw new WorkError('RESOURCE_UNAVAILABLE');
    w.counts.scanned++;
    w.counts.matched++;
    (w.cursor.sources ??= {})[w.cursor.index ?? 0] = identity('video', video);
    await catalogChanged(tx, theater);
  });
  return true;
}

export async function ingest(
  w: Work,
  ids: string[],
  source: string,
  scope: {
    since?: number;
    until?: number;
    channelId?: string;
    limit?: number;
    channels?: number;
    recentSince?: number;
    collectAuthors?: boolean;
    onNewAuthor?: (id: string) => void;
  } = {},
) {
  const { db, cursor, counts } = w,
    through = watermark(w);
  if (
    source === 'import' &&
    ids.length === 1 &&
    !cursor.fetched &&
    (await recheckWithdrawn(w, ids[0]))
  )
    return true;
  const fresh = await freshIds(db, w.settings.theater, ids, through, source);
  if (!cursor.fetched && fresh.length) {
    cursor.fetched = await w.youtube.videos(fresh);
    w.done = false;
    return false;
  }
  const byId = new Map(cursor.fetched?.map((v) => [v.id, v]));
  const fetched = fresh.flatMap((id) => byId.get(id) ?? []);
  const videoSource = (v: Video) =>
    scope.recentSince !== undefined && Date.parse(v.publishedAt) < scope.recentSince
      ? 'backfill'
      : source;
  const eligible = fetched.filter(
    (v) =>
      !durationExclusion(v) &&
      (!scope.channelId || scope.channelId === v.channelId) &&
      Date.parse(v.publishedAt) >= (scope.since ?? 0) &&
      Date.parse(v.publishedAt) <= (scope.until ?? Infinity),
  );
  const authors = [
    ...new Set(
      eligible
        .filter((v) => {
          const admission =
            w.settings.theater === 'en'
              ? englishAdmission(
                  v,
                  null,
                  w.settings.config.verifiedEnglishChannels?.includes(v.channelId) ?? false,
                )
              : null;
          if (admission?.blocked || deniedChannel(w.settings.config, v.channelId, v.channelTitle))
            return false;
          const decision = reviewVideo(v, w.settings.rules, videoSource(v), admission);
          return (
            decision.matches.length && (!scope.collectAuthors || decision.state === 'published')
          );
        })
        .map((v) => v.channelId),
    ),
  ];
  const present = authors.length
    ? await db
        .select({ id: channels.id })
        .from(channels)
        .where(and(eq(channels.theater, w.settings.theater), inArray(channels.id, authors)))
    : [];
  const missing = authors
    .filter((id) => !present.some((c) => c.id === id))
    .slice(0, scope.channels);
  const lookup =
    source === 'discovery'
      ? missing.filter((id) => !historicalSourceUnavailable(w, { id }))
      : missing;
  const entries =
    cursor.waitingAuthors ??
    (source === 'discovery'
      ? await discoveryChannels(w, lookup)
      : missing.length
        ? await w.youtube.channels({ id: missing.join(',') })
        : []);
  if (!entries) return false;
  if (source === 'discovery' && !cursor.waitingAuthors)
    counts.unavailable += missing.length - entries.length;
  w.apply.push(async (tx, current) => {
    const remaining = await freshIds(tx, w.settings.theater, ids, through, source);
    const previouslyExcluded = await excludedVideoIds(
      tx,
      current.theater,
      source === 'import' ? ids.filter((id) => !remaining.includes(id)) : [],
    );
    const excluded = await rememberDurationExclusions(
      tx,
      current.theater,
      fetched.filter((v) => remaining.includes(v.id)),
    );
    for (const reason of [...previouslyExcluded.values(), ...excluded.values()]) {
      counts.excluded++;
      if (source === 'import') cursor.durationImportError ??= exclusionErrors[reason];
    }
    counts.scanned += ids.length;
    counts.duplicates += ids.length - remaining.length - previouslyExcluded.size;
    counts.unavailable += remaining.filter((id) => !fetched.some((v) => v.id === id)).length;
    if (source === 'import' && remaining.length && !fetched.length)
      throw new WorkError('RESOURCE_NOT_FOUND');
    const waiting: Entry[] = [];
    for (const entry of entries) {
      const id = entry.metadata.id;
      if (deniedChannel(current.config, id, entry.metadata.title)) continue;
      if (
        scope.collectAuthors &&
        !eligible.some((v) => {
          if (v.channelId !== id || !remaining.includes(v.id)) return false;
          const admission =
            current.theater === 'en'
              ? englishAdmission(
                  v,
                  entry.country,
                  current.config.verifiedEnglishChannels?.includes(id) ?? false,
                )
              : null;
          return reviewVideo(v, current.rules, videoSource(v), admission).state === 'published';
        })
      )
        continue;
      const before = counts.addedChannels;
      const accepted = await admit(tx, w, current, entry, scope.collectAuthors ?? false);
      if (counts.addedChannels > before) scope.onNewAuthor?.(id);
      if (
        scope.collectAuthors &&
        !accepted &&
        !(current.theater === 'en' && englishChannelExcluded(entry)) &&
        !(await knownOrRemoved(tx, current, id)) &&
        (await channelCapacityReached(tx, current))
      )
        waiting.push(entry);
    }
    const waitingIds = new Set(waiting.map((entry) => entry.metadata.id));
    if (waiting.length) {
      cursor.waitingAuthors = waiting;
      cursor.fetched = eligible.filter(
        (v) => waitingIds.has(v.channelId) && remaining.includes(v.id),
      );
      counts.scanned -= cursor.fetched.length;
    } else delete cursor.waitingAuthors;
    let added = 0;
    const matchedAuthors = new Map<string, number>();
    for (const v of fetched) {
      if (!remaining.includes(v.id) || waitingIds.has(v.channelId)) continue;
      if (source === 'import') (cursor.sources ??= {})[cursor.index ?? 0] = identity('video', v);
      if (excluded.has(v.id)) continue;
      if (
        deniedChannel(current.config, v.channelId, v.channelTitle) ||
        entries.some(
          (e) =>
            e.metadata.id === v.channelId &&
            deniedChannel(current.config, v.channelId, e.metadata.title),
        )
      ) {
        counts.excluded++;
        const now = Date.now();
        await noteDiscovery(tx, current, v.id, now, true, false);
        await tx
          .update(discoveries)
          .set({
            reviewSummary: {
              state: 'rejected',
              reasons: ['publisher_blocked'],
              checkedAt: new Date(now).toISOString(),
              automatic: true,
              source: videoSource(v),
              rulesRevision: Number(current.rulesRevision),
            },
          })
          .where(and(eq(discoveries.theater, current.theater), eq(discoveries.videoId, v.id)));
        continue;
      }
      if (!eligible.includes(v)) {
        counts.excluded++;
        continue;
      }
      const [channel] = await tx
        .select({
          state: channels.state,
          metadata: channels.metadata,
          sourceBlocked: channels.sourceBlocked,
        })
        .from(channels)
        .where(and(eq(channels.theater, w.settings.theater), eq(channels.id, v.channelId)));
      if (channel && (channel.sourceBlocked || channel.state !== 'active')) {
        if (source === 'import') throw new WorkError('RESOURCE_CHANNEL_PAUSED');
        counts.deferred++;
        continue;
      }
      const now = Date.now(),
        removal = await tombstone(tx, w.settings.theater, 'video', v.id);
      const verified =
        current.theater === 'en' &&
        (current.config.verifiedEnglishChannels?.includes(v.channelId) ?? false);
      const origin = videoSource(v);
      const author = entries.find((e) => e.metadata.id === v.channelId);
      const admission =
        current.theater === 'en'
          ? englishAdmission(v, channel?.metadata._country ?? author?.country, verified)
          : null;
      const blocked = !!(
        admission &&
        (admission.blocked ||
          (channel &&
            englishChannelExcluded({
              metadata: { title: channel.metadata.title },
              country:
                typeof channel.metadata._country === 'string' ? channel.metadata._country : null,
            })) ||
          (!channel && author && englishChannelExcluded(author)))
      );
      const d = reviewVideo(v, current.rules, origin, admission);
      if (blocked && !d.reasons.includes('language_mismatch')) d.reasons.push('language_mismatch');
      if (removal && ['rejected', 'unpublished'].includes(removal.priorState)) {
        d.reasons.push('previously_removed');
      }
      if (d.reasons.length) d.state = 'rejected';
      const rejected = d.state === 'rejected';
      const excludeOnly =
        blocked ||
        !d.genre ||
        (rejected && (scope.collectAuthors || origin === 'backfill' || !channel));
      const defer =
        !excludeOnly &&
        (!channel ||
          added >= (scope.limit ?? Infinity) ||
          (origin === 'backfill' && (cursor.olderAdded ?? 0) >= current.config.popularLimit));
      const latestEligible =
        excludeOnly &&
        rejected &&
        !blocked &&
        !removal &&
        origin !== 'latest' &&
        current.rules.some((r) => r.enabled && r.minViews !== null) &&
        reviewVideo(v, current.rules, 'latest', admission).state === 'published';
      const transient = !v.thumbnail || !v.eligibility.public || latestEligible;
      const history = await noteDiscovery(
        tx,
        current,
        v.id,
        now,
        excludeOnly && rejected,
        excludeOnly && transient,
      );
      const firstSeenAt = Date.parse(history.first);
      (cursor.discoveryEvents ??= {})[v.id] = firstSeenAt;
      if (defer) {
        counts.deferred++;
        continue;
      }
      const decision = {
        state: d.state,
        reasons: d.reasons,
        rulesRevision: Number(current.rulesRevision),
        policyRevision: policy(current).automation?.revision ?? 0,
        source: origin,
        checkedAt: new Date(now).toISOString(),
        taskId: w.j.id,
      };
      (cursor.publicationDecisions ??= {})[v.id] = decision;
      const outcome = { state: d.state, genre: d.genre, firstSeenAt, evidence: v.eligibility };
      (cursor.reviewOutcomes ??= {})[v.id] = outcome;
      // For legacy manual restorations lacking ingestion history, the removal
      // timestamp is the last known evidence that the item was already in stock.
      const createdAt =
        history.ingested ??
        (removal && removal.priorState !== 'not_ingested' ? removal.removedAt : sql`now()`);
      await tx
        .update(discoveries)
        .set({
          reviewSummary: {
            ...decision,
            ...outcome,
            automatic: true,
            latestEligible,
            retryable: rejected && !removal && !blocked,
          },
          ...(excludeOnly ? {} : { firstIngestedAt: createdAt }),
        })
        .where(and(eq(discoveries.theater, current.theater), eq(discoveries.videoId, v.id)));
      if (excludeOnly || !d.genre) {
        counts.excluded++;
        continue;
      }
      const [stored] = await tx
        .insert(videos)
        .values({
          theater: w.settings.theater,
          id: v.id,
          channelId: v.channelId,
          createdAt,
          metadata: {
            ...publicVideo(v),
            _audioLanguage: v.audioLanguage,
            _textLanguage: v.textLanguage,
            _admission: admission?.evidence,
            _needsFormatReview: v.eligibility.needsFormatReview,
          },
          searchText: normalized(v.title + ' ' + v.description),
          viewCount: v.viewCount,
          durationSeconds: v.durationSeconds,
          publishedAt: v.publishedAt,
          fetchedAt: v.fetchedAt,
          genre: d.genre,
          state: d.state,
          catalogPublishedAt: d.state === 'published' ? sql`now()` : null,
          matches: d.matches,
          source: origin,
          revision: removal ? removal.priorRevision + 2n : 1n,
        })
        .returning({ hold: videos.sourceHold });
      if (v.viewCount !== null)
        await tx
          .insert(observations)
          .values({
            theater: w.settings.theater,
            videoId: v.id,
            viewCount: v.viewCount,
            observedAt: v.fetchedAt,
          })
          .onConflictDoNothing();
      await restored(tx, removal);
      if (origin === 'backfill') cursor.olderAdded = (cursor.olderAdded ?? 0) + 1;
      if (stored.hold) counts.excluded++;
      if (!stored.hold && d.state !== 'rejected') {
        const at = Date.parse(v.publishedAt);
        cursor.latestMatch = Math.max(cursor.latestMatch ?? 0, at);
        matchedAuthors.set(v.channelId, Math.max(matchedAuthors.get(v.channelId) ?? 0, at));
      }
      added++;
      counts.addedVideos++;
      if (!stored.hold) counts.matched++;
    }
    for (const [id, at] of matchedAuthors) {
      await tx
        .update(channels)
        .set({
          lastQualifiedAt: sql`greatest(${channels.lastQualifiedAt},${new Date(at).toISOString()}::timestamptz)`,
          quietScans: 0,
          nextScanAt: sql`least(${channels.nextScanAt},now()+(${current.theater === 'en' && at >= Date.now() - 7 * 86400000 ? activeEnglishScanHours(current.config.syncHours) : current.config.syncHours})::int * interval '1 hour')`,
        })
        .where(and(eq(channels.theater, current.theater), eq(channels.id, id)));
    }
    if (added) await catalogChanged(tx, w.settings.theater);
  });
  delete cursor.fetched;
  return true;
}
