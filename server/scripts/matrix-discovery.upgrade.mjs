// Rehearse a 01-02 database upgrade in a disposable local container only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { database, prisma, schema } from './matrix-collection.fixture.mjs';
const base = '9060cbf6b26b47575095abc8baf3f0f8061f4303';
const dir = mkdtempSync(join(tmpdir(), 'matrix-discovery-upgrade-'));
const old = join(dir, 'before.prisma');
const sql = join(dir, 'changes.sql');
function run(text) {
  writeFileSync(sql, 'BEGIN;\n' + text + '\nCOMMIT;');
  prisma('db', 'execute', '--schema', schema, '--file', sql);
}
function diff(from, to) {
  return prisma('migrate', 'diff', ...from, '--to-schema-datamodel', to, '--script');
}
try {
  const previous = process.env.MATRIX_TEST_BASE_SCHEMA;
  writeFileSync(
    old,
    previous
      ? (await import('node:fs')).readFileSync(previous)
      : execFileSync('git', ['show', base + ':server/' + schema]),
  );
  await database();
  run(diff(['--from-empty'], old));
  run(`INSERT INTO "Organization" (id,name,"updatedAt") VALUES ('existing','prior',now());
 INSERT INTO "MatrixSourceAccount" (id,"keyVersion","accountRate","endpointRate") VALUES ('acct','v1',1,1);
 INSERT INTO "MatrixSourcePolicy" ("organizationId","accountId",version,"batchId") VALUES ('existing','acct','p1','b1');
 INSERT INTO "MatrixSourceCreator" ("organizationId",platform,"creatorUid","lastSeen") VALUES ('existing','douyin','00101',now());
 INSERT INTO "MatrixCatalogProfile" ("organizationId",platform,"creatorUid","secUserId","displayName") VALUES ('existing','douyin','00101','Sec_1','旧博主');
 INSERT INTO "MatrixCatalogWork" ("organizationId",platform,"creatorUid","workId",title,"publishedAt","durationMs","firstPage","itemIndex") VALUES ('existing','douyin','00101','0000001234567890123456','保留',now(),1000,1,0);`);
  const live = ['--from-schema-datasource', schema];
  const delta = diff(live, schema);
  assert.match(delta, /CREATE TABLE "MatrixCatalogIssue"/);
  for (const table of [
    'MatrixDiscoveryWork',
    'MatrixCreatorAssessment',
    'MatrixDiscoveryReservation',
  ])
    assert.ok(delta.includes('CREATE TABLE "' + table + '"'));
  assert.match(delta, /"gapCoveredAt"/);
  assert.match(delta, /"probeExecutionId"/);
  assert.doesNotMatch(delta.replaceAll('DROP NOT NULL', ''), /DROP |TRUNCATE |DELETE FROM /i);
  assert.throws(() => run(delta + '\nSELECT 1/0;'));
  assert.match(diff(live, old), /empty migration/);
  run(delta);
  assert.throws(() => run(delta));
  assert.match(diff(live, schema), /empty migration/);
  run(
    `DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM "MatrixCatalogWork" w JOIN "MatrixSourceCreator" c USING ("organizationId",platform,"creatorUid") WHERE w.title='保留' AND w."workId"='0000001234567890123456' AND c."firstSource" IS NULL) THEN RAISE EXCEPTION 'legacy record missing'; END IF; END $$;`,
  );
  console.log(
    'PASS .11 旧库增量 SQL 无删表删列，故障整笔回滚，重算为空，旧长 ID 与标题保留，历史来源未臆造',
  );
} finally {
  rmSync(dir, { force: true, recursive: true });
}
