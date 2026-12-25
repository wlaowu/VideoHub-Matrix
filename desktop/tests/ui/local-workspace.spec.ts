import { expect, test, type Page } from '@playwright/test';
import type {
  LocalImportRequest,
  LocalVideoInbox,
  DeletedJob,
} from '../../contracts/local-workspace';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

const id = 'a'.repeat(32);
const candidateId = 'b'.repeat(32);
async function install(page: Page, options: { missing?: boolean; template?: boolean } = {}) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('local_workspace_v1');
    snapshot.jobs = [
      {
        ...previewJob(id, '本地视频测试'),
        video_available: !options.missing,
        publication_required: options.template ?? false,
      },
    ];
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toBeVisible();
  await page.evaluate((id) => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('bridge');
    const original: unknown = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('invoke');
    const state = window.__publisherTest;
    if (!state) throw Error('state');
    const file = {
      path: 'C:\\synthetic\\output\\cover.jpg',
      folder: 'C:\\synthetic\\output',
      size: 512,
      modified: '100',
      sha256: 'synthetic',
      state: 'pending',
      message: '',
      attempts: 0,
    };
    const records: DeletedJob[] = [];
    Reflect.set(
      bridge,
      'invoke',
      async (
        command: string,
        args: {
          ids?: string[];
          id?: string;
          token?: string;
          cleanup?: boolean;
        } = {},
      ) => {
        if (
          ![
            'deletion_preview',
            'delete_jobs',
            'deleted_jobs',
            'retry_deleted_cleanup',
            'reselect_video',
          ].includes(command)
        ) {
          if (command === 'run_job' && Reflect.get(window, '__localRunFails'))
            throw { code: 'operation_failed', message: '生成失败，请重试。' };
          return Reflect.apply(original, bridge, [command, args]);
        }
        state.calls.push({ command, args });
        if (command === 'deletion_preview') {
          const lockedId: unknown = Reflect.get(window, '__deleteLockedId');
          if (
            Reflect.get(window, '__deleteLocked') ||
            (typeof lockedId === 'string' && args.ids?.includes(lockedId))
          )
            throw { code: 'delete_locked', message: '请先暂停并核对上传结果。' };
          return {
            ids: args.ids,
            names: args.ids?.map(
              (id) => state.snapshot.jobs.find((job) => job.id === id)?.title ?? '未命名任务',
            ),
            files: [file],
            token: 'synthetic-token',
          };
        }
        if (command === 'delete_jobs') {
          if (Reflect.get(window, '__delayDelete'))
            await new Promise<void>((resolve) => Reflect.set(window, '__releaseDelete', resolve));
          if (Reflect.get(window, '__deleteFailure'))
            throw { code: 'operation_failed', message: '删除未完成，请重试。' };
          state.snapshot.jobs = state.snapshot.jobs.filter((j) => !args.ids?.includes(j.id));
          const record: DeletedJob = {
            id,
            name: '本地视频测试',
            deleted_at: 1,
            deletion_token: 'synthetic-token',
            files: args.cleanup
              ? [{ ...file, state: 'failed', message: '文件暂时无法清理，已保留。', attempts: 1 }]
              : [],
          };
          records.push(record);
          return { deleted: 1, records: [record] };
        }
        if (command === 'deleted_jobs') return structuredClone(records);
        if (command === 'retry_deleted_cleanup') {
          const record = records.find((r) => r.id === args.id);
          if (!record) throw Error('record');
          record.files.forEach((f) => {
            f.state = 'cleaned';
            f.message = '已清理';
          });
          return structuredClone(record);
        }
        if (command === 'reselect_video') {
          const job = state.snapshot.jobs.find((j) => j.id === args.id);
          if (!job) throw Error('job');
          job.video_path = 'C:\\synthetic\\replacement.mp4';
          job.video_available = true;
          return Object.fromEntries(
            Object.entries(job).filter(
              ([key]) =>
                !['upload_locked', 'process', 'video_available', 'cover_available'].includes(key),
            ),
          );
        }
        throw Error('unhandled command');
      },
    );
  }, id);
}

async function openDelete(page: Page) {
  await page.locator('.task-row-more').click();
  await page.getByRole('menuitem', { name: '删除任务', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '删除所选任务？' });
  await expect(dialog.getByLabel('同时清理软件生成的文件')).toBeVisible();
  return dialog;
}

