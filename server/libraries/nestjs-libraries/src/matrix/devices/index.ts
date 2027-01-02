import { parseProfile } from './profile-input';
import {
  Injectable,
  Module,
  ConflictException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { lockOrganization } from './lock';
import { MatrixPairingService } from './pairing';
import { changeAccess, manage, overview } from './management';
import { requireCurrent, type MatrixSession } from '../session';
import { profileView, renameStation, stationName, uniqueAutoName } from './profile';
export { stationName };
import { eventBatch, snapshot, type RecoveryReader } from './snapshot';
export { MatrixPairingService };
import { MatrixStorageModule } from '../storage';

type StationSession = { organizationId: string; workstationId: string; sessionId: string };
export type DeviceContext = StationSession & { identityRef: string; tokenHash?: string };
type Creator = { platform: string; creatorUid: string };
type Tx = Prisma.TransactionClient;

// Reject ambiguous spreadsheet conversions before using an ID as an ownership key.
// Never normalize, trim or parse the original identifier into a JavaScript number.
function validCreator(key: Creator) {
  const uid = key?.creatorUid;
  return (
    typeof uid === 'string' &&
    uid.length > 0 &&
    uid === uid.trim() &&
    typeof key.platform === 'string' &&
    key.platform.length > 0 &&
    key.platform === key.platform.trim() &&
    !(key.platform === 'douyin' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)[eE][+-]?\d+$/.test(uid))
  );
}

const readStatus = {
  SESSION_INVALID: 401,
  STATION_DENIED: 403,
  ASSIGNMENT_CHANGED: 409,
  AUTH_UNAVAILABLE: 503,
};

class AssignmentReadError extends HttpException {
  constructor(code: keyof typeof readStatus) {
    const status = readStatus[code];
    super({ status, code }, status);
  }
}

function hasProof(session: StationSession): session is DeviceContext {
  return !!session && 'identityRef' in session;
}

function validId(id: string) {
  return typeof id === 'string' && id.length > 0;
}

// Both paths acquire their own lock and match all identity fields in the same query.
async function currentCreator(tx: Tx, session: StationSession, assignmentId: string) {
  if (!validId(session?.organizationId) || !validId(session.workstationId))
    throw new ForbiddenException();
  const { organizationId, workstationId, sessionId } = session;
  await lockOrganization(tx, organizationId);
  if (!validId(assignmentId) || !validId(sessionId)) return null;
  return tx.matrixAssignment.findFirst({
    where: {
      organizationId,
      workstationId,
      assignmentId,
      releasedAt: null,
      workstation: { sessionId, revokedAt: null, disabledAt: null, bindingId: null },
    },
    select: { platform: true, creatorUid: true },
  });
}

@Injectable()
export class MatrixDevices {
  constructor(private readonly db: PrismaService) {}

