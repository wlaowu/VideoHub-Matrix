import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

test('下载失败但封面和文案存在时明确缺视频并阻止直接上传', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('task_recovery_v1');
    snapshot.jobs = [
      {
        ...previewJob('missing-video', '下载失败的合成任务'),
        state: 'error',
        stage: 'download',
        action: 'resource_publish',
        error_code: 'download_access_required',
        message: '来源需要登录后才能下载',
        video_path: '',
        video_available: false,
        cover_path: 'C:\\synthetic\\cover.jpg',
        rights: true,
        reviewed: true,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const editor = page.getByRole('region', { name: '当前任务' });
  await expect(editor.getByRole('button', { name: '发布到 YouTube', exact: true })).toBeDisabled();
  await expect(editor.getByLabel('素材就绪状态')).toContainText('视频文件缺失');
  await expect(
    editor.getByRole('button', { name: '重试下载并继续原流程', exact: true }),
  ).toBeVisible();
});

test('上传失败复用原任务并经原确认框继续，传输前不调用下载或AI', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('task_recovery_v1');
    snapshot.jobs = [
      {
        ...previewJob('original-upload', '已有上传会话'),
        state: 'error',
        stage: 'uploading',
        action: 'resource_publish',
        video_available: true,
        cover_available: true,
        cover_path: 'C:\\synthetic\\cover.jpg',
        upload_locked: true,
        rights: true,
        reviewed: true,
        message: '网络中断，原上传会话保留',
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const editor = page.getByRole('region', { name: '当前任务' });
  await expect(editor.getByLabel('素材就绪状态')).toContainText('视频已就绪');
  await expect(editor.getByLabel('素材就绪状态')).toContainText('封面已就绪');
  await editor
    .getByRole('group', { name: '执行操作' })
    .getByRole('button', { name: '继续上传', exact: true })
    .click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'run_job'),
    ),
  ).toEqual([]);
  await page
    .getByRole('dialog', { name: '确认发布到 YouTube' })
    .getByRole('button', { name: '确认发布', exact: true })
    .click();
  expect(
    await page.evaluate(() =>
      window
        .__publisherTest!.calls.filter((call) => call.command === 'confirm_task_publish')
        .map((call) => call.args),
    ),
  ).toEqual([
    {
      sessionScope: 'synthetic-session-scope',
      jobs: [
        expect.objectContaining({
          job_id: 'original-upload',
          audience: 'general',
          visibility: 'private',
        }),
      ],
    },
  ]);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some((call) => call.command === 'run_job'),
    ),
  ).toBe(false);
});

test('详情下载重试失败原因就近展示，恢复后可再次接回原任务', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('task_recovery_v1');
    snapshot.jobs = [
      {
        ...previewJob('retry-download', '断网后保留的原任务'),
        state: 'error',
        stage: 'download',
        action: 'resource_publish',
        video_available: false,
        cover_available: true,
        reviewed: false,
        message: '视频下载未完成，原分段保留。',
      },
    ];
  });
  await page.goto('/');
  await page.evaluate(() => {
    const state = window.__publisherTest;
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    let attempts = 0;
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args: { id?: string; action?: string }) => {
        if (command !== 'run_job') return original(command, args);
        state?.calls.push({ command, args });
        if (++attempts === 1)
          throw { code: 'network_error', message: '连接尚未恢复，原分段保留，请稍后重试。' };
        const job = state?.snapshot.jobs[0];
        if (job) {
          job.state = 'queued';
          job.message = '已接回原任务队列';
        }
        return 1;
      },
    );
  });
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const retry = page.getByRole('button', { name: '重试下载并继续原流程', exact: true });
  await retry.click();
  await expect(page.getByLabel('任务操作反馈')).toContainText('连接尚未恢复');
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.getByRole('region', { name: '当前任务' })).toContainText('已接回原任务队列');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((c) => c.command === 'run_job').map((c) => c.args),
    ),
  ).toEqual([
    { id: 'retry-download', action: 'resource_publish' },
    { id: 'retry-download', action: 'resource_publish' },
  ]);
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.jobs.length)).toBe(1);
});

test('2.0 已知原视频恢复时只直发上传动作且无预览弹窗', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.workspace_provider = 'youtube';
    snapshot.jobs = [
      {
        ...previewJob('known-video', '上传断点任务'),
        youtube_id: 'AAAAAAAAAAA',
        upload_locked: true,
        stage: 'uploaded',
        state: 'paused',
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__publisherTest!.snapshot.jobs[0].action))
    .toBe('upload');
  await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
  const calls = await page.evaluate(() =>
    window.__publisherTest!.calls.filter((c) =>
      ['publish_manual_tasks', 'run_job', 'preview_task_publish'].includes(c.command),
    ),
  );
  expect(calls).toEqual([
    {
      command: 'publish_manual_tasks',
      args: { ids: ['known-video'], sessionScope: 'synthetic-session-scope' },
    },
  ]);
});