test('one unresolved upload does not block deleting other selected tasks', async ({ page }) => {
  await install(page);
  await page.evaluate((blockedId) => {
    const state = window.__publisherTest;
    if (!state) throw Error('bridge');
    state.snapshot.jobs.push({
      ...state.snapshot.jobs[0],
      id: blockedId,
      name: '待核对上传',
      title: '待核对上传',
      youtube_id: 'BBBBBBBBBBB',
      upload_locked: true,
      state: 'error',
    });
    Reflect.set(window, '__deleteLockedId', blockedId);
  }, candidateId);
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toHaveCount(2);
  await page.getByLabel('选择当前页任务', { exact: true }).check();
  await page.getByRole('button', { name: '删除所选 (2)', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '删除所选任务？' });
  await expect(dialog.getByRole('region', { name: '暂不可删除的任务' })).toContainText(
    '待核对上传',
  );
  await expect(dialog.getByText('将删除 1 项任务，来源防重与已发布记录继续保留。')).toBeVisible();
  await dialog.getByRole('button', { name: '删除可删除的 1 项', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.find((call) => call.command === 'delete_jobs')?.args,
    ),
  ).toMatchObject({ ids: [id], cleanup: false });
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toHaveCount(1);
  await expect(page.getByText('待核对上传', { exact: true }).first()).toBeVisible();
});
test('deletion defaults to keeping files, focuses cancel and returns focus', async ({ page }) => {
  await install(page);
  const dialog = await openDelete(page);
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await expect(dialog.getByLabel('同时清理软件生成的文件')).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.locator('.task-row-more')).toBeFocused();
  const reopened = await openDelete(page);
  await reopened.getByRole('button', { name: '删除任务', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeFocused();
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.find((c) => c.command === 'delete_jobs')?.args,
    ),
  ).toMatchObject({ cleanup: false, ids: [id] });
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toHaveCount(0);
});

test('deletion validation and failures keep the dialog and selection', async ({ page }) => {
  await install(page);
  await page.evaluate(() => Reflect.set(window, '__deleteFailure', true));
  const dialog = await openDelete(page);
  await dialog.getByRole('button', { name: '删除任务', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('删除未完成');
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toHaveCount(1);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.evaluate(() => Reflect.set(window, '__deleteLocked', true));
  await page.locator('.task-row-more').click();
  await page.getByRole('menuitem', { name: '删除任务', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('请先暂停');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: '删除任务', exact: true }),
  ).toBeDisabled();
});

test('partial cleanup reports actual results and supports retry', async ({ page }) => {
  await install(page);
  const dialog = await openDelete(page);
  await dialog.getByLabel('同时清理软件生成的文件').check();
  await expect(dialog.locator('.cleanup-files')).toContainText('cover.jpg');
  await dialog.getByRole('button', { name: '删除任务', exact: true }).click();
  const history = page.getByRole('dialog', { name: '文件清理记录' });
  await expect(history).toContainText('任务已删除');
  await history.getByRole('button', { name: '完成', exact: true }).click();
  const retry = page.getByRole('button', { name: '有残留文件未完成清理 · 查看并重试' });
  await expect(retry).toBeVisible();
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await retry.click();
  await history.getByRole('button', { name: '重试清理' }).click();
  await expect(history).toContainText('已清理');
  await history.getByRole('button', { name: '完成', exact: true }).click();
  await expect(retry).toHaveCount(0);
});

test('deletion locks closing while committing and ignores repeated clicks', async ({ page }) => {
  await install(page);
  await page.evaluate(() => Reflect.set(window, '__delayDelete', true));
  const dialog = await openDelete(page);
  await dialog.getByRole('button', { name: '删除任务', exact: true }).click();
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'delete_jobs').length,
    ),
  ).toBe(1);
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__releaseDelete');
    if (typeof release !== 'function') throw Error('release');
    release();
  });
  await expect(dialog).toHaveCount(0);
});

test('storage shows only the output directory', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await expect(page.getByText('本地视频导入目录', { exact: true })).toHaveCount(0);
  await expect(page.getByText('下载与生成文件保存目录', { exact: true })).toBeVisible();
});

test('AI overwrite confirmation keeps draft and remains open on failure', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await page.getByLabel('发布标题', { exact: true }).fill('保留草稿');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await page.evaluate(() => Reflect.set(window, '__localRunFails', true));
  await page.getByRole('button', { name: '生成文案', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认更新已有素材' });
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'run_job').length,
    ),
  ).toBe(0);
  await dialog.getByRole('button', { name: '继续更新' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('生成失败');
  await expect(page.locator('[role="alert"]')).toHaveCount(1);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('发布标题', { exact: true })).toHaveValue('保留草稿');
});

for (const theme of ['light', 'dark'] as const) {
  test(`directory and delete dialog ${theme} fit wide narrow and short windows`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await install(page);
    for (const [width, height] of [
      [2560, 1380],
      [1280, 900],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.getByRole('button', { name: '去资源库选片', exact: true })).toBeVisible();
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(`local-list-${theme}-${width}.png`),
        fullPage: true,
      });
    }
    const dialog = await openDelete(page);
    await dialog.getByLabel('同时清理软件生成的文件').check();
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath(`deletion-${theme}.png`), fullPage: true });
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    expect(errors).toEqual([]);
  });
}
