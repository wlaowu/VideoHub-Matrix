import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { financeFixture } from './finance-support.mjs';
import { PowerFailure } from '../../src/infra/powertokens.ts';
import { reconcileFinance } from '../../src/modules/youtube/finance.ts';

async function runOtherProcess(f, path, body, relay) {
  const url = new URL(process.env.YOUTUBE_TEST_DATABASE_URL);
  const {
    rows: [row],
  } = await f.pool.query('select current_database() db');
  assert.match(row.db, /^yt_test_[a-f0-9]{32}$/);
  url.pathname = '/' + row.db;
  const child = fork(new URL('./closure-process.mjs', import.meta.url), [], {
    serialization: 'advanced',
    execArgv: [],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exited = once(child, 'exit');
  let result;
  child.on('message', async (msg) => {
    if (!msg.action) {
      result = msg.result;
      return;
    }
    let reply;
    try {
      reply = { value: await relay(msg.action, ...msg.args) };
    } catch (error) {
      reply = { error: { status: error.status, code: error.code } };
    }
    if (child.connected) child.send(reply);
  });
  child.send({ url: url.href, path: '/admin-api' + path, body });
  return {
    async kill() {
      child.kill('SIGKILL');
      await exited;
    },
    async done() {
      const [status] = await exited;
      assert.equal(status, 0);
      return result;
    },
  };
}
async function setup(t) {
  const f = await financeFixture(t);
  const order = await f.draft(),
    path = '/orders/' + order.id;
  await f.api(path + '/submit', {});
  const id = randomUUID(),
    body = { id, points: '10', reason: '账户结清' };
  const freeze = () => f.api(path + '/refunds', body);
  const relay = f.context.power.request.bind(f.context.power);
  const closePath = '/members/' + f.member + '/delete';
  const versions = { revision: 1, profile_revision: 1 };
  return { f, path, id, body, freeze, relay, closePath, versions };
}

test('跨进程迟到的资金拒绝不能覆盖较新一次未知结果或开放退款', async (t) => {
  const { f, freeze, relay, closePath, versions } = await setup(t);
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const other = await runOtherProcess(f, closePath, versions, async (action, ...args) => {
    if (action === 'close-account') {
      entered.resolve();
      await release.promise;
      throw new PowerFailure(409, 'account_funds_present');
    }
    return relay(action, ...args);
  });
  try {
    await entered.promise;
    assert.equal((await f.remove()).completed, false);
    await assert.rejects(freeze(), { message: 'MEMBER_CLOSING' });
    // Simulate a delayed relay response crossing the lease boundary.
    await f.pool.query(
      "update member_closure_requests set attempt_until=clock_timestamp()-interval '1 second'",
    );
    f.context.power.request = async (action, ...args) => {
      if (action === 'close-account') throw new PowerFailure(503, 'outcome_unknown');
      return relay(action, ...args);
    };
    assert.match((await f.remove()).close_issue, /未确认/);
    release.resolve();
    assert.match((await other.done()).close_issue, /未确认/);
    await assert.rejects(freeze(), { message: 'MEMBER_CLOSING' });
    assert.equal(f.refunds.size, 0);
  } finally {
    release.resolve();
    await other.kill();
  }
});

test(
  'SIGKILL 后在租约到期前不放开退款，补偿恢复关户拒绝及已提交但未收口的退款',
  { timeout: 100000 },
  async (t) => {
    const { f, path, id, body, freeze, relay, closePath, versions } = await setup(t);
    let writes = 0;
    f.context.power.request = async (action, ...args) => {
      if (action === 'close-account') {
        writes++;
        if (![...f.refunds.values()].some((r) => r.state === 'transferred'))
          throw new PowerFailure(409, 'account_funds_present');
      }
      return relay(action, ...args);
    };
    const entered = Promise.withResolvers(),
      release = Promise.withResolvers();
    const other = await runOtherProcess(f, closePath, versions, async (action, ...args) => {
      if (action === 'close-account') {
        entered.resolve();
        await release.promise;
      }
      return f.context.power.request(action, ...args);
    });
    try {
      await entered.promise;
    } finally {
      await other.kill();
      release.resolve();
    }
    await reconcileFinance(f.context);
    await assert.rejects(freeze(), { message: 'MEMBER_CLOSING' });
    assert.equal(writes, 1);
    const {
      rows: [lease],
    } = await f.pool.query(
      'select ceil(extract(epoch from attempt_until-clock_timestamp())*1000)::int ms from member_closure_requests',
    );
    assert.ok(lease.ms > 0 && lease.ms <= 60000);
    await delay(lease.ms + 50);
    await reconcileFinance(f.context);
    assert.equal(writes, 2);
    const frozen = Promise.withResolvers(),
      lost = Promise.withResolvers();
    const refundWorker = await runOtherProcess(
      f,
      path + '/refunds',
      body,
      async (action, ...args) => {
        const value = await f.context.power.request(action, ...args);
        if (action === 'refunds/freeze') {
          frozen.resolve();
          await lost.promise;
        }
        return value;
      },
    );
    try {
      await frozen.promise;
    } finally {
      await refundWorker.kill();
      lost.resolve();
    }
    await assert.rejects(f.remove(), { message: 'REFUND_PENDING' });
    assert.equal((await f.api(path + '/refunds')).items[0].state, 'freezing');
    await reconcileFinance(f.context);
    assert.equal((await freeze()).state, 'frozen');
    await assert.rejects(f.remove(), { message: 'REFUND_PENDING' });
    assert.equal(writes, 2);
    const resolved = Promise.withResolvers(),
      lostResolve = Promise.withResolvers();
    const resolver = await runOtherProcess(
      f,
      path + '/refunds/' + id + '/resolve',
      { outcome: 'transferred', reference: 'crash-bank' },
      async (action, ...args) => {
        const value = await f.context.power.request(action, ...args);
        if (action === 'refunds/resolve') {
          resolved.resolve();
          await lostResolve.promise;
        }
        return value;
      },
    );
    try {
      await resolved.promise;
    } finally {
      await resolver.kill();
      lostResolve.resolve();
    }
    await assert.rejects(f.remove(), { message: 'REFUND_PENDING' });
    assert.equal((await f.api(path + '/refunds')).items[0].state, 'resolving');
    await reconcileFinance(f.context);
    assert.equal((await f.remove()).outcome, 'relay_closed');
    assert.equal((await f.api(path + '/refunds')).items[0].reference, 'crash-bank');
    assert.equal(f.refunds.size, 1);
    assert.equal(writes, 3);
  },
);

test('迟到的退款归属预检不能在原单已核销并关户后重新发起冻结', async (t) => {
  const { f, path, id, body, freeze, relay } = await setup(t);
  f.context.power.request = async (action, ...args) => {
    if (
      action === 'close-account' &&
      ![...f.refunds.values()].some((r) => r.state === 'transferred')
    )
      throw new PowerFailure(409, 'account_funds_present');
    return relay(action, ...args);
  };
  assert.match((await f.remove()).close_issue, /余额/);
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  const child = await runOtherProcess(f, path + '/refunds', body, async (action, ...args) => {
    const result = await relay(action, ...args);
    if (action === 'status') {
      entered.resolve();
      await release.promise;
    }
    return result;
  });
  try {
    await entered.promise;
    assert.equal((await freeze()).state, 'frozen');
    await f.api(path + '/refunds/' + id + '/resolve', {
      outcome: 'transferred',
      reference: 'bank',
    });
    assert.equal((await f.remove()).outcome, 'relay_closed');
    release.resolve();
    assert.equal((await child.done()).state, 'transferred');
    assert.equal(f.calls.filter((a) => a === 'refunds/freeze').length, 1);
  } finally {
    release.resolve();
    await child.kill();
  }
});

test('重试关户先收回结算权限，超时后保持关闭；迟到的上次响应不能打断在途退款', async (t) => {
  const { f, freeze, relay, closePath, versions } = await setup(t);
  f.context.power.request = async (action, ...args) => {
    if (action === 'close-account') throw new PowerFailure(409, 'account_funds_present');
    return relay(action, ...args);
  };
  assert.match((await f.remove()).close_issue, /余额/);
  const sent = Promise.withResolvers(),
    release = Promise.withResolvers();
  const child = await runOtherProcess(f, closePath, versions, async (action, ...args) => {
    if (action === 'close-account') {
      sent.resolve();
      await release.promise;
      throw new PowerFailure(503, 'outcome_unknown');
    }
    return relay(action, ...args);
  });
  try {
    await sent.promise;
    await assert.rejects(freeze(), { message: 'MEMBER_CLOSING' });
    await f.pool.query(
      "update member_closure_requests set attempt_until=clock_timestamp()-interval '1 second'",
    );
    assert.match((await f.remove()).close_issue, /余额/);
    assert.equal((await freeze()).state, 'frozen');
    release.resolve();
    assert.match((await child.done()).close_issue, /余额/);
    await assert.rejects(f.remove(), { message: 'REFUND_PENDING' });
  } finally {
    release.resolve();
    await child.kill();
  }
});
