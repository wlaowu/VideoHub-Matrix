import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`empty content prompts guide without becoming draft values (${theme})`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      const job = previewJob('empty-content', '待填写内容');
      Object.assign(job, {
        title: '',
        description: '',
        facts: '',
        cover_prompt: '',
        video_path: '',
        source_url: 'https://www.youtube.com/watch?v=SYNTHETIC01',
      });
      snapshot.jobs = [job];
    });
    await page.goto('/');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    await page.getByText('原片资料', { exact: true }).click();
    for (const id of ['job-title', 'job-description', 'job-facts']) {
      const field = page.locator(`#${id}`);
      await expect(field).toHaveValue('');
      await expect(field).toHaveAttribute('placeholder', /.+/);
      await field.focus();
      await field.blur();
    }
    await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled();
    await expect(page.locator('#job-title-count')).toContainText('0 / 100');
    await expect(page.locator('#job-facts-help')).toBeVisible();
    await expect(page.getByLabel('封面画面要求')).toHaveCount(0);
    for (const width of [1920, 1280, 760]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.locator('main').evaluate((node) => {
        node.scrollTop = 0;
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: info.outputPath(`editor-${theme}-${width}.png`),
        fullPage: true,
      });
      await page.locator('.editor-copy-fields > details .editor-disclosure-body').screenshot({
        path: info.outputPath(`evidence-${theme}-${width}.png`),
      });
    }
    await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    const title = page.locator('#job-title');
    await title.fill('用户输入的发布标题');
    await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    await expect(title).toHaveValue('');
    const writes = await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) =>
        ['save_job', 'run_job', 'enqueue_jobs'].includes(call.command),
      ),
    );
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });
}
