import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { integrationId } from '../../src/infra/crypto.ts';
import { deviceProofGenerator, openAccountHttp } from './account-support.mjs';
import { openPowerRelay } from './power-support.mjs';

const email = 'power-member@example.test';
const password = 'account power fixture password';
const balanceError = '积分查询暂不可用，请稍后重试。';

async function setup(t, options) {
  const relay = await openPowerRelay(t, options);
  const f = await openAccountHttp(t, {
    power: relay.power,
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  });
  const account = async (action, input, session, expected = 200) => {
    const response = await f.account(action, input, session);
    assert.equal(response.status, expected, action);
    return response.json();
  };
  const adminRequest = await f.asAdmin();
  const admin = async (route, input) => {
    const response = await adminRequest(route, input);
    assert.equal(response.status, 200, route);
    return response.json();
  };

  await account('send-code', { email, purpose: 'register' });
  const { session } = await account('register', { email, password, code: f.codes.get(email) });
  const pending = (await admin('/members?review=pending')).items.find((row) => row.email === email);
  assert.equal(pending.card, null);
  assert.equal(
    (await account('status', deviceProofGenerator()(session), session)).access,
    'pending',
  );
  assert.equal(relay.calls.length, 0);
  const card = await admin('/cards', { days: 7 });
  const member = '/members/' + pending.id;
  return { ...f, relay, account, admin, adminRequest, card, session, member, id: pending.id };
}

test('cardless approval stores a personal key, then activation syncs its license and unlocks wallet and entries', async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { relay, pool, account, admin, card, session, member, id } = await setup(t, {
    async beforeProvision() {
      entered.resolve();
      await release.promise;
    },
  });
  await account('model-access', {}, session, 403);
  await account('entries', {}, session, 403);
  const approving = admin(member + '/review', { state: 'approved' });
  let approval;
  try {
    await Promise.race([entered.promise, approving]);
    const { rows } = await pool.query(
      'select review_state,card_id from members where id=$1 for update nowait',
      [id],
    );
    assert.deepEqual(rows, [{ review_state: 'approved', card_id: null }]);
  } finally {
    release.resolve();
    approval = await approving;
  }
  assert.equal(approval.key_ready, true);

  const [{ card_id, key_id, generation, encrypted_key }] = (
    await pool.query('select card_id,key_id,generation,encrypted_key from members where id=$1', [
      id,
    ])
  ).rows;
  assert.equal(card_id, null);
  const { state, apiKey } = relay.accounts.get(id);
  assert.equal(key_id, state.key_id);
  assert.equal(generation, '1');
  assert.ok(Buffer.isBuffer(encrypted_key) && encrypted_key.length > 0);
  assert.equal(encrypted_key.includes(apiKey), false);
  assert.deepEqual(
    relay.calls.filter(({ action }) => action === 'provision' || action === 'set-license'),
    [
      {
        action: 'provision',
        input: { external_user_id: id, email },
        idempotencyKey: integrationId(id, 'provision'),
      },
    ],
  );
  assert.equal((await account('status', {}, session)).access, 'activation');
  await account('model-access', {}, session, 403);

  assert.equal((await account('activate-card', { code: card.code }, session)).activated, true);
  const status = await account('status', {}, session);
  assert.equal(status.access, 'active');
  assert.equal(status.card_id, card.id);
  const [license] = relay.calls.filter(({ action }) => action === 'set-license');
  assert.deepEqual(license?.input, {
    key_id,
    external_user_id: id,
    enabled: true,
    expires_at: status.expires_at,
    revision: state.license_revision,
  });
  const { revision, confirmed_revision } = (
    await pool.query('select revision,confirmed_revision from cards where id=$1', [card.id])
  ).rows[0];
  assert.equal(String(license.input.revision), revision);
  assert.equal(confirmed_revision, revision);
  assert.deepEqual(await account('model-access', {}, session), {
    api_key: apiKey,
    base_url: relay.base + '/v1',
  });
  assert.equal(relay.calls.filter(({ action }) => action === 'provision').length, 1);

  const wallet = {
    available_cny: '12.345678',
    points: '123.45678',
    rate: '10',
    key_active: true,
  };
  for (const [key, value] of Object.entries(wallet)) assert.equal(status[key], value);
  assert.equal(status.provisioned, true);
  assert.equal(status.sync_pending, false);
  const adminWallet = await admin(member + '/wallet');
  for (const [key, value] of Object.entries(wallet)) assert.equal(adminWallet[key], value);
  assert.equal(adminWallet.account_state, 'active');
  const authorization = await admin(member + '/authorization');
  assert.equal(authorization.state, 'active');
  assert.equal(authorization.key_active, true);
  const adminDetails = await admin(member);
  assert.equal(JSON.stringify(adminDetails).includes(apiKey), false);

  await account('entries', {}, undefined, 401);
  await account('entries', {}, apiKey, 401);
  const page = await account('entries', {}, session);
  assert.equal(page.currency, 'CNY');
  assert.equal(page.next_cursor, 'next/page+2');
  assert.equal(page.entries.length, 1);
  assert.deepEqual(page.entries[0], {
    id: 'usage-1',
    kind: 'usage',
    created_at: '2026-05-12T09:10:00Z',
    amount_cny: '-9007199254.740993',
    rate: '10',
    points: '-90071992547.40993',
  });
  const next = await account('entries', { before: page.next_cursor }, session);
  assert.equal(next.next_cursor, '');
  assert.equal(next.entries[0].id, 'refund-1');
  assert.equal(next.entries[0].points, '-0.5');
  const adminPage = await admin(member + '/entries?before=' + encodeURIComponent(page.next_cursor));
  assert.equal(adminPage.entries[0].id, 'refund-1');
  assert.deepEqual(relay.calls.findLast(({ action }) => action === 'entries').input, {
    key_id,
    before: page.next_cursor,
  });
});

