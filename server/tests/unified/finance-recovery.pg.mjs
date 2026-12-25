import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { financeFixture, interrupt } from './finance-support.mjs';
import { PowerFailure } from '../../src/infra/powertokens.ts';
import { reconcileFinance } from '../../src/modules/youtube/compensation.ts';

async function setup(t) {
  const f = await financeFixture(t),
    o = await f.draft(),
    path = '/orders/' + o.id;
  await f.api(path + '/submit', {});
  const p = path + '/refunds',
    id = randomUUID();
  const freeze = () => f.api(p, { id, points: '4', reason: 'fixture' });
  const command = (op, input = {}) => f.api(p + '/' + id + '/' + op, input);
  return { ...f, id, freeze, command, read: async () => (await f.api(p)).items[0] };
}
const proof = { outcome: 'transferred', reference: 'test-proof' };
test('迟到冻结不能因一次 404 被拒绝，冲突后只读核对直至冻结到账', async (t) => {
  const f = await setup(t),
    gate = Promise.withResolvers(),
    sent = Promise.withResolvers();
  const remote = f.context.power.request.bind(f.context.power);
  let writes = 0;
  f.context.power.request = async (action, ...args) => {
    if (action === 'refunds/freeze') {
      if (++writes > 1) throw new PowerFailure(409, 'refund_amount_unavailable');
      sent.resolve();
      await gate.promise;
    }
    return remote(action, ...args);
  };
  const original = f.freeze();
  try {
    await sent.promise;
    const pending = await f.command('retry');
    assert.equal(pending.state, 'freezing');
    assert.equal(pending.review, 'pending');
    await assert.rejects(f.command('review', proof), { status: 409 });
    await f.freeze();
    await assert.rejects(f.remove(), { message: 'REFUND_PENDING' });
    assert.equal(f.calls.filter((x) => x === 'refunds/status').length, 2);
  } finally {
    gate.resolve();
  }
  await original;
  await reconcileFinance(f.context);
  assert.equal((await f.read()).state, 'frozen');
  assert.equal(writes, 2);
});
for (const actual of ['transferred', 'frozen', 'cancelled']) {
  test('核销回执丢失后冲突反查 ' + actual, async (t) => {
    const f = await setup(t);
    await f.freeze();
    const raw = f.context.power.request.bind(f.context.power);
    let writes = 0;
    f.context.power.request = async (action, ...args) => {
      if (action === 'refunds/resolve') {
        if (++writes > 1) throw new PowerFailure(409, 'refund_conflict');
        f.refunds.get(f.id).state = actual;
        throw Error('lost');
      }
      return raw(action, ...args);
    };
    await f.command('resolve', proof);
    await reconcileFinance(f.context);
    const r = await f.read();
    assert.equal(r.reference, proof.reference);
    if (actual === 'transferred') {
      assert.equal(r.state, actual);
      assert.equal(r.issue, '');
    } else {
      assert.equal(r.state, 'resolving');
      await assert.rejects(f.remove(), { message: 'REFUND_PENDING' });
      await assert.rejects(f.command('resolve', proof), { status: 409 });
      await assert.rejects(f.command('review', proof), { status: 409 });
      if (actual === 'frozen') {
        assert.equal(r.review, 'pending');
        f.refunds.get(f.id).state = 'transferred';
      } else {
        assert.equal(r.review, 'cancelled');
        const evidence = { outcome: actual, reference: 'verified-1' };
        f.refunds.get(f.id).state = 'frozen';
        await assert.rejects(f.command('review', evidence), { status: 409 });
        f.refunds.get(f.id).state = actual;
        assert.equal((await f.command('review', evidence)).state, actual);
        const { rows } = await f.pool.query(
          "select detail from member_operations where action='refund_reviewed'",
        );
        assert.equal(rows[0].detail.original_reference, proof.reference);
      }
    }
    await f.command('retry');
    assert.equal(writes, 2);
    const { rows } = await f.pool.query(
      "select action from member_operations where action in ('refund_transferred','refund_cancelled')",
    );
    assert.equal(rows.length, 1);
  });
}
test('冻结阶段收到缺少核销意图的终态需复查匹配原单和凭据', async (t) => {
  const f = await setup(t);
  interrupt(f, 'refunds/freeze', (r) => ({ ...r, state: 'transferred' }));
  assert.equal((await f.freeze()).review, 'transferred');
  await assert.rejects(f.command('review', proof), { status: 409 });
  f.refunds.get(f.id).state = 'transferred';
  interrupt(f, 'refunds/status', (r) => ({ ...r, amount: '9' }));
  await assert.rejects(f.command('review', proof), /PowerTokens/);
  assert.equal((await f.command('review', proof)).state, 'transferred');
  assert.equal(f.calls.includes('refunds/resolve'), false);
});
test('充值预检迟到不重复发出充值，拒绝不明时保留原单', async (t) => {
  const f = await financeFixture(t),
    o = await f.draft(),
    submit = () => f.api('/orders/' + o.id + '/submit', {});
  const gate = Promise.withResolvers(),
    sent = Promise.withResolvers();
  interrupt(f, 'status', async (r) => {
    sent.resolve();
    await gate.promise;
    return r;
  });
  const first = submit();
  try {
    await sent.promise;
    assert.equal((await submit()).state, 'paid');
  } finally {
    gate.resolve();
  }
  assert.equal((await first).state, 'paid');
  assert.equal(f.calls.filter((x) => x === 'recharge').length, 1);
  const next = await f.draft();
  interrupt(f, 'recharge', () => {
    throw new PowerFailure(409, 'recharge_conflict');
  });
  assert.equal((await f.api('/orders/' + next.id + '/submit', {})).state, 'unknown');
});
test('关联但未激活的卡关户接受空到期回执', async (t) => {
  const f = await financeFixture(t);
  await f.pool.query('update cards set activated=null, device=null');
  assert.equal((await f.remove()).completed, true);
  assert.equal(f.state.license_expires_at, null);
});
test('25 笔持续故障后轮转到第 26 笔，微秒精度、同时间和新任务不干扰回绕', async (t) => {
  const f = await financeFixture(t);
  await f.pool.query('update cards set confirmed_revision=revision');
  await f.pool.query(`with batch as (
   insert into members(email,key_id,encrypted_key,generation,review_state)
     select 'item'||i||'@example.test',gen_random_uuid(),'fixture',1,'approved' from generate_series(1,26)i
     returning id,key_id)
   insert into orders(member_id,key_id,amount,rate,points,state,created_at)
    select id,key_id,1,10,10,'unknown','2026-01-01T00:00:00.123456Z' from batch`);
  const ids = (await f.pool.query('select id from orders order by created_at,id')).rows.map(
    (r) => r.id,
  );
  const seen = [];
  f.context.power.memberStatus = async () => ({});
  f.context.power.request = async (action, d) => {
    assert.equal(action, 'recharge');
    seen.push(d.external_order_id);
    if (d.external_order_id !== ids[25]) throw Error('down');
    return { ...d, currency: 'CNY', receipt_id: randomUUID() };
  };
  await assert.rejects(reconcileFinance(f.context), /INCOMPLETE/);
  assert.deepEqual(seen, ids.slice(0, 25));
  const extra = await f.draft();
  await f.pool.query("update orders set state='unknown' where id=$1", [extra.id]);
  assert.equal(await reconcileFinance(f.context), 'ok');
  assert.deepEqual(seen, ids);
  await assert.rejects(reconcileFinance(f.context), /INCOMPLETE/);
  assert.equal(seen[26], ids[0]);
});
test('账务上游中断会标记巡检异常，待关户不重复计入待开户', async (t) => {
  const f = await financeFixture(t);
  const { operations } = await import('../../src/modules/operations.ts');
  f.context.power.request = async () => {
    throw Error('down');
  };
  assert.equal((await f.remove()).completed, false);
  await assert.rejects(reconcileFinance(f.context), /INCOMPLETE/);
  const result = await operations(f.context, { financeHealth: 'failed' });
  assert.equal(result.closures, 1);
  assert.equal(result.provisioning, 0);
  assert.equal(result.finance_health, 'failed');
  assert.ok(result.oldest_pending_at);
});

test('冲突后反查中断仍持久化只读标记，巡检报告故障，下轮不再核销', async (t) => {
  const f = await setup(t);
  await f.freeze();
  interrupt(f, 'refunds/resolve', () => {
    throw Error('lost');
  });
  await f.command('resolve', proof);
  interrupt(f, 'refunds/resolve', () => {
    throw new PowerFailure(409, 'refund_conflict');
  });
  interrupt(f, 'refunds/status', () => {
    throw Error('timeout');
  });
  await assert.rejects(reconcileFinance(f.context), /INCOMPLETE/);
  assert.equal((await f.read()).review, 'pending');
  assert.equal(await reconcileFinance(f.context), 'ok');
  assert.equal((await f.read()).state, 'transferred');
  assert.equal(f.calls.filter((op) => op === 'refunds/resolve').length, 2);
});
