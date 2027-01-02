// Explicit Linux audit. Only the existing disposable Docker fixture can supply storage.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  api,
  database,
  domain,
  prisma,
  schema,
  wire,
} from '../../server/scripts/matrix-collection.fixture.mjs';

const require = createRequire(new URL('../../server/package.json', import.meta.url));
assert.equal(wire.basePath, '/api/account/v1/');
const stations = [
  'POST workstations/heartbeat',
  'POST workstations/assignments',
  'GET workstations/events',
  'POST workstations/register',
  'POST workstations/sync',
  'POST workstations/logout',
  'POST creators/lookup',
  'POST creators/claim',
  'GET collection/workspace',
  'POST collection/authorize',
  'POST collection/dispatch',
  'GET collection/requests/:id',
  'POST collection/receipts',
  'GET collection/receipts/:id',
].map((s) => s.replace(' ', ' ' + wire.basePath));
const allowed = [
  'GET /',
  'GET /auth/can-register',
  'POST /auth/login',
  'GET /user/self',
  'POST /user/change-password',
  'POST /user/logout',
  'GET /matrix/workstations',
  'POST /matrix/workstations/:action',
  'GET /matrix/collection',
  'GET /matrix/collection/history',
  'GET /matrix/collection/creators',
  'GET /matrix/collection/works',
  'POST /matrix/collection/settings',
  'POST /api/account/v1/workstations/pairing/:operation',
  'GET /matrix/members',
  'POST /matrix/members',
  'POST /matrix/members/disable',
  'POST /matrix/channels/transfer',
  'GET /integrations/list',
  'GET /posts',
  'GET /posts/list',
  'GET /posts/tags',
  'GET /notifications',
  'GET /notifications/list',
  ...stations,
];
const closed = [
  'POST /auth/register',
  'GET /auth/oauth/google',
  'GET /integrations/social/youtube',
  'POST /integrations/provider/youtube/connect',
  'POST /posts',
  'POST /posts/tags',
  'PUT /posts/p1/date',
  'DELETE /posts/p1',
  'POST /posts/generator',
  'POST /public/v1/posts',
  'POST /public/v1/upload',
  'POST /public/v1/integrations/connect',
  'POST /mcp',
  'GET /mcp',
  'POST /mcp/example',
  'GET /sse/example',
  'POST /webhooks/send',
  'GET /webhooks',
  'GET /third-party/list',
  'POST /stripe',
  'POST /payment/stripe',
  'POST /billing/apply-discount',
  'POST /autopost/send',
  'POST /automations',
  'POST /clipping',
  'POST /media/generate-image',
  'POST /media/upload-server',
  'GET /api/workstation',
  'POST /api/workstation',
  'POST /matrix/collection',
  'POST /matrix/collection/charge',
  'POST /matrix/collection/policy',
];

async function checkWorkspace(base, headers) {
  for (const path of ['/matrix/workstations', '/matrix/collection']) {
    assert.equal((await fetch(base + path, { redirect: 'error' })).status, 403, path);
    const res = await fetch(base + path, { headers, redirect: 'error' });
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('cache-control'), /no-store/);
    const data = await res.json();
    if (path === '/matrix/collection') {
      assert.deepEqual(data, {
        version: 1,
        provider: 'disabled',
        configuration: 'UNCONFIGURED',
        creators: [],
        jobs: [],
        alerts: [],
        truncated: false,
        stats: null,
        account: null,
        settings: null,
      });
    } else {
      assert.deepEqual(data.applications, []);
      assert.deepEqual(data.stations, []);
      assert.deepEqual(data.history, []);
    }
  }
  // Settings are administrative writes. Filters cannot change the tenant or turn
  // reads into write actions, even if the account has not yet been configured.
  for (const path of ['history', 'creators', 'works?uid=0001']) {
    const response = await fetch(base + '/matrix/collection/' + path, { redirect: 'error' });
    assert.equal(response.status, 403, path);
  }
  const settings = base + '/matrix/collection/settings';
  for (const incomplete of [
    { 'Content-Type': 'application/json' },
    { cookie: headers.cookie, 'Content-Type': 'application/json', Origin: headers.Origin },
    { ...headers, Origin: 'https://example.invalid' },
  ]) {
    const response = await fetch(settings, {
      method: 'POST',
      headers: incomplete,
      body: JSON.stringify({
        version: 1,
        accountRate: 3,
        endpointRate: 2,
        paused: true,
        revision: 'invalid',
      }),
      redirect: 'error',
    });
    assert.equal(response.status, 403);
  }
  const invalid = async (path) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers,
      body: '{"version":1}',
      redirect: 'error',
    });
    assert.equal(res.status, 400, path);
    assert.deepEqual(await res.json(), { version: 1, code: 'INVALID_INPUT' }, path);
  };
  // Pairing precedes a device session. A web login cannot replace its required fields.
  for (const operation of ['apply', 'status', 'challenge', 'complete', 'unknown']) {
    await invalid(wire.basePath + 'workstations/pairing/' + operation);
  }
  for (const action of ['approve', 'reject', 'disable', 'enable', 'unbind', 'transfer']) {
    await invalid('/matrix/workstations/' + action);
  }
  const denied = await fetch(base + '/matrix/workstations/approve', {
    headers: { cookie: headers.cookie, 'Content-Type': 'application/json' },
    method: 'POST',
    body: '{}',
    redirect: 'error',
  });
  assert.equal(denied.status, 403);
}

