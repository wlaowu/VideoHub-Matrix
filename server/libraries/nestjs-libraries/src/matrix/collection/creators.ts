import { stationName } from '../devices';
import { scope, discoverySource } from './provider';
import { confirmedPage } from './pagination';
import { lockAccount } from './limits';
import type { Prisma, MatrixSourceCreator } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { MatrixDevices, type DeviceContext } from '../devices';
import {
  type Tx,
  type Body,
  check,
  creator,
  discovery,
  fail,
  identifier,
  message,
  source,
} from './input';

type Key = Pick<MatrixSourceCreator, 'organizationId' | 'platform' | 'creatorUid'>;

export function restriction(row: MatrixSourceCreator | null) {
  if (row?.identityConflict) return 'IDENTITY_CONFLICT';
  if (row?.screening === 'REVIEW') return 'CREATOR_REVIEW';
  if (row?.blocked) return 'CREATOR_BLOCKED';
  return null;
}

export async function canClaim(tx: Tx, key: Key) {
  const row = await tx.matrixSourceCreator.findUnique({
    where: { organizationId_platform_creatorUid: key },
  });
  const code = restriction(row);
  if (code) denyRestriction(code);
}

export function denyRestriction(code: string): never {
  fail(['CREATOR_BLOCKED', 'CREATOR_REVIEW'].includes(code) ? 403 : 409, code);
}

