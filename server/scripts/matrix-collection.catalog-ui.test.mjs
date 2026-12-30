import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { createServer } from 'vite';
import { wire } from './matrix-collection.fixture.mjs';

test('管理台按矩阵快照展示目录和不同原单，旧快照可用，浏览不写入', async (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://127.0.0.1/#creators' });
  const { window } = dom;
  globalThis.window = window;
  globalThis.document = window.document;
  const { render, cleanup, fireEvent, screen, within } = await import('@testing-library/react');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false,
    envDir: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    ssr: { noExternal: ['next'] },
    optimizeDeps: { noDiscovery: true },
    oxc: { jsx: { runtime: 'automatic' } },
    resolve: { tsconfigPaths: true },
  });
  t.after(async () => {
    cleanup();
    await vite.close();
    dom.window.close();
    delete globalThis.document;
    delete globalThis.window;
  });
  const { CollectionRead } = await vite.ssrLoadModule(
    '/apps/frontend/src/components/matrix/collection-data.tsx',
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
      { ...creator, catalog: view },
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
      sent: true,
      estimatedUsdMicros: '1800',
      actualUsdMicros: i === 0 ? '1500' : null,
      createdAt: 1,
    })),
  };
  const requests = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => data,
  }));
  const screenView = render(
    createElement(CollectionRead, { discovery: true, read: globalThis.fetch }),
  );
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
  const link = screen.getByRole('link', { name: '采集原单' });
  assert.equal(link.getAttribute('href'), '/collection');
  // Next routing is exercised with the real browser. Verify both read projections here.
  screenView.rerender(createElement(CollectionRead, { read: globalThis.fetch }));
  await screen.findByRole('heading', { name: '采集原单', level: 1 });
  for (const [index, label] of ['身份查询', '作品目录'].entries()) {
    const panel = screen.getByLabelText('执行 exec-' + index);
    assert(panel.querySelector('summary').textContent.includes(label));
    fireEvent.click(panel.querySelector('summary'));
    assert.match(panel.textContent, /预计\$0\.0018/);
    assert(panel.textContent.includes(index === 0 ? '实扣$0.0015' : '实扣—'));
  }
  assert.doesNotMatch(screen.getByLabelText('执行 exec-2').textContent, /身份查询|作品目录/);
  assert.ok(requests.mock.calls.length);
  assert.equal(screen.queryByText(/充值|人工核销|模拟故障|mock\./), null);
  screen.getByText('余额偏低');
  assert(
    requests.mock.calls.every(
      ({ arguments: [url, options] }) => url === '/matrix/collection' && options.method === 'GET',
    ),
  );
});
