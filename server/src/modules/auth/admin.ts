import { randomBytes, createHash, createHmac } from 'node:crypto';
import { eq, and, gt, sql } from 'drizzle-orm';
import type { Db, Tx } from '../../db/client.ts';
import { admin, adminSessions } from '../../db/schema/admin.ts';
import { derivePassword, verifyPassword } from '../../infra/crypto.ts';
import { HttpFailure } from '../../http/failure.ts';
import { clearFactor, clearPending, consumeFactor } from './totp.ts';

const clearFailures = { securityFailures: 0, securityRetryAt: null };

export async function bootstrapAdmin(db: Db, password: string, { reset = false } = {}) {
  const credential = await derivePassword(password);
  await db.transaction(async (tx) => {
    if (!reset) {
      const created = await tx
        .insert(admin)
        .values(credential)
        .onConflictDoNothing()
        .returning({ id: admin.id });
      if (!created.length) throw new Error('ADMIN_ALREADY_EXISTS');
      return;
    }
    const updated = await tx
      .update(admin)
      .set({
        ...credential,
        ...clearFactor,
        ...clearFailures,
        generation: sql`${admin.generation}+1`,
      })
      .where(eq(admin.id, 1))
      .returning({ id: admin.id });
    if (!updated.length) throw new Error('ADMIN_MISSING');
    await tx.delete(adminSessions);
  });
}
export const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export const csrfFor = (secret: Buffer, token: string) =>
  createHmac('sha256', secret)
    .update('admin-csrf:' + token)
    .digest('hex');
type Admin = typeof admin.$inferSelect;

function checkLimit(row: Admin) {
  const remaining = (row.securityRetryAt?.getTime() ?? 0) - Date.now();
  if (row.securityFailures >= 5 && remaining > 0)
    throw new HttpFailure(
      429,
      'LOGIN_LIMIT',
      Math.ceil(remaining / 1000),
      '验证尝试过多，请稍后重试。',
    );
}

// Hash outside the transaction. Serialize factor consumption with session issuance,
// credential changes and CLI resets. Returning null commits a failed attempt.
export async function withVerifiedAdmin<T>(
  db: Db,
  password: string,
  token: string | undefined,
  work: (tx: Tx, current: Admin) => Promise<T | null>,
) {
  const [snapshot] = await db.select().from(admin).where(eq(admin.id, 1));
  if (!snapshot) return null;
  checkLimit(snapshot);
  const valid = await verifyPassword(password, snapshot);
  // The HTTP login route already throttles password guesses by IP.
  if (!valid && token === undefined) return null;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(admin)
      .where(and(eq(admin.id, 1), eq(admin.generation, snapshot.generation)))
      .for('update');
    if (!current) return null;
    if (token !== undefined) {
      const [grant] = await tx
        .select({ id: adminSessions.adminId })
        .from(adminSessions)
        .where(
          and(
            eq(adminSessions.digest, digest(token)),
            gt(adminSessions.expires, sql`clock_timestamp()`),
          ),
        )
        .for('update');
      if (!grant) return null;
    }
    checkLimit(current);
    const result = valid ? await work(tx, current) : null;
    if (result === null) {
      const failures =
        current.securityRetryAt && current.securityRetryAt.getTime() > Date.now()
          ? current.securityFailures
          : 0;
      await tx
        .update(admin)
        .set({
          securityFailures: failures + 1,
          securityRetryAt: new Date(Date.now() + 60_000),
        })
        .where(eq(admin.id, 1));
    } else if (current.securityFailures) {
      await tx.update(admin).set(clearFailures).where(eq(admin.id, 1));
    }
    return result;
  });
}

// Process-wide rolling windows. Anonymous traffic cannot spend the factor budget.
function failureBudget(action: string, limit: number) {
  let writes: number[] = [];
  let suppressed = 0;
  return () => {
    const now = performance.now();
    writes = writes.filter((time) => time > now - 60_000);
    if (writes.length < limit) {
      writes.push(now);
      return true;
    }
    if (++suppressed === 1) {
      setTimeout(() => {
        console.warn(
          JSON.stringify({ level: 'warn', event: 'LOGIN_AUDIT_SUPPRESSED', action, suppressed }),
        );
        suppressed = 0;
      }, 60_000).unref();
    }
    return false;
  };
}
const failureBudgets = {
  login: failureBudget('login', 10),
  login_2fa: failureBudget('login_2fa', 5),
};

export async function login(
  db: Db,
  password: string,
  secondFactor?: string,
  secret?: Buffer,
  audit?: (action: keyof typeof failureBudgets) => void,
) {
  let factorRejected = false;
  const result = await withVerifiedAdmin(db, password, undefined, async (tx, current) => {
    const patch = consumeFactor(current, secondFactor, secret, true);
    if (!patch) {
      factorRejected = true;
      return null;
    }
    if (current.totpSecret) await tx.update(admin).set(patch).where(eq(admin.id, 1));
    const token = randomBytes(32).toString('hex');
    await tx
      .insert(adminSessions)
      .values({ digest: digest(token), adminId: 1, expires: sql`now()+interval '8 hours'` });
    return token;
  });
  const action = factorRejected ? 'login_2fa' : 'login';
  if (audit && (result || failureBudgets[action]())) audit(action);
  return result;
}
export async function session(db: Db, token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  return (
    (
      await db
        .select({ id: adminSessions.adminId })
        .from(adminSessions)
        .where(and(eq(adminSessions.digest, digest(token)), gt(adminSessions.expires, sql`now()`)))
    ).length === 1
  );
}
export async function changePassword(
  db: Db,
  token: string,
  currentPassword: string,
  newPassword: string,
  secondFactor?: string,
  secret?: Buffer,
) {
  const credential = await derivePassword(newPassword);
  const changed = await withVerifiedAdmin(db, currentPassword, token, async (tx, current) => {
    const patch = consumeFactor(current, secondFactor, secret);
    if (!patch) return null;
    await tx
      .update(admin)
      .set({ ...credential, ...patch, ...clearPending, generation: sql`${admin.generation}+1` })
      .where(eq(admin.id, 1));
    await tx.delete(adminSessions);
    return true;
  });
  return changed === true;
}
export async function logout(db: Db, token: string) {
  await db.delete(adminSessions).where(eq(adminSessions.digest, digest(token)));
}
