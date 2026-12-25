import { expect, test } from '@playwright/test';
import {
  accountCalls,
  activate,
  activeAccount,
  cardField,
  email,
  login,
  navigation,
  openYouTube,
  pauseClock,
  serverAccount,
} from './youtube-account-fixture';

const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwCCgAAAGkAPEs1jEqAAAAAElFTkSuQmCC';
const contacts = (revision: number, label: string) => ({
  access: 'pending' as const,
  email,
  review_contacts_revision: String(revision),
  review_contacts: {
    revision: String(revision),
    message: '请扫码联系管理员',
    items: [{ label, image }],
  },
});

test('pending watch uses the light 2-second contract, hot-loads QR details, then enters the workspace after approval and activation', async ({
  page,
}, info) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: contacts(1, '客服甲') });
  await page.setViewportSize({ width: 480, height: 460 });
  await page.goto('/');
  const qr = page.getByRole('dialog', { name: /二维码|扫码/ });
  await expect(qr).toBeVisible();
  const firstContact = qr.getByRole('button', { name: '放大客服甲二维码' });
  await expect(firstContact).toBeVisible();
  await expect(firstContact.locator('img')).toHaveJSProperty('naturalWidth', 1);
  await page.screenshot({ path: info.outputPath('pending-qr-dialog.png'), animations: 'disabled' });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.screenshot({
    path: info.outputPath('pending-qr-dialog-dark.png'),
    animations: 'disabled',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });
  await page.keyboard.press('Escape');
  await expect(qr).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('pending-480x460.png'), animations: 'disabled' });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.screenshot({
    path: info.outputPath('pending-480x460-dark.png'),
    animations: 'disabled',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });
  const reopen = page.getByRole('button', { name: '查看二维码' });
  await page.clock.runFor(1);
  await expect(reopen).toBeFocused();
  await reopen.click();
  await firstContact.click();
  await expect(page.getByRole('button', { name: /返回全部二维码|缩小|关闭预览/ })).toBeVisible();
  await page.screenshot({
    path: info.outputPath('pending-qr-zoomed.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(firstContact).toBeFocused();

  const count = (accessOnly: boolean) =>
    accountCalls(page, 'status').then(
      (calls) => calls.filter((call) => call.access_only === accessOnly).length,
    );
  const fullBefore = await count(false);
  const lightBefore = await count(true);
  await page.clock.runFor(1998);
  expect(await count(true)).toBe(lightBefore);
  await serverAccount(page, contacts(2, '客服乙'));
  await page.clock.runFor(1);
  await expect(qr.getByRole('button', { name: '放大客服乙二维码' })).toBeVisible();
  await expect(firstContact).toHaveCount(0);
  expect(await count(true)).toBe(lightBefore + 1);
  expect(await count(false)).toBe(fullBefore + 1);

  await serverAccount(page, { access: 'activation', email });
  await page.clock.runFor(2000);
  await expect(qr).toHaveCount(0);
  await expect(page.getByText('审核已通过', { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath('activation-480x460.png'),
    animations: 'disabled',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.screenshot({
    path: info.outputPath('activation-480x460-dark.png'),
    animations: 'disabled',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });
  await cardField(page).fill('qa-fresh-card');
  await activate(page).click();
  await expect(navigation(page)).toBeVisible();
  expect(await accountCalls(page, 'activate_card')).toEqual([
    { action: 'activate_card', code: 'qa-fresh-card' },
  ]);
});

test('window focus refreshes admission while awaiting approval', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, {
    youtubeAccount: { access: 'pending', email, review_contacts_revision: '0' },
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /等待管理员审核/ })).toBeVisible();
  await serverAccount(page, { access: 'rejected', email });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: /审核未通过/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '刷新状态' })).toBeVisible();
  await page.getByRole('button', { name: '切换账号' }).click();
  await expect(login(page)).toBeVisible();
  expect(await accountCalls(page, 'logout')).toHaveLength(1);
});

test('a rejected registration rechecks for approval on the two-second review interval', async ({
  page,
}) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: { access: 'rejected', email } });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /审核未通过/ })).toBeVisible();
  await serverAccount(page, { access: 'activation', email });
  await page.clock.runFor(2000);
  await expect(cardField(page)).toBeVisible();
});

