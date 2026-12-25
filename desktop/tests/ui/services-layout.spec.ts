import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const scheme of ['light', 'dark'] as const) {
  test(`service workspace ${scheme} groups real results and fits long content at wide narrow and scaled sizes`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const shared = '请填写并保存当前服务的访问密钥，文字和图片共用此配置。';
    await installBridge(page, true, (snapshot) => {
      const settings = snapshot.settings;
      if (!settings) return;
      settings.ai_health = {
        checked_at: 1700000000,
        signature: [],
        state: 'needs_config',
        text: { ok: false, message: shared },
        image: { ok: false, message: shared },
      };
      settings.diagnostics = {
        checked_at: 1700000001,
        checks: [
          { name: '文字服务', ok: false, message: '尚未配置访问密钥，请先完成服务配置。' },
          { name: '图片服务', ok: false, message: '尚未配置访问密钥，请先完成服务配置。' },
          { name: 'YouTube 频道', ok: false, message: '请先连接 Google 并选择上传频道。' },
          {
            name: '保存位置',
            ok: true,
            message: 'C:\\synthetic\\' + '用于验证较长保存位置能够完整换行\\'.repeat(8),
          },
        ],
        text_models: ['synthetic-text'],
        image_models: ['synthetic-image'],
      };
    });
    await page.goto('/');
    await page.getByRole('button', { name: '服务连接', exact: true }).click();
    const workspace = page.getByRole('region', { name: 'AI 服务配置与诊断' });
    const health = page.getByRole('region', { name: '连接与生成状态', exact: true });
    const report = page.getByRole('region', { name: '连接检测结果', exact: true });
    await expect(
      report.getByText('尚未配置访问密钥，请先完成服务配置。', { exact: true }),
    ).toHaveCount(1);
    await expect(
      report.getByRole('listitem').filter({ hasText: '文字服务、图片服务' }),
    ).toHaveCount(1);
    await expect(health.getByText(shared, { exact: true })).toHaveCount(1);
    await expect(health.getByText('需处理', { exact: true })).toHaveCount(2);
    await expect(page.getByRole('button', { name: '保存 AI 配置', exact: true })).toBeDisabled();
    for (const [width, height] of [
      [2560, 1380],
      [1280, 900],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      await page.locator('main').evaluate((node) => {
        node.scrollTop = 0;
      });
      const configuration = await workspace.locator('.service-settings-form').boundingBox();
      const inspector = await workspace.locator('.service-inspector').boundingBox();
      if (!configuration || !inspector) throw new Error('Both service work areas must be visible');
      expect(inspector.y).toBeGreaterThanOrEqual(configuration.y + configuration.height);
      expect(inspector.x).toBeCloseTo(configuration.x, 0);
      expect(inspector.x + inspector.width).toBeCloseTo(configuration.x + configuration.width, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      for (const name of [
        '粘贴管理台配置并连接',
        '保存 AI 配置',
        '检测 AI 服务',
        '检测连接与可用模型',
      ]) {
        const button = workspace.getByRole('button', { name, exact: true });
        await button.scrollIntoViewIfNeeded();
        const box = await button.boundingBox();
        if (!box) throw new Error(`Missing action: ${name}`);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
      }
      await page.locator('main').evaluate((node) => {
        node.scrollTop = 0;
      });
      await page.screenshot({ path: info.outputPath(`services-${scheme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    expect(
      await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath(`services-${scheme}-125.png`) });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '';
    });
    await page.evaluate(() => {
      const checks = window.__publisherTest?.snapshot.settings?.diagnostics?.checks;
      if (checks?.[1]) checks[1].ok = true;
    });
    await expect(
      report.getByText('尚未配置访问密钥，请先完成服务配置。', { exact: true }),
    ).toHaveCount(2);
    await expect(report.getByRole('listitem')).toHaveCount(4);
    await page.evaluate(() => {
      const settings = window.__publisherTest?.snapshot.settings;
      if (settings) {
        settings.ai_health = null;
        settings.diagnostics = null;
      }
    });
    await expect(health.getByText('未检测', { exact: true })).toHaveCount(2);
    await expect(health.getByText('可用', { exact: true })).toHaveCount(0);
    await expect(page.getByText('尚未检测连接', { exact: true })).toBeVisible();
    await page.locator('main').evaluate((node) => {
      node.scrollTop = 0;
    });
    await page.screenshot({ path: info.outputPath(`services-empty-${scheme}.png`) });
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.filter((c) =>
          [
            'publisher_check_ai_service',
            'check_services',
            'publisher_save_services',
            'publisher_clear_api_key',
          ].includes(c.command),
        ),
      ),
    ).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('service actions use saved config, clear edited errors and keep clear-key confirmation separate', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.has_api_key = true;
  });
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await page.getByRole('button', { name: '检测 AI 服务', exact: true }).click();
  await expect(page.getByRole('region', { name: '连接与生成状态', exact: true })).toContainText(
    '尚无实际生成记录',
  );
  await page.getByRole('button', { name: '检测连接与可用模型', exact: true }).click();
  const model = page.getByLabel('文字模型', { exact: true });
  await model.fill('failure');
  await expect(page.getByRole('button', { name: '检测 AI 服务', exact: true })).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '检测连接与可用模型', exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: '清除 AI 密钥', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await model.fill('edited-after-failure');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: '放弃服务修改', exact: true }).click();
  const clear = page.getByRole('button', { name: '清除 AI 密钥', exact: true });
  await clear.click();
  await page.keyboard.press('Escape');
  await expect(clear).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((c) => ['publisher_check_ai_service', 'check_services'].includes(c.command))
        .map((c) => c.command),
    ),
  ).toEqual(['publisher_check_ai_service', 'check_services']);
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((c) =>
        ['run_job', 'generate_branding', 'publisher_clear_api_key'].includes(c.command),
      ),
    ),
  ).toEqual([]);
});
