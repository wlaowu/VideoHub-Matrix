// Reuse the server-side v5 multi-tenant lab. No substitute application data or remote browser.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

export const button = (target, name) => target.getByRole('button', { name, exact: true });
// Exercise the painted popover, not just the form value. No selection is committed here.
export async function checkPicker(page, field, label) {
  const value = await field.inputValue();
  await field.click();
  await page.waitForFunction(() => document.querySelector('select.matrix-select:open'));
  const geometry = await field.evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished));
    const menu = getComputedStyle(el, '::picker(select)');
    const selected = el.selectedOptions[0];
    const rect = selected.getBoundingClientRect();
    return {
      appearance: menu.appearance,
      radius: menu.borderRadius,
      mark: getComputedStyle(selected, '::checkmark').borderRightWidth,
      inside:
        rect.width > 0 &&
        rect.height >= 36 &&
        rect.left >= 0 &&
        rect.right <= innerWidth &&
        rect.top >= 0 &&
        rect.bottom <= innerHeight,
    };
  });
  assert.deepEqual(
    geometry,
    { appearance: 'base-select', radius: '12px', mark: '2px', inside: true },
    label,
  );
  if (process.env.MATRIX_UI_OUTPUT) {
    mkdirSync(process.env.MATRIX_UI_OUTPUT, { recursive: true });
    const { width } = page.viewportSize();
    await page.screenshot({
      path: join(process.env.MATRIX_UI_OUTPUT, label + '-' + width + '.png'),
      animations: 'disabled',
      mask: [page.locator('input[type=password]:not(:placeholder-shown)')],
    });
  }
  await page.keyboard.press('Escape');
  assert.equal(await field.inputValue(), value);
  assert.ok(await field.evaluate((el) => el === document.activeElement && !el.matches(':open')));
}
export const workspaceLink = (page, name) =>
  page
    .getByRole('navigation', { name: '工作区', exact: true })
    .getByRole('link', { name, exact: true });

export async function navigate(page, name, path) {
  const link = workspaceLink(page, name);
  if (!(await link.isVisible())) await button(page, '打开导航').click();
  assert.equal(await link.getAttribute('href'), '/' + path);
  await link.click();
  await page.waitForURL('**/' + path);
  await page.locator('main h1').first().waitFor();
}
export async function shot(
  page,
  label,
  width,
  height = width === 960 ? 640 : width === 320 ? 780 : 900,
) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(180);
  const metrics = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    client: innerWidth,
    theme: document.body.classList.contains('dark') ? 'dark' : 'light',
    rail: document.querySelector('.vh-rail')?.getBoundingClientRect().width,
    font: getComputedStyle(document.body).fontFamily,
  }));
  if (process.env.MATRIX_UI_OUTPUT) {
    const dir = process.env.MATRIX_UI_OUTPUT;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({
      path: join(dir, label + '-' + width + '.png'),
      animations: 'disabled',
    });
  }
  console.log(
    'view',
    label,
    width,
    height,
    metrics.theme,
    'rail',
    metrics.rail,
    'overflow',
    metrics.width - metrics.client,
  );
  assert.ok(metrics.width <= metrics.client, label + ' has horizontal overflow at ' + width);
  if (metrics.rail !== undefined) {
    assert.equal(metrics.rail === 0, width < 880);
    if (width >= 880) assert.ok(metrics.rail >= 200 && metrics.rail <= 220);
    assert.match(metrics.font, /^"?InterVariable/);
  }
}
export async function shell(page) {
  await page.getByRole('navigation', { name: '工作区', exact: true }).waitFor();
  await page.locator('main h1').first().waitFor();
  const brand = page
    .locator('.vh-brand')
    .getByRole('img', { name: 'VideoHub Matrix', exact: true });
  await brand.waitFor({ state: 'visible' });
  assert.equal(await brand.getAttribute('alt'), 'VideoHub Matrix');
  assert.ok(
    await brand.evaluate(async (image) => {
      await image.decode();
      return image.naturalWidth === 204 && image.naturalHeight === 40;
    }),
  );
  assert.ok(!(await page.locator('body').evaluate((el) => el.classList.contains('dark'))));
  assert.equal(await page.getByText('Calendar', { exact: true }).count(), 0);
  assert.equal(await page.getByText('GB', { exact: true }).count(), 0);
  assert.equal(await page.locator('#left-menu').count(), 0);
  assert.equal(await page.getByRole('link', { name: /采集演练/ }).count(), 0);
  assert.equal(await page.locator('a[href*=":5397"]').count(), 0);
  for (const name of ['采集原单', '异常原单', '消费统计', '采集设置']) {
    assert.equal(await workspaceLink(page, name).count(), 1);
  }
}
async function resizeOpenDrawer(page, base) {
  const original = page.url();
  const record = await page.locator('main').elementHandle();
  await page.setViewportSize({ width: 390, height: 795 });
  await button(page, '打开导航').click();
  await button(page, '关闭导航').waitFor();
  const work = page.locator('.vh-work');
  assert.equal(await work.evaluate((el) => el.inert), true);
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.waitForFunction(() => window.innerWidth === 1366);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
      ),
  );
  const blocked = await work.evaluate((el) => el.inert);
  console.log(
    'drawer 390→1366',
    'inert',
    blocked,
    'overlay',
    await page.locator('.vh-dimmer').isVisible(),
  );
  assert.equal(blocked, false, 'desktop must not retain inert after an open drawer is resized');
  assert.equal(await page.locator('.vh-dimmer').count(), 0);
  const response = page.waitForResponse(
    (r) => r.url() === base + '/matrix/workstations' && r.request().method() === 'GET',
  );
  await button(page, '刷新列表').click();
  assert.equal((await response).status(), 200);
  const query = page.getByLabel('搜索工作站名称或编号');
  await query.fill('检查焦点');
  assert.equal(await query.inputValue(), '检查焦点');
  await query.clear();
  assert.equal(page.url(), original);
  assert.ok(await record.evaluate((node) => node.isConnected));
  await page.setViewportSize({ width: 390, height: 795 });
  assert.equal(await button(page, '打开导航').getAttribute('aria-expanded'), 'false');
  await page.setViewportSize({ width: 1440, height: 900 });
  console.log('PASS same document refresh, keyboard input and drawer closed on return to 390px');
}

