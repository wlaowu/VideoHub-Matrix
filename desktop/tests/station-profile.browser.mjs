// Same local browser harness as navigation-focus.browser.mjs. No external requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, expect } = createRequire(new URL('../../server/package.json', import.meta.url))(
  'playwright/test',
);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'https://station.invalid';

test('初次编辑、重名留稿、旧版重读、管理员并发和断线期间改名门禁', async (t) => {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 760, height: 560 },
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = resolve(dist, url.pathname.slice(1) || 'index.html');
    if (url.origin !== origin || !file.startsWith(resolve(dist) + sep)) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.addInitScript(() => {
    const state = {
      instance: crypto.randomUUID(),
      stamp: crypto.randomUUID(),
      phase: 'NAMING',
      organizationId: 'matrix-a',
      displayName: '开发工作站-01ABCDEF23',
      deviceName: '开发工作站-01ABCDEF23',
      machineName: null,
      firstBoundAtUnknown: false,
      displayNameSource: 'AUTO',
      autoApplyAt: new Date(Date.now() + 10000).toISOString(),
      profileRevision: null,
      profileStatus: null,
      workstationId: null,
      code: null,
      expiresAt: null,
      revision: null,
      assignments: [],
      retired: 0,
      holds: [],
      lastHeartbeat: null,
      events: false,
      canLogout: false,
    };
    const calls = [];
    window.station = { state, calls };
    window.__MATRIX_STATION__ = true;
    window.__TAURI_INTERNALS__ = {
      invoke: async (name, args) => {
        if (name === 'collection_action') throw 'unavailable';
        if (name === 'device_status' && args.action === 'snapshot') return { ...state };
        if (name !== 'station_profile' || state.stamp !== args.stamp) throw 'stale';
        const command = args.command;
        calls.push(command);
        if (command.type === 'edit') state.autoApplyAt = null;
        if (command.type === 'apply') {
          Object.assign(state, {
            displayName: command.displayName,
            phase: 'STARTING',
            stamp: crypto.randomUUID(),
            autoApplyAt: null,
          });
        }
        if (command.type === 'rename') {
          if (command.displayName === '占用') throw 'nameTaken';
          if (command.displayName === '并发' && command.profileRevision === '1') {
            Object.assign(state, {
              displayName: '外部改名',
              displayNameSource: 'ADMIN',
              profileRevision: '2',
            });
            throw 'revisionConflict';
          }
          Object.assign(state, {
            displayName: command.displayName,
            profileRevision: '3',
            displayNameSource: 'USER',
          });
        }
        return { ...state };
      },
    };
  });
  await page.goto(origin + '/#station', { waitUntil: 'networkidle' });
  const changes = () => page.evaluate(() => window.station.calls);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = page.getByRole('textbox', { name: '工作站别名' });
  const shot = async (tag) => {
    if (process.env.STATION_SHOTS)
      await page.screenshot({ path: resolve(process.env.STATION_SHOTS, tag + '.png') });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  await expect(field).toHaveValue('开发工作站-01ABCDEF23');
  await shot('enroll');
  await field.focus();
  await expect(page.getByText(/已暂停自动申请/)).toBeVisible();
  await field.fill('机器\u202e01');
  await expect(button('提交申请')).toBeDisabled();
  assert.deepEqual(await changes(), [{ type: 'edit' }]);
  await field.fill('剪辑-👨‍👩‍👧‍👦');
  await field.press('Enter');
  await expect(page.getByText('正在申请配对')).toBeVisible();
  assert.deepEqual((await changes())[1], { type: 'apply', displayName: '剪辑-👨‍👩‍👧‍👦' });
  await page.evaluate(() => {
    Object.assign(window.station.state, {
      phase: 'CONNECTED',
      workstationId: 'station-a',
      profileStatus: 'READY',
      profileRevision: '1',
      revision: '87',
      lastHeartbeat: new Date().toISOString(),
      canLogout: true,
      machineName: 'ROOM-17',
      displayNameSource: 'USER',
    });
    window.location.hash = '#station/info';
  });
  await expect(button('修改别名')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await button('修改别名').click();
  await expect(field).toBeFocused();
  await field.fill('占用');
  await button('保存别名').click();
  await expect(page.getByText(/名称已存在/)).toBeVisible();
  await expect(field).toHaveValue('占用');
  await field.fill('并发');
  await button('保存别名').click();
  await expect(page.getByRole('heading', { name: '外部改名' })).toBeVisible();
  await expect(field).toHaveValue('并发');
  await shot('conflict');
  await button('已核对，保留输入').click();
  assert.equal((await changes()).length, 4, 'version confirmation must not submit a rename');
  await expect(button('保存别名')).toBeEnabled();
  await page.evaluate(() =>
    Object.assign(window.station.state, { phase: 'OFFLINE', profileStatus: null }),
  );
  await expect(button('保存别名')).toBeDisabled();
  assert.equal((await changes()).length, 4);
  await page.evaluate(() =>
    Object.assign(window.station.state, { phase: 'CONNECTED', profileStatus: 'READY' }),
  );
  await expect(button('保存别名')).toBeEnabled();
  await button('保存别名').click();
  await expect(page.getByText('工作站别名已保存。')).toBeVisible();
  await expect(page.getByRole('heading', { name: '并发' })).toBeVisible();
  await expect(page.getByLabel('查看工作站信息，并发')).toBeVisible();
  assert.deepEqual(
    (await changes()).slice(2).map((v) => v.profileRevision),
    ['1', '1', '2'],
  );
  await shot('saved');
  await button('修改别名').click();
  await field.fill('临时草稿');
  await field.press('Escape');
  await expect(button('修改别名')).toBeFocused();
  assert.equal((await changes()).length, 5);
  assert.deepEqual(errors, []);
});
