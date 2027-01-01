import { assessment } from './assessment';
import { directory, detail, focusWork, resourceEvents, resources } from './leads';
import { release, takeNext } from './allocation';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { requireCurrent, type MatrixSession } from '../session';
import { MatrixDevices } from '../devices';
import {
  check,
  creator,
  fields,
  identifier,
  fail,
  message,
  text,
  type Body,
  type Tx,
} from './input';
import { compatible, scope, type Station, type Provider } from './provider';
import { policy } from './creators';
import { lockAccount } from './limits';
import { readStrategy, statistics, saveStrategy } from './strategy';
import { batch, confirm, parseImport } from './imports';

const moderationActions = ['BLOCK', 'REVIEW', 'RESTORE', 'PASS'];
async function moderate(tx: Tx, actor: MatrixSession, body: Body) {
  message(body, ['uid', 'revision', 'action', 'reason']);
  const reason = body.reason === undefined ? null : text(body.reason);
  const action = identifier(body.action);
  check(
    moderationActions.includes(action) &&
      Number.isInteger(body.revision) &&
      Number(body.revision) >= 0,
  );
  const organizationId = actor.orgId;
  const key = { organizationId, ...creator({ platform: 'douyin', creatorUid: body.uid }) };
  const where = { organizationId_platform_creatorUid: key };
  const row = await tx.matrixSourceCreator.findUnique({ where });
  if (!row) fail(404, 'NOT_FOUND');
  if (row.controlRevision !== body.revision) fail(409, 'REVISION_CONFLICT');
  if (row.identityConflict || (action === 'PASS' && (row.blocked || row.screening === 'REVIEW')))
    fail(409, 'REVIEW_REQUIRED');
  const stop = action === 'BLOCK' || action === 'REVIEW';
  const now = new Date();
  const result = await tx.matrixSourceCreator.update({
    where,
    data: {
      controlRevision: { increment: 1 },
      blocked: action === 'BLOCK',
      controlReason: stop ? reason : null,
      lastSeen: row.lastSeen,
      screening:
        action === 'REVIEW'
          ? 'REVIEW'
          : action === 'PASS' || row.passedAt || row.screening === 'PASSED'
          ? 'PASSED'
          : 'PENDING',
      ...(action === 'PASS' ? { autoFiltered: false, passedAt: row.passedAt ?? now } : {}),
      ...(stop ? { restrictedAt: now } : {}),
    },
  });
  if (stop) {
    // Restoration never revives a grant issued before the administrative hold.
    const profile = await tx.matrixCatalogProfile.findUnique({ where });
    await tx.matrixSourceAttempt.updateMany({
      where: {
        organizationId,
        state: 'READY',
        request: {
          order: {
            OR: [
              { params: { path: ['creatorUid'], equals: key.creatorUid } },
              ...(profile ? [{ params: { path: ['secUserId'], equals: profile.secUserId } }] : []),
            ],
          },
        },
      },
      data: { state: 'SUPERSEDED' },
    });
  }
  await tx.matrixStationAudit.create({
    data: {
      organizationId,
      actorId: actor.id,
      action: 'creator' + action,
      targetId: key.creatorUid,
    },
  });
  return {
    version: 1,
    uid: key.creatorUid,
    revision: result.controlRevision,
    blocked: result.blocked,
    screening: result.screening,
  };
}
@Injectable()
export class MatrixDiscovery {
  constructor(private readonly db: PrismaService, private readonly devices: MatrixDevices) {}
  private station<T>(
    actor: Station,
    work: (tx: Tx, mode: Provider, displayNameSnapshot: string | null) => Promise<T>,
  ) {
    return this.devices.withDevice(actor, async (tx, displayNameSnapshot) => {
      if (!actor.tokenHash) fail(403, 'STATION_DENIED');
      const p = await policy(tx, actor.organizationId);
      await lockAccount(tx, p.accountId);
      return work(tx, await scope(tx, p.accountId, actor), displayNameSnapshot);
    });
  }
  assessment(actor: Station, body: Body) {
    return this.station(actor, (tx) => assessment(tx, actor, body));
  }
  directory(actor: Station, input: Body) {
    return this.station(actor, (tx) => directory(tx, actor, input));
  }
  detail(actor: Station, input: Body) {
    return this.station(actor, (tx) => detail(tx, actor, input));
  }
  focus(actor: Station, input: Body) {
    return this.station(actor, (tx) => focusWork(tx, actor, input));
  }
  release(actor: Station, input: Body) {
    return this.station(actor, (tx, _mode, label) =>
      release(tx, actor, input, this.devices, label),
    );
  }
  next(actor: Station, input: Body) {
    return this.station(actor, (tx, mode, label) =>
      takeNext(tx, actor, input, this.devices, mode, label),
    );
  }
  settings(actor: Station) {
    return this.station(actor, (tx) => readStrategy(tx, actor.organizationId));
  }
  async import(actor: Station, body: Body) {
    const rows = await parseImport(body);
    return this.station(actor, (tx, mode, label) => batch(tx, actor, mode, body, rows, label));
  }
  confirm(actor: Station, body: Body) {
    return this.station(actor, (tx, mode) => confirm(tx, actor, mode, body));
  }
  admin(
    actor: MatrixSession,
    provider: Provider,
    operation: 'discovery' | 'strategy' | 'moderation' | 'issues' | 'resources' | 'resource-events',
    input: Body,
  ) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      const organizationId = actor.orgId;
      const p = await policy(tx, organizationId);
      await lockAccount(tx, p.accountId);
      if (!(await compatible(tx, p.accountId, provider))) fail(403, 'CONFIGURATION_UNAVAILABLE');
      if (operation === 'moderation') return moderate(tx, actor, input);
      if (operation === 'strategy') return saveStrategy(tx, actor, input);
      if (operation === 'resource-events') return resourceEvents(tx, organizationId, input);
      if (operation === 'resources') return resources(tx, organizationId, input);
      if (operation === 'issues') {
        fields(input, ['uid']);
        const key = creator({ platform: 'douyin', creatorUid: input.uid });
        const items = await tx.matrixCatalogIssue.findMany({
          where: { organizationId, ...key },
          orderBy: [{ createdAt: 'desc' }, { executionId: 'asc' }, { itemIndex: 'asc' }],
          select: {
            orderId: true,
            executionId: true,
            itemIndex: true,
            itemCount: true,
            reason: true,
            createdAt: true,
            repairedAt: true,
          },
        });
        return { version: 1, items };
      }
      fields(input, []);
      return {
        version: 1,
        strategy: await readStrategy(tx, organizationId),
        stats: await statistics(tx, organizationId),
      };
    });
  }
}
