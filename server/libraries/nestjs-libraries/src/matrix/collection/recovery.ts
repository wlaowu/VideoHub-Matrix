import { stationName } from '../devices';
import { lookupRetry, authorizeRetry } from './paired-retry';
import { checkAccess } from './catalog';
import { Injectable } from '@nestjs/common';
import { MatrixDevices, type DeviceContext } from '../devices';
import { MatrixRecovery, recoveryDay, type RecoveryLedger } from '../recovery';
import { admission, lockAccount, SourceLimits } from './limits';
import {
  check,
  assignedCreator,
  catalog,
  profile,
  digest,
  isDiscovery,
  fail,
  identifier,
  message,
  type Body,
} from './input';
import { policy } from './creators';
import { checkedTimeout, status, consistentInput, requestKey } from './orders';

@Injectable()
export class SourceRecovery {
  constructor(
    private readonly devices: MatrixDevices,
    private readonly recovery: MatrixRecovery,
    private readonly limits: SourceLimits,
  ) {}
  lookup(actor: DeviceContext, id: string, started: number) {
    return lookupRetry(this.devices, this.limits, actor, identifier(id), started);
  }
  async authorize(actor: DeviceContext, body: Body) {
    if (actor.tokenHash)
      return authorizeRetry(this.devices, this.limits, this.recovery, actor, body);
    message(body, ['orderId', 'requestId', 'previousExecutionId', 'reason']);
    check(body.reason === 'READ_TIMEOUT');
    const req = {
      version: 1 as const,
      orderId: identifier(body.orderId),
      requestId: identifier(body.requestId),
      previousExecutionId: identifier(body.previousExecutionId),
      reason: 'READ_TIMEOUT' as const,
    };
    const { organizationId, workstationId } = actor;
    const key = requestKey(actor, req.requestId);
    const inputHash = digest(body);
    const context = await this.devices.withDevice(actor, async (tx) => {
      const settings = await policy(tx, organizationId);
      const order = await tx.matrixSourceOrder.findFirst({
        where: { organizationId, id: req.orderId, accountId: settings.accountId },
      });
      if (!order) fail(403, 'STATION_DENIED');
      if (order.endpoint === catalog && order.batchId !== settings.batchId)
        fail(409, 'POLICY_CHANGED');
      const assignment = isDiscovery(order.endpoint)
        ? null
        : await tx.matrixAssignment.findFirst({
            where: {
              organizationId,
              workstationId,
              releasedAt: null,
              ...assignedCreator(order.params),
            },
          });
      if (!isDiscovery(order.endpoint) && !assignment) fail(409, 'ASSIGNMENT_CHANGED');
      await checkAccess(tx, organizationId, order, !order.page);
      const account = await tx.matrixSourceAccount.findUniqueOrThrow({
        where: { id: order.accountId },
      });
      return { account, endpoint: order.endpoint, assignmentId: assignment?.assignmentId };
    });
    const ticket = await this.limits.take(context.account, context.endpoint);
    let reuse: Awaited<ReturnType<typeof status>>;
    let allocationDay: string;
    const ledger: RecoveryLedger = {
      async loadForUpdate(tx, session, orderId) {
        const a = await lockAccount(tx, context.account.id);
        await tx.$queryRaw`SELECT id FROM "MatrixSourceOrder" WHERE id=${orderId} AND "organizationId"=${organizationId} FOR UPDATE`;
        const settings = await policy(tx, session.organizationId);
        const row = await tx.matrixSourceAttempt.findFirst({
          where: { organizationId, orderId, executionId: req.previousExecutionId, accountId: a.id },
          include: { request: { include: { order: true } } },
        });
        if (!row) return null;
        const order = row.request.order;
        if (order.endpoint === catalog && order.batchId !== settings.batchId)
          fail(409, 'POLICY_CHANGED');
        await checkAccess(tx, organizationId, order, !order.page);
        if (!(await consistentInput(tx, actor, req.requestId, inputHash)))
          fail(409, 'REQUEST_CONFLICT');
        const prev = await tx.matrixSourceRequest.findUnique({
          where: { organizationId_workstationId_requestId: key },
        });
        if (prev && prev.inputHash !== inputHash) fail(409, 'REQUEST_CONFLICT');
        if (order.page) reuse = await status(tx, order);
        // MatrixRecovery increments the daily counter between these callbacks.
        // Abort the whole authorization if the ordinary reservation crosses midnight.
        allocationDay = recoveryDay(new Date());
        const eligible =
          checkedTimeout(row) !== 'REVIEW' &&
          (order.endpoint !== profile || order.batchId === settings.batchId) &&
          order.policyVersion === settings.version &&
          order.accountId === settings.accountId &&
          order.activeKey === order.queryKey &&
          order.endpoint === context.endpoint;
        return {
          organizationId,
          orderId,
          executionId: row.executionId,
          operation: 'TIKHUB_READ',
          scope: isDiscovery(order.endpoint)
            ? { kind: 'discovery' }
            : { kind: 'assigned', ...assignedCreator(order.params) },
          state: order.page ? 'RESULT_AVAILABLE' : eligible ? 'TIMEOUT_UNKNOWN' : 'BLOCKED',
          timedOutAt: row.timedOutAt,
          lookupComplete: !!eligible,
          accountId: a.id,
          keyVersion: a.keyVersion,
          upperUsdMicros: a.upper?.toString() ?? '',
        };
      },
      async reserveExecution(tx, source, executionId) {
        const account = await tx.matrixSourceAccount.findUniqueOrThrow({
          where: { id: source.accountId },
        });
        const reservation = await admission(tx, account, context.endpoint, ticket);
        if (
          typeof reservation === 'string' ||
          reservation.budgetDate !== allocationDay ||
          source.upperUsdMicros !== reservation.upper.toString()
        )
          return false;
        const displayNameSnapshot = await stationName(tx, organizationId, workstationId);
        await tx.matrixSourceRequest.create({
          data: {
            ...key,
            displayNameSnapshot,
            orderId: req.orderId,
            inputHash,
            assignmentId: context.assignmentId,
            decision: 'GRANTED',
          },
        });
        await tx.matrixSourceAttempt.create({
          data: {
            ...key,
            displayNameSnapshot,
            ...reservation,
            executionId,
            orderId: req.orderId,
            generation: digest(actor.sessionId),
            number: 2,
          },
        });
        return true;
      },
    };
    const result = await this.recovery.authorize(actor, req, ledger, context.assignmentId);
    return result.decision === 'REUSE' ? reuse : result;
  }
}