export async function emptyWorkspace(login, base) {
  const page = await login('remote', 1440);
  await shell(page);
  await navigate(page, '工作站管理', 'workstations');
  await page.getByText('暂无工作站', { exact: true }).waitFor();
  assert.equal(await page.getByRole('article').count(), 0);
  for (const width of [1440, 960, 320]) await shot(page, 'empty', width);
  await navigate(page, '运营总览', 'overview');
  await page.getByText('暂无待处理事项').waitFor();
  await shot(page, 'overview-empty', 1440);
  // Mirror a single real binding in this lab's empty, isolated second organization.
  const me = await page.request.get(base + '/user/self');
  assert.equal(me.status(), 200);
  const { orgId: organizationId } = await me.json();
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const identity = {
    version: 1,
    organizationId,
    requestId: randomUUID(),
    publicKey: publicKey.export({ format: 'jwk' }).x,
  };
  async function pairing(operation, data) {
    const r = await page.request.post(base + '/api/account/v1/workstations/pairing/' + operation, {
      data: { ...identity, ...data },
    });
    assert.equal(r.status(), 200);
    return r.json();
  }
  const pending = await pairing('apply', { deviceName: '剪辑工作站 01' });
  await navigate(page, '工作站管理', 'workstations');
  await button(page, '刷新列表').click();
  await page.getByLabel('现场核对码').fill(pending.code);
  await button(page, '批准').click();
  await page.getByText('批准已完成。').waitFor();
  for (let i = 0; i < 2; i++) {
    const loginId = randomUUID();
    const { nonce } = await pairing('challenge', { loginId });
    const message = Buffer.from(
      [
        'VideoHub-Matrix/workstation/v1',
        organizationId,
        identity.requestId,
        identity.publicKey,
        loginId,
        nonce,
      ].join('\n'),
    );
    await pairing('complete', {
      loginId,
      nonce,
      signature: sign(null, message, privateKey).toString('base64url'),
    });
  }
  await button(page, '刷新列表').click();
  await page
    .getByRole('article', { name: '工作站 剪辑工作站 01', exact: true })
    .getByText('在线', { exact: true })
    .waitFor();
  await resizeOpenDrawer(page, base);
  await shot(page, 'one-station', 1440);
  await shot(page, 'one-station', 960);
  await navigate(page, '运营总览', 'overview');
  const actions = page.getByRole('region', { name: '最近操作' });
  await actions.locator('li').nth(2).waitFor();
  assert.equal(await actions.locator('li').count(), 3);
  await shot(page, 'one-overview', 1440);
  await shot(page, 'one-overview', 960);
  await button(page, '切换为深色').click();
  await shot(page, 'one-overview-dark', 1440);
  await button(page, '切换为浅色').click();
  await actions.getByRole('link', { name: '全部事件' }).click();
  await page.waitForURL('**/events');
  await button(page, '退出登录').click();
  const dialog = page.getByRole('dialog', { name: '退出登录' });
  await dialog.waitFor();
  assert.equal(await page.getByText('确认退出', { exact: true }).count(), 1);
  assert.equal(await button(dialog, '取消').evaluate((el) => document.activeElement === el), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(
    await button(page, '退出登录').evaluate((el) => document.activeElement === el),
    true,
  );
  await button(page, '退出登录').click();
  await button(dialog, '确认退出').click();
  await page.waitForURL('**/auth/login');
  await page.close();
}