test('failed provision or license sync preserves local access and model access repairs the upstream binding', async (t) => {
  const { relay, pool, account, admin, card, session, member, id } = await setup(t);
  relay.unavailable.add('provision');
  const approval = await admin(member + '/review', { state: 'approved' });
  assert.equal(approval.key_ready, false);
  assert.ok(approval.key_error);
  assert.equal((await account('status', {}, session)).access, 'activation');
  assert.equal(
    (await pool.query('select key_id from members where id=$1', [id])).rows[0].key_id,
    null,
  );

  relay.unavailable.add('set-license');
  assert.equal((await account('activate-card', { code: card.code }, session)).activated, true);
  const degraded = await account('status', {}, session);
  assert.equal(degraded.access, 'active');
  assert.equal(degraded.card_id, card.id);
  assert.equal(degraded.balance_error, balanceError);
  assert.equal((await account('login', { email, password })).session.length, 43);

  relay.unavailable.delete('provision');
  await account('model-access', {}, session, 503);
  assert.ok(relay.calls.some(({ action }) => action === 'set-license'));
  assert.equal((await account('status', {}, session)).sync_pending, true);
  relay.unavailable.delete('set-license');
  const model = await account('model-access', {}, session);
  assert.equal(model.api_key, relay.accounts.get(id).apiKey);
  assert.equal(relay.accounts.get(id).state.license_enabled, true);

  relay.unavailable.add('status');
  relay.power.invalidateWallet(relay.accounts.get(id).state.key_id);
  const before = relay.calls.length;
  assert.deepEqual(await account('status', { access_only: true }, session), {
    access: 'active',
    email,
    member_id: id,
    expires_at: degraded.expires_at,
  });
  assert.equal(relay.calls.length, before);
  const offline = await account('status', {}, session);
  assert.equal(offline.access, 'active');
  assert.equal(offline.balance_error, balanceError);
  assert.ok(!JSON.stringify(offline).includes('upstream_unavailable'));
});

test('admin precreation provisions with or without a card and leaves unbound licenses disabled', async (t) => {
  const relay = await openPowerRelay(t);
  const { asAdmin } = await openAccountHttp(t, {
    power: relay.power,
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  });
  const admin = await asAdmin();
  const cardResponse = await admin('/cards', { days: 7 });
  assert.equal(cardResponse.status, 200);
  const card = await cardResponse.json();
  for (const [address, cardId] of [
    ['precreated-cardless@example.test', null],
    ['precreated-without-card-field@example.test', undefined],
    ['precreated-with-card@example.test', card.id],
  ]) {
    const response = await admin('/members', { email: address, card_id: cardId });
    assert.equal(response.status, 200);
    const member = await response.json();
    assert.equal(member.key_ready, true);
    const { state } = relay.accounts.get(member.id);
    assert.equal(state.external_user_id, member.id);
    assert.equal(state.active, false);
    assert.equal(state.license_enabled, false);
    const license = relay.calls.find(
      ({ action, input }) => action === 'set-license' && input.key_id === state.key_id,
    );
    if (cardId) {
      assert.equal(license?.input.external_user_id, member.id);
      assert.equal(license.input.enabled, false);
      assert.ok(Date.parse(license.input.expires_at) > Date.now());
    } else {
      assert.equal(license, undefined);
    }
  }
});

