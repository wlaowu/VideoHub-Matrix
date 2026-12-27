// Use an independent Next process, Vite host, workstation, DB and browser profile.
import { wire } from '../../server/scripts/matrix-collection.fixture.mjs';
import { checkFonts, checkNavigation } from './recovery-navigation.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, cpSync, readFileSync } from 'node:fs';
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
        // Keep two independent browser profiles so switching B never changes A.
        const other = await browser.newPage();
        for (const tab of [ws, other]) tab.on('pageerror', (e) => errors.push(e.message));
        const link = (p, name) =>
          p.getByRole('link', { name, exact: true }).click({ timeout: 8000 });
        const confirm = async (name) => {
          await click(page, name);
          await click(page, '确认' + name);
        };
        const uid = '00012345678901234567890123456789';
        await other.goto(desktop + '/#recovery');
        await click(other, 'WS-02');
        await expect(other.getByTestId('packets')).toHaveText('0');
        for (const tab of [ws, other]) {
          await link(tab, '发现博主');
          await click(tab, '指定 UID');
          await tab.getByPlaceholder('输入数字 UID，保留前导零').fill(uid);
          if (tab === other)
            await expect(tab.getByText(/矩阵已有此博主，归属 WS-01/)).toBeVisible();
          await click(tab, '指定导入');
          if (tab === other)
            await expect(
              tab.getByText('博主已归属 WS-01，未重复采集', { exact: true }).first(),
            ).toBeVisible();
          await link(tab, '我的博主');
          await expect(tab.getByRole('button', { name: '立即采集 ' + uid })).toHaveCount(
            tab === ws ? 1 : 0,
          );
        }
        await click(ws, '模拟断网');
        await expect(ws.getByText('心跳中断', { exact: true })).toBeVisible();
        await go('博主管理');
        await confirm('转移至 WS-02 · ' + uid);
        await expect(other.getByRole('button', { name: '立即采集 ' + uid })).toBeEnabled();
        await click(ws, '恢复网络');
        await expect(ws.getByText('心跳正常', { exact: true })).toBeVisible();
        await expect(ws.getByRole('button', { name: '立即采集 ' + uid })).toHaveCount(0);
        await click(other, '立即采集 ' + uid);
        await link(other, '总工作台');
        await expect(other.getByTestId('packets')).toHaveText('1', { timeout: 10000 });
        await go('采集设置');
        await page.locator('input[name=daily]').fill('0.456789');
        await confirm('保存采集设置');
        await expect
          .poll(async () => (await (await fetch(endpoint, { headers })).json()).finance.daily)
          .toBe('456789');
        await go('待核账原单');
        await expect(page.getByRole('row')).toHaveCount(3);
        await page.locator('main details summary').first().click();
        await page.locator('details[open] input[name=amount]').fill('0.000001');
        await page.locator('details[open] input[name=evidence]').fill('lab-evidence-1');
        await confirm('模拟核账');
        await expect(page.getByRole('row')).toHaveCount(2);
        await link(ws, '总工作台');
        await expect(ws.getByText('等待核账', { exact: true })).toHaveCount(1);
        await expect(ws.getByText('已核账', { exact: true })).toHaveCount(1);
        await expect(ws.getByTestId('packets')).toHaveText('4');
        await go('工作站管理');
        await confirm('禁用 WS-02');
        await expect(other.getByText('工作站已禁用', { exact: true })).toBeVisible();
        await confirm('启用 WS-02');
        await expect(other.getByText('心跳正常', { exact: true })).toBeVisible();
        await link(other, '我的博主');
        await expect(other.getByText('本机暂无博主', { exact: true })).toBeVisible();
        // Exercise the real proxy and both user interfaces. No intercepted snapshots.
        const { homepage, first, view } = wire.catalog;
        const author = first.intent.params.creatorUid;
        const openPreview = async (tab, url = homepage) => {
          await link(tab, '发现博主');
          const entry = tab.getByPlaceholder('输入关键词或粘贴抖音主页链接');
          await entry.fill('https://www.douyin.com.invalid/user/Rejected');
          await expect(tab.getByText(/无法解析链接/)).toBeVisible();
          await expect(tab.getByRole('button', { name: '模拟发现' })).toBeDisabled();
          await entry.fill(url);
          await click(tab, '预览博主');
        };
        await openPreview(ws);
        await expect(ws.getByText('确认账号后添加到本机。')).toBeVisible();
        await click(ws, '添加采集');
        await expect(ws.getByText('已添加到我的博主', { exact: true })).toBeVisible();
        await openPreview(other);
        await expect(other.getByText('已由其他工作站负责，无需重复添加。')).toBeVisible();
        await link(ws, '我的博主');
        await click(ws, '作品目录 ' + author);
        await click(ws, '读取首屏 ' + author);
        await expect(ws.getByRole('button', { name: '继续采集 ' + author })).toBeEnabled();
        await link(other, '全部博主');
        await click(other, '作品目录 ' + author);
        await expect(other.getByText('共享目录 · 仅供查看')).toBeVisible();
        await expect(other.getByRole('button', { name: '继续采集 ' + author })).toHaveCount(0);
        await go('博主管理');
        const card = page.getByRole('article', { name: '博主 ' + author });
        await expect(card).toContainText('已读 1 页 · 去重作品 2 部');
        await confirm('转移至 WS-02 · ' + author);
        await expect(ws.getByRole('button', { name: '继续采集 ' + author })).toHaveCount(0);
        await link(other, '我的博主');
        await click(other, '作品目录 ' + author);
        await click(other, '继续采集 ' + author);
        await expect(card).toContainText('目录已读完', { timeout: 10000 });
        await expect(card).toContainText('已读 2 页 · 去重作品 3 部');
        const works = other.getByRole('table', { name: '已确认的作品' });
        await expect(works.getByRole('row')).toHaveCount(4);
        for (const item of view.items) {
          const cells = works.getByRole('row').filter({ hasText: item.workId }).getByRole('cell');
          await expect(cells.nth(0)).toContainText(item.title);
          await expect(cells.nth(1)).toHaveText(String(item.episode ?? '未知'));
          await expect(cells.nth(4)).toHaveText(item.mixId ?? '未知');
        }
        await go('采集原单');
        await click(page, '全部');
        await expect(
          page.locator('main details summary').filter({ hasText: '身份查询' }),
        ).toHaveCount(1);
        await expect(
          page.locator('main details summary').filter({ hasText: '作品目录' }),
        ).toHaveCount(2);
        console.log(
          'PASS homepage preview, ownership, transfer, continuation, catalog and charges',
        );
        const { app: archive } = JSON.parse(
          readFileSync(
            'docs/01-六阶段方案/依据/VideoHub-TikHub-App-Web-94871878180-20261224.json',
            'utf8',
          ),
        );
        await openPreview(ws, 'https://www.douyin.com/user/MatrixArchive20');
        await expect(ws.getByText('确认账号后添加到本机。')).toBeVisible();
        await click(ws, '添加采集');
        await expect(ws.getByText('已添加到我的博主', { exact: true })).toBeVisible();
        await link(ws, '我的博主');
        const archiveRow = ws.getByRole('row').filter({ hasText: '归档样例 · App 首屏' });
        await archiveRow.getByRole('button', { name: /^作品目录 / }).click();
        await ws.getByRole('button', { name: /^读取首屏 / }).click();
        const table = ws.getByRole('table', { name: '已确认的作品' });
        await expect(table.getByRole('row')).toHaveCount(21);
        await expect(ws.getByRole('button', { name: /^继续采集 / })).toBeEnabled();
        for (const item of archive.rows) {
          const cells = table.getByRole('row').filter({ hasText: item.id }).getByRole('cell');
          await expect(cells.nth(0).locator('strong')).toHaveText(item.title);
          await expect(cells.nth(0).locator('p')).toHaveText(item.id);
          await expect(cells.nth(1)).toHaveText(String(item.episode ?? '未知'));
          await expect(cells.nth(2).locator('time')).toHaveAttribute(
            'datetime',
            new Date(item.created * 1000).toISOString(),
          );
          await expect(cells.nth(4)).toHaveText(item.mix_id ?? '未知');
        }
        console.log('PASS invalid links and 20 archived App rows, incomplete first page');
        await page.setViewportSize({ width: 390, height: 844 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await expect(page.getByRole('navigation').getByRole('group')).toHaveCount(1);
        await go('事件记录');
        await page.setViewportSize({ width: 320, height: 740 });
        await go('费用管理');
        await go('博主管理');
        await page.reload();
        await expect(
          page.getByRole('group', { name: '矩阵管理' }).getByRole('link', { name: '博主管理' }),
        ).toHaveAttribute('aria-current', 'page');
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
