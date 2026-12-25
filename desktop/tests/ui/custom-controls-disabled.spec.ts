import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const theme of ['light', 'dark'] as const) {
  test(`disabled switches keep their semantic input invisible and busy date clearing stays locked (${theme})`, async ({
    page,
  }, info) => {
    await installBridge(page);
    await page.goto('/__ui');
    if (theme === 'dark') await page.getByRole('button', { name: '切换深色预览' }).click();
    const toggle = page.getByRole('switch', { name: '不可用开关', exact: true });
    await expect(toggle).toBeDisabled();
    await expect(toggle).toBeChecked();
    await expect(toggle).toHaveCSS('opacity', '0');
    await toggle
      .locator('..')
      .screenshot({ path: info.outputPath(`disabled-switch-${theme}.png`) });
    await page.getByRole('button', { name: '打开确认示例', exact: true }).click();
    const modal = page.locator('dialog[open]');
    const clear = modal.getByRole('button', { name: '清除弹窗日期', exact: true });
    await expect(clear).toBeEnabled();
    await modal.getByRole('button', { name: '确认示例', exact: true }).click();
    await expect(clear).toBeDisabled();
    await expect(
      modal.getByRole('button', { name: '打开弹窗日期日历', exact: true }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('alert')).toContainText('示例保存失败');
    await expect(clear).toBeEnabled();
    await modal.getByRole('button', { name: '打开弹窗日期日历', exact: true }).click();
    await expect(modal.getByRole('gridcell', { selected: true })).toContainText('29');
  });
}