async function checkRoutes(app, db, orgId) {
  const routes = app
    .getHttpAdapter()
    .getInstance()
    .router.stack.flatMap(({ route }) =>
      route ? Object.keys(route.methods).map((verb) => verb.toUpperCase() + ' ' + route.path) : [],
    );
  assert.deepEqual(routes.sort(), [...allowed].sort());
  const base = await app.getUrl();
  const password = randomBytes(18).toString('hex');
  const email = 'control@example.test';
  await db.user.create({
    data: {
      email,
      providerName: 'LOCAL',
      activated: true,
      timezone: 0,
      password: await domain('session').hashNewPassword(password),
      organizations: { create: { role: 'ADMIN', organizationId: orgId } },
    },
  });
  const headers = {
    Origin: process.env.FRONTEND_URL,
    'Content-Type': 'application/json',
    'X-Matrix-CSRF': '1',
  };
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password, provider: 'LOCAL' }),
  });
  assert.equal(login.status, 200);
  headers.cookie = login.headers
    .getSetCookie()
    .find((v) => v.startsWith('auth='))
    .split(';')[0];
  assert.equal((await fetch(base + '/matrix/members', { headers })).status, 200);
  await checkWorkspace(base, headers);
  for (const op of [...closed, ...stations]) {
    const [method, path] = op.split(' ');
    const res = await fetch(base + path.replace(':id', 'example'), {
      headers: path.endsWith('/events') ? { ...headers, Accept: 'text/event-stream' } : headers,
      method,
      redirect: 'error',
      body: method === 'POST' ? '{"version":1}' : undefined,
    });
    if (stations.includes(op)) {
      assert.equal(res.status, 403, op);
      assert.deepEqual(await res.json(), { version: 1, code: 'STATION_DENIED' }, op);
    } else {
      assert.equal(res.status, 404, op);
      await res.text();
    }
  }
  for (const model of [
    'post',
    'matrixWorkstation',
    'matrixPairing',
    'matrixDeviceLogin',
    'matrixStationAudit',
    'matrixAssignment',
    'matrixSourceReceipt',
    'matrixSourceRequest',
    'matrixSourceOrder',
    'matrixSourceAttempt',
    'matrixGrantRequest',
  ]) {
    assert.equal(await db[model].count(), 0, model);
  }
  console.log(
    'PASS · 显式操作',
    routes.length,
    '管理员访问未挂载入口 404',
    closed.length,
    '无设备证明 403',
    stations.length,
  );
  return app.get(domain('session').MatrixSessions).resolve(headers.cookie.slice(5));
}

