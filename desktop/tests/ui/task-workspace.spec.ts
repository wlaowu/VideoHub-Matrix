import { expect, test, type Page } from '@playwright/test';
import type { JobView } from '../../contracts/publisher';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import images from '../../contracts/fixtures/image-compatibility.json' with { type: 'json' };

const draft = {
  ...previewJob('1'.repeat(32), '山间的清晨｜第一集'),
  video_available: true,
  cover_available: false,
};
const ready = {
  ...previewJob('2'.repeat(32), '海岸线上的来信｜第二集'),
  state: 'ready',
  video_available: true,
  cover_available: true,
  cover_path: 'C:/synthetic/cover.jpg',
} satisfies JobView;
const failed = {
  ...previewJob('3'.repeat(32), '黄昏时分的故事'),
  state: 'error',
  action: 'download',
  message: '连接超时，保留已接收的下载内容。',
} satisfies JobView;
const done = {
  ...previewJob('4'.repeat(32), '穿过城市的风'),
  state: 'done',
  youtube_id: 'ABCDEFGHIJK',
} satisfies JobView;
const active = {
  ...previewJob('5'.repeat(32), '沿河拍摄的纪录片'),
  state: 'running',
  stage: 'download',
  progress: 43,
  progress_known: true,
} satisfies JobView;

async function open(page: Page, jobs: JobView[], youtube = false) {
  await installBridge(page, true, (snapshot) => {
    if (youtube) snapshot.account.workspace_provider = 'youtube';
    snapshot.workspace_features.push(
      'publish_preflight_v1',
      'local_workspace_v1',
      'publication_copy_v1',
    );
    snapshot.jobs = jobs;
    if (!snapshot.settings) throw Error('settings');
    snapshot.settings.channels = [
      { id: 'UC-test', name: '蓝调纪实频道', account_id: 'test-account', account_label: '' },
    ];
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
}

function row(page: Page, job: JobView) {
  return page.getByRole('row').filter({ hasText: job.title });
}

test('行内准备、发布、重试、暂停和 Studio 分别调用对应桥接并刷新状态', async ({ page }) => {
  await open(page, [{ ...draft, archived: true }, ready, failed, done, active]);
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', (command: string, args?: { id?: string; action?: string }) => {
      if (command === 'run_job') {
        const job = window.__publisherTest!.snapshot.jobs.find((item) => item.id === args?.id);
        if (!job || job.archived) throw Error('需要先解封原任务');
        job.state = 'queued';
      }
      return Reflect.apply(invoke, bridge, [command, args]);
    });
  });
  await expect(page.getByRole('columnheader')).toHaveCount(7);
  await expect(row(page, draft)).toContainText('待准备');
  await row(page, draft).getByRole('button', { name: '准备素材', exact: true }).click();
  await expect(row(page, draft)).toContainText('进行中');
  await row(page, ready).getByRole('button', { name: '发布', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认发布到 YouTube' });
  await expect(dialog).toContainText('蓝调纪实频道');
  await dialog.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(row(page, ready)).toContainText('进行中');
  await row(page, failed).getByRole('button', { name: '重试', exact: true }).click();
  await expect(row(page, failed)).toContainText('进行中');
  await row(page, active).getByRole('button', { name: '暂停', exact: true }).click();
  await expect(row(page, active)).toContainText('需处理');
  await row(page, done).getByRole('button', { name: 'Studio', exact: true }).click();
  const calls = await page.evaluate(() => window.__publisherTest!.calls);
  expect(
    calls.filter(({ command }) =>
      ['archive_jobs', 'run_job', 'confirm_task_publish', 'pause', 'open_youtube'].includes(
        command,
      ),
    ),
  ).toEqual([
    { command: 'archive_jobs', args: { ids: [draft.id], archived: false } },
    { command: 'run_job', args: { id: draft.id, action: 'prepare' } },
    {
      command: 'confirm_task_publish',
      args: {
        jobs: [expect.objectContaining({ job_id: ready.id })],
        sessionScope: 'synthetic-session-scope',
      },
    },
    { command: 'run_job', args: { id: failed.id, action: 'download' } },
    { command: 'pause', args: {} },
    { command: 'open_youtube', args: { id: done.id } },
  ]);
});

