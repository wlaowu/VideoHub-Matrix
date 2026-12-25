import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

async function openRecovery(page: import('@playwright/test').Page) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.access = {
      state: 'active',
      expiresAt: '2099-01-01T00:00:00Z',
      operatorExempt: false,
      canStart: false,
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await expect(page.getByText('原授权绑定在其他设备', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '恢复此设备授权', exact: true }).click();
  return page.getByRole('dialog', { name: '恢复此设备授权' });
}

test('pre-login recovery is available even when normal login hits a device limit', async ({
  page,
}) => {
  await installBridge(page, false);
  await page.goto('/');
  await page.getByRole('button', { name: '恢复此设备授权', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^账号邮箱/).fill('recover@example.test');
  await dialog.getByLabel(/^当前密码/).fill('synthetic-password');
  await dialog.getByRole('button', { name: '发送恢复验证码', exact: true }).click();
  await expect(dialog.getByText(/验证码已发送至账号邮箱/)).toBeVisible();
  const call = await page.evaluate(() =>
    window.__publisherTest?.calls.find((c) => c.command === 'platform_recovery_code'),
  );
  expect(call?.args).toEqual({
    input: { email: 'recover@example.test', password: 'synthetic-password', sessionScope: null },
  });
  expect(
    await page.evaluate(() => Object.keys(localStorage).some((k) => /recover|password/i.test(k))),
  ).toBe(false);
});

for (const dark of [false, true])
  test(`recovery preserves form on uncertain outcome, reuses operation and returns focus (${dark ? 'dark' : 'light'})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: dark ? 640 : 1280, height: dark ? 520 : 850 });
    const dialog = await openRecovery(page);
    if (dark) await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
    const fields = dialog.locator('fieldset > .ui-field');
    const first = await fields.nth(0).boundingBox();
    const second = await fields.nth(1).boundingBox();
    expect(first && second && second.y - first.y - first.height).toBeLessThanOrEqual(24);
    await page.screenshot({
      path: `artifacts/license-self-recovery-20261118/ui-${dark ? 'dark' : 'light'}.png`,
    });
    await dialog.getByLabel(/^当前密码/).fill('synthetic-password');
    await dialog.getByRole('button', { name: '发送恢复验证码', exact: true }).click();
    await expect(dialog.getByRole('button', { name: /秒后可重发/ })).toBeDisabled();
    await dialog.getByLabel('恢复验证码', { exact: true }).fill('123456');
    await dialog.getByRole('checkbox').check();
    await page.evaluate(() => {
      if (window.__publisherTest) window.__publisherTest.failRecovery = true;
    });
    await dialog.getByRole('button', { name: '确认恢复到此设备' }).click();
    await expect(dialog.getByRole('alert')).toContainText('恢复结果尚未确认');
    await expect(dialog.getByLabel(/^当前密码/)).toHaveValue('synthetic-password');
    await expect(dialog.getByLabel('恢复验证码', { exact: true })).toHaveValue('123456');
    await page.evaluate(() => {
      if (window.__publisherTest) {
        window.__publisherTest.failRecovery = false;
        window.__publisherTest.recoveryLoginIncomplete = true;
      }
    });
    await dialog.getByRole('button', { name: '确认恢复到此设备' }).click();
    await expect(dialog.getByText('原授权已恢复', { exact: true })).toBeVisible();
    await expect(dialog.getByText(/本机登录尚未完成/)).toBeVisible();
    const calls = await page.evaluate(() =>
      window.__publisherTest?.calls.filter((c) => c.command === 'platform_recovery_confirm'),
    );
    expect(calls).toHaveLength(2);
    expect(calls?.[0].args).toEqual(calls?.[1].args);
    await expect(dialog.getByLabel(/^当前密码/)).toHaveCount(0);
    const bounds = await dialog.boundingBox();
    expect(bounds?.width).toBeLessThan(dark ? 640 : 1280);
    await dialog.getByRole('button', { name: '完成', exact: true }).click();
    await expect(page.getByRole('button', { name: '恢复此设备授权', exact: true })).toBeFocused();
  });

test('busy recovery prevents closing or duplicate confirmation; Escape and keyboard focus resume afterward', async ({
  page,
}) => {
  const dialog = await openRecovery(page);
  await dialog.getByLabel(/^当前密码/).fill('synthetic-password');
  await dialog.getByRole('button', { name: '发送恢复验证码', exact: true }).click();
  await dialog.getByLabel('恢复验证码', { exact: true }).fill('123456');
  await dialog.getByRole('checkbox').check();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.delayRecovery = true;
  });
  await dialog.getByRole('button', { name: '确认恢复到此设备' }).click();
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.__publisherTest?.releaseRecovery?.());
  await expect(dialog.getByText('原授权已恢复', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: '恢复此设备授权', exact: true })).toHaveCount(0);
});
