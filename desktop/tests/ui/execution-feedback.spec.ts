import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

test('暂停上传保留历史分块进度与原上传确认入口', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('task_recovery_v1');
    snapshot.jobs = [
      {
        ...previewJob('paused-upload-feedback', '暂停上传反馈'),
        state: 'paused',
        action: 'upload',
        stage: 'uploading',
        cover_path: 'C:\\synthetic\\cover.jpg',
        video_available: true,
        cover_available: true,
        message: '已暂停，可稍后继续',
        progress: 17,
        progress_known: false,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(activity).toContainText('最后进度 17%');
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '17');
  await expect(page.getByRole('button', { name: '继续重试', exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole('group', { name: '执行操作' })
      .getByRole('button', { name: '继续上传', exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) => call.command === 'run_job'),
    ),
  ).toBe(false);
});

test('connection retries real progress and merge remain visible and are not fake completion', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('feedback-job', '执行反馈验收');
    Object.assign(job, {
      state: 'running',
      stage: 'download',
      action: 'download',
      stage_started_at: Date.now() / 1000 - 12,
      message: '正在连接来源并读取视频信息…',
    });
    snapshot.jobs = [job];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(page.getByText('正在连接来源并读取视频信息…', { exact: true })).toBeVisible();
  await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  await expect(
    page
      .getByRole('group', { name: '执行操作' })
      .getByRole('button', { name: '暂停', exact: true }),
  ).toBeEnabled();
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job)
      Object.assign(job, {
        message: '正在下载视频 · 已接收 10.0 MiB / 20.0 MiB · 1.0 MB/s · 预计剩余 10 秒',
        progress: 50,
        progress_known: true,
      });
  });
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  await expect(page.getByText(/已接收 10.0 MiB/)).toContainText('1.0 MB/s');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) {
      job.message = '连接未完成，正在重试（1/3）';
      job.history.push({
        at: Date.now() / 1000,
        state: 'running',
        stage: 'download',
        message: job.message,
      });
    }
  });
  await expect(page.getByText('连接未完成，正在重试（1/3）', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  await expect(page.locator('.editor-history li')).toContainText(['连接未完成，正在重试（1/3）']);
  await page
    .getByRole('dialog', { name: '执行记录' })
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) Object.assign(job, { message: '正在合并视频和音频', progress_known: false });
  });
  await expect(page.getByText('正在合并视频和音频', { exact: true })).toBeVisible();
  await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  await expect(activity).not.toContainText('100%');
});

test('failure keeps its reason last progress stable duration and nearby resume with draft protection', async ({
  page,
}) => {
  const started = Date.now() / 1000 - 100;
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('failed-feedback', '失败任务');
    Object.assign(job, {
      state: 'error',
      stage: 'download',
      action: 'download',
      progress: 42,
      progress_known: true,
      stage_started_at: started,
      error_code: 'download_connection_timeout',
      message: '连接视频来源超时，请检查系统代理后继续下载。',
    });
    job.history = [{ at: started + 12, state: 'error', stage: 'download', message: job.message }];
    snapshot.jobs = [job];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await expect(page.getByRole('alert', { name: '任务失败原因' })).toContainText('连接视频来源超时');
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(activity).toContainText('最后进度 42%');
  await expect(activity).toContainText('本次步骤用时 12 秒');
  await expect(activity.locator('.unknown')).toHaveCount(0);
  const title = page.getByLabel('发布标题');
  await title.fill('保留的草稿');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = true;
  });
  await page.getByRole('button', { name: '继续重试', exact: true }).click();
  const saveDraft = page.getByRole('button', { name: '保存草稿', exact: true });
  await expect(saveDraft).toBeFocused();
  await saveDraft.click();
  await expect(page.getByLabel('任务操作反馈')).toContainText('保存失败');
  await expect(title).toHaveValue('保留的草稿');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) => call.command === 'run_job'),
    ),
  ).toBe(false);
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = false;
  });
  await saveDraft.click();
  await expect(page.getByText('有尚未保存的修改')).toHaveCount(0);
  await page.getByRole('button', { name: '继续重试', exact: true }).click();
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((call) => call.command === 'run_job').length,
    ),
  ).toBe(1);
});

for (const theme of ['light', 'dark'] as const) {
  test(`execution feedback ${theme} stays reachable at wide short and scaled sizes`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      const job = previewJob('visual-feedback', '下载执行反馈：长中文任务标题用于宽窄窗口检查');
      Object.assign(job, {
        state: 'running',
        stage: 'download',
        action: 'prepare',
        stage_index: 1,
        stage_count: 4,
        stage_started_at: Date.now() / 1000 - 12,
        message: '正在解析视频信息与可用格式…',
      });
      snapshot.jobs = [job];
    });
    await page.goto('/');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    for (const [width, height] of [
      [1280, 900],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible();
      expect(
        await page
          .locator('main')
          .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`feedback-${theme}-${width}.png`) });
    }
    await page.getByRole('button', { name: '暂停', exact: true }).click();
    const activity = page
      .getByRole('region', { name: '当前任务' })
      .getByRole('region', { name: '任务进度' });
    await expect(activity).toContainText('已暂停');
    await expect(activity.getByRole('progressbar')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '继续重试', exact: true })).toBeEnabled();
    await page.screenshot({ path: info.outputPath(`paused-${theme}.png`) });
    expect(errors).toEqual([]);
  });
}