test('混选待准备和待发布任务，批量操作各提交一项，保留未执行的选择', async ({ page }) => {
  await open(page, [draft, ready]);
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(
      bridge,
      'invoke',
      async (command: string, args?: { ids?: string[]; action?: string }) => {
        if (command !== 'run_batch') return Reflect.apply(invoke, bridge, [command, args]);
        const state = window.__publisherTest!;
        state.calls.push({ command, args });
        const jobs = state.snapshot.jobs.filter((job) => args?.ids?.includes(job.id));
        if (args?.action === 'upload' && jobs.some((job) => !job.rights || !job.reviewed))
          throw Error('missing approval');
        jobs.forEach((job) => {
          job.state = 'queued';
        });
        return jobs.length;
      },
    );
  });
  await row(page, draft).getByRole('checkbox').check();
  await row(page, ready).getByRole('checkbox').check();
  const prepare = page.getByRole('button', { name: '批量准备 (1)', exact: true });
  const upload = page.getByRole('button', { name: '批量发布 (1)', exact: true });
  await expect(page.getByRole('button', { name: '批量重试 (0)', exact: true })).toBeDisabled();
  await expect(prepare).toBeEnabled();
  await expect(upload).toBeEnabled();
  await prepare.click();
  const prepareDialog = page.getByRole('dialog', { name: '确认批量准备' });
  await expect(prepareDialog).toContainText('将执行符合条件的 1 项（跳过其余 1 项）');
  await prepareDialog.getByRole('button', { name: '开始执行' }).click();
  await expect(row(page, draft)).toContainText('进行中');
  await expect(row(page, ready).getByRole('checkbox')).toBeChecked();
  await row(page, draft).getByRole('checkbox').check();
  await upload.click();
  const publishDialog = page.getByRole('dialog', { name: '确认批量发布到 YouTube' });
  await expect(publishDialog).toContainText('将执行符合条件的 1 项（跳过其余 1 项）');
  await expect(publishDialog).toContainText(ready.title);
  await expect(publishDialog).toContainText('蓝调纪实频道 · 私享');
  await expect(publishDialog).not.toContainText(draft.title);
  await publishDialog.getByRole('button', { name: '确认发布' }).click();
  await expect(row(page, ready)).toContainText('进行中');
  const calls = await page.evaluate(() =>
    window.__publisherTest!.calls.filter(
      ({ command }) => command === 'run_batch' || command === 'confirm_task_publish',
    ),
  );
  expect(calls.map(({ args }) => args)).toEqual([
    { ids: [draft.id], action: 'prepare' },
    {
      jobs: [expect.objectContaining({ job_id: ready.id })],
      sessionScope: 'synthetic-session-scope',
    },
  ]);
});

test('批量发布预览不改批准字段，取消后也不提交', async ({ page }) => {
  const second = { ...ready, id: '6'.repeat(32), name: '第二条.mp4', title: '第二条' };
  await open(page, [ready, second]);
  await page.getByLabel('选择当前页任务').check();
  await page.getByRole('button', { name: '批量发布 (2)' }).click();
  const dialog = page.getByRole('dialog', { name: '确认批量发布到 YouTube' });
  await expect(dialog).toContainText(ready.title);
  await expect(dialog).toContainText(second.title);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  const { jobs, calls } = await page.evaluate(() => ({
    jobs: window.__publisherTest!.snapshot.jobs,
    calls: window.__publisherTest!.calls.map((call) => call.command),
  }));
  expect(jobs).toEqual([
    expect.objectContaining({ rights: false, reviewed: false, state: 'ready' }),
    expect.objectContaining({ rights: false, reviewed: false, state: 'ready' }),
  ]);
  expect(calls.filter((command) => command === 'preview_task_publish')).toHaveLength(2);
  expect(
    calls.filter((command) =>
      [
        'archive_jobs',
        'save_job',
        'publisher_publication',
        'confirm_task_publish',
        'run_batch',
        'run_job',
      ].includes(command),
    ),
  ).toEqual([]);
});

