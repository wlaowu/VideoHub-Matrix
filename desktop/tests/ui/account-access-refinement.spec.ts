import { expect, test } from '@playwright/test';
import { installBridge } from './bridge';
import type { UpdateStatus } from '../../contracts/updates';

const updateStatus: UpdateStatus = {
  phase: 'idle',
  admission: 'license_required',
  error_code: null,
  last_attempted: null,
  current_version: '0.1.11',
  target_version: null,
  notes: '',
  downloaded: 0,
  total: null,
  bytes_per_second: null,
  remaining_seconds: null,
  message: '请先验证发布授权。',
  last_checked: null,
};

for (const theme of ['light', 'dark'] as const) {
  test(`activation fits the admission window ${theme}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 600, height: 660 });
    await installBridge(
      page,
      true,
      (snapshot) => {
        snapshot.account.online = true;
        snapshot.account.account = { id: 'synthetic-owner', email: 'publisher@example.test' };
        snapshot.account.access = {
          state: 'registered',
          canStart: false,
          operatorExempt: false,
          expiresAt: null,
        };
        snapshot.account.message = '';
      },
      { softwareUpdate: updateStatus },
    );
    await page.goto('/');
    const account = page.locator('.account-page.is-standalone');
    await expect(account.getByRole('heading', { name: '账号与授权' })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`account-${theme}-600.png`) });
    await expect(page.getByLabel('LIC 授权文件', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: '导入并激活' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: '退出应用' })).toBeInViewport({ ratio: 1 });
    await expect(account.locator('.account-session-details')).not.toHaveAttribute('open');
    await expect(account.locator('summary')).toBeInViewport({ ratio: 1 });

    const session = account.locator('summary');
    await session.focus();
    await page.keyboard.press('Enter');
    await expect(account.locator('.account-session-details')).toHaveAttribute('open', '');
    await expect(account.getByText('登录有效期', { exact: true })).toBeVisible();
    await page.keyboard.press('Enter');

    const picker = page.getByLabel('LIC 授权文件', { exact: true });
    await picker.setInputFiles({
      name: 'Publisher.lic',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('{"synthetic":"ui-only"}'),
    });
    await page.evaluate(() => {
      if (window.__publisherTest) window.__publisherTest.failLicenseImport = true;
    });
    await page.getByRole('button', { name: '导入并激活' }).click();
    await expect(page.getByRole('alert')).toHaveText('授权文件无效，请重新选择。');
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(account.getByText('Publisher.lic', { exact: true })).toBeVisible();
    for (const viewport of [
      { width: 480, height: 520 },
      { width: 480, height: 528 },
      { width: 1280, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await page.getByRole('button', { name: '导入并激活' }).focus();
      await expect(page.getByRole('button', { name: '导入并激活' })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: '退出应用' })).toBeInViewport({ ratio: 1 });
      expect(
        await page
          .locator('.software-update-access')
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(`account-${theme}-${viewport.width}-${viewport.height}.png`),
      });
    }
    expect(errors).toEqual([]);
  });
}
