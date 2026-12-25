import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { financeFixture, interrupt } from './finance-support.mjs';

test('原单重试在入账回执丢失后只记一次账，期间阻止其他充值与关户', async (t) => {
  const f = await financeFixture(t);
  const order = await f.draft(),
    other = await f.draft();
  assert.equal(order.amount, '1');
  assert.deepEqual(await f.draft(order.id), order);
  await assert.rejects(
    f.api('/orders', { id: order.id, member_id: f.member, points: '5', rate: '10' }),
    { status: 409 },
  );
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  interrupt(f, 'recharge', async () => {
    entered.resolve();
    await release.promise;
    throw Error('lost');
  });
  const submit = () => f.api('/orders/' + order.id + '/submit', {});
  const pending = submit();
  await entered.promise;
  try {
    await assert.rejects(f.remove(), { status: 409 });
    await assert.rejects(f.api('/orders/' + other.id + '/submit', {}), { status: 409 });
    assert.equal((await f.api('/orders?q=' + order.id)).items[0].state, 'unknown');
  } finally {
    release.resolve();
  }
  assert.equal((await pending).state, 'unknown');
  const { reconcileFinance } = await import('../../src/modules/youtube/finance.ts');
  await reconcileFinance(f.context);
  const paid = await submit();
  assert.equal(paid.state, 'paid');
  assert.equal(paid.receipt, f.credits.get(order.id).receipt_id);
  assert.equal(f.credits.size, 1);
  assert.equal(
    (
      await f.pool.query(
        "select count(*)::int n from member_operations where action='recharge_paid'",
      )
    ).rows[0].n,
    1,
  );
});

test('冻结、核销、解冻和原单剩余额度，保留未知确认的原始凭据', async (t) => {
  const f = await financeFixture(t),
    o = await f.draft(),
    path = '/orders/' + o.id + '/refunds';
  const freeze = (points, id = randomUUID()) => f.api(path, { id, points, reason: '结算' });
  const update = (id, action, data = {}) => f.api(path + '/' + id + '/' + action, data);
  await assert.rejects(freeze('1'), { status: 409 });
  await f.api('/orders/' + o.id + '/submit', {});
  interrupt(f, 'refunds/freeze', () => {
    throw Error('lost');
  });
  const first = await freeze('4');
  assert.equal(first.state, 'freezing');
  await assert.rejects(f.remove(), { status: 409 });
  await assert.rejects(freeze('1'), { status: 409 });
  assert.equal((await update(first.id, 'retry')).state, 'frozen');
  let result = await update(first.id, 'resolve', {
    outcome: 'transferred',
    reference: 'duplicate',
  });
  assert.equal(result.state, 'frozen');
  assert.equal(result.reference, '');
  interrupt(f, 'refunds/resolve', () => {
    throw Error('lost');
  });
  result = await update(first.id, 'resolve', { outcome: 'transferred', reference: 'bank-1' });
  assert.equal(result.state, 'resolving');
  await assert.rejects(update(first.id, 'resolve', { outcome: 'cancelled', reference: 'bank-2' }), {
    status: 409,
  });
  result = await update(first.id, 'retry');
  assert.equal(result.state, 'transferred');
  assert.equal(result.reference, 'bank-1');
  assert.equal((await freeze('7')).state, 'rejected');
  const second = await freeze('6');
  assert.equal(second.amount, '0.6');
  assert.equal(
    (await update(second.id, 'resolve', { outcome: 'cancelled', reference: 'verified' })).state,
    'cancelled',
  );
  assert.equal((await freeze('6')).state, 'frozen');
  assert.equal((await f.api(path)).items[0].state, 'frozen');
  assert.equal(f.refunds.size, 3);
});

test('结算补偿轮询每 60 秒确认待同步授权，停机后停止轮询', async (t) => {
  const f = await financeFixture(t);
  const { startFinanceWorker } = await import('../../src/modules/youtube/finance.ts');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let scheduled = Promise.withResolvers();
  const setTimer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    const timer = setTimer(fn, ms, ...args);
    if (ms === 60000) scheduled.resolve();
    return timer;
  });
  const pending = () => f.pool.query('update cards set confirmed_revision=0 where id=$1', [f.card]);
  const confirmed = async () =>
    (await f.pool.query('select confirmed_revision from cards where id=$1', [f.card])).rows[0]
      .confirmed_revision;
  await pending();
  const stop = startFinanceWorker(f.context);
  try {
    await scheduled.promise;
    assert.equal(await confirmed(), '1');
    await pending();
    t.mock.timers.tick(59999);
    assert.equal(await confirmed(), '0');
    scheduled = Promise.withResolvers();
    t.mock.timers.tick(1);
    await scheduled.promise;
    assert.equal(await confirmed(), '1');
  } finally {
    await stop();
  }
  await pending();
  t.mock.timers.tick(60000);
  assert.equal(await confirmed(), '0');
});

