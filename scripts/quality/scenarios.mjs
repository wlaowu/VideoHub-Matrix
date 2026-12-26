import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { commandSchema, snapshotSchema } from '../../desktop/contracts/workstation.ts';
import { decodeWorks, sampleIds } from './identifiers.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Only fixture IDs are served. No application routes or live provider requests.
async function readProvider(ids) {
  const server = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // The archive stores decimal strings. Exercise unquoted provider tokens too.
    const rows = ids.map((id) => '{"id":' + (id.startsWith('0') ? JSON.stringify(id) : id) + '}');
    res.end('{"rows":[' + rows.join(',') + ']}');
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const response = await fetch('http://127.0.0.1:' + server.address().port, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    return decodeWorks(await response.text());
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

function desktopRoundTrip(ids) {
  for (const id of ids) commandSchema.parse({ type: 'start', id, total: 600 });
  const args = [
    'desktop/scripts/cargo.mjs',
    'test',
    '--locked',
    '-p',
    'videohub-matrix-daemon',
    '--test',
    'recovery',
    'decimal_ids_survive_daemon_ipc_and_sqlite_reopen',
    '--',
    '--exact',
    '--show-output',
  ];
  const { PATH, HOME, CARGO_HOME, RUSTUP_HOME, RUSTUP_TOOLCHAIN } = process.env;
  const output = execFileSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    env: {
      PATH,
      HOME,
      CARGO_HOME,
      RUSTUP_HOME,
      RUSTUP_TOOLCHAIN,
      CARGO_NET_OFFLINE: 'true',
      MATRIX_TEST_WORK_IDS: JSON.stringify(ids),
    },
  });
  const lines = [...output.matchAll(/^MATRIX_TEST_SNAPSHOT=(.+)$/gm)];
  assert.equal(lines.length, 1, 'Rust test did not return a unique snapshot');
  return snapshotSchema.parse(JSON.parse(lines[0][1]));
}

async function prepareIds(db) {
  const archived = sampleIds();
  assert.equal(archived.length, 40);
  assert.equal(new Set(archived).size, 26);
  const expected = [...archived, '00123', '9007199254740992', '9007199254740993'];
  const rows = await readProvider(expected);
  assert.deepEqual(rows, expected);
  const stored = await db.$transaction(async (tx) => {
    await tx.$executeRaw`CREATE TEMP TABLE probe_works (position int PRIMARY KEY, work_id text NOT NULL) ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO probe_works SELECT ord, work_id
       FROM unnest(${rows}::text[]) WITH ORDINALITY AS input(work_id, ord)`;
    return tx.$queryRaw`SELECT work_id FROM probe_works ORDER BY position`;
  });
  const ids = stored.map((row) => row.work_id);
  assert.deepEqual(ids, expected);
  return ids;
}

function verifyRestoredIds(ids) {
  const restored = desktopRoundTrip([...new Set(ids)]);
  const actual = restored.tasks.map((task) => task.id);
  assert.deepEqual(actual, [...new Set(ids)]);
  const workbook = execFileSync('python3', ['-I', 'scripts/quality/workbook.py'], {
    cwd: root,
    encoding: 'utf8',
    input: JSON.stringify(actual),
    env: { PATH: process.env.PATH },
  });
  assert.deepEqual(JSON.parse(workbook), actual);
  console.log(
    'PASS · T04 · 40 rows, 26 work IDs + 3 controls · HTTP, PostgreSQL, Rust IPC restart, SQLite and XLSX',
  );
  return restored.tasks[0].id;
}

// Only called by the disposable database harness. Protected writes go through
// the S3 service; counters and the receipt ledger replace unimplemented effects.
export async function verifyScenarios(db, devices) {
  const ids = await prepareIds(db);
  const account = await db.matrixCollectionAccount.create({
    data: {
      organization: { create: { name: 'T05 probe' } },
      capacity: 2,
      cardRef: 't05-card',
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const activate = (id) => devices.activate(account.id, account.cardRef, id);
  const old = await activate('old');
  const next = await activate('next');
  const author = { platform: 'douyin', creatorUid: '0001234567890123456789' };
  const assignment = await devices.assign(account.id, author, old.workstationId);
  const other = await devices.assign(
    account.id,
    { ...author, creatorUid: '009' },
    old.workstationId,
  );
  const gate = (actor, task, write) => devices.withAssignment(actor, task.assignmentId, write);
  await db.$executeRaw`CREATE TABLE probe_request (
    request_id text PRIMARY KEY, assignment_id text NOT NULL, work_id text NOT NULL, receipt text
  )`;
  await gate(old, assignment, async (tx, creator) => {
    assert.deepEqual(creator, author);
    await tx.$executeRaw`INSERT INTO probe_request VALUES ('R17', ${assignment.assignmentId}, ${ids[0]}, NULL)`;
  });

  const moved = await devices.assign(
    account.id,
    author,
    next.workstationId,
    assignment.assignmentId,
  );
  assert.notEqual(moved.assignmentId, assignment.assignmentId);
  const recovered = verifyRestoredIds(ids);
  assert.equal(recovered, ids[0]);

  const effects = [];
  const perform = (actor, task, operation) =>
    gate(actor, task, async () => {
      effects.push(operation);
    });
  for (const operation of ['claim', 'charge', 'ingest', 'clean', 'publish']) {
    await assert.rejects(perform(old, assignment, operation), { status: 403 });
  }
  await assert.rejects(perform(old, moved, 'use-new-assignment'), { status: 403 });
  await assert.rejects(
    devices.assign(account.id, author, old.workstationId, assignment.assignmentId),
    {
      status: 409,
    },
  );
  assert.deepEqual(effects, []);

  // A trusted receipt can only complete the original probe record. No old-device
  // callback is granted a new write permission by this bookkeeping operation.
  const attach = (original, receipt) =>
    db.$executeRaw`UPDATE probe_request SET receipt = ${receipt}
      WHERE request_id = 'R17' AND work_id = ${recovered}
        AND assignment_id = ${original} AND receipt IS NULL`;
  assert.equal(await attach(moved.assignmentId, 'wrong'), 0);
  assert.equal(await attach(assignment.assignmentId, 'I4'), 1);
  assert.equal(await attach(assignment.assignmentId, 'I4'), 0);
  assert.equal(await attach(assignment.assignmentId, 'conflict'), 0);
  assert.deepEqual(await db.$queryRaw`SELECT * FROM probe_request`, [
    {
      request_id: 'R17',
      assignment_id: assignment.assignmentId,
      work_id: recovered,
      receipt: 'I4',
    },
  ]);
  await perform(old, other, 'other-continued');
  await perform(next, moved, 'new-owner');
  await devices.revoke(account.id, old.workstationId);
  await assert.rejects(perform(old, other, 'revoked'), { status: 403 });
  const renewed = await activate('old');
  await assert.rejects(perform(renewed, other, 'released'), { status: 403 });
  await assert.rejects(perform(renewed, assignment, 'transferred'), { status: 403 });
  await perform(next, moved, 'new-owner-still-valid');
  assert.deepEqual(effects, ['other-continued', 'new-owner', 'new-owner-still-valid']);
  console.log(
    'PASS · T05 · stale writes blocked, original receipt deduplicated, other work preserved, revoke and reactivation verified',
  );
}
