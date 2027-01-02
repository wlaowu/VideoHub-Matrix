// Disposable rehearsal only. Generate SQL in memory from the actual baseline.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { database, prisma, schema, api } from './matrix-collection.fixture.mjs';

const previous = '1fc51f6c23d56308c99123584fa43e8ddfbd1b0d';
const dir = mkdtempSync(join(tmpdir(), 'matrix-upgrade-'));
const v3 = join(dir, 'v3.prisma');
const v4 = join(dir, 'v4.prisma');
const script = join(dir, 'increment.sql');
const run = (sql) => {
  writeFileSync(script, 'BEGIN;\n' + sql + '\nCOMMIT;\n');
  prisma('db', 'execute', '--file', script, '--schema', schema);
};
const difference = (from, to) =>
  prisma('migrate', 'diff', ...from, '--to-schema-datamodel', to, '--script');
const live = ['--from-schema-datasource', schema];
try {
  await database();
  writeFileSync(v3, execFileSync('git', ['show', previous + ':server/' + schema]));
  writeFileSync(
    v4,
    execFileSync('git', ['show', '62e080530b6dc17eb34b4374f61e0537f188bbee:server/' + schema]),
  );
  run(difference(['--from-empty'], v3));
  run(`INSERT INTO "Organization" (id,name,"updatedAt") VALUES ('org','existing',NOW());`);

  run(`INSERT INTO "MatrixSourceAccount" (id,"keyVersion","accountRate","endpointRate") VALUES ('account','one',1,1);
   INSERT INTO "MatrixSourcePolicy" ("organizationId","accountId",version,"batchId") VALUES ('org','account','p1','b1');
   INSERT INTO "MatrixSourceCreator" ("organizationId",platform,"creatorUid","lastSeen") VALUES ('org','douyin','00001',NOW());
   INSERT INTO "MatrixSourceOrder" (id,"organizationId","accountId","queryKey","batchId","policyVersion",endpoint,params,position) VALUES ('old','org','account','query','b1','p1','mock.creator.page','{}','{}');`);
  const incremental = difference(live, schema);
  assert.match(incremental, /CREATE TABLE "MatrixCatalogWork"/);
  assert.doesNotMatch(incremental, /DROP |TRUNCATE |DELETE FROM /i);
  assert.throws(() => run(incremental + '\nSELECT 1/0;'));
  assert.match(difference(live, v3), /empty migration/);
  // Replay catalog -> pairing -> discovery. A direct v3 -> current push
  // encounters the workstation uniqueness warnings, never accept data loss.
  prisma('db', 'push', '--skip-generate', '--schema', v4);
  assert.match(difference(live, v4), /empty migration/);
  const pairing = readFileSync(new URL('./matrix-workstation.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(pairing, /DROP |TRUNCATE |DELETE FROM /i);
  run(pairing);
  prisma('db', 'push', '--skip-generate', '--schema', schema);
  assert.throws(() => run(incremental));

  const remaining = difference(live, schema);
  assert.match(remaining, /empty migration/);
  run(remaining);
  const { app, db } = await api(false);
  try {
    assert.equal(
      (await db.matrixSourceOrder.findUniqueOrThrow({ where: { id: 'old' } })).queryKey,
      'query',
    );
    const legacy = await db.matrixSourceCreator.findFirstOrThrow({ include: { profile: true } });
    assert.equal(legacy.creatorUid, '00001');
    assert.equal(legacy.profile, null);
    assert.equal(legacy.blocked, false);
    assert.equal(legacy.screening, 'PENDING');
    assert.equal(await db.matrixCatalogWork.count(), 0);
    console.log('PASS v3 到 v4 升级保留原单和博主，增量故障整笔回滚，重复 DDL 拒绝');
  } finally {
    await app.close();
  }
} finally {
  rmSync(dir, { force: true, recursive: true });
}
