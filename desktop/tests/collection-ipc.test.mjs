import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const actor = { workstationId: 'station-a', stamp: 'ed3fa30d-5142-4feb-9b17-c09a8f4a83be' };
const uid = '00000001234567890123456789012345';
const person = {
  uid,
  workstationId: actor.workstationId,
  owner: '同名工作站',
  assignmentId: 'a',
  completed: 0,
  sources: ['IMPORT'],
  catalog: {
    secUserId: 'profile',
    displayName: '作者',
    screening: 'PENDING',
    status: 'UNREAD',
    blocked: false,
    pages: 0,
    items: [],
  },
  nextPosition: { cursor: '0' },
  lastSeen: 0,
};
const reply = {
  version: 1,
  provider: 'mock',
  workstationId: actor.workstationId,
  truncated: false,
  creators: [person],
  jobs: [],
  settings: { autoCollect: false },
  batchId: 'b',
  policyVersion: 'p',
  keyVersion: 'k',
};
const preview = { uid, displayName: '作者', secUserId: 'profile', blocked: false };

async function setup(t) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  return (path) => vite.ssrLoadModule('/apps/web/src/' + path);
}

test('采集操作只发送当前快照号和受控命令，拒绝过期响应、错站与异常目录', async (t) => {
  const load = await setup(t);
  const { collectionRequest } = await load('api/collection.ts');
  const previous = globalThis.window;
  globalThis.window = {};
  t.after(() => {
    clearMocks();
    if (previous) globalThis.window = previous;
    else delete globalThis.window;
  });
  let value = reply;
  const calls = [];
  mockIPC((name, payload) => {
    calls.push({ name, payload });
    if (value === 'stale') throw 'stale';
    return value;
  });
  const cmd = { action: 'claim', uid, source: 'IMPORT' };
  assert.deepEqual(await collectionRequest(actor, cmd), reply);
  assert.deepEqual(calls, [
    { name: 'collection_action', payload: { stamp: actor.stamp, command: cmd } },
  ]);
  for (const bad of [
    { workstationId: 'other' },
    { provider: 'unexpected' },
    { creators: [person, person] },
    { creators: [{ ...person, uid: 2 }] },
    { creators: [{ ...person, workstationId: 'other' }] },
    {
      creators: [
        {
          ...person,
          workstationId: 'other',
          assignmentId: null,
          catalog: { ...person.catalog, items: [{}] },
        },
      ],
    },
    { jobs: [{}] },
    { settings: { autoCollect: 1 } },
  ]) {
    value = { ...reply, ...bad };
    await assert.rejects(collectionRequest(actor, { action: 'snapshot' }));
  }
  value = { ...reply, preview };
  await assert.rejects(collectionRequest(actor, { action: 'previewCreator', secUserId: 'wrong' }));
  assert.equal(
    (await collectionRequest(actor, { action: 'previewCreator', secUserId: 'profile' })).preview
      .uid,
    uid,
  );
  value = 'stale';
  const start = calls.length;
  await assert.rejects(collectionRequest(actor, cmd));
  assert.equal(calls.length, start + 1);
});

test('当前设备与共享目录必须同时确认归属，长 UID 按文本处理', async (t) => {
  const load = await setup(t);
  const { owns, creatorBlocked, canSend } = await load('features/recovery/useStation.ts');
  const actorState = {
    station: actor.workstationId,
    assignments: [{ creatorUid: uid, assignmentId: 'a' }],
    online: true,
    locked: false,
    holds: [],
    state: reply,
  };
  assert(owns(actorState, person));
  assert(!creatorBlocked(actorState, person));
  for (const change of [
    { station: 'other' },
    { assignments: [] },
    { assignments: [{ creatorUid: uid, assignmentId: 'old' }] },
  ]) {
    assert(!owns({ ...actorState, ...change }, person));
    assert(creatorBlocked({ ...actorState, ...change }, person));
  }
  assert(
    !canSend(
      { ...actorState, state: { ...reply, provider: 'disabled' } },
      { action: 'collectCreator', uid, assignmentId: 'a' },
    ),
  );
  assert(!canSend(actorState, { action: 'collectCreator', uid, assignmentId: 'expired' }));
  assert(!canSend(actorState, { action: 'claim', uid, source: 'IMPORT' }));
  assert(!canSend(actorState, { action: 'search', source: 'SEARCH', query: 'HOT:1' }));
  assert(!canSend(actorState, { action: 'search', source: 'SEARCH', query: 'SIMILAR:123' }));
});

