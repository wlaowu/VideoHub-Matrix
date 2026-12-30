// Regression probes for the developer console. No server or real writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
const root = resolve('server'),
  req = createRequire(join(root, 'package.json'));
const { JSDOM } = req('jsdom');
const dom = new JSDOM('<body></body>', { url: 'http://127.0.0.1/#overview' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const { createElement: h } = req('react');
const { render, cleanup, screen, fireEvent, waitFor } = req('@testing-library/react');
const { createServer } = await import(req.resolve('vite'));
const cacheDir = mkdtempSync(join(tmpdir(), 'q09-control-'));
const vite = await createServer({
  root,
  cacheDir,
  configFile: false,
  envDir: false,
  server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  ssr: { noExternal: ['next'] },
  optimizeDeps: { noDiscovery: true },
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: { tsconfigPaths: true },
});
try {
  const { default: Console } = await vite.ssrLoadModule(
    '/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx',
  );
  const { Creators } = await vite.ssrLoadModule(
    '/apps/frontend/src/components/matrix/recovery/Ownership.tsx',
  );
  const log = (scenario, actual) => console.log(JSON.stringify({ scenario, ...actual }));
  const snapshot = (done = 0) => ({
    jobs: [{ id: 'sample', done, reported: 0, sent: 1, fault: null }],
    events: [],
    holds: [],
    packets: 1,
    beat: Date.now(),
    offline: false,
    active: false,
  });
  const post = [];
  let data = snapshot();
  globalThis.fetch = async (url, init) => {
    assert.ok(url.startsWith('/api/workstation'));
    if (init.method === 'POST')
      post.push({
        action: new URL(url, dom.window.location.href).searchParams.get('action'),
        body: init.body ?? null,
      });
    return { ok: true, status: 200, json: async () => data };
  };
  for (const done of [0, '0', 1]) {
    data = snapshot(done);
    render(h(Console));
    const row = (await screen.findByText('sample')).closest('tr');
    const result = Array.from(row.querySelectorAll('td'), (el) => el.textContent);
    log('job', { done, result });
    assert.equal(result[3], done === 0 ? '处理中' : '已完成');
    cleanup();
  }
  const a = { scope: 'mock.catalog.page', reason: '403', until: null };
  const b = { scope: 'mock.creator.profile', reason: '403', until: null };
  for (const holds of [
    [a, b],
    [b, a],
  ]) {
    data = { ...snapshot(), holds };
    render(h(Console));
    const button = await screen.findByRole('button', { name: '恢复接口权限' });
    const text = screen.getByRole('complementary').textContent;
    const firstVisible = text.includes(holds[0].scope);
    const message = text.includes('发现接口权限受限');
    fireEvent.click(button);
    await screen.findByText(/已收到服务端确认/);
    log('hold-order', { first: holds[0].scope, firstVisible, message, submitted: post.at(-1) });
    assert.equal(firstVisible, false);
    assert.equal(message, true);
    cleanup();
  }
  assert.deepEqual(post, [
    { action: 'restore', body: null },
    { action: 'restore', body: null },
  ]);
  const controls = { disabled: false, write: () => assert.fail('No write was requested') };
  function table(assignmentId) {
    return h(Creators, {
      controls,
      data: {
        ...snapshot(),
        creators: [
          {
            uid: '0007',
            owner: 'WS-01',
            assignmentId,
            sources: ['IMPORT'],
            completed: 0,
            lastSeen: 1,
          },
        ],
        stations: ['WS-01', 'WS-02'].map((name) => ({
          name,
          disabled: false,
          offline: false,
          beat: Date.now(),
          creators: 0,
        })),
      },
    });
  }
  const { rerender } = render(table('as-1'));
  const transfer = () => screen.getByRole('button', { name: '转移至 WS-02 · 0007' });
  fireEvent.click(transfer());
  assert.equal(transfer().getAttribute('aria-expanded'), 'true');
  rerender(table('as-1'));
  assert.equal(transfer().getAttribute('aria-expanded'), 'true');
  rerender(table('as-2'));
  const reset = transfer().getAttribute('aria-expanded') === 'false';
  log('assignment-change', { reset });
  assert.ok(reset);
} finally {
  cleanup();
  await vite.close();
  dom.window.close();
  rmSync(cacheDir, { recursive: true, force: true });
}
