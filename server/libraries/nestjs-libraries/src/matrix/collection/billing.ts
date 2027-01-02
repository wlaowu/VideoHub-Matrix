import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { check, digest, identifier, fail } from './input';
import { conflict } from './orders';
import { alert } from './alerts';
import { budget, lockAccount } from './limits';

// Trusted local evidence only. These methods are intentionally absent from HTTP.
@Injectable()
export class SourceBilling {
  constructor(private readonly db: PrismaService) {}
  verifyMissing(
    organizationId: string,
    executionId: string,
    proof: { localMissing: boolean; cacheMissing: boolean; chargeUnknown: boolean },
  ) {
    check(
      proof.localMissing === true && proof.cacheMissing === true && proof.chargeUnknown === true,
    );
    return this.db.$transaction(async (tx) => {
      const row = await tx.matrixSourceAttempt.findFirstOrThrow({
        where: { organizationId, executionId },
      });
      await lockAccount(tx, row.accountId);
      return tx.matrixSourceAttempt.updateMany({
        where: {
          organizationId,
          executionId,
          state: 'TIMEOUT_UNKNOWN',
          actual: null,
          pageHash: null,
          request: { order: { acceptedExecution: null } },
        },
        data: { checkedAt: new Date() },
      });
    });
  }
  charge(accountId: string, executionId: string, evidence: string, amount: bigint) {
    identifier(evidence);
    check(typeof amount === 'bigint' && amount >= BigInt(0));
    return this.db.$transaction(async (tx) => {
      await lockAccount(tx, accountId);
      const row = await tx.matrixSourceAttempt.findFirstOrThrow({
        where: { accountId, executionId },
      });
      const used = await tx.matrixSourceAttempt.findFirst({
        where: { accountId, chargeEvidence: evidence },
      });
      if (row.actual === amount && row.chargeEvidence === evidence) return { code: 'RECORDED' };
      if (row.actual !== null || used)
        return conflict(
          tx,
          row.organizationId,
          executionId,
          'CHARGE_CONFLICT',
          digest([evidence, String(amount)]),
        );
      await tx.matrixSourceAttempt.update({
        where: { executionId },
        data: {
          actual: amount,
          chargeEvidence: evidence,
          chargedAt: new Date(),
          reserved: BigInt(0),
          occupied: amount,
        },
      });
      if (amount > row.upper) await alert(tx, accountId, 'account', 'PRICE_EXCEEDED', true);
      if (
        !(await tx.matrixSourceAttempt.count({
          where: { orderId: row.orderId, pageHash: null, actual: null },
        }))
      ) {
        await tx.matrixSourceOrder.updateMany({
          where: { id: row.orderId, acceptedExecution: { not: null } },
          data: { activeKey: null },
        });
      }
      return { code: 'RECORDED' };
    });
  }

  latestBill(accountId: string, start: Date, end: Date) {
    return this.db.matrixSourceBill.findFirst({
      where: { accountId, start, end },
      orderBy: { revision: 'desc' },
    });
  }

  statement(bill: {
    accountId: string;
    start: Date;
    end: Date;
    revision: number;
    total: bigint;
    currency: string;
    basis: string;
  }) {
    const { accountId, start, end, revision, total, currency, basis } = bill;
    check(
      start < end &&
        Number.isSafeInteger(revision) &&
        revision > 0 &&
        typeof total === 'bigint' &&
        total >= BigInt(0),
    );
    return this.db.$transaction(async (tx) => {
      await lockAccount(tx, accountId);
      const prior = await tx.matrixSourceBill.findUnique({
        where: { accountId_start_end_revision: { accountId, start, end, revision } },
      });
      if (prior) {
        check(prior.currency === currency && prior.basis === basis && prior.total === total);
        return prior;
      }
      const where = { accountId, createdAt: { gte: start, lt: end } };
      const rows = await tx.matrixSourceAttempt.findMany({
        where,
        select: { actual: true, estimate: true, upper: true },
      });
      const complete =
        currency === 'USD' &&
        basis === 'TIKHUB' &&
        rows.length > 0 &&
        rows.every((r) => r.actual !== null || r.estimate !== null);
      const comparable = complete
        ? rows.reduce((sum, r) => sum + (r.actual ?? r.estimate), BigInt(0))
        : null;
      const bound = rows.reduce((sum, r) => sum + (r.actual ?? r.upper), BigInt(0));
      const newer = await tx.matrixSourceBill.findFirst({
        where: { accountId, start, end, revision: { gt: revision } },
      });
      if (!newer && complete && total > bound)
        await alert(tx, accountId, 'account', 'BILL_EXCEEDED', true);
      return tx.matrixSourceBill.create({
        data: {
          accountId,
          start,
          end,
          revision,
          total,
          currency,
          basis,
          comparable,
          difference: complete ? total - comparable : null,
        },
      });
    });
  }

