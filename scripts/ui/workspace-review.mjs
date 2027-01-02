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

import { checkTextContrast, rasterFlags } from './review-browser.mjs';
import { checkWorkspaceInteractions } from './workspace-interactions.mjs';

const name = process.argv[2] || 'after';
assert.match(name, /^(?:before|after|iteration-\d+)$/);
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
  'resources',
  'collection',
  'collection/issues',
  'collection/usage',
  'collection/settings',
  'members',
  'events',
  'launches',
];
const report = {
  stage: name,
  full,
  complete: false,
  axeScans: 0,
  expectedDiagnostics: [],
  screens: [],
  closed: [],
  flows: [],
  errors: [],
  violations: [],
  incomplete: [],
  console: [],
};
const save = () =>
  writeFileSync(
    join(output, report.complete ? 'web-results.json' : 'web-progress.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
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
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime),
        )
        .map((a) => a.finished),
    );
  });
  const metrics = await page.evaluate(() => {
    const clip = [];
    for (const el of document.querySelectorAll(
      'main :is(h1,h2,h3,button,summary,a,label,small),.vh-rail button,.vh-rail a,.vh-login button',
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
    const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const rail = rect('.vh-shell[data-open="false"] .vh-rail');
    const top = rect('.vh-top');
    const body = rect('.vh-body');
    const title = rect('.vh-trail b');
    const org = rect('.vh-org');
    const tools = rect('.vh-tools');
    const overlaps = (a, b) =>
      a &&
      b &&
      Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1 &&
      Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1;
    // Retain unmasked screenshots. Measure only the varying clock text for the separate diff report.
    const stamp = document.querySelector('.vh-refresh .vh-muted');
    let clock = null;
    if (stamp && /\d{2}:\d{2}:\d{2}/.test(stamp.textContent)) {
      const range = document.createRange();
      const node = [...stamp.childNodes].find(
        (n) => n.nodeType === Node.TEXT_NODE && /\d{2}:\d{2}:\d{2}/.test(n.textContent),
      );
      if (node) {
        const offset = node.textContent.search(/\d{2}:\d{2}:\d{2}/);
        range.setStart(node, offset);
        range.setEnd(node, offset + 8);
        const { left, top, right, bottom } = range.getBoundingClientRect();
        clock = [
          Math.floor(left * devicePixelRatio) - 1,
          Math.floor(top * devicePixelRatio) - 1,
          Math.ceil(right * devicePixelRatio) + 1,
          Math.ceil(bottom * devicePixelRatio) + 1,
        ];
      }
    }
    const conflicts = [];
    const brand = document.querySelector('.vh-rail .vh-brand img');
    const brandBox = brand?.getBoundingClientRect();
    if (rail?.width && brandBox) {
      if (!brand.complete || !brand.naturalWidth) conflicts.push('missing brand image');
      if (brandBox.left < rail.left || brandBox.right > rail.right) conflicts.push('brand bounds');
      if (
        rail.width >= 200 &&
        !document.querySelector('.vh-shell[data-open=true]') &&
        Math.min(brandBox.left - rail.left, rail.right - brandBox.right) < 16
      )
        conflicts.push('brand inset');
      if (Math.abs(rect('.vh-rail .vh-brand').bottom - top.bottom) > 1)
        conflicts.push('brand/header baseline');
      if (innerHeight >= 512 && matchMedia('(pointer: fine)').matches) {
        const nav = document.querySelector('.vh-rail nav');
        if (nav.scrollHeight > nav.clientHeight + 1)
          conflicts.push('rail vertical overflow ' + (nav.scrollHeight - nav.clientHeight));
        const account = document.querySelector('.vh-person b');
        if (account?.textContent === '本地管理员' && account.scrollWidth > account.clientWidth + 1)
          conflicts.push('short account name clipped');
      }
      if (rail.width === 72) {
        const center = rail.left + rail.width / 2;
        for (const el of document.querySelectorAll('.vh-brand img, .vh-rail nav a svg')) {
          const box = el.getBoundingClientRect();
          if (Math.abs(box.left + box.width / 2 - center) > 1) conflicts.push('compact alignment');
        }
        if (Math.abs(brandBox.width - 40) > 1) conflicts.push('compact brand size');
      }
    }
    for (const [name, a, b] of [
      ['rail/content', rail, body],
      ['header/content', top, body],
      ['title/tools', title, tools],
      ['title/org', title, org],
      ['org/tools', org, tools],
    ]) {
      if (overlaps(a, b)) conflicts.push(name);
    }
    const nav = performance.getEntriesByType('navigation')[0];
    return {
      conflicts,
      clock,
      scale: devicePixelRatio,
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
  if (label.startsWith('overview') && scan && name !== 'before') {
    const ring = page.locator('.vh-ring');
    await expect(ring).toHaveAccessibleName(/全部执行/);
    metrics.ringContrast = await checkTextContrast(ring.locator('span,strong'));
  }
  report.screens.push({ label, ...metrics, screenshot, scan });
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
      return { violations: r.violations.map(describe), manual: r.incomplete.map(describe) };
    });
    report.axeScans++;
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
        [540, 700],
        [421, 700],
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
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: rasterFlags,
  });
  report.rasterFlags = rasterFlags;
  report.engine = browser.version();
  const expectedFailures = new WeakMap();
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
      if (r.status() < 400) return;
      const url = new URL(r.url());
      const expected = expectedFailures.get(p);
      const target = [url.pathname, r.status()];
      if (url.origin === api && expected?.get(url.pathname) === r.status()) {
        report.expectedDiagnostics.push(target);
      } else report.errors.push(target);
    });
    p.on('pageerror', (e) =>
      report.errors.push([
        new URL(p.url()).pathname,
        e.name,
        e.message.match(/React error #\d+/)?.[0] ?? 'uncaught',
      ]),
    );
    p.on('console', (m) => {
      if (!['warning', 'error'].includes(m.type())) return;
      const origin = m.location().url;
      const known =
        origin &&
        origin.startsWith(api + '/') &&
        expectedFailures.get(p)?.get(new URL(origin).pathname);
      if (
        known &&
        m.type() === 'error' &&
        (known === 'timeout'
          ? m.text().includes('net::ERR_TIMED_OUT')
          : m.text().includes('status of ' + known))
      ) {
        report.expectedDiagnostics.push([new URL(origin).pathname, 'console', known]);
        return;
      }
      console.log(
        'diagnostic',
        m.type(),
        m.text().match(/\/_next\/static\/[a-zA-Z0-9._~/-]+/)?.[0] ??
          m.text().split('http')[0].slice(0, 90),
      );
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
  if (name !== 'before') {
    await expect(admin.locator('.vh-login-form')).toHaveAttribute('method', 'post');
    const noScript = await open({ javaScriptEnabled: false });
    await visit(noScript, 'auth/login');
    await expect(noScript.locator('.vh-login-form')).toHaveAttribute('method', 'post');
    await noScript.context().close();
    report.flows.push('login-post-before-hydration');
  }
  await sample(admin, 'login');
  if (name !== 'before') {
    const password = admin.locator('input[name=password]');
    const reveal = button(admin, '显示密码');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(password).toHaveAttribute('autocomplete', 'current-password');
    await expect(reveal).toHaveAttribute('aria-pressed', 'false');
    await password.fill('demo-only');
    await password.press('Tab');
    await expect(reveal).toBeFocused();
    await reveal.press('Space');
    await expect(password).toHaveAttribute('type', 'text');
    await expect(reveal).toHaveAttribute('aria-pressed', 'true');
    await expect(password).toHaveValue('demo-only');
    await reveal.press('Tab');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(admin.locator('button[type=submit]')).toBeFocused();
    await password.clear();
    await Promise.all(
      (await admin.locator('.vh-login img').all()).map((img) => img.evaluate((el) => el.decode())),
    );
    report.flows.push('login-brand-and-keyboard-reveal');
  }
  await login(admin, account, 'overview');
  await checkFonts(admin);
  if (name !== 'before') {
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
  } else report.flows.push('admin-login');
  const titles = {
    overview: '运营总览',
    workstations: '工作站管理',
    creators: '博主归属',
    resources: '作品资源库',
    collection: '采集原单',
    'collection/issues': '异常原单',
    'collection/usage': '消费统计',
    'collection/settings': '采集设置',
    members: '成员与频道',
    events: '事件记录',
    launches: '发布日历',
  };
  for (const route of routes) {
    await visit(admin, route);
    await admin.locator('main h1, main [role=alert], .vh-error-route').first().waitFor();
    assert.equal(new URL(admin.url()).pathname, '/' + route);
    assert.equal(
      await admin.locator('.vh-error-route').count(),
      0,
      route + ' rendered error state',
    );
    await expect(admin.locator('main [role=alert]')).toHaveCount(0);
    await expect(admin.locator('main [aria-busy=true][role=status]')).toHaveCount(0);
    const heading = admin.locator('main h1');
    await expect(heading).toHaveText(titles[route]);
    assert.equal(await heading.count(), 1, route + ' missing page heading');
    assert.equal(await heading.isVisible(), true, route + ' page heading hidden');
    assert.notEqual((await heading.innerText()).trim(), '', route + ' empty page heading');
    await sample(admin, route.replace('/', '-'));
    if (route === 'overview' && name !== 'before') {
      await expect(admin.locator('.vh-ring strong')).toHaveText('0');
      await expect(admin.locator('.vh-ring circle[data-kind]')).toHaveCount(0);
    }
    if (full && name !== 'before') {
      const pickers = admin.locator('main select.matrix-select:enabled');
      for (const field of await pickers.all()) {
        const key = route.replace('/', '-') + '-' + (await field.getAttribute('name'));
        const previous = await field.inputValue();
        await field.click();
        await expect(field).toHaveCSS('appearance', 'base-select');
        await expect.poll(() => field.evaluate((el) => el.matches(':open'))).toBe(true);
        const option = field.locator('option:checked').first();
        await expect(option).toBeVisible();
        // A translated picker can round its two edges differently mid-animation.
        // Inspect and capture the same settled option, keeping the 36px minimum.
        await field.evaluate(async (el) => {
          await Promise.all(
            el.getAnimations({ subtree: true }).map((animation) => animation.finished),
          );
        });
        const style = await field.evaluate((el) => {
          const panel = getComputedStyle(el, '::picker(select)');
          const selected = el.selectedOptions[0];
          const rect = selected.getBoundingClientRect();
          return {
            shadow: panel.boxShadow,
            radius: panel.borderRadius,
            height: rect.height,
            inside:
              rect.left >= 0 &&
              rect.right <= innerWidth &&
              rect.top >= 0 &&
              rect.bottom <= innerHeight,
            color: getComputedStyle(selected).backgroundColor,
          };
        });
        assert.equal(style.radius, '12px', key);
        assert.notEqual(style.shadow, 'none', key);
        assert.ok(style.inside && style.height >= 36, key + ' ' + JSON.stringify(style));
        await record(admin, 'select-' + key, { scan: false });
        await admin.keyboard.press('Escape');
        await expect(field).toBeFocused();
        await expect(field).toHaveValue(previous);
        report.flows.push('select-open-' + key);
      }
    }
  }
  if (full && name !== 'before')
    assert.ok(
      report.flows.filter((s) => s.startsWith('select-open-')).length >= 14,
      'No missing picker coverage',
    );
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
  expectedFailures.set(op, new Map([['/user/self', 403]]));
  await visit(op, 'launches');
  await op.waitForURL('**/auth/change-password');
  expectedFailures.delete(op);
  await sample(op, 'first-password');
  await op.locator('[name=currentPassword]').fill(member.password);
  await op.locator('[name=newPassword]').fill(member.password);
  await op.locator('[name=confirm]').fill(member.password);
  await button(op, '保存并重新登录').press('Enter');
  const validation = op.locator('.vh-login-form').getByRole('alert');
  await expect(validation).toHaveText('新密码应与初始密码不同。');
  await expect(op.locator('[name=newPassword]')).toBeFocused();
  await expect(op.locator('[name=newPassword]')).toHaveAttribute('aria-invalid', 'true');
  member.password = randomBytes(16).toString('hex');
  await op.locator('[name=newPassword]').fill(member.password);
  await op.locator('[name=confirm]').fill(member.password + 'x');
  await button(op, '保存并重新登录').click();
  await op.getByText('两次输入的新密码不一致。').waitFor();
  await expect(op.locator('[name=confirm]')).toBeFocused();
  await expect(op.locator('[name=confirm]')).toHaveAccessibleDescription(
    '两次输入的新密码不一致。',
  );
  await expect(op.locator('[name=confirm]')).toHaveAttribute('aria-invalid', 'true');
  await op.locator('[name=confirm]').fill(member.password);
  await expect(validation).toHaveCount(0);
  await button(op, '保存并重新登录').click();
  await op.waitForURL('**/auth/login', { waitUntil: 'networkidle' });
  await login(op, member, 'launches');
  await expect(button(op, '工作站管理')).toHaveCount(0);
  await expect(op.locator('#workspace-nav a')).toHaveCount(1);
  await expect(op.locator('#workspace-nav a')).toHaveAttribute('href', '/launches');
  await expect(op.getByRole('link', { name: '工作站管理' })).toHaveCount(0);
  await record(op, 'operator');
  await visit(op, 'members');
  await op.locator('main [role=alert]').first().waitFor();
  await record(op, 'denied');
  report.flows.push('operator-create-password-login-denied');
  await visit(admin, 'events');
  await record(admin, 'events-active');
  if (full && name !== 'before') {
    await checkWorkspaceInteractions({
      admin,
      api,
      web,
      open,
      visit,
      record,
      report,
      expectedFailures,
    });
  }
  console.log('flows', report.flows, 'closed', report.closed.length);
  save();
  if (name !== 'before') {
    assert.deepEqual(
      report.screens.filter((s) => s.overflow > 0 || s.clip.length || s.conflicts.length),
      [],
    );
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.console, []);
    assert.deepEqual(report.violations, []);
  }
  report.complete = true;
} finally {
  save();
  await browser?.close();
  if (runtime.connected) runtime.disconnect();
  await exited;
  rmSync(home, { recursive: true, force: true });
}
