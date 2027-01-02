import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../server/', import.meta.url));
const probeDir = dirname(fileURLToPath(import.meta.url));
assert.ok(
  dirname(dirname(probeDir)) === join(root, '..', 'artifacts'),
  'Use run.sh from a copy in artifacts/<new-run>/catalog.',
);
const require = createRequire(join(root, 'package.json'));
const log = (caseName, detail) => console.log(JSON.stringify({ caseName, ...detail }));
assert.equal(process.env.DATABASE_URL, undefined);
assert.equal(process.env.REDIS_URL, undefined);
assert.equal(process.env.HOME, process.cwd());
assert.equal(process.env.TMPDIR, process.cwd());
assert.ok(process.cwd().startsWith(fileURLToPath(new URL('lab.', import.meta.url))));

// Compare the JS actually loaded by the local lab with in-memory TS output. No build writes.
function compareCode() {
  const ts = require('typescript');
  const file = join(root, 'apps/backend/tsconfig.build.json');
  const { options, fileNames } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(file, ts.sys.readFile).config,
    ts.sys,
    dirname(file),
  );
  const program = ts.createProgram({
    rootNames: fileNames,
    options: { ...options, incremental: false, declaration: false },
  });
  const list = [];
  for (const src of program.getSourceFiles()) {
    if (
      !src.fileName.startsWith(root) ||
      !src.fileName.includes('/src/matrix/') ||
      !/\/(collection|devices|recovery)\/|collection.controller|workstation.adapter/.test(
        src.fileName,
      )
    )
      continue;
    program.emit(src, (dest, content) => {
      if (!dest.endsWith('.js')) return;
      const built = readFileSync(dest, 'utf8');
      const current = content.replaceAll(
        '@gitroom/nestjs-libraries/',
        '../../../../libraries/nestjs-libraries/src/',
      );
      assert.ok(current === built, 'Stale dist file ' + dest);
      list.push(src.fileName.split('/src/matrix/').at(-1));
    });
  }
  for (const p of [
    'collection.controller.ts',
    'collection/catalog.ts',
    'collection/receipts.ts',
    'collection/orders.ts',
    'devices/index.ts',
  ])
    assert.ok(list.includes(p), p);
  log('source-match', { files: list.sort(), typescript: ts.version });
}
compareCode();

// Reuse the PM-20261228-006 server audit's isolated loopback containers and Matrix API harness.
const { api, database, domain, schema, wire } = await import(
  '../../../server/scripts/matrix-collection.fixture.mjs'
);
const { setCatalogPolicy } = await import(
  '../../../server/scripts/matrix-collection.catalog-fixture.mjs'
);
await database();
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/collection');
assert.equal(new URL(process.env.REDIS_URL).hostname, '127.0.0.1');
copyFileSync(join(root, schema), 'schema.prisma');
execFileSync(
  process.execPath,
  [
    join(root, 'node_modules/prisma/build/index.js'),
    'db',
    'push',
    '--skip-generate',
    '--schema',
    'schema.prisma',
  ],
  { stdio: 'pipe' },
);
const { app, db, call } = await api();
app.useLogger(false);
const { profile, first, last } = wire.catalog;
const billing = app.get(domain('collection').SourceBilling);
const auth = (a, body, status = 201) => call(a, 'collection/authorize', body, status);
const save = (a, body, status = 200) => call(a, 'collection/receipts', body, status);
const lookup = (a, body, status = 200) =>
  call(a, 'collection/receipts/' + body.receiptId, undefined, status);
const read = (a, grant) => call(a, 'collection/requests/' + grant.requestId);
function page({ requestId, orderId, executionId }, data, suffix = '') {
  return {
    version: 1,
    requestId,
    orderId,
    executionId,
    receiptId: 'rcpt-' + requestId + suffix,
    outcome: 'PAGE',
    providerRequestId: 'test-' + requestId,
    ...data,
  };
}
async function create(id) {
  await db.organization.create({ data: { id, name: 'Test-' + id } });
  await db.matrixSourceAccount.create({
    data: {
      id,
      keyVersion: 'k1',
      upper: 2000n,
      price: 1800n,
      balance: 20000000n,
      accountRate: 100,
      endpointRate: 100,
      policies: { create: { organizationId: id, version: 'p1', batchId: 'batch-1' } },
    },
  });
  async function register(identityRef) {
    const proof = { organizationId: id, identityRef };
    return { ...proof, ...(await call(proof, 'workstations/register', { version: 1 })) };
  }
  const a = await register('A'),
    b = await register('B');
  assert.equal((await save(a, page(await auth(a, profile.intent), profile.page))).result, 'ACK');
  const { assignment } = await call(a, wire.creators.claim.path, wire.creators.claim.request);
  return { a, b, assignmentId: assignment.assignmentId };
}
async function twoAttempts(id) {
  const { a, b, assignmentId } = await create(id);
  const firstGrant = await auth(a, { ...first.intent, assignmentId });
  assert.equal((await save(a, page(firstGrant, first.page))).result, 'ACK');
  await setCatalogPolicy(db, id, first.intent.params.creatorUid, { screening: 'PASSED' });
  const grant = await auth(a, { ...last.intent, assignmentId });
  const { orderId, executionId, requestId } = grant;
  const timeout = { ...wire.edge.timeout.request, orderId, executionId, requestId };
  assert.equal((await save(a, timeout)).result, 'ACK');
  mock.timers.tick(300100);
  await billing.verifyMissing(id, executionId, {
    localMissing: true,
    cacheMissing: true,
    chargeUnknown: true,
  });
  assert.equal((await read(a, grant)).decision, 'RECOVERY_ELIGIBLE');
  const retry = { ...wire.recovery.request, orderId, previousExecutionId: executionId };
  const second = await auth(a, retry);
  assert.equal(second.orderId, orderId);
  assert.notEqual(second.executionId, executionId);
  return { id, a, b, firstGrant, grant, second, timeout, retry, orderId, assignmentId };
}

