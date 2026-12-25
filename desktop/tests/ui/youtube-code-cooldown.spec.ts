import { expect, test } from '@playwright/test';
import {
  accountCalls,
  codeField,
  countdown,
  email,
  emailField,
  openYouTube,
  password,
  pauseClock,
  sendCode,
} from './youtube-account-fixture';

test('email registration validates passwords and code, then enters the pending view without another login', async ({
  page,
}) => {
  await pauseClock(page);
  await openYouTube(page);
  await page.goto('/');
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await emailField(page).fill(email);
  await sendCode(page).click();
  await expect(countdown(page, 60)).toBeDisabled();
  expect(await accountCalls(page, 'send_code')).toEqual([
    { action: 'send_code', email, purpose: 'register' },
  ]);
  await page.clock.fastForward(23_000);
  await expect(countdown(page, 37)).toBeDisabled();

  const submit = page.getByRole('button', { name: /^(?:创建|注册)账号$/ });
  const newPassword = page.getByLabel(/^密码/);
  const confirm = page.getByLabel(/^(?:确认密码|再次输入密码)/);
  await newPassword.fill('short');
  await confirm.fill('short');
  await codeField(page).fill('123456');
  await submit.click();
  await expect(newPassword).toHaveJSProperty('minLength', 8);
  await expect(page.getByRole('alert')).toContainText('至少需要 8 个字符');
  await expect(newPassword).toBeFocused();
  expect(await accountCalls(page, 'register')).toHaveLength(0);
  await newPassword.fill(password);
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('不一致');
  await expect(confirm).toBeFocused();
  expect(await accountCalls(page, 'register')).toHaveLength(0);

  await confirm.fill(password);
  await codeField(page).fill('000000');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('验证码无效或已过期');
  await expect(emailField(page)).toHaveValue(email);
  await expect(codeField(page)).toHaveValue('000000');
  await codeField(page).fill('123456');
  await submit.click();
  await expect(page.getByRole('heading', { name: /等待管理员审核/ })).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '查看二维码' })).toHaveCount(0);
  expect(await accountCalls(page, 'login')).toHaveLength(0);
  expect((await accountCalls(page, 'register')).at(-1)).toEqual({
    action: 'register',
    email,
    password,
    code: '123456',
  });
});

test('password reset retains email, honors Retry-After and accepts the newly reset password', async ({
  page,
}) => {
  await pauseClock(page);
  await openYouTube(page);
  await page.goto('/');
  await emailField(page).fill(email);
  await page.getByRole('button', { name: /忘记密码/ }).click();
  await expect(emailField(page)).toHaveValue(email);
  await page.evaluate(() => {
    window.__publisherTest!.youtubeCodeReply = { error: '请稍后重试。', retry_after_seconds: 17 };
  });
  await sendCode(page).click();
  await expect(page.getByRole('alert')).toContainText('请稍后重试。');
  await expect(countdown(page, 17)).toBeDisabled();
  expect(await accountCalls(page, 'send_code')).toEqual([
    { action: 'send_code', email, purpose: 'reset' },
  ]);
  await page.clock.fastForward(16_000);
  await expect(countdown(page, 1)).toBeDisabled();
  await page.clock.fastForward(1000);
  await expect(sendCode(page)).toBeEnabled();

  await page.getByLabel(/^新密码/).fill(password);
  await page.getByLabel(/^(?:确认新密码|再次输入新密码)/).fill(password);
  await codeField(page).fill('123456');
  await page.getByRole('button', { name: /^(?:重设|重置)密码$/ }).click();
  await expect(page.getByText(/密码已(?:更新|重置|修改)|重置成功/)).toBeVisible();
  await expect(emailField(page)).toHaveValue(email);
  expect(await accountCalls(page, 'reset')).toEqual([
    { action: 'reset', email, password, code: '123456' },
  ]);

  const login = page.getByRole('button', { name: /^登\s*录$/ });
  if (await login.isVisible()) {
    await page.getByLabel(/^密码/).fill(password);
    await login.click();
  }
  await expect(page.getByRole('heading', { name: /激活|审核已通过/ })).toBeVisible();
  expect((await accountCalls(page, 'login')).at(-1)).toMatchObject({
    action: 'login',
    email,
    password,
  });
});

test('empty or malformed fields render shadcn alerts and aria-invalid states without native browser validation bubbles', async ({
  page,
}, info) => {
  await openYouTube(page);
  await page.setViewportSize({ width: 480, height: 460 });
  await page.goto('/');
  await page.evaluate(() => {
    (window as unknown as { __nativeInvalidFired?: number }).__nativeInvalidFired = 0;
    document.addEventListener('invalid', (event) => {
      if (!event.defaultPrevented) {
        (window as unknown as { __nativeInvalidFired: number }).__nativeInvalidFired += 1;
      }
    });
  });

  await expect(page.locator('form.yt-auth-form')).toHaveJSProperty('noValidate', true);
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await sendCode(page).click();
  const alert = page.locator('[data-slot="alert"][role="alert"]');
  await expect(alert).toContainText('请输入邮箱地址。');
  await expect(emailField(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(emailField(page)).toBeFocused();
  await expect(page.getByRole('button', { name: '立即登录', exact: true })).toBeInViewport();
  await page.screenshot({
    path: info.outputPath('register-empty-email-shadcn-alert.png'),
    animations: 'disabled',
  });
  for (const [width, height] of [
    [480, 460],
    [460, 440],
  ]) {
    await page.setViewportSize({ width, height });
    const metrics = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('.yt-auth-main')!;
      const titlebar = document.querySelector<HTMLElement>('.window-titlebar')!;
      const brand = document.querySelector<HTMLElement>('.yt-auth-brand-mark')!;
      const footer = document.querySelector<HTMLElement>('.yt-auth-switch')!;
      return {
        scrollHeight: main.scrollHeight,
        clientHeight: main.clientHeight,
        brandTop: brand.getBoundingClientRect().top,
        titlebarBottom: titlebar.getBoundingClientRect().bottom,
        footerBottom: footer.getBoundingClientRect().bottom,
        viewportHeight: window.innerHeight,
      };
    });
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight);
    expect(metrics.brandTop).toBeGreaterThanOrEqual(metrics.titlebarBottom);
    expect(metrics.footerBottom).toBeLessThanOrEqual(metrics.viewportHeight);
  }
  await page.setViewportSize({ width: 480, height: 460 });

  await emailField(page).fill('invalid-email');
  await sendCode(page).click();
  await expect(alert).toContainText('请输入有效的邮箱地址。');
  await expect(emailField(page)).toHaveAttribute('aria-invalid', 'true');

  await emailField(page).fill(email);
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(alert).toContainText('请输入密码。');
  await expect(page.getByLabel(/^密码/)).toHaveAttribute('aria-invalid', 'true');

  expect(
    await page.evaluate(
      () => (window as unknown as { __nativeInvalidFired: number }).__nativeInvalidFired,
    ),
  ).toBe(0);
});