test('device release advances an older local license revision and rotates the key on rebind', async (t) => {
  const { relay, account, admin, card, session, member, id } = await setup(t);
  await admin(member + '/review', { state: 'approved' });
  await account('activate-card', { code: card.code }, session);
  const original = await account('model-access', {}, session);
  const remote = relay.accounts.get(id).state;
  const expiry = remote.license_expires_at;
  remote.license_revision = 50;
  await admin(member + '/release-device', {});
  assert.equal(remote.license_revision, 51);
  assert.equal(remote.license_enabled, false);
  await account('model-access', {}, session, 403);

  const proof = deviceProofGenerator();
  assert.equal((await account('status', proof(session), session)).access, 'activation');
  await account('activate-card', { code: card.code }, session);
  assert.equal(remote.license_revision, 52);
  assert.equal(remote.license_enabled, true);
  assert.equal(remote.license_expires_at, expiry);
  const reconnected = await account('model-access', {}, session);
  assert.notEqual(reconnected.api_key, original.api_key);
  assert.equal(reconnected.api_key, relay.accounts.get(id).apiKey);
  assert.equal(relay.calls.filter(({ action }) => action === 'provision').length, 1);
});

test('an unactivated card confirms a disabled PowerTokens license with an empty expiry', async (t) => {
  const { relay, pool, admin, card, id, member } = await setup(t);
  await admin(member + '/review', { state: 'approved' });
  await pool.query('update members set card_id=$1 where id=$2', [card.id, id]);
  const synced = await admin('/cards/' + card.id + '/sync', {});
  assert.equal(synced.confirmed_revision, synced.revision);
  const license = relay.calls.findLast(({ action }) => action === 'set-license');
  assert.equal(license.input.enabled, false);
  assert.equal(license.input.expires_at, null);

  const remote = relay.accounts.get(id).state;
  remote.license_expires_at = '';
  const writes = relay.calls.filter(({ action }) => action === 'set-license').length;
  await admin('/cards/' + card.id + '/sync', {});
  assert.equal(relay.calls.filter(({ action }) => action === 'set-license').length, writes);
});

test('authorization sync reports the PowerTokens license permission error', async (t) => {
  const { account, admin, card, session, member, adminRequest } = await setup(t, {
    licenseDenied: true,
  });
  await admin(member + '/review', { state: 'approved' });
  await account('activate-card', { code: card.code }, session);
  const message = '中转接入凭据缺少授权同步权限（license_not_allowed）';
  const pending = await admin('/cards/' + card.id);
  assert.equal(pending.sync_error, message);
  assert.notEqual(pending.confirmed_revision, pending.revision);
  for (const route of ['/cards/' + card.id + '/sync', member + '/open']) {
    const response = await adminRequest(route, {});
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { code: 'LICENSE_NOT_ALLOWED', error: message });
  }
});

test('a confirmed enabled license with active false never delivers the personal key', async (t) => {
  const { relay, account, admin, card, session, member, id } = await setup(t, {
    inactiveLicense: true,
  });
  await admin(member + '/review', { state: 'approved' });
  await account('activate-card', { code: card.code }, session);
  assert.equal(relay.accounts.get(id).state.license_enabled, true);
  assert.equal(relay.accounts.get(id).state.active, false);
  const failure = await account('model-access', {}, session, 403);
  assert.equal(failure.code, 'KEY_INACTIVE');
  assert.equal(Object.hasOwn(failure, 'api_key'), false);
});

