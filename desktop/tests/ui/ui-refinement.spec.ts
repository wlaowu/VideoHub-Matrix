import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function workspace(page: import('@playwright/test').Page) {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      previewJob('refine-one', '长标题与键盘精修一'),
      previewJob('refine-two', '长标题与键盘精修二'),
    ];
  });
  await page.goto('/');
  await expect(page.locator('.task-table')).toBeVisible();
}

test('button help supports keyboard hover dismissal and the original description and action', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await installBridge(page, true);
  await page.goto('/__ui');
  const action = page.getByRole('button', { name: '提示示例', exact: true });
  await expect(action).not.toHaveAttribute('title');
  await page.keyboard.press('Tab');
  await action.focus();
  const help = page.getByRole('tooltip');
  await expect(help).toContainText('补充说明');
  await expect(action).toHaveAccessibleDescription(/必要说明保留在页面.*补充说明/s);
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(action).toBeFocused();
  await action.click();
  await expect(
    page.getByRole('status').filter({ hasText: '提示按钮的原操作仍然生效' }),
  ).toBeVisible();
  await page.getByRole('heading', { name: '公共组件', exact: true }).click();
  await page.getByRole('button', { name: '搜索示例', exact: true }).hover();
  await expect(help).toHaveText('搜索示例');
  await page.mouse.move(0, 0);
  await expect(help).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('modal tooltip stays in its top layer and Escape preserves the draft before closing the dialog', async ({
  page,
}) => {
  await installBridge(page, true);
  await page.goto('/__ui');
  const opener = page.getByRole('button', { name: '打开确认示例' });
  await opener.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('示例名称', { exact: true }).fill('保留我的草稿');
  await page.keyboard.press('Tab');
  await dialog.getByRole('button', { name: '弹窗提示示例', exact: true }).focus();
  await expect(dialog.getByRole('tooltip')).toContainText('不放弃本次编辑');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('示例名称', { exact: true })).toHaveValue('保留我的草稿');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('task keyboard row feedback retains selected priority and direct navigation geometry', async ({
  page,
}) => {
  await workspace(page);
  const rows = page.locator('.task-table tbody tr');
  await rows.nth(0).getByRole('checkbox').check();
  await page.mouse.move(0, 0);
  await rows.nth(1).locator('.task-title-button').focus();
  const color = (token: '--row-hover' | '--selected') =>
    page.locator('.task-workbench').evaluate((el, token) => {
      const sample = document.createElement('i');
      sample.style.color = getComputedStyle(el).getPropertyValue(token);
      document.body.append(sample);
      const value = getComputedStyle(sample).color;
      sample.remove();
      return value;
    }, token);
  await expect(rows.nth(1)).toHaveCSS('background-color', await color('--row-hover'));
  await rows.nth(0).locator('.task-title-button').focus();
  await expect(rows.nth(0)).toHaveCSS('background-color', await color('--selected'));
  const navigation = page.getByRole('navigation', { name: '主导航', exact: true });
  expect(await navigation.locator(':scope > button').count()).toBe(
    await navigation.getByRole('button').count(),
  );
  await rows.nth(0).locator('.task-title-button').click();
  await expect(page.locator('.job-editor h1')).toBeVisible();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect(page.getByRole('checkbox').nth(1)).toBeChecked();
  await expect(page.locator('.table-pagination span').first()).toHaveCSS(
    'font-variant-numeric',
    'tabular-nums',
  );
});

for (const theme of ['light', 'dark'] as const) {
  test(`supplementary help and technical text ${theme} fit preserved desktop layout`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await workspace(page);
    for (const [width, height] of [
      [1280, 900],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      const button = page.getByRole('button', { name: '服务连接', exact: true });
      await button.hover();
      const tooltip = page.getByRole('tooltip');
      await expect(tooltip).toHaveText('服务连接');
      const box = await tooltip.boundingBox();
      expect(box).not.toBeNull();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
      }
      await page.screenshot({ path: info.outputPath(`navigation-${theme}-${width}.png`) });
      await button.click();
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    const path = page.locator('.settings-path-value');
    await expect(path).toHaveAttribute('translate', 'no');
    await expect(path).toHaveCSS('font-variant-ligatures', 'none');
    expect(await path.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Consolas');
    expect(await page.locator('h1').evaluate((el) => getComputedStyle(el).fontFamily)).toContain(
      'Fira Code',
    );
    await page.screenshot({ path: info.outputPath(`technical-${theme}.png`) });
    await page.goto('/__ui');
    await page.setViewportSize({ width: 760, height: 560 });
    const action = page.getByRole('button', { name: '提示示例', exact: true });
    await action.hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    expect(await tooltip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath(`long-tooltip-${theme}.png`) });
    await page.evaluate(() => window.scrollBy(0, 500));
    await expect(tooltip).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
