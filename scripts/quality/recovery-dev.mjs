// Explicitly started Linux development host. No routes in the production API.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { chmodSync, mkdirSync, existsSync, unlinkSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lab, respond } from './collection-lab.mjs';
import { workspace } from './recovery-workspace.mjs';
import { requireInput } from './recovery-management.mjs';
const desktop = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { createServer } = await import(pathToFileURL(desktop.resolve('vite')));
const originPath = '/__recovery/';
const host = '127.0.0.1';

async function serve(operations, req, res, admin, origin) {
  res.setHeader('cache-control', 'no-store');
  try {
    const url = new URL(req.url, origin);
    const action = url.pathname.slice(admin ? 1 : originPath.length);
    const station = admin ? 'WS-01' : url.searchParams.get('station') ?? 'WS-01';
    requireInput(url.origin === origin && !req.url.includes('..'), 403);
    if (!admin) {
      requireInput(
        req.headers.host === new URL(origin).host &&
          (!req.headers.origin || req.headers.origin === origin),
        403,
      );
    }
    let message;
    if (req.method !== 'GET' || action !== 'state') {
      requireInput(
        req.method === 'POST' &&
          (admin || (req.headers.origin === origin && req.headers['x-matrix-lab'] === '1')),
        403,
      );
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        requireInput(raw.length <= 4096, 413);
      }
      let body;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        requireInput(false);
      }
      requireInput(body && typeof body === 'object' && !Array.isArray(body));
      message = await operations.act(station, action, body, admin);
    }
    respond(res, 200, { ...(await operations.snapshot(station, admin)), message });
  } catch (error) {
    respond(res, [400, 403, 409, 413].includes(error.status) ? error.status : 503, {
      unavailable: true,
    });
  }
}
// Each explicitly started development origin enforces its own Host and Origin.
// The desktop never proxies a browser request to the admin socket.
function previewServer(operations, port, native) {
  const origin = 'http://' + host + ':' + port;
  return createServer({
    ...(native && {
      cacheDir: fileURLToPath(new URL('../../desktop/node_modules/.vite-station', import.meta.url)),
      define: { 'import.meta.env.VITE_MATRIX_COLLECTION_PREVIEW': JSON.stringify('1') },
    }),
    configFile: fileURLToPath(new URL('../../desktop/apps/web/vite.config.ts', import.meta.url)),
    envDir: false,
    server: { host, port, strictPort: true, cors: false, open: false },
    plugins: [
      {
        name: 'matrix-local-recovery',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (!req.url.startsWith(originPath)) return next();
            void serve(operations, req, res, false, origin);
          });
        },
      },
    ],
  });
}

export async function runLab(port, ready, profile, nativePort) {
  const origin = 'http://' + host + ':' + port;
  const { scenario, close } = await lab(profile);
  try {
    await scenario('recovery-dev', async (context) => {
      const operations = await workspace(context, profile);
      const vite = await previewServer(operations, port, false);
      let native;
      // Only the Next server can make management requests. No admin verbs on Vite.
      const dir = join(homedir(), '.cache', 'videohub-matrix');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const socket = join(dir, 'admin-' + port + '.sock');
      const admin = createHttpServer((req, res) => void serve(operations, req, res, true, origin));
      try {
        await vite.listen();
        if (nativePort) {
          native = await previewServer(operations, nativePort, true);
          await native.listen();
        }
        if (existsSync(socket) && statSync(socket).isSocket()) unlinkSync(socket);
        admin.listen(socket);
        await once(admin, 'listening');
        chmodSync(socket, 0o600);
        console.log('Matrix · ' + origin + '/#recovery');
        const nativeOrigin = native && 'http://' + host + ':' + nativePort;
        if (nativeOrigin) console.log('Matrix · ' + nativeOrigin + ' · 原生工作台采集演练');
        if (ready) await ready(origin, nativeOrigin);
        else await once(vite.httpServer, 'close');
      } finally {
        admin.closeAllConnections();
        admin.close();
        await Promise.all([native?.close(), vite.close()]);
      }
    });
  } finally {
    await close();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  await runLab(
    5398,
    undefined,
    join(homedir(), '.local', 'state', 'videohub-matrix', 'recovery-v2'),
    process.env.MATRIX_NATIVE_PREVIEW === '1' ? 5297 : undefined,
  );
