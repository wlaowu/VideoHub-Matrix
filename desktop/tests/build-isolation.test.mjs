import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, resolveConfig } from 'vite';
import desktop from '../crates/desktop-shell/tauri.conf.json' with { type: 'json' };

const configFile = fileURLToPath(new URL('../apps/web/vite.config.ts', import.meta.url));

test('开发服务只使用 Matrix 专用回环地址，正式页面不放行开发端口', async () => {
  const { server, define } = await resolveConfig({ configFile, logLevel: 'error' }, 'serve');
  assert.equal(define.__WORKSTATION_DEV_SERVER__, false);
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

async function assertIsolatedBuild(defines = {}) {
  const result = await build({
    configFile,
    define: defines,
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
  // The business UI uses the original catalog components in both builds.
  // Only those explicitly ported to the device IPC may be bundled.
  const unified = modules
    .filter((id) => id.replaceAll('\\', '/').includes('/features/recovery/'))
    .map((id) => id.replaceAll('\\', '/').split('/features/recovery/')[1]);
  assert.ok(unified.includes('Creators.tsx') && unified.includes('Recovery.tsx'));
  assert.ok(unified.includes('Discovery.tsx'));
  assert.ok(unified.includes('CreatorDirectory.tsx') && unified.includes('IdentityCheck.tsx'));
  assert.ok(modules.some((id) => id.replaceAll('\\', '/').endsWith('/api/creatorDirectory.ts')));
  assert.ok(unified.includes('BatchImport.tsx') && unified.includes('DiscoveryPlan.tsx'));
  assert.ok(modules.some((id) => id.replaceAll('\\', '/').endsWith('/api/discoveryImport.ts')));
  assert.deepEqual(
    unified.filter(
      (name) =>
        ![
          'catalog.ts',
          'BatchImport.tsx',
          'Discovery.tsx',
          'DiscoveryPlan.tsx',
          'Creators.tsx',
          'CreatorDirectory.tsx',
          'IdentityCheck.tsx',
          'CatalogDetail.tsx',
          'Recovery.tsx',
          'recovery.css',
          'useStation.ts',
        ].includes(name),
    ),
    [],
  );
  assert.ok(chunks.some((chunk) => chunk.code.includes('collection_action')));
  assert.deepEqual(
    modules.filter((id) =>
      /\/(?:features\/workstation\/|hooks\/useWorkstation\.|api\/(?:workstation|pendingStart)\.|contracts\/workstation\.)/.test(
        id.replaceAll('\\', '/'),
      ),
    ),
    [],
  );
  for (const { code } of chunks) {
    for (const word of [
      '#recovery',
      'matrix-recovery-v1',
      'x-matrix-lab',
      'WS-02',
      '模拟发现',
      '模拟断网',
      '模拟充值到账',
      '模拟限流',
      '模拟初筛',
      '保存模拟初筛',
      '模拟初筛结论',
      '演练',
      '/mock/page',
    ])
      assert.equal(code.includes(word), false, word);
    assert.equal(code.includes('#workstation'), false);
    assert.equal(code.includes('workstation-lab.pending-start'), false);
    assert.equal(code.includes('/__recovery/'), false);
    assert.equal(code.includes('WS-01'), false);
    assert.equal(code.includes('VITE_MATRIX_COLLECTION_PREVIEW'), false);
    assert.equal(code.includes('进入发现演练'), false);
    assert.equal(code.includes('演练博主'), false);
  }
}

test('默认 Web 构建不包含模拟工作站、任务指令和未确认请求存储', () => assertIsolatedBuild());

test('从开发环境发起 Web 构建也必须排除模拟工作站', async (t) => {
  const previous = process.env.NODE_ENV;
  const preview = process.env.VITE_MATRIX_COLLECTION_PREVIEW;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    if (preview === undefined) delete process.env.VITE_MATRIX_COLLECTION_PREVIEW;
    else process.env.VITE_MATRIX_COLLECTION_PREVIEW = preview;
  });
  process.env.NODE_ENV = 'development';
  process.env.VITE_MATRIX_COLLECTION_PREVIEW = '1';
  await assertIsolatedBuild({ __WORKSTATION_DEV_SERVER__: true });
});
