import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { requestLogout } from './account-menu';

test.use({ timezoneId: 'Asia/Shanghai' });
const email = 'creator.with.a.very.long.account.name@example.test';
const origin = 'https://shell.example.test';
const profile = createHash('sha256')
  .update(JSON.stringify([origin, 'publisher', 'synthetic-owner']))
  .digest('hex');

async function installShell(
  page: Page,
  mode: 'ready' | 'error' | 'delay' = 'ready',
  balance = 1200,
) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.account = { id: 'synthetic-owner', email: 'initial@example.test' };
    snapshot.account.expires_at = '2099-01-01T00:00:00Z';
    if (snapshot.account.access) snapshot.account.access.expiresAt = '2026-11-11T00:00:00Z';
  });
  await page.goto('/');
  await page.evaluate(
    ({ profile, origin, mode, balance, email }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('invoke');
      Reflect.set(window, '__shellWalletMode', mode);
      Reflect.set(window, '__shellBalance', balance);
      Reflect.set(
        bridge,
        'invoke',
        async (command: string, args: { command?: { action: string } } = {}) => {
          if (command !== 'publisher_billing')
            return Reflect.apply(invoke, bridge, [command, args]);
          window.__publisherTest?.calls.push({ command, args });
          const action = args.command?.action;
          const owner = { origin, product_id: 'publisher', account_id: 'synthetic-owner' };
          if (action === 'wallet') {
            const mode = Reflect.get(window, '__shellWalletMode');
            const availableCredits: unknown = Reflect.get(window, '__shellBalance');
            if (typeof availableCredits !== 'number') throw Error('balance fixture');
            if (mode === 'delay') {
              await new Promise<void>((resolve) =>
                Reflect.set(window, '__shellWalletRelease', resolve),
              );
              Reflect.set(window, '__shellDelayedDone', true);
            }
            if (mode === 'error') throw { code: 'offline', message: '积分暂时无法读取，请重试。' };
            return {
              owner,
              kind: 'wallet',
              data: {
                availableCredits,
                heldCredits: 0,
                spentCredits: 0,
                version: 1,
                giftCredits: availableCredits,
                paidCredits: 0,
                legacyCredits: 0,
                fetchedAt: '2026-11-05T08:00:00Z',
              },
            };
          }
          if (action === 'config')
            return {
              owner,
              kind: action,
              data: {
                version: 'test-price',
                mode: 'trial',
                prices: { title: 0, cover: 0, avatar: 0, banner: 0 },
                quoteTtlSeconds: 120,
                managedAiBase: origin + '/ai/v1',
                billingBase: '/api/v5/products/publisher/billing',
                requiresDedicatedKey: false,
                giftFirst: true,
              },
            };
          if (action === 'consent')
            return { owner, kind: action, data: { available: true, confirmedVersion: null } };
          if (['ledger', 'history', 'orders'].includes(action ?? ''))
            return { owner, kind: action, data: { items: [], nextCursor: null } };
          throw Error('unexpected shell billing action');
        },
      );
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot) throw Error('snapshot');
      snapshot.account.profile_key = profile;
      snapshot.account.account = { id: 'synthetic-owner', email };
      snapshot.account.session_scope = 'shell-session-one';
      snapshot.workspace_features.push('publisher_billing_center_v1');
    },
    { profile, origin, mode, balance, email },
  );
  await expect(page.locator('.sidebar-account-expiry')).toHaveText('至 2026/11/11');
  await expect(page.locator('.account-email')).toHaveText(email);
}

async function walletCalls(page: Page) {
  return page.evaluate(
    () =>
      window.__publisherTest?.calls.filter(({ command, args }) => {
        if (command !== 'publisher_billing' || !args || typeof args !== 'object') return false;
        const request: unknown = Reflect.get(args, 'command');
        return (
          !!request && typeof request === 'object' && Reflect.get(request, 'action') === 'wallet'
        );
      }).length,
  );
}

test('账号卡片保留真实零余额，进入中心核对最新余额并合并趋势后的钱包读取', async ({ page }) => {
  await installShell(page, 'ready', 0);
  const card = page.getByRole('region', { name: '当前软件账号' });
  const wallet = card.getByRole('button', { name: '查看可用积分与积分中心' });
  await expect(wallet.locator('strong')).toHaveText('0');
  await expect(card).not.toContainText('2099');
  await expect(card.locator('.sidebar-authorization')).toHaveText('已授权');
  const avatar = page.getByRole('button', { name: '账号菜单', exact: true });
  await expect(avatar).toHaveText('CR');
  await expect(avatar).toHaveAccessibleDescription(email);
  await expect(avatar).toHaveCSS('border-radius', '50%');
  expect(await walletCalls(page)).toBe(1);
  await page.evaluate(() => Reflect.set(window, '__shellBalance', 25));
  await wallet.click();
  await expect(page.getByRole('heading', { name: '积分中心', exact: true })).toBeVisible();
  await expect(page.getByText('可用积分', { exact: true }).last()).toBeVisible();
  await expect(wallet.locator('strong')).toHaveText('25');
  expect(await walletCalls(page)).toBe(2);
  const ledgerCalls = await page.evaluate(
    () =>
      window.__publisherTest?.calls.filter(
        ({ command, args }) =>
          command === 'publisher_billing' &&
          args &&
          typeof args === 'object' &&
          Reflect.get(Reflect.get(args, 'command') ?? {}, 'action') === 'ledger',
      ).length,
  );
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.evaluate(() => Reflect.set(window, '__shellBalance', 7));
  await wallet.click();
  await expect(wallet.locator('strong')).toHaveText('7');
  expect(await walletCalls(page)).toBe(3);
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter(
          ({ command, args }) =>
            command === 'publisher_billing' &&
            args &&
            typeof args === 'object' &&
            Reflect.get(Reflect.get(args, 'command') ?? {}, 'action') === 'ledger',
        ).length,
    ),
  ).toBe(ledgerCalls);
});

