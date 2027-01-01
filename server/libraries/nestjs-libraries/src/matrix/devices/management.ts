import { randomUUID } from 'node:crypto';
import { initialProfile, profileFields, profileView } from './profile';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { requireCurrent, type MatrixSession } from '../session';
import { conflict, denied, fail, validText } from './proof';
import { expired, expiry, identity } from './pairing';

type Tx = Prisma.TransactionClient;
type Command = 'approve' | 'reject' | 'enable' | 'disable' | 'unbind' | 'transfer';
type Values = Record<string, string>;
export const offlineAfterSeconds = 90;

export async function overview(tx: Tx, actor: MatrixSession) {
  await requireCurrent(tx, actor, true);
  const organizationId = actor.orgId;
  const now = new Date();
  const pending = await tx.matrixPairing.findMany({
    where: { organizationId, state: 'PENDING', expiresAt: { gt: now } },
    orderBy: { createdAt: 'asc' },
    select: {
      requestId: true,
      deviceName: true,
      displayName: true,
      displayNameSource: true,
      machineName: true,
      platform: true,
      architecture: true,
      clientVersion: true,
      environment: true,
      createdAt: true,
      expiresAt: true,
      publicKey: true,
    },
  });
  const rows = await tx.matrixWorkstation.findMany({
    where: { organizationId },
    orderBy: { id: 'asc' },
    select: {
      ...profileFields,
      displayNameUpdatedAt: true,
      displayNameUpdatedBy: true,
      identityRef: true,
      binding: true,
      sessionId: true,
      lastSeenAt: true,
      sessionExpiresAt: true,
      revision: true,
      disabledAt: true,
      revokedAt: true,
      assignments: {
        select: { assignmentId: true, platform: true, creatorUid: true, releasedAt: true },
        orderBy: { assignmentId: 'asc' },
      },
    },
  });
  const history = await tx.matrixStationAudit.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  const byIdentity = new Map(rows.map((ws) => [ws.identityRef, ws]));
  const previousIds = pending.flatMap((item) => byIdentity.get(identity(item.publicKey))?.id ?? []);
  // A prior disable must remain visible even after the recent audit list rolls over.
  const disabled = previousIds.length
    ? await tx.matrixStationAudit.groupBy({
        by: ['workstationId'],
        where: { organizationId, action: 'disable', workstationId: { in: previousIds } },
        _max: { createdAt: true },
      })
    : [];
  const lastDisabled = new Map(disabled.map((item) => [item.workstationId, item._max.createdAt]));
  const applications = pending.map(({ publicKey, ...row }) => {
    const previous = byIdentity.get(identity(publicKey));
    const previousWorkstationId = previous?.id ?? null;
    return {
      ...row,
      displayName: previous?.displayName ?? row.displayName ?? row.deviceName,
      state: previous?.disabledAt ? 'DISABLED' : 'PENDING',
      previousWorkstationId,
      lastDisabledAt: lastDisabled.get(previousWorkstationId) ?? null,
    };
  });
  const stations = rows.map((ws) => {
    const state = ws.disabledAt
      ? 'DISABLED'
      : ws.revokedAt
      ? 'UNBOUND'
      : !ws.binding
      ? 'LEGACY'
      : expired(ws.binding)
      ? 'EXPIRED'
      : ws.binding.state;
    return {
      ...profileView(ws),
      firstBoundAtUnknown: ws.firstBoundAtUnknown,
      deviceName: ws.displayName ?? ws.binding?.deviceName ?? '历史工作站',
      appliedAt: ws.binding?.createdAt ?? null,
      approvedAt: ws.binding?.approvedAt ?? null,
      boundAt: ws.binding?.boundAt ?? null,
      displayNameUpdatedAt: ws.displayNameUpdatedAt,
      displayNameUpdatedBy: ws.displayNameUpdatedBy,
      state,
      revision: String(ws.revision),
      lastSeenAt: ws.lastSeenAt,
      assignments: ws.assignments,
      online: !!(
        state === 'BOUND' &&
        ws.sessionId &&
        ws.sessionExpiresAt &&
        ws.sessionExpiresAt > now &&
        ws.lastSeenAt &&
        ws.lastSeenAt.getTime() > now.getTime() - offlineAfterSeconds * 1000
      ),
    };
  });
  return { applications, stations, history, serverTime: now, offlineAfterSeconds };
}

