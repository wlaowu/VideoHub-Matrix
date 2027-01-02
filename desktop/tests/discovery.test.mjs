import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
async function setup(t) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  return (path) => vite.ssrLoadModule('/apps/web/src/' + path);
}
test('分享链接只识别标准域名，昵称和抖音号必须明确选定，冲突不能自动归属', async (t) => {
  const load = await setup(t);
  const { videoId, identify, candidates } = await load('domain/discovery.ts');
  const work = '000012345678901234567890';
  assert.equal(videoId(`https://www.douyin.com/video/${work}?from=test`), work);
  for (const url of [
    'http://www.douyin.com/video/1',
    'https://www.douyin.com.example.com/video/1',
    'https://user@douyin.com/video/1',
    'https://www.douyin.com/a/../video/1',
    'https://www.douyin.com/video/1\\@bad',
  ])
    assert.equal(videoId(url), null);
  assert.equal(identify('000012').kind, 'CHOICE');
  assert.equal(identify('@可可').kind, 'CHOICE');
  assert.equal(identify('@可可', 'NAME').key, '可可');
  assert.equal(identify('000012', 'ACCOUNT').key, '000012');
  const rows = ['00', '01'].map((uid) => ({
    uid,
    catalog: { secUserId: `s${uid}`, displayName: '可可' },
  }));
  assert.equal(candidates(identify('@可可', 'NAME'), rows, []).length, 2);
  assert.equal(candidates(identify('000012', 'ACCOUNT'), rows, []).length, 0);
  const leads = [
    { hits: rows.map((c) => ({ uid: c.uid, workId: work, secUserId: c.catalog.secUserId })) },
  ];
  assert.equal(candidates(identify(`https://www.douyin.com/video/${work}`), rows, leads).length, 2);
});
test('TXT 逐行留证、保留空行后的原行号、相同输入只需核对一次，坏行不阻塞', async (t) => {
  const load = await setup(t);
  const { readImport } = await load('api/discoveryImport.ts');
  const input =
    '000017\tUID\r\n\r\n000017\tUID\r\n=SUM(B1:B2)\n@测试\t昵称\nhttps://www.douyin.com/video/00011';
  const file = new File([input], 'a.txt');
  const first = await readImport(file);
  assert.deepEqual(first, await readImport(file));
  assert.deepEqual(
    first.rows.map((r) => [r.line, r.kind, r.duplicate]),
    [
      [1, 'UID', undefined],
      [3, 'UID', 1],
      [4, 'BAD', undefined],
      [5, 'NAME', undefined],
      [6, 'VIDEO', undefined],
    ],
  );
  assert.equal(first.rows[2].raw, '=SUM(B1:B2)');
  assert.equal(first.rows[0].key, '000017');
  await assert.rejects(readImport(new File(['broken'], 'a.xlsx')));
  const tooMany = Array.from({ length: 501 }, (_, i) => `${i + 1}\tUID`).join('\n');
  await assert.rejects(readImport(new File([tooMany], 'too-many.txt')));
  await assert.rejects(readImport(new File(['x'.repeat(100 * 1024 + 1)], 'too-large.txt')));
});
test('抖音号按原文查找，代表作只展示直接共现且排除自己与推荐循环', async (t) => {
  const load = await setup(t);
  const { identify, candidates, related } = await load('domain/discovery.ts');
  const hits = ['01', '02', '03'].map((uid, i) => ({
    uid,
    workId: String(i + 4),
    account: '00' + i,
    secUserId: 's' + uid,
    name: '短剧',
  }));
  const pages = [
    { query: '甜宠', hits },
    { query: 'SIMILAR:01', hits: [hits[0], { uid: '04', workId: '90' }] },
  ];
  const rows = hits.map((h) => ({ uid: h.uid }));
  assert.deepEqual(candidates(identify('001', 'ACCOUNT'), rows, pages), [rows[1]]);
  assert.deepEqual(candidates(identify('1', 'ACCOUNT'), rows, pages), []);
  assert.equal(candidates(identify('@短剧', 'NAME'), rows, pages).length, 3);
  assert.deepEqual(
    related('4', pages).map((h) => h.uid),
    ['02', '03'],
  );
  assert.deepEqual(related('90', pages), []);
  assert.deepEqual(
    related('4', [...pages, { query: '冲突', hits: [{ uid: '99', workId: '4' }] }]),
    [],
  );
});

