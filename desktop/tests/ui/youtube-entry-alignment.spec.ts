import { expect, test } from '@playwright/test';
import {
  activeAccount,
  accountCalls,
  email,
  emailField,
  login,
  navigation,
  openYouTube,
  password,
} from './youtube-account-fixture';

test.use({ deviceScaleFactor: 1.5 });

for (const theme of ['dark', 'light'] as const) {
  test(`email login remains centered and usable in ${theme} mode`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await openYouTube(page);
    await page.goto('/');
    for (const [width, height] of [
      [480, 460],
      [600, 540],
      [480, 432],
      [900, 810],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('.auth-brand-emblem .brand-loading-mark')).toBeVisible();
      await expect(page.locator('.yt-auth-brand-wordmark')).toHaveText('VideoHub');
      await expect(emailField(page)).toBeInViewport();
      await expect(page.getByLabel(/^密码/)).toBeInViewport();
      await expect(login(page)).toBeInViewport();
      const bounds = await emailField(page).boundingBox();
      if (!bounds) throw new Error('Email field has no visible bounds');
      expect(Math.abs(bounds.x + bounds.width / 2 - width / 2)).toBeLessThan(2);
      if (width === 480 && height === 460) {
        await page.screenshot({ path: info.outputPath(`entry-480x460-${theme}.png`) });
      }
      if (width === 600) await page.screenshot({ path: info.outputPath(`entry-${theme}.png`) });
    }
    await page.setViewportSize({ width: 480, height: 460 });
    await expect(page.getByRole('button', { name: '卡密开通或恢复' })).toHaveCount(0);
    await expect(page.getByText('还没有账号？', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '创建账号', exact: true }).click();
    const codeTextbox = page.getByRole('textbox', { name: '邮箱验证码' });
    const getCodeBtn = page.getByRole('button', { name: '获取验证码', exact: true });
    await expect(codeTextbox).toBeVisible();
    await expect(getCodeBtn).toBeInViewport();
    await expect(page.getByLabel(/^(?:确认密码|再次输入密码)/)).toBeVisible();
    await expect(page.getByRole('button', { name: '创建账号', exact: true })).toBeInViewport();
    const codeBox = await codeTextbox.boundingBox();
    const btnBox = await getCodeBtn.boundingBox();
    if (!codeBox || !btnBox) throw new Error('Inline verification code control bounds missing');
    expect(btnBox.x).toBeGreaterThan(codeBox.x);
    expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(codeBox.x + codeBox.width);
    await page.screenshot({ path: info.outputPath(`register-480x460-${theme}.png`) });
    await expect(page.getByText('已有账号？', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '立即登录', exact: true }).click();
    await page.getByRole('button', { name: '忘记密码？', exact: true }).click();
    await expect(page.getByRole('button', { name: '返回登录', exact: true })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`reset-480x460-${theme}.png`) });
  });
}

test('a failed login retains the email and a successful login reaches card activation', async ({
  page,
}) => {
  await openYouTube(page);
  await page.goto('/');
  await emailField(page).fill(email);
  const passwordField = page.getByLabel(/^密码/);
  await passwordField.fill('wrong-password');
  await login(page).click();
  await expect(page.getByRole('alert')).toContainText('邮箱或密码不正确');
  await expect(emailField(page)).toHaveValue(email);
  await passwordField.fill(password);
  await passwordField.press('Enter');
  await expect(page.getByRole('heading', { name: /激活|审核已通过/ })).toBeVisible();
  expect((await accountCalls(page, 'login')).at(-1)).toEqual({ action: 'login', email, password });
});

test('missing authorization origin shows the configuration error', async ({ page }) => {
  await openYouTube(page, { youtubeConfigured: false });
  await page.goto('/');
  await expect(
    page.getByText(/未配置.*(?:授权|账号).*服务|(?:授权|账号).*服务.*未配置/),
  ).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
});

test('an active native account session restores a closed workspace without credentials', async ({
  page,
}) => {
  await openYouTube(page, { youtubeAccount: activeAccount });
  await page.goto('/');
  await expect(navigation(page)).toBeVisible();
  await page.reload();
  await expect(navigation(page)).toBeVisible();
  expect(await accountCalls(page, 'login')).toHaveLength(0);
  expect(await accountCalls(page, 'status')).toContainEqual({
    action: 'status',
    access_only: false,
  });
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest!.calls.filter(({ command }) => command === 'youtube_workspace_login')
          .length,
    ),
  ).toBe(1);
});