test('较晚到达的失败回执不能覆盖并发重试已经提交的 paid 和审计', async (t) => {
  const f = await financeFixture(t),
    order = await f.draft();
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  interrupt(f, 'recharge', async () => {
    entered.resolve();
    await release.promise;
    throw Error('lost');
  });
  const submit = () => f.api('/orders/' + order.id + '/submit', {});
  const slow = submit();
  await entered.promise;
  try {
    assert.equal((await submit()).state, 'paid');
  } finally {
    release.resolve();
  }
  assert.equal((await slow).state, 'paid');
  assert.equal(
    (
      await f.pool.query(
        "select count(*)::int n from member_operations where action='recharge_paid'",
      )
    ).rows[0].n,
    1,
  );
  assert.equal(f.credits.size, 1);
});

test('充值、冻结和撤销均刷新真实 PowerTokens 钱包缓存', async (t) => {
  const f = await financeFixture(t);
  const { PowerTokens } = await import('../../src/infra/powertokens.ts');
  const power = new PowerTokens('https://127.0.0.1:1', 'local-test');
  const relay = f.context.power;
  power.request = async (action, body, idem) => {
    const raw = await relay.request(action, body, idem);
    if (action === 'status') {
      const available =
        f.credits.size === 0
          ? '0'
          : [...f.refunds.values()].some((v) => v.state === 'frozen')
            ? '0.6'
            : '1';
      return { ...raw, currency: 'CNY', available };
    }
    return raw;
  };
  f.context.power = power;
  const wallet = async () => (await power.wallet(f.member, f.key, '10')).points;
  assert.equal(await wallet(), '0');
  const o = await f.draft();
  const path = '/orders/' + o.id;
  await f.api(path + '/submit', {});
  assert.equal(await wallet(), '10');
  const refund = await f.api(path + '/refunds', {
    id: randomUUID(),
    points: '4',
    reason: '待核销',
  });
  assert.equal(await wallet(), '6');
  await f.api(path + '/refunds/' + refund.id + '/resolve', {
    outcome: 'cancelled',
    reference: '无转账',
  });
  assert.equal(await wallet(), '10');
});

test('订单和退款保持 Go 的 UTC 微秒时间，列表对搜索中的 SQL 通配符按字面匹配', async (t) => {
  const f = await financeFixture(t);
  const order = await f.draft();
  const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
  assert.match(order.created_at, iso);
  assert.deepEqual(await f.api('/orders?q=%25'), { items: [], has_next: false });
  assert.equal((await f.api('/orders?q=MEMBER@')).items[0].id, order.id);
  await f.api('/orders/' + order.id + '/submit', {});
  const row = await f.api('/orders/' + order.id + '/refunds', {
    id: randomUUID(),
    points: '0.0001',
    reason: '最小积分',
  });
  assert.match(row.created_at, iso);
  assert.equal(row.amount, '0.00001');
});

test('并发原单冻结只预占一单，晚到的冻结回执不能倒写已核销的结果', async (t) => {
  const f = await financeFixture(t),
    order = await f.draft();
  await f.api('/orders/' + order.id + '/submit', {});
  const path = '/orders/' + order.id + '/refunds',
    id = randomUUID();
  const first = { id, points: '5', reason: '核对订单' };
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  interrupt(f, 'refunds/freeze', async (result) => {
    entered.resolve();
    await release.promise;
    return result;
  });
  const slow = f.api(path, first);
  await entered.promise;
  try {
    await assert.rejects(f.api(path, { ...first, id: randomUUID() }), { status: 409 });
    await assert.rejects(f.remove(), { status: 409 });
    assert.equal((await f.api(path, first)).state, 'frozen');
    assert.equal(
      (
        await f.api(path + '/' + id + '/resolve', {
          outcome: 'transferred',
          reference: 'fixture-bank',
        })
      ).state,
      'transferred',
    );
  } finally {
    release.resolve();
  }
  assert.equal((await slow).state, 'transferred');
  assert.equal((await f.api(path)).items.length, 1);
  assert.equal(f.refunds.size, 1);
});

