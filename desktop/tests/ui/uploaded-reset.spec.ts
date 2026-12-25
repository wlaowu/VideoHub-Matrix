import { expect, test, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import { chooseOption } from '../controls';

async function install(page: Page, outcome: 'success' | 'present' = 'success', openEditor = true) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push(
      'missing_uploaded_reset_v1',
      'task_recovery_v1',
      'local_workspace_v1',
    );
    snapshot.jobs = [
      {
        ...previewJob('a'.repeat(32), '已上传视频恢复验收'),
        state: 'error',
        stage: 'uploaded',
        action: 'upload',
        youtube_id: 'ABCDEFGHIJK',
        upload_locked: true,
        error_code: 'youtube_video_pending',
        message: '原视频资料暂不可核对。',
      },
    ];
  });
  await page.goto('/');
  await page.evaluate((outcome) => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('bridge');
    const original: unknown = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('invoke');
    Reflect.set(bridge, 'invoke', async (name: string, args: Record<string, unknown> = {}) => {
      if (name !== 'reset_upload') return Reflect.apply(original, bridge, [name, args]);
      const state = window.__publisherTest;
      if (!state) throw Error('snapshot');
      state.calls.push({ command: name, args });
      if (outcome === 'present')
        throw { code: 'validation', message: '原视频仍存在，未解除关联。' };
      Object.assign(state.snapshot.jobs[0], {
        youtube_id: '',
        upload_locked: false,
        state: 'draft',
        stage: '',
        reviewed: false,
        error_code: '',
        message: '旧视频关联已解除。',
      });
      return '旧视频关联已解除。';
    });
  }, outcome);
  if (openEditor) {
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    await page.getByRole('button', { name: '核对上传结果', exact: true }).click();
  }
}

