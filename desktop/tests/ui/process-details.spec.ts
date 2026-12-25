import { test, expect } from '@playwright/test';
import type { ProcessDetails } from '../../contracts/publisher';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

function processFixture(): ProcessDetails {
  const at = Date.now() / 1000;
  return {
    steps: [
      {
        stage: 'download',
        started_at: at - 80,
        ended_at: at - 30,
        state: 'complete',
        message: '视频与音频合并后已核验本地文件',
        transfer: null,
      },
      {
        stage: 'uploading',
        started_at: at - 20,
        ended_at: null,
        state: 'running',
        message: '等待 YouTube 分块确认',
        transfer: null,
      },
    ],
    transfer: {
      measurement_version: 2,
      direction: 'upload',
      transfer_active: true,
      received_bytes: '1048576',
      total_bytes: '10485760',
      total_estimated: false,
      local_bytes: '2097152',
      speed_bps: 1048576,
      average_bps: 524288,
      eta_seconds: 16,
      updated_at: at,
      confirmed_at: at,
      retry: 0,
      retry_at: null,
      warning: false,
    },
    cleanup: null,
  };
}

test('完成行仅显示完成，全部与已发布筛选均精简，详情留在过程弹窗', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    process.steps = process.steps.map((step) => ({
      ...step,
      state: 'complete',
      ended_at: Date.now() / 1000,
    }));
    snapshot.jobs = [
      {
        ...previewJob('done-minimal', '完成行验收'),
        state: 'done',
        stage: 'complete',
        action: 'upload',
        message: '视频和封面已上传，发布设置已确认',
        process,
      },
    ];
  });
  await page.goto('/');
  for (const filtered of [false, true]) {
    if (filtered)
      await page
        .locator('.task-range')
        .getByRole('button', { name: /已发布/ })
        .click();
    const row = page.locator('.task-table tbody tr').first();
    const status = row.locator('.task-status-column');
    await expect(status).toHaveText('已发布');
    await expect(status.getByRole('region', { name: '任务进度' })).toHaveCount(0);
    await status.getByRole('button', { name: '查看执行过程', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '任务处理过程', exact: true });
    await expect(dialog).toContainText('视频和封面已上传，发布设置已确认');
    await expect(dialog.locator('.process-timeline > li')).toHaveCount(2);
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  }
});

