// Run from the repository root after building the three server applications.
// Only the isolated test runtime may supply an origin or credentials to this check.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, button, expect, checkFonts } from './recovery-navigation.mjs';

const name = process.argv[2] || 'after';
assert.match(name, /^[a-z0-9-]+$/);
const full = process.argv.includes('--full');
const output = resolve('artifacts/ui-review', name);
mkdirSync(output, { recursive: true });
const server = createRequire(new URL('../../server/package.json', import.meta.url));
const axe = server.resolve('axe-core/axe.min.js');
const home = mkdtempSync('/tmp/vhm-review-');
const tools = resolve('scripts/postiz-tools/node_modules/.bin');
const runtime = fork(resolve('scripts/quality/matrix-runtime.mjs'), ['--test'], {
  execPath: join(tools, 'node'),
  env: {
    HOME: home,
    TMPDIR: home,
    PATH: tools + ':/usr/local/bin:/usr/bin:/bin',
    MATRIX_PROFILE_DIR: home,
    MATRIX_VITE_NODE: process.execPath,
    MATRIX_COLLECTION_PROVIDER: 'mock',
    CHECKPOINT_DISABLE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    MATRIX_TEST_TEMPORAL:
      process.env.MATRIX_TEST_TEMPORAL || resolve('artifacts/postiz-local/temporal'),
  },
});
const exited = once(runtime, 'exit');
const routes = [
  'overview',
  'workstations',
  'creators',
  'collection',
  'collection/issues',
  'collection/usage',
  'collection/settings',
  'members',
  'events',
  'launches',
];
const report = {
  screens: [],
  closed: [],
  flows: [],
  errors: [],
  violations: [],
  incomplete: [],
  console: [],
};
const save = () =>
  writeFileSync(join(output, 'web-results.json'), JSON.stringify(report, null, 2) + '\n');
const frames = (p) =>
  p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
