import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { database, prisma, schema, api } from './matrix-collection.fixture.mjs';

const dir = mkdtempSync(join(tmpdir(), 'matrix-station-'));
const old = join(dir, 'before.prisma');
const paired = join(dir, 'paired.prisma');
const run = (sql) => {
  const file = join(dir, 'transaction.sql');
  writeFileSync(file, 'BEGIN;\n' + sql + '\nCOMMIT;');
  prisma('db', 'execute', '--file', file, '--schema', schema);
};
const diff = (target) =>
  prisma(
    'migrate',
    'diff',
    '--from-schema-datasource',
    schema,
    '--to-schema-datamodel',
    target,
    '--script',
  );
try {
  writeFileSync(
    old,
    execFileSync('git', ['show', '59db404135c5630e8a57792f02e923018052702e:server/' + schema]),
  );
  writeFileSync(
    paired,
    execFileSync('git', ['show', '819edfbf94e223cd93970fc5e9c0a50e55cbda4d:server/' + schema]),
  );
  const sql = readFileSync(new URL('./matrix-workstation.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(sql, /DROP |TRUNCATE |DELETE FROM /i);
  await database();
  prisma('db', 'push', '--skip-generate', '--schema', old);
  run(`INSERT INTO "Organization" (id,name,"updatedAt") VALUES ('a','A',NOW());
 INSERT INTO "MatrixWorkstation" (id,"organizationId","identityRef","disabledAt") VALUES ('old','a','legacy',NOW());`);
  assert.throws(() => run(sql + '\nSELECT 1/0;'));
  assert.match(diff(old), /empty migration/);
  run(sql);
  assert.throws(() => run(sql));
  // First verify the exact model delivered with the workstation SQL. Then
  // apply the discovery extension and check today's model and constraints.
  assert.match(diff(paired), /empty migration/);
  const discovery = diff(schema);
  assert.match(discovery, /CREATE TABLE "MatrixDiscoveryWork"/);
  assert.doesNotMatch(discovery.replaceAll('DROP NOT NULL', ''), /DROP |TRUNCATE |DELETE FROM /i);
  assert.throws(() => run(discovery + '\nSELECT 1/0;'));
  assert.match(diff(paired), /empty migration/);
  run(discovery);
  assert.match(diff(schema), /empty migration/);
  const { app, db } = await api(false);
  try {
    const row = await db.matrixWorkstation.findUniqueOrThrow({ where: { id: 'old' } });
    assert.ok(row.disabledAt);
    assert.equal(row.tokenHash, null);
    assert.equal(row.revision, 0n);
    assert.equal(await db.matrixPairing.count(), 0);
    await db.organization.create({ data: { id: 'b', name: 'B' } });
    await db.matrixPairing.create({
      data: {
        requestId: 'foreign',
        organizationId: 'b',
        publicKey: 'local-only',
        deviceName: 'B',
        state: 'APPROVED',
      },
    });
    await assert.rejects(
      db.matrixWorkstation.update({ where: { id: 'old' }, data: { bindingId: 'foreign' } }),
      { code: 'P2003' },
    );
    console.log('PASS 临时基线库故障整笔回滚、增量升级、重复 DDL 拒绝、旧禁用保留、模型无差异');
  } finally {
    await app.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
