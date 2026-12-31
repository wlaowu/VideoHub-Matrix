// Run after npm run build:desktop:web. Exercise the release UI with read-only,
// deterministic local snapshots. No Vite flag, real IPC, accounts or network.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const stage = process.argv[2] ?? 'after';
assert.match(stage, /^(?:before|after|iteration-\d+)$/);
const server = createRequire(new URL('../../server/package.json', import.meta.url));
const { chromium, expect } = server('playwright/test');
const axe = readFileSync(server.resolve('axe-core/axe.min.js'), 'utf8');
const dist = fileURLToPath(new URL('../../desktop/dist/', import.meta.url));
const dir = fileURLToPath(new URL(`../../artifacts/ui-review/${stage}/`, import.meta.url));
const origin = 'https://station.invalid';
const executablePath = [
  process.env.CHROMIUM_PATH,
  '/usr/bin/chromium',
  chromium.executablePath(),
].find((p) => p && existsSync(p));
const browser = await chromium.launch({ headless: true, executablePath });
const report = {
  stage,
  browser: browser.version(),
  transport: 'read-only IPC fixture',
  pages: [],
  errors: [],
  violations: [],
};
const resultFile = resolve(dir, 'desktop-report.json');
mkdirSync(dir, { recursive: true });
const sizes = [
  [320, 640],
  [390, 844],
  [480, 360],
  [701, 600],
  [760, 560],
  [900, 640],
  [901, 640],
  [960, 640],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];
