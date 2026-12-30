import type { Prisma } from '@prisma/client';
import type { DeviceContext } from './index';
import { digest } from './proof';
import { offlineAfterSeconds } from './management';
import { lockOrganization } from './lock';

type Tx = Prisma.TransactionClient;
export type RecoveryReader = (tx: Tx, accountId: string) => Promise<unknown>;

// Reuse the collection domain's recovery rules. Only a fingerprint stays on the device.
// No endpoint names, budget amounts or other tasks go into the event stream.
async function eligibility(tx: Tx, organizationId: string, read: RecoveryReader) {
  const policy = await tx.matrixSourcePolicy.findUnique({ where: { organizationId } });
  return digest(
    JSON.stringify(
      policy
        ? [policy.accountId, policy.version, policy.batchId, await read(tx, policy.accountId)]
        : null,
    ),
  );
}
const versionFields = {
  id: true,
  revision: true,
  eligibilityRevision: true,
  eligibilityHash: true,
} as const;
type Version = Prisma.MatrixWorkstationGetPayload<{ select: typeof versionFields }>;

async function updateVersion(tx: Tx, station: Version, fingerprint: string, lastSeenAt?: Date) {
  const changed = station.eligibilityHash !== fingerprint;
  const revision =
    station.revision + (changed && station.eligibilityHash !== null ? BigInt(1) : BigInt(0));
  const eligibilityRevision = changed ? revision : station.eligibilityRevision;
  if (changed || lastSeenAt)
    await tx.matrixWorkstation.update({
      where: { id: station.id },
      data: { lastSeenAt, eligibilityHash: fingerprint, revision, eligibilityRevision },
    });
  return { revision, eligibilityRevision };
}

// All streams in one matrix share a single permission check and budget read per tick.
// The organization lock orders changes against claims, handoffs and session replacement.
export async function eventBatch(
  tx: Tx,
  organizationId: string,
  actors: DeviceContext[],
  read: RecoveryReader,
) {
  await lockOrganization(tx, organizationId);
  const rows = await tx.matrixWorkstation.findMany({
    where: {
      organizationId,
      id: { in: actors.map((a) => a.workstationId) },
      disabledAt: null,
      revokedAt: null,
      sessionExpiresAt: { gt: new Date() },
      binding: { organizationId, state: 'BOUND' },
    },
    select: {
      ...versionFields,
      sessionId: true,
      identityRef: true,
      sessionExpiresAt: true,
      tokenHash: true,
    },
  });
  const active = new Map(rows.map((r) => [r.id, r]));
  const result = new Map<string, { revision: bigint; eligibilityRevision: bigint }>();
  if (!rows.length) return result;
  const hash = await eligibility(tx, organizationId, read);
  for (const actor of actors) {
    const ws = active.get(actor.workstationId);
    if (
      ws &&
      ws.identityRef === actor.identityRef &&
      actor.sessionId === ws.sessionId &&
      actor.tokenHash &&
      actor.tokenHash === ws.tokenHash &&
      ws.sessionExpiresAt &&
      ws.sessionExpiresAt > new Date()
    )
      result.set(actor.sessionId, await updateVersion(tx, ws, hash));
  }
  return result;
}

export async function snapshot(
  tx: Tx,
  actor: DeviceContext,
  mode: 'heartbeat' | 'assignments' | 'events',
  read: RecoveryReader,
) {
  const { workstationId, sessionId, organizationId } = actor;
  const station = await tx.matrixWorkstation.findUniqueOrThrow({
    where: { id: workstationId },
    select: versionFields,
  });
  const fingerprint = await eligibility(tx, organizationId, read);
  const now = new Date();
  const { revision } = await updateVersion(
    tx,
    station,
    fingerprint,
    mode === 'heartbeat' ? now : undefined,
  );
  const base = { version: 1, workstationId, sessionId, revision: String(revision) };
  if (mode === 'heartbeat') return { ...base, serverTime: now, offlineAfterSeconds };
  if (mode === 'events') return base;
  const assignments = await tx.matrixAssignment.findMany({
    where: { organizationId, workstationId, releasedAt: null },
    select: { assignmentId: true, platform: true, creatorUid: true },
    orderBy: { assignmentId: 'asc' },
  });
  return { ...base, assignments };
}