test('任务页区分未知费用和零费用，内部接口、密钥、未验证错误不会显示', async (t) => {
  const load = await setup(t);
  const { CollectionPage } = await load('features/recovery/Recovery.tsx');
  const job = {
    uid,
    id: 'req_a',
    state: 'REVIEW',
    createdAt: 1000,
    estimatedUsdMicros: null,
    endpoint: 'mock.catalog.page',
    fault: 'sensitive-fault',
  };
  const jobs = [
    job,
    { ...job, id: 'req_b', state: 'CONFIRMED', estimatedUsdMicros: '0', fault: null },
  ];
  const workspace = {
    station: actor.workstationId,
    state: { ...reply, jobs },
    online: true,
    locked: false,
    holds: [],
  };
  const view = (page) => renderToStaticMarkup(createElement(CollectionPage, { workspace, page }));
  assert.match(view('issues'), /待核对/);
  assert.match(view('issues'), /未知/);
  assert.match(view('history'), /\$0\.00/);
  assert.doesNotMatch(view('history'), /mock\.|sensitive-fault/);
  assert.doesNotMatch(view('issues'), /sensitive-fault/);
});

test('原机明确未放行仅能对同 UID 同分配的单笔待发目录请求重新核验', async (t) => {
  const load = await setup(t);
  const { collectionView } = await load('api/collection.ts');
  const { canSend, explain } = await load('features/recovery/useStation.ts');
  const { CatalogDetail } = await load('features/recovery/CatalogDetail.tsx');
  const { CollectionPage } = await load('features/recovery/Recovery.tsx');
  const job = {
    uid,
    id: 'original',
    endpoint: 'mock.catalog.page',
    state: 'PENDING',
    createdAt: 1,
    fault: null,
    estimatedUsdMicros: null,
  };
  const creator = { ...person, deferredRequestId: job.id };
  const state = { ...reply, creators: [creator], jobs: [job] };
  const parsed = collectionView.parse(state);
  assert.equal(parsed.creators[0].deferredRequestId, job.id);
  const g = {
    online: true,
    station: actor.workstationId,
    locked: false,
    holds: [],
    assignments: [{ assignmentId: 'a', creatorUid: uid }],
    state: parsed,
  };
  const cmd = { action: 'collectCreator', uid, assignmentId: 'a' };
  assert(canSend(g, cmd));
  const detail = renderToStaticMarkup(
    createElement(CatalogDetail, { workspace: g, creator, mine: true }),
  );
  assert.match(detail, /重新核验并采集/);
  assert.doesNotMatch(detail, /<button[^>]+disabled=""/);
  const tasks = renderToStaticMarkup(
    createElement(CollectionPage, { workspace: g, page: 'tasks' }),
  );
  assert.match(tasks, /待重新核验/);
  assert(!canSend(g, { ...cmd, assignmentId: 'retired' }));
  for (const delta of [
    { online: false },
    { locked: true },
    { station: 'other' },
    { assignments: [] },
    { holds: ['account'] },
    { holds: [job.endpoint] },
  ]) {
    assert(!canSend({ ...g, ...delta }, cmd));
  }
  for (const change of [
    { id: 'other' },
    { uid: '123' },
    { state: 'REVIEW' },
    { state: 'FAILED' },
    { state: 'CONFIRMED' },
    { fault: 'READ_TIMEOUT' },
    { estimatedUsdMicros: '0' },
    { endpoint: 'mock.creator.page' },
  ]) {
    const invalid = { ...state, jobs: [{ ...job, ...change }] };
    assert(!collectionView.safeParse(invalid).success);
    assert(!canSend({ ...g, state: invalid }, cmd));
  }
  const multiple = { ...state, jobs: [job, { ...job, id: 'other' }] };
  assert(!collectionView.safeParse(multiple).success);
  assert(!canSend({ ...g, state: multiple }, cmd));
  assert(!canSend({ ...g, state: { ...state, creators: [person] } }, cmd));
  assert.match(explain('paused'), /暂停.*解除/);
  assert.match(explain('rate_limited'), /限流/);
  assert.match(explain('denied'), /权限/);
  assert.doesNotMatch(explain('other'), /暂停|重试/);
});
