import { HttpException, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import type { MatrixSourceAccount as Account } from '@prisma/client';
import { recoveryDay } from '../recovery';
import { getApiConfig } from '../config';
import { alert } from './alerts';
import { fail, type Tx } from './input';

export async function lockAccount(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "MatrixSourceAccount" WHERE id=${id} FOR UPDATE`;
  return tx.matrixSourceAccount.findUniqueOrThrow({ where: { id } });
}

// Both Redis and the committed-attempt check use one-second windows.
// A provider deadline may be longer. An indefinite hold stays blocked even
// when the minimum interval before the next eligibility check has elapsed.
export class SourceRateLimited extends HttpException {
  readonly retryAfterSeconds: number;
  constructor(until?: Date | null, readonly scope: 'account' | 'endpoint' = 'account') {
    super({ version: 1, code: 'RATE_LIMITED' }, 429);
    this.retryAfterSeconds = until
      ? Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000))
      : 1;
  }
}

// Rate admission is provisional and outside the database transaction. A lost
// permit can only slow new work. PostgreSQL rechecks committed attempts too.
const buckets = `
local now = redis.call('TIME')
local window = now[1]
for i=1,2 do
  if tonumber(redis.call('GET', KEYS[i]..window) or 0) >= tonumber(ARGV[i]) then return -i end
end
for i=1,2 do
  redis.call('INCR', KEYS[i]..window)
  redis.call('EXPIRE', KEYS[i]..window,2)
end
return 1`;
export type Ticket = {
  accountId: string;
  endpoint: string;
  status: number;
  issued: number;
  scope?: 'account' | 'endpoint';
};
@Injectable()
export class SourceLimits implements OnModuleDestroy {
  private redis?: Redis;
  private connection() {
    if (!this.redis || this.redis.status === 'end') {
      this.redis = new Redis(getApiConfig().redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
        connectTimeout: 800,
        commandTimeout: 900,
      });
      this.redis.on('error', () => {
        /* No connection details in logs. */
      });
    }
    return this.redis;
  }
  async saveCheck(id: string, value: string) {
    try {
      await this.connection().set('matrix:recheck:' + id, value, 'EX', 120);
    } catch {
      fail(503, 'AUTH_UNAVAILABLE');
    }
  }
  async readCheck(id: string) {
    try {
      return await this.connection().get('matrix:recheck:' + id);
    } catch {
      fail(503, 'AUTH_UNAVAILABLE');
    }
  }
  async take(account: Account, endpoint: string, dispatch = false): Promise<Ticket> {
    const prefix = 'matrix:collection:{' + account.id + '}:' + (dispatch ? 'dispatch:' : '');
    const ticket: Ticket = { accountId: account.id, endpoint, status: 503, issued: Date.now() };
    try {
      const redis = this.connection();
      const ok = await redis.eval(
        buckets,
        2,
        prefix,
        prefix + endpoint + ':',
        account.accountRate,
        account.endpointRate,
      );
      ticket.status = ok === 1 ? 200 : 429;
      if (ok === -2) ticket.scope = 'endpoint';
    } catch {
      ticket.status = 503;
    }
    return ticket;
  }
  onModuleDestroy() {
    this.redis?.disconnect();
  }
}

// No ticket, credential or spending guarantee. Admission still runs under the account lock.
export const liveSnapshot = (tx: Tx, accountId: string) => recoverySnapshot(tx, accountId, true);
export async function recoverySnapshot(tx: Tx, accountId: string, live = false) {
  const a = await tx.matrixSourceAccount.findUniqueOrThrow({ where: { id: accountId } });
  const holds = await tx.matrixSourceAlert.findMany({
    where: {
      accountId,
      ...(live ? { reason: { notIn: ['UNKNOWN', 'WARNING', 'CRITICAL', 'PRICE_EXCEEDED'] } } : {}),
      blocking: true,
      resolvedAt: null,
      OR: [{ until: null }, { until: { gt: new Date() } }],
    },
    select: { scope: true, reason: true, until: true },
    orderBy: [{ scope: 'asc' }, { reason: 'asc' }],
  });
  const funds = live ? availability(a) : await budget(tx, a);
  if (typeof funds === 'string') holds.push({ scope: 'account', reason: funds, until: null });
  return { version: 1, keyVersion: a.keyVersion, holds };
}

function availability(a: Account) {
  if (a.paused || !a.keyVersion || a.accountRate <= 0 || a.endpointRate <= 0) return 'POLICY';
  if (a.balance !== null && a.balance <= BigInt(0)) return 'BALANCE';
  return null;
}
export async function budget(tx: Tx, a: Account, endpoint?: string, live = false) {
  const now = new Date();
  const budgetDate = recoveryDay(now),
    budgetMonth = budgetDate.slice(0, 7);
  if (live) {
    const blocked = availability(a);
    if (blocked) return blocked;
  } else if (
    a.paused ||
    !a.keyVersion ||
    !a.upper ||
    a.upper < BigInt(0) ||
    a.price === null ||
    a.price < BigInt(0) ||
    a.price > a.upper
  )
    return 'POLICY';
  if (endpoint !== undefined) {
    const holds = await tx.matrixSourceAlert.findMany({
      where: {
        accountId: a.id,
        ...(live
          ? { reason: { notIn: ['UNKNOWN', 'WARNING', 'CRITICAL', 'PRICE_EXCEEDED'] } }
          : {}),
        scope: { in: ['account', endpoint] },
        blocking: true,
        resolvedAt: null,
        OR: [{ until: null }, { until: { gt: now } }],
      },
      orderBy: [{ until: { sort: 'desc', nulls: 'first' } }, { scope: 'asc' }, { reason: 'asc' }],
      select: { scope: true, reason: true, until: true },
    });
    // The workstation persists the returned scope. A catalog-only deadline
    // must never suppress a search request. An account hold is checked again
    // independently on every other endpoint.
    const hold = holds[0];
    if (hold && (hold.reason === '429' || hold.reason === 'CATALOG_FORMAT'))
      throw new SourceRateLimited(hold.until, hold.scope === 'account' ? 'account' : 'endpoint');
    if (hold) return hold.reason;
  }
  if (live) return { budgetDate, budgetMonth, now };
  if (a.balance === null || a.balance < a.upper) return 'BALANCE';
  const sum = async (
    where: { budgetDate: string } | { budgetMonth: string } | { createdAt: { gte: Date } },
  ) =>
    (
      await tx.matrixSourceAttempt.aggregate({
        where: { accountId: a.id, ...where },
        _sum: { occupied: true },
      })
    )._sum.occupied ?? BigInt(0);
  // A provider balance is a snapshot, not a reusable allowance for every worker.
  const sinceCheck = await sum({ createdAt: { gte: a.lastSuccess ?? new Date(0) } });
  if (sinceCheck + a.upper > a.balance) return 'BALANCE';
  if (a.daily !== null && (await sum({ budgetDate })) + a.upper > a.daily) return 'DAILY';
  if (a.monthly !== null && (await sum({ budgetMonth })) + a.upper > a.monthly) return 'MONTHLY';
  return { budgetDate, budgetMonth, now };
}

export async function admission(
  tx: Tx,
  a: Account,
  endpoint: string,
  ticket: Ticket,
  live = false,
  task?: { workstationId: string; taskId: string },
) {
  if (ticket.accountId !== a.id || ticket.endpoint !== endpoint) fail(409, 'POLICY_CHANGED');
  const funds = await budget(tx, a, endpoint, live);
  if (live && task) {
    const key = { ...task, accountId: a.id, scope: 'account', reason: '402' };
    const where = { accountId_scope_reason_workstationId_taskId: key };
    if (funds === '402' || funds === 'BALANCE') {
      if (
        funds === 'BALANCE' &&
        !(await tx.matrixSourceAlert.findFirst({
          where: { accountId: a.id, scope: 'account', reason: '402', resolvedAt: null },
        }))
      )
        await alert(tx, a.id, 'account', '402', true);
      await tx.matrixSourceWait.upsert({
        where,
        create: { ...key, state: 'RECHECK' },
        update: { resumedAt: null, state: 'RECHECK' },
      });
    } else if (typeof funds !== 'string') {
      const pending = await tx.matrixSourceWait.findUnique({ where });
      if (pending?.state === 'RECHECK' && (!pending.resumedAt || pending.resumedAt > funds.now))
        return 'BALANCE';
    }
  }
  if (typeof funds === 'string') return funds;
  const { now, budgetDate, budgetMonth } = funds;
  if (ticket.status === 503 || Date.now() - ticket.issued > 1500) fail(503, 'LIMIT_UNAVAILABLE');
  if (ticket.status === 429) throw new SourceRateLimited(null, ticket.scope);
  const recent = { accountId: a.id, createdAt: { gt: new Date(now.getTime() - 1000) } };
  if ((await tx.matrixSourceAttempt.count({ where: recent })) >= a.accountRate)
    throw new SourceRateLimited();
  if (
    (await tx.matrixSourceAttempt.count({
      where: { ...recent, request: { order: { endpoint } } },
    })) >= a.endpointRate
  )
    throw new SourceRateLimited(null, 'endpoint');
  return {
    budgetDate,
    budgetMonth,
    accountId: a.id,
    keyVersion: a.keyVersion,
    upper: live ? BigInt(0) : a.upper,
    price: live ? BigInt(0) : a.price,
    reserved: live ? BigInt(0) : a.upper,
    occupied: live ? BigInt(0) : a.upper,
    createdAt: now,
  };
}