test('failed revocations stay visible through rejection, disablement, release and deletion', async (t) => {
  const { reconcileFinance } = await import('../../src/modules/youtube/compensation.ts');
  const { db, relay, account, admin, adminRequest, card, session, member, id } = await setup(t);
  const context = {
    db,
    power: relay.power,
    memberVault: randomBytes(32),
    expectedKeyPrefix: 'fixture_',
  };
  const path = '/cards/' + card.id;
  const review = (state) => admin(member + '/review', { state });
  const change = async (enabled) =>
    admin(path, {
      days: 7,
      enabled,
      revision: (await admin(path)).revision,
    });
  await review('approved');
  await account('activate-card', { code: card.code }, session);
  const remote = relay.accounts.get(id).state;
  async function revoke(action, rotationFails = false) {
    assert.equal(remote.license_enabled, true);
    relay.unavailable.add('set-license');
    const result = await action();
    assert.equal(result.sync_pending, true);
    assert.match(result.key_error, /待核对/);
    const details = await admin(member);
    assert.equal(details.sync_pending, true);
    assert.equal(details.card.sync_pending, true);
    assert.equal((await admin('/summary')).cards.pending_sync_count, 1);
    assert.equal((await admin('/summary')).members.authorized_active, 0);
    relay.unavailable.delete('set-license');
    const start = relay.calls.length;
    if (rotationFails) {
      relay.unavailable.add('rotate');
      await assert.rejects(reconcileFinance(context), /FINANCE_RECONCILIATION_INCOMPLETE/);
      relay.unavailable.delete('rotate');
      assert.deepEqual(
        relay.calls
          .slice(start)
          .filter((c) => c.action !== 'status')
          .map((c) => c.action),
        ['set-license', 'rotate'],
      );
    } else await reconcileFinance(context);
    assert.equal(remote.license_enabled, false);
    assert.equal((await admin('/summary')).cards.pending_sync_count, 0);
    assert.equal((await admin(member)).card.sync_pending, false);
  }
  assert.equal((await admin('/summary')).members.authorized_active, 1);
  // A failed verification must also be repaired when the revisions already match.
  relay.unavailable.add('status');
  assert.equal((await adminRequest(path + '/sync', {})).status, 503);
  assert.equal((await admin('/summary')).cards.pending_sync_count, 1);
  relay.unavailable.delete('status');
  assert.equal((await account('status', {}, session)).sync_pending, true);
  await reconcileFinance(context);
  assert.equal((await account('status', {}, session)).sync_pending, false);
  assert.equal((await admin('/summary')).cards.pending_sync_count, 0);
  await revoke(() => review('rejected'));
  await review('approved');
  await revoke(() => change(false));
  await change(true);
  await revoke(() => admin(member + '/release-device', {}), true);
  await account('status', deviceProofGenerator()(session), session);
  await account('activate-card', { code: card.code }, session);
  await revoke(async () => admin(path + '/delete', { revision: (await admin(path)).revision }));
  assert.equal((await admin('/cards')).items.length, 0);
});

test('slow opening, review and activation return committed results before relay replies', async (t) => {
  const gate = Promise.withResolvers();
  const { relay, pool, account, admin, card, member, session } = await setup(t, {
    beforeProvision: () => gate.promise,
  });
  try {
    const [approval, created] = await Promise.all([
      admin(member + '/review', { state: 'approved' }),
      admin('/members', { email: 'timeout@example.test' }),
    ]);
    assert.equal(approval.review, 'approved');
    assert.ok(created.id);
    for (const result of [approval, created]) {
      assert.equal(result.key_ready, false);
      assert.equal(result.sync_pending, true);
      assert.match(result.key_error, /待核对/);
    }
    const activated = await account('activate-card', { code: card.code }, session);
    assert.deepEqual(activated, { activated: true, sync_pending: true });
    assert.equal((await account('status', { access_only: true }, session)).access, 'active');
    await admin(member + '/review', { state: 'rejected' });
  } finally {
    gate.resolve();
  }
  // Late openings must use the latest review and never grant the rejected member access.
  for (let n = 0; n < 100; n++) {
    const { rows } = await pool.query(
      'select count(*)::int n from members where key_id is not null',
    );
    if (rows[0].n === 2 && !(await admin(member)).sync_pending) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const current = await admin(member);
  assert.equal(current.review, 'rejected');
  assert.equal(current.sync_pending, false);
  assert.equal(current.card.revision, current.card.confirmed_revision);
  assert.ok(relay.calls.some((c) => c.action === 'set-license'));
  assert.ok(!relay.calls.some((c) => c.action === 'set-license' && c.input.enabled));
  assert.equal(
    (await pool.query('select count(*)::int n from members where key_id is not null')).rows[0].n,
    2,
  );
});