// Snapshot real database rows, including already accepted history. Never print identifying data.
async function snapshot(id) {
  const readRows = (table, key) =>
    db[table].findMany({ where: { organizationId: id }, orderBy: { [key]: 'asc' } });
  return {
    creators: await readRows('matrixSourceCreator', 'creatorUid'),
    profiles: await readRows('matrixCatalogProfile', 'creatorUid'),
    works: await readRows('matrixCatalogWork', 'workId'),
    attempts: await readRows('matrixSourceAttempt', 'requestId'),
    orders: await readRows('matrixSourceOrder', 'id'),
    conflicts: await readRows('matrixSourceConflict', 'id'),
    receipts: await readRows('matrixSourceReceipt', 'receiptId'),
    requests: await readRows('matrixSourceRequest', 'requestId'),
    recovery: await readRows('matrixTikHubRecovery', 'executionId'),
  };
}
const target = (state, orderId) =>
  state.attempts.filter((x) => x.orderId === orderId).sort((a, b) => a.number - b.number);
const states = (s, oid) => target(s, oid).map((x) => x.state);
const noProgress = { version: 1, code: 'CATALOG_NO_PROGRESS' };
const identityConflict = { version: 1, code: 'IDENTITY_CONFLICT' };
const loop = { ...first.page, nextPosition: { cursor: '100' } };

