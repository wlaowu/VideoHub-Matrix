import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Theater } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Db, Tx } from '../../db/client.ts';
import { resourceRemovals, videos } from '../../db/schema/resources.ts';
import { resourceHash } from './policy.ts';
import type { Video } from './provider.ts';

export const minDurationExclusive = 2400;
type Exclusion = NonNullable<typeof resourceRemovals.$inferSelect.policyReason>;

export const longResource = gt(videos.durationSeconds, minDurationExclusive);
export const hasLongDuration = (seconds: number | null) =>
  seconds !== null && seconds > minDurationExclusive;

export function durationExclusion(
  video: Pick<Video, 'durationSeconds' | 'eligibility'>,
): Exclusion | null {
  if (video.eligibility.live) return 'live';
  if (video.durationSeconds !== null && !hasLongDuration(video.durationSeconds)) return 'too_short';
  if (video.eligibility.shorts) return 'shorts';
  return video.durationSeconds === null ? 'duration_unknown' : null;
}

export const exclusionErrors: Record<Exclusion, string> = {
  too_short: 'RESOURCE_DURATION_TOO_SHORT',
  duration_unknown: 'RESOURCE_DURATION_UNKNOWN',
  live: 'RESOURCE_LIVE_UNSUPPORTED',
  shorts: 'RESOURCE_SHORTS_UNSUPPORTED',
};

export const activeDurationExclusion = and(
  isNotNull(resourceRemovals.policyReason),
  or(isNull(resourceRemovals.recheckAt), sql`${resourceRemovals.recheckAt} > now()`),
);

export async function excludedVideoIds(db: Db | Tx, theater: Theater, ids: string[]) {
  if (!ids.length) return new Map<string, Exclusion>();
  const hashes = new Map(ids.map((id) => [resourceHash(id), id]));
  const rows = await db
    .select({
      hash: resourceRemovals.resourceHash,
      reason: resourceRemovals.policyReason,
    })
    .from(resourceRemovals)
    .where(
      and(
        eq(resourceRemovals.theater, theater),
        eq(resourceRemovals.kind, 'video'),
        isNull(resourceRemovals.restoredAt),
        activeDurationExclusion,
        inArray(resourceRemovals.resourceHash, [...hashes.keys()]),
      ),
    );
  return new Map(
    rows.flatMap(({ hash, reason }) => {
      const id = hashes.get(hash);
      return id && reason ? [[id, reason] as const] : [];
    }),
  );
}

export async function rememberDurationExclusions(tx: Tx, theater: Theater, items: Video[]) {
  const blocked = new Map(
    items.flatMap((video) => {
      const reason = durationExclusion(video);
      return reason ? [[video.id, reason] as const] : [];
    }),
  );
  await storeDurationExclusions(tx, theater, blocked);
  return blocked;
}

export async function storeDurationExclusions(
  tx: Tx,
  theater: Theater,
  blocked: ReadonlyMap<string, Exclusion>,
) {
  if (blocked.size)
    await tx
      .insert(resourceRemovals)
      .values(
        [...blocked].map(([id, reason]) => ({
          theater,
          kind: 'video' as const,
          resourceHash: resourceHash(id),
          priorRevision: 0n,
          priorState: 'not_ingested',
          policyReason: reason,
          recheckAt: reason === 'too_short' ? null : sql`now()+interval '24 hours'`,
        })),
      )
      .onConflictDoUpdate({
        target: [resourceRemovals.theater, resourceRemovals.kind, resourceRemovals.resourceHash],
        targetWhere: isNull(resourceRemovals.restoredAt),
        set: { policyReason: sql`excluded.policy_reason`, recheckAt: sql`excluded.recheck_at` },
        // A failed explicit reimport must never convert a manual deletion
        // into an expiring policy tombstone.
        setWhere: and(
          isNotNull(resourceRemovals.policyReason),
          sql`${resourceRemovals.recheckAt} <= now()`,
        ),
      });
}

export function stageDurationExclusions(
  work: Pick<import('./acquisition-context.ts').Work, 'settings' | 'apply'>,
  items: Video[],
) {
  if (items.some(durationExclusion))
    work.apply.push(async (tx) => {
      await rememberDurationExclusions(tx, work.settings.theater, items);
    });
}
