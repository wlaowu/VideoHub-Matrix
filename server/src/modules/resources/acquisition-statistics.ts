import type { Theater } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { and, desc, eq, ne, inArray, gte, isNull, notInArray, sql } from 'drizzle-orm';
import { videos, channels, observations, resourceJobs } from '../../db/schema/resources.ts';
import type { Db, Tx } from '../../db/client.ts';
import { catalogChanged, type Cursor, type Work } from './acquisition-context.ts';
import { quotaDay, hash } from './policy.ts';
import { dailyBudget, effectiveLimit, statisticsLimit, subBudgetAvailable } from './quota.ts';
import { longResource } from './duration-policy.ts';

export function statisticsId(theater: Theater, day: string) {
  const h = hash('resource-statistics-v2:' + theater + ':' + day);
  return (
    h.slice(0, 8) +
    '-' +
    h.slice(8, 12) +
    '-5' +
    h.slice(13, 16) +
    '-8' +
    h.slice(17, 20) +
    '-' +
    h.slice(20, 32)
  );
}

const batchSize = 50;
type Pending = NonNullable<Cursor['statusPending']>[number];

const eligible = and(
  longResource,
  inArray(videos.state, ['published', 'candidate']),
  eq(videos.available, true),
  ne(channels.state, 'hidden'),
  eq(channels.sourceBlocked, false),
  isNull(videos.sourceHold),
);
export const statisticRows = (db: Db | Tx, theater: Theater, ids?: string[]) =>
  db
    .select({
      id: videos.id,
      revision: videos.revision,
      fetched: videos.fetchedAt,
      checked: videos.statusCheckedAt,
      pending: videos.statusPending,
    })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, theater), eq(videos.channelId, channels.id)))
    .where(and(eq(videos.theater, theater), eligible, ids ? inArray(videos.id, ids) : undefined));

type Row = Awaited<ReturnType<typeof statisticRows>>[number];
function matches(row: Row, entry: Pick<Pending, 'revision' | 'fetched'>) {
  return String(row.revision) === entry.revision && row.fetched === entry.fetched;
}
function guard(theater: Theater, row: Row) {
  return and(
    eq(videos.theater, theater),
    eq(videos.id, row.id),
    eq(videos.available, true),
    inArray(videos.state, ['published', 'candidate']),
    eq(videos.revision, row.revision),
    eq(videos.fetchedAt, row.fetched),
    row.checked ? eq(videos.statusCheckedAt, row.checked) : isNull(videos.statusCheckedAt),
    row.pending ? eq(videos.statusPending, row.pending) : isNull(videos.statusPending),
  );
}

// Read the last initialized pre-upgrade job only. A cancelled/empty day
// neither supersedes its predecessor nor revives an already consumed cursor.
async function legacyPending(w: Work, day: string) {
  const [last] = await w.db
    .select({
      pending: sql<Pending[] | null>`${resourceJobs.cursor}->'statusPending'`,
      migrated: sql<boolean>`${resourceJobs.cursor} ? 'statusTracked'`,
    })
    .from(resourceJobs)
    .where(
      and(
        eq(resourceJobs.theater, w.settings.theater),
        eq(resourceJobs.kind, 'refresh'),
        sql`${resourceJobs.params}->>'quotaDate'<${day}`,
        sql`${resourceJobs.params}->>'purpose'='statistics-refresh'`,
        sql`(${resourceJobs.cursor} ? 'statusTracked'
          or ${resourceJobs.cursor}->'statusPending'->0 is not null
          or coalesce((${resourceJobs.cursor}->>'statisticsRequests')::int,0)>0)`,
        gte(resourceJobs.createdAt, sql`now()-interval '8 days'`),
      ),
    )
    .orderBy(sql`${resourceJobs.params}->>'quotaDate' desc`, desc(resourceJobs.createdAt))
    .limit(1);
  return last?.migrated ? [] : (last?.pending ?? []);
}

async function plan(w: Work, day: string, budget: number) {
  const {
    cursor,
    settings: { theater },
  } = w;
  const legacy = await legacyPending(w, day);
  const inherited: Pending[] = [];
  if (legacy.length) {
    const rows = await statisticRows(
      w.db,
      theater,
      legacy.map((e) => e.id),
    );
    for (const row of rows) {
      const entry = legacy.find((e) => e.id === row.id && matches(row, e));
      if (!entry || row.pending || row.checked) continue;
      inherited.push(entry);
      w.apply.push(async (tx) => {
        await tx.update(videos).set({ statusPending: entry }).where(guard(theater, row));
      });
    }
  }
  // Limit in PostgreSQL, never load the library's metadata into the worker.
  // Rotate the entire available inventory under the existing daily quota.
  const rows = await w.db
    .select({
      id: videos.id,
      revision: videos.revision,
      fetched: videos.fetchedAt,
      pending: videos.statusPending,
      population: sql<number>`count(*) over ()::int`,
    })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, theater), eq(videos.channelId, channels.id)))
    .where(
      and(
        eq(videos.theater, theater),
        eligible,
        sql`(${videos.statusCheckedAt} is null or ${videos.statusCheckedAt} < (${day}::date::timestamp at time zone 'America/Los_Angeles'))`,
        inherited.length
          ? notInArray(
              videos.id,
              inherited.map((e) => e.id),
            )
          : undefined,
      ),
    )
    .orderBy(
      sql`${videos.statusPending} is null`,
      sql`${videos.statusPending}->>'attemptedAt' asc nulls first`,
      sql`${videos.state}='published' desc`,
      sql`${videos.statusCheckedAt} asc nulls first`,
      videos.createdAt,
      sql`${videos.viewCount} desc nulls last`,
      videos.id,
    )
    .limit(budget * batchSize);
  const target = Math.ceil((rows[0]?.population ?? 0) / (7 * batchSize)) * batchSize;
  cursor.statusPending = inherited;
  cursor.ids = [];
  for (const r of rows) {
    if (r.pending?.revision === String(r.revision) && r.pending.fetched === r.fetched) {
      cursor.statusPending.push({
        id: r.id,
        revision: String(r.revision),
        fetched: r.fetched,
        missing: r.pending.missing === true,
      });
    } else if (cursor.ids.length < target) cursor.ids.push(r.id);
  }
  cursor.statusTracked = true;
  cursor.statistics = [];
  cursor.nextIndex = 0;
  w.counts.totalInputs = cursor.ids.length;
  w.done = !cursor.ids.length && !cursor.statusPending.length;
}