async function checkTransfer(app, db, actor) {
  const channels = app.get(domain('channels').MatrixChannels);
  const create = (name) =>
    app
      .get(domain('members').MatrixMembers)
      .create(actor, name + '@example.test', randomBytes(18).toString('hex'));
  const member = await create('next');
  const previous = await create('previous');
  const other = await create('unrelated');
  const grant = await channels.beginGrant(actor);
  const binding = await channels.confirmGrant(actor, grant.id, 'mock-channel', {
    internalId: 'mock-channel',
    name: 'Test',
    scopesVerified: true,
    encryptedToken: 'fixture',
    encryptedRefreshToken: 'fixture',
    expiresAt: new Date(Date.now() + 3600000),
  });
  await channels.transfer(actor, {
    channelId: binding.id,
    memberId: previous.id,
    revision: binding.matrixRevision,
  });
  const input = {
    channelId: binding.id,
    memberId: member.id,
    revision: binding.matrixRevision + 1,
  };
  const state = async () => ({
    channel: await db.integration.findUniqueOrThrow({
      where: { id: binding.id },
      select: { matrixOwnerId: true, matrixRevision: true, matrixGrant: true },
    }),
    transfers: await db.matrixChannelTransfer.count(),
    members: await db.userOrganization.findMany({
      select: { id: true, accessRevision: true },
      orderBy: { id: 'asc' },
    }),
  });
  const before = await state();
  // Fail the last write, after both the owner change and the transfer audit insert.
  await db.$executeRaw`ALTER TABLE "UserOrganization" ADD CONSTRAINT audit_revision CHECK (false) NOT VALID`;
  await assert.rejects(channels.transfer(actor, input), /audit_revision/);
  assert.deepEqual(await state(), before);
  await db.$executeRaw`ALTER TABLE "UserOrganization" DROP CONSTRAINT audit_revision`;
  await channels.transfer(actor, input);
  const after = await state();
  assert.equal(after.channel.matrixOwnerId, member.id);
  assert.equal(after.channel.matrixRevision, before.channel.matrixRevision + 1);
  assert.equal(after.transfers, before.transfers + 1);
  assert.equal(before.channel.matrixOwnerId, previous.id);
  assert.ok(before.members.some((m) => m.id === other.id));
  assert.deepEqual(
    after.members,
    before.members.map((m) =>
      m.id === other.id ? m : { ...m, accessRevision: m.accessRevision + 1 },
    ),
  );
  await assert.rejects(channels.transfer(actor, input), { status: 409 });
  assert.deepEqual(await state(), after);
  console.log('PASS · 权限版本写失败回滚频道与交接记录，恢复后提交一次，旧版 409');
}

async function checkCatalog({ app, db, call }, organizationId) {
  const {
    catalog: { profile, first },
    workstation,
    assigned,
    creators,
  } = wire;
  await db.matrixSourceAccount.create({
    data: {
      id: organizationId,
      keyVersion: 'k1',
      upper: 2000n,
      price: 1800n,
      balance: 20000000n,
      accountRate: 100,
      endpointRate: 100,
      policies: { create: { organizationId, version: 'p1', batchId: 'batch-1' } },
    },
  });
  const proof = { organizationId, identityRef: 'isolated' };
  const actor = {
    ...proof,
    ...(await call(proof, workstation.register.path, workstation.register.request)),
  };
  const receipts = app.get(domain('collection').MatrixReceipts);
  async function page(input, content) {
    const { requestId, orderId, executionId } = await call(
      actor,
      assigned.authorize.path,
      input,
      201,
    );
    return {
      version: 1,
      requestId,
      orderId,
      executionId,
      receiptId: 'audit-' + requestId,
      providerRequestId: 'mock-' + requestId,
      outcome: 'PAGE',
      ...content,
    };
  }
  await receipts.save(actor, await page(profile.intent, profile.page));
  const { assignment } = await call(actor, creators.claim.path, creators.claim.request);
  const body = await page({ ...first.intent, assignmentId: assignment.assignmentId }, first.page);
  const state = async () => ({
    works: await db.matrixCatalogWork.count(),
    catalog: await db.matrixCatalogProfile.findFirstOrThrow({
      select: { catalogPages: true, catalogCursor: true },
    }),
    order: await db.matrixSourceOrder.findUniqueOrThrow({
      where: { id: body.orderId },
      select: { acceptedExecution: true, activeKey: true, pageHash: true },
    }),
    attempt: await db.matrixSourceAttempt.findUniqueOrThrow({
      where: { executionId: body.executionId },
      select: { reserved: true, occupied: true, estimate: true, state: true, pageHash: true },
    }),
    receipts: await db.matrixSourceReceipt.count(),
    executions: await db.matrixSourceAttempt.count(),
  });
  const before = await state();
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" ADD CONSTRAINT audit_receipt CHECK (false) NOT VALID`;
  await assert.rejects(receipts.save(actor, body), /audit_receipt/);
  assert.deepEqual(await state(), before);
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" DROP CONSTRAINT audit_receipt`;
  const saved = await receipts.save(actor, body);
  const after = await state();
  assert.equal(after.works, first.page.items.length);
  assert.equal(saved.result, 'ACK');
  assert.equal(after.catalog.catalogPages, 1);
  assert.equal(after.catalog.catalogCursor, first.page.nextPosition.cursor);
  assert.equal(before.attempt.occupied, 2000n);
  assert.equal(after.attempt.occupied, 2000n);
  assert.equal(after.attempt.state, 'PAGE');
  assert.equal(after.order.activeKey, null);
  assert.equal(after.order.acceptedExecution, body.executionId);
  assert.equal(after.attempt.reserved, 0n);
  assert.equal(after.attempt.estimate, 1800n);
  assert.equal(after.receipts, before.receipts + 1);
  assert.equal(after.executions, before.executions);
  assert.deepEqual(await receipts.save(actor, body), saved);
  assert.deepEqual(await state(), after);
  console.log('PASS · 目录末笔回执写失败整笔回滚，补报只落一页、一份回执和一笔估算');
}