test('钱包失败保持未知，手动进入积分中心后可恢复且不凭空显示零', async ({ page }) => {
  await installShell(page, 'error');
  const wallet = page.getByRole('button', { name: '查看可用积分与积分中心' });
  await expect(wallet.locator('strong')).toHaveText('读取失败');
  await expect(wallet).not.toContainText('0');
  await page.evaluate(() => Reflect.set(window, '__shellWalletMode', 'ready'));
  await wallet.click();
  await expect(wallet.locator('strong')).toHaveText('1,200');
  expect(await walletCalls(page)).toBe(2);
});

test('同账号重新登录后，旧会话迟到余额不能覆盖新会话', async ({ page }) => {
  await installShell(page, 'delay', 999);
  const wallet = page.getByRole('button', { name: '查看可用积分与积分中心' });
  await expect(wallet.locator('strong')).toHaveText('读取中…');
  await page.evaluate(() => {
    Reflect.set(window, '__shellWalletMode', 'ready');
    Reflect.set(window, '__shellBalance', 25);
    if (window.__publisherTest)
      window.__publisherTest.snapshot.account.session_scope = 'new-shell-session';
  });
  await expect(wallet.locator('strong')).toHaveText('25');
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__shellWalletRelease');
    if (typeof release !== 'function') throw Error('release');
    release();
  });
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__shellDelayedDone')))
    .toBe(true);
  await expect(wallet.locator('strong')).toHaveText('25');
});

test('账号菜单键盘、消息切换和草稿保护，退出仍经过原确认', async ({ page }) => {
  await installShell(page);
  const trigger = page.getByRole('button', { name: '账号菜单', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: '账号操作' });
  await expect(menu.getByRole('menuitem', { name: '账号与授权' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: '退出登录' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  const bell = page.getByRole('button', { name: /^消息提醒/ });
  await bell.click();
  await trigger.click();
  await expect(page.getByRole('region', { name: '消息提醒' })).toHaveCount(0);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  const name = page.getByLabel('服务代理', { exact: true });
  await name.fill('http://127.0.0.1:7890');
  await trigger.click();
  await menu.getByRole('menuitem', { name: '账号与授权' }).click();
  let dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(name).toHaveValue('http://127.0.0.1:7890');
  await expect(trigger).toBeFocused();
  await requestLogout(page);
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '退出登录？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'platform_logout').length,
    ),
  ).toBe(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`账号摘要与菜单 ${theme} 适配长邮箱大余额、宽窄窗口和缩放，收起不提交草稿`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installShell(page, 'ready', 1000000000000);
    const card = page.locator('.sidebar-account');
    await expect(card.locator('.sidebar-wallet-value strong')).toHaveText('1,000,000,000,000');
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: width > 760 ? 900 : 560 });
      expect(await card.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expect(card.locator('.sidebar-wallet-value strong')).toHaveCSS('white-space', 'nowrap');
      await expect(page.getByRole('button', { name: '查看当前账号资料' })).toBeInViewport({
        ratio: 1,
      });
      const trigger = page.getByRole('button', { name: '账号菜单', exact: true });
      await trigger.click();
      const menu = page.getByRole('menu', { name: '账号操作' });
      await expect(menu).toBeInViewport({ ratio: 1 });
      await page
        .locator('.sidebar-bottom')
        .screenshot({ path: info.outputPath(`${theme}-sidebar-${width}.png`) });
      await page
        .locator('.workspace-account-popup')
        .screenshot({ path: info.outputPath(`${theme}-menu-${width}.png`) });
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    const name = page.getByLabel('服务代理', { exact: true });
    await name.fill('http://127.0.0.1:7890');
    await page.getByRole('button', { name: '收起导航', exact: true }).click();
    await expect(page.locator('.sidebar')).toHaveCSS('width', '64px');
    await expect(name).toHaveValue('http://127.0.0.1:7890');
    await page.getByRole('button', { name: '展开导航', exact: true }).click();
    await expect(page.locator('.sidebar')).toHaveCSS('width', '256px');
    await expect(name).toHaveValue('http://127.0.0.1:7890');
    await page.evaluate(() => (document.documentElement.style.zoom = '1.25'));
    const toggle = page.getByRole('button', { name: '收起导航', exact: true });
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await toggle.click();
    await expect(page.getByRole('button', { name: '展开导航', exact: true })).toBeInViewport({
      ratio: 1,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      await page.evaluate(
        () =>
          window.__publisherTest?.calls.filter((c) => c.command === 'publisher_save_services')
            .length,
      ),
    ).toBe(0);
    expect(errors).toEqual([]);
  });
}
