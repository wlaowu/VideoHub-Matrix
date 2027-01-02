import { strategyAccess } from './strategy';
import { randomUUID } from 'node:crypto';
import type { MatrixSourceAttempt, MatrixSourceOrder } from '@prisma/client';
import type { MatrixDevices, DeviceContext } from '../devices';
import { type MatrixRecovery, recoveryLimits } from '../recovery';
import { assertNotHeld, checkAccess } from './catalog';
import { policy } from './creators';
import { check, digest, fail, fields, identifier, message, type Body, type Tx } from './input';
import { admission, lockAccount, type SourceLimits, type Ticket } from './limits';
import { consistentInput, ownedRequest, requestKey, status } from './orders';
import { endpointAllowed, generation, scope } from './provider';

// Redis holds a short-lived reference to a completed post-deadline lookup only.
// Neither the workstation clock nor a surviving ticket grants a paid execution.
function reasonFor(a: MatrixSourceAttempt, at: number) {
  if (
    !a.timedOutAt ||
    a.actual !== null ||
    a.chargeEvidence ||
    a.chargedAt ||
    !Number.isSafeInteger(at)
  )
    return null;
  const elapsed = at - a.timedOutAt.getTime();
  if (a.state === 'TIMEOUT_UNKNOWN' && !a.pageHash && elapsed >= recoveryLimits.waitMs)
    return 'READ_TIMEOUT';
  if (a.state === 'EMPTY_PAGE' && a.pageHash && elapsed >= 5000) return 'EMPTY_PAGE';
  return null;
}
async function retryable(tx: Tx, o: MatrixSourceOrder, at: number) {
  if (o.acceptedExecution || o.page || o.activeKey !== o.queryKey) return null;
  if (
    await tx.matrixTikHubRecovery.findUnique({
      where: { organizationId_orderId: { organizationId: o.organizationId, orderId: o.id } },
    })
  )
    return null;
  const attempts = await tx.matrixSourceAttempt.findMany({
    where: { orderId: o.id, state: { not: 'SUPERSEDED' } },
    take: 2,
  });
  if (attempts.length !== 1) return null;
  const previous = attempts[0];
  const reason = reasonFor(previous, at);
  if (!reason) return null;
  const proof = await tx.matrixSourceReceipt.findFirst({
    where: { executionId: previous.executionId, confirmation: { path: ['result'], equals: 'ACK' } },
    select: { evidence: true },
  });
  const evidence = proof?.evidence as Body;
  if (
    !evidence ||
    (reason === 'READ_TIMEOUT'
      ? evidence.error !== 'READ_TIMEOUT' || evidence.outcome !== 'UNKNOWN'
      : evidence.outcome !== 'PAGE' ||
        evidence.hasMore !== true ||
        !Array.isArray(evidence.items) ||
        evidence.items.length !== 0)
  )
    return null;
  return { previous, reason };
}
export async function lookupRetry(
  devices: MatrixDevices,
  limits: SourceLimits,
  actor: DeviceContext,
  id: string,
  started: number,
) {
  const checked = await devices.withDevice(actor, async (tx) => {
    const settings = await policy(tx, actor.organizationId);
    await scope(tx, settings.accountId, actor);
    const { order } = await ownedRequest(tx, actor, id);
    const current = await status(tx, order);
    const retry = current.decision === 'REVIEW' && (await retryable(tx, order, started));
    if (!retry) return { current };
    const account = await tx.matrixSourceAccount.findUniqueOrThrow({
      where: { id: settings.accountId },
    });
    const { previous, reason } = retry;
    const value = {
      id,
      started,
      reason,
      orderId: order.id,
      previousExecutionId: previous.executionId,
      session: generation(actor),
      keyVersion: account.keyVersion,
    };
    return { current, value };
  });
  if (!checked.value) return checked.current;
  const recoveryCheck = randomUUID();
  await limits.saveCheck(recoveryCheck, JSON.stringify(checked.value));
  const { reason, orderId, previousExecutionId } = checked.value;
  return {
    version: 1,
    decision: 'RECOVERY_ELIGIBLE',
    orderId,
    previousExecutionId,
    reason,
    recoveryCheck,
  };
}
export async function authorizeRetry(
  devices: MatrixDevices,
  limits: SourceLimits,
  recovery: MatrixRecovery,
  actor: DeviceContext,
  body: Body,
) {
  message(body, [
    'orderId',
    'previousExecutionId',
    'requestId',
    'reason',
    'recoveryCheck',
    'proof',
  ]);
  const { organizationId, workstationId } = actor;
  const orderId = identifier(body.orderId),
    previousExecutionId = identifier(body.previousExecutionId),
    requestId = identifier(body.requestId);
  const reason = body.reason;
  check(reason === 'READ_TIMEOUT' || reason === 'EMPTY_PAGE');
  const keys = ['ended', 'localMissing', 'pendingMissing', 'cacheMissing', 'chargeUnknown'];
  const proof = body.proof;
  fields(proof, keys);
  check(keys.every((k) => proof[k] === true));
  const value = await limits.readCheck(identifier(body.recoveryCheck));
  const inputHash = digest(body);
  const key = requestKey(actor, requestId);
  const run = (ticket?: Ticket) =>
    devices.withDevice(actor, async (tx, displayNameSnapshot) => {
      const p = await policy(tx, organizationId);
      const account = await lockAccount(tx, p.accountId);
      const mode = await scope(tx, account.id, actor);
      const existing = await tx.matrixSourceRequest.findUnique({
        where: { organizationId_workstationId_requestId: key },
      });
      if (existing) {
        if (existing.orderId !== orderId || existing.inputHash !== inputHash)
          fail(409, 'REQUEST_CONFLICT');
        return status(tx, (await ownedRequest(tx, actor, requestId)).order);
      }
      if (!value) fail(409, 'RECHECK_REQUIRED');
      const c = JSON.parse(value);
      if (
        c.session !== generation(actor) ||
        c.orderId !== orderId ||
        c.previousExecutionId !== previousExecutionId ||
        c.reason !== reason
      )
        fail(409, 'RECHECK_REQUIRED');
      const { order, assignmentId } = await ownedRequest(tx, actor, c.id);
      if (
        order.id !== orderId ||
        order.accountId !== account.id ||
        order.policyVersion !== p.version ||
        order.batchId !== p.batchId
      )
        fail(409, 'POLICY_CHANGED');
      const retry = await retryable(tx, order, c.started);
      if (!retry) return status(tx, order);
      if (
        retry.reason !== reason ||
        retry.previous.executionId !== previousExecutionId ||
        c.keyVersion !== account.keyVersion ||
        Date.now() - c.started > 120000
      )
        fail(409, 'RECHECK_REQUIRED');
      endpointAllowed(mode, order.endpoint, order.params, order.position);
      await strategyAccess(tx, organizationId, order.endpoint, order.params);
      await assertNotHeld(tx, order);
      await checkAccess(tx, organizationId, order, true);
      if (!(await consistentInput(tx, actor, requestId, inputHash, displayNameSnapshot)))
        fail(409, 'REQUEST_CONFLICT');
      if (!ticket) return { account, endpoint: order.endpoint };
      const grant = await admission(tx, account, order.endpoint, ticket, true, {
        workstationId,
        taskId: order.queryKey,
      });
      if (typeof grant === 'string') return { version: 1, decision: 'PAUSED', reason: grant };
      const executionId = await recovery.recordPaired(tx, {
        organizationId,
        workstationId,
        orderId,
        requestId,
        previousExecutionId,
        accountId: account.id,
        timedOutAt: retry.previous.timedOutAt,
      });
      await tx.matrixSourceAttempt.update({
        where: { executionId: previousExecutionId },
        data: { checkedAt: new Date(c.started) },
      });
      await tx.matrixSourceRequest.create({
        data: {
          ...key,
          displayNameSnapshot,
          orderId,
          assignmentId,
          inputHash,
          decision: 'GRANTED',
        },
      });
      await tx.matrixSourceAttempt.create({
        data: {
          ...key,
          displayNameSnapshot,
          ...grant,
          executionId,
          orderId,
          number: retry.previous.number + 1,
          state: 'READY',
          generation: generation(actor),
        },
      });
      return {
        version: 1,
        requestId,
        orderId,
        previousExecutionId,
        executionId,
        keyVersion: account.keyVersion,
        reservedUsdMicros: '0',
        recoveryNumber: 1,
        decision: 'GRANTED',
      };
    });
  const result = await run();
  if ('account' in result && result.account)
    return run(await limits.take(result.account, result.endpoint));
  return result;
}
