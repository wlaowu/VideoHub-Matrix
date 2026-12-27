// Runs only on a private test profile. Never point the tests at an active workstation.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const profile = mkdtempSync(join(tmpdir(), 'matrix-restore-'));
const port = 5499;
const origin = 'http://127.0.0.1:' + port;
const uid = '00012345678901234567890123456789';
const desktop = async (station, action = 'state', body, expected = 200) => {
  const res = await fetch(origin + '/__recovery/' + action + '?station=' + station, {
    method: action === 'state' ? 'GET' : 'POST',
    headers: { origin, 'x-matrix-lab': '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, expected, action + ' ' + res.status);
  return res.json();
};
const admin = (action = 'state', data, expected = 200) =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: join(homedir(), '.cache', 'videohub-matrix', 'admin-' + port + '.sock'),
        method: action === 'state' ? 'GET' : 'POST',
        path: '/' + action,
      },
      async (res) => {
        try {
          let value = '';
          for await (const chunk of res) value += chunk;
          assert.equal(res.statusCode, expected, action + ' ' + res.statusCode);
          resolve(JSON.parse(value));
        } catch (e) {
          reject(e);
        }
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(data));
  });
async function run(test) {
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import {runLab} from './scripts/quality/recovery-dev.mjs'; await runLab(${port}, undefined, process.argv[1]);`,
      profile,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const done = once(child, 'exit');
  let ready = false;
  child.stdout.on('data', (d) => {
    if (d.toString().includes(origin)) ready = true;
  });
  try {
    for (let i = 0; i < 300 && !ready && child.exitCode === null; i++) await sleep(100);
    assert(ready, 'isolated host not ready');
    await test();
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await done;
  }
}
const a = 'WS-01',
  b = 'WS-02';
try {
  await run(async () => {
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
  });
  await run(async () => {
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
  });
  console.log('PASS two workstations, transfer, charges, budgets, disable and full restart');
} finally {
  rmSync(profile, { recursive: true, force: true });
}
