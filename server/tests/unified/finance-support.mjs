import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { PowerFailure } from '../../src/infra/powertokens.ts';

export async function financeFixture(t) {
  const { db, pool } = await testDatabase(t);
  assert.match((await pool.query('show server_version')).rows[0].server_version, /^17\./);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const member = randomUUID(),
    key = randomUUID();
  const {
    rows: [card],
  } = await pool.query(
    "insert into cards(digest,days,activated,device) values($1,5,'2026-05-12 09:10:00.123456Z',repeat('e',64)) returning id",
    [randomUUID()],
  );
  await pool.query(
    "insert into members(id,card_id,email,key_id,generation,encrypted_key,review_state) values($1,$2,'member@example.test',$3,1,'redacted','approved')",
    [member, card.id, key],
  );
  const context = {
    db,
    pointsPerYuan: '10',
    secret: Buffer.alloc(32),
    expectedKeyPrefix: 'fixture_',
  };
  const state = {
    key_id: key,
    external_user_id: member,
    generation: 1,
    account_state: 'active',
    active: true,
    license_enabled: true,
    license_revision: 1,
    license_expires_at: '2026-05-17T09:10:00.123456Z',
    account_close_scope: 'exclusive',
    account_close_supported: true,
  };
  const credits = new Map(),
    refunds = new Map(),
    calls = [];
  context.power = {
    invalidateWallet() {},
    cachedStatus(owner, keyId) {
      return this.memberStatus(owner, keyId);
    },
    async memberStatus(owner, keyId) {
      return this.request('status', { external_user_id: owner, key_id: keyId });
    },
    async request(action, data) {
      calls.push(action);
      if (action === 'prepare-removal') return { binding_state: 'present', key_id: key };
      if (data.key_id !== key || ('external_user_id' in data && data.external_user_id !== member))
        throw new PowerFailure(404, 'key_not_found');
      if (action === 'status') return { ...state };
      if (action === 'set-license') {
        Object.assign(state, {
          license_revision: data.revision,
          license_enabled: data.enabled,
          license_expires_at: data.expires_at,
          active: data.enabled,
        });
        return { ...state };
      }
      if (action === 'close-account') {
        state.account_state = 'deleted';
        return { ...state };
      }
      if (action === 'retire-binding') {
        state.binding_state = 'retired';
        return { ...state };
      }
      if (action === 'recharge') {
        if (!credits.has(data.external_order_id))
          credits.set(data.external_order_id, {
            ...data,
            currency: 'CNY',
            receipt_id: randomUUID(),
          });
        return credits.get(data.external_order_id);
      }
      if (action === 'refunds/freeze' && !refunds.has(data.refund_id)) {
        const credit = credits.get(data.external_order_id);
        if (!credit || credit.receipt_id !== data.receipt_id)
          throw new PowerFailure(404, 'receipt_not_found');
        refunds.set(data.refund_id, { ...data, currency: 'CNY', state: 'frozen' });
      }
      if (action.startsWith('refunds/')) {
        const row = refunds.get(data.refund_id);
        if (!row) throw new PowerFailure(404, 'refund_not_found');
        if (action === 'refunds/resolve') {
          if (data.reference === 'duplicate') throw new PowerFailure(409, 'refund_conflict');
          row.state = data.outcome;
        }
        return { ...row };
      }
      throw new Error('Unexpected relay call ' + action);
    },
  };
  const { handleFinance } = await import('../../src/modules/youtube/finance.ts');
  const api = (path, body) =>
    handleFinance(
      context,
      body === undefined ? 'GET' : 'POST',
      new URL('/admin-api' + path, 'http://localhost'),
      body,
    );
  const archives = async (query = '') => {
    const { handleMemberAdmin } = await import('../../src/modules/youtube/admin.ts');
    return handleMemberAdmin(
      context,
      'GET',
      new URL('/admin-api/members/archives' + query, 'http://localhost'),
      undefined,
    );
  };
  const draft = (id = randomUUID()) =>
    api('/orders', { id, member_id: member, points: '10', rate: '10' });
  const remove = () => api('/members/' + member + '/delete', { revision: 1, profile_revision: 1 });
  return {
    archives,
    context,
    pool,
    member,
    key,
    card: card.id,
    credits,
    refunds,
    calls,
    state,
    api,
    draft,
    remove,
  };
}

export function interrupt(f, action, interruptResponse) {
  const previous = f.context.power.request.bind(f.context.power);
  let first = true;
  f.context.power.request = async (name, ...args) => {
    const value = await previous(name, ...args);
    if (name !== action || !first) return value;
    first = false;
    return interruptResponse(value);
  };
}
