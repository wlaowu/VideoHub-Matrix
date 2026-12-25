import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../../db/client.ts';
import {
  accountCodes,
  accountLimits,
  accountPasswords,
  accountSessions,
  closureRequests,
  memberOperations,
  members,
} from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { passwordHash } from '../../infra/crypto.ts';
import { sendVerification } from '../settings/mail-settings.ts';
import { emailAddress } from '../youtube/mail-code-address.ts';
import type { ActiveAccount } from './access.ts';
import { withMemberHashSlot } from './hash-slot.ts';
import { accountLimit } from './limits.ts';
import { issueAccountSession } from './session.ts';

export { issueAccountSession } from './session.ts';

type AuthContext = Parameters<typeof sendVerification>[0];
type Purpose = (typeof accountCodes.$inferSelect)['purpose'];
type Credential = Pick<typeof accountPasswords.$inferSelect, 'hash' | 'salt'>;
const dummyCredential = { salt: randomBytes(16), hash: randomBytes(32) };
const purpose = z.enum(['register', 'reset']);
const passwordInput = z.string().refine((p) => p.isWellFormed() && Buffer.byteLength(p) <= 256);
const newPassword = passwordInput.refine((p) => [...p].length >= 8 && !/\p{Cc}/u.test(p));
const codeInput = z.string();
const loginInput = z.strictObject({
  email: emailAddress,
  password: passwordInput,
  device: z.string().optional(),
});
const resetInput = z.strictObject({ email: emailAddress, password: newPassword, code: codeInput });
const registerInput = resetInput.extend({ device: z.string().optional() });
const sendInput = z.strictObject({ email: emailAddress, purpose: purpose.default('register') });
const changeInput = z.strictObject({ current: passwordInput, next: newPassword });

const invalidCode = () => new HttpFailure(400, 'INVALID_CODE', undefined, '验证码无效或已过期。');
const invalidLogin = () => new HttpFailure(401, 'INVALID_LOGIN', undefined, '邮箱或密码不正确。');
const incorrectPassword = () =>
  new HttpFailure(403, 'INVALID_PASSWORD', undefined, '当前密码不正确。');
const mailUnconfirmed = () =>
  new HttpFailure(503, 'MAIL_UNCONFIRMED', undefined, '验证码发送未确认，请稍后重试。');

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  if (field === 'email') throw new HttpFailure(400, 'INVALID_EMAIL', undefined, '邮箱格式无效。');
  if (field === 'code') throw invalidCode();
  if (field === 'password' || field === 'current' || field === 'next')
    throw new HttpFailure(
      400,
      'INVALID_PASSWORD',
      undefined,
      '请输入有效密码。新密码至少八个字符，最多二百五十六字节，且不能含控制字符。',
    );
  throw new HttpFailure(400, 'INPUT_INVALID', undefined, '账户请求参数无效。');
}

function codeProof(secret: Buffer, purpose: Purpose, email: string, code: string) {
  return createHmac('sha256', secret)
    .update(`account-code-v1\0${purpose}\0${email}\0${code}`)
    .digest('hex');
}

async function requestCode(ctx: AuthContext, input: unknown, ip: string) {
  const { email, purpose } = parse(sendInput, input);
  const key = `mail:${email}`;
  const windows = await accountLimit(ctx, [
    { key: `mail-ip:${ip}`, limit: 30, seconds: 3600 },
    { key, limit: 1, seconds: 60 },
  ]);
  const reservation = windows.get(key)!;
  const code = ctx.mailer?.createCode?.() ?? String(randomInt(1000000)).padStart(6, '0');
  try {
    await sendVerification(ctx, email, code);
  } catch (error) {
    if (error instanceof HttpFailure && error.message === 'MAIL_NOT_CONFIGURED') throw error;
    throw mailUnconfirmed();
  }
  const proof = codeProof(ctx.secret, purpose, email, code);
  await ctx.db.transaction(async (tx) => {
    // The cooldown row also fences a late SMTP response after a newer send, even
    // when the newer code has already been consumed and its row no longer exists.
    const [current] = await tx
      .select({ bucket: accountLimits.bucket })
      .from(accountLimits)
      .where(
        and(
          eq(accountLimits.bucket, reservation.bucket),
          eq(accountLimits.expires, reservation.expires),
        ),
      )
      .for('update');
    if (!current) throw mailUnconfirmed();
    const fields = { purpose, proof, attempts: 0, sentAt: sql`clock_timestamp()` };
    await tx
      .insert(accountCodes)
      .values({ email, ...fields })
      .onConflictDoUpdate({ target: accountCodes.email, set: fields });
  });
  return { sent: true };
}

function codeFilter(email: string, purpose: Purpose) {
  return and(
    eq(accountCodes.email, email),
    eq(accountCodes.purpose, purpose),
    gt(accountCodes.sentAt, sql`clock_timestamp() - interval '10 minutes'`),
  );
}

async function checkCode(ctx: AuthContext, email: string, purpose: Purpose, code: string) {
  const proof = codeProof(ctx.secret, purpose, email, code);
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(accountCodes)
      .where(codeFilter(email, purpose))
      .for('update');
    if (!row) return null;
    if (timingSafeEqual(Buffer.from(row.proof, 'hex'), Buffer.from(proof, 'hex'))) return row;
    const match = eq(accountCodes.email, email);
    if (row.attempts === 4) await tx.delete(accountCodes).where(match);
    else
      await tx
        .update(accountCodes)
        .set({ attempts: row.attempts + 1 })
        .where(match);
    // Commit the failed attempt before returning an HTTP error to the caller.
    return null;
  });
}

