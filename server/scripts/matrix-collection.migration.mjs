// Disposable rehearsal only. Generate SQL in memory from the actual baseline.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { database, prisma, schema, api } from './matrix-collection.fixture.mjs';

const base = 'a252a3a17dd5aeb199366c7105ebc777c478be7c';
const dir = mkdtempSync(join(tmpdir(), 'matrix-upgrade-'));
const old = join(dir, 'baseline.prisma');
const script = join(dir, 'increment.sql');
const run = (sql) => {
  writeFileSync(script, 'BEGIN;\n' + sql + '\nCOMMIT;\n');
  prisma('db', 'execute', '--file', script, '--schema', schema);
};
const difference = (from, to) =>
  prisma('migrate', 'diff', ...from, '--to-schema-datamodel', to, '--script');
const live = ['--from-schema-datasource', schema];
try {
  writeFileSync(old, execFileSync('git', ['show', base + ':server/' + schema]));
  await database();
  const delta = difference(['--from-schema-datamodel', old], schema);
  assert.match(delta, /CREATE TABLE "MatrixSourceOrder"/);
  assert.doesNotMatch(delta, /DROP |TRUNCATE |DELETE FROM /i);
  run(difference(['--from-empty'], old));
  run(`INSERT INTO "Organization" (id,name,"updatedAt") VALUES ('org','existing',NOW());
       INSERT INTO "MatrixWorkstation" (id,"organizationId","identityRef","sessionId") VALUES ('device','org','proof','old-session');`);
  assert.throws(() => run(delta + '\nSELECT 1/0;'));
  assert.match(difference(live, old), /empty migration/);
  run(delta);
  assert.throws(() => run(delta), '重复提交原始 DDL 应失败且不改数据');
  const remaining = difference(live, schema);
  assert.match(remaining, /empty migration/);
  run(remaining);
  const { app, db } = await api(false);
  try {
    const row = await db.matrixWorkstation.findUniqueOrThrow({ where: { id: 'device' } });
    assert.equal(row.sessionId, 'old-session');
    assert.equal(row.lastSeenAt, null);
    assert.equal(await db.matrixSourceOrder.count(), 0);
    console.log('PASS 空库建基线、增量故障整笔回滚、升级保留旧会话、重复原 SQL 安全拒绝、重算为空');
  } finally {
    await app.close();
  }
} finally {
  rmSync(dir, { force: true, recursive: true });
}
