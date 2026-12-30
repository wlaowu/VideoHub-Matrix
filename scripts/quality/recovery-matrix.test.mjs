// Exercise the same disposable workspace across two fresh runtimes.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { withRecoveryFixture } from './recovery-fixture.mjs';

const uid = '00012345678901234567890123456789';
const a = 'WS-01',
  b = 'WS-02';

async function beforeRestart({ desktop, admin }) {
  const s = await desktop(a);
  assert.equal(s.stations.length, 2);
  assert(!s.finance && !s.orders);
  await desktop(a, 'disable', { station: b }, 403);
  await desktop(a, 'claim', { uid: 1 }, 400);
  await desktop(a, 'settings', { autoCollect: false });
  const first = await desktop(a, 'claim', { uid });
  const creator = first.creators.find((c) => c.uid === uid);
  assert.equal(creator.owner, a);
  const duplicate = await desktop(b, 'claim', { uid });
  assert(duplicate.message.includes(a));
  assert.equal(duplicate.jobs.length, 0);
  assert.equal((await admin()).packets, 0);
  await desktop(a, 'disconnect');
  const old = { uid, assignmentId: creator.assignmentId };
  await admin('transfer', { ...old, station: b });
  await admin('transfer', { ...old, station: a }, 409);
  await desktop(a, 'connect');
  await sleep(1300);
  await desktop(a, 'collectCreator', old, 409);
  const current = (await desktop(b)).creators.find((c) => c.uid === uid);
  assert.equal(current.owner, b);
  const action = { uid, assignmentId: current.assignmentId };
  await desktop(b, 'collectCreator', action);
  await desktop(b, 'collectCreator', action);
  const state = await admin();
  assert.equal(state.packets, 1);
  assert.equal(state.jobs[0].done, 1);
  assert.equal(state.orders[0].estimate, '1800');
  await admin('disable', { station: a });
  await desktop(a, 'claim', { uid: '222' }, 409);
  await admin('enable', { station: a });
  const policy = {
    daily: '2000',
    monthly: '30000',
    accountRate: 20,
    endpointRate: 10,
    paused: false,
  };
  await admin('policy', { ...policy, daily: '-1' }, 400);
  await admin('policy', policy);
  await desktop(a, 'collect', undefined, 409);
  assert.equal((await admin()).packets, 1);
  await admin('policy', { ...policy, daily: null });
  await sleep(1200);
  await desktop(a, 'search', { query: '短剧', source: 'HOT' });
  const hit = (await desktop(a)).creators.find((c) => c.sources.includes('HOT'));
  assert.equal(hit.owner, null);
  await desktop(a, '402');
  const pending = (await admin()).orders.find((o) => o.state === 'REVIEW');
  assert(pending);
  const evidence = { executionId: pending.executionId, amount: '0', evidence: 'SIM-1' };
  await admin('charge', evidence);
  await admin('charge', evidence);
  await admin('charge', { ...evidence, amount: '1' }, 409);
  assert.equal((await desktop(a)).jobs.find((j) => j.id === pending.requestId).settled, true);
  assert.equal((await admin()).jobs.find((j) => j.id === pending.requestId).settled, true);
  assert.equal(
    (await admin()).orders.find((o) => o.executionId === pending.executionId).actual,
    '0',
  );
  await admin('balance');
  await sleep(2100);
  await admin('disable', { station: a });
}
async function afterRestart({ desktop, admin }) {
  const data = await admin();
  assert.equal(data.creators.find((c) => c.uid === uid).owner, b);
  assert(data.stations.find((s) => s.name === a).disabled);
  assert.equal(data.finance.monthly, '30000');
  assert.equal(data.packets, 4);
  assert.equal(data.orders.length, 4);
  assert.equal(data.jobs.length, 4);
  assert.equal((await desktop(b)).jobs[0].uid, uid);
  await admin('enable', { station: a });
  assert.equal((await desktop(a)).settings.autoCollect, false);
  await desktop(a, 'settings', { autoCollect: true });
  await desktop(a, 'claim', { uid: '0099' });
  await desktop(a, 'claim', { uid: '0099' });
  assert.equal((await admin()).packets, 5);
}

// A fresh process tears down the API, Redis, PostgreSQL and both Rust workers.
// Only this test's private directory survives the restart.
async function run(phase, profile) {
  const child = fork(new URL(import.meta.url), [phase], {
    cwd: profile,
    execArgv: [],
    env: { PATH: process.env.PATH, HOME: profile, TMPDIR: tmpdir() },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const done = once(child, 'exit');
  const deadline = setTimeout(() => child.kill('SIGTERM'), 30000);
  let ready = false;
  child.once('message', (message) => {
    ready = message === 'ready';
    clearTimeout(deadline);
  });
  try {
    const [code] = await done;
    assert(ready, 'isolated fixture not ready');
    assert.equal(code, 0, phase);
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
}

if (process.send && ['before', 'after'].includes(process.argv[2])) {
  const verify = process.argv[2] === 'before' ? beforeRestart : afterRestart;
  await withRecoveryFixture(async (fixture) => {
    process.send('ready');
    await verify(fixture);
  }, process.cwd());
} else {
  const profile = mkdtempSync(join(tmpdir(), 'matrix-restore-'));
  try {
    await run('before', profile);
    await run('after', profile);
    console.log('PASS two workstations, transfer, charges, budgets, disable and full restart');
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}
