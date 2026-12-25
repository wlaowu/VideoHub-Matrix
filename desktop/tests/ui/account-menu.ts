import { expect, type Page } from '@playwright/test';

export async function requestLogout(page: Page) {
  await page.getByRole('button', { name: '账号菜单', exact: true }).click();
  const menu = page.getByRole('menu', { name: '账号操作' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: '退出登录', exact: true }).click();
}