  profile(actor: DeviceContext, body: Record<string, unknown>) {
    return this.withDevice(actor, async (tx) => {
      const ws = await tx.matrixWorkstation.findUniqueOrThrow({
        where: { id: actor.workstationId },
        include: { binding: true },
      });
      if (
        !actor.tokenHash ||
        !ws.bindingId ||
        ws.binding?.state !== 'BOUND' ||
        ws.binding.organizationId !== actor.organizationId
      )
        throw new ForbiddenException();
      const change = parseProfile(body);
      const profile =
        change.kind === 'rename'
          ? await renameStation(tx, ws, ws.id, 'USER', change.displayName, change.profileRevision)
          : profileView(
              change.kind === 'device'
                ? await tx.matrixWorkstation.update({ where: { id: ws.id }, data: change.device })
                : ws,
            );
      return {
        version: 1,
        sessionId: actor.sessionId,
        ...profile,
        approvedAt: ws.binding.approvedAt,
        boundAt: ws.binding.boundAt,
      };
    });
  }
  rename(
    actor: MatrixSession,
    workstationId: string,
    displayName: unknown,
    profileRevision: unknown,
  ) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      if (!validId(workstationId)) throw new ForbiddenException();
      const ws = await tx.matrixWorkstation.findFirst({
        where: { organizationId: actor.orgId, id: workstationId },
      });
      if (!ws) throw new ForbiddenException();
      return renameStation(tx, ws, actor.id, 'ADMIN', displayName, profileRevision);
    });
  }
  overview(actor: MatrixSession) {
    return this.db.$transaction((tx) => overview(tx, actor));
  }
  manage(
    actor: MatrixSession,
    action: Parameters<typeof manage>[2],
    body: Record<string, unknown>,
  ) {
    return this.db.$transaction((tx) =>
      manage(tx, actor, action, body, (creator, target, id) =>
        this.assignLocked(tx, actor.orgId, creator, target, id),
      ),
    );
  }
  eventBatch(org: string, actors: DeviceContext[], read: RecoveryReader) {
    return this.db.$transaction((tx) => eventBatch(tx, org, actors, read));
  }
  snapshot(
    actor: DeviceContext,
    mode: 'heartbeat' | 'assignments' | 'events',
    read: RecoveryReader,
  ) {
    return this.withDevice(actor, (tx) => snapshot(tx, actor, mode, read));
  }
  register(organizationId: string, identityRef: string) {
    return this.db.$transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      if (typeof identityRef !== 'string' || !identityRef || identityRef.trim() !== identityRef)
        throw new ForbiddenException();
      const key = { organizationId, identityRef };
      const existing = await tx.matrixWorkstation.findUnique({
        where: { organizationId_identityRef: key },
      });
      if (existing?.disabledAt || existing?.bindingId || identityRef.startsWith('ed25519:'))
        throw new ForbiddenException();
      const sessionId = randomUUID();
      const id = existing?.id ?? randomUUID();
      const name = existing?.displayNameKey
        ? {}
        : await uniqueAutoName(tx, organizationId, id, null);
      const station = await tx.matrixWorkstation.upsert({
        where: { organizationId_identityRef: key },
        create: { ...key, id, ...name, displayNameSource: 'AUTO', sessionId },
        update: { ...name, sessionId, revokedAt: null },
      });
      return { organizationId, workstationId: station.id, sessionId };
    });
  }

  // A connection supplies a verified identity AND the original session reference.
  // All mutations below keep the organization lock until the write commits.
  withDevice<T>(
    actor: DeviceContext,
    work: (tx: Tx, displayNameSnapshot: string | null) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      const { organizationId, workstationId, identityRef, sessionId } = actor;
      if (![organizationId, workstationId, identityRef].every(validId))
        throw new ForbiddenException();
      await lockOrganization(tx, organizationId);
      const station = await tx.matrixWorkstation.findFirst({
        where: {
          id: workstationId,
          organizationId,
          identityRef,
          disabledAt: null,
          revokedAt: null,
        },
        select: {
          sessionId: true,
          tokenHash: true,
          bindingId: true,
          sessionExpiresAt: true,
          displayName: true,
        },
      });
      if (!station) throw new ForbiddenException();
      if (
        !validId(sessionId) ||
        station.sessionId !== sessionId ||
        (station.bindingId &&
          (!actor.tokenHash ||
            actor.tokenHash !== station.tokenHash ||
            !station.sessionExpiresAt ||
            station.sessionExpiresAt <= new Date()))
      )
        throw new AssignmentReadError('SESSION_INVALID');
      // Capture the authoritative label under the lock, never from the caller or an earlier read.
      return work(tx, station.displayName);
    });
  }

  private async activeAssignment(
    tx: Tx,
    { organizationId, workstationId }: StationSession,
    assignmentId: string,
  ) {
    if (!validId(assignmentId)) throw new AssignmentReadError('ASSIGNMENT_CHANGED');
    const row = await tx.matrixAssignment.findFirst({
      where: { organizationId, workstationId, assignmentId, releasedAt: null },
      select: { assignmentId: true, platform: true, creatorUid: true },
    });
    if (!row) throw new AssignmentReadError('ASSIGNMENT_CHANGED');
    return row;
  }

  sync(actor: DeviceContext, assignmentId?: string, snapshot?: (tx: Tx) => Promise<unknown>) {
    return this.withDevice(actor, async (tx) => {
      const { workstationId, sessionId } = actor;
      const assignment =
        assignmentId === undefined
          ? undefined
          : await this.activeAssignment(tx, actor, assignmentId);
      if (!actor.tokenHash)
        await tx.matrixWorkstation.update({
          where: { id: workstationId },
          data: { lastSeenAt: new Date() },
        });
      return {
        workstationId,
        sessionId,
        ...(assignment ? { assignment } : {}),
        ...(snapshot ? { recovery: await snapshot(tx) } : {}),
      };
    });
  }

  logoutDevice(actor: DeviceContext) {
    return this.withDevice(actor, async (tx, displayNameSnapshot) => {
      const result = await this.clearSession(tx, actor);
      if (actor.tokenHash)
        await tx.matrixStationAudit.create({
          data: {
            organizationId: actor.organizationId,
            actorId: actor.workstationId,
            action: 'logout',
            displayNameSnapshot,
            workstationId: actor.workstationId,
          },
        });
      return result;
    });
  }

  private clearSession(tx: Tx, session: StationSession) {
    return tx.matrixWorkstation.updateMany({
      where: {
        id: session.workstationId,
        organizationId: session.organizationId,
        sessionId: session.sessionId,
      },
      data: {
        sessionId: null,
        tokenHash: null,
        sessionExpiresAt: null,
        epoch: { increment: 1 },
        revision: { increment: 1 },
      },
    });
  }

  async logout(session: StationSession) {
    if (!session.organizationId || !session.workstationId || !session.sessionId)
      throw new ForbiddenException();
    await this.db.$transaction(async (tx) => {
      await lockOrganization(tx, session.organizationId);
      await this.clearSession(tx, session);
    });
  }

  revoke(organizationId: string, workstationId: string) {
    return this.invalidate(organizationId, workstationId, 'unbind');
  }

  disable(organizationId: string, workstationId: string) {
    return this.invalidate(organizationId, workstationId, 'disable');
  }

  enable(organizationId: string, workstationId: string) {
    return this.invalidate(organizationId, workstationId, 'enable');
  }

  private invalidate(
    organizationId: string,
    workstationId: string,
    action: 'unbind' | 'disable' | 'enable',
  ) {
    return this.db.$transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      if (!workstationId) throw new ForbiddenException();
      const row = await tx.matrixWorkstation.findFirst({
        where: {
          id: workstationId,
          organizationId,
          disabledAt: action === 'enable' ? { not: null } : null,
          ...(action === 'unbind' ? { revokedAt: null } : {}),
        },
        include: { binding: true },
      });
      if (!row) throw new ForbiddenException();
      await changeAccess(tx, row, action);
    });
  }

  // Transfers keep the creator record and replace only the current assignment.
  assign(
    organizationId: string,
    key: Creator,
    workstationId: string,
    expectedAssignmentId?: string,
  ) {
    return this.db.$transaction(async (tx) => {
      if (!workstationId || !validCreator(key)) throw new ForbiddenException();
      await lockOrganization(tx, organizationId);
      const station = await tx.matrixWorkstation.findFirst({
        where: {
          id: workstationId,
          organizationId,
          revokedAt: null,
          disabledAt: null,
          OR: [{ bindingId: null }, { binding: { organizationId, state: 'BOUND' } }],
        },
      });
      if (!station) throw new ForbiddenException();
      return this.assignLocked(tx, organizationId, key, workstationId, expectedAssignmentId);
    });
  }

  // All keys have been authorized by the collection service under withDevice.
  async releaseLocked(
    tx: Tx,
    actor: DeviceContext,
    creatorUid: string,
    assignmentId: string,
    displayNameSnapshot: string | null,
  ) {
    const { organizationId, workstationId } = actor;
    const changed = await tx.matrixAssignment.updateMany({
      where: {
        organizationId,
        workstationId,
        platform: 'douyin',
        creatorUid,
        assignmentId,
        releasedAt: null,
      },
      data: { releasedAt: new Date() },
    });
    if (!changed.count) return false;
    await tx.matrixWorkstation.update({
      where: { id: workstationId },
      data: { revision: { increment: 1 } },
    });
    await tx.matrixStationAudit.create({
      data: {
        organizationId,
        workstationId,
        assignmentId,
        actorId: workstationId,
        action: 'release',
        displayNameSnapshot,
        targetId: creatorUid,
      },
    });
    return true;
  }

  // Only for a claim already authorized by withDevice. Never transfer a live assignment.
  async claimLocked(tx: Tx, organizationId: string, key: Creator, workstationId: string) {
    return this.assignLocked(tx, organizationId, key, workstationId, undefined, true);
  }

  private async assignLocked(
    tx: Tx,
    organizationId: string,
    key: Creator,
    workstationId: string,
    expectedAssignmentId?: string,
    claim = false,
  ) {
    const creator = { organizationId, platform: key.platform, creatorUid: key.creatorUid };
    const source = await tx.matrixSourceCreator.findUnique({
      where: { organizationId_platform_creatorUid: creator },
      select: { blocked: true, identityConflict: true, screening: true },
    });
    if (source?.blocked || source?.identityConflict || source?.screening === 'REVIEW')
      throw new ForbiddenException();
    const existing = await tx.matrixAssignment.findUnique({
      where: { organizationId_platform_creatorUid: creator },
    });
    if (!existing) {
      if (expectedAssignmentId) throw new ConflictException();
      await tx.matrixWorkstation.update({
        where: { id: workstationId },
        data: { revision: { increment: 1 } },
      });
      return tx.matrixAssignment.create({ data: { ...creator, workstationId } });
    }
    if (!expectedAssignmentId && existing.workstationId === workstationId && !existing.releasedAt)
      return existing;
    if (claim && existing.releasedAt) expectedAssignmentId = existing.assignmentId;
    if (existing.assignmentId !== expectedAssignmentId) throw new ConflictException();
    await tx.matrixWorkstation.updateMany({
      where: { organizationId, id: { in: [workstationId, existing.workstationId] } },
      data: { revision: { increment: 1 } },
    });
    return tx.matrixAssignment.update({
      where: { id: existing.id, assignmentId: expectedAssignmentId },
      data: { assignmentId: randomUUID(), workstationId, releasedAt: null },
    });
  }

  // Only a trusted adapter may supply the authenticated station context.
  async readAssignment(session: StationSession, assignmentId: string) {
    try {
      if (hasProof(session))
        return await this.withDevice(session, (tx) =>
          this.activeAssignment(tx, session, assignmentId),
        );
      return await this.db.$transaction(async (tx) => {
        const creator = await currentCreator(tx, session, assignmentId);
        if (creator) return { assignmentId, ...creator };

        // Classify a miss using only this station. Never look up another owner's assignment.
        const { organizationId, workstationId, sessionId } = session;
        const station = await tx.matrixWorkstation.findFirst({
          where: { organizationId, id: workstationId, revokedAt: null, disabledAt: null },
          select: { sessionId: true },
        });
        if (!station) throw new ForbiddenException();
        if (!validId(sessionId) || station.sessionId !== sessionId)
          throw new AssignmentReadError('SESSION_INVALID');
        throw new AssignmentReadError('ASSIGNMENT_CHANGED');
      });
    } catch (error) {
      if (error instanceof AssignmentReadError) throw error;
      if (error instanceof ForbiddenException) throw new AssignmentReadError('STATION_DENIED');
      throw new AssignmentReadError('AUTH_UNAVAILABLE');
    }
  }

  // Discovery has no assignment yet. The caller must still verify discovery scope and budget.
  withStation<T>(session: StationSession, write: (tx: Tx) => Promise<T>) {
    // A second callback argument denotes a creator in assignment-scoped recovery.
    if (hasProof(session)) return this.withDevice(session, (tx) => write(tx));
    return this.db.$transaction(async (tx) => {
      if (
        !validId(session?.organizationId) ||
        !validId(session.workstationId) ||
        !validId(session.sessionId)
      )
        throw new ForbiddenException();
      await lockOrganization(tx, session.organizationId);
      const station = await tx.matrixWorkstation.findFirst({
        where: {
          organizationId: session.organizationId,
          id: session.workstationId,
          sessionId: session.sessionId,
          bindingId: null,
          revokedAt: null,
          disabledAt: null,
        },
        select: { id: true },
      });
      if (!station) throw new ForbiddenException();
      return write(tx);
    });
  }

  // A protected database write executes under the same lock as the permission check.
  // Never perform external I/O inside this callback.
  withAssignment<T>(
    session: StationSession,
    assignmentId: string,
    write: (tx: Tx, creator: Creator) => Promise<T>,
  ) {
    if (hasProof(session))
      return this.withDevice(session, async (tx) =>
        write(tx, await this.activeAssignment(tx, session, assignmentId)),
      );
    return this.db.$transaction(async (tx) => {
      const creator = await currentCreator(tx, session, assignmentId);
      if (!creator) throw new ForbiddenException();
      return write(tx, creator);
    });
  }
}
@Module({
  imports: [MatrixStorageModule],
  providers: [MatrixDevices, MatrixPairingService],
  exports: [MatrixDevices, MatrixPairingService],
})
export class MatrixDevicesModule {}