export async function policy(tx: Tx, organizationId: string) {
  const result = await tx.matrixSourcePolicy.findUnique({ where: { organizationId } });
  if (!result) fail(403, 'STATION_DENIED');
  return result;
}
type Creator = ReturnType<typeof creator>;
export async function remember(
  tx: Tx,
  actor: DeviceContext,
  key: Creator,
  source: string,
  reference: string,
  evidence?: Prisma.InputJsonObject,
  displayNameSnapshot?: string | null,
) {
  const data = {
    organizationId: actor.organizationId,
    platform: key.platform,
    creatorUid: key.creatorUid,
  };
  const where = { organizationId_platform_creatorUid: data };
  const existing = await tx.matrixSourceCreator.findUnique({ where });
  if (actor.tokenHash && restriction(existing)) return false;
  const hit = { ...data, workstationId: actor.workstationId, source, reference };
  const id = { organizationId_platform_creatorUid_workstationId_source_reference: hit };
  if (await tx.matrixCreatorSource.findUnique({ where: id })) return false;
  // Called under the organization lock. A claim, replay or transfer does not
  // create another discovery. Never backdate a source for historical data.
  const first = !!evidence && !existing;
  const label =
    displayNameSnapshot === undefined
      ? await stationName(tx, actor.organizationId, actor.workstationId)
      : displayNameSnapshot;
  const now = new Date();
  await tx.matrixSourceCreator.upsert({
    where,
    create: {
      ...data,
      ...(first
        ? {
            firstStationId: actor.workstationId,
            firstDisplayNameSnapshot: label,
            firstSource: source,
            firstVerifiedAt: now,
          }
        : {}),
    },
    update: { lastSeen: now },
  });
  await tx.matrixCreatorSource.create({
    data: {
      ...hit,
      displayNameSnapshot: label,
      ...(evidence ? { evidence: { ...evidence, first } } : {}),
    },
  });
  return !existing;
}
export async function assigned(
  tx: Tx,
  actor: DeviceContext,
  assignmentId: string,
  expected: Creator,
) {
  const row = await tx.matrixAssignment.findFirst({
    where: {
      organizationId: actor.organizationId,
      workstationId: actor.workstationId,
      assignmentId,
      releasedAt: null,
      platform: expected.platform,
      creatorUid: expected.creatorUid,
    },
  });
  if (!row) fail(409, 'ASSIGNMENT_CHANGED');
}
@Injectable()
export class MatrixCreators {
  constructor(private readonly devices: MatrixDevices) {}
  lookup(actor: DeviceContext, body: Body) {
    message(body, ['creators']);
    check(Array.isArray(body.creators) && body.creators.length > 0 && body.creators.length <= 100);
    const keys = body.creators.map(creator);
    const { organizationId, workstationId } = actor;
    return this.devices.withDevice(actor, async (tx) => {
      await scope(tx, (await policy(tx, organizationId)).accountId, actor);
      const rows = await tx.matrixAssignment.findMany({
        where: { organizationId, releasedAt: null, OR: keys },
      });
      const known = await tx.matrixSourceCreator.findMany({ where: { organizationId, OR: keys } });
      return {
        version: 1,
        creators: keys.map((key) => {
          const row = rows.find((r) => r.creatorUid === key.creatorUid);
          if (!row)
            return {
              ...key,
              state: known.some((r) => r.creatorUid === key.creatorUid) ? 'UNASSIGNED' : 'NEW',
            };
          return {
            ...key,
            state: row.workstationId === workstationId ? 'OWNED_HERE' : 'OWNED_ELSEWHERE',
            workstationId: row.workstationId,
          };
        }),
      };
    });
  }
  claim(actor: DeviceContext, body: Body) {
    message(body, ['platform', 'creatorUid', 'source', 'batchId', 'manual']);
    check(body.manual === undefined || typeof body.manual === 'boolean');
    const key = creator({ platform: body.platform, creatorUid: body.creatorUid });
    const origin = source(body.source),
      batch = identifier(body.batchId);
    const { organizationId, workstationId } = actor;
    return this.devices.withDevice(actor, async (tx) => {
      const settings = await policy(tx, organizationId);
      if (actor.tokenHash) await lockAccount(tx, settings.accountId);
      const mode = await scope(tx, settings.accountId, actor);
      if (mode && origin !== 'IMPORT') {
        const hit = await tx.matrixSourceOrder.findFirst({
          where: {
            organizationId,
            accountId: settings.accountId,
            endpoint: discovery,
            acceptedExecution: { not: null },
            page: { path: ['items'], array_contains: [{ ...key, source: origin }] },
          },
        });
        if (
          !hit ||
          !(await confirmedPage(tx, hit)) ||
          discoverySource((hit.params as Body).query as string) !== origin
        )
          fail(403, 'STATION_DENIED');
      }
      if (batch !== settings.batchId) fail(409, 'POLICY_CHANGED');
      await canClaim(tx, { organizationId, ...key });
      if (!mode) await remember(tx, actor, key, origin, batch);
      else if (origin === 'IMPORT') {
        const verified = await tx.matrixSourceCreator.findUnique({
          where: { organizationId_platform_creatorUid: { organizationId, ...key } },
          select: { firstVerifiedAt: true, profile: { select: { secUserId: true } } },
        });
        if (!verified?.firstVerifiedAt && !verified?.profile) fail(403, 'STATION_DENIED');
      }
      const data = { organizationId, ...key };
      const current = await tx.matrixAssignment.findUnique({
        where: { organizationId_platform_creatorUid: data },
      });
      if (current && !current.releasedAt && current.workstationId !== workstationId)
        return { version: 1, result: 'OWNED_ELSEWHERE', workstationId: current.workstationId };
      if (mode && !body.manual && (!current || current.releasedAt)) {
        const selectable = await tx.matrixSourceCreator.findUnique({
          where: { organizationId_platform_creatorUid: data },
          select: { autoFiltered: true, trackingPaused: true },
        });
        if (selectable?.autoFiltered || selectable?.trackingPaused) fail(409, 'SCREENING_REQUIRED');
      }
      const row = await this.devices.claimLocked(tx, organizationId, key, workstationId);
      if (body.manual === true)
        await tx.matrixSourceCreator.update({
          where: { organizationId_platform_creatorUid: data },
          data: { manualAssignment: row.assignmentId },
        });
      return {
        version: 1,
        result: 'OWNED_HERE',
        assignment: { ...key, assignmentId: row.assignmentId },
      };
    });
  }
}