export async function statistics(w: Work) {
  const { cursor, counts, settings } = w;
  const { theater } = settings;
  const startedAt = Date.now();
  const day = quotaDay(startedAt);
  if (w.params.quotaDate !== day) {
    counts.phase = 'day-closed';
    w.error = 'RESOURCE_STATISTICS_DAY_CLOSED';
    w.done = true;
    return;
  }
  const limit = effectiveLimit(settings.config, 'data');
  const budget = statisticsLimit(theater, limit);
  // The quota owner checks the same ledger inside reserve() under the
  // connection lock. Stop gracefully when the shared pool is exhausted.
  const ledger = await w.db.transaction((tx) => dailyBudget(tx, day));
  const fits = (cost: number) => subBudgetAvailable(ledger, theater, 'statistics', limit, cost);
  const used = cursor.statisticsRequests ?? 0;
  if (used >= budget || !fits(1)) return;
  if (!cursor.ids) return plan(w, day, budget);
  const pending = cursor.statusPending?.slice(0, batchSize) ?? [];
  const verifying = pending.length > 0;
  const index = cursor.nextIndex ?? 0;
  const batch = verifying ? pending.map((e) => e.id) : cursor.ids.slice(index, index + batchSize);
  if (!batch.length) return;
  const rows = await statisticRows(w.db, theater, batch);
  const before = verifying
    ? rows.filter((row) => {
        const entry = pending.find((e) => e.id === row.id);
        if (!entry || !matches(row, entry)) return false;
        // Pre-upgrade jobs can resume with only cursor evidence.
        if (!cursor.statusTracked) return true;
        return (
          row.pending?.revision === entry.revision &&
          row.pending.fetched === entry.fetched &&
          (row.pending.missing === true) === entry.missing
        );
      })
    : rows;
  const response = before.length
    ? await w.youtube.request('videos', {
        part: verifying ? 'status' : 'statistics,status',
        id: before.map((r) => r.id).join(','),
      })
    : undefined;
  // Use the pre-request timestamp even for responses that cross quota midnight.
  const checked = new Date(startedAt).toISOString();
  w.apply.push(async (tx) => {
    let changed = false;
    const queue = (cursor.statusPending ??= []);
    if (verifying) queue.splice(0, pending.length);
    for (const row of before) {
      const { id } = row;
      const item = response?.items.find((i) => i.id === id);
      const previous = pending.find((e) => e.id === id);
      const missing = !item && response?.completeVideoList === true;
      const { privacyStatus, uploadStatus } = item?.status ?? {};
      const withdrawn =
        privacyStatus === 'private' ||
        privacyStatus === 'unlisted' ||
        ['failed', 'rejected', 'deleted'].includes(uploadStatus ?? '') ||
        (missing && previous?.missing === true);
      const confirmed = withdrawn || privacyStatus === 'public';
      const anomaly: Pending = {
        id,
        revision: String(row.revision),
        fetched: row.fetched,
        missing: missing || (!item && previous?.missing === true),
      };
      const raw = item?.statistics?.viewCount;
      const views = !verifying && !withdrawn && raw && /^\d{1,20}$/.test(raw) ? raw : null;
      // A hidden count alone cannot retract a public video. An ambiguous
      // confirmation stays on the video for the next day, not a retry loop.
      const result = await tx
        .update(videos)
        .set({
          statusCheckedAt: confirmed ? checked : undefined,
          statusPending: confirmed ? null : { ...anomaly, attemptedAt: checked },
          ...(withdrawn ? { available: false, revision: sql`${videos.revision}+1` } : {}),
          ...(views
            ? {
                viewCount: views,
                metadata: sql`jsonb_set(${videos.metadata},'{viewCount}',to_jsonb(${views}::text))`,
              }
            : {}),
        })
        .where(guard(theater, row));
      if (!result.rowCount) continue;
      if (!confirmed && !verifying) queue.push(anomaly);
      if (views) {
        await tx
          .insert(observations)
          .values({ theater, videoId: id, observedAt: checked, viewCount: views })
          .onConflictDoNothing();
        (cursor.statistics ??= []).push({ id, checkedAt: startedAt, viewCount: views });
        counts.matched++;
      } else if (!verifying) counts.unavailable++;
      if (views || withdrawn) changed = true;
    }
    if (!queue.length) delete cursor.statusPending;
    if (!verifying) {
      counts.scanned += batch.length;
      cursor.nextIndex = index + batch.length;
      counts.completedInputs = cursor.nextIndex;
    }
    const dayClosed = day !== quotaDay();
    w.done =
      (!queue.length && (cursor.nextIndex ?? 0) >= cursor.ids!.length) ||
      used + Number(!!response) >= budget ||
      (!!response && !fits(2)) ||
      dayClosed;
    if (dayClosed && (queue.length || (cursor.nextIndex ?? 0) < cursor.ids!.length)) {
      counts.phase = 'day-closed';
      w.error = 'RESOURCE_STATISTICS_DAY_CLOSED';
    }
    if (changed) await catalogChanged(tx, theater);
  });
}