test('已保存视频ID仍可显式解除缺失关联，必须核对标题与Studio，且不自动上传', async ({ page }) => {
  await install(page);
  const dialog = page.getByRole('dialog', { name: '核对上传结果' });
  await expect(dialog).toContainText('ABCDEFGHIJK');
  for (const width of [1280, 760]) {
    await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport();
    await dialog.screenshot({ path: test.info().outputPath(`uploaded-reset-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(dialog.getByLabel('已上传视频的 ID 或链接')).toHaveCount(0);
  await dialog.getByRole('button', { name: '解除旧视频关联', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Studio');
  await dialog.getByLabel('我已在 Studio 人工核对，确认该视频不存在。').check();
  await dialog.getByRole('button', { name: '解除旧视频关联', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('完整任务标题');
  await dialog.getByLabel('完整任务标题（解除旧关联时填写）').fill('已上传视频恢复验收');
  await dialog.getByRole('button', { name: '解除旧视频关联', exact: true }).click();
  await expect(dialog).toContainText('不会自动');
  await dialog.getByRole('button', { name: '确认解除旧关联', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'reset_upload').length,
    ),
  ).toBe(1);
  expect(
    await page.evaluate(() => window.__publisherTest?.calls.some((c) => c.command === 'run_job')),
  ).toBe(false);
});

test('解除失败保留输入和确认，不产生全局重复弹框', async ({ page }) => {
  await install(page, 'present');
  const dialog = page.getByRole('dialog', { name: '核对上传结果' });
  await dialog.getByLabel('我已在 Studio 人工核对，确认该视频不存在。').check();
  await dialog.getByLabel('完整任务标题（解除旧关联时填写）').fill('已上传视频恢复验收');
  await dialog.getByRole('button', { name: '解除旧视频关联', exact: true }).click();
  await dialog.getByRole('button', { name: '确认解除旧关联', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('原视频仍存在');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(dialog.getByLabel('完整任务标题（解除旧关联时填写）')).toHaveValue(
    '已上传视频恢复验收',
  );
  await expect(dialog.getByLabel('我已在 Studio 人工核对，确认该视频不存在。')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '核对上传结果', exact: true })).toBeFocused();
});

async function installRetainedDeletion(page: Page, failOnce = false) {
  await install(page, 'success', false);
  await page.evaluate((failOnce) => {
    const state = window.__publisherTest;
    if (!state) throw Error('snapshot');
    state.snapshot.workspace_features.push('retained_upload_deletion_v1');
    state.snapshot.settings.google_accounts = [
      { id: 'test-account', label: '原账号', state: 'disconnected', updated_at: 1, channels: [] },
    ];
    state.snapshot.settings.channels = [];
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('bridge');
    const original: unknown = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('invoke');
    Reflect.set(bridge, 'invoke', async (name: string, args: Record<string, unknown> = {}) => {
      if (
        ![
          'deletion_preview',
          'retained_upload_deletion_preview',
          'delete_jobs_retaining_upload',
          'remove_google',
        ].includes(name)
      )
        return Reflect.apply(original, bridge, [name, args]);
      state.calls.push({ command: name, args });
      if (name === 'retained_upload_deletion_preview')
        return {
          ids: args.ids,
          names: ['已上传视频恢复验收'],
          files: [],
          token: 'synthetic-retained-upload-consent',
        };
      if (name === 'delete_jobs_retaining_upload') {
        if (failOnce) {
          failOnce = false;
          throw {
            code: 'secure_storage_unavailable',
            message: '上传记录未能安全保留，任务没有删除，请重试。',
          };
        }
        state.snapshot.jobs = state.snapshot.jobs.filter(
          (job) => !Array.isArray(args.ids) || !args.ids.includes(job.id),
        );
        return { deleted: Array.isArray(args.ids) ? args.ids.length : 0, records: [] };
      }
      if (name === 'remove_google') {
        if (
          state.snapshot.jobs.some(
            (job) => job.upload_locked && job.google_account_id === args.account,
          )
        )
          throw { code: 'google_upload_pending', message: '该账号仍有未完成的上传记录。' };
        state.snapshot.settings.google_accounts = state.snapshot.settings.google_accounts.filter(
          (account) => account.id !== args.account,
        );
        return null;
      }
      throw {
        code: 'delete_locked',
        message: '该任务保留了待核对的上传记录，请先核对原视频及上传结果，再删除任务。',
      };
    });
  }, failOnce);
}

test('断开原账号的待核对上传有独立的本机删除出口，不要求先重新授权', async ({ page }) => {
  await installRetainedDeletion(page, true);
  await page
    .getByRole('checkbox', { name: '选择任务：已上传视频恢复验收.mp4', exact: true })
    .check();
  await page.getByRole('button', { name: /^删除所选/ }).click();
  const dialog = page.getByRole('dialog', { name: '删除所选任务？' });
  await expect(
    dialog.getByRole('button', { name: '保留上传记录并删除本机任务', exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '保留上传记录并删除本机任务', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '仅删除本机任务？' });
  const remove = confirmation.getByRole('button', { name: '确认删除本机任务', exact: true });
  await expect(remove).toBeDisabled();
  await confirmation.getByRole('checkbox').check();
  await remove.click();
  await expect(confirmation.getByRole('alert')).toContainText('任务没有删除');
  await expect(confirmation.getByRole('checkbox')).toBeChecked();
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.jobs.length)).toBe(1);
  await expect(confirmation.getByRole('button', { name: '取消', exact: true })).toBeEnabled();
  await confirmation.getByRole('checkbox').focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '保留上传记录并删除本机任务', exact: true }).click();
  await confirmation.getByRole('checkbox').check();
  for (const width of [1280, 760]) {
    await page.setViewportSize({ width, height: width === 760 ? 600 : 900 });
    expect(await confirmation.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(remove).toBeInViewport();
    await confirmation.screenshot({
      path: test.info().outputPath(`retained-deletion-${width}.png`),
    });
  }
  await remove.click();
  await expect(confirmation).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.jobs.length)).toBe(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) =>
        ['reset_upload', 'run_job', 'remove_google'].includes(call.command),
      ),
    ),
  ).toBe(false);
});

test('账号移除可直接处理原账号的待核对任务，再移除账号，不触碰新账号', async ({ page }) => {
  await installRetainedDeletion(page);
  await page.evaluate(() => {
    const state = window.__publisherTest;
    if (!state?.snapshot.settings) throw Error('snapshot');
    const settings = state.snapshot.settings;
    const original = settings.google_accounts[0];
    original.channels = [
      {
        id: 'UC-original',
        name: '原发布频道',
        account_id: original.id,
        account_label: original.label,
      },
    ];
    settings.selected_google_account = original.id;
    settings.selected_channel = original.channels[0].id;
    settings.google_accounts.push({
      id: 'new-account',
      label: '新增账号',
      state: 'connected',
      updated_at: 2,
      channels: [],
    });
    state.snapshot.jobs.push({
      ...state.snapshot.jobs[0],
      id: 'b'.repeat(32),
      google_account_id: 'new-account',
      title: '新账号任务',
    });
  });
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '管理账号：原账号', exact: true }).click();
  await page.getByRole('button', { name: '移除绑定并换绑', exact: true }).click();
  const account = page.getByRole('dialog', { name: '移除绑定并换绑？' });
  await expect(account.getByRole('button', { name: '移除账号', exact: true })).toBeDisabled();
  await account.getByRole('button', { name: '处理该账号的待核对任务' }).click();
  await page.getByRole('button', { name: '保留上传记录并删除本机任务', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '仅删除本机任务？' });
  await expect(confirmation).not.toContainText('新账号任务');
  await confirmation.getByRole('checkbox').check();
  await confirmation.getByRole('button', { name: '确认删除本机任务', exact: true }).click();
  await expect(account).toBeVisible();
  await account.getByRole('button', { name: '移除账号', exact: true }).click();
  await expect(account).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.snapshot.settings?.google_accounts.map((account) => account.id),
    ),
  ).toEqual(['new-account']);
  expect(
    await page.evaluate(() => window.__publisherTest?.snapshot.jobs.map((job) => job.id)),
  ).toEqual(['b'.repeat(32)]);
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) =>
        ['reset_upload', 'run_job', 'connect_google', 'disconnect_google'].includes(call.command),
      ),
    ),
  ).toBe(false);
});

test('筛选外选择在删除失败时仍明确展示，可核对单条而不会自动删除其他任务', async ({ page }) => {
  await install(page, 'success', false);
  await page.evaluate(() => {
    const state = window.__publisherTest;
    if (!state) throw Error('snapshot');
    const target = state.snapshot.jobs[0];
    for (const id of ['b', 'c', 'd'])
      state.snapshot.jobs.push({
        ...target,
        id: id.repeat(32),
        title: `筛选外任务${id}`,
        name: `筛选外任务${id}`,
        state: 'done',
        youtube_id: '',
        upload_locked: false,
      });
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('bridge');
    const original: unknown = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('invoke');
    Reflect.set(bridge, 'invoke', async (name: string, args: Record<string, unknown> = {}) => {
      if (name !== 'deletion_preview') return Reflect.apply(original, bridge, [name, args]);
      state.calls.push({ command: name, args });
      if (state.snapshot.jobs[0].youtube_id)
        throw { code: 'delete_locked', message: '请先核对上传结果。' };
      return {
        ids: state.snapshot.jobs.map((j) => j.id),
        names: state.snapshot.jobs.map((j) => j.title),
        files: [],
        token: 'e'.repeat(64),
      };
    });
  });
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toHaveCount(4);
  for (const name of ['已上传视频恢复验收.mp4', '筛选外任务b', '筛选外任务c', '筛选外任务d'])
    await page.getByRole('checkbox', { name: `选择任务：${name}`, exact: true }).check();
  await page.getByRole('button', { name: /^需处理/ }).click();
  await expect(page.getByRole('button', { name: /^(编辑|详情)$/ })).toHaveCount(1);
  await page.getByRole('button', { name: /^删除所选/ }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('已选择的 4 项');
  await expect(dialog).toContainText('筛选外任务d');
  await dialog.getByRole('button', { name: '核对上传结果', exact: true }).click();
  await expect(dialog).toHaveCount(1);
  await dialog.getByLabel('我已在 Studio 人工核对，确认该视频不存在。').check();
  await dialog.getByLabel('完整任务标题（解除旧关联时填写）').fill('已上传视频恢复验收');
  await dialog.getByRole('button', { name: '解除旧视频关联', exact: true }).click();
  await dialog.getByRole('button', { name: '确认解除旧关联', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '删除所选任务？' });
  await expect(dialog.getByRole('button', { name: '删除任务', exact: true })).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some(
        (c) => c.command === 'delete_jobs' || c.command === 'run_job',
      ),
    ),
  ).toBe(false);
});
