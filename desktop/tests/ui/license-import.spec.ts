import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test('unactivated Publisher account exposes a file import workflow', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.access = {
      state: 'registered',
      expiresAt: null,
      canStart: false,
      operatorExempt: false,
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await expect(page.getByLabel('LIC 授权文件', { exact: true })).toBeAttached();
  await expect(page.getByRole('button', { name: '导入并激活', exact: true })).toBeDisabled();
});

test('resource library gate follows successful License activation on the same software account', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.access = {
      state: 'registered',
      expiresAt: null,
      canStart: false,
      operatorExempt: false,
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(page.getByText('请登录并开通发布业务后查看资源库。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByLabel('LIC 授权文件', { exact: true }).setInputFiles({
    name: 'Publisher.lic',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('{"synthetic":"isolated"}'),
  });
  await page.getByRole('button', { name: '导入并激活', exact: true }).click();
  await expect(page.getByText('发布业务已开通', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(page.getByText('请登录并开通发布业务后查看资源库。', { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole('button', { name: '刷新资源', exact: true })).toBeEnabled();
});

test('activation failure preserves file and lets the same file retry with refreshed authorization', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.access = {
      state: 'registered',
      expiresAt: null,
      canStart: false,
      operatorExempt: false,
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  const picker = page.getByLabel('LIC 授权文件', { exact: true });
  await picker.setInputFiles({
    name: 'Publisher.lic',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('{"synthetic":"isolated"}'),
  });
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failLicenseImport = true;
  });
  await page.getByRole('button', { name: '导入并激活', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('授权文件无效，请重新选择。');
  await expect(page.getByText('Publisher.lic', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failLicenseImport = false;
  });
  await page.getByRole('button', { name: '导入并激活', exact: true }).click();
  await expect(page.getByText('发布业务已开通', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '更新授权', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '更新授权', exact: true }).click();
  await expect(picker).toBeAttached();
});

for (const dark of [false, true]) {
  test(`file validation and responsive authorization surface ${dark ? 'dark' : 'light'}`, async ({
    page,
  }) => {
    await page.setViewportSize(dark ? { width: 760, height: 650 } : { width: 1440, height: 1000 });
    await installBridge(page, true, (snapshot) => {
      snapshot.account.access = {
        state: 'registered',
        expiresAt: null,
        canStart: false,
        operatorExempt: false,
      };
      if (snapshot.account.account)
        snapshot.account.account.email = 'long-publisher-account-name@example.test';
    });
    await page.goto('/');
    if (dark)
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.getByRole('button', { name: '账号与授权', exact: true }).click();
    const picker = page.getByLabel('LIC 授权文件', { exact: true });
    await picker.setInputFiles({
      name: 'too-large.lic',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(16385),
    });
    await expect(page.getByRole('alert')).toHaveText('请选择不超过 16 KiB 的 LIC 文件。');
    await expect(page.getByRole('button', { name: '导入并激活', exact: true })).toBeDisabled();
    await picker.setInputFiles({
      name: 'Publisher.lic',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('{"synthetic":"isolated"}'),
    });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await picker.focus();
    await expect(picker).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: '导入并激活', exact: true })).toBeFocused();
    await expect(page.locator('.account-sheet')).toBeVisible();
    expect(
      await page.locator('.account-sheet').evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: `artifacts/license-import-20261108/account-${dark ? 'dark-narrow' : 'light'}.png`,
      fullPage: true,
    });
  });
}