test('批量预览遇到阻塞项直接定位该任务，其他成员也不入队', async ({ page }) => {
  const second = { ...ready, id: '6'.repeat(32), name: '第二条.mp4', title: '第二条' };
  await open(page, [ready, second]);
  await page.evaluate((id) => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    bridge.invoke = (command: string, args?: { id?: string }) => {
      if (command === 'preview_task_publish' && args?.id === id)
        return Promise.resolve({
          ready: false,
          blocker: {
            target: 'content',
            code: 'publish_validation',
            message: '本地视频尚未就绪，请重新定位。',
          },
        });
      return original.call(bridge, command, args);
    };
  }, second.id);
  await page.getByLabel('选择当前页任务').check();
  await page.getByRole('button', { name: '批量发布 (2)' }).click();
  await expect(page.getByLabel('上传前检查')).toContainText('本地视频尚未就绪');
  await expect(page.getByRole('dialog', { name: '确认批量发布到 YouTube' })).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(({ command }) =>
        ['confirm_task_publish', 'run_batch', 'run_job', 'save_job'].includes(command),
      ),
    ),
  ).toEqual([]);
});

for (const jobs of [[], [ready]]) {
  test(`2.0 工作台仅从资源库创建任务（${jobs.length} 条）`, async ({ page }) => {
    await open(page, jobs, true);
    await expect(page.getByRole('button', { name: '去资源库选片' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /添加视频链接|导入本地视频|文件清理记录/ }),
    ).toHaveCount(0);
  });
}

test('混选上传断点和下载失败只批量重试下载，原行恢复上传须确认', async ({ page }) => {
  const checkpoint = {
    ...ready,
    upload_locked: true,
    state: 'paused',
    action: 'upload',
  } satisfies JobView;
  await open(page, [checkpoint, failed]);
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    bridge.invoke = (command: string, args?: { ids?: string[]; action?: string }) => {
      if (command === 'run_batch' && args?.action === 'resume') {
        window.__publisherTest!.calls.push({ command, args });
        return Promise.resolve(args.ids?.length);
      }
      return original.call(bridge, command, args);
    };
  });
  await page.getByLabel('选择当前页任务').check();
  await page.getByRole('button', { name: '批量重试 (1)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '开始执行' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((call) => call.command === 'run_batch'),
    ),
  ).toEqual([{ command: 'run_batch', args: { ids: [failed.id], action: 'resume' } }]);
  const resume = row(page, checkpoint).getByRole('button', { name: '核对后继续发布' });
  await resume.click();
  const dialog = page.getByRole('dialog', { name: '确认发布到 YouTube' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((call) =>
        ['confirm_task_publish', 'save_job', 'run_job'].includes(call.command),
      ),
    ),
  ).toEqual([]);
  await resume.click();
  await dialog.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((call) => call.command === 'confirm_task_publish'),
    ),
  ).toEqual([
    {
      command: 'confirm_task_publish',
      args: {
        jobs: [expect.objectContaining({ job_id: checkpoint.id })],
        sessionScope: 'synthetic-session-scope',
      },
    },
  ]);
});

