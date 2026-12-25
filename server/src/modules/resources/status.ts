import { settingsFor } from './theaters.ts';
import type { Theater } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { createHash } from 'node:crypto';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { resourceSchemas } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Db, Tx } from '../../db/client.ts';
import { resourceQuota, channels, videos, resourceCache } from '../../db/schema/resources.ts';
import { assertResponse } from '../../http/failure.ts';
import { SOURCE_TEXT_POLICY } from './source-text.ts';

import { longResource } from './duration-policy.ts';

export const visible = and(
  longResource,
  eq(videos.state, 'published'),
  eq(videos.available, true),
  ne(channels.state, 'hidden'),
  eq(channels.sourceBlocked, false),
  sql`${videos.sourceHold} is null`,
);

export type Profile = 'local-development' | 'staging' | 'production';
export async function adminReadContext(tx: Tx, theater: Theater) {
  const settings = await settingsFor(tx, theater);
  const [version] = await tx.select().from(resourceCache).where(eq(resourceCache.theater, theater));
  if (!settings || !version) throw new Error('RESOURCE_SCHEMA_MISSING');
  const [time] = await tx
    .select({
      now: sql<string>`now()::text`,
      quotaDay: sql<string>`(now() at time zone 'America/Los_Angeles')::date::text`,
    })
    .from(resourceCache)
    .where(eq(resourceCache.theater, theater));
  const namespace = createHash('sha256')
    .update('youtube-pg:rolling-v1:' + version.namespace + ':' + theater + ':' + SOURCE_TEXT_POLICY)
    .digest('hex');
  const headers = {
    'X-Resource-Library-Namespace': '28:' + namespace,
    'X-Resource-Library-Versions': `catalog=${version.catalogVersion};settings=${version.settingsVersion};rules=${version.rulesVersion};jobs=${version.jobsVersion}`,
    'X-Resource-Library-Server-Time': new Date(time.now).toISOString(),
    'X-Resource-Library-Valid-Until': new Date(Date.parse(time.now) + 300000).toISOString(),
  };
  return { headers, settings, time };
}
export async function statusSnapshot(
  tx: Tx,
  profile: Profile,
  vaultReady: boolean,
  theater: Theater,
) {
  const { headers, settings, time } = await adminReadContext(tx, theater);
  const quota = await tx.select().from(resourceQuota).where(eq(resourceQuota.day, time.quotaDay));
  const [channelCount] = await tx
    .select({ n: count() })
    .from(channels)
    .where(eq(channels.theater, theater));
  const [stats] = await tx
    .select({
      rejected: sql<number>`count(*) filter(where ${videos.state}='rejected')`.mapWith(Number),
      candidates: sql<number>`count(*) filter(where ${videos.state}='candidate')`.mapWith(Number),
      published: sql<number>`count(*) filter(where ${videos.state}='published')`.mapWith(Number),
    })
    .from(videos)
    .where(eq(videos.theater, theater));
  const [visibleStats] = await tx
    .select({ n: count() })
    .from(videos)
    .innerJoin(channels, and(eq(channels.theater, theater), eq(channels.id, videos.channelId)))
    .where(and(eq(videos.theater, theater), visible));
  const configured = Boolean(settings.encryptedCredential);
  const state = !settings.config.enabled
    ? 'disabled'
    : configured && vaultReady
      ? 'ready'
      : 'credential_required';
  const envelope = assertResponse(resourceSchemas.Status, {
    protocolVersion: 2,
    profile,
    resourceLibraryVersion: 1,
    data: {
      state,
      settings: settings.config,
      connectionRevision: Number(settings.connectionRevision),
      settingsRevision: Number(settings.revision),
      rulesRevision: Number(settings.rulesRevision),
      rules: settings.rules,
      credential: {
        configured,
        vaultReady,
        verifiedAt: settings.verifiedAt ? new Date(settings.verifiedAt).toISOString() : null,
      },
      canManage: true,
      canConfigure: true,
      quota: {
        date: time.quotaDay,
        usage: quota.map(({ bucket, scope, used, interactive }) => ({
          bucket,
          scope,
          used,
          interactive,
        })),
        searchUsed: quota.filter((x) => x.bucket === 'search').reduce((sum, r) => sum + r.used, 0),
        dataUsed: quota.filter((x) => x.bucket === 'data').reduce((sum, r) => sum + r.used, 0),
      },
      counts: {
        channels: channelCount.n,
        candidates: stats.candidates,
        rejected: stats.rejected,
        published: stats.published,
        visiblePublished: visibleStats.n,
      },
    },
  });
  return { headers, envelope, settings, time };
}
export async function libraryStatus(
  db: Db,
  profile: Profile,
  vaultReady: boolean,
  theater: Theater,
) {
  return db.transaction(
    async (tx) => {
      const { headers, envelope } = await statusSnapshot(tx, profile, vaultReady, theater);
      return { headers, envelope };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
