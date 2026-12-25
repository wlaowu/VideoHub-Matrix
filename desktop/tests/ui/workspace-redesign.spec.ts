import { requestLogout } from './account-menu';
import { chooseOption, expectChoice } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function workspace(page: Page, count = 4) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.account = {
      id: 'synthetic-owner',
      email: 'creator-with-a-long-email@example.test',
    };
    snapshot.jobs = Array.from({ length: count }, (_, index) => ({
      ...previewJob(
        (index + 1).toString(16).padStart(32, '0'),
        [
          '山间的清晨：自然光影记录',
          '城市漫步｜一段午后的日常',
          '海岸线，和路上的风',
          '记录一次不期而遇',
        ][index % 4],
      ),
      created: 1793300000 - index * 3600,
      state: index === 2 ? 'ready' : index === 3 ? 'done' : 'draft',
    }));
    if (snapshot.settings) {
      snapshot.has_google_client = true;
      snapshot.settings.channels = [
        { id: 'UC-test', name: '光影记录', account_id: 'test-account', account_label: '主账号' },
      ];
      snapshot.settings.google_accounts = [
        {
          id: 'test-account',
          label: '主账号',
          channels: snapshot.settings.channels,
          state: 'connected',
          updated_at: 1,
        },
      ];
    }
  });
  await page.goto('/');
}

test('workspace screenshots cover all redesigned pages and navigation remains separate', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await workspace(page);
  const open = await page.locator('.task-table .row-action button').first().boundingBox();
  if (!open) throw new Error('The task row must expose its open action');
  expect(open.height).toBeLessThanOrEqual(44);
  await page.screenshot({ path: info.outputPath('01-task-list.png') });
  await expect(page.getByRole('button', { name: '账号菜单', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^山间的清晨/ }).click();
  await page.screenshot({ path: info.outputPath('02-task-detail.png') });
  await expect(page.getByLabel('目标频道', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('03-publish-settings.png') });
  for (const [name, image] of [
    ['发布频道', '04-channels'],
    ['服务连接', '05-services'],
    ['应用设置', '06-settings'],
    ['账号与授权', '07-account'],
  ]) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    if (name === '服务连接') {
      await expect(page.getByLabel('工作区名称')).toHaveCount(0);
      await expect(page.getByLabel('服务代理')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '导入发行方配置' })).toHaveCount(0);
    }
    if (name === '账号与授权')
      await expect(page.locator('main').getByRole('button', { name: '退出登录' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(image + '.png') });
  }
  expect(errors).toEqual([]);
});

test('draft navigation supports cancel discard failed save and successful save with preserved input', async ({
  page,
}) => {
  await workspace(page);
  await page.getByRole('button', { name: /^山间的清晨/ }).click();
  const title = page.getByLabel('发布标题');
  await title.fill('保留中的新标题');
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(title).toHaveValue('保留中的新标题');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = true;
  });
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('修改仍然保留');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(title).toHaveValue('保留中的新标题');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = false;
  });
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(page.getByRole('button', { name: /^保留中的新标题/ })).toBeVisible();
  await page.getByRole('button', { name: /^保留中的新标题/ }).click();
  await title.fill('将放弃的修改');
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(page.getByRole('button', { name: /^保留中的新标题/ })).toBeVisible();
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.jobs[0].title)).toBe(
    '保留中的新标题',
  );
});