test('列表通过过程弹窗查看实时记录且不撑高任务行，关闭归还焦点', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      {
        ...previewJob('dialog-live', '山野影像 · 正在上传'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        message: '正在上传视频，等待 YouTube 确认',
        process: processFixture(),
      },
    ];
  });
  await page.goto('/');
  const row = page.locator('.task-table tbody tr').first();
  await expect(page.getByRole('columnheader', { name: '状态', exact: true })).toBeVisible();
  const originalHeight = await row.evaluate((node) => node.getBoundingClientRect().height);
  const trigger = row
    .locator('.task-status-column')
    .getByRole('button', { name: '查看执行过程', exact: true });
  await expect(row.getByRole('region', { name: '任务进度' }).getByRole('button')).toHaveCount(0);
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '任务处理过程', exact: true });
  await page.screenshot({ path: test.info().outputPath('process-view.png') });
  await expect(dialog).toBeVisible();
  await expect(row.locator('.process-timeline')).toHaveCount(0);
  expect(await row.evaluate((node) => node.getBoundingClientRect().height)).toBe(originalHeight);
  await expect(dialog).toContainText('山野影像 · 正在上传');
  await expect(dialog.getByLabel('传输指标')).toContainText('本机已提交2 MiB');
  await expect(dialog.locator('.process-timeline > li')).toHaveCount(2);
  await page.evaluate(() => {
    const transfer = window.__publisherTest?.snapshot.jobs[0].process?.transfer;
    if (transfer) transfer.received_bytes = '3145728';
  });
  await expect(dialog.getByLabel('传输指标')).toContainText('发布平台已确认3 MiB / 10 MiB');
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
  const close = dialog.getByRole('button', { name: '关闭', exact: true });
  await close.focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30');
  const mutations = await page.evaluate(() =>
    window.__publisherTest?.calls.filter(({ command }) =>
      ['pause', 'run_job', 'run_batch'].includes(command),
    ),
  );
  expect(mutations).toEqual([]);
  expect(errors).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`过程弹窗完整显示长错误和八十次尝试，宽窄与缩放可关闭，${theme}主题`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      const process = processFixture();
      const message = '视频来源需要验证，当前下载器无法访问。请检查来源视频的访问条件。'.repeat(8);
      process.steps = Array.from({ length: 80 }, (_, index) => ({
        stage: index === 79 ? 'download' : 'uploading',
        state: index === 79 ? 'failed' : 'complete',
        started_at: 1793850000 + index * 60,
        ended_at: 1793850050 + index * 60,
        message: index === 79 ? message : '已完成',
        transfer: null,
      }));
      process.transfer = null;
      snapshot.jobs = [
        {
          ...previewJob('dialog-error', '长名称与错误验证 · '.repeat(12)),
          state: 'error',
          stage: 'download',
          action: 'resource_publish',
          message,
          process,
        },
      ];
    });
    await page.goto('/');
    const row = page.locator('.task-table tbody tr').first();
    await row.getByRole('button', { name: /^长名称与错误验证/ }).click();
    const trigger = page.locator('#job-history');
    const message = '视频来源需要验证，当前下载器无法访问。请检查来源视频的访问条件。'.repeat(8);
    await expect(page.getByRole('alert', { name: '任务失败原因' })).toHaveText(message);
    for (const size of [
      { width: 2560, height: 1100 },
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
      { width: 1024, height: 720 },
    ]) {
      await page.setViewportSize(size);
      await page.evaluate(
        (zoom) => (document.documentElement.style.zoom = zoom),
        size.width === 1024 ? '1.25' : '1',
      );
      const heading = page.getByRole('heading', { name: /^长名称与错误验证/ });
      const height = (await heading.boundingBox())?.height;
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: '执行记录', exact: true });
      await expect(dialog).toBeVisible();
      const steps = dialog.locator('.process-timeline > li');
      await expect(steps).toHaveCount(80);
      await expect(steps.last()).toContainText(message);
      expect((await heading.boundingBox())?.height).toBe(height);
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(
        await dialog
          .locator('.dialog-content')
          .evaluate(
            (node) => node.scrollWidth <= node.clientWidth && node.scrollHeight > node.clientHeight,
          ),
      ).toBe(true);
      await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport();
      await page.screenshot({
        path: test.info().outputPath(`process-error-${theme}-${size.width}.png`),
      });
      await dialog
        .locator('.dialog-content')
        .evaluate((node) => (node.scrollTop = node.scrollHeight));
      await expect(dialog.locator('.process-timeline > li').last()).toBeInViewport();
      await dialog.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
    expect(errors).toEqual([]);
  });
}

