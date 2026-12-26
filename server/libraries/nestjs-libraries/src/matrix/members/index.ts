import { ConflictException, ForbiddenException, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixStorageModule } from '../storage';
import { hashNewPassword, MatrixSession, requireCurrent } from '../session';

const visible = {
  id: true,
  disabled: true,
  mustChangePassword: true,
  user: { select: { email: true } },
} as const;

@Injectable()
export class MatrixMembers {
  constructor(private readonly db: PrismaService) {}

  list(actor: MatrixSession) {
    if (!actor.orgId || (actor.role !== 'ADMIN' && actor.role !== 'SUPERADMIN'))
      throw new ForbiddenException();
    return this.db.userOrganization.findMany({
      where: {
        organizationId: actor.orgId,
        role: 'USER',
        matrixOperator: true,
        user: { deletedAt: null, activated: true },
      },
      select: visible,
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(actor: MatrixSession, email: string, initialPassword: string) {
    const password = await hashNewPassword(initialPassword);
    const address = email.toLowerCase();
    try {
      return await this.db.$transaction(async (tx) => {
        await requireCurrent(tx, actor, true);
        // Keep existing accounts and memberships independent. Never attach by email.
        const existing = await tx.user.findMany({
          where: { email: { equals: address, mode: 'insensitive' }, providerName: 'LOCAL' },
          select: { email: true },
        });
        if (existing.some((user) => user.email.toLowerCase() === address))
          throw new ConflictException();
        return tx.userOrganization.create({
          data: {
            organization: { connect: { id: actor.orgId } },
            role: 'USER',
            matrixOperator: true,
            mustChangePassword: true,
            user: {
              create: {
                email: address,
                password,
                activated: true,
                timezone: 0,
                providerName: 'LOCAL',
              },
            },
          },
          select: visible,
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException();
      throw error;
    }
  }

  disable(actor: MatrixSession, memberId: string) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      if (!memberId) throw new ForbiddenException();
      const result = await tx.userOrganization.updateMany({
        where: {
          id: memberId,
          organizationId: actor.orgId,
          role: 'USER',
          matrixOperator: true,
          disabled: false,
        },
        data: { disabled: true, matrixSessionId: null, accessRevision: { increment: 1 } },
      });
      if (!result.count) throw new ConflictException();
      return { disabled: true };
    });
  }
}
@Module({ imports: [MatrixStorageModule], providers: [MatrixMembers], exports: [MatrixMembers] })
export class MatrixMembersModule {}