// Direct registrations in main.ts would bypass the controller whitelist checked below.
const bootstrap = readFileSync(
  new URL('../../server/apps/backend/src/main.ts', import.meta.url),
  'utf8',
);
assert.match(bootstrap, /import\s*\{\s*apiTransport\s*\}\s*from\s*['"]\.\/matrix\/tls['"]/);
assert.match(bootstrap, /NestFactory\.create\(\s*AppModule,\s*apiTransport\(\)\s*\)/);
assert.match(bootstrap, /configureApi\(app\)/);
assert.doesNotMatch(bootstrap, /start[._]?mcp|app\s*\.\s*(?:use|getHttpAdapter)\s*\(/i);

// The upstream module removes controllers when MCP_ONLY is set, even to 'false'.
// Boot a fresh process so neither mode inherits the other's cached module metadata.
const extra = process.argv[2] === '--upstream-flags';
assert.deepEqual(process.argv.slice(2), extra ? ['--upstream-flags'] : []);
// Both runs are local negative controls. Never inherit provider or TLS configuration.
for (const key of [
  'MATRIX_COLLECTION_PROVIDER',
  'MATRIX_TIKHUB_API_KEY',
  'MATRIX_API_TLS',
  'MATRIX_API_TLS_CERT_FILE',
  'MATRIX_API_TLS_KEY_FILE',
])
  delete process.env[key];
if (!extra) {
  execFileSync(process.execPath, [process.argv[1], '--upstream-flags'], { stdio: 'inherit' });
}
console.log(extra ? '上游开关 MCP_ONLY / RUN_CRON 开启' : '默认模式');
await database();
prisma('db', 'push', '--skip-generate', '--schema', schema);
delete process.env.TEMPORAL_API_KEY;
process.env.TEMPORAL_TLS = 'false';
for (const flag of ['MCP_ONLY', 'RUN_CRON']) {
  if (extra) process.env[flag] = 'true';
  else delete process.env[flag];
}
const { Test } = require('@nestjs/testing');
const { AppModule } = require('./apps/backend/dist/apps/backend/src/app.module.js');
const { configureApi } = require('./apps/backend/dist/apps/backend/src/matrix/http.js');
const {
  PrismaService,
} = require('./apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
const temporal = Reflect.getMetadata('imports', AppModule).find(
  (m) => m.module?.name === 'TemporalModule',
);
assert.ok(temporal);
// Exercise AppModule with real Redis throttling but never open an orchestration connection.
const testModule = await Test.createTestingModule({ imports: [AppModule] })
  .overrideModule(temporal)
  .useModule(class OfflineTemporal {})
  .compile();
const { apiTransport } = require('./apps/backend/dist/apps/backend/src/matrix/tls.js');
const transport = apiTransport();
assert.deepEqual(transport, {});
assert.throws(
  () => apiTransport({ MATRIX_API_TLS: 'true' }),
  /Invalid Matrix API TLS configuration/,
);
const app = testModule.createNestApplication(transport);
try {
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  const db = app.get(PrismaService);
  const org = await db.organization.create({ data: { name: 'Postiz audit' } });
  const actor = await checkRoutes(app, db, org.id);
  await checkTransfer(app, db, actor);
  // The trusted fixture below is a separate module used only for the catalog transaction.
  const fixture = await api();
  try {
    await checkCatalog(fixture, org.id);
  } finally {
    await fixture.app.close();
  }
} finally {
  await app.close();
}
