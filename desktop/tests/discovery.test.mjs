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

test('本机历史和缺口只接受本站原分配，其他 REVIEW、暂停跟踪和正式源定时均不放行', async (t) => {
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
  assert(creatorBlocked(g, row));
  state.provider = 'tikhub';
  assert(!canSend(g, { action: 'plan', plan: { ...local.plan, enabled: true } }));
  assert(!canSend(g, { action: 'track', uid: '001', assignmentId: 'a', mode: 'AUTO' }));
});