test('本机历史和缺口只接受本站原分配，暂停跟踪阻止执行，正式源仍不开放新发现计划', async (t) => {
  const load = await setup(t);
  const { collectionView } = await load('api/collection.ts');
  const { canSend, creatorBlocked } = await load('features/recovery/useStation.ts');
  const row = {
    uid: '001',
    owner: '本机',
    workstationId: 's',
    assignmentId: 'a',
    completed: 0,
    lastSeen: null,
    sources: ['IMPORT'],
    nextPosition: { cursor: '20' },
    catalog: {
      secUserId: 'abc',
      displayName: '博主',
      blocked: false,
      screening: 'PASSED',
      status: 'INCOMPLETE',
      pages: 1,
      items: [],
    },
  };
  const track = {
    uid: '001',
    assignmentId: 'a',
    mode: 'MANUAL',
    gaps: ['first', 'second'],
    gapCount: 1,
    last: null,
    next: null,
  };
  const local = {
    tracking: [track],
    plan: {
      enabled: false,
      start: 0,
      end: 0,
      offsetMinutes: 0,
      seed: null,
      keyword: null,
      boards: [],
    },
    pages: [],
  };
  const job = {
    id: 'second',
    uid: '001',
    endpoint: 'mock.catalog.page',
    state: 'REVIEW',
    fault: null,
    createdAt: 0,
    estimatedUsdMicros: null,
  };
  const state = {
    version: 1,
    provider: 'mock',
    workstationId: 's',
    policyVersion: 'p',
    keyVersion: 'k',
    batchId: 'b',
    settings: { autoCollect: false },
    truncated: false,
    creators: [row],
    jobs: [job],
    local,
  };
  const g = {
    online: true,
    locked: false,
    station: 's',
    assignments: [{ assignmentId: 'a', creatorUid: '001' }],
    holds: [],
    state,
  };
  assert(collectionView.safeParse(state).success);
  assert.equal(creatorBlocked(g, row), false);
  assert.equal(
    canSend(g, { action: 'history', uid: '001', assignmentId: 'other', offset: 0 }),
    false,
  );
  assert.equal(
    collectionView.safeParse({
      ...state,
      local: { ...local, tracking: [{ ...track, assignmentId: 'other' }] },
    }).success,
    false,
  );
  for (const change of [
    { id: 'different' },
    { state: 'PENDING' },
    { fault: 'READ_TIMEOUT' },
    { endpoint: 'mock.creator.page' },
  ])
    assert(creatorBlocked({ ...g, state: { ...state, jobs: [{ ...job, ...change }] } }, row));
  track.mode = 'PAUSED';
  assert(!creatorBlocked(g, row));
  assert(creatorBlocked(g, row, true));
  state.provider = 'tikhub';
  assert(!canSend(g, { action: 'plan', plan: { ...local.plan, enabled: true } }));
  assert(canSend(g, { action: 'track', uid: '001', assignmentId: 'a', mode: 'AUTO' }));
  assert(canSend(g, { action: 'track', uid: '001', assignmentId: 'a', mode: 'CATALOG' }));
});