for (const access of ['expired', 'disabled'] as const) {
  test(`a failed replacement card stays editable when access is ${access}`, async ({
    page,
  }, info) => {
    await openYouTube(page, { youtubeAccount: { access, email } });
    await page.setViewportSize({ width: 480, height: 460 });
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: access === 'expired' ? /到期/ : /停用/ }),
    ).toBeVisible();
    await cardField(page).fill('qa-invalid-card');
    await activate(page).click();
    await expect(page.getByRole('alert')).toContainText('卡密无效');
    await expect(cardField(page)).toHaveValue('qa-invalid-card');
    const metrics = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('.yt-auth-main')!;
      const titlebar = document.querySelector<HTMLElement>('.window-titlebar')!;
      const brand = document.querySelector<HTMLElement>('.yt-auth-brand-mark')!;
      const footer = document.querySelector<HTMLElement>('.yt-auth-access-footer')!;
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
    if (access === 'expired') {
      await page.screenshot({
        path: info.outputPath('activation-error-480x460.png'),
        animations: 'disabled',
      });
    }
    await cardField(page).fill('qa-fresh-card');
    await activate(page).click();
    await expect(navigation(page)).toBeVisible();
  });
}

test('workspace access revocation preserves the account and admin recovery resumes after a 10-second poll', async ({
  page,
}) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount });
  await page.goto('/');
  await expect(navigation(page)).toBeVisible();

  await serverAccount(page, { access: 'expired', email });
  await page.clock.runFor(46_000);
  await expect(page.getByRole('heading', { name: /到期/ })).toBeVisible();
  await expect(login(page)).toHaveCount(0);
  expect(await accountCalls(page, 'logout')).toHaveLength(0);

  await serverAccount(page, activeAccount);
  await page.clock.runFor(9999);
  await expect(page.getByRole('heading', { name: /到期/ })).toBeVisible();
  await page.clock.runFor(1);
  await expect(navigation(page)).toBeVisible();
  expect(await accountCalls(page, 'login')).toHaveLength(0);
});

test('a different device cannot submit a card until the administrator unbinds it', async ({
  page,
}) => {
  await openYouTube(page, { youtubeAccount: { access: 'other_device', email } });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /已绑定其他设备/ })).toBeVisible();
  await expect(page.getByText(/联系管理员.*解绑/)).toBeVisible();
  await expect(cardField(page)).toHaveCount(0);
  await serverAccount(page, { access: 'activation', email });
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(cardField(page)).toBeEditable();
});

test('a revoked saved session returns to the email login page', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount });
  await page.goto('/');
  await expect(navigation(page)).toBeVisible();
  await serverAccount(page, null);
  await page.clock.runFor(46_000);
  await expect(login(page)).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
});

test('workspace logout clears the account session and closes the publisher workspace', async ({
  page,
}) => {
  await openYouTube(page, { youtubeAccount: activeAccount }, true);
  await page.goto('/');
  await page.getByRole('button', { name: '账号与授权', exact: true }).first().click();
  await page.getByRole('button', { name: '退出登录', exact: true }).last().click();
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(login(page)).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  expect(await accountCalls(page, 'logout')).toHaveLength(1);
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest!.calls.filter(({ command }) => command === 'platform_logout').length,
    ),
  ).toBe(1);
});

test('客服二维码加载失败可从弹窗重新获取，审核通过时焦点移交卡密输入框', async ({ page }) => {
  const pending = contacts(1, '客服甲');
  pending.review_contacts.items[0].image = 'data:image/png;base64,AAAA';
  await openYouTube(page, { youtubeAccount: pending });
  await page.setViewportSize({ width: 480, height: 460 });
  await page.goto('/');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('二维码');
  await expect(dialog.getByRole('button', { name: '放大客服甲二维码' })).toHaveCount(0);
  await serverAccount(page, contacts(2, '客服乙'));
  await dialog.getByRole('button', { name: /重新加载/ }).click();
  await dialog.getByRole('button', { name: '放大客服乙二维码' }).click();
  await serverAccount(page, { access: 'activation', email });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(dialog).toHaveCount(0);
  await expect(cardField(page)).toBeFocused();
  await expect(cardField(page)).toBeInViewport({ ratio: 1 });
});

