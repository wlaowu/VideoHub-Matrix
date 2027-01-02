import { applicationProfile } from './profile-input';
import { nameParts } from './name';
import { Injectable } from '@nestjs/common';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { MatrixPairing, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { conflict, denied, digest, fail, parsePairing, verifyProof, type Operation } from './proof';
import { lockOrganization } from './lock';

type Tx = Prisma.TransactionClient;
type Proof = ReturnType<typeof parsePairing>;
const seconds = (value: number) => new Date(Date.now() + 1000 * value);
export const identity = (key: string) => 'ed25519:' + key;
export const expired = (row: MatrixPairing) =>
  !!row.expiresAt && row.expiresAt.getTime() <= Date.now();
export const expiry = () => seconds(30 * 60);
function stateOf(row: MatrixPairing, disabled: boolean) {
  const state = disabled ? 'DISABLED' : expired(row) ? 'EXPIRED' : row.state;
  return {
    version: 1,
    requestId: row.requestId,
    state,
    code: state === 'PENDING' ? row.reviewCode : null,
    expiresAt: ['PENDING', 'APPROVED'].includes(state) ? row.expiresAt : null,
  };
}
async function apply(tx: Tx, p: Proof, profile: ReturnType<typeof applicationProfile>) {
  const { organizationId, publicKey, requestId, deviceName } = p;
  const known = await tx.matrixWorkstation.findUnique({
    where: { organizationId_identityRef: { organizationId, identityRef: identity(publicKey) } },
  });
  if (known?.disabledAt) denied();
  const open = await tx.matrixPairing.findFirst({
    where: {
      organizationId,
      publicKey,
      OR: [
        { state: 'BOUND' },
        { state: { in: ['PENDING', 'APPROVED'] }, expiresAt: { gt: new Date() } },
      ],
    },
  });
  if (open) conflict();
  if (profile.displayNameSource === 'USER' && !known?.displayName) {
    const { displayNameKey } = nameParts(profile.displayName);
    if (
      await tx.matrixWorkstation.findUnique({
        where: { organizationId_displayNameKey: { organizationId, displayNameKey } },
        select: { id: true },
      })
    )
      fail(409, 'DISPLAY_NAME_TAKEN');
  }
  return tx.matrixPairing.create({
    data: {
      organizationId,
      requestId,
      publicKey,
      deviceName,
      ...profile,
      state: 'PENDING',
      reviewCode: randomInt(1000000).toString().padStart(6, '0'),
      expiresAt: expiry(),
    },
  });
}

@Injectable()
export class MatrixPairingService {
  constructor(private readonly db: PrismaService) {}
  async handle(op: Operation, body: Record<string, unknown>) {
    const p = parsePairing(op, body);
    const profile = op === 'apply' ? applicationProfile(p.profile, p.deviceName) : undefined;
    const { organizationId, publicKey, requestId, loginId } = p;
    // Keep signature verification outside the organization critical section.
    if (op === 'complete' && !verifyProof(p)) denied();
    try {
      return await this.db.$transaction(async (tx) => {
        await lockOrganization(tx, organizationId);
        const row = await tx.matrixPairing.findUnique({
          where: { requestId },
          include: { workstation: true },
        });
        if (!row) {
          if (op !== 'apply') return denied();
          return stateOf(await apply(tx, p, profile), false);
        }
        if (row.organizationId !== organizationId || row.publicKey !== publicKey) return denied();
        const ws = row.workstation;
        // A pending reapplication still belongs to the old key, but the station
        // points at its previous request until approval completes.
        const previous =
          row.state === 'PENDING' && !expired(row)
            ? await tx.matrixWorkstation.findUnique({
                where: {
                  organizationId_identityRef: { organizationId, identityRef: identity(publicKey) },
                },
                select: { disabledAt: true },
              })
            : null;
        const result = stateOf(row, !!(ws?.disabledAt || previous?.disabledAt));
        if (op === 'apply' || op === 'status') return result;
        if (
          !ws ||
          ws.organizationId !== organizationId ||
          ws.identityRef !== identity(publicKey) ||
          !['APPROVED', 'BOUND'].includes(result.state) ||
          ws.revokedAt
        )
          return denied();
        const login = await tx.matrixDeviceLogin.findUnique({ where: { loginId } });
        if (
          login &&
          (login.requestId !== requestId ||
            login.epoch !== ws.epoch ||
            (login.sessionId &&
              (login.sessionId !== ws.sessionId ||
                !ws.sessionExpiresAt ||
                ws.sessionExpiresAt <= new Date())))
        )
          return conflict();
        if (op === 'challenge') {
          const nonce = randomBytes(32).toString('base64url');
          const data = { nonceHash: digest(nonce), expiresAt: seconds(120) };
          if (login) await tx.matrixDeviceLogin.update({ where: { loginId }, data });
          else
            await tx.matrixDeviceLogin.create({
              data: { ...data, requestId, loginId, epoch: ws.epoch },
            });
          return { version: 1, requestId, loginId, nonce, expiresAt: data.expiresAt };
        }
        if (!login || login.nonceHash !== digest(p.nonce) || login.expiresAt <= new Date())
          return conflict();
        const sessionId = login.sessionId ?? randomUUID();
        const expiresAt = login.sessionId ? ws.sessionExpiresAt! : seconds(3600);
        const accessToken = randomBytes(32).toString('base64url');
        const epoch = login.sessionId ? ws.epoch : ws.epoch + 1;
        // Keep the attempt after consumption. Its epoch fences old challenges and lost replies.
        await tx.matrixDeviceLogin.update({
          where: { loginId },
          data: { nonceHash: null, sessionId, epoch },
        });
        const now = new Date();
        const binding = row.state === 'APPROVED';
        if (binding)
          await tx.matrixPairing.update({
            where: { requestId },
            data: { state: 'BOUND', expiresAt: null, boundAt: now },
          });
        await tx.matrixWorkstation.update({
          where: { id: ws.id },
          data: {
            epoch,
            sessionId,
            tokenHash: digest(accessToken),
            sessionExpiresAt: expiresAt,
            lastSeenAt: now,
            // New proof for an already bound login (including recovery) is not a new binding.
            ...(binding
              ? {
                  lastBoundAt: now,
                  ...(!ws.firstBoundAt && !ws.firstBoundAtUnknown ? { firstBoundAt: now } : {}),
                }
              : {}),
          },
        });
        await tx.matrixStationAudit.create({
          data: {
            organizationId,
            actorId: ws.id,
            displayNameSnapshot: ws.displayName,
            action: login.sessionId ? 'recover' : 'login',
            workstationId: ws.id,
            requestId,
          },
        });
        return {
          version: 1,
          organizationId,
          workstationId: ws.id,
          sessionId,
          accessToken,
          expiresAt,
        };
      });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') return conflict();
      if ((e as { status?: number })?.status === 403) return denied();
      throw e;
    }
  }
  async authenticate(authorization?: string) {
    if (!authorization) return undefined;
    if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization)) fail(401, 'SESSION_INVALID');
    const tokenHash = digest(authorization.slice(7));
    const row = await this.db.matrixWorkstation.findUnique({
      where: { tokenHash },
      include: { binding: true, organization: { select: { deletedAt: true } } },
    });
    if (!row) return fail(401, 'SESSION_INVALID');
    if (
      row.disabledAt ||
      row.revokedAt ||
      row.organization.deletedAt ||
      row.binding?.state !== 'BOUND' ||
      row.binding.organizationId !== row.organizationId ||
      identity(row.binding.publicKey) !== row.identityRef
    )
      fail(403, 'STATION_DENIED');
    if (!row.sessionId || !row.sessionExpiresAt || row.sessionExpiresAt <= new Date())
      return fail(401, 'SESSION_INVALID');
    return {
      organizationId: row.organizationId,
      identityRef: row.identityRef,
      workstationId: row.id,
      sessionId: row.sessionId,
      tokenHash,
    };
  }
}