test('矩阵目录核验总数、页码和权限，低分人工继续与 AI 通过分开', async (t) => {
  const load = await setup(t);
  const { directoryPage, detailPage, policySchema } = await load('api/creatorDirectory.ts');
  const { catalogAction } = await load('features/recovery/catalog.ts');
  const catalog = {
    secUserId: 'known',
    displayName: '蓝天',
    blocked: false,
    screening: 'PENDING',
    manualContinue: true,
    status: 'INCOMPLETE',
    pages: 1,
    items: [],
  };
  const row = {
    uid: '000002',
    owner: '甲',
    workstationId: 'a',
    assignmentId: 'x',
    lastSeen: 45,
    completed: 0,
    catalog,
    nextPosition: { cursor: '020' },
    sources: ['IMPORT'],
    eligible: false,
    control: {
      blocked: false,
      revision: 0,
      reason: null,
      screening: 'PENDING',
      issues: 0,
      hasGap: false,
      firstSource: 'IMPORT',
      firstStationId: 'a',
      completion: 'INCOMPLETE',
      lastCheckedAt: null,
    },
    assessment: null,
  };
  const page = { version: 1, total: 121, page: 11, pageSize: 12, items: [row] };
  assert(directoryPage.safeParse(page).success);
  const facts = {
    lastAttemptAt: 123,
    lastSuccessfulCheckAt: null,
    nextCheckAt: null,
    currentRunId: 'run-2',
    failureReason: null,
    hasGap: false,
  };
  const accepts = (tracking, control = {}, identity = {}) =>
    directoryPage.safeParse({
      ...page,
      items: [{ ...row, ...identity, control: { ...row.control, tracking, ...control } }],
    }).success;
  assert(accepts(null));
  assert(accepts(facts));
  assert(
    accepts({
      ...facts,
      lastSuccessfulCheckAt: 100,
      nextCheckAt: 100 + 60 * 86400000,
      currentRunId: null,
      failureReason: 'REVIEW',
    }),
  );
  assert(accepts(null, { blocked: true }, { workstationId: 'other', assignmentId: null }));
  for (const value of [
    false,
    0,
    '',
    [],
    {},
    { ...facts, unexpected: true },
    { ...facts, hasGap: 0 },
    { ...facts, hasGap: undefined },
    { ...facts, currentRunId: 'bad id' },
    { ...facts, currentRunId: 7 },
    { ...facts, lastAttemptAt: -1 },
    { ...facts, nextCheckAt: 8640000000000001 },
    { ...facts, lastSuccessfulCheckAt: 'now' },
    { ...facts, failureReason: '' },
    { ...facts, failureReason: 'x\0y' },
  ])
    assert(!accepts(value));
  assert(!accepts(facts, { blocked: true }));
  assert(!accepts(facts, { screening: 'REVIEW' }));
  assert(!accepts(facts, {}, { assignmentId: null }));
  assert(!accepts(facts, {}, { workstationId: null }));
  assert(!accepts(facts, {}, { catalog: { ...catalog, blocked: true } }));
  assert(!accepts(null, { trackingPaused: null }));
  assert(!directoryPage.safeParse({ ...page, total: 123 }).success);
  assert(!directoryPage.safeParse({ ...page, page: 0 }).success);
  assert.equal(catalogAction(catalog), '继续采集');
  assert.equal(catalogAction({ ...catalog, manualContinue: undefined }), undefined);
  assert.equal(catalogAction({ ...catalog, blocked: true }), undefined);
  const item = {
    workId: '00001',
    title: null,
    publishedAt: null,
    durationMs: null,
    mixId: null,
    episode: null,
    topics: ['短剧'],
    pinned: false,
  };
  const detail = {
    version: 1,
    page: 1,
    pageSize: 20,
    total: 1,
    creatorUid: row.uid,
    focus: ['00001'],
    sources: [],
    assessment: null,
    items: [item],
  };
  assert(detailPage.safeParse(detail).success);
  assert(!detailPage.safeParse({ ...detail, items: [{ ...item, durationMs: 0 }] }).success);
  assert(!detailPage.safeParse({ ...detail, items: [{ ...item, workId: 1 }] }).success);
  assert(
    policySchema.safeParse({
      version: 1,
      revision: 0,
      days: 60,
      sampleSize: 20,
      automatic: true,
      matrixDay: '2027-01-01',
      timeZone: 'Asia/Shanghai',
    }).success,
  );
});

test('导入分片按最终 UTF-8 字节和行数限制，跨片保留原行号和用途', async (t) => {
  const load = await setup(t);
  const { readImport, partitionImport } = await load('api/discoveryImport.ts');
  const { identify } = await load('domain/discovery.ts');
  const share = '1.23 复制链接 https://www.douyin.com/video/0001203?from=copy 打开抖音';
  assert.deepEqual(identify(share), { kind: 'VIDEO', key: '0001203' });
  assert.equal(identify(share + ' https://example.invalid').kind, 'BAD');
  assert.equal(identify('复制 https://v.douyin.com/Q_8a/ 打开').kind, 'SHORT');
  const file = new File(
    [
      Array.from({ length: 520 }, (_, i) =>
        i === 519
          ? '0000\tUID'
          : i < 501
            ? '000' + i + '\tUID'
            : '昵称' + i + '剧'.repeat(210) + '\t昵称',
      ).join('\n'),
    ],
    'batch.txt',
  );
  const batch = await readImport(file, true);
  const split = partitionImport(batch, 'DIRECT');
  assert.equal(split.length, 2);
  assert.equal(split[1].rows.at(-1).line, 520);
  assert.equal(batch.rows.at(-1).duplicate, 1);
  assert.deepEqual(partitionImport(await readImport(file, true), 'DIRECT'), split);
  assert.notEqual(partitionImport(batch, 'DISCOVER')[0].batchId, split[0].batchId);
  const long = await readImport(
    new File(
      [Array.from({ length: 415 }, (_, i) => '成长' + i + '语'.repeat(110) + '\t昵称').join('\n')],
      'long.txt',
    ),
    true,
  );
  const chunks = partitionImport(long, 'DISCOVER');
  assert.ok(chunks.length > 1);
  assert.equal(chunks.flatMap((s) => s.rows).length, 415);
  for (const { action, ...chunk } of [...split, ...chunks]) {
    assert.equal(action, 'importBatch');
    assert.ok(chunk.rows.length <= 500);
    assert.ok(Buffer.byteLength(JSON.stringify({ version: 1, ...chunk })) < 100 * 1024);
  }
});
