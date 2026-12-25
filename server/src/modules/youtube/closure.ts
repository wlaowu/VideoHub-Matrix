import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  cards,
  accountPasswords,
  accountSessions,
  closureRequests as closures,
  members,
} from '../../db/schema/youtube.ts';
import type { Tx } from '../../db/client.ts';
import { problem } from './member-state.ts';
import { integrationId } from '../../infra/crypto.ts';
import { POWER_TIMEOUT_MS, PowerFailure } from '../../infra/powertokens.ts';
import { HttpFailure } from '../../http/failure.ts';
import type { YoutubeContext } from './context.ts';
import {
  invalidReceipt,
  lockMember,
  requireClear,
  safeIssue,
  upstream,
  uuid,
} from './finance-store.ts';
import { matchesLicense, syncCardLicense } from './cards-sync.ts';
import { lockCard } from './member-state.ts';
import { operator, recordOperation } from './timeline.ts';

const int64 = z.union([z.number().int().safe().transform(BigInt), z.bigint()]).pipe(
  z
    .bigint()
    .min(0n)
    .max(2n ** 63n - 1n),
);
const removeInput = z.strictObject({
  revision: int64.optional(),
  profile_revision: int64,
});
const preparation = z.discriminatedUnion('binding_state', [
  z.strictObject({ binding_state: z.literal('absent') }),
  z.strictObject({ binding_state: z.literal('present'), key_id: uuid }),
]);
const authorization = z.object({
  external_user_id: z.string(),
  key_id: z.string(),
  active: z.boolean(),
  generation: int64.refine((n) => n > 0n),
  account_state: z.string().optional(),
  binding_state: z.string().optional(),
  license_revision: int64.optional(),
  license_enabled: z.boolean().optional(),
  license_expires_at: z.union([z.literal(''), z.iso.datetime({ offset: true })]).nullish(),
  account_close_scope: z.string().optional(),
  account_close_supported: z.boolean().optional(),
});
type Auth = z.infer<typeof authorization>;
type Request = typeof closures.$inferSelect;
type Outcome = NonNullable<Request['outcome']>;
type Claim = {
  member: string;
  card: string | null;
  version: bigint;
  request: Request;
  acquired: boolean;
};
const leaseSeconds = 60;
const lease = sql`clock_timestamp() + make_interval(secs => ${leaseSeconds}::integer)`;

