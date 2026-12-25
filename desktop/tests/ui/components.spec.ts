import { chooseOption } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';

test('排名公共组件沿平台奖杯、金银铜和普通名次展示', async ({ page }) => {
  await preview(page);
  const badges = page.getByRole('group', { name: '排名徽标', exact: true });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    const colors = [];
    for (const rank of [1, 2, 3, 4, 23]) {
      const badge = badges.getByRole('img', { name: `第${rank}名`, exact: true });
      await expect(badge).toHaveText(String(rank).padStart(2, '0'));
      await expect(badge.locator('svg')).toHaveCount(rank <= 3 ? 1 : 0);
      if (rank <= 3)
        colors.push(await badge.evaluate((node) => getComputedStyle(node).backgroundColor));
    }
    expect(new Set(colors).size).toBe(3);
  }
});

async function preview(page: Page) {
  await installBridge(page);
  await page.goto('/__ui');
  await expect(page.getByRole('heading', { name: '公共组件', exact: true })).toBeVisible();
}

test('公共Card保留默认结构，紧凑无边距模式提供平台媒体卡片布局', async ({ page }) => {
  await preview(page);
  const regular = page.getByRole('region', { name: '操作与按钮', exact: true });
  await expect(regular.locator(':scope > .ui-card-heading h2')).toBeVisible();
  await expect(regular.locator(':scope > .ui-card-body')).toHaveCount(1);
  const compact = page.getByRole('region', { name: '紧凑卡片', exact: true });
  await expect(compact).toHaveClass(/ui-card-compact ui-card-flush/);
  await expect(compact.locator(':scope > .ui-card-heading h3')).toHaveCSS('font-size', '14px');
  await expect(compact.locator(':scope > .ui-card-heading')).toHaveCSS('padding', '12px 16px');
  await expect(compact.locator(':scope > .ui-card-heading')).toHaveCSS(
    'border-bottom-width',
    '0px',
  );
  await expect(compact.locator(':scope > .ui-card-body')).toHaveCount(1);
  await expect(compact.locator('.ui-card-body .ui-card-body')).toHaveCount(0);
  await compact.getByRole('button', { name: '卡片操作', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '紧凑卡片操作已触发。' })).toBeVisible();
});

test('preview has no IPC or persisted theme writes and controls preserve form and keyboard semantics', async ({
  page,
}) => {
  await preview(page);
  const before = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  await expect(page.getByRole('button', { name: '正在处理…', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '不可用', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '主要操作', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '主要操作示例已触发。' })).toBeVisible();
  const password = page.getByLabel('示例密码', { exact: true });
  await password.fill('保留的示例值');
  await page.getByRole('button', { name: '显示示例密码' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue('保留的示例值');
  await page.getByRole('button', { name: '隐藏示例密码' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await expect(page.getByLabel('只读内容', { exact: true })).toHaveAttribute('readonly', '');
  await expect(page.getByLabel('禁用字段', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('禁用选择器', { exact: true })).toBeDisabled();
  const error = page.getByLabel('错误字段', { exact: true });
  await expect(error).toHaveAttribute('aria-invalid', 'true');
  await expect(error).toHaveAccessibleDescription('错误与帮助分别关联到输入框。 请填写有效内容。');
  await page.getByRole('button', { name: '验证选择' }).click();
  const required = page.getByLabel('必选范围', { exact: true });
  await expect(required).toBeFocused();
  await expect(required).toHaveAttribute('aria-invalid', 'true');
  await expect(required).toHaveAccessibleDescription('请选择一项。');
  await chooseOption(required, 'current');
  await page.getByRole('button', { name: '验证选择' }).click();
  await expect(required).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('示例表单已通过验证。')).toBeVisible();
  const toggle = page.getByRole('switch', { name: '合成开关', exact: true });
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeFocused();
  await expect(page.getByRole('switch', { name: '不可用开关', exact: true })).toBeDisabled();
  const theme = page.getByRole('group', { name: '预览外观' });
  await theme.getByRole('button', { name: '浅色', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(theme.getByRole('button', { name: '深色', exact: true })).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '切换浅色预览' }).click();
  expect(await page.evaluate(() => window.__publisherTest?.calls)).toEqual([]);
  expect(
    await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } })),
  ).toEqual(before);
});

