import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  button,
  checkPicker,
  navigate,
  workspaceLink,
  shell,
  shot,
  emptyWorkspace,
} from './matrix-workspace.browser.mjs';
import { station } from './matrix-collection.fixture.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
async function checkCalendar(page, role) {
  const origin = new URL(page.url()).origin;
  const calendar = page.locator('.vh-calendar-content');
  const title = calendar.getByText('今天', { exact: true });
  await title.waitFor();
  const text = await calendar.innerText();
  const today = await page.evaluate(() => {
    const date = new Date();
    return (
      '星期' +
      '日一二三四五六'[date.getDay()] +
      ' (' +
      [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((n) => String(n).padStart(2, '0'))
        .join('/') +
      ')'
    );
  });
  const isToday = text.includes(today) && !/\d{4}\/\d{2}\/\d{2}\s*[-–]\s*\d{4}/.test(text);
  await shot(page, 'first-' + role, 1440);
  for (const label of ['天', '周', '月'])
    await calendar.getByText(label, { exact: true }).waitFor();
  // Change from a known view. Selecting an already active week is a no-op.
  await calendar.getByText('天', { exact: true }).click();
  await calendar.getByText('周', { exact: true }).click();
  await page.waitForURL(/display=week/);
  await page.goto(origin + '/launches', { waitUntil: 'networkidle' });
  await calendar.getByText('星期一', { exact: true }).waitFor();
  const saved = /\d{4}\/\d{2}\/\d{2}\s*[-–]\s*\d{4}/.test(await calendar.innerText());
  await page.goto(origin + '/launches?display=day&startDate=2025-12-31&endDate=2025-12-31', {
    waitUntil: 'networkidle',
  });
  const explicit = (await calendar.innerText()).includes('星期三 (2025/12/31)');
  // An empty day can have no scheduled slots. Use a fixed, past week for a deterministic hover.
  await page.goto(origin + '/launches?display=week&startDate=2025-12-29&endDate=2026-01-04', {
    waitUntil: 'networkidle',
  });
  const week = await calendar.innerText();
  assert.match(week, /2025\/12\/29 - 2026\/01\/04/);
  for (const day of '一二三四五六日') assert.ok(week.includes('星期' + day));
  assert.doesNotMatch(
    week,
    /Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Today|Select Channels|Search posts|\bDay\b|\bWeek\b|\bMonth\b/i,
  );
  const past = calendar.locator('.col-calendar').first();
  await page.mouse.move(1, 1);
  const hint = () => past.evaluate((el) => getComputedStyle(el, '::before').content);
  assert.equal(await hint(), 'none');
  await past.hover();
  const hovered = await hint();
  await shot(page, 'hover-' + role, 1440);
  await page.mouse.move(1, 1);
  assert.equal(await hint(), 'none');
  console.log(
    'calendar',
    role,
    'first today',
    isToday,
    'saved week',
    saved,
    'explicit day',
    explicit,
    'past hover',
    hovered,
  );
  return { isToday, saved, explicit, hovered };
}

export async function verifyWorkstations({
  base,
  password,
  enrollment,
  device,
  status,
  challenge,
  prove,
  devices,
  org,
  auth,
}) {
  const origin = process.env.FRONTEND_URL;
  const cwd = fileURLToPath(new URL('../apps/frontend', import.meta.url));
  const next = spawn(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', new URL(origin).port],
    {
      cwd,
      stdio: 'ignore',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        NOT_SECURED: 'true',
        FRONTEND_URL: origin,
        NEXT_PUBLIC_BACKEND_URL: base,
        BACKEND_INTERNAL_URL: base,
      },
    },
  );
  const stop = () => next.kill();
  process.once('exit', stop);
  let browser;
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(origin + '/auth/login')).ok) break;
      } catch {}
      if (i > 80) throw Error('local Next not ready');
      await wait(200);
    }
    browser = await chromium.launch({
      executablePath: '/usr/bin/chromium',
      headless: true,
    });
    const errors = [];
    async function login(name, width) {
      const page = await browser.newPage({
        colorScheme: 'dark',
        locale: 'zh-CN',
        viewport: { width, height: 900 },
      });
      page.setDefaultTimeout(9000);
      await page.route('**/*', (route) =>
        [base, origin].includes(new URL(route.request().url()).origin)
          ? route.continue()
          : route.abort(),
      );
      page.on('pageerror', (e) => errors.push(e.name));
      await page.goto(origin + '/auth/login', { waitUntil: 'networkidle' });
      if (name === 'admin') await shot(page, 'login', 1440);
      await page.locator('input[type=email]').fill(name + '@example.test');
      await page.locator('input[type=password]').fill(password);
      await page.locator('button[type=submit]').click();
      await page.waitForURL(name === 'operator' ? '**/launches' : '**/overview');
      if (name !== 'operator') {
        await page.getByRole('heading', { name: '运营总览', exact: true }).waitFor();
        await navigate(page, '发布日历', 'launches');
      }
      return page;
    }
    const observations = [];
    for (const role of ['admin', 'operator']) {
      const calendarPage = await login(role, 1440);
      const writes = [];
      calendarPage.on('request', (req) => {
        if (req.method() === 'POST') writes.push(new URL(req.url()).pathname);
      });
      observations.push(await checkCalendar(calendarPage, role));
      assert.deepEqual(writes, []);
      await calendarPage.close();
    }
    for (const result of observations)
      assert.deepEqual(result, {
        isToday: true,
        saved: true,
        explicit: true,
        hovered: '"该时段已过"',
      });
    const user = await login('operator', 390);
    await user.goto(origin + '/workstations');
    await user.getByText('仅矩阵管理员可管理工作站。').waitFor();
    for (const path of [
      'overview',
      'creators',
      'events',
      'members',
      'collection',
      'collection/issues',
      'collection/usage',
      'collection/settings',
    ]) {
      await user.goto(origin + '/' + path);
      await user.getByText('该页面仅限矩阵管理员访问。').waitFor();
      assert.equal(await user.getByRole('article').count(), 0);
    }
    await user.close();
    await emptyWorkspace(login, base);
    const first = device('上海制作机'),
      other = device('苏州制作机'),
      rejected = device('待拒绝设备');
    const pa = await enrollment(first),
      pb = await enrollment(other);
    await enrollment(rejected);
    const page = await login('admin', 1366);
    await shell(page);
    await shot(page, 'calendar', 1440);
    await navigate(page, '成员与频道管理', 'members');
    await page.getByLabel('运营人员邮箱').waitFor();
    await shot(page, 'members', 1440);
    await shot(page, 'members', 320);
    await navigate(page, '发布日历', 'launches');
    await shot(page, 'calendar', 320);
    await page.setViewportSize({ width: 1440, height: 900 });
    await button(page, '站内通知').click();
    await page.locator('#notification-popup').waitFor();
    await button(page, '站内通知').click();
    await button(page, '矩阵管理').click();
    assert.equal(await workspaceLink(page, '工作站管理').count(), 0);
    await button(page, '矩阵管理').click();
    await workspaceLink(page, '工作站管理').click();
    await page.waitForURL('**/workstations');
    const card = (name) => page.getByRole('article', { name, exact: true });
    const pending = (name) => card('待批 ' + name);
    const ws = (name) => card('工作站 ' + name);
    const approve = async (name, d, p) => {
      const form = pending(name);
      await form.getByLabel('现场核对码').fill(p.code);
      await button(form, '批准').click();
      await ws(name).waitFor();
      assert.equal((await status(d)).state, 'APPROVED');
      return prove(d, await challenge(d));
    };
    await pending('待拒绝设备').waitFor();
    const capture = async (width) => {
      if (process.argv.includes('--evidence'))
        await page.screenshot({
          path: fileURLToPath(
            new URL('../../artifacts/PM-20261229-030/stations-' + width + '.png', import.meta.url),
          ),
          fullPage: false,
        });
    };
    await capture('queue');
    for (const width of [1440, 960, 320]) await shot(page, 'queue', width);
    assert.equal(await page.getByRole('navigation', { name: '操作记录分页' }).count(), 0);
    await navigate(page, '运营总览', 'overview');
    const recent = page.getByRole('region', { name: '最近操作' });
    await recent.waitFor();
    assert.equal(await recent.locator('li').count(), 3);
    assert.ok(
      (await recent.locator('time').allTextContents()).every((t) => /^\d{2}:\d{2}$/.test(t)),
    );
    assert.doesNotMatch(await recent.innerText(), /[0-9a-f]{8}-[0-9a-f]{4}-/i);
    assert.equal(
      await recent.getByRole('link', { name: '全部事件' }).getAttribute('href'),
      '/events',
    );
    await shot(page, 'overview', 1440);
    await shot(page, 'overview', 960);
    await page.getByRole('link', { name: /待审批工作站/ }).click();
    await pending('待拒绝设备').waitFor();
    await button(page, '切换为深色').click();
    await shot(page, 'queue-dark', 1440);
    await button(page, '切换为浅色').click();
    await page.setViewportSize({ width: 320, height: 780 });
    await capture('queue-320');
    const field = pending('待拒绝设备').getByLabel('现场核对码');
    assert.ok((await field.boundingBox()).width >= 100, '窄屏核对码不能被操作按钮挤压');
    await navigate(page, '事件记录', 'events');
    const pages = page.getByRole('navigation', { name: '操作记录分页' });
    await pages.waitFor();
    assert.equal(await pages.count(), 1, '审计记录需要使用统一分页');
    await button(pages, '下一页').click();
    await button(pages, '上一页').click();
    await shot(page, 'events', 320);
    await shot(page, 'events', 1440);
    await navigate(page, '工作站管理', 'workstations');
    await page.setViewportSize({ width: 1366, height: 900 });
    await button(pending('待拒绝设备'), '拒绝').click();
    await button(page, '取消').click();
    assert.equal((await status(rejected)).state, 'PENDING');
    await button(pending('待拒绝设备'), '拒绝').click();
    await button(page, '确认拒绝').click();
    await pending('待拒绝设备').waitFor({ state: 'detached' });
    assert.equal((await status(rejected)).state, 'REJECTED');
    const a = await approve('上海制作机', first, pa),
      b = await approve('苏州制作机', other, pb);
    const { platform } = station.assignment;
    const creatorUid = station.assignment.creatorUid + '01';
    const original = await devices.assign(org, { platform, creatorUid }, a.workstationId);
    await button(page, '刷新列表').click();
    const source = ws('上海制作机');
    await source.waitFor();
    await page.getByLabel('搜索工作站名称或编号').fill('上海');
    assert.equal(await page.getByRole('article').count(), 1);
    await page.getByLabel('搜索工作站名称或编号').fill('');
    await page.getByLabel('工作站状态').selectOption('online');
    await source.waitFor();
    await page.getByLabel('工作站状态').selectOption('');
    for (const width of [1440, 960, 320]) await shot(page, 'stations', width);
    await navigate(page, '博主归属', 'creators');
    await page.getByLabel('搜索 UID、平台或工作站').fill(creatorUid);
    const ownership = page.locator('main details.vh-entry').filter({
      has: page.locator('summary').getByText(creatorUid, { exact: true }),
    });
    await ownership.locator('summary').getByText(creatorUid, { exact: true }).click();
    await ownership.locator('.vh-detail').getByText(creatorUid, { exact: true }).waitFor();
    await shot(page, 'ownership', 1440);
    await navigate(page, '工作站管理', 'workstations');
    await button(source, '详情').click();
    await source.getByText(creatorUid, { exact: true }).waitFor();
    await capture(1366);
    await page.setViewportSize({ width: 320, height: 780 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture(320);
    await checkPicker(page, source.getByLabel('接收工作站'), 'transfer-picker');
    await source.getByLabel('接收工作站').selectOption(b.workstationId);
    await button(source, '转派').click();
    await button(page, '确认转派').click();
    await page.getByText('转派已完成。', { exact: true }).waitFor();
    await button(ws('苏州制作机'), '详情').click();
    await ws('苏州制作机').getByText(creatorUid, { exact: true }).waitFor();
    await auth(a, 'sync', 409, {
      version: 1,
      assignmentId: original.assignmentId,
    });
    for (const [label, state] of [
      ['禁用', 'DISABLED'],
      ['解禁', 'BOUND'],
      ['解绑', 'UNBOUND'],
    ]) {
      await button(source, label).click();
      await button(page, '确认' + label).click();
      await page.getByText(label + '已完成。', { exact: true }).waitFor();
      assert.equal((await status(first)).state, state);
    }
    assert.equal(errors.length, 0);
    console.log(
      'PASS 实际 Next 管理台 · 运营拒绝、审批、拒绝、双站转派、禁用解禁解绑、320px 和 1366px',
    );
  } finally {
    await browser?.close();
    stop();
  }
}
