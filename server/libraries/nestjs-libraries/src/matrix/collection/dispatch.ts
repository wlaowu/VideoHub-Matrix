import { strategyAccess, isBoard, matrixDay } from './strategy';
import { takeFormatProbe } from './alerts';
import { unsent } from './ready';
import { Injectable } from '@nestjs/common';
import { MatrixDevices } from '../devices';
import { checkAccess, assertNotHeld } from './catalog';
import { policy } from './creators';
import { type Body, fail, identifier, message } from './input';
import { budget, lockAccount, SourceLimits, SourceRateLimited, type Ticket } from './limits';
import { ownedRequest } from './orders';
import { endpointAllowed, generation, runtime, scope, type Station } from './provider';

@Injectable()
export class MatrixDispatch {
  constructor(private readonly devices: MatrixDevices, private readonly limits: SourceLimits) {}
  async consume(actor: Station, body: Body) {
    message(body, ['requestId', 'orderId', 'executionId', 'keyVersion', 'provider']);
    const provider = runtime(actor);
    if (!provider || body.provider !== provider) fail(409, 'POLICY_CHANGED');
    const requestId = identifier(body.requestId),
      orderId = identifier(body.orderId),
      executionId = identifier(body.executionId),
      keyVersion = identifier(body.keyVersion);
    const { organizationId, workstationId } = actor;
    const check = (ticket?: Ticket) =>
      this.devices.withDevice(actor, async (tx) => {
        const settings = await policy(tx, organizationId);
        const account = await lockAccount(tx, settings.accountId);
        await scope(tx, account.id, actor);
        const { order, decision } = await ownedRequest(tx, actor, requestId);
        if (
          order.id !== orderId ||
          decision !== 'GRANTED' ||
          order.acceptedExecution ||
          order.page ||
          order.activeKey !== order.queryKey
        )
          fail(409, 'DISPATCH_DENIED');
        if (
          (isBoard(order.endpoint, order.params) && matrixDay(order.createdAt) !== matrixDay()) ||
          order.accountId !== account.id ||
          order.policyVersion !== settings.version ||
          order.batchId !== settings.batchId ||
          account.keyVersion !== keyVersion
        )
          fail(409, 'POLICY_CHANGED');
        if (provider === 'tikhub') {
          // Never issue one process credential for a different billed account.
          const id = process.env.MATRIX_TIKHUB_BALANCE_ACCOUNT_ID;
          const version = process.env.MATRIX_TIKHUB_KEY_VERSION;
          if (
            (id && id !== account.id) ||
            (version && version !== account.keyVersion) ||
            (!id &&
              (await tx.matrixSourcePolicy.findFirst({
                where: { accountId: { not: account.id } },
                select: { organizationId: true },
              })))
          )
            fail(409, 'POLICY_CHANGED');
        }
        endpointAllowed(provider, order.endpoint, order.params, order.position);
        await strategyAccess(tx, organizationId, order.endpoint, order.params);
        await assertNotHeld(tx, order);
        const retry = await tx.matrixTikHubRecovery.findUnique({ where: { executionId } });
        if (retry) {
          const prev = await tx.matrixSourceAttempt.findUniqueOrThrow({
            where: { executionId: retry.previousExecutionId },
          });
          if (
            prev.actual !== null ||
            prev.chargedAt ||
            prev.chargeEvidence ||
            !['TIMEOUT_UNKNOWN', 'EMPTY_PAGE'].includes(prev.state) ||
            !prev.checkedAt
          )
            fail(409, 'DISPATCH_DENIED');
        }
        await checkAccess(tx, organizationId, order, true);
        const where = {
          executionId,
          requestId,
          orderId,
          organizationId,
          workstationId,
          accountId: account.id,
          keyVersion,
          generation: generation(actor),
          ...unsent,
        };
        if (!(await tx.matrixSourceAttempt.findFirst({ where, select: { executionId: true } })))
          fail(409, 'DISPATCH_DENIED');
        if (typeof (await budget(tx, account, order.endpoint, true)) === 'string')
          fail(403, 'DISPATCH_DENIED');
        if (!ticket) return { account, endpoint: order.endpoint };
        if (
          ticket.accountId !== account.id ||
          ticket.endpoint !== order.endpoint ||
          ticket.status === 503 ||
          Date.now() - ticket.issued > 1500
        )
          fail(503, 'LIMIT_UNAVAILABLE');
        if (ticket.status === 429) throw new SourceRateLimited(null, ticket.scope);
        // Commit the send boundary before disclosing a credential. A lost reply
        // must be reconciled through the request, never a second dispatch.
        // The old schema requires a numeric price. Mark priced executions explicitly
        // so a missing price is never interpreted as a verified zero.
        await takeFormatProbe(tx, account.id, order.endpoint, executionId);
        const priced = account.price !== null && account.price >= BigInt(0);
        const data = {
          state: 'IN_FLIGHT',
          price: priced ? account.price : BigInt(0),
          generation: generation(actor) + (priced ? ':priced' : ':unpriced'),
        };
        if ((await tx.matrixSourceAttempt.updateMany({ where, data })).count !== 1)
          fail(409, 'DISPATCH_DENIED');
        return null;
      });
    const plan = await check();
    await check(await this.limits.take(plan.account, plan.endpoint, true));
    return { version: 1, requestId, orderId, executionId, keyVersion, provider };
  }
}
