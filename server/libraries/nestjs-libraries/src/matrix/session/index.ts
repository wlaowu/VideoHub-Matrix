import { BadRequestException, ForbiddenException, Injectable, Module } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { compare, hash } from 'bcrypt';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { UsersRepository } from '../../database/prisma/users/users.repository';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixStorageModule } from '../storage';

const sessionType = 'matrix.web';
const lifetime = 24 * 60 * 60;
const eligible: Prisma.UserOrganizationWhereInput = {
  disabled: false,
  organization: { deletedAt: null },
  OR: [{ role: { in: ['ADMIN', 'SUPERADMIN'] } }, { role: 'USER', matrixOperator: true }],
};

async function lockOrg(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "Organization" WHERE id = ${id} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!rows.length) throw new ForbiddenException();
}

export async function hashNewPassword(password: string) {
  if (password.length < 8 || Buffer.byteLength(password) > 72 || !password.trim())
    throw new BadRequestException();
  return hash(password, 10);
}

@Injectable()
export class MatrixSessions {
  constructor(private readonly users: UsersRepository, private readonly db: PrismaService) {}

  private membership(userId: string, organizationId?: string) {
    return this.db.userOrganization.findFirst({
      where: { ...eligible, userId, organizationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        role: true,
        matrixSessionId: true,
        matrixOperator: true,
        mustChangePassword: true,
        accessRevision: true,
        organization: { select: { id: true, name: true } },
      },
    });
  }

  async login(email: string, password: string) {
    const user = await this.users.getUserByEmail(email);
    if (!user?.activated || !user.password || !(await compare(password, user.password)))
      return null;
    const member = await this.membership(user.id);
    if (!member || (member.role === 'USER' && !member.matrixOperator)) return null;
    const orgId = member.organization.id;
    const sessionId = randomUUID();
    await this.db.$transaction(async (tx) => {
      await lockOrg(tx, orgId);
      if (member.role === 'SUPERADMIN')
        await tx.userOrganization.updateMany({
          where: { organizationId: orgId, role: 'SUPERADMIN', matrixSessionId: { not: null } },
          data: { matrixSessionId: null },
        });
      const updated = await tx.userOrganization.updateMany({
        where: {
          ...eligible,
          id: member.id,
          organizationId: orgId,
          userId: user.id,
          role: member.role,
          user: {
            deletedAt: null,
            activated: true,
            password: user.password,
            providerName: 'LOCAL',
          },
        },
        data: { matrixSessionId: sessionId },
      });
      if (!updated.count) throw new ForbiddenException();
    });
    return {
      token: AuthService.signJWT(
        { type: sessionType, id: user.id, orgId, role: member.role, sessionId },
        { expiresIn: lifetime },
      ),
      mustChangePassword: member.mustChangePassword,
      maxAge: lifetime * 1000,
    };
  }

  async resolve(token: string, requestedOrg?: string) {
    let claims;
    try {
      claims = AuthService.verifyJWT(token);
    } catch {
      return null;
    }
    if (
      typeof claims !== 'object' ||
      claims.type !== sessionType ||
      typeof claims.id !== 'string' ||
      typeof claims.orgId !== 'string' ||
      !claims.orgId ||
      typeof claims.iat !== 'number' ||
      typeof claims.exp !== 'number' ||
      typeof claims.sessionId !== 'string' ||
      !claims.sessionId ||
      (requestedOrg && requestedOrg !== claims.orgId)
    )
      return null;
    const user = await this.users.getUserById(claims.id);
    if (
      !user?.activated ||
      user.providerName !== 'LOCAL' ||
      AuthService.issuedBefore(claims, user.sessionsValidAfter)
    )
      return null;
    const member = await this.membership(user.id, claims.orgId);
    if (
      !member ||
      member.role !== claims.role ||
      member.matrixSessionId !== claims.sessionId ||
      (member.role === 'USER' && !member.matrixOperator)
    )
      return null;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      lastName: user.lastName,
      timezone: user.timezone,
      timezoneName: user.timezoneName,
      pictureId: user.pictureId,
      orgId: member.organization.id,
      orgName: member.organization.name,
      role: member.role,
      memberId: member.id,
      matrixOperator: member.matrixOperator,
      mustChangePassword: member.mustChangePassword,
      accessRevision: member.accessRevision,
      sessionId: member.matrixSessionId,
      iat: claims.iat,
      exp: claims.exp,
      admin: member.role === 'SUPERADMIN',
    };
  }

  async logout(token?: string) {
    if (!token) return;
    const actor = await this.resolve(token);
    if (!actor) return;
    await this.db.$transaction(async (tx) => {
      await lockOrg(tx, actor.orgId);
      await tx.userOrganization.updateMany({
        where: { id: actor.memberId, matrixSessionId: actor.sessionId },
        data: { matrixSessionId: null },
      });
    });
  }

  async changePassword(actor: MatrixSession, current: string, next: string) {
    const user = await this.users.getUserById(actor.id);
    if (
      !actor.mustChangePassword ||
      !user?.password ||
      !(await compare(current, user.password)) ||
      (await compare(next, user.password))
    )
      throw new BadRequestException();
    const password = await hashNewPassword(next);
    await this.db.$transaction(async (tx) => {
      await lockOrg(tx, actor.orgId);
      const updated = await tx.userOrganization.updateMany({
        where: {
          ...eligible,
          id: actor.memberId,
          userId: actor.id,
          organizationId: actor.orgId,
          role: 'USER',
          mustChangePassword: true,
          matrixSessionId: actor.sessionId,
        },
        data: { mustChangePassword: false, matrixSessionId: null },
      });
      if (!updated.count) throw new ForbiddenException();
      const result = await tx.user.updateMany({
        where: { id: actor.id, password: user.password, deletedAt: null, activated: true },
        data: { password, sessionsValidAfter: new Date() },
      });
      if (!result.count) throw new ForbiddenException();
    });
  }
}

export type MatrixSession = NonNullable<Awaited<ReturnType<MatrixSessions['resolve']>>>;

// Serialize rights changes with login and handoff, and recheck the actor inside the transaction.
export async function requireCurrent(
  tx: Prisma.TransactionClient,
  actor: MatrixSession,
  adminOnly = false,
) {
  if (
    !actor.id ||
    !actor.orgId ||
    !actor.memberId ||
    !actor.sessionId ||
    (adminOnly && actor.role !== 'ADMIN' && actor.role !== 'SUPERADMIN')
  )
    throw new ForbiddenException();
  await lockOrg(tx, actor.orgId);
  const valid = await tx.userOrganization.findFirst({
    where: {
      ...eligible,
      id: actor.memberId,
      userId: actor.id,
      organizationId: actor.orgId,
      role: actor.role,
      matrixSessionId: actor.sessionId,
      mustChangePassword: false,
      user: { activated: true, deletedAt: null, providerName: 'LOCAL' },
    },
    select: { user: { select: { sessionsValidAfter: true } } },
  });
  if (
    !valid ||
    !(actor.exp * 1000 > Date.now()) ||
    AuthService.issuedBefore(actor, valid.user.sessionsValidAfter)
  )
    throw new ForbiddenException();
}

@Module({
  imports: [MatrixStorageModule],
  providers: [UsersRepository, MatrixSessions],
  exports: [MatrixSessions],
})
export class MatrixSessionModule {}
