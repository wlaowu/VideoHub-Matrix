import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { financeFixture, interrupt } from './finance-support.mjs';

test('撤销本地访问后仅按中转确认的绑定操作，归档保留已核验 Key 与原 Key 旁证', async (t) => {
  const f = await financeFixture(t),
    stale = randomUUID();
  await f.pool.query('update members set key_id=$1 where id=$2', [stale, f.member]);
  await f.pool.query(
    "insert into account_sessions(digest,member_id,device_public_key,expires) values(repeat('1',64),$1,repeat('e',64),now()+interval '1 day')",
    [f.member],
  );
  f.state.account_close_scope = 'shared';
  f.state.license_revision = 80n;
  interrupt(f, 'prepare-removal', () => ({ binding_state: 'absent', key_id: f.key }));
  const incomplete = await f.remove();
  assert.equal(incomplete.completed, false);
  assert.ok(incomplete.close_issue);
  assert.equal((await f.pool.query('select count(*)::int n from account_sessions')).rows[0].n, 0);
  await assert.rejects(f.draft(), { status: 409 });
  assert.deepEqual(f.calls, ['prepare-removal']);
  const { reconcileFinance } = await import('../../src/modules/youtube/finance.ts');
  await reconcileFinance(f.context);
  const result = await f.remove();
  assert.deepEqual(result, { completed: true, closed: false, outcome: 'shared_account_retained' });
  assert.equal(f.state.license_revision, 81n);
  assert.equal(f.state.active, false);
  assert.ok(!f.calls.includes('close-account'));
  const [archive] = (await f.archives('?q=' + f.member)).items;
  assert.equal(archive.id, f.member);
  assert.deepEqual(
    (
      await f.pool.query(
        'select archived,key_id,encrypted_key,retired_binding,original_key_id from members join member_closure_requests on member_id=id',
      )
    ).rows[0],
    {
      archived: true,
      key_id: f.key,
      encrypted_key: null,
      retired_binding: true,
      original_key_id: stale,
    },
  );
});

test('会员资料版本冲突与错误的状态归属均不触发上游变更，独占时验证撤权再关户', async (t) => {
  const f = await financeFixture(t);
  await assert.rejects(
    f.api('/members/' + f.member + '/delete', { revision: 1, profile_revision: 0 }),
    { status: 409 },
  );
  interrupt(f, 'status', (v) => ({ ...v, external_user_id: randomUUID() }));
  assert.equal((await f.remove()).completed, false);
  assert.ok(!f.calls.includes('set-license'));
  f.state.account_close_scope = 'unknown';
  assert.equal((await f.remove()).completed, false);
  assert.ok(!f.calls.includes('close-account'));
  f.state.account_close_scope = 'exclusive';
  assert.deepEqual(await f.remove(), { completed: true, closed: true, outcome: 'relay_closed' });
  assert.equal(f.calls.filter((a) => a === 'close-account').length, 1);
});

test('中转确认无绑定才归档为 absent，并清除陈旧的 key', async (t) => {
  const f = await financeFixture(t);
  interrupt(f, 'prepare-removal', () => ({ binding_state: 'absent' }));
  assert.deepEqual(await f.remove(), {
    completed: true,
    closed: false,
    outcome: 'relay_binding_absent',
  });
  const [archive] = (await f.archives()).items;
  assert.equal(archive.id, f.member);
  assert.equal(
    (await f.pool.query('select key_id from members where id=$1', [f.member])).rows[0].key_id,
    null,
  );
  assert.deepEqual(f.calls, ['prepare-removal']);
});

test('归档列表和账本只由对应读取模块认领', async () => {
  const { financeRoute } = await import('../../src/modules/youtube/finance.ts');
  const id = randomUUID();
  assert.equal(financeRoute('GET', '/admin-api/members/archives'), false);
  assert.equal(financeRoute('GET', '/admin-api/members/archives/' + id + '/entries'), false);
  assert.equal(financeRoute('POST', '/admin-api/members/' + id + '/delete'), true);
  assert.equal(financeRoute('GET', '/admin-api/members/' + id + '/delete'), false);
});

