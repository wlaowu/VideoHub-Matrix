import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { api, domain, station, wire } from './matrix-collection.fixture.mjs';

Object.assign(process.env, {
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
  REDIS_URL: 'redis://127.0.0.1:1',
  FRONTEND_URL: 'http://127.0.0.1:4200',
  JWT_SECRET: randomBytes(32).toString('hex'),
  NOT_SECURED: 'true',
  TEMPORAL_ADDRESS: '127.0.0.1:1',
  TEMPORAL_NAMESPACE: 'matrix-offline',
});
const unavailable = {
  $transaction: async () => {
    throw new Error('simulated private DB diagnostics');
  },
};
const actor = {
  organizationId: station.organizationId,
  identityRef: station.identityRef,
  ...station.station,
};
const { workstation, assigned, discovery, creators } = wire;
const operations = [
  workstation.register,
  workstation.sync,
  workstation.logout,
  creators.lookup,
  creators.claim,
  assigned.authorize,
  discovery.authorize,
  assigned.lookup,
  assigned.receipt,
  assigned.receiptLookup,
];

test('默认装配不信任请求头、Cookie、请求体中的工作站上下文', async (t) => {
  const { app, call } = await api(false, unavailable);
  t.after(() => app.close());
  for (const action of operations) {
    const result = await call(
      actor,
      action.path,
      action.request ? { ...action.request, ...actor } : undefined,
      403,
      { cookie: 'auth=local-test', 'X-Test-Device': station.identityRef },
    );
    assert.deepEqual(result, { version: 1, code: 'STATION_DENIED' });
  }
});
test('采集和工作站存储不可用时无许可，不泄漏内部异常', async (t) => {
  const { app, call } = await api(true, unavailable);
  t.after(() => app.close());
  for (const action of operations) {
    assert.deepEqual(await call(actor, action.path, action.request, 503), {
      version: 1,
      code: 'AUTH_UNAVAILABLE',
    });
  }
  for (const extra of [
    { version: 2 },
    { workstationId: actor.workstationId },
    { reservedUsdMicros: '1' },
    { decision: 'GRANTED' },
  ]) {
    assert.deepEqual(
      await call(actor, assigned.authorize.path, { ...assigned.authorize.request, ...extra }, 400),
      { version: 1, code: 'INVALID_INPUT' },
    );
  }
});

for (const sample of [wire.catalog.profile, wire.catalog.first, wire.catalog.last]) {
  test('catalog intent ' + sample.intent.requestId, () => {
    const { query, pageData, digest } = domain('collection/input');
    const q = query(sample.intent);
    assert.deepEqual(q.params, sample.intent.params);
    assert.equal(digest(pageData(sample.page, q.endpoint)), digest(sample.page));
  });
}

test('new profile and catalog fields stay scoped and untrusted policy inputs fail closed', () => {
  const { query, pageData } = domain('collection/input');
  const { profile, first } = wire.catalog;
  for (const bad of [
    { ...profile.intent, position: { cursor: '1' } },
    { ...profile.intent, assignmentId: 'foreign' },
    { ...first.intent, scope: 'discovery' },
    { ...first.intent, blocked: false },
    { ...first.intent, params: { ...first.intent.params, screening: 'PASSED' } },
    { ...assigned.authorize.request, params: first.intent.params },
    ...['', '/path', 'a.b', 'a?b', '中', 'a'.repeat(257)].map((secUserId) => ({
      ...profile.intent,
      params: { platform: 'douyin', secUserId },
    })),
  ])
    assert.throws(() => query(bad));
  for (const patch of [
    { mixId: 0 },
    { workId: 1 },
    { episode: '3' },
    { episode: 1.5 },
    { durationMs: 0 },
    { publishedAt: '2026-02-30T00:00:00.000Z' },
    { publishedAt: '2026-01-01T00:00:00Z' },
    { title: null },
    { screening: 'PASSED' },
  ]) {
    assert.throws(() =>
      pageData(
        { ...first.page, items: [{ ...first.page.items[0], ...patch }] },
        first.intent.endpoint,
      ),
    );
  }
  assert.throws(() => pageData(first.page, assigned.authorize.request.endpoint));
  assert.throws(() => pageData(profile.page, discovery.authorize.request.endpoint));
});

test('catalog accepts only positive int32 values and nullable episode', () => {
  const { pageData } = domain('collection/input');
  const { first } = wire.catalog;
  for (const field of ['episode', 'durationMs']) {
    for (const value of [0, -1, 0.1, 2147483648, 1, 2147483647, null]) {
      const body = { ...first.page, items: [{ ...first.page.items[0], [field]: value }] };
      const read = () => pageData(body, first.intent.endpoint);
      if (value === 1 || value === 2147483647 || (field === 'episode' && value === null))
        assert.deepEqual(read(), body);
      else assert.throws(read, { status: 400 });
    }
  }
});

for (const [sample, key] of [
  [wire.catalog.profile, 'displayName'],
  [wire.catalog.first, 'title'],
]) {
  test(key + ' rejects FEFF, Unicode whitespace and mixtures, preserving surrounding bytes', () => {
    const { pageData } = domain('collection/input');
    const parse = (value) =>
      pageData(
        {
          ...sample.page,
          items: [{ ...sample.page.items[0], [key]: value }],
        },
        sample.intent.endpoint,
      );
    for (const blank of ['', ' \n\t　', '\uFEFF', '\u0085', '\u0085\uFEFF', '\uFEFF　\t\n\u0085']) {
      const raw = blank + '　第二集 🧩 \n' + blank;
      assert.equal(parse(raw).items[0][key], raw);
      assert.throws(() => parse(blank), { status: 400 });
    }
    assert.throws(() => parse('中\u0000文'), { status: 400 });
  });
}

test('01-03.19 · 目录分类事实进入摘要，旧页不补造字段，人工修正不能夹带执行指令', () => {
  const { pageData, digest, catalog } = domain('collection/input');
  const original = wire.catalog.first.page;
  assert.equal(digest(pageData(original, catalog, true)), digest(original));
  const previous = {
    contentForm: 'UNKNOWN',
    classificationStatus: 'UNKNOWN',
    classificationReason: null,
    classificationRevision: 1,
  };
  const item = {
    ...original.items[0],
    contentForm: 'STANDALONE',
    classificationStatus: 'MANUAL',
    classificationReason: '人工复核为单条',
    classificationRevision: 2,
    classificationHistory: [previous],
  };
  const page = (patch) => ({ ...original, items: [{ ...item, ...patch }] });
  assert.deepEqual(pageData(page({}), catalog, true), page({}));
  for (const invalid of [
    { contentForm: 'DOWNLOADED' },
    { classificationRevision: -1 },
    { classificationReason: '\u0000' },
    { classificationHistory: [{ ...previous, download: true }] },
    { classificationHistory: [{ ...previous, classificationHistory: [] }] },
  ])
    assert.throws(() => pageData(page(invalid), catalog, true));
});
