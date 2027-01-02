// Use only the disposable fixture, not DATABASE_URL or user data. The input is the old
// schema.prisma from the dispatch commit, never a dump of the daily lab.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { database, prisma, schema } from './matrix-collection.fixture.mjs';
import { device } from './matrix-workstation.cases.mjs';
import { legacyInput, checkUpgraded } from './matrix-station-upgrade.cases.mjs';
import { backfillProfiles } from './matrix-profile.backfill.mjs';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const {
  MatrixPairingService,
  MatrixDevices,
} = require('../apps/backend/dist/libraries/nestjs-libraries/src/matrix/devices');
const old = process.env.MATRIX_TEST_BASE_SCHEMA;
assert.ok(
  old && readFileSync(old, 'utf8').includes('model MatrixWorkstation {'),
  'provide MATRIX_TEST_BASE_SCHEMA',
);
const sql = readFileSync(new URL('./matrix-workstation-profile.sql', import.meta.url), 'utf8');
assert.doesNotMatch(sql, /DROP |TRUNCATE |DELETE FROM /i);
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
await database();
prisma('db', 'push', '--skip-generate', '--schema', old);
const db = new PrismaClient();
const d = device('重装提示');
const org = d.identity.organizationId;
const [a, b] = legacyInput(org, [d.identity.publicKey, device('另一台').identity.publicKey]);
async function upgrade(tx) {
  // Static, checked-in DDL only. Never substitute input or identifiers into the SQL file.
  const statements = sql
    .replace(/^--.*$/gm, '')
    .split(';')
    .map((v) => v.trim())
    .filter(Boolean);
  for (const statement of statements) {
    assert.match(statement, /^(ALTER TABLE|CREATE TABLE|CREATE UNIQUE INDEX) "Matrix/);
    await tx.$executeRawUnsafe(statement);
  }
  return backfillProfiles(tx);
}
try {
  await db.$executeRaw`INSERT INTO "Organization" (id,name,"updatedAt") VALUES (${org},'isolated',NOW()),('org-2','other',NOW())`;
  for (const { pairing: p, workstation: w, audit: e } of [a, b]) {
    await db.$executeRaw`INSERT INTO "MatrixPairing" ("requestId","organizationId","publicKey","deviceName",state,"createdAt") VALUES (${p.requestId},${org},${p.publicKey},${p.deviceName},'BOUND',${p.createdAt})`;
    await db.$executeRaw`INSERT INTO "MatrixWorkstation" (id,"organizationId","identityRef","bindingId","lastSeenAt","disabledAt",epoch,revision) VALUES (${w.id},${org},${w.identityRef},${w.bindingId},${w.lastSeenAt},${w.disabledAt},5,8)`;
    await db.$executeRaw`INSERT INTO "MatrixStationAudit" (id,"organizationId","workstationId",action,"actorId","createdAt") VALUES (${e.id},${org},${w.id},'logout',${w.id},${e.createdAt})`;
  }
  await db.$executeRaw`INSERT INTO "MatrixPairing" ("requestId","organizationId","publicKey","deviceName",state) VALUES ('invalid-profile',${org},'test-invalid',${'机器\u202E01'},'UNBOUND')`;
  await db.$executeRaw`INSERT INTO "MatrixWorkstation" (id,"organizationId","identityRef","bindingId") VALUES ('legacy-4',${org},'test-invalid','invalid-profile')`;
  await db.$executeRaw`INSERT INTO "MatrixWorkstation" (id,"organizationId","identityRef") VALUES ('legacy-3',${org},'no-pair')`;
  await assert.rejects(
    db.$transaction(async (tx) => {
      await upgrade(tx);
      throw Error('rollback fixture');
    }),
    /rollback fixture/,
  );
  assert.match(diff(old), /empty migration/);
  assert.equal(await db.$transaction(upgrade), 4);
  assert.match(diff(schema), /empty migration/);
  assert.equal(await db.$transaction(backfillProfiles), 0);
  const ws = await db.matrixWorkstation.findMany({ orderBy: { id: 'asc' } });
  const devices = new MatrixDevices(db),
    pairing = new MatrixPairingService(db);
  const user = await db.user.create({
    data: {
      email: 'local-admin@example.test',
      providerName: 'LOCAL',
      activated: true,
      timezone: 0,
      organizations: {
        create: { organizationId: org, role: 'ADMIN', matrixSessionId: 'test-session' },
      },
    },
    include: { organizations: true },
  });
  const admin = {
    id: user.id,
    memberId: user.organizations[0].id,
    sessionId: 'test-session',
    role: 'ADMIN',
    orgId: org,
    exp: Date.now() / 1000 + 600,
  };
  checkUpgraded(ws, await devices.overview(admin));
  assert.ok(ws.every((w) => w.firstBoundAtUnknown && w.firstBoundAt === null));
  assert.match(ws[3].displayName, /^工作站-[a-f0-9]{8}$/);
  const [first, disabled] = ws;
  assert.ok(disabled.disabledAt);
  await assert.rejects(
    db.matrixWorkstation.update({
      where: { id: disabled.id },
      data: { displayNameKey: first.displayNameKey },
    }),
    { code: 'P2002' },
  );
  await db.matrixWorkstation.create({
    data: {
      organizationId: 'org-2',
      identityRef: 'cross',
      displayName: first.displayName,
      displayNameKey: first.displayNameKey,
    },
  });
  await devices.manage(admin, 'unbind', {
    workstationId: first.id,
    revision: String(first.revision),
  });
  const p = await pairing.handle('apply', d.apply);
  await devices.manage(admin, 'approve', { requestId: p.requestId, code: p.code });
  const ch = await pairing.handle('challenge', { ...d.identity, loginId: randomUUID() });
  const login = await pairing.handle('complete', d.proof(ch));
  assert.equal(login.workstationId, first.id);
  const fresh = await db.matrixWorkstation.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(fresh.firstBoundAt, null);
  assert.ok(fresh.firstBoundAtUnknown && fresh.lastBoundAt);
  assert.equal(fresh.displayName, first.displayName);
  assert.ok(
    (await db.matrixWorkstation.findUniqueOrThrow({ where: { id: disabled.id } })).disabledAt,
  );
  console.log(
    'PASS old same names, unknown first binding after rebind, disabled preservation, cross-org uniqueness, rollback, backfill replay and empty schema diff',
  );
} finally {
  await db.$disconnect();
}