async function review(
  tx: Tx,
  organizationId: string,
  action: 'approve' | 'reject',
  { requestId, code }: Values,
) {
  const row = await tx.matrixPairing.findFirst({
    where: { requestId, organizationId },
    include: { workstation: true },
  });
  if (!row) return denied();
  if (action === 'reject' && row.state === 'REJECTED') return { requestId, repeated: true };
  if (
    action === 'approve' &&
    ['APPROVED', 'BOUND'].includes(row.state) &&
    !expired(row) &&
    row.workstation &&
    !row.workstation.disabledAt &&
    !row.workstation.revokedAt
  )
    return { requestId, workstationId: row.workstation.id, repeated: true };
  if (row.state !== 'PENDING' || expired(row)) return conflict();
  if (action === 'reject') {
    await tx.matrixPairing.update({
      where: { requestId },
      data: { state: 'REJECTED', reviewCode: null, expiresAt: null },
    });
    return { requestId, displayNameSnapshot: row.displayName ?? row.deviceName };
  }
  const key = { organizationId, identityRef: identity(row.publicKey) };
  const old = await tx.matrixWorkstation.findUnique({
    where: { organizationId_identityRef: key },
    include: { binding: true },
  });
  if (old?.disabledAt) return fail(403, 'STATION_DENIED');
  if (!/^\d{6}$/.test(code) || code !== row.reviewCode) return denied();
  if (old?.binding && !old.revokedAt && !expired(old.binding)) return conflict();
  const id = old?.id ?? randomUUID();
  const now = new Date();
  const profile = await initialProfile(tx, row, id, old, now);
  const ws = await tx.matrixWorkstation.upsert({
    where: { organizationId_identityRef: key },
    create: {
      ...key,
      id,
      ...profile,
      bindingId: requestId,
      firstBoundAt: null,
      lastBoundAt: null,
      firstBoundAtUnknown: false,
      profileRevision: BigInt(0),
    },
    update: {
      ...profile,
      // A pre-upgrade bound station without a trustworthy origin must stay unknown.
      firstBoundAtUnknown:
        old?.firstBoundAtUnknown ||
        (!old?.firstBoundAt && !old?.binding?.approvedAt && !!old?.lastSeenAt),
      bindingId: requestId,
      revokedAt: null,
      sessionId: null,
      tokenHash: null,
      sessionExpiresAt: null,
      epoch: { increment: 1 },
      revision: { increment: 1 },
    },
  });
  await tx.matrixPairing.update({
    where: { requestId },
    data: {
      state: 'APPROVED',
      approvedAt: now,
      boundAt: null,
      reviewCode: null,
      expiresAt: expiry(),
    },
  });
  return { requestId, workstationId: ws.id, displayNameSnapshot: ws.displayName };
}

export async function manage(
  tx: Tx,
  actor: MatrixSession,
  action: Command,
  body: Record<string, unknown>,
  transfer: (
    key: { platform: string; creatorUid: string },
    to: string,
    id: string,
  ) => Promise<{ assignmentId: string }>,
) {
  await requireCurrent(tx, actor, true);
  const organizationId = actor.orgId;
  const fields =
    action === 'approve'
      ? ['requestId', 'code']
      : action === 'reject'
      ? ['requestId']
      : action === 'transfer'
      ? ['workstationId', 'assignmentId', 'targetWorkstationId']
      : ['workstationId', 'revision'];
  if (
    !body ||
    Object.keys(body).length !== fields.length ||
    fields.some((k) => !validText(body[k]))
  )
    fail(400, 'INVALID_INPUT');
  const data = body as Values;
  const { workstationId, assignmentId, targetWorkstationId: targetId } = data;
  const audit = { organizationId, actorId: actor.id, action };
  if (action === 'approve' || action === 'reject') {
    const { repeated, displayNameSnapshot, ...result } = await review(
      tx,
      organizationId,
      action,
      data,
    );
    if (!repeated)
      await tx.matrixStationAudit.create({ data: { ...audit, ...result, displayNameSnapshot } });
    return result;
  }
  const row = await tx.matrixWorkstation.findFirst({
    where: { id: workstationId, organizationId },
    include: { binding: true },
  });
  if (!row) throw new ForbiddenException();
  if (action === 'transfer') {
    const original = await tx.matrixAssignment.findFirst({
      where: { organizationId, workstationId, assignmentId },
      select: { platform: true, creatorUid: true },
    });
    if (!original || workstationId === targetId) throw new ConflictException();
    const target = await tx.matrixWorkstation.findFirst({
      where: {
        organizationId,
        id: targetId,
        disabledAt: null,
        revokedAt: null,
        binding: { organizationId, state: 'BOUND' },
      },
    });
    if (!target) throw new ForbiddenException();
    const moved = await transfer(original, targetId, assignmentId);
    await tx.matrixStationAudit.create({
      data: {
        ...audit,
        workstationId,
        assignmentId,
        targetId,
        replacementId: moved.assignmentId,
        displayNameSnapshot: row.displayName,
        targetDisplayNameSnapshot: target.displayName,
      },
    });
    return { assignmentId: moved.assignmentId };
  }
  if (data.revision !== String(row.revision)) throw new ConflictException();
  if (
    action === 'enable'
      ? !row.disabledAt
      : action === 'disable'
      ? !!row.disabledAt
      : !!row.revokedAt || !row.binding
  )
    throw new ConflictException();
  await changeAccess(tx, row, action);
  await tx.matrixStationAudit.create({
    data: {
      ...audit,
      workstationId,
      requestId: row.bindingId,
      displayNameSnapshot: row.displayName,
    },
  });
  return { workstationId };
}

// Legacy test stations lack a binding. Restoring them still requires a fresh register.
// For a paired station, a disabled approval is never eligible for first login again.
export async function changeAccess(
  tx: Tx,
  row: {
    id: string;
    organizationId: string;
    bindingId: string | null;
    binding: { state: string } | null;
  },
  action: 'enable' | 'disable' | 'unbind',
) {
  const { organizationId, id: workstationId } = row;
  const now = new Date();
  const unbind = action === 'unbind' || (action === 'disable' && row.binding?.state === 'APPROVED');
  if (unbind && row.bindingId)
    await tx.matrixPairing.update({
      where: { requestId: row.bindingId },
      data: { state: 'UNBOUND', expiresAt: null },
    });
  await tx.matrixWorkstation.update({
    where: { id: row.id },
    data: {
      disabledAt: action === 'enable' ? null : action === 'disable' ? now : undefined,
      revokedAt: unbind || (!row.bindingId && action === 'disable') ? now : undefined,
      sessionId: null,
      sessionExpiresAt: null,
      epoch: { increment: 1 },
      revision: { increment: 1 },
    },
  });
  if (action !== 'enable')
    await tx.matrixAssignment.updateMany({
      where: { organizationId, workstationId, releasedAt: null },
      data: { releasedAt: now },
    });
}
