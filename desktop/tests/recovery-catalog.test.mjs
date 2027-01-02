import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import fixture from '../contracts/fixtures/collection-v1.json' with { type: 'json' };

const { homepage, first, view } = fixture.catalog;
const { creatorUid: uid, secUserId } = first.intent.params;
const creator = {
  uid,
  owner: '本机',
  workstationId: 'station-a',
  nextPosition: { cursor: '101' },
  assignmentId: 'assignment-7',
  sources: ['IMPORT'],
  completed: 9,
  lastSeen: 1,
  catalog: view,
};
const preview = { uid, secUserId, displayName: view.displayName, blocked: false };
let vite, catalog, Creators, CatalogDetail;
before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  const load = (name) => vite.ssrLoadModule('/apps/web/src/features/recovery/' + name);
  ({ Creators } = await load('Creators.tsx'));
  catalog = await load('catalog.ts');
  ({ CatalogDetail } = await load('CatalogDetail.tsx'));
});
after(() => vite?.close());

test('统一搜索仅提取标准主页的原始标识，拒绝伪造链接和 URL 规范化绕过', () => {
  for (const input of [
    homepage,
    homepage + '/?a=1#top',
    'https://douyin.com:443/user/' + secUserId,
  ]) {
    assert.equal(catalog.homepageId(input), secUserId);
  }
  assert.equal(catalog.homepageId('https://douyin.com/user/' + 'z'.repeat(256)), 'z'.repeat(256));
  assert.equal(catalog.homepageId('普通关键词'), undefined);
  for (const input of [
    'https://www.douyin.com.evil.test/user/1',
    'https://evil.test@douyin.com/user/1',
    'https://@douyin.com/user/1',
    'https://douyin.com:8443/user/x',
    'http://douyin.com/user/1',
    'https://douyin.com/a/../user/x',
    'https://douyin.com/user/%61',
    'https://douyin.com/user/' + 'z'.repeat(257),
    homepage + '/video',
    homepage + '\\extra',
    'https://douyin.com/user/汉字',
    '//douyin.com/user/x',
    'https://douyin.com/user/',
    'https://douyin.com/user/X\n',
    'www.douyin.com/user/x',
    'https://www.douyin.com/user/x/..',
  ])
    assert.equal(catalog.homepageId(input), null, input);
});

test('只有当前预览与现有映射匹配且无归属、无限制时才能添加', () => {
  const row = { ...creator, owner: null, workstationId: null, assignmentId: null };
  assert.equal(catalog.previewStatus(preview, [row], 'station-a'), 'available');
  assert.equal(catalog.previewStatus(preview, [creator], 'station-a'), 'mine');
  assert.equal(catalog.previewStatus(preview, [creator], 'station-b'), 'other');
  assert.equal(catalog.previewStatus({ ...preview, blocked: true }, [row], 'station-a'), 'blocked');
  assert.equal(
    catalog.previewStatus(preview, [{ ...row, catalog: { ...view, blocked: true } }], 'station-a'),
    'blocked',
  );
  assert.equal(catalog.previewStatus(preview, [{ ...row, uid: '456' }], 'station-a'), 'conflict');
  assert.equal(
    catalog.previewStatus(
      preview,
      [{ ...row, catalog: { ...view, secUserId: 'other' } }],
      'station-a',
    ),
    'conflict',
  );
  assert(!catalog.matchesPreview(preview, { ...preview, uid: '1' }));
  assert(!catalog.matchesPreview(preview, { ...preview, secUserId: secUserId.toLowerCase() }));
  assert(!catalog.matchesPreview(preview, null));
});

test('目录快照仅接受可核验的文本 ID、进度和元数据', () => {
  assert(catalog.validCatalog(view));
  for (const bad of [
    { pages: 0 },
    { status: 'PARTIAL' },
    { blocked: 0 },
    { items: [] },
    { screening: 'unknown' },
    { items: [...view.items, view.items[0]] },
    ...[
      { workId: 3 },
      { mixId: 1 },
      { durationMs: 0 },
      { episode: 0 },
      { publishedAt: '2026-02-29T00:00:00.000Z' },
    ].map((change) => ({ items: [{ ...view.items[0], ...change }] })),
  ])
    assert(!catalog.validCatalog({ ...view, ...bad }));
});