const pages = [
  'home',
  'mine',
  'discover',
  'creators',
  'tasks',
  'issues',
  'history',
  'settings',
  'info',
];
const fixtures = [
  'PENDING',
  'DISABLED',
  'DENIED',
  'INVALID',
  'LOGOUT_PENDING',
  'REJECTED',
  'CONFLICT',
  'UNBOUND',
  'EXPIRED',
  'LOST',
  'STORAGE',
  'STARTING',
  'LOGGED_OUT',
  'OFFLINE',
  'LIMITED',
  'CHECKING',
];
const url = (id) => origin + '/#station' + (id === 'home' ? '' : '/' + id);
async function connect({
  phase = 'CONNECTED',
  count = 13,
  theme = 'light',
  long = false,
  scale = 1,
  provider = 'mock',
  fault = null,
  forced = false,
  catalog = false,
} = {}) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: theme === 'light' ? 'light' : 'dark',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    deviceScaleFactor: scale,
    forcedColors: forced ? 'active' : 'none',
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => report.errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') report.errors.push(msg.text());
  });
  await page.route('**/*', (route) => {
    const { pathname, origin: host } = new URL(route.request().url());
    const path = resolve(dist, pathname.slice(1) || 'index.html');
    if (host !== origin || !path.startsWith(resolve(dist) + sep)) {
      report.errors.push('non-local asset');
      return route.abort();
    }
    return route.fulfill({ path });
  });
  await page.addInitScript(
    ({ phase, count, theme, long, provider, fault, catalog }) => {
      localStorage.setItem('videohub-matrix.ui-theme', theme);
      window.__MATRIX_STATION__ = true;
      window.writes = 0;
      const bound = ['CONNECTED', 'OFFLINE', 'LIMITED', 'CHECKING'].includes(phase);
      const pending = phase === 'PENDING';
      const workstationId = 'station-test';
      const deviceName = long ? 'TEST 工作站 / 设备名 & QA '.repeat(7) : '测试工作站 01';
      const assignments = Array.from({ length: bound ? count : 0 }, (_, i) => ({
        assignmentId:
          'assignment-' + String(i + 1).padStart(3, '0') + (long ? '-'.repeat(180) : ''),
        platform: 'douyin',
        creatorUid: String(900000 + i).padStart(long ? 128 : 19, '0'),
      }));
      const station = {
        instance: 'ef87eb8e-1f95-4f91-8c1a-fb2c3346f26d',
        stamp: '050b2bc4-a638-449f-87b7-30808db6e1b4',
        phase,
        organizationId: 'matrix-ui-test' + (long ? 'x'.repeat(120) : ''),
        deviceName,
        workstationId: bound ? workstationId : null,
        code: pending ? '000123' : null,
        expiresAt: pending ? '2099-01-01T00:00:00.000Z' : null,
        revision: bound ? '7' : null,
        assignments,
        retired: 0,
        holds: [],
        lastHeartbeat: bound ? '2026-12-30T00:06:00.000Z' : null,
        events: phase === 'CONNECTED',
        canLogout: bound,
      };
      const creators = assignments.slice(0, 100).map(({ creatorUid: uid, assignmentId }, i) => ({
        uid,
        assignmentId,
        workstationId,
        owner: deviceName,
        sources: [['SEARCH', 'HOT', 'SIMILAR', 'IMPORT'][i % 4]],
        lastSeen: 1798588800000,
        completed: 0,
        nextPosition: { cursor: '0' },
        catalog: {
          displayName:
            (long ? '测试 · 中文 English & 长文本 '.repeat(6) : '测试博主 ') +
            String(i + 1).padStart(2, '0'),
          secUserId: 'source-' + i,
          blocked: false,
          screening: 'PASSED',
          status: 'UNREAD',
          pages: 0,
          items: [],
        },
      }));
      if (catalog) {
        const first = creators[0];
        first.catalog.status = 'INCOMPLETE';
        first.catalog.pages = 1;
        first.catalog.items = Array.from({ length: 20 }, (_, i) => ({
          workId: String(101000 + i),
          title: i === 2 ? '长标题测试 / Episode & 特殊符号'.repeat(4) : `目录测试作品 ${i + 1}`,
          episode: i ? i + 1 : null,
          mixId: '00001234567890123',
          publishedAt: '2026-12-24T01:02:03.000Z',
          durationMs: 123456,
        }));
      }
      const jobs = creators.map(({ uid }, i) => ({
        id: 'ui-request-' + String(i + 1).padStart(4, '0') + (long ? 'x'.repeat(128) : ''),
        uid,
        endpoint: 'mock.catalog.page',
        state: ['PENDING', 'CONFIRMED', 'FAILED', 'REVIEW'][i % 4],
        fault: [null, null, 'POLICY', 'READ_TIMEOUT'][i % 4],
        createdAt: 1798588800000 - i * 60000,
        estimatedUsdMicros: i % 4 === 1 ? (long ? '9'.repeat(160) : '25000') : null,
      }));
      const collection = {
        version: 1,
        workstationId,
        provider,
        policyVersion: 'test',
        batchId: 'batch-test',
        keyVersion: 'test',
        truncated: false,
        creators,
        jobs,
        settings: { autoCollect: false },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (name, args) => {
          if (name === 'device_status' && args.action === 'snapshot')
            return structuredClone(station);
          if (name === 'collection_action' && args.command.action === 'snapshot') {
            if (fault === 'delayed')
              await new Promise((resolve) => {
                window.resolveRead = resolve;
              });
            else if (fault) throw fault;
            return structuredClone(collection);
          }
          window.writes++;
          throw Error('write blocked');
        },
      };
    },
    { phase, count, theme, long, provider, fault, catalog },
  );
  return page;
}
async function navigate(page, id) {
  await page.goto(url(id ?? 'home'));
  await page.locator('main h1').waitFor();
  if (pages.includes(id))
    await expect(page.locator('main h1')).toHaveText(
      [
        '总工作台',
        '我的博主',
        '发现博主',
        '全部博主',
        '采集任务',
        '异常任务',
        '采集记录',
        '采集设置',
        '工作站信息',
      ][pages.indexOf(id)],
    );
  await page.evaluate(() => document.fonts.ready);
}
async function review(page, name, viewports = sizes, scan = true) {
  const findings = [];
  const record = { name, views: [], findings };
  report.pages.push(record);
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    const metrics = await page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const overflow = [];
      for (const el of document.querySelectorAll(
        'html,body,.station-frame,.station-body,.station-nav,.station-top,.station-main,.station-content,.station-welcome,.station-list,.collection-job,.collection-line,.collection-head,button',
      )) {
        if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
          overflow.push([el.className || el.tagName, el.scrollWidth - el.clientWidth]);
      }
      if (innerWidth >= 701) {
        const field = document
          .querySelector('.collection-discovery form input')
          ?.getBoundingClientRect();
        const button = document
          .querySelector('.collection-discovery form button[type="submit"]')
          ?.getBoundingClientRect();
        if (field && button && Math.abs(field.bottom - button.bottom) > 2)
          overflow.push(['submit alignment', field.bottom - button.bottom]);
      }
      return {
        width: innerWidth,
        height: innerHeight,
        overflow,
        writes: window.writes,
        heading: document.querySelector('main h1')?.textContent,
      };
    });
    if (metrics.overflow.length || metrics.writes) findings.push(metrics);
    record.views.push([width, height]);
    if ([390, 1366].includes(width) || viewports.length === 1)
      await page.screenshot({
        path: resolve(dir, `desktop-${name}-${width}.png`),
        animations: 'disabled',
      });
  }
  if (scan) {
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe);
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 768 });
      const result = await page.evaluate(async () => {
        const r = await window.axe.run(document, {
          runOnly: {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
          },
          resultTypes: ['violations', 'incomplete'],
        });
        const summary = ({ id, nodes }) => ({
          id,
          count: nodes.length,
          target: nodes[0]?.target,
          reason: nodes[0]?.failureSummary,
        });
        return { violations: r.violations.map(summary), manual: r.incomplete.map(summary) };
      });
      record['axe' + width] = result;
      for (const v of result.violations) report.violations.push({ name, width, ...v });
    }
  }
  console.log(name, findings.length, 'geometry or IPC findings');
  writeFileSync(resultFile, JSON.stringify(report, null, 2) + '\n');
}
try {
  for (const theme of ['light', 'dark', 'contrast']) {
    const page = await connect({ theme });
    for (const id of pages) {
      await navigate(page, id);
      if (id === 'home') await page.getByText('模拟数据源').waitFor();
      await review(page, `${id}-${theme}`);
      if (id === 'mine') {
        await page
          .getByRole('button', { name: /查看分配详情/ })
          .first()
          .click();
        await page.locator('.station-assignment').waitFor();
        await review(page, `details-${theme}`);
      }
      if (id === 'info') {
        await page.getByRole('button', { name: '退出登录' }).click();
        await page.getByRole('dialog').waitFor();
        await review(page, `logout-${theme}`, [
          [390, 844],
          [1366, 768],
        ]);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
    }
    await page.close();
  }
  for (const phase of fixtures) {
    const page = await connect({ phase, count: 1 });
    await navigate(page);
    if (['OFFLINE', 'CHECKING', 'LIMITED'].includes(phase)) {
      await expect(page.getByRole('navigation', { name: '工作站导航' })).toBeVisible();
      await expect(page.getByText('上次确认的博主')).toBeVisible();
      await expect(page.getByRole('button', { name: /立即采集/ })).toHaveCount(0);
    } else {
      await expect(page.getByRole('navigation', { name: '工作站导航' })).toHaveCount(0);
    }
    if (phase === 'PENDING') await expect(page.getByText('000123')).toBeVisible();
    await review(page, phase.toLowerCase(), [
      [320, 640],
      [390, 844],
      [1366, 768],
    ]);
    await page.close();
  }
  for (const [name, options, routes] of [
    ['empty', { count: 0 }, ['home', 'mine', 'discover', 'creators', 'tasks', 'issues', 'history']],
    ['long', { count: 100, long: true }, ['home', 'mine', 'creators', 'history', 'info']],
    ['large', { count: 100 }, ['home', 'history']],
    ['error', { fault: 'busy' }, ['mine', 'history']],
    ['timeout', { fault: 'timeout' }, ['history']],
    ['denied-read', { fault: 'denied' }, ['discover']],
    ['dark-registration', { phase: 'PENDING', theme: 'dark' }, [undefined]],
    ['long-registration', { phase: 'PENDING', long: true }, [undefined]],
    ['disabled-provider', { provider: 'disabled' }, ['discover', 'settings']],
    ['forced', { forced: true }, ['home', 'history']],
    ['125', { scale: 1.25 }, ['mine', 'history']],
    ['150', { scale: 1.5 }, ['mine', 'history']],
  ]) {
    const page = await connect(options);
    for (const id of routes) {
      await navigate(page, id);
      if (options.fault)
        await expect(
          page.getByText(/采集后台正在处理请求|采集服务暂不可用|当前工作站没有操作权限/),
        ).toBeVisible();
      if (options.provider === 'disabled')
        await expect(page.getByText(/采集数据源未启用/)).toBeVisible();
      await review(
        page,
        id ? `${name}-${id}` : name,
        options.scale ? [[1366, 768]] : sizes,
        !options.scale,
      );
    }
    await page.close();
  }
  const catalogPage = await connect({ catalog: true });
  await navigate(catalogPage, 'mine');
  await catalogPage
    .getByRole('button', { name: /作品目录/ })
    .first()
    .click();
  await expect(
    catalogPage.getByRole('table', { name: '已确认的作品' }).getByRole('row'),
  ).toHaveCount(21);
  await review(catalogPage, 'catalog');
  const region = catalogPage.getByRole('region', { name: '作品列表' });
  const hint = catalogPage.getByText('左右滚动查看全部列');
  await expect(hint).toBeHidden();
  await catalogPage.setViewportSize({ width: 390, height: 844 });
  await expect(hint).toBeVisible();
  await region.press('ArrowRight');
  await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect
    .poll(() => catalogPage.locator('.station-main').evaluate((el) => el.scrollLeft))
    .toBe(0);
  await catalogPage.close();
  const loading = await connect({ fault: 'delayed' });
  await navigate(loading, 'history');
  await loading.getByText('正在读取采集状态…').waitFor();
  await expect(loading.getByRole('button', { name: '刷新' })).toBeDisabled();
  await review(loading, 'loading', [
    [390, 844],
    [1366, 768],
  ]);
  await loading.evaluate(() => window.resolveRead());
  await expect(loading.locator('.collection-job')).toHaveCount(10);
  await loading.close();
  const interaction = await connect({ count: 100 });
  await navigate(interaction, 'mine');
  const namedButton = (name) => interaction.getByRole('button', { name, exact: true });
  await namedButton('收起导航').click();
  await interaction.reload();
  await expect(namedButton('展开导航')).toBeVisible();
  await review(interaction, 'compact', [[1366, 768]]);
  await namedButton('展开导航').click();
  for (const id of ['mine', 'creators', 'history']) {
    await navigate(interaction, id);
    const pager = interaction.locator('.ui-pagination');
    await pager.getByRole('button', { name: /下一页/ }).press('Enter');
    await expect(pager.locator('[aria-current]')).toHaveText('2');
    const input = interaction.getByRole('searchbox');
    await input.fill('no-match');
    await namedButton('清空搜索').press('Enter');
    await expect(input).toBeFocused();
    await expect(pager.locator('[aria-current]')).toHaveText('1');
  }
  await navigate(interaction, 'discover');
  await namedButton('关键词').press('ArrowRight');
  await expect(namedButton('指定 UID')).toHaveAttribute('aria-pressed', 'true');
  await interaction.getByRole('textbox', { name: '博主 UID' }).fill('not-a-number');
  await expect(namedButton('指定导入')).toBeDisabled();
  await expect(interaction.getByText(/只能包含数字/)).toBeVisible();
  await review(interaction, 'discover-invalid', [
    [390, 844],
    [1366, 768],
  ]);
  await interaction.setViewportSize({ width: 390, height: 844 });
  await namedButton('打开导航').press('Enter');
  await review(interaction, 'drawer', [[390, 844]], false);
  await interaction.keyboard.press('Escape');
  await expect(namedButton('打开导航')).toBeFocused();
  assert.equal(await interaction.evaluate(() => window.writes), 0);
  await interaction.close();
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.violations, []);
  assert.deepEqual(
    report.pages.flatMap((p) => p.findings),
    [],
  );
} finally {
  writeFileSync(resultFile, JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