test('真实 HTTPS 下重复字段禁止撤权，丢失共享退绑定回执后用已核验 Key 恢复归档和历史流水', async (t) => {
  const { createServer } = await import('node:https');
  const { createSelfSignedCert } = await import('../../scripts/with-youtube-release2-fixtures.mjs');
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { PowerTokens } = await import('../../src/infra/powertokens.ts');
  const { readAccount } = await import('../../src/modules/youtube/account-read.ts');
  const { encodeJson, parseJson } = await import('../../src/http/json.ts');
  const f = await financeFixture(t),
    backend = f.context.power;
  f.state.account_close_scope = 'shared';
  const dir = await mkdtemp(join(tmpdir(), 'yt-finance-tls-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { certFile, keyFile } = await createSelfSignedCert(dir, 'power', 'IP:127.0.0.1');
  const cert = await readFile(certFile);
  let prepares = 0,
    retired = false;
  const server = createServer({ cert, key: await readFile(keyFile) }, async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.headers.authorization !== 'Bearer local-fixture' ||
      !req.url.startsWith('/api/integrations/v1/')
    ) {
      res.writeHead(401).end('{}');
      return;
    }
    const action = req.url.slice('/api/integrations/v1/'.length),
      chunks = [];
    for await (const part of req) chunks.push(part);
    const data = parseJson(Buffer.concat(chunks).toString());
    if (action === 'prepare-removal') {
      if (data.external_user_id !== f.member) {
        res.writeHead(400).end('{}');
        return;
      }
      if (++prepares === 1) {
        res.end('{"binding_state":"present","binding_state":"absent"}');
        return;
      }
      if (retired) {
        res.end('{"binding_state":"absent"}');
        return;
      }
    }
    if (action === 'entries' && data.key_id === f.key) {
      res.end(
        '{"currency":"CNY","next_cursor":"","entries":[{"id":"original","kind":"receipt","created_at":"2026-05-12T01:00:00Z","amount_micro_cny":9007199254740993}]}',
      );
      return;
    }
    const result = await backend.request(action, data);
    if (action === 'retire-binding') {
      retired = true;
      req.socket.destroy();
      return;
    }
    res.end(encodeJson(result));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  f.context.power = new PowerTokens(
    'https://127.0.0.1:' + server.address().port,
    'local-fixture',
    cert,
  );
  assert.equal((await f.remove()).completed, false);
  assert.deepEqual(f.calls, []);
  assert.equal((await f.remove()).completed, false);
  assert.equal(retired, true);
  assert.equal((await f.remove()).outcome, 'shared_account_retained');
  const entries = await readAccount(
    f.context.db,
    f.context.power,
    '10',
    { member: f.member, archive: true, wallet: false },
    new URLSearchParams(),
  );
  assert.equal(entries.entries[0].amount_micro_cny, 9007199254740993n);
  assert.equal(f.calls.filter((v) => v === 'retire-binding').length, 1);
});

test('关户时归属变为共享，按最新已停用的版本退绑定', async (t) => {
  const f = await financeFixture(t);
  const { PowerFailure } = await import('../../src/infra/powertokens.ts');
  const next = f.context.power.request.bind(f.context.power);
  f.context.power.request = (action, ...args) => {
    if (action === 'close-account') {
      f.state.account_close_scope = 'shared';
      throw new PowerFailure(409, 'account_not_exclusive');
    }
    return next(action, ...args);
  };
  assert.deepEqual(await f.remove(), {
    completed: true,
    closed: false,
    outcome: 'shared_account_retained',
  });
  assert.equal(f.calls.filter((a) => a === 'retire-binding').length, 1);
  assert.equal(f.state.account_state, 'active');
});

test('开户后还没有授权到期时间的绑定仍可核对归属、撤权并关户', async (t) => {
  const f = await financeFixture(t);
  f.state.license_revision = 0;
  f.state.license_expires_at = '';
  f.state.license_enabled = false;
  f.state.active = false;
  const result = await f.remove();
  assert.deepEqual(result, { completed: true, closed: true, outcome: 'relay_closed' });
  assert.equal(f.calls.filter((a) => a === 'set-license').length, 1);
  assert.equal(f.calls.filter((a) => a === 'close-account').length, 1);
});

test('关户资金拒绝后原单可退，冻结、核销在途和已归档均保持互斥', async (t) => {
  const f = await financeFixture(t);
  const { PowerFailure } = await import('../../src/infra/powertokens.ts');
  const { reconcileFinance } = await import('../../src/modules/youtube/finance.ts');
  const order = await f.draft();
  const path = '/orders/' + order.id;
  await f.api(path + '/submit', {});
  const remote = f.context.power.request.bind(f.context.power);
  let attempts = 0;
  f.context.power.request = async (action, ...args) => {
    if (action === 'close-account') {
      attempts++;
      if (![...f.refunds.values()].some((r) => r.state === 'transferred'))
        throw new PowerFailure(409, 'account_funds_present');
    }
    return remote(action, ...args);
  };
  assert.match((await f.remove()).close_issue, /有可退原单.*积分充值单.*原单退款.*也可在中转结清/);
  await assert.rejects(f.draft(), { status: 409 });
  const id = randomUUID();
  const freeze = () => f.api(path + '/refunds', { id, points: '10', reason: '结清原单' });
  interrupt(f, 'refunds/freeze', () => {
    throw Error('lost receipt');
  });
  assert.equal((await freeze()).state, 'freezing');
  await assert.rejects(f.remove(), { status: 409, message: 'REFUND_PENDING' });
  await reconcileFinance(f.context);
  assert.equal((await freeze()).state, 'frozen');
  await assert.rejects(f.remove(), { status: 409, message: 'REFUND_PENDING' });
  assert.equal(attempts, 1);
  interrupt(f, 'refunds/resolve', () => {
    throw Error('lost receipt');
  });
  const resolve = await f.api(path + '/refunds/' + id + '/resolve', {
    outcome: 'transferred',
    reference: 'bank-ref',
  });
  assert.equal(resolve.state, 'resolving');
  await assert.rejects(f.remove(), { status: 409, message: 'REFUND_PENDING' });
  await reconcileFinance(f.context);
  assert.equal((await f.remove()).outcome, 'relay_closed');
  assert.equal(attempts, 2);
  await assert.rejects(
    f.api(path + '/refunds', { id: randomUUID(), points: '1', reason: '归档' }),
    { status: 409 },
  );
});

test('仅 close-account 的明确资金拒绝允许退款；超时、错误阶段及其他拒绝均保持关闭', async (t) => {
  const f = await financeFixture(t);
  const { PowerFailure } = await import('../../src/infra/powertokens.ts');
  const order = await f.draft();
  const path = '/orders/' + order.id;
  await f.api(path + '/submit', {});
  const remote = f.context.power.request.bind(f.context.power);
  let failure;
  f.context.power.request = async (action, ...args) => {
    if (action === failure?.[0]) throw new PowerFailure(failure[1], failure[2]);
    return remote(action, ...args);
  };
  const freeze = () => f.api(path + '/refunds', { id: randomUUID(), points: '1', reason: '原单' });
  for (failure of [
    ['close-account', 503, 'outcome_unknown'],
    ['prepare-removal', 409, 'account_funds_present'],
    ['close-account', 403, 'account_close_not_allowed'],
  ]) {
    assert.equal((await f.remove()).completed, false);
    await assert.rejects(freeze(), { status: 409, message: 'MEMBER_CLOSING' });
  }
  failure = ['close-account', 409, 'account_pending_settlement'];
  assert.equal((await f.remove()).completed, false);
  assert.equal((await freeze()).state, 'frozen');
});

test('结清后关户已提交但回执丢失，再次冻结被拦截，按已关闭状态恢复归档', async (t) => {
  const f = await financeFixture(t);
  const { PowerFailure } = await import('../../src/infra/powertokens.ts');
  const o = await f.draft(),
    path = '/orders/' + o.id;
  await f.api(path + '/submit', {});
  const remote = f.context.power.request.bind(f.context.power);
  f.context.power.request = async (action, ...args) => {
    if (
      action === 'close-account' &&
      ![...f.refunds.values()].some((r) => r.state === 'transferred')
    )
      throw new PowerFailure(409, 'account_funds_present');
    return remote(action, ...args);
  };
  assert.match((await f.remove()).close_issue, /余额/);
  await assert.rejects(
    f.pool.query('update member_closure_requests set settlement_key_id=$1', [randomUUID()]),
    { code: '23514' },
  );
  await assert.rejects(
    f.pool.query(
      "update member_closure_requests set attempt_until=clock_timestamp()+interval '1 minute'",
    ),
    { code: '23514' },
  );
  const freeze = () => f.api(path + '/refunds', { id: randomUUID(), points: '10', reason: '原单' });
  const refund = await freeze();
  await f.api(path + '/refunds/' + refund.id + '/resolve', {
    outcome: 'transferred',
    reference: 'fixture-bank',
  });
  interrupt(f, 'close-account', () => {
    throw Error('lost after commit');
  });
  assert.equal((await f.remove()).completed, false);
  assert.equal(f.state.account_state, 'deleted');
  await assert.rejects(freeze(), { message: 'MEMBER_CLOSING' });
  const { reconcileFinance } = await import('../../src/modules/youtube/finance.ts');
  await reconcileFinance(f.context);
  assert.equal((await f.remove()).outcome, 'relay_closed');
  assert.equal(f.calls.filter((a) => a === 'close-account').length, 1);
  assert.equal(f.refunds.size, 1);
});
