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
  const { default: Console } = await vite.ssrLoadModule(
    '/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx',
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
    jobs: [],
    events: [],
    holds: [],
    packets: 0,
    stations: [{ name: 'WS-01' }, { name: 'WS-02' }],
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
    orders: [profile.intent.endpoint, first.intent.endpoint, undefined].map((endpoint, i) => ({
      station: 'WS-01',
      endpoint,
      orderId: 'order-' + i,
      requestId: 'request-' + i,
      executionId: 'exec-' + i,
      state: 'PAGE',
      reserved: '0',
      estimate: '1800',
      actual: i === 0 ? '1500' : null,
      createdAt: 1,
    })),
  };
  const requests = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => data,
  }));
  render(createElement(Console));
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
  fireEvent.click(screen.getByRole('link', { name: '采集原单' }));
  await screen.findByRole('heading', { name: '采集原单', level: 1 });
  for (const [index, label] of ['身份查询', '作品目录'].entries()) {
    const panel = screen.getByLabelText('执行 exec-' + index);
    assert(panel.querySelector('summary').textContent.includes(label));
    fireEvent.click(panel.querySelector('summary'));
    assert.match(panel.textContent, /预计\$0\.0018/);
    assert(panel.textContent.includes(index === 0 ? '实扣$0.0015' : '实扣—'));
  }
  assert.doesNotMatch(screen.getByLabelText('执行 exec-2').textContent, /身份查询|作品目录/);
  assert(
    requests.mock.calls.every(
      ({ arguments: [url, options] }) => url === '/api/workstation' && options.method === 'GET',
    ),
  );
});
