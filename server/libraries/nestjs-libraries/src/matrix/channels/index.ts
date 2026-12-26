import { matrixRuntime } from '@gitroom/helpers/matrix/runtime';
import { ConflictException, ForbiddenException, Injectable, Module } from '@nestjs/common';
import { MatrixGrant, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixStorageModule } from '../storage';
import { MatrixSession, requireCurrent } from '../session';

type Transfer = { channelId: string; memberId: string; revision: number };
// Only a trusted provider adapter may supply a verification. No HTTP body is a proof.
type Verification = { internalId: string; status: MatrixGrant };
type Binding = {
  internalId: string;
  name: string;
  scopesVerified: boolean;
  encryptedToken: string;
  encryptedRefreshToken: string;
  expiresAt: Date;
};
const safe = {
  id: true,
  internalId: true,
  matrixRevision: true,
  matrixOwnerId: true,
  matrixGrant: true,
} as const;

export function channelScope(actor: MatrixSession) {
  if (
    !actor.orgId ||
    !actor.memberId ||
    actor.mustChangePassword ||
    (actor.role !== 'ADMIN' &&
      actor.role !== 'SUPERADMIN' &&
      !(actor.role === 'USER' && actor.matrixOperator))
  )
    throw new ForbiddenException();
  return {
    organizationId: actor.orgId,
    deletedAt: null,
    providerIdentifier: { in: [...matrixRuntime.providers] },
    ...(actor.role === 'USER' ? { matrixOwnerId: actor.memberId } : {}),
  };
}

async function invalidate(tx: Prisma.TransactionClient, orgId: string, ids: (string | null)[]) {
  await tx.userOrganization.updateMany({
    where: {
      organizationId: orgId,
      OR: [
        { role: { in: ['ADMIN', 'SUPERADMIN'] } },
        { id: { in: ids.filter((id): id is string => !!id) } },
      ],
    },
    data: { accessRevision: { increment: 1 } },
  });
}

@Injectable()
export class MatrixChannels {
  constructor(private readonly db: PrismaService) {}

