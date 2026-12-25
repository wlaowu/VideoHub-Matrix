import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

test('relocated task actions retain draft protection, file access and keyboard focus', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const id = 'f'.repeat(32);
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      { ...previewJob(id, '合成任务文件操作'), source_url: 'https://youtu.be/AAAAAAAAAAA' },
    ];
  });
  await page.goto('/');
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('bridge');
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command === 'open_folder' || command === 'export_job') {
        window.__publisherTest?.calls.push({ command, args });
        return command === 'export_job' ? 'C:\\synthetic\\发布文案.txt' : null;
      }
      return Reflect.apply(original, bridge, [command, args]);
    });
  });
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const editor = page.getByRole('region', { name: '当前任务', exact: true });
  await expect(editor.getByRole('button', { name: '任务更多操作', exact: true })).toHaveCount(0);
  await expect(editor.getByRole('button', { name: '下载视频', exact: true })).toHaveCount(0);
  const title = editor.getByLabel('发布标题');
  const back = page.getByRole('button', { name: '返回任务列表', exact: true });
  await title.fill('保留中的人工草稿');
  await back.click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(title).toHaveValue('保留中的人工草稿');
  await expect(back).toBeFocused();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = true;
  });
  await back.click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('修改仍然保留');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(title).toHaveValue('保留中的人工草稿');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((c) => c.command === 'export_job'),
    ),
  ).toBe(false);
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = false;
  });
  await back.click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const more = page.getByRole('button', { name: '更多操作 保留中的人工草稿', exact: true });
  const menu = page.getByRole('menu');
  for (const label of ['打开任务文件夹', '仅下载视频']) {
    await more.click();
    await menu.getByRole('menuitem', { name: label, exact: true }).click();
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
  }
  const writes = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((c) =>
      ['save_job', 'export_job', 'open_folder', 'run_job'].includes(c.command),
    ),
  );
  expect(writes?.map((c) => c.command)).toEqual(['save_job', 'save_job', 'open_folder', 'run_job']);
  expect(writes?.find((c) => c.command === 'open_folder')?.args).toEqual({ id });
  expect(writes?.find((c) => c.command === 'run_job')?.args).toEqual({ id, action: 'download' });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: colorScheme === 'light' ? 1280 : 760, height: 560 });
    await more.focus();
    await page.keyboard.press('ArrowDown');
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    if (!bounds) throw Error('menu bounds');
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(560);
    await page.screenshot({ path: testInfo.outputPath(`task-file-menu-${colorScheme}.png`) });
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
  }
  expect(errors).toEqual([]);
});

test('task row download availability follows the saved job state', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('local_workspace_v1');
    snapshot.jobs = [
      { ...previewJob('local', '本地素材') },
      { ...previewJob('demo', '演示素材'), source_url: 'https://youtu.be/AAAAAAAAAAA', demo: true },
      {
        ...previewJob('running', '正在执行'),
        source_url: 'https://youtu.be/BBBBBBBBBBB',
        state: 'running',
        stage: 'download',
      },
      {
        ...previewJob('locked', '已绑定上传'),
        source_url: 'https://youtu.be/CCCCCCCCCCC',
        upload_locked: true,
      },
    ];
  });
  await page.goto('/');
  for (const name of ['本地素材', '演示素材', '正在执行', '已绑定上传']) {
    const trigger = page.getByRole('button', { name: `更多操作 ${name}`, exact: true });
    await trigger.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: '仅下载视频', exact: true })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: '打开任务文件夹', exact: true })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
});