const workspace = {
  station: 'station-a',
  assignments: [{ creatorUid: uid, assignmentId: creator.assignmentId }],
  holds: [],
  online: true,
  blocked: false,
  locked: false,
  state: { provider: 'mock', creators: [creator], jobs: [] },
};
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const detail = (change = {}, mine = true, who = creator) =>
  render(CatalogDetail, { creator: { ...who, catalog: { ...view, ...change } }, workspace, mine });

test('目录详情显示完整元数据，未知集号不推断，已读页独立于任务计数', () => {
  const html = detail();
  for (const item of view.items) {
    assert(html.includes(item.workId));
    assert(html.includes(item.title));
    assert(html.includes(item.publishedAt));
  }
  assert.match(html, /未知/);
  assert.match(html, /已读 2 页/);
  assert.match(html, /3 部作品/);
  assert.match(html, /01:29/);
  assert.doesNotMatch(html, /继续采集|读取首屏/);
  const list = render(Creators, { workspace, page: 'creators' });
  assert.match(list, /9 次/);
  assert.match(list, /作品目录/);
});

test('仅有效本机分配可读首屏，初筛通过后可续读，共享结果只读', () => {
  const pending = { status: 'INCOMPLETE', screening: 'PENDING', pages: 1, items: first.page.items };
  assert.match(detail(pending), /待评估/);
  assert.match(detail(pending), /未读完/);
  assert.doesNotMatch(detail(pending), /<button/);
  assert.match(detail({ ...pending, status: 'UNREAD', pages: 0, items: [] }), /读取首屏/);
  const more = { ...pending, screening: 'PASSED' };
  assert.match(detail(more), /<button[^>]+aria-label="继续采集 /);
  for (const html of [
    detail({ ...more, blocked: true }),
    detail(more, false),
    detail(more, true, { ...creator, assignmentId: null }),
    detail(more, true, { ...creator, owner: '其他站', workstationId: 'station-b' }),
  ])
    assert.doesNotMatch(html, /继续采集|读取首屏/);
  const shared = render(Creators, {
    workspace: {
      ...workspace,
      state: {
        jobs: [],
        creators: [{ ...creator, owner: null, workstationId: null, assignmentId: null }],
      },
    },
    page: 'creators',
  });
  assert.match(shared, /作品目录/);
  assert.doesNotMatch(shared, /添加采集|立即采集/);
});

test('主页和目录快照保留原文，拒绝 NUL、空标题和超出正 int32 的集号或时长', () => {
  for (const text of [
    '\u0000甲',
    ' \t\u3000',
    '\ufeff',
    '\u0085',
    '\ufeff\u0085\u3000',
    '\u0085\ufeff',
  ]) {
    assert.equal(catalog.validPreview({ ...preview, displayName: text }), false);
    assert.equal(
      catalog.validCatalog({ ...view, items: [{ ...view.items[0], title: text }] }),
      false,
    );
  }
  const original = '\u0085  示例 作者  \ufeff';
  const author = { ...preview, displayName: original };
  const works = { ...view, items: [{ ...view.items[0], title: original }] };
  assert(catalog.validPreview(author));
  assert(catalog.validCatalog(works));
  assert.equal(author.displayName, original);
  assert.equal(works.items[0].title, original);
  for (const field of ['durationMs', 'episode'])
    for (const n of [0, 1, 2147483647, 2147483648]) {
      assert.equal(
        catalog.validCatalog({ ...view, items: [{ ...view.items[0], [field]: n }] }),
        n >= 1 && n <= 2147483647,
      );
    }
});

test('未决记录只暂停对应博主，账户、接口、过期与站点锁仍生效', () => {
  const pending = {
    id: 'collision',
    endpoint: 'mock.creator.profile',
    uid: null,
    state: 'PENDING',
    fault: null,
  };
  const more = { ...creator, catalog: { ...view, status: 'INCOMPLETE' } };
  function disabled(jobs = [], holds = [], flags = {}) {
    const state = { ...workspace.state, jobs, holds };
    const html = render(CatalogDetail, {
      creator: more,
      mine: true,
      workspace: { ...workspace, state, holds: holds.map((h) => h.scope), ...flags },
    });
    const button = html.match(/<button[^>]+aria-label="继续采集 [^>]+>/)?.[0];
    assert.ok(button);
    return button.includes('disabled=""');
  }
  assert(!disabled([pending]));
  assert(!disabled([{ ...pending, endpoint: undefined, uid: '001' }]));
  assert(disabled([{ ...pending, uid, endpoint: 'mock.catalog.page' }]));
  assert(
    disabled([
      {
        ...pending,
        uid,
        endpoint: 'mock.catalog.page',
        state: 'FAILED',
        fault: 'CATALOG_NO_PROGRESS',
      },
    ]),
  );
  assert(!disabled([{ ...pending, uid: '001', state: 'FAILED', fault: 'IDENTITY_CONFLICT' }]));
  const timeout = {
    ...pending,
    uid,
    endpoint: 'mock.catalog.page',
    state: 'REVIEW',
    fault: 'READ_TIMEOUT',
  };
  assert(disabled([timeout]));
  assert(!disabled([{ ...timeout, uid: '001' }]));
  assert(!disabled([{ ...timeout, state: 'CONFIRMED' }]));
  assert(disabled([], [{ scope: 'account' }]));
  assert(disabled([], [{ scope: 'mock.catalog.page' }]));
  assert(!disabled([], [{ scope: 'mock.creator.profile' }]));
  assert(disabled([], [], { locked: true }));
  assert(disabled([], [], { online: false }));
});

test('已读完且无后继页的当前分配可从最新页手动复查，自动仍受模式和到期时间限制', async () => {
  const { canSend, creatorBlocked } = await vite.ssrLoadModule(
    '/apps/web/src/features/recovery/useStation.ts',
  );
  const finished = { ...creator, nextPosition: null };
  const cmd = { action: 'collectCreator', uid, assignmentId: creator.assignmentId };
  const track = {
    uid,
    assignmentId: creator.assignmentId,
    mode: 'PAUSED',
    gaps: [],
    gapCount: 0,
    lastSuccessfulCheckAt: Date.now(),
    nextCheckAt: Date.now() + 60 * 86400000,
  };
  const gate = {
    ...workspace,
    state: {
      ...workspace.state,
      workstationId: 'station-a',
      creators: [finished],
      local: { tracking: [track] },
    },
  };
  const html = render(CatalogDetail, { creator: finished, mine: true, workspace: gate });
  assert.match(html, /<button[^>]+aria-label="从最新页复查 /);
  assert.doesNotMatch(html, /继续采集|读取首屏/);
  assert(canSend(gate, cmd));
  assert(creatorBlocked(gate, finished, true));
  track.mode = 'AUTO';
  assert(creatorBlocked(gate, finished, true));
  assert(canSend(gate, cmd));
  track.nextCheckAt = Date.now() - 1;
  assert(!creatorBlocked(gate, finished, true));
  track.mode = 'CATALOG';
  assert(!creatorBlocked(gate, finished, true));
  track.mode = 'MANUAL';
  assert(creatorBlocked(gate, finished, true));
  for (const change of [
    { online: false },
    { locked: true },
    { holds: ['account'] },
    { holds: ['mock.catalog.page'] },
    { assignments: [] },
    { state: { ...gate.state, provider: 'disabled' } },
    { state: { ...gate.state, jobs: [{ uid, state: 'PENDING' }] } },
  ]) {
    assert(!canSend({ ...gate, ...change }, cmd));
  }
  for (const row of [
    creator,
    { ...finished, assignmentId: 'stale' },
    { ...finished, workstationId: 'other' },
    { ...finished, catalog: { ...view, blocked: true } },
    { ...finished, catalog: { ...view, screening: 'PENDING' } },
    { ...finished, catalog: { ...view, status: 'INCOMPLETE' } },
    { ...finished, catalog: { ...view, status: 'UNREAD', pages: 0, items: [] } },
  ]) {
    assert(creatorBlocked(gate, row));
    assert.doesNotMatch(
      render(CatalogDetail, { creator: row, mine: true, workspace: gate }),
      /从最新页复查/,
    );
  }
  assert.doesNotMatch(detail({}, false, finished), /从最新页复查/);
  assert(
    !creatorBlocked(gate, {
      ...finished,
      catalog: { ...view, screening: 'PENDING', manualContinue: true },
    }),
  );
});
