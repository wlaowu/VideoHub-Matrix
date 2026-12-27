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
) {
  const key = requestKey(actor, requestId);
  const existing = await tx.matrixSourceIntent.upsert({
    where: { organizationId_workstationId_requestId: key },
    create: { ...key, inputHash },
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
export async function status(tx: Tx, order: Order) {
  const base = { version: 1, orderId: order.id };
  if (order.page || order.acceptedExecution) {
    const winner = await confirmedPage(tx, order);
    if (!winner) return { ...base, decision: 'REVIEW' };
    const { items, hasMore, nextPosition } = loadCursor(order.page);
    if (order.endpoint === profile && !(await matchesProfile(tx, order)))
      return { ...base, decision: 'REVIEW' };
    return {
      ...base,
      decision: 'REUSE',
      billing: winner.actual === null ? 'ESTIMATED' : 'CHARGED',
      items,
      hasMore,
      nextPosition,
    };
  }
  const latest = await tx.matrixSourceAttempt.findFirstOrThrow({
    where: { orderId: order.id },
    orderBy: { number: 'desc' },
  });
  return { ...base, decision: latest.state === 'IN_FLIGHT' ? 'WAIT' : checkedTimeout(latest) };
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
  await checkAccess(tx, actor.organizationId, row.order);
  return row;
}
@Injectable()
export class MatrixOrders {
  constructor(private readonly devices: MatrixDevices, private readonly limits: SourceLimits) {}
  heartbeat(actor: DeviceContext) {
    return this.devices.sync(actor, undefined, async (tx) => {
      const settings = await policy(tx, actor.organizationId);
      return recoverySnapshot(tx, settings.accountId);
    });
  }
  lookup(actor: DeviceContext, id: string) {
    return this.devices.withDevice(actor, async (tx) =>
      status(tx, (await ownedRequest(tx, actor, identifier(id))).order),
    );
  }
  async authorize(actor: DeviceContext, body: Body) {
    const q = query(body);
    const { organizationId } = actor;
    const inputHash = digest(body);
    const run = (ticket?: Ticket) =>
      this.devices.withDevice(actor, async (tx) => {
        const settings = await policy(tx, organizationId);
        const account = await lockAccount(tx, settings.accountId);
        if (q.assignmentId) await assigned(tx, actor, q.assignmentId, assignedCreator(q.params));
        const key = requestKey(actor, q.requestId);
        if (!(await consistentInput(tx, actor, q.requestId, inputHash)))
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
        const queryKey = digest({ organizationId, accountId, endpoint, params, position });
        let existing = await tx.matrixSourceOrder.findFirst({
          where: { organizationId, OR: [{ activeKey: queryKey }, { queryKey, batchId }] },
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
        const request = { ...key, inputHash, assignmentId };
        if (existing) {
          await checkAccess(tx, organizationId, existing);
          if (
            (endpoint === catalog && existing.batchId !== batchId) ||
            (endpoint !== profile &&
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
        await requireContinuation(
          tx,
          { organizationId, accountId, endpoint, params, batchId },
          position,
        );
        if (!ticket) return { account };
        const reservation = await admission(tx, account, endpoint, ticket);
        if (typeof reservation === 'string')
          return { version: 1, decision: 'PAUSED', reason: reservation };
        const order = await tx.matrixSourceOrder.create({
          data: {
            organizationId,
            accountId,
            queryKey,
            activeKey: queryKey,
            endpoint,
            params,
            position: storeCursor(position),
            batchId,
            policyVersion,
          },
        });
        const orderId = order.id;
        await tx.matrixSourceRequest.create({ data: { ...request, orderId, decision: 'GRANTED' } });
        const attempt = await tx.matrixSourceAttempt.create({
          data: { ...key, ...reservation, orderId, number: 1, generation: digest(actor.sessionId) },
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
