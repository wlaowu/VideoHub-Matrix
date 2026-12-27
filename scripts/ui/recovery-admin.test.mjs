// Use an independent Next process, Vite host, workstation, DB and browser profile.
import { checkFonts, checkNavigation } from './recovery-navigation.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { runLab } from '../quality/recovery-dev.mjs';
const server = createRequire(new URL('../../server/package.json', import.meta.url));
const { chromium } = server('playwright');
const { expect } = server('playwright/test');
const host = 'http://127.0.0.1:5396';
const endpoint = host + '/api/workstation';
mkdirSync('server/artifacts', { recursive: true });
const root = mkdtempSync('server/artifacts/console-');
try {
  for (const name of ['app', 'next.config.mjs', 'tsconfig.json', 'postcss.config.mjs'])
    cpSync('server/scripts/recovery-console/' + name, root + '/' + name, { recursive: true });
  await runLab(5399, async (desktop) => {
    const app = spawn(
      process.execPath,
      [server.resolve('next/dist/bin/next'), 'dev', '--webpack', '-H', '127.0.0.1', '-p', '5396'],
      {
        cwd: root,
        stdio: 'inherit',
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NEXT_TELEMETRY_DISABLED: '1',
          MATRIX_CONSOLE_TEST: '1',
        },
      },
    );
    try {
      for (let i = 0; i < 60; i++) {
        if (app.exitCode !== null) throw Error('Next dev exited');
        if (
          await fetch(host).then(
            (r) => r.ok,
            () => false,
          )
        )
          break;
        await sleep(500);
      }
      const headers = { 'x-matrix-csrf': '1', origin: host, 'sec-fetch-site': 'same-origin' };
      const post = async (action, extra) =>
        (
          await fetch(endpoint + '?action=' + action, {
            method: 'POST',
            headers: { ...headers, ...extra },
          })
        ).status;
      assert.equal(await post('balance'), 403);
      const response = await fetch(endpoint, { headers });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      assert.equal(await post('balance', { cookie, origin: 'https://other.invalid' }), 403);
      assert.equal(await post('balance', { cookie, 'x-matrix-csrf': '' }), 403);
      assert.equal(await post('collect', { cookie }), 400);
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
      });
      try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(host);
        const ws = await browser.newPage();
        await ws.goto(desktop + '/#recovery');
        const click = (p, name) =>
          p.getByRole('button', { name, exact: true }).click({ timeout: 12000 });
        await click(ws, '模拟余额不足');
        await click(page, '模拟充值到账');
        await expect(ws.getByTestId('packets')).toHaveText('2', { timeout: 10000 });
        await click(ws, '模拟接口受限');
        await click(page, '恢复接口权限');
        await expect(ws.getByTestId('packets')).toHaveText('4', { timeout: 10000 });
        await expect(page.getByRole('row')).toHaveCount(5);
        await click(page, '待核账');
        await expect(page.getByRole('row')).toHaveCount(3);
        await click(ws, '模拟断网');
        await expect(page.getByText('心跳中断', { exact: true })).toBeVisible();
        await click(ws, '恢复网络');
        await expect(page.getByText('心跳正常', { exact: true })).toBeVisible();
        await checkFonts(page);
        const go = await checkNavigation(page, expect, '运营总览');
        await go('采集原单');
        await expect(page.getByRole('row')).toHaveCount(3);
        await click(page, '全部');
        await expect(page.getByRole('row')).toHaveCount(5);
        await go('待核账原单');
        await expect(page.getByRole('row')).toHaveCount(3);
        await go('工作站管理');
        await expect(page.getByText('心跳正常', { exact: true })).toBeVisible();
        await go('事件记录');
        await expect(page.locator('ol li').first()).toBeVisible();
        await page.goBack();
        await expect(page.locator('nav [aria-current]')).toHaveText('工作站管理');
        await page.reload();
        await expect(page.locator('nav [aria-current]')).toHaveText('工作站管理');
        await go('运营总览');
        await expect(page.getByRole('row')).toHaveCount(5);
        await page.setViewportSize({ width: 390, height: 844 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await go('事件记录');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(errors, []);
        console.log('PASS Matrix recovery admin');
      } finally {
        await browser.close();
      }
    } finally {
      if (app.exitCode === null) {
        const done = once(app, 'exit');
        app.kill('SIGINT');
        await done;
      }
    }
  });
} finally {
  rmSync(root, { recursive: true, force: true });
}
