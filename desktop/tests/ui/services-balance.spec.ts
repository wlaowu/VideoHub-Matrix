import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const theme of ['light', 'dark'] as const) {
  for (const width of [2560, 1280, 760]) {
    test(`service columns share one axis and field rhythm ${theme} ${width}`, async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.setViewportSize({ width, height: width === 760 ? 560 : 1100 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await installBridge(page, true, (snapshot) => {
        const settings = snapshot.settings;
        if (!settings) throw new Error('Synthetic service settings missing');
        snapshot.has_api_key = true;
        settings.ai_health = {
          checked_at: 1700000000,
          signature: [],
          state: 'available',
          text: { ok: true, message: '当前文字模型可见，实际生成结果请查看任务记录。' },
          image: { ok: true, message: '当前图片模型可见，实际生成结果请查看任务记录。' },
        };
        settings.diagnostics = {
          checked_at: 1700000001,
          checks: [
            { name: '文字服务', ok: true, message: '当前文字模型可用。' },
            { name: '图片服务', ok: true, message: '当前图片模型可用。' },
            { name: '发布平台频道', ok: true, message: '已连接当前合成频道。' },
            { name: '保存位置', ok: true, message: 'C:\\synthetic\\视频资料' },
          ],
          text_models: ['synthetic-text'],
          image_models: ['synthetic-image'],
        };
      });
      await page.goto('/');
      await page.getByRole('button', { name: '服务连接', exact: true }).click();
      await page.evaluate(() => document.fonts.ready);
      const columns = page.locator('.service-form-sections > fieldset');
      const health = page.locator('.service-health-section');
      const diagnostics = page.locator('.service-diagnostic-section');
      const geometry = await page.evaluate(() => {
        const rect = (selector: string) => {
          const node = document.querySelector(selector);
          if (!node) throw new Error(`Missing service area ${selector}`);
          const box = node.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        };
        return {
          connection: rect('.service-connection-fields'),
          models: rect('.service-model-section'),
          health: rect('.service-health-section'),
          diagnostics: rect('.service-diagnostic-section'),
          address: rect('#ai-base'),
          textModel: rect('#text-model'),
        };
      });
      await info.attach('service-geometry', {
        body: JSON.stringify(geometry, null, 2),
        contentType: 'application/json',
      });
      await page.screenshot({ path: info.outputPath('service-balanced.png'), fullPage: true });
      if (width >= 1280) {
        expect(Math.abs(geometry.connection.width - geometry.models.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.models.x - geometry.diagnostics.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.connection.x - geometry.health.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.address.width - geometry.textModel.width)).toBeLessThanOrEqual(1);
        expect(geometry.address.width).toBeLessThanOrEqual(720);
      }
      if (width >= 2560) {
        expect(geometry.models.y).toBeCloseTo(geometry.connection.y, 0);
        expect(geometry.diagnostics.y).toBeCloseTo(geometry.health.y, 0);
        expect(geometry.models.x).toBeGreaterThanOrEqual(
          geometry.connection.x + geometry.connection.width,
        );
      } else {
        expect(geometry.models.y).toBeGreaterThanOrEqual(
          geometry.connection.y + geometry.connection.height,
        );
        expect(geometry.diagnostics.y).toBeGreaterThanOrEqual(
          geometry.health.y + geometry.health.height,
        );
      }
      await expect(health.getByText('模型可见', { exact: true })).toHaveCount(2);
      await expect(diagnostics.getByText('已通过', { exact: true })).toHaveCount(4);
      await expect(page.getByRole('button', { name: '保存 AI 配置', exact: true })).toBeDisabled();
      if (width === 1280) {
        await page.evaluate(() => (document.documentElement.style.zoom = '1.25'));
        const top = await columns.nth(0).boundingBox();
        const bottom = await columns.nth(1).boundingBox();
        if (!top || !bottom) throw new Error('Scaled service columns missing');
        expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height);
        await page.screenshot({
          path: info.outputPath('service-balanced-125.png'),
          fullPage: true,
        });
      }
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      expect(errors).toEqual([]);
      expect(
        await page.evaluate(() =>
          window.__publisherTest?.calls.filter((call) =>
            [
              'publisher_check_ai_service',
              'check_services',
              'publisher_save_services',
              'publisher_clear_api_key',
            ].includes(call.command),
          ),
        ),
      ).toEqual([]);
    });
  }
}