function verifyAuth(raw: unknown, member: string, key: string) {
  const res = authorization.safeParse(raw);
  if (
    !res.success ||
    res.data.external_user_id !== member ||
    res.data.key_id !== key ||
    (res.data.active &&
      (res.data.binding_state === 'retired' ||
        ['disabled', 'deleted'].includes(res.data.account_state ?? '')))
  )
    throw new PowerFailure(503, 'binding_mismatch');
  return res.data;
}
function terminal(s: Auth): Outcome | undefined {
  if (!s.active && s.account_state === 'deleted') return 'relay_closed';
  if (!s.active && s.binding_state === 'retired') return 'shared_account_retained';
}
function matches(s: Auth, revision: bigint, expires: string | null) {
  return matchesLicense(s, revision, expires, false);
}
function receipt(r: Request) {
  if (r.closedAt && r.outcome)
    return {
      completed: true,
      closed: ['relay_closed', 'never_provisioned'].includes(r.outcome),
      outcome: r.outcome,
    };
  return { completed: false, closed: false, ...(r.issue ? { close_issue: r.issue } : {}) };
}
async function lookup(tx: Tx, id: string) {
  const [r] = await tx.select().from(closures).where(eq(closures.memberId, id)).for('update');
  return r;
}
// Match the account domain's member, card, then closure lock order.
async function claim(
  ctx: YoutubeContext,
  id: string,
  input?: z.infer<typeof removeInput>,
): Promise<Claim> {
  return ctx.db.transaction(async (tx) => {
    const m = await lockMember(tx, id);
    const c = m.cardId && !m.archived ? await lockCard(tx, m.cardId) : null;
    let request = await lookup(tx, id);
    if (!request) {
      if (!input || m.archived) throw problem(404, 'CLOSURE_NOT_FOUND', '关户记录不存在');
      if (input.revision !== c?.revision || input.profile_revision !== m.revision)
        throw problem(409, 'MEMBER_CHANGED', '用户资料或卡密已更新，请刷新后核对');
      await requireClear(tx, id);
      if (c && c.state !== 'deleted')
        await tx
          .update(cards)
          .set({
            revokedAt: sql`now()`,
            enabled: false,
            revision: c.revision + 1n,
            syncError: null,
          })
          .where(eq(cards.id, c.id));
      await tx.delete(accountSessions).where(eq(accountSessions.memberId, id));
      await tx.delete(accountPasswords).where(eq(accountPasswords.memberId, id));
      await tx.update(members).set({ encryptedKey: null }).where(eq(members.id, id));
      [request] = await tx
        .insert(closures)
        .values({
          memberId: id,
          requestedBy: operator,
          originalKeyId: m.keyId,
          attemptUntil: lease,
        })
        .returning();
      if (!m.keyId && !m.provisionAttempted) {
        await tx
          .update(members)
          .set({ archived: true, revision: sql`${members.revision}+1`, provisionConflict: false })
          .where(eq(members.id, id));
        await recordOperation(tx, id, 'deleted');
        [request] = await tx
          .update(closures)
          .set({ closedAt: sql`now()`, outcome: 'never_provisioned', attemptUntil: null })
          .where(eq(closures.memberId, id))
          .returning();
      }
    } else if (!request.closedAt) {
      await requireClear(tx, id);
      const [next] = await tx
        .update(closures)
        .set({
          revision: request.revision + 1n,
          attemptUntil: lease,
          settlementKeyId: null,
          issue: null,
        })
        .where(
          and(
            eq(closures.memberId, id),
            or(isNull(closures.attemptUntil), lte(closures.attemptUntil, sql`clock_timestamp()`)),
          ),
        )
        .returning();
      if (!next)
        return { member: id, card: m.cardId, version: request.revision, request, acquired: false };
      request = next;
    }
    return {
      member: id,
      card: m.cardId,
      version: request.revision,
      request,
      acquired: !request.closedAt,
    };
  });
}
class Superseded extends Error {}
// Each upstream dispatch first renews the durable claim. A paused or restarted
// predecessor cannot dispatch another step after a different revision takes over.
function closurePower(ctx: YoutubeContext, c: Claim) {
  const power = upstream(ctx);
  const request: typeof power.request = async (...args) => {
    const start = performance.now();
    const [owner] = await ctx.db
      .update(closures)
      .set({ attemptUntil: lease })
      .where(
        and(
          eq(closures.memberId, c.member),
          eq(closures.revision, c.version),
          isNull(closures.closedAt),
        ),
      )
      .returning({ member: closures.memberId });
    // Reserve one full request timeout and 3s margin. A delayed DB reply (or
    // event-loop pause) must not dispatch using a lease that is about to expire.
    if (!owner || performance.now() - start >= leaseSeconds * 1000 - POWER_TIMEOUT_MS - 3000)
      throw new Superseded();
    return power.request(...args);
  };
  // The shared license synchronizer uses the same claim for its status probes
  // and set-license write. Preserve the original client and its wallet cache.
  return new Proxy(power, {
    get(target, field) {
      if (field === 'request') return request;
      const value = Reflect.get(target, field, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
class SettlementRequired extends PowerFailure {
  readonly key: string;
  constructor(error: PowerFailure, key: string) {
    super(error.status, error.code);
    this.key = key;
  }
}
async function checkClaim(tx: Tx, c: Claim) {
  const member = await lockMember(tx, c.member);
  const card = c.card ? await lockCard(tx, c.card) : null;
  const row = await lookup(tx, c.member);
  if (
    !row ||
    row.closedAt ||
    row.revision !== c.version ||
    member.cardId !== c.card ||
    member.archived ||
    (card && (card.member !== c.member || card.state !== 'deleted' || card.enabled))
  )
    throw new Superseded();
  return { card, key: member.keyId };
}
async function finish(
  ctx: YoutubeContext,
  c: Claim,
  outcome: Outcome,
  key: string | null,
  rev?: bigint,
) {
  return ctx.db.transaction(async (tx) => {
    const current = await checkClaim(tx, c);
    if (current.key !== key || (rev !== undefined && current.card?.revision !== rev))
      throw new Superseded();
    if (key && current.card)
      await tx
        .update(cards)
        .set({ confirmedRevision: current.card.revision, syncError: null })
        .where(eq(cards.id, current.card.id));
    await tx
      .update(members)
      .set({
        archived: true,
        retiredBinding: outcome === 'shared_account_retained',
        encryptedKey: null,
        provisionConflict: false,
        revision: sql`revision+1`,
      })
      .where(eq(members.id, c.member));
    await recordOperation(tx, c.member, 'deleted');
    const [row] = await tx
      .update(closures)
      .set({
        closedAt: sql`now()`,
        issue: null,
        outcome,
        revision: c.version + 1n,
        attemptUntil: null,
        settlementKeyId: null,
      })
      .where(eq(closures.memberId, c.member))
      .returning();
    return receipt(row);
  });
}
async function closeBinding(ctx: YoutubeContext, c: Claim) {
  const power = closurePower(ctx, c);
  const prepared = preparation.safeParse(
    await power.request('prepare-removal', { external_user_id: c.member }),
  );
  if (!prepared.success) invalidReceipt();
  const key = prepared.data.binding_state === 'present' ? prepared.data.key_id : null;
  const auth = async (keyId: string) =>
    verifyAuth(
      await power.request('status', { external_user_id: c.member, key_id: keyId }),
      c.member,
      keyId,
    );
  if (!key && c.request.resolvedKeyId) {
    // A lost retire/close reply may already have removed the active binding.
    // Preserve the verified historical key when status confirms that terminal result.
    const previous = c.request.resolvedKeyId;
    const done = terminal(await auth(previous));
    if (!done) invalidReceipt();
    return finish(ctx, c, done, previous);
  }
  const state = key ? await auth(key) : null;
  const snapshot = await ctx.db.transaction(async (tx) => {
    const current = await checkClaim(tx, c);
    const { card } = current;
    const changed = current.key !== key;
    if (changed) {
      // Unique members.key_id also fences a concurrent discovery of the same key.
      await tx
        .update(members)
        .set({ keyId: key, generation: 0n, encryptedKey: null, provisionConflict: false })
        .where(eq(members.id, c.member));
    }
    const expires = card ? card.expires : new Date(c.request.requestedAt).toISOString();
    const remote = state?.license_revision ?? 0n;
    let revision = card?.revision ?? (remote || 1n);
    if (state && !terminal(state) && remote >= revision && !matches(state, revision, expires)) {
      if (remote === 2n ** 63n - 1n) throw new PowerFailure(409, 'license_conflict');
      revision = remote + 1n;
    }
    if (card && (changed || revision !== card.revision))
      await tx
        .update(cards)
        .set({ revision, confirmedRevision: 0n, syncError: null })
        .where(eq(cards.id, card.id));
    await tx
      .update(closures)
      .set({ bindingState: key ? 'present' : 'absent', resolvedKeyId: key, checkedAt: sql`now()` })
      .where(eq(closures.memberId, c.member));
    return { revision, expires };
  });
  if (!key || !state) return finish(ctx, c, 'relay_binding_absent', null);
  const { revision, expires } = snapshot,
    pair = { external_user_id: c.member, key_id: key };
  const cardRevision = c.card ? revision : undefined;
  const done = terminal(state);
  if (done) return finish(ctx, c, done, key, cardRevision);
  if (c.card) {
    if (await syncCardLicense({ ...ctx, power }, c.card, true, key)) invalidReceipt();
  } else if (!matches(state, revision, expires)) {
    try {
      await power.request('set-license', {
        ...pair,
        enabled: false,
        expires_at: expires,
        revision,
      });
    } catch (error) {
      if (!(error instanceof PowerFailure && error.status === 409)) throw error;
    }
  }
  const latest = await auth(key);
  const ended = terminal(latest);
  if (ended) return finish(ctx, c, ended, key, cardRevision);
  if (!matches(latest, revision, expires)) invalidReceipt();
  await ctx.db.transaction(async (tx) => {
    const current = await checkClaim(tx, c);
    if (current.key !== key || current.card?.revision !== cardRevision) throw new Superseded();
  });
  async function retire() {
    const value = z
      .object({
        key_id: z.literal(key!),
        external_user_id: z.literal(c.member),
        binding_state: z.literal('retired'),
        active: z.literal(false),
      })
      .safeParse(
        await power.request('retire-binding', pair, integrationId(c.member, 'retire:' + key)),
      );
    if (!value.success) invalidReceipt();
    return finish(ctx, c, 'shared_account_retained', key, cardRevision);
  }
  if (latest.account_close_scope === 'shared') return retire();
  if (latest.account_close_scope !== 'exclusive' || latest.account_close_supported !== true)
    throw new PowerFailure(409, 'account_close_not_allowed');
  try {
    const closed = z
      .object({
        key_id: z.literal(key),
        external_user_id: z.literal(c.member).optional(),
        active: z.literal(false),
        account_state: z.literal('deleted'),
      })
      .safeParse(
        await power.request('close-account', pair, integrationId(c.member, 'close:' + key)),
      );
    if (!closed.success) invalidReceipt();
  } catch (error) {
    if (
      error instanceof PowerFailure &&
      error.status === 409 &&
      ['account_funds_present', 'account_pending_settlement'].includes(error.code)
    )
      throw new SettlementRequired(error, key);
    if (!(
      error instanceof PowerFailure &&
      error.status === 409 &&
      error.code === 'account_not_exclusive'
    ))
      throw error;
    const latest = await auth(key);
    const ended = terminal(latest);
    if (ended) return finish(ctx, c, ended, key, cardRevision);
    if (latest.account_close_scope === 'shared' && matches(latest, revision, expires))
      return retire();
    throw error;
  }
  return finish(ctx, c, 'relay_closed', key, cardRevision);
}
export async function closeMember(ctx: YoutubeContext, id: string, input: unknown) {
  return runClosure(ctx, await claim(ctx, id, removeInput.parse(input)));
}
export async function retryClosure(ctx: YoutubeContext, id: string) {
  try {
    return await runClosure(ctx, await claim(ctx, id), true);
  } catch (error) {
    // The operator must resolve frozen refunds. A worker tick can skip this member.
    if (!(error instanceof HttpFailure && error.message === 'REFUND_PENDING')) throw error;
  }
}
async function runClosure(ctx: YoutubeContext, c: Claim, recovery = false) {
  if (!c.acquired) return receipt(c.request);
  try {
    return await closeBinding(ctx, c);
  } catch (error) {
    if (!(error instanceof Superseded)) {
      const [saved] = await ctx.db
        .update(closures)
        .set({
          issue: safeIssue(error),
          revision: c.version + 1n,
          attemptUntil: null,
          settlementKeyId: error instanceof SettlementRequired ? error.key : null,
        })
        .where(
          and(
            eq(closures.memberId, c.member),
            eq(closures.revision, c.version),
            sql`closed_at is null`,
          ),
        )
        .returning();
      if (saved && recovery && !(error instanceof SettlementRequired)) throw error;
      if (saved) return receipt(saved);
    }
    const [current] = await ctx.db.select().from(closures).where(eq(closures.memberId, c.member));
    return receipt(current);
  }
}
