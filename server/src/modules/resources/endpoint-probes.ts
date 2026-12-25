import { and, asc, eq, sql } from 'drizzle-orm';
import { channels, resourceJobs, videos } from '../../db/schema/resources.ts';
import type { Db, Tx } from '../../db/client.ts';
import { activeJobs, hash, policy, type Fault, type Settings } from './policy.ts';
import { allowance, type dailyBudget } from './quota.ts';
import type { Params } from './provider.ts';

type Budget = Awaited<ReturnType<typeof dailyBudget>>;

export function endpointAllowance(
  budget: Budget,
  row: Settings,
  fault: Fault,
  theater = row.theater,
) {
  const bucket = fault.method === 'search' ? 'search' : 'data';
  return allowance(
    budget,
    bucket === 'search' ? row.config.searchBudget : row.config.dataBudget,
    bucket,
    theater,
    false,
  );
}

export async function activeEndpointProbe(tx: Tx, row: Settings, fault: Fault, budget: Budget) {
  const jobs = await tx
    .select()
    .from(resourceJobs)
    .where(
      and(
        eq(resourceJobs.kind, 'refresh'),
        activeJobs,
        sql`${resourceJobs.params}->>'purpose'='failure-probe' and ${resourceJobs.params}->>'failureId'=${fault.id}`,
      ),
    )
    .orderBy(asc(resourceJobs.createdAt));
  const now = Date.now();
  const leased = jobs.find(
    (job) => job.state === 'running' && Date.parse(job.leaseUntil ?? '') > now,
  );
  if (leased) return { reusable: leased, replace: [] };
  const pending = jobs.filter((job) => job.state !== 'running');
  const eligible = pending.filter(
    (job) =>
      job.theater !== 'global' &&
      budget.active.includes(job.theater) &&
      !endpointAllowance(budget, row, fault, job.theater).error,
  );
  const reusable = eligible.find((job) => job.id === fault.probeJobId) ?? eligible[0];
  return { reusable, replace: reusable ? [] : jobs };
}

export async function replaceEndpointProbes(
  tx: Tx,
  plan: Awaited<ReturnType<typeof activeEndpointProbe>>,
) {
  for (const job of plan.replace)
    await tx
      .update(resourceJobs)
      .set({
        state: 'cancelled',
        leaseUntil: null,
        leaseOwner: null,
        errorCode: 'RESOURCE_POLICY_CHANGED',
        updatedAt: sql`now()`,
      })
      .where(eq(resourceJobs.id, job.id));
}

export async function endpointSample(
  db: Db | Tx,
  row: Settings,
  fault: Fault,
): Promise<Params | null> {
  const query = row.config.queries.find((value) => value.trim());
  const search = { part: 'snippet', type: 'video', maxResults: 1 };
  if (fault.method === 'search' && query) return { ...search, q: query };

  const credential = row.encryptedCredential && hash(row.encryptedCredential.toString('base64'));
  const faults = Object.values(policy(row).failureCircuits ?? {}).filter(
    (f) => f.phase !== 'closed' && f.category === 'source' && f.credential === credential,
  );
  const blocked = (scope: string) => faults.filter((f) => f.scope === scope).map((f) => f.target);
  const ids = blocked('channel');
  const playlists = blocked('playlist');
  const videoIds = blocked('video');
  const channel = and(
    eq(channels.theater, row.theater),
    eq(channels.state, 'active'),
    ids.length ? sql`not (${channels.id}=any(${sql.param(ids)}::text[]))` : undefined,
  );
  if (fault.method === 'videos') {
    const [sample] = await db
      .select({ id: videos.id })
      .from(videos)
      .innerJoin(
        channels,
        and(eq(channels.theater, videos.theater), eq(channels.id, videos.channelId)),
      )
      .where(
        and(
          channel,
          eq(videos.available, true),
          videoIds.length ? sql`not (${videos.id}=any(${sql.param(videoIds)}::text[]))` : undefined,
        ),
      )
      .orderBy(videos.id)
      .limit(1);
    return sample ? { part: 'snippet', id: sample.id, maxResults: 1 } : null;
  }
  const uploads = sql<string>`coalesce(nullif(${channels.metadata}->>'_uploads',''), 'UU'||substring(${channels.id},3))`;
  const [sample] = await db
    .select({ id: channels.id, uploads })
    .from(channels)
    .where(
      and(
        channel,
        fault.method === 'playlistItems' && playlists.length
          ? sql`not (${uploads}=any(${sql.param(playlists)}::text[]))`
          : undefined,
      ),
    )
    .orderBy(channels.id)
    .limit(1);
  if (!sample) return null;
  if (fault.method === 'playlistItems')
    return { part: 'contentDetails', playlistId: sample.uploads, maxResults: 1 };
  if (fault.method === 'channels') return { part: 'snippet', id: sample.id, maxResults: 1 };
  return { ...search, channelId: sample.id };
}
