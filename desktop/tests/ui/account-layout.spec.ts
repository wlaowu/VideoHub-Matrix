import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const theme of ['light', 'dark'] as const) {
  test(`account overview ${theme} keeps identity authorization and session readable`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.account.account = {
        id: 'synthetic-owner',
        email: 'publisher-with-an-extra-long-software-account-name@example.test',
      };
      snapshot.account.legacy_available = false;
      if (snapshot.account.access) snapshot.account.access.expiresAt = '2099-01-02T00:00:00Z';
    });
    await page.goto('/');
    await page.getByRole('button', { name: '账号与授权', exact: true }).click();
    for (const width of [2560, 1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(
        page.getByRole('main').getByRole('region', { name: '当前软件账号', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('region', { name: '当前登录', exact: true })).toBeVisible();
      await expect(page.getByText('发布业务已开通', { exact: true })).toBeVisible();
      expect(
        await page
          .locator('main')
          .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`account-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    expect(
      await page
        .locator('main')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath(`account-${theme}-125.png`) });
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.some(
          (call) => call.command === 'platform_configure' || call.command === 'connect_google',
        ),
      ),
    ).toBe(false);
  });
}

test('account unknown offline suspended and exempt states stay distinct and refresh failure remains visible', async ({
  page,
}, info) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_ready = false;
    snapshot.settings = null;
    snapshot.account.online = false;
    snapshot.account.access = null;
    snapshot.account.expires_at = null;
    snapshot.account.legacy_available = false;
  });
  await page.goto('/');
  await expect(page.getByText('授权状态未知', { exact: true })).toBeVisible();
  await expect(page.getByText('账号服务当前离线', { exact: true })).toBeVisible();
  await expect(page.getByText('未提供到期时间', { exact: true })).toHaveCount(2);
  await expect(page.locator('.account-authorization')).toHaveAttribute('data-tone', 'unknown');
  await page.evaluate(() => {
    if (window.__publisherTest)
      window.__publisherTest.snapshot.account.access = {
        state: 'suspended',
        canStart: false,
        operatorExempt: false,
        expiresAt: null,
      };
  });
  await expect(page.getByText('授权已暂停', { exact: true })).toBeVisible({ timeout: 6000 });
  await expect(page.locator('.account-authorization')).toHaveAttribute('data-tone', 'warning');
  await page.evaluate(() => {
    if (window.__publisherTest)
      window.__publisherTest.snapshot.account.access = {
        state: 'registered',
        canStart: false,
        operatorExempt: true,
        expiresAt: null,
      };
  });
  await expect(page.getByRole('main').getByText('管理员授权', { exact: true })).toBeVisible({
    timeout: 6000,
  });
  await expect(page.getByText('不受业务期限限制', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args?: unknown): Promise<unknown> => {
      if (command === 'platform_refresh') {
        window.__publisherTest?.calls.push({ command, args });
        await new Promise((resolve) => setTimeout(resolve, 600));
        throw { code: 'operation_failed', message: '账号状态暂时无法刷新，请重试。' };
      }
      const result: unknown = Reflect.apply(invoke, bridge, [command, args]);
      return result;
    });
  });
  const refresh = page.getByRole('button', { name: '刷新账号状态', exact: true });
  await refresh.click();
  await expect(refresh).toBeDisabled();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(refresh).toBeEnabled();
  await expect(page.getByRole('main').getByText('管理员授权', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('account-refresh-failure.png') });
});
