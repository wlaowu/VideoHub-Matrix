import assert from 'node:assert/strict';
import test from 'node:test';
import { code } from './admin-totp.mjs';
import { login, openFrontend, password } from './web-support.mjs';

test('admin binds an authenticator, logs in with recovery, and disables it with a distinct code', async (t) => {
  const { page, origin } = await openFrontend(t);
  page.setDefaultTimeout(20000);
  const path = '/admin/operations';
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const dialog = page.getByRole('dialog');
  await login(page, path);
  const denied = await page.request.post('/admin-api/security', {
    headers: { origin },
    data: { action: 'setup', password },
  });
  assert.equal(denied.status(), 403);
  await button('启用两步验证').click();
  await field('当前密码').fill(password);
  await button('获取设置密钥').click();
  const key = await dialog.locator('code').innerText();
  assert.ok(/^[A-Z2-7]{32}$/.test(key));
  await field('6 位动态码').fill(code(key));
  await button('确认启用').click();
  await button('我已保存恢复码').waitFor();
  const codes = await dialog.locator('code').allTextContents();
  assert.equal(new Set(codes).size, 8);
  await button('我已保存恢复码').click();
  await button('禁用两步验证').waitFor();
  const state = await (await page.request.get('/admin-api/security')).json();
  assert.equal(state.remaining, 8);
  assert.ok(state.events.some((e) => e.action === 'security' && e.result === 'success'));
  for (const value of [password, key, ...codes]) assert.ok(!JSON.stringify(state).includes(value));
  await page.context().clearCookies();
  await page.reload();
  await page.waitForURL('**/admin/login');
  await field('密码').fill(password);
  await button('登录').click();
  await page.waitForFunction(() => document.activeElement?.name === 'second_factor');
  const wrong = await page.request.post('/admin-api/auth/login', {
    headers: { origin },
    data: { password, second_factor: 'invalid' },
  });
  assert.equal(wrong.status(), 401);
  await field('动态码或恢复码').fill(codes[0]);
  await page.keyboard.press('Enter');
  await page.waitForURL('**/admin/operations');
  await page.getByText(/剩余 7 个恢复码/).waitFor();
  await page
    .getByRole('table', { name: '管理操作日志' })
    .getByText('管理两步验证', { exact: true })
    .first()
    .waitFor();
  await page
    .getByRole('table', { name: '管理操作日志' })
    .getByText('登录两步验证', { exact: true })
    .waitFor();
  await button('禁用两步验证').click();
  await field('当前密码').fill(password);
  await field('动态码或恢复码').fill(codes[0]);
  await button('禁用两步验证', dialog).click();
  await dialog.getByText(/验证失败/).waitFor();
  await field('动态码或恢复码').fill(codes[1]);
  await button('禁用两步验证', dialog).click();
  await button('启用两步验证').waitFor();
  assert.equal((await (await page.request.get('/admin-api/security')).json()).enabled, false);
});

test('login keeps the landscape behind the form, respects motion preferences and handles errors on a phone', async (t) => {
  const { page } = await openFrontend(t);
  page.setDefaultTimeout(20000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await page.setViewportSize({ width: 1919, height: 946 });
  const session = Promise.withResolvers();
  await page.route('**/admin-api/auth/session', session.resolve, { times: 1 });
  await page.goto('/admin/login', { waitUntil: 'domcontentloaded' });
  await page.getByText('正在验证管理会话').waitFor();
  // Headless Chromium can hide native scrollbars, so also check the gutter policy.
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter),
    'auto',
  );
  assert.deepEqual(await page.locator('.story-session-loading').boundingBox(), {
    x: 0,
    y: 0,
    width: 1919,
    height: 946,
  });
  await (await session.promise).continue();
  await button('播放背景动画').waitFor();
  const background = page.locator('.vb-atrium-backdrop img');
  const loaded = async (theme) => {
    await page.waitForFunction((theme) => {
      const img = document.querySelector('.vb-atrium-backdrop img');
      return (
        img?.complete &&
        img.naturalWidth > 0 &&
        img.currentSrc.endsWith('login-lake-' + theme + '.webp')
      );
    }, theme);
    // The old artwork included four high-contrast bird silhouettes, even with
    // the animation layer hidden. Both posters should have clear sky here.
    const contrasts = await background.evaluate((img) => {
      const ctx = document.createElement('canvas').getContext('2d');
      return [
        [1315, 274],
        [1351, 259],
        [1390, 242],
        [1424, 220],
      ].map(([x, y]) => {
        ctx.drawImage(img, x - 14, y - 8, 28, 16, 0, 0, 28, 16);
        const green = ctx.getImageData(0, 0, 28, 16).data.filter((_, i) => i % 4 === 1);
        return Math.max(...green) - Math.min(...green);
      });
    });
    assert.ok(
      contrasts.every((value) => value < 48),
      theme + ' still has static birds',
    );
  };
  await loaded('dawn');
  const flock = page.locator('.vb-flight');
  const ridge = page.locator('.vb-ridge-flight path');
  const poses = () =>
    ridge.evaluateAll((paths) =>
      paths.map((path) => ({
        position: path.getAttribute('transform'),
        wings: path.getAttribute('d'),
      })),
    );
  const stationary = await poses();
  assert.equal(stationary.length, 4);
  const flightState = () => flock.evaluate((el) => getComputedStyle(el).animationPlayState);
  assert.equal(await flightState(), 'paused');
  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
    [320, 520],
  ]) {
    await page.setViewportSize({ width, height });
    assert.deepEqual(await background.boundingBox(), { x: 0, y: 0, width, height });
    const box = await page.locator('[aria-labelledby="admin-login-title"]').boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - width / 2) < 1);
    assert.ok(box.x > 0 && box.y > 0 && box.y + box.height <= height);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const birds = await ridge.evaluateAll((paths) =>
      paths.map((el) => el.getBoundingClientRect().x),
    );
    assert.ok(birds.every((x) => x > width * 0.5 && x < width));
  }
  assert.deepEqual(await poses(), stationary);
  await button('播放背景动画').click();
  const field = page.getByLabel('密码', { exact: true });
  await page.getByLabel('账号', { exact: true }).fill('admin');
  await field.focus();
  assert.equal(await flightState(), 'running');
  const start = await flock.evaluate((el) => el.getBoundingClientRect().x);
  await page.waitForFunction(
    (x) => Math.abs(document.querySelector('.vb-flight').getBoundingClientRect().x - x) > 5,
    start,
  );
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  await page.waitForFunction(
    (previous) =>
      Array.from(document.querySelectorAll('.vb-ridge-flight path')).every(
        (el, i) =>
          el.getAttribute('transform') !== previous[i].position &&
          el.getAttribute('d') !== previous[i].wings,
      ),
    stationary,
  );
  const group = page.locator('.vb-glass-group');
  assert.ok(
    await group.evaluate((el) => {
      const style = getComputedStyle(el);
      return style.borderWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)';
    }),
  );
  await button('暂停背景动画').click();
  assert.equal(await flightState(), 'paused');
  const frozen = await poses();
  await button('切换主题').click();
  await loaded('night');
  assert.deepEqual(await poses(), frozen);
  await button('播放背景动画').waitFor();
  await field.fill('wrong password');
  await field.press('Enter');
  await page.getByText('密码不正确。', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), '');
  await page.waitForFunction(() => document.activeElement?.id === 'admin-password-input');
  assert.ok(await button('登录').isEnabled());
});