  transfer(actor: MatrixSession, input: Transfer, verification?: Verification) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      if (!input.channelId || !input.memberId || !Number.isInteger(input.revision))
        throw new ForbiddenException();
      const current = await tx.integration.findFirst({
        where: { ...channelScope(actor), id: input.channelId, matrixRevision: input.revision },
        select: safe,
      });
      if (!current || current.matrixOwnerId === input.memberId) throw new ConflictException();
      const next = await tx.userOrganization.findFirst({
        where: {
          id: input.memberId,
          organizationId: actor.orgId,
          role: 'USER',
          matrixOperator: true,
          disabled: false,
          user: { deletedAt: null, activated: true },
        },
        select: { id: true },
      });
      if (!next) throw new ForbiddenException();
      const matrixGrant =
        verification?.internalId === current.internalId
          ? verification.status
          : current.matrixGrant === 'INVALID'
          ? 'INVALID'
          : 'UNKNOWN';
      const result = await tx.integration.update({
        where: { id: current.id, matrixRevision: input.revision },
        data: { matrixOwnerId: next.id, matrixRevision: { increment: 1 }, matrixGrant },
        select: safe,
      });
      await tx.matrixChannelTransfer.create({
        data: {
          organizationId: actor.orgId,
          channelId: current.id,
          revision: result.matrixRevision,
          previousId: current.matrixOwnerId,
          nextId: next.id,
          actorId: actor.memberId,
        },
      });
      await invalidate(tx, actor.orgId, [actor.memberId, next.id, current.matrixOwnerId]);
      return result;
    });
  }

  beginGrant(actor: MatrixSession, channelId?: string) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor);
      if (channelId !== undefined && !channelId) throw new ForbiddenException();
      const target = channelId
        ? await tx.integration.findFirst({
            where: { ...channelScope(actor), id: channelId },
            select: safe,
          })
        : null;
      if (channelId && !target) throw new ForbiddenException();
      return tx.matrixGrantRequest.create({
        data: {
          organizationId: actor.orgId,
          memberId: actor.memberId,
          sessionId: actor.sessionId,
          channelId: target?.id,
          revision: target?.matrixRevision,
          expiresAt: new Date(Date.now() + 600000),
        },
        select: { id: true },
      });
    });
  }

  // Commit only after the operator confirms the independently verified YouTube ID.
  confirmGrant(actor: MatrixSession, requestId: string, confirmedId: string, binding: Binding) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor);
      if (!requestId || !binding) throw new ForbiddenException();
      const request = await tx.matrixGrantRequest.findFirst({
        where: {
          id: requestId,
          organizationId: actor.orgId,
          memberId: actor.memberId,
          sessionId: actor.sessionId,
          expiresAt: { gt: new Date() },
        },
      });
      if (
        !request ||
        !confirmedId ||
        binding.internalId !== confirmedId ||
        binding.scopesVerified !== true ||
        !binding.encryptedToken ||
        !binding.encryptedRefreshToken ||
        !(binding.expiresAt > new Date())
      )
        throw new ForbiddenException();
      if (request.confirmedId) {
        if (request.confirmedId !== confirmedId) throw new ConflictException();
        const existing = await tx.integration.findFirst({
          where: { ...channelScope(actor), internalId: confirmedId },
          select: safe,
        });
        if (!existing) throw new ForbiddenException();
        return existing;
      }
      const credentials = {
        token: binding.encryptedToken,
        refreshToken: binding.encryptedRefreshToken,
        tokenExpiration: binding.expiresAt,
        refreshNeeded: false,
        matrixGrant: MatrixGrant.VERIFIED,
      };
      let result;
      if (request.channelId) {
        const channel = await tx.integration.findFirst({
          where: {
            ...channelScope(actor),
            id: request.channelId,
            internalId: confirmedId,
            matrixRevision: request.revision,
          },
          select: safe,
        });
        if (!channel) throw new ConflictException();
        result = await tx.integration.update({
          where: { id: channel.id, matrixRevision: channel.matrixRevision },
          data: { ...credentials, matrixRevision: { increment: 1 } },
          select: safe,
        });
      } else {
        const key = { organizationId: actor.orgId, internalId: confirmedId };
        if (
          await tx.integration.findUnique({
            where: { organizationId_internalId: key },
            select: { id: true },
          })
        )
          throw new ConflictException();
        result = await tx.integration.create({
          data: {
            ...key,
            ...credentials,
            name: binding.name,
            providerIdentifier: 'youtube',
            type: 'social',
            matrixOwnerId: actor.memberId,
          },
          select: safe,
        });
      }
      await tx.matrixGrantRequest.update({ where: { id: requestId }, data: { confirmedId } });
      await invalidate(tx, actor.orgId, [actor.memberId, result.matrixOwnerId]);
      return result;
    });
  }

  // A stale provider result must not overwrite a later reauthorization or handoff.
  recheck(actor: MatrixSession, channelId: string, revision: number, verification: Verification) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor);
      if (
        !channelId ||
        !Number.isInteger(revision) ||
        !verification?.internalId ||
        !Object.values(MatrixGrant).includes(verification.status)
      )
        throw new ForbiddenException();
      const row = await tx.integration.findFirst({
        where: { ...channelScope(actor), id: channelId, matrixRevision: revision },
        select: {
          ...safe,
          disabled: true,
          matrixPaused: true,
          inBetweenSteps: true,
          refreshNeeded: true,
          tokenExpiration: true,
        },
      });
      if (!row || row.internalId !== verification.internalId) throw new ConflictException();
      if (row.matrixGrant !== verification.status) {
        await tx.integration.update({
          where: { id: row.id, matrixRevision: revision },
          data: { matrixGrant: verification.status, matrixRevision: { increment: 1 } },
        });
        await invalidate(tx, actor.orgId, [actor.memberId, row.matrixOwnerId]);
      }
      return (
        verification.status === 'VERIFIED' &&
        !row.disabled &&
        !row.matrixPaused &&
        !row.inBetweenSteps &&
        !row.refreshNeeded &&
        !!row.tokenExpiration &&
        row.tokenExpiration > new Date()
      );
    });
  }
}
@Module({ imports: [MatrixStorageModule], providers: [MatrixChannels], exports: [MatrixChannels] })
export class MatrixChannelsModule {}
