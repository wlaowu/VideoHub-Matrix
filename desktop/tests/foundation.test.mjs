import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

async function load(t) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  return vite.ssrLoadModule('/apps/web/src/api/foundation.ts');
}

test('shared foundation schemas classify errors and separate health layers', async (t) => {
  const { classifyError, healthSnapshot, policySnapshot, taskEvent } = await load(t);
  assert.deepEqual(classifyError('rate_limited').userState, 'PAUSED');
  assert.equal(
    taskEvent.safeParse({
      eventId: 'event-1',
      taskId: 'task-1',
      kind: 'STARTED',
      state: 'RUNNING',
      atMs: 1,
      requestId: 'request-1',
    }).success,
    true,
  );
  assert.equal(
    policySnapshot.safeParse({
      schemaVersion: 1,
      revision: 'policy-1',
      environment: 'DEVELOPMENT',
      flags: { catalogFallback: false, sourceClassification: true, foundationHealth: true },
      capturedAtMs: 1,
    }).success,
    true,
  );
  const components = Object.fromEntries(
    ['desktop', 'daemon', 'sqlite', 'network', 'server', 'supplier', 'disk'].map((name) => [
      name,
      { state: 'HEALTHY', checkedAtMs: 1 },
    ]),
  );
  assert.equal(healthSnapshot.safeParse({ version: 1, checkedAtMs: 1, components }).success, true);
});
