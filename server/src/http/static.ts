import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { open, realpath } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.json': 'application/json',
};
export async function serveWeb(root: string, req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const route = req.url?.split('?')[0] ?? '';
  if (route.includes('..') || route.includes('\\') || route.includes('%')) return false;
  const shell = route === '/admin' || route.startsWith('/admin/');
  const icon =
    route === '/videohub-logo.svg' ||
    route === '/videohub-icon.png' ||
    route === '/videohub-favicon.png' ||
    route === '/favicon.ico' ||
    route === '/videobuddy-favicon.png' ||
    route === '/videobuddy-icon.png';
  if (!shell && !icon && !/^\/assets\/[\w./-]+$/.test(route)) return false;
  const relative = shell ? 'index.html' : route.slice(1);
  const mime = /^assets\/fonts\/[a-z0-9-]+\/OFL\.txt$/.test(relative)
    ? 'text/plain; charset=utf-8'
    : types[path.extname(relative)];
  if (!mime) return false;
  try {
    const base = await realpath(root);
    const file = await realpath(path.join(base, relative));
    if (!file.startsWith(base + path.sep)) return false;
    const handle = await open(file, 'r');
    try {
      const st = await handle.stat();
      if (!st.isFile()) return false;
      res.writeHead(200, {
        'content-type': mime,
        'content-length': st.size,
        'cache-control': shell ? 'no-store' : 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com https://yt3.ggpht.com https://yt3.googleusercontent.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      });
      if (req.method === 'HEAD') res.end();
      else await pipeline(handle.createReadStream(), res);
      return true;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
