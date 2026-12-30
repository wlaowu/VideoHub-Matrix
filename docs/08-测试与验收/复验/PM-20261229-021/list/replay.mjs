import { randomBytes } from 'node:crypto';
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
  'Use run.sh from a copy in artifacts/<new-run>/list.',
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
  const list = [
    'apps/backend/src/matrix/calendar.controller.ts',
    'libraries/nestjs-libraries/src/matrix/calendar/index.ts',
    'libraries/nestjs-libraries/src/matrix/channels/index.ts',
    'libraries/nestjs-libraries/src/dtos/posts/get.posts.list.dto.ts',
    'libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.ts',
    'libraries/helpers/src/utils/posts.list.minify.ts',
  ];
  for (const file of list) {
    let matched = false;
    const src = program.getSourceFile(join(root, file));
    assert.ok(src);
    program.emit(src, (dest, content) => {
      if (!dest.endsWith('.js')) return;
      const current = content
        .replaceAll('@gitroom/nestjs-libraries/', '../../../../libraries/nestjs-libraries/src/')
        .replaceAll('@gitroom/helpers/', '../../../../helpers/src/');
      assert.ok(current === readFileSync(dest, 'utf8'), 'Stale JS: ' + file);
      matched = true;
    });
    assert.ok(matched, file);
  }
  log('source-match', { files: list.sort(), typescript: ts.version });
}
compareCode();

