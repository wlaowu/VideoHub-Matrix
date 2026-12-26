import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, resolveConfig } from 'vite';
import desktop from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const configFile = fileURLToPath(new URL('../apps/web/vite.config.ts', import.meta.url));

test('开发服务只使用 Matrix 专用回环地址，正式页面不放行开发端口', async () => {
  const { server } = await resolveConfig({ configFile, logLevel: 'error' }, 'serve');
  const origin = `http://${server.host}:${server.port}`;
  assert.equal(origin, 'http://127.0.0.1:5297');
  assert.equal(server.strictPort, true);
  assert.equal(desktop.build.devUrl, origin);
  const { csp, devCsp } = desktop.app.security;
  const policy = devCsp.split(/[;\s]+/);
  assert.ok(policy.includes(origin));
  assert.ok(policy.includes(origin.replace('http:', 'ws:')));
  assert.doesNotMatch(devCsp, /:5197\b/);
  assert.doesNotMatch(csp, /127\.0\.0\.1/);
});

async function assertIsolatedBuild() {
  const result = await build({
    configFile,
    logLevel: 'error',
    build: { write: false },
  });
  const output = [result].flat().flatMap((bundle) => bundle.output);
  assert.match(
    output.find((item) => item.fileName === 'index.html').source,
    /<title>VideoHub Matrix<\/title>/,
  );
  const chunks = output.filter((item) => item.type === 'chunk');
  assert.ok(chunks.some((chunk) => chunk.isEntry));
  const modules = chunks.flatMap((chunk) => Object.keys(chunk.modules));
  assert.deepEqual(
    modules.filter((id) =>
      /\/(?:features\/workstation\/|hooks\/useWorkstation\.|api\/(?:workstation|pendingStart)\.|contracts\/workstation\.)/.test(
        id.replaceAll('\\', '/'),
      ),
    ),
    [],
  );
  for (const { code } of chunks) {
    assert.equal(code.includes('#workstation'), false);
    assert.equal(code.includes('workstation-lab.pending-start'), false);
  }
}

test('默认 Web 构建不包含模拟工作站、任务指令和未确认请求存储', assertIsolatedBuild);

test('从开发环境发起 Web 构建也必须排除模拟工作站', async (t) => {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  process.env.NODE_ENV = 'development';
  await assertIsolatedBuild();
});
