import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

const email = 'creator.with.a.very.long.account.name@example.test';

for (const theme of ['light', 'dark'] as const) {
  test(`sidebar identity ${theme} keeps account authorization and balance together with a usable compact entry`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.account.account = { id: 'synthetic-owner', email };
    });
    await page.goto('/');
    const entry = page.getByRole('button', { name: '查看当前账号资料', exact: true });
    await expect(entry).not.toHaveAttribute('title');
    await entry.hover();
    await expect(page.getByRole('tooltip')).toContainText(email);
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(entry).toHaveAccessibleDescription(`${email}，发布业务已开通，期限未提供`);
    for (const width of [2560, 1280, 761, 760, 608]) {
      await page.setViewportSize({ width, height: width >= 1280 ? 900 : 560 });
      await expect(entry).toBeInViewport({ ratio: 1 });
      const frame = await entry.boundingBox();
      if (!frame) throw new Error('Account entry must be laid out');
      expect(frame.width).toBeGreaterThanOrEqual(44);
      expect(frame.height).toBeGreaterThanOrEqual(52);
      expect(
        await page.locator('.sidebar').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (width > 760) {
        const identity = await entry.locator('.account-email').boundingBox();
        const meta = await entry.locator('.sidebar-account-meta').boundingBox();
        if (!identity || !meta) throw new Error('Both identity lines must be visible');
        expect(identity.y + identity.height).toBeLessThanOrEqual(meta.y);
        await expect(entry.locator('.account-email')).toHaveCSS('font-weight', '600');
        expect(
          await entry
            .locator('.account-email')
            .evaluate((node) => node.scrollWidth > node.clientWidth),
        ).toBe(true);
      } else {
        await expect(entry.locator('.sidebar-account-copy')).toBeHidden();
        await expect(entry).toHaveAccessibleDescription(`${email}，发布业务已开通，期限未提供`);
      }
      await page
        .locator('.sidebar-bottom')
        .screenshot({ path: info.outputPath(`${theme}-${width}-default.png`) });
      await entry.click();
      await expect(entry).toHaveAttribute('aria-current', 'page');
      const card = await page.locator('.sidebar-account').boundingBox();
      if (!card) throw Error('Account card must be laid out');
      expect(frame.x).toBeGreaterThanOrEqual(card.x);
      expect(frame.x + frame.width).toBeLessThanOrEqual(card.x + card.width);
      expect(frame.y + frame.height).toBeLessThanOrEqual(card.y + card.height);
      await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toBeVisible();
      await page
        .locator('.sidebar-bottom')
        .screenshot({ path: info.outputPath(`${theme}-${width}-selected.png`) });
      await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: info.outputPath(`${theme}-1280-workspace.png`) });
    expect(errors).toEqual([]);
  });
}

test.describe('125 percent pixel scale with the effective desktop viewport', () => {
  test.use({ deviceScaleFactor: 1.25, viewport: { width: 1024, height: 720 } });
  for (const theme of ['light', 'dark'] as const) {
    test(`sidebar ${theme} keeps focused identity and wallet fully visible at scale`, async ({
      page,
    }, info) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await installBridge(page, true, (snapshot) => {
        snapshot.account.account = { id: 'synthetic-owner', email };
      });
      await page.goto('/');
      expect(await page.evaluate(() => devicePixelRatio)).toBe(1.25);
      const entry = page.getByRole('button', { name: '查看当前账号资料', exact: true });
      await expect(entry).toBeInViewport({ ratio: 1 });
      expect(
        await page.locator('.sidebar').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await page.keyboard.press('Tab');
      await entry.focus();
      await expect(entry).toHaveCSS('outline-style', 'solid');
      const help = page.getByRole('tooltip');
      await expect(help).toContainText(email);
      const supplement = (await help.innerText()).replace(/\s+/g, ' ');
      await expect(entry).toHaveAccessibleDescription(
        `${email}，发布业务已开通，期限未提供 ${supplement}`,
      );
      await page
        .locator('.sidebar-bottom')
        .screenshot({ path: info.outputPath(`${theme}-125-focus.png`) });
      await page.keyboard.press('Tab');
      await expect(
        page.getByRole('button', { name: '查看可用积分与积分中心', exact: true }),
      ).toBeFocused();
      await expect(
        page.getByRole('button', { name: '查看可用积分与积分中心', exact: true }),
      ).toBeInViewport({
        ratio: 1,
      });
    });
  }
});

test('sidebar authorization and unavailable identity remain driven by the current snapshot', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  const entry = page.getByRole('button', { name: '查看当前账号资料', exact: true });
  await expect(entry.locator('.sidebar-authorization')).toHaveText('已授权');
  await page.evaluate(() => {
    const account = window.__publisherTest?.snapshot.account;
    if (account?.access) {
      account.access.canStart = false;
      account.access.state = 'registered';
    }
  });
  await expect(entry.locator('.sidebar-authorization')).toHaveText('未开通或到期', {
    timeout: 6000,
  });
  await page.evaluate(() => {
    const access = window.__publisherTest?.snapshot.account.access;
    if (access) {
      access.operatorExempt = true;
      access.canStart = true;
    }
  });
  await expect(entry.locator('.sidebar-authorization')).toHaveText('管理员授权', { timeout: 6000 });
  await page.evaluate(() => {
    const account = window.__publisherTest?.snapshot.account;
    if (account) account.account = null;
  });
  await expect(entry.locator('.account-email')).toHaveText('账号信息暂不可用', { timeout: 6000 });
  await entry.hover();
  await expect(page.getByRole('tooltip')).toContainText('账号信息暂不可用');
});

test('sidebar account navigation keeps draft protection and keyboard access to wallet and account menu', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  const name = page.getByLabel('服务代理', { exact: true });
  await name.fill('http://127.0.0.1:7890');
  const entry = page.getByRole('button', { name: '查看当前账号资料', exact: true });
  await entry.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(name).toHaveValue('http://127.0.0.1:7890');
  await expect(entry).toBeFocused();
  await page.keyboard.press('Tab');
  const wallet = page.getByRole('button', { name: '查看可用积分与积分中心', exact: true });
  await expect(wallet).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(entry).toBeFocused();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'logout'),
    ),
  ).toEqual([]);
});
