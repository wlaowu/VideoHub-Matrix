// Test-only transport for two local workers. No UI, fixed port or admin listener.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { lab, respond } from './collection-lab.mjs';
import { workspace } from './recovery-workspace.mjs';
import { requireInput } from './recovery-management.mjs';

const actions = new Set([
  'settings',
  'claim',
  'collectCreator',
  'previewCreator',
  'search',
  'collect',
  'restart',
  'connect',
  'disconnect',
  '402',
  '403',
  '429',
]);

async function stationRequest(ops, origin, req, res) {
  res.setHeader('cache-control', 'no-store');
  try {
    const url = new URL(req.url, origin);
    requireInput(
      req.headers.host === new URL(origin).host &&
        url.origin === origin &&
        !req.url.includes('..') &&
        (!req.headers.origin || req.headers.origin === origin) &&
        url.searchParams.size === 1 &&
        url.searchParams.has('station'),
      403,
    );
    const name = url.searchParams.get('station');
    const action = url.pathname.slice(1);
    let message;
    if (req.method !== 'GET' || action !== 'state') {
      requireInput(
        req.method === 'POST' &&
          actions.has(action) &&
          req.headers.origin === origin &&
          req.headers['x-matrix-lab'] === '1',
        403,
      );
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        requireInput(Buffer.byteLength(raw) <= 4096, 413);
      }
      let body;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        requireInput(false);
      }
      requireInput(body && typeof body === 'object' && !Array.isArray(body));
      message = await ops.act(name, action, body, false);
    }
    respond(res, 200, { ...(await ops.snapshot(name, false)), message });
  } catch (error) {
    respond(res, [400, 403, 409, 413].includes(error.status) ? error.status : 503, {
      unavailable: true,
    });
  }
}

export async function withRecoveryFixture(test, profile) {
  const { scenario, close } = await lab(profile);
  try {
    await scenario('recovery-test', async (context) => {
      const ops = await workspace(context, profile);
      const server = createServer((req, res) => void stationRequest(ops, origin, req, res));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const origin = 'http://127.0.0.1:' + server.address().port;
      const desktop = async (station, action = 'state', body, expected = 200) => {
        const res = await fetch(origin + '/' + action + '?station=' + station, {
          method: action === 'state' ? 'GET' : 'POST',
          headers: { origin, 'x-matrix-lab': '1', 'content-type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
        });
        assert.equal(res.status, expected, action + ' ' + res.status);
        return res.json();
      };
      // The trusted side is a callback capability. No HTTP input can select it.
      const admin = async (action = 'state', body = {}, expected = 200) => {
        const call = async () => {
          const message =
            action === 'state' ? undefined : await ops.act('WS-01', action, body, true);
          return { ...(await ops.snapshot('WS-01', true)), message };
        };
        if (expected !== 200) return assert.rejects(call, { status: expected });
        return call();
      };
      try {
        await test({ origin, desktop, admin });
      } finally {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
      }
    });
  } finally {
    await close();
  }
}
