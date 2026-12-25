import { desc, eq, ne, not, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import { admin, adminSessions } from '../../db/schema/admin.ts';
import { adminEvents } from '../../db/schema/operations.ts';
import { HttpFailure } from '../../http/failure.ts';
import { digest, withVerifiedAdmin } from './admin.ts';
import { beginSetup, clearFactor, confirmSetup, consumeFactor, newRecoveryCodes } from './totp.ts';

const password = z.string().min(1).max(128);
const factor = z.string().trim().min(1).max(64);
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('setup'), password }),
  z.strictObject({ action: z.literal('enable'), password, second_factor: factor }),
  z.strictObject({ action: z.literal('disable'), password, second_factor: factor }),
  z.strictObject({ action: z.literal('regenerate'), password, second_factor: factor }),
]);

export async function readAdminSecurity(db: Db) {
  const [state] = await db
    .select({
      enabled: sql<boolean>`${admin.totpSecret} is not null`,
      remaining: sql<number>`cardinality(${admin.recoveryHashes})`,
    })
    .from(admin)
    .where(eq(admin.id, 1));
  if (!state) throw new HttpFailure(401, 'SESSION_EXPIRED');
  // Include legacy login failures in the anonymous quota. A rejected second
  // factor requires a verified password and remains visible with security actions.
  const anonymous = sql`(${adminEvents.action} = 'login' and ${adminEvents.result} = 'failure')`;
  const latest = (filter: SQL, limit: number) =>
    db
      .select({
        id: adminEvents.id,
        action: adminEvents.action,
        result: adminEvents.result,
        createdAt: adminEvents.createdAt,
      })
      .from(adminEvents)
      .where(filter)
      .orderBy(desc(adminEvents.createdAt), desc(adminEvents.id))
      .limit(limit);
  const recent = latest(not(anonymous), 50).unionAll(latest(anonymous, 10)).as('recent');
  const events = await db
    .select()
    .from(recent)
    .orderBy(desc(recent.createdAt), desc(recent.id))
    .limit(50);
  return { ...state, events };
}

type SecurityResult = { setupKey: string } | { enabled: boolean; recoveryCodes?: string[] };

let verifying = 0;
export async function adminSecurity(db: Db, csrfSecret: Buffer, token: string, input: unknown) {
  const data = command.parse(input);
  if (verifying >= 4) throw new HttpFailure(429, 'LOGIN_LIMIT', 1, '验证繁忙，请稍后重试。');
  verifying++;
  try {
    const result = await withVerifiedAdmin<SecurityResult>(
      db,
      data.password,
      token,
      async (tx, current) => {
        const enabling = data.action === 'setup' || data.action === 'enable';
        if (enabling === Boolean(current.totpSecret))
          throw new HttpFailure(
            409,
            'SECURITY_CHANGED',
            undefined,
            '验证设置已变化，请刷新后重试。',
          );
        if (data.action === 'setup') {
          const { pending, setupKey } = beginSetup(csrfSecret, token);
          await tx.update(admin).set(pending).where(eq(admin.id, 1));
          return { setupKey };
        }
        const patch =
          data.action === 'enable'
            ? confirmSetup(current, csrfSecret, token, data.second_factor)
            : consumeFactor(current, data.second_factor, csrfSecret);
        if (!patch) return null;
        const recovery = data.action === 'disable' ? null : newRecoveryCodes();
        await tx
          .update(admin)
          .set({
            ...(recovery ? { ...patch, recoveryHashes: recovery.recoveryHashes } : clearFactor),
            generation: sql`${admin.generation} + 1`,
          })
          .where(eq(admin.id, 1));
        await tx.delete(adminSessions).where(ne(adminSessions.digest, digest(token)));
        return recovery ? { enabled: true, recoveryCodes: recovery.codes } : { enabled: false };
      },
    );
    if (!result)
      throw new HttpFailure(
        403,
        'SECURITY_REJECTED',
        undefined,
        '验证失败，请检查密码并使用新的动态码或未使用的恢复码。',
      );
    return result;
  } finally {
    verifying--;
  }
}
