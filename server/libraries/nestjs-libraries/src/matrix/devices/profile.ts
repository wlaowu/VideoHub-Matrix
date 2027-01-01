import type { MatrixPairing, MatrixWorkstation, Prisma } from '@prisma/client';
import { automaticName, nameParts } from './name';
import { fail } from './proof';

type Tx = Prisma.TransactionClient;
export const profileFields = {
  id: true,
  displayName: true,
  displayNameSource: true,
  profileRevision: true,
  machineName: true,
  platform: true,
  architecture: true,
  clientVersion: true,
  environment: true,
  firstBoundAt: true,
  lastBoundAt: true,
  firstBoundAtUnknown: true,
} as const;
export function profileView(ws: Pick<MatrixWorkstation, keyof typeof profileFields>) {
  return {
    workstationId: ws.id,
    displayName: ws.displayName,
    displayNameSource: ws.displayNameSource,
    profileRevision: String(ws.profileRevision),
    machineName: ws.machineName,
    platform: ws.platform,
    architecture: ws.architecture,
    clientVersion: ws.clientVersion,
    environment: ws.environment,
    firstBoundAt: ws.firstBoundAt,
    lastBoundAt: ws.lastBoundAt,
    firstBoundAtUnknown: ws.firstBoundAtUnknown,
  };
}

export async function stationName(tx: Tx, organizationId: string, id: string) {
  const ws = await tx.matrixWorkstation.findFirst({
    where: { organizationId, id },
    select: { displayName: true },
  });
  return ws?.displayName ?? null;
}

// All callers already own the organization lock. A database unique key backs the check.
async function available(tx: Tx, organizationId: string, id: string, displayNameKey: string) {
  const hit = await tx.matrixWorkstation.findUnique({
    where: { organizationId_displayNameKey: { organizationId, displayNameKey } },
    select: { id: true },
  });
  return !hit || hit.id === id;
}
export async function uniqueAutoName(
  tx: Tx,
  organizationId: string,
  id: string,
  candidate: string | null,
) {
  let name = automaticName(candidate, id),
    attempt = 0;
  while (!(await available(tx, organizationId, id, name.displayNameKey)))
    name = automaticName(candidate, id, ++attempt);
  return name;
}
export async function initialProfile(
  tx: Tx,
  app: MatrixPairing,
  id: string,
  old: MatrixWorkstation | null,
  now: Date,
) {
  const { organizationId, machineName, platform, architecture, clientVersion, environment } = app;
  const metadata = { machineName, platform, architecture, clientVersion, environment };
  // Neither stale installation hints nor unverified reapplications can rename a known device.
  if (old?.displayName && old.displayNameKey) return platform ? metadata : {};
  const manual = app.displayNameSource === 'USER';
  // A machine name is the best automatic clue. Legacy fixed launcher labels are
  // rejected by automaticName, which then falls back to a short device fingerprint.
  const candidate = app.displayName ?? app.machineName ?? app.deviceName;
  const name = manual
    ? nameParts(candidate)
    : await uniqueAutoName(tx, organizationId, id, candidate);
  if (manual && !(await available(tx, organizationId, id, name.displayNameKey)))
    fail(409, 'DISPLAY_NAME_TAKEN');
  return {
    ...metadata,
    ...name,
    displayNameSource: manual ? 'USER' : 'AUTO',
    displayNameUpdatedAt: now,
    displayNameUpdatedBy: id,
  };
}

export async function renameStation(
  tx: Tx,
  ws: MatrixWorkstation,
  actorId: string,
  source: 'ADMIN' | 'USER',
  name: unknown,
  expected: unknown,
) {
  if (
    typeof expected !== 'string' ||
    !/^(0|[1-9][0-9]{0,18})$/.test(expected) ||
    BigInt(expected) > BigInt('9223372036854775807')
  )
    fail(400, 'INVALID_INPUT');
  const next = nameParts(name);
  const { organizationId, id: workstationId, profileRevision } = ws;
  if (String(profileRevision) !== expected) fail(409, 'PROFILE_REVISION_CONFLICT');
  if (ws.displayName === next.displayName && ws.displayNameSource === source)
    return profileView(ws);
  if (profileRevision === BigInt('9223372036854775807')) fail(409, 'PROFILE_REVISION_CONFLICT');
  if (!(await available(tx, organizationId, workstationId, next.displayNameKey)))
    fail(409, 'DISPLAY_NAME_TAKEN');
  const at = new Date();
  const updated = await tx.matrixWorkstation.update({
    where: { id: workstationId, organizationId, profileRevision },
    data: {
      ...next,
      displayNameSource: source,
      displayNameUpdatedAt: at,
      displayNameUpdatedBy: actorId,
      profileRevision: { increment: 1 },
    },
  });
  await tx.matrixWorkstationNameHistory.create({
    data: {
      organizationId,
      workstationId,
      actorId,
      source,
      revision: updated.profileRevision,
      oldName: ws.displayName,
      newName: next.displayName,
      createdAt: at,
    },
  });
  await tx.matrixStationAudit.create({
    data: {
      organizationId,
      workstationId,
      actorId,
      action: source === 'ADMIN' ? 'rename' : 'profile',
      previousDisplayName: ws.displayName,
      displayNameSnapshot: next.displayName,
      createdAt: at,
    },
  });
  return profileView(updated);
}
