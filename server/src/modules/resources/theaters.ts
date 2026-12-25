import { and, count, eq } from 'drizzle-orm';
import { channels, resourceConnection, resourceSettings } from '../../db/schema/resources.ts';
import type { Db, Tx } from '../../db/client.ts';
import type { Theater } from '../../../packages/business-contracts/src/resource-library-v1.ts';
import type { Policy } from './policy.ts';

// Zero means unlimited. Explicit per-theater limits still apply inside the acquisition lock.
export async function channelCapacityReached(tx: Tx | Db, s: Settings) {
  if (s.config.maxChannels === 0) return false;
  const [{ n }] = await tx
    .select({ n: count() })
    .from(channels)
    .where(
      and(
        eq(channels.theater, s.theater),
        eq(channels.state, 'active'),
        eq(channels.sourceBlocked, false),
      ),
    );
  return n >= s.config.maxChannels;
}

export async function lockConnection(tx: Tx) {
  const [connection] = await tx
    .select()
    .from(resourceConnection)
    .where(eq(resourceConnection.id, 1))
    .for('update');
  if (!connection) throw new Error('RESOURCE_SCHEMA_MISSING');
  return connection;
}

export async function settingsFor(db: Db | Tx, theater: Theater) {
  const [pair] = await db
    .select({ local: resourceSettings, connection: resourceConnection })
    .from(resourceSettings)
    .innerJoin(resourceConnection, eq(resourceConnection.id, 1))
    .where(eq(resourceSettings.theater, theater));
  if (!pair) throw new Error('RESOURCE_SCHEMA_MISSING');
  const { local, connection } = pair;
  const {
    searchBudget,
    dataBudget,
    projectSearchLimit,
    projectDataLimit,
    projectQuotaCheckedAt,
    encryptedCredential,
    verifiedAt,
  } = connection;
  const localState = local.discoveryState as Policy;
  const shared = connection.discoveryState as Policy;
  return {
    ...local,
    encryptedCredential,
    verifiedAt,
    connectionRevision: connection.revision,
    credentialVersion: connection.credentialVersion,
    config: {
      ...local.config,
      reviewMode: 'automatic' as const,
      verifiedEnglishChannels: local.config.verifiedEnglishChannels ?? [],
      searchBudget,
      dataBudget,
      projectSearchLimit,
      projectDataLimit,
      projectQuotaCheckedAt: projectQuotaCheckedAt
        ? new Date(projectQuotaCheckedAt).toISOString()
        : null,
    },
    discoveryState: {
      ...localState,
      ...shared,
      failureCircuits: { ...localState.failureCircuits, ...shared.failureCircuits },
    } as Record<string, unknown>,
  };
}
export type Settings = Awaited<ReturnType<typeof settingsFor>>;

export async function saveDiscoveryState(tx: Tx, settings: Settings) {
  const {
    lastCredentialValidationAt,
    validationGeneration,
    failureCircuits,
    endpointManual,
    ...local
  } = settings.discoveryState as Policy;
  const circuits = Object.entries(failureCircuits ?? {});
  const global = (scope: string) => ['credential', 'quota', 'endpoint'].includes(scope);
  await tx
    .update(resourceConnection)
    .set({
      discoveryState: {
        lastCredentialValidationAt,
        validationGeneration,
        endpointManual,
        failureCircuits: Object.fromEntries(circuits.filter(([, f]) => global(f.scope))),
      },
    })
    .where(eq(resourceConnection.id, 1));
  await tx
    .update(resourceSettings)
    .set({
      discoveryState: {
        ...local,
        failureCircuits: Object.fromEntries(circuits.filter(([, f]) => !global(f.scope))),
      },
    })
    .where(eq(resourceSettings.theater, settings.theater));
}