// Reuse the PM-20261228-006 server audit's isolated loopback containers and Matrix API harness.
const { api, database, domain, schema } = await import(
  '../../../server/scripts/matrix-collection.fixture.mjs'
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
const { app, db } = await api(false);
app.useLogger(false);
const base = await app.getUrl();
assert.equal(new URL(base).hostname, '127.0.0.1');
const org = 'list-lab',
  foreign = 'elsewhere';
const instant = Date.parse('2031-05-05T12:00:00Z');
const dt = (ms) => new Date(instant + ms);
const request = async (cookie, path, body, status = 200) => {
  const result = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      Origin: process.env.FRONTEND_URL,
      'X-Matrix-CSRF': '1',
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(result.status, status, 'unexpected response from ' + path.split('?')[0]);
  return result;
};
const get = async (cookie, path) => (await request(cookie, path)).json();
const query = (cookie, filters) => get(cookie, '/posts/list?' + new URLSearchParams(filters));
const ids = (result) => result.p.map((x) => x.i);
const rand = () => randomBytes(18).toString('hex');
async function signIn(name, role = 'USER') {
  const email = name + '@example.test',
    password = rand();
  const user = await db.user.create({
    data: {
      email,
      password: await require('bcrypt').hash(password, 10),
      providerName: 'LOCAL',
      timezone: 0,
      organizations: { create: { organizationId: org, role, matrixOperator: role === 'USER' } },
    },
    include: { organizations: true },
  });
  const response = await request(null, '/auth/login', { email, password, provider: 'LOCAL' });
  const cookie = response.headers
    .getSetCookie()
    .find((x) => x.startsWith('auth='))
    ?.split(';')[0];
  assert.ok(cookie);
  return { cookie, member: user.organizations[0].id };
}
async function channel(owner, name, organizationId = org, providerIdentifier = 'youtube') {
  return db.integration.create({
    data: {
      organizationId,
      internalId: name,
      name,
      providerIdentifier,
      type: 'social',
      token: '',
      matrixOwnerId: owner?.member,
    },
  });
}
const make = (ch, id, ms, state = 'QUEUE', extra = {}) => ({
  id,
  organizationId: ch.organizationId,
  integrationId: ch.id,
  group: 'g-' + id,
  content: 'Example',
  publishDate: dt(ms),
  state,
  ...extra,
});
const insert = async (data) => {
  await db.post.createMany({ data });
};
const sameSet = (rows, expected) => assert.deepEqual([...rows].sort(), [...expected].sort());
const sessions = app.get(domain('session').MatrixSessions);
const { channelScope } = domain('channels');
// Pure comparison query. No change to the live list endpoint or its responses.
// Match the existing one-off constraints and re-resolve membership before every read.
async function contrast(actor, channels, cutoff, page, limit, state = 'all') {
  const user = await sessions.resolve(actor.cookie.slice(5));
  assert.ok(user);
  const where = {
    organizationId: user.orgId,
    deletedAt: null,
    parentPostId: null,
    OR: [{ intervalInDays: null }, { intervalInDays: { lte: 0 } }],
    integration: { ...channelScope(user), id: { in: channels } },
    state: state === 'error' ? 'ERROR' : { in: ['QUEUE', 'ERROR', 'PUBLISHED', 'DRAFT'] },
    ...(state === 'error' ? {} : { publishDate: { gte: cutoff } }),
  };
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const rows = await tx.post.findMany({
      where,
      orderBy: [{ publishDate: 'asc' }, { id: 'asc' }],
      skip: page * limit,
      take: limit,
      select: { id: true },
    });
    return rows.map((r) => r.id);
  });
}
try {
  log('isolated', {
    time: new Date().toISOString(),
    node: process.version,
    postgres: (await db.$queryRawUnsafe('SHOW server_version'))[0].server_version,
    redis: 'redis:8.2.10-bookworm',
    nest: require('@nestjs/core/package.json').version,
    prisma: require('@prisma/client/package.json').version,
    source: 'MatrixApiModule, local login + GET /posts/list',
    clock: 'Node Date only, 2031-05-05 12:00 UTC',
  });
  mock.timers.enable({ apis: ['Date'], now: instant });
  await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id })) });
  const admin = await signIn('admin', 'ADMIN'),
    a = await signIn('alpha'),
    b = await signIn('beta');
  const tied = await channel(a, 'same');
  let n = 0;
  async function traverse(size, limit, edit = false) {
    const visible = [],
      stable = [];
    for (let page = 0; page < Math.ceil(size / limit); page++) {
      const current = await query(a.cookie, { page, limit, state: 'all' });
      assert.equal(current.t, size);
      visible.push(...ids(current));
      stable.push(...(await contrast(a, [tied.id], dt(0), page, limit)));
      if (edit && page === 0)
        await db.post.update({ where: { id: visible[1] }, data: { content: 'Example revised' } });
    }
    assert.equal(visible.length, size);
    const expected = Array.from({ length: size }, (_, i) => 'sample-post-' + i);
    sameSet(stable, expected);
    const unique = new Set(visible);
    const missing = expected.filter((id) => !unique.has(id));
    log('same-time', {
      size,
      limit,
      bodyEdit: edit,
      returned: visible.length,
      distinct: unique.size,
      missing: missing.length,
      repeated: visible.length - unique.size,
      stableFixedDistinct: new Set(stable).size,
    });
  }
  for (const size of [101, 201, 301, 501]) {
    await insert(
      Array.from({ length: size - n }, (_, i) => make(tied, 'sample-post-' + (n + i), 86400000)),
    );
    n = size;
    await db.$executeRawUnsafe('ANALYZE "Post"');
    for (const limit of [100, 20]) await traverse(size, limit);
    if (size === 201) await traverse(size, 100, true);
  }
  const clock = await channel(a, 'clock');
  const timed = Array.from({ length: 102 }, (_, i) =>
    make(clock, 'clock-' + (i + 1), (i + 1) * 1000),
  );
  await insert(timed);
  const timedPage = (page) =>
    query(a.cookie, { integrations: clock.id, state: 'all', limit: 100, page });
  const current0 = await timedPage(0);
  const fixed0 = await contrast(a, [clock.id], dt(0), 0, 100);
  const frozen1 = await timedPage(1);
  sameSet(
    [...ids(current0), ...ids(frozen1)],
    timed.map((r) => r.id),
  );
  mock.timers.tick(1500);
  const current1 = await timedPage(1);
  const fixed1 = await contrast(a, [clock.id], dt(0), 1, 100);
  const moving1 = await contrast(a, [clock.id], dt(1500), 1, 100);
  const combined = [...ids(current0), ...ids(current1)];
  const missed = timed.filter((row) => !combined.includes(row.id));
  assert.equal(current0.t, 102);
  assert.equal(current1.t, 101);
  assert.equal(missed.length, 1);
  assert.equal(missed[0].id, 'clock-101');
  sameSet(
    [...fixed0, ...fixed1],
    timed.map((r) => r.id),
  );
  sameSet([...fixed0, ...moving1], combined);
  log('clock', {
    input: 102,
    limit: 100,
    advanceMs: 1500,
    apiFrozenDistinct: 102,
    apiTotals: [current0.t, current1.t],
    returned: [current0.p.length, current1.p.length],
    missed: missed.length,
    stillFutureMs: +missed[0].publishDate - Date.now(),
    stableMovingDistinct: new Set([...fixed0, ...moving1]).size,
    stableFixedDistinct: new Set([...fixed0, ...fixed1]).size,
  });
  const histories = await channel(a, 'history'),
    other = await channel(b, 'other'),
    outside = await channel(null, 'outside', foreign),
    otherPlatform = await channel(a, 'non-youtube', org, 'linkedin');
  const oldError = { error: 'Refresh channel needed' };
  await insert([
    make(histories, 'yesterday', -86400000, 'ERROR', oldError),
    make(histories, 'earlier-today', -60000, 'ERROR', oldError),
    make(histories, 'later', 60000, 'ERROR', oldError),
    make(histories, 'future-plan', 120000),
    make(histories, 'future-draft', 180000, 'DRAFT'),
    make(histories, 'historical-release', -7200000, 'PUBLISHED', { publishedAt: dt(-7190000) }),
    make(other, 'other-history', -3600000, 'ERROR', oldError),
    make(other, 'other-future', 70000, 'ERROR', oldError),
    make(outside, 'outside-future', 80000, 'ERROR', oldError),
    make(otherPlatform, 'other-platform', 90000, 'ERROR', oldError),
    make(histories, 'deleted', 100000, 'ERROR', { deletedAt: dt(0) }),
  ]);
  const selected = [histories, other, outside, otherPlatform].map((ch) => ch.id);
  const stored = await db.post.findUniqueOrThrow({
    where: { id: 'historical-release' },
    select: { publishDate: true, publishedAt: true },
  });
  assert.equal(+stored.publishedAt - +stored.publishDate, 10000);
  const filters = {
    all: ['later', 'future-plan', 'future-draft'],
    scheduled: ['future-plan'],
    draft: ['future-draft'],
    published: ['historical-release'],
  };
  for (const [state, expected] of Object.entries(filters)) {
    const result = await query(a.cookie, { state, integrations: selected.join(',') });
    sameSet(ids(result), expected);
    assert.equal(result.t, expected.length);
    assert.ok(result.p.every((r) => r.n.i === histories.id));
    assert.ok(result.p.every((r) => !('error' in r) && !('publishedAt' in r)));
    if (state === 'published') assert.equal(result.p[0].d, stored.publishDate.toISOString());
    log('existing-filter', {
      state,
      total: result.t,
      labels: ids(result),
      priorErrorCount: ids(result).filter((id) => ['yesterday', 'earlier-today'].includes(id))
        .length,
      hasErrorField: result.p.some((row) => 'error' in row),
      hasPublishedAtField: result.p.some((row) => 'publishedAt' in row),
      ...(state === 'published'
        ? {
            actualMinusListedMs: +stored.publishedAt - Date.parse(result.p[0].d),
            listedIsPlan: result.p[0].d === stored.publishDate.toISOString(),
          }
        : {}),
    });
  }
  await request(a.cookie, '/posts/list?state=error', undefined, 400);
  const deniedOnly = await query(a.cookie, {
    state: 'all',
    integrations: [other.id, outside.id, otherPlatform.id].join(','),
  });
  assert.equal(deniedOnly.t, 0);
  assert.equal(deniedOnly.p.length, 0);
  const range = await get(
    a.cookie,
    '/posts?startDate=2031-05-04T00:00:00.000Z&endDate=2031-05-05T12:00:01.500Z',
  );
  const prior = range.p.filter((row) => row.s === 'ERROR');
  sameSet(
    prior.map((row) => row.i),
    ['yesterday', 'earlier-today'],
  );
  assert.ok(prior.every((row) => row.error && row.error !== 'Refresh channel needed'));
  const errorA = await contrast(a, selected, null, 0, 100, 'error'),
    errorB = await contrast(b, selected, null, 0, 100, 'error');
  const errorAll = await contrast(admin, selected, null, 0, 100, 'error');
  sameSet(errorA, ['yesterday', 'earlier-today', 'later']);
  sameSet(errorB, ['other-history', 'other-future']);
  sameSet(errorAll, [...errorA, ...errorB]);
  log('error-history', {
    errorQueryRejected: 400,
    priorErrorsInCalendar: prior.length,
    calendarCuratedReason: true,
    readOnlyAllErrorsByRole: { A: errorA.length, B: errorB.length, admin: errorAll.length },
    deniedChannelsOnlyTotal: deniedOnly.t,
    foreignOrDeletedOrOtherPlatform: 0,
  });
  const listFor = (user, page = 0) =>
    query(user.cookie, { integrations: selected.join(','), page, limit: 1, state: 'all' });
  const beforeA = await listFor(a),
    beforeB = await listFor(b),
    beforeAdmin = await listFor(admin);
  assert.deepEqual([beforeA.t, beforeB.t, beforeAdmin.t], [3, 1, 4]);
  await request(
    admin.cookie,
    '/matrix/channels/transfer',
    { channelId: histories.id, memberId: b.member, revision: histories.matrixRevision },
    201,
  );
  const afterA = await listFor(a, 1),
    afterB = await listFor(b, 1),
    afterAdmin = await listFor(admin, 1);
  assert.deepEqual([afterA.t, afterB.t, afterAdmin.t], [0, 4, 4]);
  assert.equal(afterA.p.length, 0);
  const beforeRefresh = await query(a.cookie, { integrations: histories.id, state: 'published' });
  const newHistory = await query(b.cookie, { integrations: histories.id, state: 'published' });
  assert.equal(beforeRefresh.t, 0);
  assert.equal(newHistory.t, 1);
  assert.deepEqual(ids(newHistory), ['historical-release']);
  const fixedA = await contrast(a, selected, dt(0), 1, 1);
  assert.equal(fixedA.length, 0);
  const transferred = await contrast(b, selected, null, 0, 100, 'error');
  sameSet(transferred, errorAll);
  const allB = await query(b.cookie, { integrations: selected.join(','), state: 'all' });
  sameSet(ids(allB), [...filters.all, 'other-future']);
  log('transfer', {
    limit: 1,
    beforeTotals: [beforeA.t, beforeB.t, beforeAdmin.t],
    afterTotals: [afterA.t, afterB.t, afterAdmin.t],
    publishedAfter: [beforeRefresh.t, newHistory.t],
    beforePage: 0,
    afterPage: 1,
    oldReaderRows: afterA.p.length,
    oldReaderFixedTimeRows: fixedA.length,
    newReaderHistoryControl: transferred.length,
  });
  log('result', { baselineObserved: true, changedBusiness: false });
} finally {
  mock.timers.reset();
  await app.close();
}
