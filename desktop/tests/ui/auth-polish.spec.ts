import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';

declare global {
  interface Window {
    __authPolishRelease?: () => void;
  }
}

async function holdCommand(page: Page, target: string, succeeds = false) {
  await page.addInitScript(
    ({ target, succeeds }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw new Error('Missing test bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw new Error('Missing test invoke');
      const gate = new Promise<void>((resolve) => {
        window.__authPolishRelease = resolve;
      });
      Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
        if (command === target) {
          await gate;
          if (succeeds) {
            window.__publisherTest?.calls.push({ command, args });
            return {};
          }
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      });
    },
    { target, succeeds },
  );
}

for (const theme of ['light', 'dark'] as const) {
  test(`authentication ${theme} has one calm startup surface and no fake form`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, false);
    await holdCommand(page, 'publisher_snapshot');
    await page.setViewportSize({ width: 600, height: 540 });
    await page.goto('/');
    const loading = page.locator('.auth-loading');
    await expect(loading.getByRole('status')).toHaveText('正在读取本机登录信息…');
    await expect(loading.getByRole('heading', { level: 1 })).toHaveText('正在准备登录');
    await expect(loading.getByRole('heading', { level: 1 })).toHaveClass('sr-only');
    await expect(loading.getByRole('heading', { level: 1 })).toHaveCSS('font-weight', '500');
    await expect(loading.getByRole('status')).toHaveCSS('font-weight', '400');
    await expect(loading.getByRole('status')).toHaveCSS('font-size', '13px');
    await page.screenshot({ path: info.outputPath(`startup-${theme}.png`) });
    const loadingFrame = await loading.boundingBox();
    if (!loadingFrame) throw new Error('Startup status must be laid out');
    await expect(loading).toHaveCSS('border-top-width', '0px');
    const brand = loading.locator('.auth-loading-brand');
    const emblem = brand.locator('.brand-mark');
    await expect(emblem).toHaveCSS('width', '96px');
    await expect(emblem.locator('img')).toHaveCSS('width', '96px');
    await expect(brand).toHaveAttribute('data-loading', 'true');
    await expect(brand.locator('.brand-label strong')).toHaveText('VideoHub');
    const wordmark = await brand.locator('.brand-wordmark-svg').boundingBox();
    if (!wordmark) throw Error('Missing startup wordmark');
    // A visible copy of the accessible label pushes the SVG to the left of the emblem.
    expect(Math.abs(wordmark.x + wordmark.width / 2 - 300)).toBeLessThan(1);
    await expect(brand.locator('.brand-label small')).toHaveCount(0);
    await expect(loading.locator('.auth-loading-status p')).toHaveCount(1);
    await expect(loading.locator('.auth-session-identity')).toContainText('当前设备');
    await expect(loading.locator('.auth-loading-footer')).toHaveCSS('border-top-width', '1px');
    const emblemFrame = await emblem.boundingBox();
    if (!emblemFrame) throw new Error('The large startup brand must be laid out');
    expect(emblemFrame.x + emblemFrame.width / 2).toBe(300);
    const statusFrame = await loading.locator('.auth-loading-status').boundingBox();
    if (!statusFrame) throw new Error('The startup status must be laid out');
    expect(statusFrame.y).toBeGreaterThan(emblemFrame.y + emblemFrame.height);
    for (const [width, height] of [
      [480, 432],
      [760, 560],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(loading).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath(`startup-${theme}-${width}.png`) });
    }
    await expect(page.locator('.auth-form-skeleton')).toHaveCount(0);
    await expect(loading.locator('input, button, [role="progressbar"]')).toHaveCount(0);
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    await page.evaluate(() => window.__authPolishRelease?.());
    await expect(page.getByLabel('邮箱', { exact: true })).toBeVisible();
  });

  test(`startup failure ${theme} keeps the message and retry aligned`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, false);
    await page.addInitScript(() => {
      if (window.__publisherTest) window.__publisherTest.failSnapshot = true;
    });
    await page.setViewportSize({ width: 480, height: 432 });
    await page.goto('/');
    const message = page.locator('.auth-loading').getByRole('alert');
    const retry = page.getByRole('button', { name: '重试读取', exact: true });
    await expect(message).toBeVisible();
    await page.screenshot({ path: info.outputPath(`startup-failure-${theme}.png`) });
    await expect(message).toHaveCSS('border-top-width', '0px');
    await expect(message).toHaveCSS('padding-left', '0px');
    const messageFrame = await message.boundingBox();
    const retryFrame = await retry.boundingBox();
    const identityFrame = await page.locator('.auth-session-identity').boundingBox();
    if (!messageFrame || !retryFrame || !identityFrame)
      throw new Error('Startup recovery must be laid out');
    expect(retryFrame.y + retryFrame.height / 2).toBe(identityFrame.y + identityFrame.height / 2);
    await expect(page.locator('.auth-loading-brand .brand-mark')).toHaveCSS('width', '96px');
    await expect(page.locator('.auth-loading-brand')).toHaveAttribute('data-loading', 'false');
    await retry.focus();
    await expect(retry).toBeFocused();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await retry.evaluate((button) => {
      button.addEventListener(
        'click',
        () => {
          window.__publisherTest!.failSnapshot = false;
        },
        { once: true },
      );
    });
    await retry.press('Enter');
    await expect(page.getByLabel('邮箱', { exact: true })).toBeVisible();
  });

  test(`authentication ${theme} keeps login register and reset controls aligned in short windows`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, false);
    await page.goto('/');
    await expect(page.locator('.auth-brand-emblem .brand-loading-mark')).toHaveCSS('width', '64px');
    await expect(page.locator('.auth-brand-emblem .brand-loading-mark')).toHaveAttribute(
      'data-active',
      'false',
    );
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const tile of await page.locator('.auth-brand-emblem .brand-loading-tile').all()) {
      await expect(tile).toHaveCSS('animation-name', 'none');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [width, height] of [
      [600, 540],
      [760, 560],
      [608, 448],
      [1280, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await page.getByLabel('邮箱', { exact: true }).fill('long-workspace-account@example.test');
      await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
      await page.getByRole('button', { name: '登录', exact: true }).scrollIntoViewIfNeeded();
      const email = await page.getByLabel('邮箱', { exact: true }).boundingBox();
      const submit = await page.getByRole('button', { name: '登录', exact: true }).boundingBox();
      expect(email).not.toBeNull();
      expect(submit).not.toBeNull();
      if (email && submit) {
        expect(Math.abs(email.x - submit.x)).toBeLessThan(1);
        expect(Math.abs(email.width - submit.width)).toBeLessThan(1);
        expect(submit.height).toBe(48);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath(`login-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 600, height: 660 });
    await page.getByRole('button', { name: '创建账号', exact: true }).click();
    await expect(page.getByRole('heading', { name: '创建账号', exact: true })).toBeFocused();
    await expect(page.getByLabel('邮箱验证码')).toHaveAttribute('autocomplete', 'one-time-code');
    await page.screenshot({ path: info.outputPath(`register-${theme}.png`) });
    await page.getByRole('button', { name: '返回登录', exact: true }).click();
    await page.getByRole('button', { name: '忘记密码？', exact: true }).click();
    await expect(page.getByLabel('新密码')).toHaveAttribute('autocomplete', 'new-password');
    await page.screenshot({ path: info.outputPath(`reset-${theme}.png`) });
    // A 600×660 window at 125% has a 480×528 effective CSS viewport.
    await page.setViewportSize({ width: 480, height: 528 });
    const back = page.getByRole('button', { name: '返回登录', exact: true });
    await back.focus();
    await expect(back).toBeFocused();
    await expect(back).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath(`reset-${theme}-125.png`) });
    expect(errors).toEqual([]);
  });
}

for (const [mode, command, button, pending] of [
  ['login', 'platform_login', '登录', '正在登录…'],
  ['register', 'platform_register', '注册账号', '正在创建账号…'],
  ['reset', 'platform_reset', '重设密码', '正在重设密码…'],
] as const) {
  test(`${mode} announces its actual pending action and keeps the form stable`, async ({
    page,
  }, info) => {
    await installBridge(page, false);
    await holdCommand(page, command, mode !== 'login');
    await page.setViewportSize({ width: 600, height: mode === 'login' ? 540 : 660 });
    await page.goto('/');
    if (mode !== 'login')
      await page
        .getByRole('button', {
          name: mode === 'register' ? '创建账号' : '忘记密码？',
          exact: true,
        })
        .click();
    await page.getByLabel('邮箱', { exact: true }).fill('person@example.test');
    await page
      .getByLabel(mode === 'reset' ? '新密码' : '密码', { exact: true })
      .fill('synthetic-password');
    if (mode !== 'login') await page.getByLabel('邮箱验证码').fill('123456');
    const before = await page.getByRole('button', { name: button, exact: true }).boundingBox();
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('button', { name: pending, exact: true })).toBeDisabled();
    await expect(page.locator('.auth-feedback-slot').getByRole('status')).toBeVisible();
    await expect(page.locator('.auth-form')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue('person@example.test');
    expect(await page.getByRole('button', { name: pending, exact: true }).boundingBox()).toEqual(
      before,
    );
    await page.screenshot({ path: info.outputPath(`${mode}-pending.png`) });
    await page.locator('.auth-form').dispatchEvent('submit');
    await page.evaluate(() => window.__authPolishRelease?.());
    if (mode === 'login') await expect(page.getByRole('alert')).toHaveText('邮箱或密码不正确。');
    else await expect(page.getByRole('heading', { name: '登录 VideoHub' })).toBeVisible();
    expect(
      await page.evaluate(
        (target) => window.__publisherTest?.calls.filter((call) => call.command === target).length,
        command,
      ),
    ).toBe(1);
  });
}

test('verification keeps the submit label distinct and returns accessible success feedback', async ({
  page,
}, info) => {
  await installBridge(page, false);
  await holdCommand(page, 'platform_verification', true);
  await page.setViewportSize({ width: 600, height: 660 });
  await page.goto('/');
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await page.getByLabel('邮箱', { exact: true }).fill('person@example.test');
  await page.getByRole('button', { name: '发送验证码', exact: true }).click();
  await expect(page.getByRole('button', { name: '正在发送…', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '注册账号', exact: true })).toBeDisabled();
  await expect(page.locator('.auth-feedback-slot').getByRole('status')).toHaveText(
    '正在发送邮箱验证码…',
  );
  await page.screenshot({ path: info.outputPath('verification-pending.png') });
  await page.evaluate(() => window.__authPolishRelease?.());
  await expect(page.getByRole('status')).toHaveText('验证码已发送，请查看邮箱。');
  await expect(page.getByRole('button', { name: '发送验证码', exact: true })).toBeEnabled();
});

for (const theme of ['light', 'dark'] as const) {
  test(`saved session ${theme} stays separate and clearing opens the login form`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, false, (snapshot) => {
      snapshot.account.has_saved_session = true;
    });
    await page.addInitScript(() => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw new Error('Missing test bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw new Error('Missing test invoke');
      let refreshes = 0;
      Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
        if (command === 'platform_refresh') {
          refreshes++;
          // Initial automatic recovery has expired. Only the explicit retry waits.
          if (refreshes > 1)
            await new Promise<void>((resolve) => {
              window.__authPolishRelease = resolve;
            });
          throw { code: 'LOGIN_INVALID', message: '邮箱或密码不正确。' };
        }
        if (command === 'platform_logout') {
          await new Promise<void>((resolve) => {
            window.__authPolishRelease = resolve;
          });
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      });
    });
    await page.setViewportSize({ width: 600, height: 540 });
    await page.goto('/');
    const recovery = page.getByRole('region', { name: '本机登录', exact: true });
    await expect(recovery).toBeVisible();
    await expect(page.locator('.auth-form,input')).toHaveCount(0);
    await page.clock.install();
    await page.clock.fastForward(6000);
    await expect(recovery.getByRole('alert')).toHaveText('邮箱或密码不正确。');
    for (const [width, height] of [
      [600, 540],
      [480, 432],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(
        recovery.getByRole('button', { name: '恢复本机登录', exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        recovery.getByRole('button', { name: '清除本机登录', exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath(`saved-session-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 600, height: 540 });
    await page.getByRole('button', { name: '恢复本机登录', exact: true }).click();
    await expect(page.getByRole('button', { name: '正在恢复…', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '清除本机登录', exact: true })).toBeDisabled();
    await expect(recovery.getByRole('status')).toHaveText('正在恢复本机登录…');
    await page.screenshot({ path: info.outputPath('session-recovery.png') });
    await page.evaluate(() => window.__authPolishRelease?.());
    await expect(page.getByRole('button', { name: '恢复本机登录', exact: true })).toBeEnabled();
    await expect(page.getByRole('alert')).toHaveText('邮箱或密码不正确。');
    await expect(page.locator('.auth-form,input')).toHaveCount(0);
    await page.getByRole('button', { name: '清除本机登录', exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: '正在清除…', exact: true })).toBeDisabled();
    await expect(recovery.getByRole('status')).toHaveText('正在清除本机登录…');
    await page.evaluate(() => window.__authPolishRelease?.());
    await expect(page.getByRole('heading', { name: '继续本机登录' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled();
    await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('邮箱', { exact: true })).toBeFocused();
    await expect(page.locator('.auth-session-recovery')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`saved-cleared-${theme}.png`) });
  });
}