test('查看过程中暂停与完成实时回读，切换任务身份关闭旧弹窗', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      {
        ...previewJob('dialog-identity', '原任务'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        process: processFixture(),
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '查看执行过程', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '任务处理过程', exact: true });
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job?.process) {
      job.state = 'paused';
      job.message = '已暂停，原断点及文件保留';
      const step = job.process.steps.at(-1);
      if (step) {
        step.state = 'paused';
        step.ended_at = Date.now() / 1000;
      }
    }
  });
  await expect(dialog).toContainText('已暂停，原断点及文件保留');
  await expect(dialog.locator('.process-timeline > li').last()).toContainText('已暂停');
  await expect(dialog.getByLabel('传输指标')).toContainText('等待传输');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job?.process) {
      job.state = 'done';
      job.stage = 'complete';
      job.message = '发布核验完成';
      job.process.steps = job.process.steps.map((step) => ({
        ...step,
        state: 'complete',
        ended_at: Date.now() / 1000,
      }));
      job.process.cleanup = {
        state: 'scheduled',
        attempts: 0,
        due_at: Date.now() / 1000 + 86400,
        message: '24 小时后清理生成视频',
      };
    }
  });
  await expect(dialog).toContainText('发布核验完成');
  await expect(dialog.getByLabel('本地文件保留状态')).toContainText('24 小时');
  await expect(dialog.getByLabel('传输指标')).toHaveCount(0);
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) {
      job.id = 'dialog-other';
      job.title = '新的任务身份';
    }
  });
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '查看执行过程', exact: true }).click();
  await expect(dialog).toContainText('新的任务身份');
  await expect(dialog).not.toContainText('原任务');
  await dialog.getByRole('button', { name: '关闭弹窗', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('过程入口与状态标签合一，没有记录的任务只显示状态', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      {
        ...previewJob('column-running', '山野影像 · 正在处理'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        process: processFixture(),
      },
      {
        ...previewJob('column-paused', '海岸影像 · 已暂停'),
        state: 'paused',
        stage: 'uploading',
        action: 'upload',
        process: processFixture(),
      },
      {
        ...previewJob('column-empty', '待准备素材'),
        process: { steps: [], transfer: null, cleanup: null },
      },
    ];
  });
  await page.goto('/');
  for (const size of [
    { width: 2560, height: 1100 },
    { width: 1280, height: 900 },
    { width: 760, height: 560 },
  ]) {
    await page.setViewportSize(size);
    const cells = page.locator('.task-table tbody .task-status-column');
    await expect(cells).toHaveCount(3);
    const entries = cells.getByRole('button', { name: '查看执行过程', exact: true });
    await expect(entries).toHaveCount(2);
    await expect(entries.nth(0)).toBeVisible();
    await expect(entries.nth(1)).toBeVisible();
    const statusOf = (title: string) =>
      page.getByRole('row').filter({ hasText: title }).locator('.task-status-column');
    await expect(statusOf('山野影像').getByRole('button')).toHaveText('进行中');
    await expect(statusOf('海岸影像').getByRole('button')).toHaveText('需处理');
    await expect(statusOf('待准备素材').getByRole('button')).toHaveCount(0);
    await expect(statusOf('待准备素材')).toHaveText('待准备');
    await expect(cells.getByText('暂无记录', { exact: true })).toHaveCount(0);
    const positions = await cells.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().x),
    );
    expect(new Set(positions).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      await page.locator('.task-table').evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`process-column-${size.width}.png`) });
  }
  const trigger = page.getByRole('button', { name: '查看执行过程', exact: true }).first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '任务处理过程' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('下载总量估计明确标注约且未知接收量保持未知', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    if (process.transfer)
      Object.assign(process.transfer, {
        direction: 'download',
        total_bytes: '200',
        total_estimated: true,
        received_bytes: null,
        local_bytes: null,
        speed_bps: null,
        average_bps: null,
        eta_seconds: null,
      });
    snapshot.jobs = [
      {
        ...previewJob('process-estimate', '估算指标'),
        state: 'running',
        stage: 'download',
        action: 'download',
        process,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const metrics = page.getByRole('region', { name: '当前任务' }).getByLabel('传输指标');
  await expect(metrics).toContainText('未知 / 约 200 字节');
  await expect(metrics).toContainText('估算中');
  await expect(
    page.getByRole('region', { name: '当前任务' }).getByRole('progressbar'),
  ).not.toHaveAttribute('aria-valuenow');
});

test('旧后台提交平均值不会被当作服务端确认速度或预计剩余时间', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    if (process.transfer)
      Object.assign(process.transfer, {
        measurement_version: 1,
        average_bps: 999999999,
        eta_seconds: 1,
      });
    snapshot.jobs = [
      {
        ...previewJob('process-legacy', '旧观测兼容'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        process,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const metrics = page.getByRole('region', { name: '当前任务' }).getByLabel('传输指标');
  await expect(metrics).toContainText('平均确认速度采样中');
  await expect(metrics).toContainText('预计剩余传输估算中');
  await expect(metrics).not.toContainText('953.67');
});

test('全过程使用真实字节区分本机提交和服务端确认并保留完成标记', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      {
        ...previewJob('process-job', '全过程验收'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        progress: 9,
        progress_known: false,
        process: processFixture(),
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10');
  await expect(activity.getByLabel('传输指标')).toContainText('1 MiB / 10 MiB');
  await expect(activity.getByLabel('传输指标')).toContainText('2 MiB');
  await expect(activity.getByLabel('传输指标')).toContainText('1.00 MiB/s');
  await expect(page.getByRole('dialog', { name: '执行记录' })).toHaveCount(0);
  const expand = page.getByRole('button', { name: '执行记录', exact: true });
  await expand.focus();
  await page.keyboard.press('Enter');
  const history = page.getByRole('dialog', { name: '执行记录' });
  await expect(history.getByRole('region', { name: '完整处理过程' })).toBeVisible();
  await expect(history.locator('.process-timeline > li')).toHaveCount(2);
  await expect(history.locator('.process-timeline > li').first()).toContainText('已完成');
  await expect(history.locator('.process-timeline > li').last()).toContainText('进行中');
  for (const width of [760, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await history.screenshot({ path: test.info().outputPath(`process-${width}.png`) });
  }
});

test('确认进度增长时将空提交采样说明为暂无新增，保留独立均速和预计时间', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    if (process.transfer) process.transfer.speed_bps = 0;
    snapshot.jobs = [
      {
        ...previewJob('process-zero-sample', '提交采样与回执分别展示'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        process,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const metrics = page.getByRole('region', { name: '当前任务' }).getByLabel('传输指标');
  await expect(metrics).toContainText('本机提交速度暂无新增提交');
  await expect(metrics).toContainText('平均确认速度512.0 KiB/s');
  await expect(metrics).toContainText('预计剩余传输约 16 秒');
  await expect(metrics).not.toContainText('0.0 KiB/s');
  await page.evaluate(() => {
    const transfer = window.__publisherTest?.snapshot.jobs[0].process?.transfer;
    if (transfer) {
      transfer.received_bytes = '2097152';
      transfer.local_bytes = '3145728';
      transfer.speed_bps = 1048576;
    }
  });
  await expect(metrics).toContainText('发布平台已确认2 MiB / 10 MiB');
  await expect(metrics).toContainText('本机提交速度1.00 MiB/s');
  await expect(metrics).toContainText('平均确认速度512.0 KiB/s');
});

test('停滞和暂停保留计数并将未知估算保留为未知', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    if (process.transfer)
      Object.assign(process.transfer, {
        warning: true,
        speed_bps: null,
        eta_seconds: null,
        retry: 4,
      });
    snapshot.jobs = [
      {
        ...previewJob('process-warning', '停滞指标'),
        state: 'running',
        stage: 'uploading',
        action: 'upload',
        process,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(activity.getByRole('status')).toContainText('60 秒没有数据增长');
  await expect(activity).toContainText('估算中');
  await expect(activity).toContainText('已尝试连接恢复 4 次');
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) {
      job.state = 'paused';
      job.message = '已暂停';
    }
  });
  await expect(activity).toContainText('最后进度 10%');
  await expect(activity.getByRole('status')).toHaveCount(0);
  await expect(activity).not.toContainText('1.00 MiB/s');
});

test('发布成功后继续查看过程与24小时清理计划且历史无数据不补造步骤', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    process.steps = process.steps.map((step) => ({
      ...step,
      state: 'complete',
      ended_at: Date.now() / 1000,
    }));
    process.cleanup = {
      state: 'scheduled',
      attempts: 0,
      due_at: Date.now() / 1000 + 86400,
      message: '发布已核验，24 小时后清理本软件下载的视频，保留封面及所有记录。',
    };
    snapshot.jobs = [
      {
        ...previewJob('process-done', '完成任务'),
        state: 'done',
        stage: 'complete',
        action: 'upload',
        progress: 100,
        process,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  const history = page.getByRole('dialog', { name: '执行记录' });
  await expect(history.getByLabel('本地文件保留状态')).toContainText('24 小时');
  await expect(history.getByLabel('本地文件保留状态')).toContainText('预计清理时间');
  await expect(history.getByRole('progressbar')).toHaveCount(0);
  await expect(history.getByRole('region', { name: '完整处理过程' })).toContainText(
    '任务、发布结果和去重记录持续保留',
  );
});

for (const theme of ['light', 'dark'] as const) {
  test(`下载合并后保留真实计数并停止显示传输估算，${theme}主题`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      const process = processFixture();
      process.steps = [
        {
          stage: 'download',
          started_at: Date.now() / 1000 - 30,
          ended_at: null,
          state: 'running',
          message: '正在合并视频和音频',
          transfer: null,
        },
      ];
      if (process.transfer)
        Object.assign(process.transfer, {
          direction: 'download',
          transfer_active: false,
          received_bytes: '18446744073709551615',
          total_bytes: null,
          local_bytes: null,
          speed_bps: null,
          eta_seconds: null,
        });
      snapshot.jobs = [
        {
          ...previewJob('process-merge', '下载合并'),
          state: 'running',
          stage: 'download',
          action: 'download',
          message: '正在合并视频和音频',
          process,
        },
      ];
    });
    await page.goto('/');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    const activity = page
      .getByRole('region', { name: '当前任务' })
      .getByRole('region', { name: '任务进度' });
    await expect(activity).toContainText('估算中');
    await expect(activity).not.toContainText('1.00 MiB/s');
    await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    await page.getByRole('button', { name: '执行记录', exact: true }).click();
    const history = page.getByRole('dialog', { name: '执行记录' });
    for (const width of [760, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await history.screenshot({ path: test.info().outputPath(`process-${theme}-${width}.png`) });
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`three-module process layout ${theme}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [
        {
          ...previewJob('polish-process', '山野影像 · 完整处理过程'),
          state: 'running',
          stage: 'uploading',
          action: 'upload',
          process: processFixture(),
        },
      ];
    });
    await page.goto('/');
    await page.setViewportSize({ width: 1280, height: 900 });
    const row = page.locator('.task-table tbody tr').first();
    await expect(row.getByLabel('传输指标')).toContainText('1 MiB / 10 MiB');
    expect(await row.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(220);
    await page.screenshot({
      path: `${process.env.VP_UI_EVIDENCE ?? 'artifacts/three-module-ui-20261104/after'}/workbench-${theme}.png`,
    });
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    const activity = page
      .getByRole('region', { name: '当前任务' })
      .getByRole('region', { name: '任务进度' });
    await page.getByRole('button', { name: '执行记录', exact: true }).click();
    const history = page.getByRole('dialog', { name: '执行记录' });
    for (const size of [
      { width: 2560, height: 1100 },
      { width: 1280, height: 900 },
      { width: 1024, height: 720 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(size);
      await page.locator('main').evaluate((el) => {
        el.scrollTop = 0;
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `${process.env.VP_UI_EVIDENCE ?? 'artifacts/three-module-ui-20261104/after'}/process-${theme}-${size.width}.png`,
        fullPage: true,
      });
    }
    expect(errors).toEqual([]);
  });
}

test('准备任务展开全过程时只展示实际步骤并兼容旧后台', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const process = processFixture();
    process.steps = [
      process.steps[0],
      {
        stage: 'text',
        started_at: Date.now() / 1000 - 5,
        ended_at: null,
        state: 'running',
        message: '正在生成标题和简介',
        transfer: null,
      },
    ];
    process.transfer = null;
    snapshot.jobs = [
      {
        ...previewJob('prepare-process', '准备过程'),
        state: 'running',
        stage: 'text',
        stage_index: 3,
        action: 'prepare',
        process,
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  const history = page.getByRole('dialog', { name: '执行记录' });
  await expect(history.locator('.process-timeline > li')).toHaveCount(2);
  await expect(history.locator('.activity-steps')).toHaveCount(0);
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) job.process = { steps: [], transfer: null, cleanup: null };
  });
  await expect(history.locator('.activity-steps > li')).toHaveCount(0);
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) job.stage_count = 4;
  });
  await expect(history.locator('.activity-steps > li')).toHaveCount(4);
});