test('充值和退款的错误归属回执保持在途，补偿按相同幂等键核对原记录', async (t) => {
  const f = await financeFixture(t),
    order = await f.draft(),
    path = '/orders/' + order.id;
  const keys = [];
  const original = f.context.power.request.bind(f.context.power);
  f.context.power.request = async (action, body, idem) => {
    if (action === 'recharge' || action === 'refunds/freeze') keys.push([action, idem]);
    return original(action, body);
  };
  interrupt(f, 'recharge', (v) => ({ ...v, key_id: randomUUID() }));
  assert.equal((await f.api(path + '/submit', {})).state, 'unknown');
  const { reconcileFinance } = await import('../../src/modules/youtube/finance.ts');
  await reconcileFinance(f.context);
  assert.equal((await f.api(path + '/submit', {})).state, 'paid');
  interrupt(f, 'refunds/freeze', (v) => ({ ...v, external_order_id: randomUUID() }));
  const result = await f.api(path + '/refunds', { id: randomUUID(), points: '5', reason: '核对' });
  assert.equal(result.state, 'freezing');
  await reconcileFinance(f.context);
  assert.equal((await f.api(path + '/refunds')).items[0].state, 'frozen');
  for (const action of ['recharge', 'refunds/freeze']) {
    const attempts = keys.filter((k) => k[0] === action);
    assert.equal(attempts.length, 2);
    assert.match(attempts[0][1], /^[a-f\d-]{14}5[a-f\d-]{21}$/);
    assert.equal(attempts[0][1], attempts[1][1]);
  }
});