test('旧归档草稿直接编辑，解封只发生在首次实际保存之前', async ({ page }) => {
  await open(page, [{ ...draft, archived: true }]);
  await row(page, draft).getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByLabel('发布标题')).toHaveValue(draft.title);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some(({ command }) => command === 'archive_jobs'),
    ),
  ).toBe(false);
  for (const title of ['第一个修改', '第二个修改']) {
    const field = page.getByLabel('发布标题');
    const save = page.getByRole('button', { name: '保存草稿' });
    await expect(field).toBeEditable();
    await field.fill(title);
    await expect(save).toBeEnabled();
    await save.click();
    await expect
      .poll(() => page.evaluate(() => window.__publisherTest!.snapshot.jobs[0].title))
      .toBe(title);
    await expect(field).toBeEditable();
    await expect(save).toBeDisabled();
  }
  const calls = await page.evaluate(() =>
    window.__publisherTest!.calls.filter(({ command }) =>
      ['archive_jobs', 'save_job'].includes(command),
    ),
  );
  expect(calls.map(({ command }) => command)).toEqual(['archive_jobs', 'save_job', 'save_job']);
});

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 760, height: 560 },
  ]) {
    test(`截图复核 ${theme} ${viewport.width}×${viewport.height}`, async ({ page }, info) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setViewportSize(viewport);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await open(page, [ready, draft, active, failed, done]);
      await page.evaluate((image) => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
        const invoke = Reflect.get(bridge, 'invoke');
        Reflect.set(bridge, 'invoke', (command: string, args?: { id?: string }) =>
          command === 'preview' && args?.id === '2'.repeat(32)
            ? Promise.resolve('data:image/jpeg;base64,' + image)
            : Reflect.apply(invoke, bridge, [command, args]),
        );
      }, images.cases[0].jpeg_base64);
      await page.evaluate(() => document.fonts.ready);
      const noOverflow = async () =>
        expect(
          await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true);
      const screenshot = (name: string) =>
        page.screenshot({
          path: info.outputPath(`${theme}-${viewport.width}-${name}.png`),
          animations: 'disabled',
        });
      await expect(page.getByRole('columnheader')).toHaveCount(7);
      await noOverflow();
      await screenshot('list');
      await row(page, ready).getByRole('button', { name: '编辑', exact: true }).click();
      await expect(page.getByLabel('发布标题')).toBeVisible();
      const columns = await page
        .locator('.editor-body')
        .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
      expect(columns).toBe(viewport.width < 920 ? 1 : 2);
      await noOverflow();
      await screenshot('detail');
      await page.getByRole('button', { name: '返回任务列表' }).click();
      await page.evaluate(() => {
        window.__publisherTest!.snapshot.jobs = [];
      });
      await expect(page.getByRole('heading', { name: '还没有创作任务' })).toBeVisible();
      await noOverflow();
      await screenshot('empty');
      await page.evaluate(() => {
        document.documentElement.style.zoom = '1.25';
      });
      await noOverflow();
      expect(errors).toEqual([]);
    });
  }
}

test('2.0 列表和批量一键处理直接入队，空成品只标片源准备', async ({ page }) => {
  const original = {
    id: 'AAAAAAAAAAA',
    url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
    title: '手选原片',
    description: '采集原片',
    thumbnail: '',
    published_at: '',
    fetched_at: '',
  };
  const jobs = [
    {
      ...draft,
      title: '',
      description: '',
      name: '第一条手选原片',
      resource: original,
      video_available: false,
    },
    {
      ...failed,
      title: '',
      description: '',
      name: '第二条手选原片',
      resource: { ...original, id: 'BBBBBBBBBBB' },
      state: 'draft' as const,
      video_available: false,
    },
  ];
  await open(page, jobs, true);
  const first = page.getByRole('row').filter({ hasText: '第一条手选原片' });
  await expect(first).toContainText('1/6 片源准备');
  await first.getByRole('button', { name: '一键处理', exact: true }).click();
  await expect(first.getByRole('button', { name: '暂停', exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '选择当前页任务' }).check();
  await page.getByRole('button', { name: '批量处理并发布 (1)', exact: true }).click();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: '第二条手选原片' })
      .getByRole('button', { name: '暂停', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const calls = await page.evaluate(() =>
    window
      .__publisherTest!.calls.filter((c) => c.command === 'publish_manual_tasks')
      .map((c) => c.args),
  );
  expect(calls).toEqual(
    jobs.map(({ id }) => ({ ids: [id], sessionScope: 'synthetic-session-scope' })),
  );
});