test('卡密页状态读取失败可以主动刷新，保留同一账号已填写的卡密', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: { access: 'expired', email } });
  await page.goto('/');
  await cardField(page).fill('qa-draft');
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args?: { command?: { action: string } }) => {
        if (command === 'youtube_access' && args?.command?.action === 'status') {
          Reflect.set(bridge, 'invoke', invoke);
          throw '状态暂时不可用，请重试。';
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      },
    );
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(cardField(page)).toHaveValue('qa-draft');
});

test('状态刷新切换到另一个邮箱时不显示前一账号的卡密草稿', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: { access: 'activation', email } });
  await page.goto('/');
  await cardField(page).fill('qa-draft');
  await serverAccount(page, { access: 'activation', email: 'other@example.test' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('other@example.test')).toBeVisible();
  await expect(cardField(page)).toHaveValue('');
});

test('卡密输入报错后放大到 125% 仍能同时操作标题栏与切换账号', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 460 });
  await openYouTube(page, { youtubeAccount: { access: 'activation', email } });
  await page.goto('/');
  await expect(cardField(page)).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25';
  });
  await cardField(page).press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  const switchAccount = page.getByRole('button', { name: '切换账号' });
  await switchAccount.scrollIntoViewIfNeeded();
  await expect(switchAccount).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: '关闭窗口' })).toBeInViewport({ ratio: 1 });
});

test('多位客服在 125% 缩放下可滚动到末项，放大后仍可关闭弹窗', async ({ page }) => {
  const pending = contacts(1, '客服 1');
  const fullSizeImage = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    return canvas.toDataURL();
  });
  pending.review_contacts.items = Array.from({ length: 8 }, (_, index) => ({
    label: `客服 ${index + 1}`,
    image: fullSizeImage,
  }));
  await page.setViewportSize({ width: 480, height: 460 });
  await openYouTube(page, { youtubeAccount: pending });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: /扫码联系客服/ });
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25';
  });
  const close = dialog.getByRole('button', { name: '关闭弹窗' });
  await expect(close).toBeInViewport({ ratio: 1 });
  const last = dialog.getByRole('button', { name: '放大客服 8二维码' });
  await last.click();
  await expect(dialog.getByRole('img', { name: '客服 8二维码' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText('返回全部二维码')).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(last).toBeFocused();
  await close.click();
  await expect(page.getByRole('button', { name: '查看二维码' })).toBeFocused();
});

test('同机重装缺少原凭据时只显示短期恢复码，管理员核准后才进入工作台', async ({ page }, info) => {
  await pauseClock(page);
  await page.setViewportSize({ width: 480, height: 460 });
  await openYouTube(page, {
    youtubeAccount: { access: 'other_device', email, recovery_code: '0123ABCD4567' },
  });
  await page.goto('/');
  await expect(page.getByText('0123 ABCD 4567')).toBeVisible({ timeout: 4000 });
  await expect(cardField(page)).toHaveCount(0);
  await expect(navigation(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '切换账号' })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('recovery.png') });
  await serverAccount(page, { access: 'other_device', email, recovery_code: 'FDAA12340000' });
  await page.clock.runFor(11000);
  await expect(page.getByText('FDAA 1234 0000')).toBeVisible();
  await expect(page.getByText('0123 ABCD 4567')).toHaveCount(0);
  await serverAccount(page, activeAccount);
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(navigation(page)).toBeVisible();
  expect(await accountCalls(page, 'activate_card')).toHaveLength(0);
});

test('损坏凭据必须确认并重新登录后才能获取恢复码', async ({ page }) => {
  await openYouTube(page, { damagedDevice: true, youtubeAccount: null });
  await page.goto('/');
  await page.getByRole('button', { name: '恢复本机授权' }).click({ timeout: 5000 });
  await expect(page.getByText(/保留原文件/)).toBeVisible();
  await page.getByRole('button', { name: '取消' }).click();
  expect(await accountCalls(page, 'recover_login')).toHaveLength(0);
  await page.getByRole('button', { name: '恢复本机授权' }).click();
  await page.getByRole('button', { name: '确认并重新登录' }).click();
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill('test-password-2026');
  await login(page).click();
  await expect(page.getByText('0123 4567 ABCD')).toBeVisible();
  expect(await accountCalls(page, 'recover_login')).toHaveLength(1);
  await expect(navigation(page)).toHaveCount(0);
});