// nextval survives rollback. Advance only if the expected refusal state, conflict and optional
// creator flag are already visible to a BEFORE INSERT trigger on the final receipt.
async function installProbe() {
  await db.$executeRawUnsafe('CREATE SEQUENCE audit_observed');
  await db.$executeRawUnsafe(`CREATE FUNCTION audit_refusal() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE code text := NEW.confirmation->>'code'; oid_ref text := NEW.evidence->>'orderId';
  BEGIN
    IF code IS NULL THEN RETURN NEW; END IF;
    IF NOT EXISTS (SELECT 1 FROM "MatrixSourceConflict" c WHERE c."organizationId"=NEW."organizationId"
       AND c.reference=oid_ref AND c.code=NEW.confirmation->>'code' AND c."inputHash"=NEW."inputHash")
       THEN RAISE EXCEPTION 'missing conflict'; END IF;
    IF (SELECT count(*) FROM "MatrixSourceAttempt" a WHERE a."organizationId"=NEW."organizationId"
       AND a."orderId"=oid_ref AND a."pageHash" IS NULL AND a.state='REVIEW')
       <> (CASE WHEN code='CATALOG_NO_PROGRESS' THEN 2 ELSE 1 END)
       THEN RAISE EXCEPTION 'missing review'; END IF;
    IF NEW."organizationId"='different-profile' AND code='IDENTITY_CONFLICT' AND NOT EXISTS (SELECT 1 FROM "MatrixSourceCreator" x
       WHERE x."organizationId"=NEW."organizationId" AND x."identityConflict")
       THEN RAISE EXCEPTION 'missing creator flag'; END IF;
    PERFORM nextval('audit_observed');
    RAISE EXCEPTION 'injected final receipt failure';
  END; $$`);
  await db.$executeRawUnsafe(
    'CREATE TRIGGER audit_receipt BEFORE INSERT ON "MatrixSourceReceipt" FOR EACH ROW EXECUTE FUNCTION audit_refusal()',
  );
}
async function rejectAndCompare({ a, b }, body, denial, probeCount) {
  const { organizationId: id } = a,
    { orderId } = body;
  const before = await snapshot(id);
  const baseline = states(before, orderId);
  assert.deepEqual(baseline, probeCount === 1 ? ['TIMEOUT_UNKNOWN', 'IN_FLIGHT'] : ['IN_FLIGHT']);
  const failure = await save(a, body, 503);
  assert.equal(failure.code, 'AUTH_UNAVAILABLE');
  const [probe] = await db.$queryRawUnsafe(
    'SELECT last_value::int AS n, is_called AS hit FROM audit_observed',
  );
  assert.deepEqual(probe, { n: probeCount, hit: true });
  assert.deepEqual(await snapshot(id), before);
  assert.equal((await lookup(a, body, 404)).code, 'NOT_FOUND');
  log(denial.code + '-failure', {
    scenario: id,
    triggerObserved: true,
    response: 503,
    code: failure.code,
    before: baseline,
    rollbackRowsEqual: true,
    receiptLookup: 404,
  });
  await db.$executeRawUnsafe('ALTER TABLE "MatrixSourceReceipt" DISABLE TRIGGER audit_receipt');
  const results = await Promise.all([save(a, body, 409), save(a, body, 409)]);
  for (const result of results) assert.deepEqual(result, denial);
  const after = await snapshot(id);
  assert.deepEqual(
    after.attempts,
    before.attempts.map((x) => (x.orderId === orderId ? { ...x, state: 'REVIEW' } : x)),
  );
  for (const key of ['orders', 'works', 'profiles', 'requests', 'recovery'])
    assert.deepEqual(after[key], before[key]);
  if (id !== 'different-profile') assert.deepEqual(after.creators, before.creators);
  else assert.equal(after.creators[0].identityConflict, true);
  assert.equal(after.conflicts.length, 1);
  assert.equal(after.conflicts[0].reference, orderId);
  assert.equal(after.conflicts[0].code, denial.code);
  assert.equal(after.receipts.length, before.receipts.length + 1);
  const r = after.receipts.find((row) => row.receiptId === body.receiptId);
  assert.deepEqual(r.evidence, body);
  assert.deepEqual(r.confirmation, denial);
  assert.equal(r.inputHash, after.conflicts[0].inputHash);
  assert.equal(r.executionId, body.executionId);
  assert.ok(r.pageHash);
  assert.deepEqual(await lookup(a, body, 409), denial);
  assert.deepEqual(await save(a, body, 409), denial);
  assert.equal((await lookup(b, body, 403)).code, 'STATION_DENIED');
  assert.deepEqual(await snapshot(id), after);
  log(denial.code + '-commit', {
    scenario: id,
    concurrent: [409, 409],
    replay: 409,
    lookup: 409,
    otherStation: 403,
    states: states(after, orderId),
    conflicts: 1,
    newReceipts: 1,
    priorHistoryIntact: true,
    originalEvidence: true,
    catalogPages: after.profiles.find(
      (x) => x.creatorUid === (id === 'mixed-creator' ? '888' : first.intent.params.creatorUid),
    ).catalogPages,
    creatorFlag: after.creators.some((x) => x.identityConflict),
  });
  return after;
}
try {
  log('isolated', {
    node: process.version,
    postgres: (await db.$queryRawUnsafe('SHOW server_version'))[0].server_version,
    redis: 'redis:8.2.10-bookworm',
    nest: require('@nestjs/core/package.json').version,
    prisma: require('@prisma/client/package.json').version,
    loopback: true,
    fixture: 'MatrixApiModule',
    time: new Date().toISOString(),
  });
  await installProbe();
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2032-03-03T04:00:00Z') });
  const ctx = await twoAttempts('page-loop');
  const { id, a, firstGrant, grant, second, timeout, orderId, retry } = ctx;
  const refusal = page(second, loop);
  const held = await rejectAndCompare(ctx, refusal, noProgress, 1);
  assert.deepEqual(await save(a, page(grant, last.page, '-late'), 409), noProgress);
  assert.deepEqual(await save(a, page(second, last.page, '-revised'), 409), noProgress);
  assert.equal((await save(a, timeout)).result, 'ACK');
  for (const x of [grant, second]) assert.equal((await read(a, x)).decision, 'REVIEW');
  assert.equal((await read(a, firstGrant)).decision, 'REUSE');
  assert.notEqual((await auth(a, retry, 200)).decision, 'GRANTED');
  assert.deepEqual(await snapshot(id), held);
  const reopened = await api();
  try {
    assert.deepEqual(
      await reopened.call(a, 'collection/receipts/' + refusal.receiptId, undefined, 409),
      noProgress,
    );
    assert.deepEqual(await reopened.call(a, 'collection/receipts', refusal, 409), noProgress);
    assert.deepEqual(await snapshot(id), held);
  } finally {
    await reopened.app.close();
  }
  log('late-after-hold', {
    lateOriginal: 409,
    revisedRetry: 409,
    timeoutReplay: 'ACK',
    oldPage: 'REUSE',
    sameOrderAttempts: 2,
    newGrant: false,
    lateNewReceipts: 0,
    stateUnchanged: true,
    newApiInstanceReplay: 409,
  });
  await db.$executeRawUnsafe('ALTER TABLE "MatrixSourceReceipt" ENABLE TRIGGER audit_receipt');
  const identity = await create('different-profile');
  const secUserId = 'other-id';
  const alt = await auth(identity.a, {
    ...profile.intent,
    requestId: 'collision',
    params: { ...profile.intent.params, secUserId },
  });
  const clash = page(alt, { ...profile.page, items: [{ ...profile.page.items[0], secUserId }] });
  await rejectAndCompare(identity, clash, identityConflict, 2);
  await db.$executeRawUnsafe('ALTER TABLE "MatrixSourceReceipt" ENABLE TRIGGER audit_receipt');
  const other = await create('mixed-creator');
  const original = await auth(other.a, { ...first.intent, assignmentId: other.assignmentId });
  assert.equal((await save(other.a, page(original, first.page))).result, 'ACK');
  const params = { platform: 'douyin', creatorUid: '888', secUserId: 'other-owner' };
  const creator = await auth(other.a, {
    ...profile.intent,
    requestId: 'contrast-profile',
    params: { platform: params.platform, secUserId: params.secUserId },
  });
  const item = { ...profile.page.items[0], ...params };
  assert.equal(
    (await save(other.a, page(creator, { ...profile.page, items: [item] }))).result,
    'ACK',
  );
  const owner = await call(other.a, wire.creators.claim.path, {
    ...wire.creators.claim.request,
    creatorUid: params.creatorUid,
  });
  const mixed = await auth(other.a, {
    ...first.intent,
    requestId: 'mixed-page',
    params,
    assignmentId: owner.assignment.assignmentId,
  });
  const mixedPage = page(mixed, last.page);
  const compared = await rejectAndCompare(other, mixedPage, identityConflict, 3);
  const fresh = last.page.items[1];
  assert.equal(compared.profiles.find((x) => x.creatorUid === params.creatorUid).catalogPages, 0);
  assert.equal(compared.works.length, 2);
  assert.ok(!compared.works.some((x) => x.workId === fresh.workId));
  assert.equal(
    compared.works.find((x) => x.workId === last.page.items[0].workId).creatorUid,
    first.intent.params.creatorUid,
  );
  const changed = { ...mixedPage, items: [fresh] };
  for (const reply of await Promise.all([save(other.a, changed, 409), save(other.a, changed, 409)]))
    assert.equal(reply.code, 'RECEIPT_CONFLICT');
  const changedState = await snapshot(other.a.organizationId);
  assert.equal(changedState.conflicts.length, 2);
  assert.ok(
    changedState.conflicts.some(
      (x) => x.reference === changed.receiptId && x.code === 'RECEIPT_CONFLICT',
    ),
  );
  assert.deepEqual(changedState.receipts, compared.receipts);
  assert.deepEqual(changedState.attempts, compared.attempts);
  assert.deepEqual(changedState.works, compared.works);
  assert.deepEqual(await lookup(other.a, mixedPage, 409), identityConflict);
  log('mixed-page-old-behavior', {
    validItems: 1,
    conflictingItems: 1,
    savedNewWorks: 0,
    changedSameReceipt: 'RECEIPT_CONFLICT',
    originalReceiptIntact: true,
    changedInputConflicts: 1,
    currentOwnerPreserved: true,
    newCatalogPages: 0,
    meetsQ08: false,
  });
  const ok = await twoAttempts('valid-first');
  assert.equal((await save(ok.a, page(ok.grant, last.page, '-first'))).result, 'ACK');
  const stale = await save(ok.a, page(ok.second, loop, '-late'));
  assert.equal(stale.result, 'EVIDENCE_ONLY');
  const valid = await snapshot(ok.id);
  assert.deepEqual(states(valid, ok.orderId), ['PAGE', 'EVIDENCE']);
  assert.equal(valid.conflicts.length, 0);
  assert.equal(valid.profiles[0].catalogPages, 2);
  assert.equal(valid.works.length, 3);
  assert.equal(
    valid.orders.find((x) => x.id === ok.orderId).acceptedExecution,
    ok.grant.executionId,
  );
  assert.equal((await read(ok.a, ok.second)).decision, 'REUSE');
  log('winner-before-loop', {
    first: 'ACK',
    late: stale.result,
    states: states(valid, ok.orderId),
    conflicts: 0,
    catalogPages: 2,
    works: 3,
    decision: 'REUSE',
  });
  log('result', { passed: true });
} finally {
  mock.timers.reset();
  await app.close();
}