async function consumeCode(tx: Tx, code: typeof accountCodes.$inferSelect) {
  const [removed] = await tx
    .delete(accountCodes)
    .where(
      and(
        codeFilter(code.email, code.purpose),
        eq(accountCodes.proof, code.proof),
        eq(accountCodes.sentAt, code.sentAt),
      ),
    )
    .returning({ email: accountCodes.email });
  if (!removed) throw invalidCode();
}

const noClosure = sql`not exists(
  select 1 from ${closureRequests} where ${closureRequests.memberId} = ${members.id}
)`;
const openEmail = (email: string) =>
  and(sql`lower(${members.email}) = ${email}`, eq(members.archived, false), noClosure);

async function lockMember(tx: Tx, memberId: string) {
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, memberId), eq(members.archived, false), noClosure))
    .for('update');
  return member;
}

async function derivePassword(password: string): Promise<Credential> {
  const salt = randomBytes(16);
  return { salt, hash: await passwordHash(password, salt) };
}

async function readPassword(db: Pick<Db, 'select'>, memberId: string) {
  const [row] = await db
    .select({ hash: accountPasswords.hash, salt: accountPasswords.salt })
    .from(accountPasswords)
    .where(eq(accountPasswords.memberId, memberId));
  return row;
}

function sameCredential(current: Credential | undefined, original: Credential) {
  return current?.hash.equals(original.hash) && current.salt.equals(original.salt);
}

async function savePassword(tx: Tx, memberId: string, credential: Credential) {
  const fields = { ...credential, updatedAt: sql`clock_timestamp()` };
  await tx
    .insert(accountPasswords)
    .values({ memberId, ...fields })
    .onConflictDoUpdate({
      target: accountPasswords.memberId,
      set: fields,
    });
}

async function passwordWithCode(ctx: AuthContext, purpose: Purpose, input: unknown) {
  const registration = purpose === 'register';
  const { email, password, code, device }: z.output<typeof registerInput> = registration
    ? parse(registerInput, input)
    : parse(resetInput, input);
  const verified = await checkCode(ctx, email, purpose, code);
  if (!verified) throw invalidCode();
  const credential = await withMemberHashSlot(() => derivePassword(password));
  const result = await ctx.db.transaction(async (tx) => {
    const [member] = registration
      ? await tx
          .insert(members)
          .values({ email, reviewState: 'pending' })
          .onConflictDoNothing()
          .returning({ id: members.id })
      : await tx.select({ id: members.id }).from(members).where(openEmail(email)).for('update');
    await consumeCode(tx, verified);
    if (registration) {
      if (!member) return null;
      await savePassword(tx, member.id, credential);
      await tx
        .insert(memberOperations)
        .values({ memberId: member.id, action: 'registered', operator: '用户' });
      return issueAccountSession(tx, member.id, device);
    }
    // A verified reset has the same response even if this mailbox has no account.
    if (member) {
      await savePassword(tx, member.id, credential);
      await tx.delete(accountSessions).where(eq(accountSessions.memberId, member.id));
    }
    return { result: 'ok' };
  });
  if (!result) throw invalidCode();
  return result;
}

async function login(ctx: AuthContext, input: unknown, ip: string) {
  const { email, password, device } = parse(loginInput, input);
  await accountLimit(ctx, [
    { key: `login-ip:${ip}`, limit: 100, seconds: 600 },
    { key: `login:${email}`, limit: 15, seconds: 600 },
  ]);
  const [candidate] = await ctx.db
    .select({ id: members.id, salt: accountPasswords.salt, hash: accountPasswords.hash })
    .from(members)
    .innerJoin(accountPasswords, eq(accountPasswords.memberId, members.id))
    .where(openEmail(email));
  const expected = candidate ?? dummyCredential;
  const actual = await withMemberHashSlot(() => passwordHash(password, expected.salt));
  if (!timingSafeEqual(expected.hash, actual) || !candidate) throw invalidLogin();
  return ctx.db.transaction(async (tx) => {
    const member = await lockMember(tx, candidate.id);
    if (!member || !sameCredential(await readPassword(tx, candidate.id), candidate))
      throw invalidLogin();
    return issueAccountSession(tx, member.id, device);
  });
}

export function handleAccountAuth(ctx: AuthContext, action: string, input: unknown, ip: string) {
  switch (action) {
    case 'send-code':
      return requestCode(ctx, input, ip);
    case 'register':
    case 'reset':
      return passwordWithCode(ctx, action, input);
    case 'login':
      return login(ctx, input, ip);
    default:
      throw new HttpFailure(404, 'ROUTE_NOT_FOUND');
  }
}

export async function changeAccountPassword(
  ctx: { db: Db },
  access: ActiveAccount,
  input: unknown,
) {
  const { current, next } = parse(changeInput, input);
  const { memberId, grant } = access;
  await access.recheck(ctx.db);
  await accountLimit(ctx, [{ key: `password:${memberId}`, limit: 10, seconds: 60 }]);
  const saved = await readPassword(ctx.db, memberId);
  if (!saved) throw incorrectPassword();
  const credential = await withMemberHashSlot(async () => {
    if (!timingSafeEqual(saved.hash, await passwordHash(current, saved.salt)))
      throw incorrectPassword();
    return derivePassword(next);
  });
  return ctx.db.transaction(async (tx) => {
    await lockMember(tx, memberId);
    await access.recheck(tx);
    if (!sameCredential(await readPassword(tx, memberId), saved)) throw incorrectPassword();
    await savePassword(tx, memberId, credential);
    await tx
      .delete(accountSessions)
      .where(and(eq(accountSessions.memberId, memberId), ne(accountSessions.digest, grant.digest)));
    return { done: true };
  });
}