test('结算写收据和审计前先锁会员，避免与下一次原单预占形成反向锁序', async (t) => {
  const f = await financeFixture(t),
    order = await f.draft();
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  interrupt(f, 'recharge', async (r) => {
    entered.resolve();
    await release.promise;
    return r;
  });
  const pending = f.api('/orders/' + order.id + '/submit', {});
  await entered.promise;
  const contender = await f.pool.connect();
  try {
    await contender.query('BEGIN');
    const {
      rows: [row],
    } = await contender.query('select pg_backend_pid() pid from members where id=$1 for update', [
      f.member,
    ]);
    release.resolve();
    let blocked = false;
    for (let i = 0; i < 100 && !blocked; i++) {
      const r = await f.pool.query(
        'select exists(select 1 from pg_stat_activity where datname=current_database() and $1=any(pg_blocking_pids(pid))) blocked',
        [row.pid],
      );
      blocked = r.rows[0].blocked;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(blocked, 'finalization must wait for the concurrent member lock');
    await contender.query('select id from orders where id=$1 for update nowait', [order.id]);
  } finally {
    release.resolve();
    await contender.query('ROLLBACK');
    contender.release();
    await pending;
  }
  assert.equal((await f.api('/orders?q=' + order.id)).items[0].state, 'paid');
});

test('管理台能区分原单仍待入账和待核对退款，显示可操作的关户原因', async (t) => {
  const f = await financeFixture(t);
  const order = await f.draft(),
    path = '/orders/' + order.id;
  interrupt(f, 'recharge', () => {
    throw Error('lost');
  });
  await f.api(path + '/submit', {});
  await assert.rejects(f.remove(), { status: 409, publicMessage: /充值单/ });
  await f.api(path + '/submit', {});
  await f.api(path + '/refunds', { id: randomUUID(), points: '1', reason: '冻结' });
  await assert.rejects(f.remove(), { status: 409, publicMessage: /退款单/ });
});

test('停机等待当前撤权回执，保留下一个会员供重启后处理', async (t) => {
  const f = await financeFixture(t);
  const otherKey = randomUUID();
  await f.pool.query(
    `with c as (
    insert into cards(digest,days,activated) values($1,5,'2026-05-12 09:10:00.123456Z') returning id
  ) insert into members(card_id,email,key_id,generation,encrypted_key,review_state)
    select id,'second@example.test',$2,1,'synthetic','approved' from c`,
    [randomUUID(), otherKey],
  );
  await f.pool.query('update cards set enabled=false,revoked_at=now(),revision=2');
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers(),
    processed = new Set();
  f.context.power.request = async (action, body) => {
    if (action === 'status') {
      processed.add(body.key_id);
      entered.resolve();
      await release.promise;
      return { ...f.state, ...body };
    }
    assert.equal(action, 'set-license');
    return {
      ...f.state,
      ...body,
      license_enabled: false,
      license_revision: body.revision,
      license_expires_at: body.expires_at,
      active: false,
    };
  };
  const { startFinanceWorker } = await import('../../src/modules/youtube/finance.ts');
  const stop = startFinanceWorker(f.context);
  await entered.promise;
  const stopped = stop();
  release.resolve();
  await stopped;
  assert.equal(processed.size, 1);
  const {
    rows: [row],
  } = await f.pool.query('select count(*)::int n from cards where confirmed_revision < revision');
  assert.equal(row.n, 1);
});

test('未发送的首笔资金操作在归属预检失败后释放预占；明确拒绝会显示上游缺少的权限', async (t) => {
  const f = await financeFixture(t);
  const { PowerFailure } = await import('../../src/infra/powertokens.ts');
  const o = await f.draft();
  const path = '/orders/' + o.id;
  const charge = () => f.api(path + '/submit', {});
  const freeze = () =>
    f.api(path + '/refunds', { id: randomUUID(), points: '1', reason: '原单退款' });
  const remote = f.context.power.request.bind(f.context.power);
  let deny = 'status';
  f.context.power.request = async (action, ...args) => {
    if (action === deny) {
      if (action === 'status') throw new PowerFailure(503, 'integration_busy');
      throw new PowerFailure(
        403,
        action === 'recharge' ? 'recharge_not_allowed' : 'refund_not_allowed',
      );
    }
    return remote(action, ...args);
  };
  assert.equal((await charge()).state, 'draft');
  assert.equal(f.credits.size, 0);
  deny = 'recharge';
  const denied = await charge();
  assert.equal(denied.state, 'rejected');
  assert.match(denied.issue, /尚未开通充值权限/);
  deny = '';
  assert.equal((await charge()).state, 'paid');
  deny = 'status';
  const beforeFreeze = await freeze();
  assert.equal(beforeFreeze.state, 'rejected');
  assert.equal(f.refunds.size, 0);
  deny = 'refunds/freeze';
  const rejected = await freeze();
  assert.equal(rejected.state, 'rejected');
  assert.match(rejected.issue, /尚未开通退款权限/);
  deny = '';
  const frozen = await freeze();
  const resolution = { outcome: 'transferred', reference: 'fixture-bank' };
  const resolve = () => f.api(path + '/refunds/' + frozen.id + '/resolve', resolution);
  deny = 'status';
  const unsent = await resolve();
  assert.equal(unsent.state, 'frozen');
  assert.equal(unsent.reference, '');
  deny = '';
  assert.equal((await resolve()).state, 'transferred');
});

test('已发出但回执丢失的订单在后续归属探测失败时保留 unknown', async (t) => {
  const f = await financeFixture(t);
  const o = await f.draft();
  const submit = () => f.api('/orders/' + o.id + '/submit', {});
  interrupt(f, 'recharge', () => {
    throw Error('lost');
  });
  assert.equal((await submit()).state, 'unknown');
  interrupt(f, 'status', () => {
    throw Error('offline');
  });
  assert.equal((await submit()).state, 'unknown');
  assert.equal((await submit()).state, 'paid');
  assert.equal(f.credits.size, 1);
});

test('summary uses bound devices, first payment confirmation and only completed refunds', async (t) => {
  const { readAdminSummary } = await import('../../src/modules/youtube/admin-summary.ts');
  const f = await financeFixture(t);
  const summary = () => readAdminSummary(f.context.db);
  await f.pool.query('update cards set activated=now(),device=null');
  assert.equal((await summary()).members.authorized_active, 0);
  await f.pool.query("update cards set device=repeat('a',64)");
  assert.equal((await summary()).members.authorized_active, 1);
  const order = await f.draft();
  const path = '/orders/' + order.id;
  await f.pool.query("update orders set created_at=now()-interval '9 days'");
  const paidAt = async () =>
    (await f.pool.query('select paid_at::text from orders')).rows[0].paid_at;
  interrupt(f, 'recharge', () => {
    throw new Error('lost receipt');
  });
  assert.equal((await f.api(path + '/submit', {})).state, 'unknown');
  assert.equal(await paidAt(), null);
  assert.equal((await summary()).orders.today_points, '0');
  assert.equal((await f.api(path + '/submit', {})).state, 'paid');
  const confirmed = await paidAt();
  assert.ok(confirmed);
  await f.api(path + '/submit', {});
  assert.equal(await paidAt(), confirmed);
  assert.equal(f.credits.size, 1);
  for (const [points, outcome] of [
    ['1', 'cancelled'],
    ['2.3456', 'transferred'],
    ['1', undefined],
  ]) {
    const id = randomUUID();
    await f.api(path + '/refunds', { id, points, reason: '核对' });
    if (outcome)
      await f.api(path + '/refunds/' + id + '/resolve', { outcome, reference: 'audit-' + id });
  }
  const { orders } = await summary();
  assert.equal(orders.today_points, '10');
  assert.equal(orders.today_cny, '1');
  assert.deepEqual(orders.daily_points_7d, [0, 0, 0, 0, 0, 0, 10]);
  assert.equal(orders.total_paid_points, '10');
  assert.equal(orders.total_paid_cny, '1');
  assert.equal(orders.total_refunded_points, '2.3456');
  assert.equal(orders.total_refunded_cny, '0.23456');
  assert.equal(orders.net_paid_points, '7.6544');
  assert.equal(orders.net_paid_cny, '0.76544');
});
