import { managedScan, scanHours } from './channel-scans.ts';
import { dailyBudget, allowance, type Bucket } from './quota.ts';
import { lockConnection, settingsFor } from './theaters.ts';
import { resourceConnection } from '../../db/schema/resources.ts';
import { wakeCollector } from './worker-wakeup.ts';
import { hash, policy, quotaDay } from './policy.ts';
import { manage } from './management.ts';
import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  resourceCommand,
  type ResourceCommand,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import {
  resourceSettings,
  channels,
  resourceCache,
  resourceCommands,
  resourceJobs,
  videos,
  discoveries,
  resourceDecisions,
  searchCache,
} from '../../db/schema/resources.ts';
import type { Db, Tx } from '../../db/client.ts';
import { sealKey } from '../../infra/crypto.ts';
import { HttpFailure } from '../../http/failure.ts';
import type { Profile } from './status.ts';
import { hasLongDuration } from './duration-policy.ts';

async function wakeBudgets(tx: Tx, search: number, data: number) {
  const budget = await dailyBudget(tx, quotaDay());
  const waiting = await tx
    .select()
    .from(resourceJobs)
    .where(
      and(
        eq(resourceJobs.state, 'waiting_quota'),
        inArray(resourceJobs.errorCode, ['RESOURCE_MODULE_BUDGET', 'RESOURCE_THEATER_BUDGET']),
      ),
    );
  const ids = waiting
    .filter((job) => {
      const wait = job.cursor.waitingBudget as { bucket: Bucket; short: boolean } | undefined;
      return (
        wait &&
        (job.theater === 'global' || budget.active.includes(job.theater)) &&
        !allowance(
          budget,
          wait.bucket === 'search' ? search : data,
          wait.bucket,
          job.theater,
          wait.short,
        ).error
      );
    })
    .map((job) => job.id);
  if (!ids.length) return;
  await tx
    .update(resourceJobs)
    .set({
      state: sql`case when ${managedScan} then 'waiting_quota'::resource_job_state else 'queued'::resource_job_state end`,
      errorCode: null,
      nextAttemptAt: sql`now()`,
    })
    .where(inArray(resourceJobs.id, ids));
  const scopes = waiting.filter((job) => ids.includes(job.id)).map((job) => job.theater);
  await tx
    .update(resourceCache)
    .set({ jobsVersion: sql`${resourceCache.jobsVersion}+1` })
    .where(
      scopes.includes('global')
        ? undefined
        : inArray(
            resourceCache.theater,
            scopes.filter((t) => t !== 'global'),
          ),
    );
}
function revisionMatches(current: bigint, expected: number) {
  if (current !== BigInt(expected)) throw new HttpFailure(409, 'REVISION_CONFLICT');
}
async function updateSyncSchedule(tx: Tx, theater: 'zh' | 'en', syncHours: number) {
  await tx
    .update(channels)
    .set({
      nextScanAt: sql`${channels.lastScanAt} + interval '1 hour' *
    (${scanHours(theater, syncHours)})`,
    })
    .where(
      and(
        eq(channels.theater, theater),
        eq(channels.state, 'active'),
        sql`${channels.lastScanAt} is not null and not ${channels.backfillPending}`,
      ),
    );
}
async function clampReserves(tx: Tx, searchBudget: number, skipTheater?: 'zh' | 'en') {
  const rows = await tx.select().from(resourceSettings);
  const clamped: ('zh' | 'en')[] = [];
  for (const r of rows) {
    if (r.theater === skipTheater) continue;
    if ((r.config.discoverySearchReserve ?? 0) > searchBudget) {
      await tx
        .update(resourceSettings)
        .set({
          config: { ...r.config, discoverySearchReserve: searchBudget },
          revision: r.revision + 1n,
        })
        .where(eq(resourceSettings.theater, r.theater));
      clamped.push(r.theater);
    }
  }
  if (clamped.length)
    await tx
      .update(resourceCache)
      .set({ settingsVersion: sql`${resourceCache.settingsVersion}+1` })
      .where(inArray(resourceCache.theater, clamped));
}
function policyKey(policy: unknown) {
  return JSON.stringify(policy, ['brands', 'blockedChannels', 'reviewedVideos']);
}
function localConfigDigest(config: Record<string, unknown>, reserve: number) {
  return JSON.stringify([
    config.enabled,
    config.maxChannels,
    config.syncHours,
    config.refreshHours,
    config.autoDiscovery,
    (config.verifiedEnglishChannels as string[] | undefined) ?? [],
    config.queries,
    policyKey(config.sourcePolicy),
    config.policyVersion ?? 2,
    config.popularDays ?? 30,
    config.popularLimit ?? 20,
    config.newChannelsPerRun ?? 5,
    config.discoveryPages ?? 3,
    reserve,
  ]);
}
async function moderate(tx: Tx, command: Extract<ResourceCommand, { action: 'review' }>) {
  if (new Set(command.items.map((v) => v.videoId)).size !== command.items.length)
    throw new HttpFailure(400, 'DUPLICATE_VIDEO');
  const state = ({ publish: 'published', unpublish: 'unpublished', reject: 'rejected' } as const)[
    command.decision
  ];
  for (const item of command.items.toSorted((a, b) => a.videoId.localeCompare(b.videoId))) {
    const [row] = await tx
      .select({
        revision: videos.revision,
        durationSeconds: videos.durationSeconds,
        confirmed: sql<boolean>`exists(select 1 from ${discoveries} h where h.theater=${videos.theater} and h.video_id=${videos.id} and h.review_summary->'evidence' @> '{"public":true,"live":false,"shorts":false}'::jsonb)`,
        available: videos.available,
        sourceHold: videos.sourceHold,
        channelBlocked: sql<boolean>`exists(select 1 from ${channels} c where c.theater=${videos.theater} and c.id=${videos.channelId} and c.source_blocked)`,
      })
      .from(videos)
      .where(and(eq(videos.theater, command.theater), eq(videos.id, item.videoId)))
      .for('update');
    if (!row) throw new HttpFailure(404, 'RESOURCE_NOT_FOUND');
    revisionMatches(row.revision, item.expectedRevision);
    if (state === 'published' && !hasLongDuration(row.durationSeconds))
      throw new HttpFailure(409, 'RESOURCE_DURATION_TOO_SHORT');
    if (state === 'published' && (!row.available || row.sourceHold || row.channelBlocked))
      throw new HttpFailure(409, 'RESOURCE_UNAVAILABLE');
    if (state === 'published' && !row.confirmed)
      throw new HttpFailure(409, 'RESOURCE_SOURCE_UNCONFIRMED');
    await tx
      .update(videos)
      .set({
        state,
        revision: sql`${videos.revision}+1`,
        ...(state === 'published'
          ? {
              catalogPublishedAt: sql`case when ${videos.state}='published' then ${videos.catalogPublishedAt} else now() end`,
            }
          : {}),
      })
      .where(and(eq(videos.theater, command.theater), eq(videos.id, item.videoId)));
    const resourceHash = createHash('sha256')
      .update('resource-library:youtube:' + item.videoId)
      .digest('hex');
    await tx
      .insert(resourceDecisions)
      .values({ theater: command.theater, resourceHash, state, decisionOrigin: 'manual' })
      .onConflictDoUpdate({
        target: [resourceDecisions.theater, resourceDecisions.resourceHash],
        set: { state, decisionOrigin: 'manual', updatedAt: sql`now()` },
      });
  }
}
export async function applyCommand(db: Db, input: unknown, profile: Profile, vault?: Buffer) {
  const cmd = resourceCommand.parse(input);
  const preserveReserve =
    cmd.action === 'settings.save' &&
    !Object.hasOwn((input as { settings: object }).settings, 'discoverySearchReserve');
  const digest = createHash('sha256')
    .update(JSON.stringify(preserveReserve ? [cmd, 'preserveReserve'] : cmd))
    .digest('hex');
  const result = await db.transaction(async (tx) => {
    const connection = await lockConnection(tx);
    const theater = cmd.theater === 'global' ? 'zh' : cmd.theater;
    const row = await settingsFor(tx, theater);
    const [prior] = await tx
      .select()
      .from(resourceCommands)
      .where(eq(resourceCommands.id, cmd.requestId));
    if (prior) {
      if (prior.digest !== digest) throw new HttpFailure(409, 'REQUEST_ID_CONFLICT');
      return { resourceId: prior.resourceId, revision: prior.revision };
    }
    let revision = 1n;
    let resourceId: string = cmd.requestId;
    const saving = cmd.action === 'configuration.save' || cmd.action === 'settings.save';
    if (saving && !cmd.settings.sourcePolicy) cmd.settings.sourcePolicy = row.config.sourcePolicy;
    const sourceChanged =
      saving && policyKey(cmd.settings.sourcePolicy) !== policyKey(row.config.sourcePolicy);
    switch (cmd.action) {
      case 'settings.save': {
        revisionMatches(row.revision, cmd.expectedRevision);
        if (cmd.settings.enabled && (!vault || !row.encryptedCredential))
          throw new HttpFailure(409, 'RESOURCE_CREDENTIAL_REQUIRED');
        const reserve = preserveReserve
          ? row.config.discoverySearchReserve
          : cmd.settings.discoverySearchReserve;
        if (reserve > connection.searchBudget)
          throw new HttpFailure(400, 'RESOURCE_RESERVE_INVALID');
        revision = row.revision + 1n;
        const {
          searchBudget,
          dataBudget,
          projectSearchLimit,
          projectDataLimit,
          projectQuotaCheckedAt,
          ...local
        } = cmd.settings;
        await tx
          .update(resourceSettings)
          .set({
            config: {
              ...local,
              reviewMode: 'automatic',
              searchBudget: row.config.searchBudget,
              dataBudget: row.config.dataBudget,
              projectSearchLimit,
              projectDataLimit,
              projectQuotaCheckedAt,
              discoverySearchReserve: reserve,
              lookbackDays: 3,
              discoverHours: 24,
            },
            revision,
          })
          .where(eq(resourceSettings.theater, theater));
        if (row.config.syncHours !== local.syncHours)
          await updateSyncSchedule(tx, theater, local.syncHours);
        if (row.config.enabled !== cmd.settings.enabled)
          await wakeBudgets(tx, connection.searchBudget, connection.dataBudget);
        await tx
          .update(resourceCache)
          .set({ settingsVersion: sql`${resourceCache.settingsVersion}+1` })
          .where(eq(resourceCache.theater, theater));
        break;
      }
      case 'configuration.save': {
        revisionMatches(row.revision, cmd.expectedRevision);
        revisionMatches(connection.revision, cmd.expectedConnectionRevision);
        if (cmd.settings.enabled && (!vault || !row.encryptedCredential))
          throw new HttpFailure(409, 'RESOURCE_CREDENTIAL_REQUIRED');
        if (cmd.settings.discoverySearchReserve > cmd.settings.searchBudget)
          throw new HttpFailure(400, 'RESOURCE_RESERVE_INVALID');
        const limitsChanged =
          cmd.settings.projectDataLimit !== connection.projectDataLimit ||
          cmd.settings.projectSearchLimit !== connection.projectSearchLimit;
        const connectionChanged =
          limitsChanged ||
          cmd.settings.searchBudget !== connection.searchBudget ||
          cmd.settings.dataBudget !== connection.dataBudget;
        const existingCheckedAt = connection.projectQuotaCheckedAt
          ? new Date(connection.projectQuotaCheckedAt).toISOString()
          : null;
        const nextCheckedAt = limitsChanged
          ? cmd.settings.projectDataLimit || cmd.settings.projectSearchLimit
            ? new Date().toISOString()
            : null
          : existingCheckedAt;
        if (connectionChanged) {
          await tx
            .update(resourceConnection)
            .set({
              revision: connection.revision + 1n,
              searchBudget: cmd.settings.searchBudget,
              dataBudget: cmd.settings.dataBudget,
              projectDataLimit: cmd.settings.projectDataLimit,
              projectSearchLimit: cmd.settings.projectSearchLimit,
              projectQuotaCheckedAt: nextCheckedAt,
            })
            .where(eq(resourceConnection.id, 1));
        }
        const localChanged =
          localConfigDigest(cmd.settings, cmd.settings.discoverySearchReserve) !==
          localConfigDigest(row.config, row.config.discoverySearchReserve);
        revision = localChanged ? row.revision + 1n : row.revision;
        if (localChanged) {
          const {
            searchBudget: _s,
            dataBudget: _d,
            projectSearchLimit: _ps,
            projectDataLimit: _pd,
            projectQuotaCheckedAt: _pq,
            ...local
          } = cmd.settings;
          await tx
            .update(resourceSettings)
            .set({
              config: {
                ...local,
                reviewMode: 'automatic',
                searchBudget: cmd.settings.searchBudget,
                dataBudget: cmd.settings.dataBudget,
                projectSearchLimit: cmd.settings.projectSearchLimit,
                projectDataLimit: cmd.settings.projectDataLimit,
                projectQuotaCheckedAt: nextCheckedAt,
                discoverySearchReserve: cmd.settings.discoverySearchReserve,
                lookbackDays: 3,
                discoverHours: 24,
              },
              revision,
            })
            .where(eq(resourceSettings.theater, theater));
          if (row.config.syncHours !== local.syncHours)
            await updateSyncSchedule(tx, theater, local.syncHours);
        }
        await clampReserves(tx, cmd.settings.searchBudget, theater);
        if (connectionChanged || row.config.enabled !== cmd.settings.enabled)
          await wakeBudgets(tx, cmd.settings.searchBudget, cmd.settings.dataBudget);
        if (connectionChanged) {
          await tx.update(resourceCache).set({
            settingsVersion: sql`${resourceCache.settingsVersion}+1`,
            jobsVersion: sql`${resourceCache.jobsVersion}+1`,
          });
        } else if (localChanged) {
          await tx
            .update(resourceCache)
            .set({ settingsVersion: sql`${resourceCache.settingsVersion}+1` })
            .where(eq(resourceCache.theater, theater));
        }
        break;
      }
      case 'connection.save': {
        revisionMatches(connection.revision, cmd.expectedRevision);
        revision = connection.revision + 1n;
        const limitsChanged =
          cmd.projectDataLimit !== connection.projectDataLimit ||
          cmd.projectSearchLimit !== connection.projectSearchLimit;
        await tx
          .update(resourceConnection)
          .set({
            revision,
            searchBudget: cmd.searchBudget,
            dataBudget: cmd.dataBudget,
            projectDataLimit: cmd.projectDataLimit,
            projectSearchLimit: cmd.projectSearchLimit,
            projectQuotaCheckedAt: limitsChanged
              ? cmd.projectDataLimit || cmd.projectSearchLimit
                ? new Date().toISOString()
                : null
              : connection.projectQuotaCheckedAt,
          })
          .where(eq(resourceConnection.id, 1));
        await clampReserves(tx, cmd.searchBudget);
        await wakeBudgets(tx, cmd.searchBudget, cmd.dataBudget);
        await tx.update(resourceCache).set({
          settingsVersion: sql`${resourceCache.settingsVersion}+1`,
          jobsVersion: sql`${resourceCache.jobsVersion}+1`,
        });
        break;
      }
      case 'credential.save':
      case 'credential.delete': {
        const deleting = cmd.action === 'credential.delete';
        if (deleting) revisionMatches(connection.revision, cmd.expectedRevision);
        if (!deleting && !vault) throw new HttpFailure(503, 'RESOURCE_VAULT_UNAVAILABLE');
        revision = connection.revision + 1n;
        const encryptedCredential = deleting
          ? null
          : sealKey(vault!, 'resource-library:youtube', cmd.apiKey);
        const previous = policy(row).failureCircuits ?? {};
        const failureCircuits = Object.fromEntries(
          Object.entries(previous)
            .filter(
              ([, f]) =>
                f.phase !== 'closed' &&
                ((f.scope === 'credential' && encryptedCredential) ||
                  (f.scope === 'quota' && (f.nextProbeAt ?? 0) > Date.now())),
            )
            .map(([id, f]) => [
              id,
              {
                ...f,
                credential: encryptedCredential
                  ? hash(encryptedCredential.toString('base64'))
                  : f.credential,
                phase: 'open',
                reason: f.scope === 'quota' ? f.reason : 'verificationRequired',
                nextProbeAt: f.scope === 'quota' ? f.nextProbeAt : null,
                probeJobId: null,
                leaseOwner: undefined,
                leaseUntil: undefined,
              },
            ]),
        );
        await tx
          .update(resourceConnection)
          .set({
            revision,
            encryptedCredential,
            verifiedAt: null,
            credentialVersion: connection.credentialVersion + 1n,
            discoveryState: { failureCircuits },
            projectDataLimit: null,
            projectSearchLimit: null,
            projectQuotaCheckedAt: null,
          })
          .where(eq(resourceConnection.id, 1));
        await tx.update(resourceSettings).set({
          revision: sql`${resourceSettings.revision}+1`,
          discoveryState: sql`${resourceSettings.discoveryState}-'failureCircuits'-'failureManual'`,
          ...(deleting
            ? { config: sql`jsonb_set(${resourceSettings.config},'{enabled}','false')` }
            : {}),
        });
        await tx
          .update(resourceJobs)
          .set({
            state: 'cancelled',
            leaseUntil: null,
            leaseOwner: null,
            errorCode: 'RESOURCE_CREDENTIAL_CHANGED',
            updatedAt: sql`now()`,
          })
          .where(inArray(resourceJobs.state, ['queued', 'running', 'waiting_quota']));
        await tx.delete(searchCache);
        await tx.update(resourceCache).set({
          settingsVersion: sql`${resourceCache.settingsVersion}+1`,
          credentialVersion: sql`${resourceCache.credentialVersion}+1`,
          jobsVersion: sql`${resourceCache.jobsVersion}+1`,
        });
        break;
      }
      case 'rules.save':
        revisionMatches(row.rulesRevision, cmd.expectedRevision);
        if (
          cmd.rules.some((rule) => rule.maxDuration !== null && !hasLongDuration(rule.maxDuration))
        )
          throw new HttpFailure(400, 'RESOURCE_RULE_DURATION_RANGE');
        if (new Set(cmd.rules.map((v) => v.id)).size !== cmd.rules.length)
          throw new HttpFailure(400, 'DUPLICATE_RULE');
        revision = row.rulesRevision + 1n;
        if (theater === 'en')
          await tx
            .update(channels)
            .set({ ruleRescanRevision: revision })
            .where(
              and(
                eq(channels.theater, theater),
                eq(channels.state, 'active'),
                sql`${channels.quietScans} >= 3`,
              ),
            );
        await tx
          .update(resourceSettings)
          .set({ rules: cmd.rules, rulesRevision: revision })
          .where(eq(resourceSettings.theater, theater));
        await tx
          .update(resourceCache)
          .set({ rulesVersion: sql`${resourceCache.rulesVersion}+1` })
          .where(eq(resourceCache.theater, theater));
        break;
      case 'review':
        await moderate(tx, cmd);
        await tx
          .update(resourceCache)
          .set({ catalogVersion: sql`${resourceCache.catalogVersion}+1` })
          .where(eq(resourceCache.theater, theater));
        break;
      case 'video.edit': {
        resourceId = cmd.videoId;
        const [video] = await tx
          .select()
          .from(videos)
          .where(and(eq(videos.theater, theater), eq(videos.id, cmd.videoId)))
          .for('update');
        if (!video) throw new HttpFailure(404, 'RESOURCE_NOT_FOUND');
        revisionMatches(video.revision, cmd.expectedRevision);
        revision = video.revision + 1n;
        const searchText = [video.metadata.title, video.metadata.description, cmd.curatedTitle]
          .join(' ')
          .normalize('NFKC')
          .toLowerCase();
        await tx
          .update(videos)
          .set({ revision, genre: cmd.genre, curatedTitle: cmd.curatedTitle || null, searchText })
          .where(and(eq(videos.theater, theater), eq(videos.id, resourceId)));
        await tx
          .update(resourceCache)
          .set({ catalogVersion: sql`${resourceCache.catalogVersion}+1` })
          .where(eq(resourceCache.theater, theater));
        break;
      }
      default:
        ({ revision, resourceId } = await manage(tx, row, cmd, vault));
    }
    if ((theater === 'en' || sourceChanged) && saving) {
      const before = new Set(row.config.verifiedEnglishChannels);
      const after = new Set(cmd.settings.verifiedEnglishChannels);
      const changed = [...new Set([...before, ...after])].filter(
        (id) => before.has(id) !== after.has(id),
      );
      if (changed.length || sourceChanged) {
        const rulesRevision = row.rulesRevision + 1n;
        await tx
          .update(resourceSettings)
          .set({ rulesRevision })
          .where(eq(resourceSettings.theater, theater));
        await tx
          .update(resourceCache)
          .set({ rulesVersion: sql`${resourceCache.rulesVersion}+1` })
          .where(eq(resourceCache.theater, theater));
        if (changed.length)
          await tx
            .update(channels)
            .set({ ruleRescanRevision: rulesRevision })
            .where(
              and(
                eq(channels.theater, theater),
                eq(channels.state, 'active'),
                inArray(channels.id, changed),
              ),
            );
      }
    }
    await tx.insert(resourceCommands).values({
      id: cmd.requestId,
      reason: cmd.reason,
      theater: cmd.theater,
      action: cmd.action,
      digest,
      revision,
      resourceId,
    });
    return { revision, resourceId };
  });
  wakeCollector(db);
  return {
    protocolVersion: 2,
    profile,
    resourceLibraryVersion: 1,
    data: { ok: true, requestId: cmd.requestId, ...result, revision: Number(result.revision) },
  };
}