let browser;
async function record(page, label, { scan = true, screenshot = true } = {}) {
  await frames(page);
  const metrics = await page.evaluate(() => {
    const clip = [];
    for (const el of document.querySelectorAll(
      'main :is(h1,h2,h3,button,summary,a,label,small),.vh-rail button,.vh-login button',
    )) {
      const style = getComputedStyle(el);
      if (
        el.clientWidth &&
        el.scrollWidth > el.clientWidth + 3 &&
        style.textOverflow !== 'ellipsis' &&
        el.getClientRects().length
      )
        clip.push([el.tagName, el.className.slice(0, 45), el.scrollWidth - el.clientWidth]);
    }
    const nav = performance.getEntriesByType('navigation')[0];
    return {
      width: innerWidth,
      height: innerHeight,
      overflow: document.documentElement.scrollWidth - innerWidth,
      theme: document.body.classList.contains('dark') ? 'dark' : 'light',
      clip,
      dom: document.getElementsByTagName('*').length,
      loadMs: Math.round(nav.loadEventEnd),
      fcpMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
    };
  });
  report.screens.push({ label, ...metrics });
  if (screenshot)
    await page.screenshot({
      path: join(output, 'web-' + label + '.png'),
      animations: 'disabled',
      mask: (await page
        .locator('input[type=password]')
        .evaluateAll((fields) => fields.some((field) => field.value)))
        ? [page.locator('input[type=password]')]
        : [],
    });
  if (scan) {
    if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: axe });
    const result = await page.evaluate(async () => {
      const r = await window.axe.run(document, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
        },
        resultTypes: ['violations', 'incomplete'],
      });
      const describe = ({ id, impact, nodes }) => ({
        id,
        impact,
        targets: nodes.map((n) => [n.target, n.failureSummary]),
      });
      return { violations: r.violations.map(describe), manual: r.incomplete.map((x) => x.id) };
    });
    if (result.violations.length) report.violations.push({ label, issues: result.violations });
    if (result.manual.length) report.incomplete.push({ label, rules: result.manual });
    console.log(
      label,
      metrics.width,
      'overflow',
      metrics.overflow,
      'axe',
      result.violations.map((r) => r.id).join(',') || 'ok',
    );
  }
  save();
}
const desktopSize = { width: 1440, height: 900 };
async function sample(page, label) {
  await page.setViewportSize(desktopSize);
  await page.evaluate(() => window.scrollTo(0, 0));
  await record(page, label);
  const toggle = button(page, '切换为深色');
  if (await toggle.isVisible()) {
    await toggle.click();
    await button(page, '切换为浅色').waitFor();
    await page.locator('body.dark').waitFor();
    await record(page, label + '-dark');
    await button(page, '切换为浅色').click();
    await page.locator('body.light').waitFor();
  }
  for (const [width, height] of full
    ? [
        [1280, 720],
        [1366, 768],
        [1920, 1080],
        [2560, 1440],
        [3840, 2160],
        [1026, 768],
        [1025, 768],
        [960, 640],
        [880, 640],
        [879, 640],
        [760, 560],
        [390, 800],
        [320, 780],
      ]
    : [
        [1280, 720],
        [390, 800],
        [320, 780],
      ]) {
    await page.setViewportSize({ width, height });
    await record(page, label + '-' + width, {
      scan: width === 390,
      screenshot: width === 390 || width === 1280 || width === 320 || width === 3840,
    });
  }
  await page.setViewportSize(desktopSize);
}
try {
  const [{ web, api }] = await Promise.race([
    once(runtime, 'message', { signal: AbortSignal.timeout(70000) }),
    exited.then(() => {
      throw Error('isolated runtime exited');
    }),
  ]);
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(web + '/auth/login')).ok) break;
    } catch {}
    if (i > 100) throw Error('Next is unavailable');
    await wait(150);
  }
  const account = JSON.parse(readFileSync(join(home, 'workbench.json'), 'utf8'));
  browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
  report.engine = browser.version();
  const open = async (options = {}) => {
    const p = await browser.newPage({ locale: 'zh-CN', viewport: desktopSize, ...options });
    p.setDefaultTimeout(10000);
    await p.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if ([web, api].includes(url.origin)) return route.continue();
      console.log('blocked', url.protocol, url.hostname, url.port, url.pathname.slice(0, 30));
      report.errors.push('unexpected external request');
      return route.abort();
    });
    p.on('response', (r) => {
      if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname);
    });
    p.on('pageerror', (e) =>
      report.errors.push([
        new URL(p.url()).pathname,
        e.name,
        e.message.match(/React error #\d+/)?.[0] ?? 'uncaught',
      ]),
    );
    p.on('console', (m) => {
      if (['warning', 'error'].includes(m.type()))
        report.console.push([
          new URL(p.url()).pathname,
          m.type(),
          m.text().match(/status of \d{3}|React error #\d+/)?.[0] ?? 'browser diagnostic',
        ]);
    });
    return p;
  };
  const admin = await open();
  const visit = async (p, path) => {
    await p.goto(web + '/' + path, { waitUntil: 'networkidle' });
  };
  const login = async (p, { email, password }, dest) => {
    await p.locator('input[type=email]').fill(email);
    await p.locator('input[type=password]').fill(password);
    await p.locator('button[type=submit]').click();
    await p.waitForURL(web + '/' + dest, { waitUntil: 'networkidle' });
  };
  await visit(admin, 'auth');
  await admin.locator('input[type=email]').waitFor();
  await visit(admin, 'auth/login');
  await sample(admin, 'login');
  await login(admin, account, 'overview');
  await checkFonts(admin);
  // Keyboard entry points are part of the shell contract, so exercise them on a real page.
  await admin.keyboard.press('Tab');
  await expect(admin.locator('.vh-skip')).toBeFocused();
  await admin.keyboard.press('Enter');
  await expect(admin.locator('#workspace-main')).toBeFocused();
  const notificationTrigger = button(admin, '站内通知');
  await notificationTrigger.click();
  await expect(admin.locator('#notification-popup')).toBeVisible();
  await admin.keyboard.press('Escape');
  await expect(admin.locator('#notification-popup')).toBeHidden();
  await expect(notificationTrigger).toBeFocused();
  report.flows.push('admin-login-keyboard-notification');
  for (const route of routes) {
    await visit(admin, route);
    await admin.locator('main h1, main [role=alert], .vh-error-route').first().waitFor();
    assert.equal(new URL(admin.url()).pathname, '/' + route);
    assert.equal(
      await admin.locator('.vh-error-route').count(),
      0,
      route + ' rendered error state',
    );
    const heading = admin.locator('main h1').first();
    assert.equal(await heading.count(), 1, route + ' missing page heading');
    assert.equal(await heading.isVisible(), true, route + ' page heading hidden');
    assert.notEqual((await heading.innerText()).trim(), '', route + ' empty page heading');
    await sample(admin, route.replace('/', '-'));
  }
  await visit(admin, '');
  await admin.waitForURL('**/overview');
  const pages = readdirSync('server/apps/frontend/src/app', { recursive: true })
    .filter((x) => x.endsWith('/page.tsx'))
    .map((x) =>
      x
        .split('/')
        .slice(0, -1)
        .filter((part) => !part.startsWith('('))
        .map((part) => (part.startsWith('[') ? 'sample' : part))
        .join('/'),
    );
  for (const route of pages.filter(
    (r) => ![...routes, '', 'auth', 'auth/change-password', 'auth/login'].includes(r),
  )) {
    const res = await admin.request.get(web + '/' + route, { maxRedirects: 0 });
    report.closed.push({ route, status: res.status() });
    assert.equal(res.status(), 404, route);
  }
  report.flows.push('route-guards');
  save();
  await visit(admin, 'members');
  const member = { email: 'editor@example.test', password: randomBytes(16).toString('hex') };
  await admin.getByLabel('运营人员邮箱').fill(member.email);
  await admin.getByLabel(/初始密码/).fill(member.password);
  await button(admin, '创建运营账号').click();
  await admin.getByText(/已创建运营账号/).waitFor();
  assert.equal(await admin.locator('[name=initialPassword]').inputValue(), '');
  const op = await open();
  await visit(op, 'auth/login');
  await login(op, member, 'auth/change-password');
  await visit(op, 'launches');
  await op.waitForURL('**/auth/change-password');
  await sample(op, 'first-password');
  await op.locator('[name=currentPassword]').fill(member.password);
  member.password = randomBytes(16).toString('hex');
  await op.locator('[name=newPassword]').fill(member.password);
  await op.locator('[name=confirm]').fill(member.password + 'x');
  await button(op, '保存并重新登录').click();
  await op.getByText('两次输入的新密码不一致。').waitFor();
  await op.locator('[name=confirm]').fill(member.password);
  await button(op, '保存并重新登录').click();
  await op.waitForURL('**/auth/login', { waitUntil: 'networkidle' });
  await login(op, member, 'launches');
  await expect(button(op, '工作站管理')).toHaveCount(0);
  await record(op, 'operator');
  await visit(op, 'members');
  await op.locator('main [role=alert]').first().waitFor();
  await record(op, 'denied');
  report.flows.push('operator-create-password-login-denied');
  await visit(admin, 'events');
  await record(admin, 'events-active');
  console.log('flows', report.flows, 'closed', report.closed.length);
  save();
  if (name !== 'before') {
    assert.deepEqual(
      report.screens.filter((s) => s.overflow > 0),
      [],
    );
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.violations, []);
  }
} finally {
  save();
  await browser?.close();
  if (runtime.connected) runtime.disconnect();
  await exited;
  rmSync(home, { recursive: true, force: true });
}
