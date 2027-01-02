import { Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { alert } from './alerts';
import { lockAccount } from './limits';
import { compatible } from './provider';

const interval = 600000;
const accountScope = { scope: 'account', reason: '402' };
export function balanceWarning(balance: bigint | null) {
  if (balance === null) return 'UNKNOWN';
  if (balance <= 0n) return 'EMPTY';
  if (balance < 3000000n) return 'CRITICAL';
  return balance < 10000000n ? 'LOW' : 'NORMAL';
}
export function microUsd(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(String(value));
  return match ? BigInt(match[1]) * 1000000n + BigInt((match[2] ?? '').padEnd(6, '0')) : null;
}
// The only server-side supplier read is the fixed account information route.
// No caller controls its host. Neither redirects nor SDK retries are permitted.
async function readAccount(key: string) {
  const response = await fetch('https://api.tikhub.io/api/v1/tikhub/user/get_user_info', {
    headers: { authorization: 'Bearer ' + key },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401) return '401' as const;
  if (response.status === 402) return '402' as const;
  if (!response.ok) return null;
  const result = (await response.json()) as { code: number; data?: { balance?: string | number } };
  if (result?.code === 401 || result?.code === 402)
    return result.code === 401 ? ('401' as const) : ('402' as const);
  return result?.code === 200 ? microUsd(result.data?.balance) : null;
}
type Sample = bigint | null | '401' | '402';
@Injectable()
export class SourceMonitor implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private readonly db: PrismaService) {}
  onApplicationBootstrap() {
    const env = process.env;
    const id = env.MATRIX_TIKHUB_BALANCE_ACCOUNT_ID;
    if (
      !id ||
      env.NODE_ENV !== 'production' ||
      env.MATRIX_COLLECTION_PROVIDER !== 'tikhub' ||
      env.MATRIX_API_TLS !== 'true' ||
      env.NOT_SECURED === 'true' ||
      !env.FRONTEND_URL?.startsWith('https://')
    )
      return;
    const run = async () => {
      const key = env.MATRIX_TIKHUB_API_KEY;
      if (!key || !env.MATRIX_TIKHUB_KEY_VERSION) return;
      await this.poll(id, () => readAccount(key), env.MATRIX_TIKHUB_KEY_VERSION);
    };
    const tick = () =>
      void run().catch(() => {
        /* A failed check cannot grant a send or clear a hold. */
      });
    this.timer = setInterval(tick, 15000);
    this.timer.unref();
    tick();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  // Claim a slot in PostgreSQL before releasing the lock for network I/O.
  // Concurrent API replicas and restarts share this clock. A stale reply may
  // never clear a newer 402, including a repeat on the same task and version.
  async poll(accountId: string, read: () => Promise<Sample>, keyVersion?: string) {
    const key = { accountId, ...accountScope };
    const claim = await this.db.$transaction(async (tx) => {
      const a = await lockAccount(tx, accountId);
      const now = new Date();
      if (a.checkedAt && now.getTime() - a.checkedAt.getTime() < interval) return;
      if (
        keyVersion &&
        (a.keyVersion !== keyVersion || !(await compatible(tx, accountId, 'tikhub')))
      )
        return;
      if (
        await tx.matrixSourceAlert.findFirst({
          where: { accountId, scope: 'account', reason: '401', resolvedAt: null },
        })
      )
        return;
      if (
        a.balance === 0n &&
        !(await tx.matrixSourceAlert.findFirst({ where: { ...key, resolvedAt: null } }))
      )
        await alert(tx, accountId, 'account', '402', true);
      const hold = await tx.matrixSourceAlert.findFirst({ where: { ...key, resolvedAt: null } });
      await tx.matrixSourceAccount.update({ where: { id: accountId }, data: { checkedAt: now } });
      return { at: now, version: a.keyVersion, round: hold?.lastCheck };
    });
    if (!claim) return false;
    const sample = await read().catch(() => null);
    const amount = typeof sample === 'bigint' && sample >= 0n ? sample : null;
    return this.db.$transaction(async (tx) => {
      const a = await lockAccount(tx, accountId);
      if (a.keyVersion !== claim.version || a.checkedAt?.getTime() !== claim.at.getTime())
        return false;
      const current = await tx.matrixSourceAlert.findFirst({ where: { ...key, resolvedAt: null } });
      if (current?.lastCheck.getTime() !== claim.round?.getTime()) return false;
      const now = new Date();
      await tx.matrixSourceAccount.update({
        where: { id: accountId },
        data: { balance: amount, ...(amount === null ? {} : { lastSuccess: now }) },
      });
      await tx.matrixSourceAlert.updateMany({
        where: {
          accountId,
          scope: 'account',
          reason: { in: ['WARNING', 'CRITICAL', 'UNKNOWN'] },
          resolvedAt: null,
        },
        data: { resolvedAt: now },
      });
      if (sample === '401') await alert(tx, accountId, 'account', '401', true);
      if (sample === '402' || amount === 0n) await alert(tx, accountId, 'account', '402', true);
      if (amount !== null && amount > 0n && current) {
        await tx.matrixSourceAlert.updateMany({
          where: { ...key, lastCheck: claim.round, resolvedAt: null },
          data: { resolvedAt: now },
        });
        // Spread only parked, never-issued work over the account's rate windows.
        // This is an earliest recheck time, not permission to send. Both admission
        // and dispatch must still revalidate the current device and all holds.
        const batch = Math.max(1, Math.min(100, a.accountRate, a.endpointRate));
        await tx.$executeRaw`WITH pending AS (
          SELECT "taskId", "workstationId", (row_number() OVER (ORDER BY "workstationId", "taskId")-1)/${batch} AS slot
          FROM "MatrixSourceWait" WHERE "accountId"=${accountId} AND scope='account' AND reason='402'
          AND state='RECHECK' AND "resumedAt" IS NULL
        ) UPDATE "MatrixSourceWait" w SET "resumedAt"=${now}::timestamp + pending.slot * interval '1 second'
          FROM pending WHERE w."accountId"=${accountId} AND w.scope='account' AND w.reason='402'
          AND w."workstationId"=pending."workstationId" AND w."taskId"=pending."taskId"`;
      }
      const level = balanceWarning(amount);
      if (level !== 'NORMAL' && level !== 'EMPTY')
        await alert(tx, accountId, 'account', level === 'LOW' ? 'WARNING' : level, false);
      return true;
    });
  }
}