test('pagination handles first last empty single and disabled pages', async ({ page }) => {
  await preview(page);
  const pagination = page.getByRole('navigation', { name: '合成记录分页' });
  await expect(pagination.getByRole('button', { name: '上一页合成记录' })).toBeDisabled();
  await pagination.getByRole('button', { name: '第 6 页合成记录' }).click();
  await expect(pagination).toContainText('第 51–56 项，共 56 项');
  await expect(page.getByRole('list', { name: '合成记录' }).getByRole('listitem')).toHaveCount(6);
  await expect(pagination.getByRole('button', { name: '下一页合成记录' })).toBeDisabled();
  await pagination.getByRole('button', { name: '上一页合成记录' }).click();
  await expect(pagination).toContainText('第 41–50 项，共 56 项');
  await page.getByRole('switch', { name: '空列表', exact: true }).check();
  await expect(pagination).toContainText('暂无记录');
  for (const button of await pagination.getByRole('button').all())
    await expect(button).toBeDisabled();
  const single = page.getByRole('navigation', { name: '单页记录分页' });
  await expect(single.getByRole('button', { name: '上一页单页记录' })).toBeDisabled();
  await expect(single.getByRole('button', { name: '下一页单页记录' })).toBeDisabled();
  const disabled = page.getByRole('navigation', { name: '禁用记录分页' });
  for (const button of await disabled.getByRole('button').all())
    await expect(button).toBeDisabled();
});

test('shared confirmation traps focus locks busy dismissal retains failure and allows retry', async ({
  page,
}, info) => {
  await preview(page);
  const trigger = page.getByRole('button', { name: '打开确认示例' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '确认示例', exact: true });
  const name = dialog.getByLabel('示例名称', { exact: true });
  await expect(name).toBeFocused();
  const close = dialog.getByRole('button', { name: '关闭弹窗', exact: true });
  const confirm = dialog.getByRole('button', { name: '确认示例', exact: true });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await name.fill('失败后保留的草稿');
  await confirm.click();
  await expect(dialog.getByRole('button', { name: '正在处理…' })).toBeDisabled();
  await expect(close).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('示例保存失败');
  await expect(name).toHaveValue('失败后保留的草稿');
  await page.screenshot({ path: info.outputPath('confirmation-failed.png') });
  await dialog.getByRole('switch', { name: '模拟保存失败', exact: true }).uncheck();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(name).toHaveValue('失败后保留的草稿');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

for (const theme of ['light', 'dark'] as const) {
  test(`preview geometry and screenshots ${theme}`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await preview(page);
    if (theme === 'dark') await page.getByRole('button', { name: '切换深色预览' }).click();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    const contrasts = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const luminance = (name: string): number => {
        const color = style.getPropertyValue(name).trim();
        const hex = color.slice(1);
        const full = hex.length === 3 ? [...hex].map((value) => value + value).join('') : hex;
        if (!/^[0-9a-f]{6}$/i.test(full)) throw new Error(`Unexpected theme color: ${name}`);
        const channels = [0, 2, 4].map((offset) => {
          const value = parseInt(full.slice(offset, offset + 2), 16) / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      return [
        ['--text', '--surface', 4.5],
        ['--muted', '--surface', 4.5],
        ['--muted', '--subtle', 4.5],
        ['--accent-text', '--primary', 4.5],
        ['--error', '--error-bg', 4.5],
        ['--success', '--success-bg', 4.5],
        ['--warning', '--warning-bg', 4.5],
        ['--control-border', '--surface', 3],
        ['--accent', '--surface', 3],
      ].map(([foreground, background, minimum]) => {
        if (
          typeof foreground !== 'string' ||
          typeof background !== 'string' ||
          typeof minimum !== 'number'
        )
          throw new Error('Invalid contrast sample');
        const values = [luminance(foreground), luminance(background)];
        return {
          foreground,
          background,
          minimum,
          ratio: (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
        };
      });
    });
    await info.attach(`${theme}-contrast`, {
      body: JSON.stringify(contrasts, null, 2),
      contentType: 'application/json',
    });
    for (const sample of contrasts)
      expect(sample.ratio, `${sample.foreground} on ${sample.background}`).toBeGreaterThanOrEqual(
        sample.minimum,
      );
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: width > 1000 ? 900 : 560 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath(`${theme}-${width}-overview.png`) });
      await page.locator('#fields').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`${theme}-${width}-fields.png`) });
      await page.locator('#pagination').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`${theme}-${width}-pagination.png`) });
    }
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('button', { name: '打开确认示例' }).click();
    await expect(
      page.getByRole('dialog').getByRole('button', { name: '确认示例', exact: true }),
    ).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`${theme}-zoom-dialog.png`) });
    expect(errors).toEqual([]);
  });
}