  balance(accountId: string, amount: bigint | null) {
    check(amount === null || (typeof amount === 'bigint' && amount >= BigInt(0)));
    return this.db.$transaction(async (tx) => {
      const a = await lockAccount(tx, accountId);
      const now = new Date();
      // Legacy unversioned input is restricted to the historical adapter.
      if (
        await tx.matrixSourceAttempt.findFirst({
          where: { accountId, generation: { startsWith: 'v7:' } },
        })
      )
        fail(409, 'RECHECK_REQUIRED');
      const known = amount !== null;
      const level = !known
        ? 'UNKNOWN'
        : amount < BigInt(3000000)
        ? 'CRITICAL'
        : amount < BigInt(10000000)
        ? 'WARNING'
        : 'OK';
      const row = await tx.matrixSourceAccount.update({
        where: { id: accountId },
        data: { balance: amount, checkedAt: now, ...(known ? { lastSuccess: now } : {}) },
      });
      await tx.matrixSourceAlert.updateMany({
        where: {
          accountId,
          scope: 'account',
          resolvedAt: null,
          reason: {
            in: [
              'UNKNOWN',
              'CRITICAL',
              'WARNING',
              ...(known && a.upper && amount >= a.upper ? ['402'] : []),
            ],
          },
        },
        data: { resolvedAt: now },
      });
      if (level !== 'OK') await alert(tx, accountId, 'account', level, !known);
      return { level, lastSuccess: row.lastSuccess, nextCheck: new Date(now.getTime() + 600000) };
    });
  }

  // Internal confirmation only. Bind both incident and key version, independently
  // of pauses and other scopes. Resolving an incident does not dispatch a task.
  resolveHold(
    accountId: string,
    scope: string,
    reason: string,
    round: Date,
    keyVersion: string,
    nextVersion?: string,
  ) {
    check(round instanceof Date && Number.isFinite(round.getTime()));
    identifier(scope);
    identifier(keyVersion);
    check(['401', '403', '429'].includes(reason));
    return this.db.$transaction(async (tx) => {
      const a = await lockAccount(tx, accountId);
      if (a.keyVersion !== keyVersion) return false;
      if (reason === '401') check(scope === 'account' && identifier(nextVersion) !== keyVersion);
      const result = await tx.matrixSourceAlert.updateMany({
        where: {
          accountId,
          scope,
          reason,
          resolvedAt: null,
          lastCheck: round,
          ...(reason === '429' ? { OR: [{ until: null }, { until: { lte: new Date() } }] } : {}),
        },
        data: { resolvedAt: new Date() },
      });
      if (!result.count) return false;
      if (reason === '401')
        await tx.matrixSourceAccount.update({
          where: { id: accountId },
          data: { keyVersion: nextVersion },
        });
      return true;
    });
  }
  restore(accountId: string, scope: string, reason: string, verifiedVersion: string) {
    identifier(verifiedVersion);
    check(['401', '403', '429'].includes(reason));
    return this.db.$transaction(async (tx) => {
      const account = await lockAccount(tx, accountId);
      if (
        await tx.matrixSourceAttempt.findFirst({
          where: { accountId, generation: { startsWith: 'v7:' } },
        })
      )
        return false;
      if (reason === '401') {
        check(verifiedVersion !== account.keyVersion && scope === 'account');
        await tx.matrixSourceAccount.update({
          where: { id: accountId },
          data: { keyVersion: verifiedVersion },
        });
      }
      await tx.matrixSourceAlert.update({
        where: { accountId_scope_reason: { accountId, scope, reason } },
        data: { resolvedAt: new Date() },
      });
    });
  }

  async affected(
    accountId: string,
    reason: string,
    tasks: {
      workstationId: string;
      taskId: string;
      state?: 'WAITING' | 'MANUAL' | 'REVIEW' | 'UNSETTLED';
    }[],
  ) {
    return this.db.matrixSourceWait.createMany({
      data: tasks.map(({ workstationId, taskId, state }) => ({
        state,
        accountId,
        scope: 'account',
        reason,
        workstationId,
        taskId,
      })),
      skipDuplicates: true,
    });
  }
  // Resume means eligible for a new online check. Never issue a send permit here.
  resumeBatch(accountId: string, reason: string, size: number) {
    check(Number.isSafeInteger(size) && size > 0 && size <= 100);
    return this.db.$transaction(async (tx) => {
      const account = await lockAccount(tx, accountId);
      const key = { accountId, scope: 'account', reason };
      const cause = await tx.matrixSourceAlert.findUnique({
        where: { accountId_scope_reason: key },
      });
      if (!cause?.resolvedAt || typeof (await budget(tx, account, 'account')) === 'string')
        return [];
      const where = { ...key, state: 'WAITING', resumedAt: null };
      const ready = await tx.matrixSourceWait.findMany({
        where,
        take: size,
        orderBy: [{ workstationId: 'asc' }, { taskId: 'asc' }],
        select: { workstationId: true, taskId: true },
      });
      if (ready.length)
        await tx.matrixSourceWait.updateMany({
          where: { ...where, OR: ready },
          data: { resumedAt: new Date() },
        });
      return ready;
    });
  }

  async counts(accountId: string, reason: string) {
    const grouped = await this.db.matrixSourceWait.groupBy({
      by: ['workstationId'],
      where: { accountId, scope: 'account', reason, resumedAt: null },
      _count: { _all: true },
    });
    return {
      workstations: grouped.length,
      tasks: grouped.reduce((sum, g) => sum + g._count._all, 0),
    };
  }
}
