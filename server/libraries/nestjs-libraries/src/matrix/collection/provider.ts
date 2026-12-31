import type { DeviceContext } from '../devices';
import { catalog, check, digest, discovery, fail, profile, type Body, type Tx } from './input';

export type Provider = 'disabled' | 'mock' | 'tikhub';
export type Station = DeviceContext & { provider?: Provider };

// Production DeviceAdapter always supplies tokenHash. Only isolated harnesses
// can replace the identity provider with a non-Bearer transport.
export function runtime(actor: Station) {
  if (!actor.tokenHash) return undefined;
  if (actor.provider !== 'mock' && actor.provider !== 'tikhub')
    return fail(403, 'PROVIDER_DISABLED');
  return actor.provider;
}
export function generation(actor: Station) {
  const provider = runtime(actor);
  return provider ? 'v7:' + provider + ':' + digest(actor.sessionId) : digest(actor.sessionId);
}
export async function compatible(tx: Tx, accountId: string, provider: Provider) {
  if (provider === 'disabled') return false;
  // Fail closed for pre-v7 orders without an origin marker as well as a
  // different mode. Account identity survives a key rotation or batch change.
  // UID import needs no provider call. Its persisted source still pins the
  // account to one environment before the first supplier execution exists.
  const opposite = provider === 'mock' ? 'tikhub' : 'mock';
  if (
    await tx.matrixCreatorSource.findFirst({
      where: {
        reference: { startsWith: 'v7:' + opposite + ':' },
        creator: { policy: { accountId } },
      },
      select: { workstationId: true },
    })
  )
    return false;
  return !(await tx.matrixSourceAttempt.findFirst({
    where: { accountId, NOT: { generation: { startsWith: 'v7:' + provider + ':' } } },
    select: { executionId: true },
  }));
}
export async function scope(tx: Tx, accountId: string, actor: Station) {
  const mode = runtime(actor);
  if (mode && !(await compatible(tx, accountId, mode))) fail(409, 'POLICY_CHANGED');
  return mode;
}

export function discoverySource(query: string) {
  if (query.startsWith('SIMILAR:') || query.startsWith('RELATED:')) {
    check(/^(SIMILAR|RELATED):[0-9]+$/.test(query));
    return 'SIMILAR';
  }
  if (query.startsWith('HOT:')) {
    check(/^HOT:[0-9]+$/.test(query));
    return 'HOT';
  }
  return 'SEARCH';
}
export function endpointAllowed(
  provider: Provider,
  endpoint: string,
  params: unknown,
  position: unknown,
) {
  const source = endpoint === discovery ? discoverySource((params as Body).query as string) : null;
  if (provider !== 'tikhub') return;
  // Only documented homepage/profile and search V5 requests have a mapping.
  // UID-only and other discovery modes need independent provider verification.
  if (
    endpoint !== profile &&
    endpoint !== catalog &&
    !(source === 'SEARCH' && (position as Body).page)
  )
    fail(403, 'PROVIDER_DISABLED');
}

// The legacy UID endpoint is only a fallback for creators without a profile.
// Re-evaluate at authorization, lookup, dispatch and receipt acceptance.
export async function mappingRequired(
  tx: Tx,
  organizationId: string,
  endpoint: string,
  params: unknown,
) {
  if (endpoint !== 'mock.creator.page') return false;
  const creatorUid = (params as Body).creatorUid;
  check(typeof creatorUid === 'string');
  return !!(await tx.matrixCatalogProfile.findUnique({
    where: {
      organizationId_platform_creatorUid: { organizationId, platform: 'douyin', creatorUid },
    },
    select: { creatorUid: true },
  }));
}
