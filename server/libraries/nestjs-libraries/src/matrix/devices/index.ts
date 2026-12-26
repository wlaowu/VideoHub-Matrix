import { Injectable, Module, ConflictException, ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixStorageModule } from '../storage';

type StationSession = { accountId: string; workstationId: string; sessionId: string };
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

// All callers are server adapters. Account, card and device proofs are verified upstream.
// No client-supplied name, hardware string or Web membership is a proof of identity.
async function lockAccount(tx: Tx, accountId: string, operation: 'access' | 'logout' = 'access') {
  if (!accountId) throw new ForbiddenException();
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "MatrixCollectionAccount" WHERE id=${accountId} FOR UPDATE`;
  if (!rows.length) throw new ForbiddenException();
  const account = await tx.matrixCollectionAccount.findFirst({
    where: {
      id: accountId,
      organization: { deletedAt: null },
      // An expired card must still allow the matching session to be cleared before renewal.
      ...(operation === 'logout' ? {} : { expiresAt: { gt: new Date() } }),
    },
  });
  if (!account) throw new ForbiddenException();
  return account;
}

@Injectable()
export class MatrixDevices {
  constructor(private readonly db: PrismaService) {}

  activate(accountId: string, cardRef: string, identityRef: string) {
    return this.db.$transaction(async (tx) => {
      const account = await lockAccount(tx, accountId);
      if (!cardRef || !identityRef?.trim() || account.cardRef !== cardRef)
        throw new ForbiddenException();
      const key = { accountId, identityRef };
      const existing = await tx.matrixWorkstation.findUnique({
        where: { accountId_identityRef: key },
      });
      if (!existing || existing.revokedAt) {
        const used = await tx.matrixWorkstation.count({ where: { accountId, revokedAt: null } });
        if (used >= account.capacity) throw new ConflictException('工作站名额已满');
      }
      const sessionId = randomUUID();
      const station = await tx.matrixWorkstation.upsert({
        where: { accountId_identityRef: key },
        create: { ...key, sessionId },
        update: { sessionId, revokedAt: null },
      });
      return { accountId, workstationId: station.id, sessionId };
    });
  }

  async logout(session: StationSession) {
    if (!session.accountId || !session.workstationId || !session.sessionId)
      throw new ForbiddenException();
    await this.db.$transaction(async (tx) => {
      await lockAccount(tx, session.accountId, 'logout');
      await tx.matrixWorkstation.updateMany({
        where: {
          id: session.workstationId,
          accountId: session.accountId,
          sessionId: session.sessionId,
        },
        data: { sessionId: null },
      });
    });
  }

  revoke(accountId: string, workstationId: string) {
    return this.db.$transaction(async (tx) => {
      await lockAccount(tx, accountId);
      if (!workstationId) throw new ForbiddenException();
      const now = new Date();
      const updated = await tx.matrixWorkstation.updateMany({
        where: { id: workstationId, accountId, revokedAt: null },
        data: { sessionId: null, revokedAt: now },
      });
      if (!updated.count) throw new ForbiddenException();
      await tx.matrixAssignment.updateMany({
        where: { accountId, workstationId, releasedAt: null },
        data: { releasedAt: now },
      });
    });
  }

  // Transfers keep the creator record and replace only the current assignment.
  assign(accountId: string, key: Creator, workstationId: string, expectedAssignmentId?: string) {
    return this.db.$transaction(async (tx) => {
      if (!workstationId || !validCreator(key)) throw new ForbiddenException();
      await lockAccount(tx, accountId);
      const station = await tx.matrixWorkstation.findFirst({
        where: { id: workstationId, accountId, revokedAt: null },
      });
      if (!station) throw new ForbiddenException();
      const creator = { accountId, platform: key.platform, creatorUid: key.creatorUid };
      const existing = await tx.matrixAssignment.findUnique({
        where: { accountId_platform_creatorUid: creator },
      });
      if (!existing) {
        if (expectedAssignmentId) throw new ConflictException();
        return tx.matrixAssignment.create({ data: { ...creator, workstationId } });
      }
      if (!expectedAssignmentId && existing.workstationId === workstationId && !existing.releasedAt)
        return existing;
      if (existing.assignmentId !== expectedAssignmentId) throw new ConflictException();
      return tx.matrixAssignment.update({
        where: { id: existing.id, assignmentId: expectedAssignmentId },
        data: { assignmentId: randomUUID(), workstationId, releasedAt: null },
      });
    });
  }

  // A protected database write executes under the same lock as the permission check.
  // Never perform external I/O inside this callback.
  withAssignment<T>(
    session: StationSession,
    assignmentId: string,
    write: (tx: Tx, creator: Creator) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      await lockAccount(tx, session.accountId);
      if (!assignmentId || !session.sessionId || !session.workstationId)
        throw new ForbiddenException();
      const creator = await tx.matrixAssignment.findFirst({
        where: {
          accountId: session.accountId,
          workstationId: session.workstationId,
          assignmentId,
          releasedAt: null,
          workstation: { sessionId: session.sessionId, revokedAt: null },
        },
        select: { platform: true, creatorUid: true },
      });
      if (!creator) throw new ForbiddenException();
      return write(tx, creator);
    });
  }
}
@Module({ imports: [MatrixStorageModule], providers: [MatrixDevices], exports: [MatrixDevices] })
export class MatrixDevicesModule {}
