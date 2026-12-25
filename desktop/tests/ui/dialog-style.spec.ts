import { requestLogout } from './account-menu';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { policyChannel } from './channel-policy-fixture';

async function expectFrame(page: Page, width: number, actionCount = 2) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.dialog-icon')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeVisible();
  await expect(dialog).toHaveCSS('width', `${width}px`);
  await expect(dialog).toHaveCSS('padding', '24px');
  await expect(dialog).toHaveCSS('border-radius', '14px');
  await expect(dialog).toHaveCSS('font-size', '14px');
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveCSS('font-size', '20px');
  const actions = dialog.locator('.dialog-actions > button');
  await expect(actions).toHaveCount(actionCount);
  await expect(actions.first()).toHaveText('取消');
  for (const button of await actions.all()) await expect(button).toHaveCSS('min-height', '40px');
  return dialog;
}

for (const scheme of ['light', 'dark'] as const) {
  test(`all modal families share the reference frame ${scheme} and retain safe actions`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 900 });
    await installBridge(page, true, (snapshot) => {
      if (!snapshot.settings) throw Error('Missing settings');
      const settings = snapshot.settings;
      settings.channels = [policyChannel];
      settings.google_accounts = [
        {
          id: policyChannel.account_id,
          label: policyChannel.account_label,
          channels: [policyChannel],
          state: 'connected',
          updated_at: 1,
        },
      ];
      settings.selected_google_account = policyChannel.account_id;
      settings.selected_channel = policyChannel.id;
    });
    await page.goto('/');
    await requestLogout(page);
    let dialog = await expectFrame(page, 460);
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
    await page.screenshot({ path: info.outputPath(`logout-${scheme}.png`) });
    await dialog.getByRole('button', { name: '关闭弹窗', exact: true }).click();
    await expect(page.getByRole('button', { name: '账号菜单', exact: true })).toBeFocused();

    await requestLogout(page);
    dialog = await expectFrame(page, 460);
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: '退出登录', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '账号菜单', exact: true })).toBeFocused();

    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    const menu = page.getByRole('button', { name: /^管理账号：/ });
    await menu.click();
    await page.getByRole('button', { name: '修改账号备注', exact: true }).click();
    dialog = await expectFrame(page, 460);
    await expect(dialog.getByLabel('账号备注（1 至 60 个字）')).toBeFocused();
    await page.screenshot({ path: info.outputPath(`rename-${scheme}.png`) });
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();

    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    const field = page.getByLabel('服务代理', { exact: true });
    await field.fill('http://127.0.0.1:7890');
    await page.getByRole('button', { name: '服务连接', exact: true }).click();
    dialog = await expectFrame(page, 460, 3);
    await expect(dialog.getByRole('button', { name: '保存并继续', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`unsaved-${scheme}.png`) });
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(field).toHaveValue('http://127.0.0.1:7890');
    await page.getByRole('button', { name: '服务连接', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '放弃修改', exact: true }).click();
    await page.getByRole('button', { name: '粘贴管理台配置并连接' }).click();
    dialog = await expectFrame(page, 560);
    await page.screenshot({ path: info.outputPath(`configuration-${scheme}.png`) });
    await page.setViewportSize({ width: 608, height: 448 });
    await expect(dialog.getByRole('textbox')).toBeVisible();
    const bounds = await dialog.boundingBox();
    if (!bounds) throw new Error('The modal must have a visible frame');
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(608);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(448);
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(
      await dialog
        .locator('.dialog-content')
        .evaluate((node) => node.scrollHeight > node.clientHeight),
    ).toBe(true);
    await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`configuration-${scheme}-compact.png`) });
    await dialog.getByRole('button', { name: '关闭弹窗', exact: true }).click();
    expect(
      await page.evaluate(
        () =>
          window.__publisherTest?.calls.filter((call) =>
            ['claim_legacy', 'claim_legacy_folder', 'generate_branding', 'add_link'].includes(
              call.command,
            ),
          ).length,
      ),
    ).toBe(0);
    expect(errors).toEqual([]);
  });
}