for (const failure of ['command', 'readback'] as const) {
  test(`saved login ${failure} failure retains recovery until a confirmed clear`, async ({
    page,
  }) => {
    await installBridge(page, false, (snapshot) => {
      snapshot.account.has_saved_session = true;
    });
    await page.addInitScript(
      ({ failure }) => {
        const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
        if (!bridge || typeof bridge !== 'object') throw new Error('Missing test bridge');
        const invoke: unknown = Reflect.get(bridge, 'invoke');
        if (typeof invoke !== 'function') throw new Error('Missing test invoke');
        let firstClear = true;
        Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
          if (command === 'platform_refresh')
            throw { code: 'LOGIN_INVALID', message: '邮箱或密码不正确。' };
          if (command === 'platform_logout') {
            if (!firstClear) {
              window.__publisherTest!.failSnapshot = false;
              return Reflect.apply(invoke, bridge, [command, args]);
            }
            firstClear = false;
            if (failure === 'command') {
              window.__publisherTest?.calls.push({ command, args });
              throw { code: 'operation_failed', message: '本机登录暂时无法清除，请重试。' };
            }
            const result: unknown = await Reflect.apply(invoke, bridge, [command, args]);
            if (window.__publisherTest) window.__publisherTest.failSnapshot = true;
            return result;
          }
          return Reflect.apply(invoke, bridge, [command, args]);
        });
      },
      { failure },
    );
    await page.goto('/');
    const recovery = page.getByRole('region', { name: '本机登录', exact: true });
    await expect(recovery).toBeVisible();
    await page.clock.install();
    await recovery.getByRole('button', { name: '清除本机登录', exact: true }).click();
    await expect(recovery.getByRole('button', { name: '清除本机登录', exact: true })).toBeEnabled();
    await expect(recovery.getByRole('alert')).toBeVisible();
    if (failure === 'readback') await expect(recovery.getByRole('alert')).toContainText('状态读取');
    await expect(page.locator('.auth-form,input')).toHaveCount(0);
    await page.clock.fastForward(6000);
    await expect(recovery.getByRole('alert')).toBeVisible();
    await recovery.getByRole('button', { name: '清除本机登录', exact: true }).press('Enter');
    await expect(page.getByLabel('邮箱', { exact: true })).toBeFocused();
    await expect(recovery).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          window.__publisherTest?.calls.filter((call) => call.command === 'platform_logout').length,
      ),
    ).toBe(2);
  });
}

