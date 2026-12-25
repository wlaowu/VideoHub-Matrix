import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const theme of ['light', 'dark'] as const) {
  test(`settings and account ${theme} keep one heading compact navigation and distinct dates`, async ({
    page,
  }, info) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.account.legacy_available = false;
      snapshot.account.account = {
        id: 'synthetic-owner',
        email: 'publisher-with-a-long-account-name@example.test',
      };
      if (snapshot.account.access) snapshot.account.access.expiresAt = '2099-01-02T00:00:00Z';
      snapshot.account.expires_at = '2100-02-03T00:00:00Z';
    });
    await page.goto('/');
    await page.setViewportSize({ width: 1280, height: 900 });
    const main = page.getByRole('main');
    const primary = page.getByRole('navigation', { name: '主导航' }).getByRole('button');
    const before = await primary.filter({ hasText: '积分中心' }).boundingBox();
    const account = await primary.filter({ hasText: '账号与授权' }).boundingBox();
    const settings = await page
      .getByRole('button', { name: '应用设置', exact: true })
      .boundingBox();
    if (!before || !account || !settings) throw new Error('Main navigation must be visible');
    expect(settings.y - account.y - account.height).toBeCloseTo(
      account.y - before.y - before.height,
      0,
    );
    await expect(page.locator('.sidebar-account')).toBeInViewport();
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    await expect(page.getByRole('navigation', { name: '应用设置导航' })).toHaveCount(0);
    const heading = main.getByRole('heading', { level: 1, name: '应用设置', exact: true });
    await expect(heading).toBeVisible();
    const form = main.getByLabel('服务代理', { exact: true });
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: width < 760 ? 448 : 900 });
      expect(await main.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      const [left, right] = await Promise.all(
        (await main.locator('.settings-bento-card').all()).map((card) => card.boundingBox()),
      );
      const bottom = await main.getByRole('region', { name: '软件更新' }).boundingBox();
      const frame = await main.locator('.application-settings-page').boundingBox();
      if (!left || !right || !bottom || !frame) throw new Error('Missing settings layout');
      expect(bottom.x).toBeCloseTo(frame.x, 0);
      expect(bottom.width).toBeCloseTo(frame.width, 0);
      expect(bottom.y).toBeGreaterThan(Math.max(left.y + left.height, right.y + right.height));
      if (width >= 1280) {
        expect(right.y).toBeCloseTo(left.y, 0);
        expect(right.x).toBeGreaterThan(left.x + left.width);
      } else {
        expect(right.x).toBeCloseTo(left.x, 0);
        expect(right.y).toBeGreaterThan(left.y + left.height);
      }
      await form.focus();
      await expect(form).toBeInViewport({ ratio: 1 });
      await main.evaluate((node) => {
        node.scrollTop = 0;
      });
      await page.screenshot({ path: info.outputPath(`settings-${theme}-${width}.png`) });
    }
    await page.getByRole('button', { name: '账号与授权', exact: true }).click();
    const identity = main.getByRole('region', { name: '当前软件账号', exact: true });
    await expect(main.locator('.profile-icon')).toHaveCount(0);
    await expect(main.locator('svg.lucide-circle-user-round')).toHaveCount(1);
    await expect(main.locator('svg.lucide-user-round')).toHaveCount(0);
    await expect(identity.getByRole('region', { name: '发布授权', exact: true })).toBeVisible();
    await expect(identity.getByRole('region', { name: '当前登录', exact: true })).toBeVisible();
    await expect(
      identity.locator('.account-facts > div').filter({ hasText: '授权有效期' }),
    ).toContainText('2099');
    await expect(
      identity.locator('.account-facts > div').filter({ hasText: '登录有效期' }),
    ).toContainText('2100');
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: width < 760 ? 448 : 900 });
      await main.evaluate((node) => {
        node.scrollTop = 0;
      });
      expect(await main.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      const pageFrame = await main.locator('.account-page').boundingBox();
      const sheet = await identity.boundingBox();
      if (!pageFrame || !sheet) throw new Error('Account page and sheet must have frames');
      expect(sheet.x).toBeCloseTo(pageFrame.x, 0);
      expect(sheet.x + sheet.width).toBeCloseTo(pageFrame.x + pageFrame.width, 0);
      const authorization = await identity.locator('.account-authorization').boundingBox();
      const session = await identity.locator('.account-session-card').boundingBox();
      if (!authorization || !session) throw new Error('Both account sections must have frames');
      if (width >= 1280) expect(session.y).toBeCloseTo(authorization.y, 0);
      else expect(session.y).toBeGreaterThanOrEqual(authorization.y + authorization.height);
      await page.screenshot({ path: info.outputPath(`account-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 760, height: 560 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    expect(await main.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`account-${theme}-125.png`) });
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.some((call) =>
          [
            'save_settings',
            'publisher_save_services',
            'choose_output',
            'claim_legacy',
            'platform_refresh',
          ].includes(call.command),
        ),
      ),
    ).toBe(false);
    expect(errors).toEqual([]);
  });
}
