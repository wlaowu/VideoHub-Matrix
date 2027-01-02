import assert from 'node:assert/strict';
import { button, expect } from './recovery-navigation.mjs';

// The caller provides only the disposable test runtime's loopback addresses.
export async function checkWorkspaceInteractions({
  admin,
  api,
  web,
  open,
  visit,
  record,
  report,
  expectedFailures,
}) {
  const keyboard = admin.keyboard;
  const desktop = { width: 1440, height: 900 };
  const small = { width: 390, height: 720 };
  const trigger = button(admin, '打开导航');
  const drawer = admin.getByRole('dialog', { name: '工作区导航' });
  const panel = admin.getByRole('dialog', { name: '退出登录' });
  await visit(admin, 'workstations');
  const rail = admin.locator('#workspace-nav');
  await expect(rail).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  const nav = rail.getByRole('navigation', { name: '工作区', exact: true });
  assert.ok(
    (await nav.getByRole('link').count()) >= 11,
    'workspace must expose all authorized navigation links',
  );
  await expect(nav.getByRole('link', { name: '工作站管理' })).toHaveAttribute(
    'href',
    '/workstations',
  );
  await expect(rail.getByRole('button', { name: '退出登录' })).toBeInViewport();
  await expect(nav.getByRole('link', { name: '作品资源库' })).toHaveAttribute('href', '/resources');
  await expect(admin.getByRole('main').getByRole('button', { name: '退出登录' })).toHaveCount(0);
  await nav.getByRole('link', { name: '博主归属' }).press('Enter');
  await admin.waitForURL(web + '/creators');
  await expect(nav.locator('[aria-current=page]')).toHaveAccessibleName('博主归属');
  await admin.goBack({ waitUntil: 'networkidle' });
  await expect(nav.locator('[aria-current=page]')).toHaveAccessibleName('工作站管理');
  report.flows.push('workspace-links-keyboard-history');
  const groups = ['矩阵管理', '片源管理', '采集管理', '运营管理', '系统管理'];
  for (const name of groups) {
    await button(nav, name).press('Enter');
    await expect(button(nav, name)).toHaveAttribute('aria-expanded', 'false');
  }
  await expect(button(nav, '矩阵管理')).toHaveAttribute('aria-current', 'location');
  await expect(button(nav, '矩阵管理')).toContainText('工作站管理');
  await record(admin, 'sections-closed');
  for (const name of groups) await button(nav, name).press('Space');
  await expect(nav.getByRole('link')).toHaveCount(11);
  report.flows.push('group-collapse-current-location');
  await button(admin, '收起侧栏').press('Enter');
  await expect(rail).toHaveCSS('width', '72px');
  await expect(rail.locator('[aria-current=page]')).toHaveAccessibleName('工作站管理');
  await admin.reload({ waitUntil: 'networkidle' });
  await expect(rail).toHaveCSS('width', '72px');
  await record(admin, 'workstations-compact');
  await button(admin, '切换为深色').click();
  await expect(admin.locator('body.dark')).toBeVisible();
  await record(admin, 'workstations-compact-dark');
  await button(admin, '切换为浅色').click();
  await expect(admin.locator('body.light')).toBeVisible();
  await button(admin, '展开侧栏').press('Enter');
  await expect(rail).toHaveCSS('width', '220px');
  report.flows.push('rail-compact-keyboard-persistence');
  const search = admin.getByLabel('搜索工作站名称或编号');
  await search.fill('工作站-Matrix-工作组 <&> ' + '9876543210'.repeat(10));
  await keyboard.press('Shift+Tab');
  await keyboard.press('Tab');
  await expect(search).toBeFocused();
  await expect(
    search.locator(
      'xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," matrix-field ")]',
    ),
  ).toHaveCSS('outline-width', '2px');
  await expect(search).toHaveCSS('outline-style', 'none');
  const previous = await search.inputValue();
  await admin.setViewportSize({ width: 320, height: 640 });
  await record(admin, 'focused-search-320');
  await button(admin, '切换为深色').click();
  await expect(search).toHaveValue(previous);
  await button(admin, '切换为浅色').click();
  await search.clear();
  await admin.setViewportSize(small);
  await trigger.press('Enter');
  await expect(drawer.getByRole('link', { name: '工作站管理', exact: true })).toBeFocused();
  await expect(admin.locator('.vh-work')).toHaveAttribute('inert', '');
  const close = button(drawer, '关闭导航');
  await close.focus();
  await keyboard.press('Shift+Tab');
  const logout = button(drawer, '退出登录');
  await expect(logout).toBeFocused();
  await keyboard.press('Tab');
  await expect(close).toBeFocused();
  await record(admin, 'navigation-drawer');
  await keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await admin.setViewportSize({ width: 880, height: 640 });
  await expect(drawer).toHaveCount(0);
  await expect(admin.locator('.vh-work')).not.toHaveAttribute('inert', '');
  await expect(search).toBeVisible();
  report.flows.push('focus-ring-draft-drawer-resize');
  for (const dark of [false, true]) {
    await admin.setViewportSize(desktop);
    if (dark) await button(admin, '切换为深色').click();
    await button(admin, '退出登录').press('Enter');
    await expect(panel).toHaveCount(1);
    const cancel = button(panel, '取消');
    await expect(cancel).toBeFocused();
    await expect(cancel).toHaveCSS('outline-style', 'solid');
    await expect(cancel).toHaveCSS('outline-width', '2px');
    await expect(button(panel, 'Close')).toHaveCSS('position', 'absolute');
    await record(admin, dark ? 'logout-dark' : 'logout');
    await keyboard.press('Escape');
    await expect(button(admin, '退出登录')).toBeFocused();
    await admin.setViewportSize(small);
    await trigger.press('Enter');
    await logout.press('Enter');
    await expect(panel).toBeVisible();
    await record(admin, dark ? 'logout-drawer-dark' : 'logout-drawer');
    await keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(logout).toBeFocused();
    await keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    if (dark) await button(admin, '切换为浅色').click();
  }
  report.flows.push('logout-cancel-nested-navigation');
  const bell = button(admin, '站内通知');
  const popup = admin.locator('#notification-popup');
  const headers = {
    'access-control-allow-origin': web,
    'access-control-allow-credentials': 'true',
  };
  const list = api + '/notifications/list';
  await bell.press('Enter');
  await expect(popup.locator('.vh-notice-bell')).toBeVisible();
  await record(admin, 'notifications-empty');
  await keyboard.press('Escape');
  // Deliberately malformed read-only responses must not crash the workspace.
  for (const [i, notifications] of [{}, [null], [{ content: null }]].entries()) {
    await admin.route(list, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 200, json: { notifications }, headers })
        : route.fallback(),
    );
    const received = admin.waitForResponse(
      (r) => r.url() === list && r.request().method() === 'GET',
    );
    await bell.press('Enter');
    await received;
    await expect(popup.getByRole('alert')).toBeVisible();
    if (i === 0) await record(admin, 'notifications-unavailable');
    await keyboard.press('Escape');
    await expect(bell).toBeFocused();
    await admin.unroute(list);
  }
  await bell.press('Enter');
  await expect(popup.locator('.vh-notice-bell')).toBeVisible();
  await keyboard.press('Escape');
  report.flows.push('notifications-empty-malformed-reopen');
  await admin.setViewportSize(desktop);
  for (const [path, endpoint, retry, mode] of [
    ['workstations', '/matrix/workstations', '重新加载', 'timeout'],
    ['collection', '/matrix/collection', '刷新采集', 'unavailable'],
    ['members', '/integrations/list', '重新加载', 'unavailable'],
  ]) {
    const url = api + endpoint;
    expectedFailures.set(admin, new Map([[endpoint, mode === 'timeout' ? 'timeout' : 503]]));
    let release;
    const paused = new Promise((done) => {
      release = done;
    });
    let faults = 0;
    await admin.route(url, async (route) => {
      if (route.request().method() !== 'GET' || faults) return route.fallback();
      faults++;
      await paused;
      return mode === 'timeout'
        ? route.abort('timedout')
        : route.fulfill({ status: 503, json: {}, headers });
    });
    try {
      await admin.goto(web + '/' + path, { waitUntil: 'domcontentloaded' });
      await expect(admin.locator('main [role=status][aria-busy=true]')).toBeVisible();
      assert.equal(faults, 1);
      await record(admin, path + '-loading');
    } finally {
      release();
    }
    await expect(admin.locator('main [role=alert]').first()).toBeVisible();
    await record(admin, path + '-' + mode);
    await admin.unroute(url);
    expectedFailures.delete(admin);
    await button(admin, retry).press('Enter');
    await expect(admin.locator('main [role=alert]')).toHaveCount(0);
    await expect(admin.locator('main h1')).toBeVisible();
    await expect(admin.locator('main .vh-box').first()).toBeVisible();
    await record(admin, path + '-recovered', { scan: false });
    report.flows.push(path + '-loading-' + mode + '-retry');
  }
  const storageState = await admin.context().storageState();
  for (const deviceScaleFactor of [1.25, 1.5, 2]) {
    const viewport = {
      width: Math.round(1366 / deviceScaleFactor),
      height: Math.round(768 / deviceScaleFactor),
    };
    const p = await open({ viewport, storageState, deviceScaleFactor, reducedMotion: 'reduce' });
    for (const route of ['workstations', 'members', 'launches']) {
      await visit(p, route);
      await expect(p.locator('main h1')).toBeVisible();
      await expect(p.locator('main [role=alert]')).toHaveCount(0);
      assert.equal(await p.evaluate(() => devicePixelRatio), deviceScaleFactor);
      await record(p, route + '-scale-' + deviceScaleFactor * 100);
    }
    await p.context().close();
  }
  await admin.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await visit(admin, 'overview');
  await expect(admin.locator('.vh-rail [aria-current=page]')).toHaveCSS('outline-style', 'solid');
  await record(admin, 'overview-forced');
  await admin.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });
  report.flows.push('chromium-dpr-125-150-200-reduced-motion-forced-colors');
}