test('saved login restores successfully through the existing snapshot flow', async ({ page }) => {
  await installBridge(page, false, (snapshot) => {
    snapshot.account.has_saved_session = true;
  });
  await page.addInitScript(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing test bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing test invoke');
    let refreshes = 0;
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command !== 'platform_refresh') return Reflect.apply(invoke, bridge, [command, args]);
      refreshes++;
      if (refreshes === 1) throw { code: 'LOGIN_INVALID', message: '邮箱或密码不正确。' };
      const testState = window.__publisherTest;
      if (!testState) throw new Error('Missing test state');
      testState.calls.push({ command, args });
      Object.assign(testState.snapshot.account, {
        logged_in: true,
        online: true,
        profile_key: 'restored-profile',
        account: { id: 'restored-owner', email: 'restored@example.test' },
      });
      return testState.snapshot.account;
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '恢复本机登录', exact: true }).click();
  await expect(page.locator('.auth-page')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
});

test('startup loading respects reduced motion and pauses while the page is hidden', async ({
  page,
}) => {
  await installBridge(page, false);
  await holdCommand(page, 'publisher_snapshot');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const loading = page.locator('.auth-loading');
  const tiles = loading.locator('.brand-loading-tile');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.first()).toHaveCSS('animation-name', 'brand-tile-pulse');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(loading).toHaveAttribute('data-visible', 'false');
  await expect(tiles.first()).toHaveCSS('animation-play-state', 'paused');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(tiles.first()).toHaveCSS('animation-play-state', 'running');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const tile of await tiles.all()) await expect(tile).toHaveCSS('animation-name', 'none');
});

test('long startup errors keep retry reachable in an effective 150 percent viewport', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 400, height: 360 });
  await installBridge(page, false);
  await page.addInitScript(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing test bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing test invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command === 'publisher_snapshot')
        throw {
          code: 'operation_failed',
          message: '账号信息暂时无法读取，请检查网络连接后重试。'.repeat(5),
        };
      return Reflect.apply(invoke, bridge, [command, args]);
    });
  });
  await page.goto('/');
  const alert = page.locator('.auth-loading').getByRole('alert');
  await expect(alert).toBeVisible();
  const retry = page.getByRole('button', { name: '重试读取', exact: true });
  await retry.focus();
  await expect(retry).toBeFocused();
  await expect(retry).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page
      .locator('.auth-scroll-area')
      .evaluate((element) => getComputedStyle(element).scrollbarWidth),
  ).toBe('none');
  await page.screenshot({ path: info.outputPath('startup-long-error-effective-150.png') });
});
