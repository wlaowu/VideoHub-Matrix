import { expect, test } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`任务列表合并重复文件名并保留不同名称 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [
        ...['mp4', 'MKV', 'webm', 'mov', 'flv'].map((extension, index) => ({
          ...previewJob(`same-${index}`, `同名素材${index}`),
          name: `同名素材${index}.${extension}`,
        })),
        { ...previewJob('different', '新的发布标题'), name: '原始素材.mp4' },
        { ...previewJob('unsupported', '保留未知格式'), name: '保留未知格式.avi' },
        { ...previewJob('empty-title', ''), name: '只有文件名.mp4' },
      ];
    });
    await page.goto('/');
    await expect(page.locator('.task-title-button')).toHaveCount(8);
    await page.screenshot({ path: info.outputPath('task-names.png') });
    for (const [title, tooltip] of [
      ['同名素材0', '同名素材0'],
      ['新的发布标题', '新的发布标题 · 原始素材.mp4'],
      ['保留未知格式', '保留未知格式 · 保留未知格式.avi'],
      ['只有文件名.mp4', '只有文件名.mp4'],
    ]) {
      const row = page.locator('.task-title-button').filter({ hasText: title });
      await row.hover();
      await expect(page.getByRole('tooltip')).toHaveText(tooltip);
    }
    await page.locator('.task-title-button').filter({ hasText: '同名素材0' }).click();
    await expect(page.locator('.job-editor h1')).toBeVisible();
    await page.getByText('原片资料', { exact: true }).click();
    await expect(page.getByLabel('原文件名', { exact: true })).toHaveText('同名素材0.mp4');
  });

  test(`服务配置按凭据状态和填写要求分层 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.has_api_key = true;
    });
    await page.goto('/');
    await page.getByRole('button', { name: '服务连接', exact: true }).click();
    const form = page.getByRole('form', { name: 'AI 服务配置', exact: true });
    await expect(form.locator('.service-key-label')).toContainText('已保存');
    await expect(page.getByLabel('访问密钥', { exact: true })).toHaveAccessibleDescription(
      /Windows 加密保存/,
    );
    await expect(form.getByText('地址已更改，请填写对应服务的新密钥。')).toHaveCount(0);
    await page.getByLabel('AI 服务地址', { exact: true }).fill('https://changed.example.test/v1');
    await expect(page.getByLabel('访问密钥', { exact: true })).toHaveAccessibleDescription(
      /地址已更改，请填写对应服务的新密钥/,
    );
    await page.getByRole('button', { name: '放弃服务修改', exact: true }).click();
    for (const [width, height] of [
      [1920, 1080],
      [1280, 900],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(form.getByText(/有效.*发布授权/)).toBeVisible();
      await expect(form.getByText(/AI重新生成素材需支持图片输入/)).toBeVisible();
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`services-${width}.png`) });
    }
  });

  test(`日期表单排除隐藏节点并维持键盘闭环 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 760, height: 560 });
    await page.goto(
      '/@fs/' + process.cwd().replaceAll('\\', '/') + '/tests/ui/dialog-focus.fixture.html',
    );
    const trigger = page.getByRole('button', { name: '打开日期表单', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '日期表单', exact: true });
    const first = dialog.getByRole('spinbutton').first();
    await expect(first).toBeFocused();
    await first.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: '返回', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await dialog.getByRole('button', { name: '打开审查日期日历', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '审查日期日历', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('dialog', { name: '审查日期日历', exact: true })).toHaveCount(0);
    const note = dialog.getByLabel('审查备注', { exact: true });
    await note.fill('短窗口内保留输入，正文滚动后操作仍可达。');
    await page.screenshot({ path: info.outputPath('date-dialog.png') });
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });
}
