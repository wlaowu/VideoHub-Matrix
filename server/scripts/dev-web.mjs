import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const root = new URL('../apps/admin-web/', import.meta.url);
export async function attachDevWeb(server) {
  const vite = await createServer({
    configFile: fileURLToPath(new URL('vite.config.ts', root)),
    base: '/',
    appType: 'custom',
    server: {
      middlewareMode: { server },
      ws: { server },
      cors: false,
      fs: {
        strict: true,
        allow: [
          '../apps/admin-web/',
          '../packages/ui/',
          '../packages/business-contracts/',
          '../node_modules/',
        ].map((rel) => fileURLToPath(new URL(rel, import.meta.url))),
      },
    },
  });
  async function serve(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const pathname = req.url?.split('?')[0] ?? '';
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      const html = await vite.transformIndexHtml(
        '/index.html',
        await readFile(new URL('index.html', root), 'utf8'),
      );
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : html);
      return true;
    }
    if (
      !/^(?:\/(?:@vite|@fs|@id|src|node_modules|assets)\/|\/(?:videobuddy|videohub)-(?:favicon\.png|icon\.png|logo\.svg)$|\/favicon\.ico$)/.test(
        pathname,
      )
    )
      return false;
    return new Promise((resolve, reject) => {
      const done = () => {
        cleanup();
        resolve(true);
      };
      const cleanup = () => {
        res.off('finish', done);
        res.off('close', done);
      };
      res.once('finish', done);
      res.once('close', done);
      vite.middlewares(req, res, (err) => {
        cleanup();
        if (err) reject(err);
        else resolve(false);
      });
    });
  }
  return { serve, close: () => vite.close() };
}
