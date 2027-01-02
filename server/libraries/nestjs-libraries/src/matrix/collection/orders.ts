import { strategyAccess, recommendationSeed, isBoard, matrixDay, dayStart } from './strategy';
import { stationName } from '../devices';
import { staleGrant, supersede } from './ready';
import { generation, runtime, scope, endpointAllowed, mappingRequired } from './provider';
import { checkAccess, matchesProfile } from './catalog';
import { requireContinuation, confirmedPage, loadCursor, storeCursor } from './pagination';
import { recoveryLimits } from '../recovery';
import type { MatrixSourceAttempt, MatrixSourceOrder as Order } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { type DeviceContext, MatrixDevices } from '../devices';
import { assigned, policy } from './creators';
import { admission, recoverySnapshot, lockAccount, SourceLimits, type Ticket } from './limits';
import {
  type Body,
  assignedCreator,
  catalog,
  profile,
  digest,
  fail,
  identifier,
  query,
  type Tx,
} from './input';

export const requestKey = (
  { organizationId, workstationId }: DeviceContext,
  requestId: string,
) => ({ organizationId, workstationId, requestId });
export async function consistentInput(
  tx: Tx,
  actor: DeviceContext,
  requestId: string,
  inputHash: string,
  displayNameSnapshot?: string | null,
) {
  const key = requestKey(actor, requestId);
  const existing = await tx.matrixSourceIntent.upsert({
    where: { organizationId_workstationId_requestId: key },
    create: {
      ...key,
      inputHash,
      displayNameSnapshot:
        displayNameSnapshot === undefined
          ? await stationName(tx, actor.organizationId, actor.workstationId)
          : displayNameSnapshot,
    },
    update: {},
  });
  return existing.inputHash === inputHash;
}
export async function conflict(
  tx: Tx,
  organizationId: string,
  reference: string,
  code: string,
  inputHash: string,
) {
  const data = { organizationId, reference, code, inputHash };
  await tx.matrixSourceConflict.upsert({
    where: { organizationId_reference_code_inputHash: data },
    create: data,
    update: {},
  });
  return { version: 1, code };
}
// Eligibility is advisory. Only MatrixRecovery can allocate an extra execution.
export function checkedTimeout(row: MatrixSourceAttempt) {
  if (
    row.number !== 1 ||
    row.state !== 'TIMEOUT_UNKNOWN' ||
    row.actual !== null ||
    !row.timedOutAt ||
    !row.checkedAt ||
    row.checkedAt < row.timedOutAt
  )
    return 'REVIEW';
  const deadline = row.timedOutAt.getTime() + recoveryLimits.waitMs;
  if (Date.now() < deadline) return 'WAIT';
  return row.checkedAt.getTime() >= deadline ? 'RECOVERY_ELIGIBLE' : 'REVIEW';
}
// A v7 amount alone is not proof of settlement. Keep the original v1 billing contract.
export function verifiedCharge(
  row: Pick<MatrixSourceAttempt, 'actual' | 'chargedAt' | 'chargeEvidence' | 'generation'>,
) {
  return row.generation.startsWith('v7:') && (!row.chargedAt || !row.chargeEvidence)
    ? null
    : row.actual;
}
export async function status(tx: Tx, order: Order) {
  const base = { version: 1, orderId: order.id };
  if (order.page || order.acceptedExecution) {
    const winner = await confirmedPage(tx, order);
    if (!winner) return { ...base, decision: 'REVIEW' };
    const { items, hasMore, nextPosition } = loadCursor(order.page);
    let visible = items;
    if (
      winner.generation.startsWith('v7:') &&
      ['mock.discovery.page', 'mock.creator.resolve'].includes(order.endpoint) &&
      Array.isArray(items)
    ) {
      const blocked = await tx.matrixSourceCreator.findMany({
        where: {
          organizationId: order.organizationId,
          platform: 'douyin',
          creatorUid: { in: items.map((i) => (i as Body).creatorUid as string) },
          OR: [{ blocked: true }, { identityConflict: true }, { screening: 'REVIEW' }],
        },
        select: { creatorUid: true },
      });
      const excluded = new Set(blocked.map((b) => b.creatorUid));
      if (order.endpoint === 'mock.discovery.page') {
        const seed = await recommendationSeed(
          tx,
          order.organizationId,
          (order.params as Body).query as string,
        );
        if (seed) excluded.add(seed.seedUid);
      }
      visible = items.filter((i) => !excluded.has((i as Body).creatorUid as string));
    }
    if (order.endpoint === profile && !(await matchesProfile(tx, order)))
      return { ...base, decision: 'REVIEW' };
    return {
      ...base,
      decision: 'REUSE',
      ...(winner.generation.startsWith('v7:')
        ? {
            estimatedUsdMicros: winner.generation.endsWith(':priced')
              ? winner.estimate?.toString() ?? null
              : null,
          }
        : {}),
      billing: verifiedCharge(winner) === null ? 'ESTIMATED' : 'CHARGED',
      items: visible,
      hasMore,
      nextPosition,
    };
  }
  const latest = await tx.matrixSourceAttempt.findFirstOrThrow({
    where: { orderId: order.id },
    orderBy: { number: 'desc' },
  });
  return {
    ...base,
    decision: ['IN_FLIGHT', 'READY'].includes(latest.state) ? 'WAIT' : checkedTimeout(latest),
  };
}
export async function ownedRequest(tx: Tx, actor: DeviceContext, id: string) {
  const where = { organizationId_workstationId_requestId: requestKey(actor, id) };
  const row = await tx.matrixSourceRequest.findUnique({
    where,
    include: { order: true },
  });
  if (!row) {
    // Admission may have failed after this station committed its intent.
    // Another station's matching ID must not change that local miss.
    const intent = await tx.matrixSourceIntent.findUnique({ where, select: { requestId: true } });
    if (
      !intent &&
      (await tx.matrixSourceRequest.findFirst({
        where: { requestId: id },
        select: { requestId: true },
      }))
    )
      fail(403, 'STATION_DENIED');
    fail(404, 'NOT_FOUND');
  }
  if (row.assignmentId)
    await assigned(tx, actor, row.assignmentId, assignedCreator(row.order.params));
  if (
    actor.tokenHash &&
    (await mappingRequired(tx, actor.organizationId, row.order.endpoint, row.order.params))
  )
    fail(409, 'IDENTITY_CONFLICT');
  await checkAccess(tx, actor.organizationId, row.order);
  return row;
}
@Injectable()
export class MatrixOrders {
  constructor(private readonly devices: MatrixDevices, private readonly limits: SourceLimits) {}
  heartbeat(actor: DeviceContext) {
    return this.devices.sync(actor, undefined, async (tx) => {
      const settings = await policy(tx, actor.organizationId);
      return recoverySnapshot(tx, settings.accountId, !!actor.tokenHash);
    });
  }
  lookup(actor: DeviceContext, id: string) {
    return this.devices.withDevice(actor, async (tx) => {
      if (actor.tokenHash)
        await scope(tx, (await policy(tx, actor.organizationId)).accountId, actor);
      return status(tx, (await ownedRequest(tx, actor, identifier(id))).order);
    });
  }
  async authorize(actor: DeviceContext, body: Body) {
    const q = query(body);
    const provider = runtime(actor);
    if (q.endpoint === 'mock.creator.resolve' && provider !== 'mock')
      fail(403, 'PROVIDER_DISABLED');
    if (provider) endpointAllowed(provider, q.endpoint, q.params, q.position);
    const { organizationId } = actor;
    const inputHash = provider ? digest({ provider, body }) : digest(body);
    const run = (ticket?: Ticket) =>
      this.devices.withDevice(actor, async (tx, displayNameSnapshot) => {
        const settings = await policy(tx, organizationId);
        const account = await lockAccount(tx, settings.accountId);
        if (provider) {
          await scope(tx, account.id, actor);
          await strategyAccess(tx, organizationId, q.endpoint, q.params);
          if (settings.batchId !== q.batchId) fail(409, 'POLICY_CHANGED');
        }
        if (q.assignmentId) await assigned(tx, actor, q.assignmentId, assignedCreator(q.params));
        if (provider && (await mappingRequired(tx, organizationId, q.endpoint, q.params)))
          fail(409, 'IDENTITY_CONFLICT');
        const key = requestKey(actor, q.requestId);
        if (!(await consistentInput(tx, actor, q.requestId, inputHash, displayNameSnapshot)))
          return conflict(tx, organizationId, q.requestId, 'REQUEST_CONFLICT', inputHash);
        if (
          q.policyVersion !== settings.version ||
          ((q.endpoint === catalog || q.endpoint === profile) && q.batchId !== settings.batchId)
        )
          fail(409, 'POLICY_CHANGED');
        const prior = await tx.matrixSourceRequest.findUnique({
          where: { organizationId_workstationId_requestId: key },
          include: { order: true },
        });
        if (prior) {
          if (prior.inputHash !== inputHash)
            return conflict(tx, organizationId, q.requestId, 'REQUEST_CONFLICT', inputHash);
          await checkAccess(tx, organizationId, prior.order);
          return status(tx, prior.order);
        }
        const { endpoint, params, position, policyVersion, batchId, assignmentId } = q;
        const accountId = account.id;
        const board = provider && isBoard(endpoint, params);
        const now = new Date();
        const intent = { organizationId, accountId, endpoint, params, position };
        const queryKey = board ? digest({ ...intent, day: matrixDay(now) }) : digest(intent);
        // A day change starts a new board even if the collection batch is unchanged.
        // Include pre-calendar keys for pages already accepted today.
        let existing = await tx.matrixSourceOrder.findFirst({
          where: board
            ? {
                organizationId,
                accountId,
                endpoint,
                queryKey: { in: [queryKey, digest(intent)] },
                createdAt: { gte: dayStart(now) },
              }
            : { organizationId, OR: [{ activeKey: queryKey }, { queryKey, batchId }] },
          orderBy: { createdAt: 'desc' },
        });
        // A profile is stable across batches. Catalog cursor chains never are.
        if (!existing && endpoint === profile) {
          existing = await tx.matrixSourceOrder.findFirst({
            where: {
              organizationId,
              accountId,
              endpoint,
              queryKey,
              acceptedExecution: { not: null },
            },
            orderBy: { createdAt: 'desc' },
          });
        }
        const request = { ...key, inputHash, assignmentId, displayNameSnapshot };
        const replacement =
          provider &&
          existing &&
          existing.batchId === batchId &&
          existing.policyVersion === policyVersion
            ? await staleGrant(tx, actor, existing, assignmentId, account.keyVersion)
            : null;
        if (existing && !replacement) {
          await checkAccess(tx, organizationId, existing);
          if (
            (endpoint === catalog && existing.batchId !== batchId) ||
            (!board &&
              endpoint !== profile &&
              existing.page &&
              (existing.batchId !== batchId || settings.batchId !== batchId))
          )
            fail(409, 'POLICY_CHANGED');
          const current = await status(tx, existing);
          await tx.matrixSourceRequest.create({
            data: { ...request, orderId: existing.id, decision: current.decision },
          });
          return current;
        }
        if (batchId !== settings.batchId) fail(409, 'POLICY_CHANGED');
        await checkAccess(tx, organizationId, q, true);
        if (!replacement)
          await requireContinuation(
            tx,
            { organizationId, accountId, endpoint, params, batchId, createdAt: now },
            position,
          );
        if (!ticket) return { account };
        const reservation = await admission(tx, account, endpoint, ticket, !!provider, {
          workstationId: actor.workstationId,
          taskId: queryKey,
        });
        if (typeof reservation === 'string')
          return { version: 1, decision: 'PAUSED', reason: reservation };
        if (replacement) await supersede(tx, existing.id, replacement.executionId);
        const order =
          existing ??
          (await tx.matrixSourceOrder.create({
            data: {
              organizationId,
              workstationId: actor.workstationId,
              displayNameSnapshot,
              accountId,
              queryKey,
              activeKey: queryKey,
              createdAt: now,
              endpoint,
              params,
              position: storeCursor(position),
              batchId,
              policyVersion,
            },
          }));
        const orderId = order.id;
        await tx.matrixSourceRequest.create({ data: { ...request, orderId, decision: 'GRANTED' } });
        const attempt = await tx.matrixSourceAttempt.create({
          data: {
            ...key,
            displayNameSnapshot,
            ...reservation,
            orderId,
            number: replacement ? replacement.number + 1 : 1,
            generation: generation(actor),
            ...(provider ? { state: 'READY' } : {}),
          },
        });
        return {
          version: 1,
          decision: 'GRANTED',
          requestId: q.requestId,
          orderId,
          executionId: attempt.executionId,
          keyVersion: attempt.keyVersion,
          reservedUsdMicros: attempt.reserved.toString(),
        };
      });
    const first = await run();
    if ('account' in first && first.account)
      return run(await this.limits.take(first.account, q.endpoint));
    return first;
  }
}