test('pagination selection and phase filters survive page navigation', async ({ page }) => {
  await workspace(page, 61);
  await expect(page.locator('tbody tr')).toHaveCount(50);
  await page.getByRole('checkbox', { name: '选择当前页任务', exact: true }).check();
  await expect(page.getByText('已选择 50 项', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(11);
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(11);
  await expect(page.getByText('已选择 50 项', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清除选择', exact: true }).click();
  await expect(page.getByRole('button', { name: /已归档|归档任务/ })).toHaveCount(0);
  await page.getByLabel('搜索任务').fill('城市漫步');
  await chooseOption(page.getByLabel('任务排序'), 'oldest');
  await page.getByRole('button', { name: /^待准备/ }).click();
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByLabel('搜索任务')).toHaveValue('城市漫步');
  await expectChoice(page.getByLabel('任务排序'), 'oldest');
  await expect(page.getByRole('button', { name: /^待准备/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('running logout requires manual retry after pause and running tasks are excluded from preparation', async ({
  page,
}) => {
  await workspace(page);
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (snapshot) {
      snapshot.jobs[0].state = 'running';
      snapshot.active = snapshot.jobs[0].id;
    }
  });
  await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible();
  await page.locator('tbody input[type=checkbox]').first().check();
  await expect(page.getByRole('button', { name: '批量准备 (0)', exact: true })).toBeDisabled();
  await requestLogout(page);
  await expect(page.getByRole('dialog')).toContainText('请先暂停');
  await page.getByRole('button', { name: '返回并暂停', exact: true }).click();
  await page.getByRole('button', { name: '暂停', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^任务工作台/ })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((call) => call.command === 'platform_logout').length,
    ),
  ).toBe(0);
  await requestLogout(page);
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
});

test('list scroll returns to the same location and filtering returns to the top', async ({
  page,
}) => {
  await workspace(page, 61);
  const list = page.locator('main');
  await list.evaluate((node) => {
    node.scrollTop = 640;
  });
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(640);
  // Open a visible row so the test driver does not scroll again before navigation.
  const buttons = list.locator('.task-title-button');
  const visibleIndex = await buttons.evaluateAll((nodes) => {
    const container = document.querySelector('main')?.getBoundingClientRect();
    const main = document.querySelector('main')?.getBoundingClientRect();
    const heading = document.querySelector('.task-table thead')?.getBoundingClientRect();
    if (!container || !main || !heading) return -1;
    const top = Math.max(container.top + heading.height, main.top, 0);
    const bottom = Math.min(container.bottom, main.bottom, innerHeight);
    return nodes.findIndex((node) => {
      const bounds = node.getBoundingClientRect();
      return bounds.top >= top && bounds.bottom <= bottom;
    });
  });
  expect(visibleIndex).toBeGreaterThanOrEqual(0);
  const open = buttons.nth(visibleIndex);
  await expect(open).toBeInViewport({ ratio: 1 });
  await open.click();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(640);
  await page.getByLabel('搜索任务').fill('城市漫步');
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(0);
});

test('settings preserve a network draft on cancellation and reopen with the saved value', async ({
  page,
}) => {
  await workspace(page);
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.getByLabel('服务代理', { exact: true }).fill('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '保存网络设置', exact: true }).click();
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expect(page.getByLabel('服务代理')).toHaveCount(0);
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
});

test('older running backend keeps workspace usable and asks for safe restart before new actions', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features = [];
    snapshot.jobs = [previewJob('1'.repeat(32), '旧后台中的素材')];
    Reflect.deleteProperty(snapshot, 'workspace_features');
    Reflect.deleteProperty(snapshot.jobs[0], 'archived');
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^消息提醒/ }).click();
  await expect(page.getByText('部分功能待启用', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '消息提醒' })).toContainText('任务安全停止后');
  await page.keyboard.press('Escape');
  await page.getByRole('checkbox', { name: '选择任务：旧后台中的素材.mp4' }).check();
  await expect(page.getByRole('button', { name: '批量准备 (1)', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: /^旧后台中的素材/ }).click();
  await expect(page.getByLabel('发布标题')).toHaveValue('旧后台中的素材');
});

test('settings navigation retains the proxy draft on repeated click and confirms leaving', async ({
  page,
}) => {
  await workspace(page);
  const settings = page.getByRole('button', { name: '应用设置', exact: true });
  const services = page.getByRole('button', { name: '服务连接', exact: true });
  await settings.click();
  const proxy = page.getByLabel('服务代理', { exact: true });
  const initial = await proxy.inputValue();
  await proxy.fill('http://127.0.0.1:7890');
  await settings.click();
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await services.click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await services.click();
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(page.getByRole('heading', { name: '服务连接', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 760, height: 560 });
  await settings.click();
  await expect(page.getByRole('button', { name: '更改保存位置', exact: true })).toBeInViewport();
  await expect(proxy).toHaveValue(initial);
});
