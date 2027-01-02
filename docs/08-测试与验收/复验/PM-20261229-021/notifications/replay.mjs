/**
 * Q10 UI-004, UI-006. Real W02 notification component, Matrix LayoutContext,
 * React + SWR and Chromium. Browser responses are synthetic. No backend,
 * persisted profile, real credentials, frontend configuration or Next build.
 * At the repo root set src to the path of this file and out=$(mktemp -d).
 * env -i PATH="$PATH" HOME="$out" TMPDIR="$out" XDG_CACHE_HOME="$out" TZ=UTC \
 *   scripts/postiz-tools/node_modules/.bin/node "$src" "$PWD"
 * Uses installed server dependencies and /usr/bin/chromium, overridable with CHROME_EXE.
 * Assertions reproduce pre-fix behavior only.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const server = resolve(process.argv[2] || '.', 'server');
const require = createRequire(resolve(server, 'package.json'));
const { chromium } = require('playwright');
const log = (caseName, details) => console.log(JSON.stringify({ case: caseName, ...details }));
const src = 'apps/frontend/src/components/notifications/notification.component.tsx';
const built = await require('esbuild').build({
  absWorkingDir: server,
  tsconfig: 'apps/frontend/tsconfig.json',
  stdin: {
    resolveDir: server,
    loader: 'tsx',
    contents: `
      import { createRoot } from 'react-dom/client';
      import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
      import NotificationComponent from '@gitroom/frontend/components/notifications/notification.component';
      createRoot(document.getElementById('root')).render(
        <LayoutContext><NotificationComponent/></LayoutContext>
      );
    `,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
  metafile: true,
});
assert.ok(Object.hasOwn(built.metafile.inputs, src));
const origin = 'http://127.0.0.1:47899';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_EXE || '/usr/bin/chromium',
  headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--disable-extensions'],
});
const makeData = (n) => ({
  lastReadNotifications: '2020-01-01T00:00:00.000Z',
  notifications: Array.from({ length: Math.min(n, 10) }, (_, i) => ({
    id: 'id-' + i,
    createdAt: '2023-01-01T00:00:00.000Z',
    content: 'MockNotice-' + i,
    unread: true,
    link: '/launches?notice=' + i,
  })),
});

async function scenario(name, total, mode = 'ok', warm = false) {
  const page = await browser.newPage({
    locale: 'en-US',
    timezoneId: 'UTC',
    offline: true,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(4000);
  const calls = [],
    unexpected = [],
    errors = [];
  let current = warm ? 'ok' : mode;
  page.on('pageerror', (e) => errors.push(e.name));
  await page.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = request.method() + ' ' + url.pathname;
    if (url.origin === origin) {
      if (key === 'GET /launches' && !url.search)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="en"><body><button id="before">Before</button><div id="root"></div><button id="after">After</button><script src="/component.js"></script></body></html>',
        });
      if (key === 'GET /component.js')
        return route.fulfill({ contentType: 'application/javascript', body: built.outputFiles[0].text });
      if (key === 'GET /notifications' || key === 'GET /notifications/list') {
        const count = url.pathname === '/notifications';
        calls.push(count ? 'count' : 'list');
        if (current === 'count-503' && count)
          return route.fulfill({ status: 503, json: { statusCode: 503 } });
        if (!count) {
          if (current === '503' || current === '403')
            return route.fulfill({ status: Number(current), json: { statusCode: Number(current) } });
          if (current === 'disconnect') return route.abort('failed');
          if (current === 'malformed') return route.fulfill({ contentType: 'application/json', body: '{' });
        }
        const visible = warm && current === 'ok' ? 12 : total;
        return route.fulfill({ json: count ? { total: visible } : makeData(visible) });
      }
    }
    unexpected.push(key);
    return route.abort();
  });
  try {
    const bell = page.locator('div.cursor-pointer.select-none');
    const panel = page.locator('#notification-popup');
    const notices = panel.getByText(/^MockNotice-\d+$/);
    const noNotices = panel.getByText('No notifications', { exact: true });
    const redDot = bell.locator('svg circle');
    const unreadDots = () => panel.locator('[class*="shrink-0"]').count();
    const counts = () => calls.filter((k) => k === 'count').length;
    const lists = () => calls.filter((k) => k === 'list').length;
    const settle = async () => {
      await page.waitForFunction(() => {
        const p = document.querySelector('#notification-popup');
        return p && /(No notifications|MockNotice-)/i.test(p.textContent);
      });
      await page.waitForTimeout(120);
    };
    const open = async () => {
      const n = lists();
      await bell.click();
      await page.waitForFunction(() => !!document.querySelector('#notification-popup'));
      await settle();
      assert.equal(lists(), n + 1);
    };
    await page.goto(origin + '/launches');
    await bell.waitFor();
    await page.waitForTimeout(100);
    assert.ok(counts() >= 1);
    if ((total > 0 || warm) && current !== 'count-503') await redDot.waitFor();
    if (name === 'twelve') {
      const attributes = await bell.evaluate((el) => ({
        tag: el.tagName,
        tabIndex: el.tabIndex,
        role: el.getAttribute('role'),
        label: el.getAttribute('aria-label'),
        expanded: el.getAttribute('aria-expanded'),
        text: el.innerText,
      }));
      await page.locator('#before').focus();
      await page.keyboard.press('Tab');
      const tabTarget = await page.evaluate(() => document.activeElement.id);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      const keyboardOpened = !!(await panel.count());
      await open();
      await page.keyboard.press('Escape');
      const openAfterEscape = !!(await panel.count());
      const clicksBefore = calls.length;
      const dotsBefore = await unreadDots();
      await notices.first().click();
      await page.waitForTimeout(100);
      log('keyboard_and_item', {
        ...attributes,
        tabTarget,
        keyboardOpened,
        openAfterEscape,
        unreadDotsBefore: dotsBefore,
        unreadDotsAfter: await unreadDots(),
        itemRole: await notices.first().getAttribute('role'),
        itemLinks: await panel.locator('a').count(),
        newCallsOnItem: calls.length - clicksBefore,
        stillOpen: !!(await panel.count()),
        navigated: page.url() !== origin + '/launches',
        writesOrUnexpected: unexpected.length,
      });
      assert.equal(tabTarget, 'after');
      assert.equal(keyboardOpened, false);
      assert.equal(openAfterEscape, true);
      assert.equal(calls.length, clicksBefore);
      assert.equal(await unreadDots(), 10);
    } else if (warm) {
      await open();
      assert.equal(await notices.count(), 10);
      await page.locator('#after').click();
      assert.equal(await panel.count(), 0);
      current = mode;
      await open();
    } else await open();
    const result = {
      total: mode === 'count-503' ? null : total,
      mode,
      warm,
      redDot: !!(await redDot.count()),
      rows: await notices.count(),
      headerBadge: await panel.evaluate((el) => el.firstElementChild.children[1]?.textContent ?? null),
      empty: !!(await noNotices.count()),
      emptyText: (await noNotices.count()) ? await noNotices.innerText() : null,
      alerts: await panel.getByRole('alert').count(),
      retryOrErrorText: /retry|failed|error|unavailable|expired|stale/i.test(await panel.innerText()),
      panelButtons: await panel.getByRole('button').count(),
      countGets: counts(),
      listGets: lists(),
      writesOrUnexpected: unexpected.length,
      errors,
    };
    log(name, result);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    assert.equal(result.alerts, 0);
    if (mode === 'ok' || mode === 'count-503') {
      assert.equal(result.rows, Math.min(total, 10));
      assert.equal(result.headerBadge, total ? String(Math.min(total, 10)) : null);
      assert.equal(result.redDot, total > 0 && mode !== 'count-503');
    }
    if (!warm && mode !== 'count-503' && (mode !== 'ok' || total === 0)) assert.equal(result.empty, true);
    if (mode === '503' || mode === '403') assert.equal(result.empty, true);
    if (warm && mode === 'disconnect') {
      assert.equal(result.rows, 10);
      assert.equal(result.redDot, total > 0);
      assert.equal(result.retryOrErrorText, false);
    }
    if (mode === '503') {
      await page.locator('#after').click();
      current = 'ok';
      await open();
      assert.equal(await notices.count(), 10);
      log(name + '_reopen', {
        manual_close_reopen: true,
        rows: await notices.count(),
        listGets: lists(),
        writesOrUnexpected: unexpected.length,
      });
    }
  } finally {
    await page.close();
  }
}
try {
  log('environment', {
    node: process.versions.node,
    component_sha256: createHash('sha256')
      .update(readFileSync(resolve(server, src)))
      .digest('hex'),
    chromium: browser.version(),
    react: require('react').version,
    esbuild: require('esbuild').version,
    swr: require('swr/package.json').version,
    offline: true,
  });
  await scenario('empty', 0);
  await scenario('ten', 10);
  await scenario('twelve', 12);
  await scenario('list_503', 12, '503');
  await scenario('list_503_after_success', 12, '503', true);
  await scenario('list_403_after_success', 12, '403', true);
  await scenario('count_503', 12, 'count-503');
  await scenario('invalid_json', 12, 'malformed');
  await scenario('network_failure', 12, 'disconnect');
  await scenario('network_failure_after_success', 12, 'disconnect', true);
  await scenario('count_changes_to_zero_list_offline', 0, 'disconnect', true);
} finally {
  await browser.close();
}
