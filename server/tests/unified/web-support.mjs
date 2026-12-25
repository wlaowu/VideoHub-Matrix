import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { createApp } from '../../src/app.ts';
import { bootstrapAdmin } from '../../src/modules/auth/admin.ts';

export const password = 'browser fixture password';

// A concurrent workspace build empties dist/admin, including lazy chunks a live tab still needs.
let webRoot;
before(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'videobuddy-web-'));
  await promisify(execFile)(
    process.execPath,
    ['--run', 'build', '--', '--outDir', webRoot, '--logLevel', 'warn'],
    { cwd: new URL('../../apps/admin-web/', import.meta.url) },
  );
});
after(async () => {
  if (webRoot) await rm(webRoot, { recursive: true, force: true });
});

export async function openFrontend(t, { development = false, database, ...options } = {}) {
  let browser;
  let listener;
  let devWeb;
  t.after(async () => {
    await browser?.close();
    await devWeb?.close();
    if (listener?.listening) {
      listener.closeAllConnections();
      await new Promise((done) => listener.close(done));
    }
  });
  const { db, pool } = database ?? (await testDatabase(t));
  assert.match((await pool.query('show server_version')).rows[0].server_version, /^17\./);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  await bootstrapAdmin(db, password);
  // Bind first so the application and the browser share the same ephemeral origin.
  listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  devWeb = development
    ? await (await import('../../scripts/dev-web.mjs')).attachDevWeb(listener)
    : undefined;
  const app = createApp({
    devWeb: devWeb?.serve,
    origin,
    db,
    csrfSecret: randomBytes(32),
    resourceVault: randomBytes(32),
    webRoot: development ? undefined : webRoot,
    ...options,
  });
  listener.on('request', (req, res) => app.emit('request', req, res));
  browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: origin });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  return { page, origin, pool };
}

export async function login(page, path) {
  const shell = await page.goto(path);
  assert.equal(shell.status(), 200, 'admin HTML response');
  await page.waitForURL('**/admin/login');
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL((url) => url.pathname === path);
}
