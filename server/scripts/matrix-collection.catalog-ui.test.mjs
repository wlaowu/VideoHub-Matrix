import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { createServer } from 'vite';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { SearchParamsContext } = require('next/dist/shared/lib/hooks-client-context.shared-runtime');
import { wire } from './matrix-collection.fixture.mjs';

test('管理台按矩阵快照展示目录和不同原单，旧快照可用，浏览不写入', async (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://127.0.0.1/#creators' });
  const { window } = dom;
  globalThis.window = window;
  globalThis.self = window;
  globalThis.document = window.document;
  const { render, cleanup, fireEvent, screen, within } = await import('@testing-library/react');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false,
    envDir: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    oxc: { jsx: { runtime: 'automatic' } },
    resolve: { tsconfigPaths: true },
  });
  t.after(async () => {
    cleanup();
    // Let React flush its queued passive effects before removing the JSDOM window.
    await new Promise((resolve) => setImmediate(resolve));
    await vite.close();
    dom.window.close();
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.self;
  });
  const { CollectionPage, DiscoveryPanel } = await vite.ssrLoadModule(
    '/apps/frontend/src/components/matrix/collection.tsx',
  );
  const { UserContext } = await vite.ssrLoadModule(
    '/apps/frontend/src/components/layout/user.context.tsx',
  );
  const { profile, first, view } = wire.catalog;
  const uid = first.intent.params.creatorUid;
  const creator = {
    uid,
    completed: 9,
    lastSeen: 1,
    sources: ['IMPORT'],
    owner: 'WS-01',
    assignmentId: 'id',
  };
  const data = {
    version: 1,
    provider: 'mock',
    configuration: 'READY',
    truncated: false,
    account: {
      warning: 'LOW',
      balanceUsdMicros: '3500000',
      lastSuccess: 1,
      accountRate: 2,
      endpointRate: 1,
    },
    stats: { dispatched: 3, estimatedUsdMicros: '5400', actualUsdMicros: '1500' },
    alerts: [],
    creators: [
      // A partial preview must still yield every work from the separate read endpoint.
      { ...creator, catalog: { ...view, total: view.items.length, items: first.page.items } },
      {
        ...creator,
        uid: '222',
        catalog: {
          ...view,
          blocked: true,
          status: 'INCOMPLETE',
          screening: 'PENDING',
          items: first.page.items,
          pages: 1,
        },
      },
      { ...creator, uid: '333' },
    ],
    jobs: [profile.intent.endpoint, first.intent.endpoint, undefined].map((endpoint, i) => ({
      station: 'WS-01',
      endpoint,
      orderId: 'order-' + i,
      id: 'request-' + i,
      executionId: 'exec-' + i,
      state: 'CONFIRMED',
      fault: i === 1 ? 'READ_TIMEOUT' : null,
      sent: true,
      estimatedUsdMicros: '1800',
      actualUsdMicros: i === 0 ? '1500' : null,
      createdAt: 1,
    })),
  };
  const requests = t.mock.method(globalThis, 'fetch', async (path) => {
    const url = new URL(path, 'http://127.0.0.1');
    const slice = (items) => ({
      version: 1,
      page: Number(url.searchParams.get('page')),
      pageSize: Number(url.searchParams.get('pageSize')),
      total: items.length,
      items,
    });
    if (url.pathname === '/matrix/collection') return Response.json(data);
    if (url.pathname === '/matrix/collection/creators') return Response.json(slice(data.creators));
    if (url.pathname === '/matrix/collection/works') {
      assert.equal(url.searchParams.get('uid'), uid);
      return Response.json(slice(view.items));
    }
    if (url.pathname === '/matrix/collection/history')
      return Response.json({
        ...slice(
          data.jobs
            .filter((job) => url.searchParams.get('state') !== 'fault' || job.fault)
            .map((job) => ({
              ...job,
              workstationId: 'ws-a',
              progress: 'PAGE',
              cursor: '0001',
              receiptId: 'rcpt-' + job.id,
              receivedAt: 2,
            })),
        ),
        stations: [
          {
            workstationId: 'ws-a',
            name: 'WS-01',
            total: 3,
            pending: 0,
            confirmed: 3,
            review: 0,
            failed: 0,
            fault: 1,
          },
        ],
        counts: { total: 3, pending: 0, confirmed: 3, review: 0, failed: 0, fault: 1 },
        events: [],
      });
    throw Error('Unexpected URL');
  });
  // The same role and search contexts the production components consume.
  const mount = (child) =>
    createElement(
      UserContext.Provider,
      { value: { orgId: 'org', role: 'ADMIN' } },
      createElement(SearchParamsContext.Provider, { value: new URLSearchParams() }, child),
    );
  const stations = [{ deviceName: 'WS-01', workstationId: 'ws-a' }];
  const screenView = render(mount(createElement(DiscoveryPanel, { stations })));
  const card = within(await screen.findByRole('article', { name: '博主 ' + uid }));
  card.getByText(view.displayName);
  card.getByText(new RegExp(view.secUserId));
  card.getByText('已完成 9 条');
  card.getByText('初筛已通过');
  card.getByText('目录已读完');
  card.getByText('已读 2 页 · 去重作品 3 部');
  const blocked = within(screen.getByRole('article', { name: '博主 222' }));
  blocked.getByText('目录未读完');
  blocked.getByText('等待初筛');
  blocked.getByText('已限制采集');
  assert.equal(blocked.queryByRole('button', { name: /转移/ }), null);
  assert.doesNotMatch(screen.getByRole('article', { name: '博主 333' }).textContent, /目录|初筛/);
  screen.getByRole('button', { name: '发现成效与策略' });
  const link = screen.getByRole('link', { name: '采集原单' });
  assert.equal(link.getAttribute('href'), '/collection');
  // Next routing is exercised with the real browser. Verify both read projections here.
  fireEvent.click(card.getByText('已读 2 页 · 去重作品 3 部'));
  for (const item of view.items) await card.findByText(item.title);
  screenView.rerender(mount(createElement(CollectionPage)));
  await screen.findByRole('heading', { name: '采集原单', level: 1 });
  for (const [index, label] of ['身份查询', '作品目录'].entries()) {
    const panel = await screen.findByLabelText('执行 exec-' + index);
    assert(panel.querySelector('summary').textContent.includes(label));
    fireEvent.click(panel.querySelector('summary'));
    assert.match(panel.textContent, /预计\$0\.0018/);
    assert(panel.textContent.includes(index === 0 ? '实扣$0.0015' : '实扣—'));
  }
  assert.doesNotMatch(screen.getByLabelText('执行 exec-2').textContent, /身份查询|作品目录/);
  const historical = (panel) => {
    assert.match(panel.textContent, /已确认/);
    assert.match(panel.textContent, /历史异常 · 等待回执超时/);
    assert.match(panel.textContent, /首份回执 rcpt-request-1/);
    assert.match(panel.textContent, /首次收到 /);
  };
  historical(screen.getByLabelText('执行 exec-1'));
  assert.doesNotMatch(screen.getByLabelText('执行 exec-0').textContent, /历史异常/);
  screenView.rerender(mount(createElement(CollectionPage, { view: 'issues' })));
  await screen.findByRole('heading', { name: '异常原单', level: 1 });
  historical(await screen.findByLabelText('执行 exec-1'));
  assert.equal(screen.queryByLabelText('执行 exec-0'), null);
  screenView.rerender(mount(createElement(CollectionPage, { view: 'usage' })));
  await screen.findByRole('heading', { name: '消费统计', level: 1 });
  const charge = await screen.findByLabelText('执行 exec-1');
  fireEvent.click(charge.querySelector('summary'));
  historical(charge);
  assert.ok(requests.mock.calls.length);
  assert.deepEqual(
    new Set(requests.mock.calls.map(({ arguments: [url] }) => url.split('?')[0])),
    new Set([
      '/matrix/collection',
      '/matrix/collection/creators',
      '/matrix/collection/works',
      '/matrix/collection/history',
    ]),
  );
  assert.equal(screen.queryByText(/充值|人工核销|模拟故障|mock\./), null);
  screen.getByText('余额偏低');
  assert(
    requests.mock.calls.every(
      ({ arguments: [url, options] }) =>
        [
          '/matrix/collection',
          '/matrix/collection/creators',
          '/matrix/collection/works',
          '/matrix/collection/history',
        ].includes(url.split('?')[0]) && options.method === 'GET',
    ),
  );
});
