import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import type { JobView } from '../../contracts/publisher';

function previewJob(id: string, title: string): JobView {
  return {
    archived: false,
    id,
    name: `${title}.mp4`,
    title,
    state: 'draft',
    message: '素材已导入，等待准备文案与封面。',
    progress: 0,
    description: '这是一份用于布局验收的合成视频简介，不对应真实用户素材。',
    facts: '这是合成的布局验收依据。'.repeat(5),
    cover_prompt: '',
    source_url: '',
    source_title: '',
    video_path: 'C:\\synthetic\\video.mp4',
    cover_path: '',
    reference_path: '',
    channel_id: 'UC-test',
    google_account_id: 'test-account',
    visibility: 'private',
    audience: 'general',
    rights: false,
    reviewed: false,
    youtube_id: '',
    stage: '',
    created: 1,
    work_dir: '',
    resolution: '1920 × 1080',
    duration: 120,
    views: null,
    demo: false,
    owner_id: 'synthetic-owner',
    product_id: 'publisher',
    history: [],
    action: null,
    error_code: '',
    run_started_at: 0,
    stage_started_at: 0,
    stage_timeout: 0,
    stage_index: 0,
    stage_count: 0,
    progress_known: false,
    ai_requests: {},
    actual_visibility: null,
    cover_uploaded: false,
    upload_locked: false,
  };
}

async function expectContained(page: Page) {
  expect(
    await page.evaluate(() => {
      const main = document.querySelector('main');
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        main !== null &&
        main.scrollWidth <= main.clientWidth + 1
      );
    }),
  ).toBe(true);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`large workspace ${scheme} keeps a single task and navigation visually balanced`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 2560, height: 1320 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [
        {
          ...previewJob('a'.repeat(32), '六十岁樵夫开启修行路：一把旧斧，劈开属于自己的逆袭人生'),
          demo: true,
          state: 'ready',
          created: 1793340000,
        },
      ];
      snapshot.workspace_features = [];
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
    await expectContained(page);
    const table = await page.locator('.task-table').boundingBox();
    const video = await page.locator('td.video-column').boundingBox();
    const search = await page.getByRole('searchbox', { name: '搜索任务' }).boundingBox();
    if (!table || !video || !search) throw new Error('Task data must have visible bounds');
    // Reproduce the reported 2560px/one-item case, not only the default development window.
    expect(video.width / table.width).toBeLessThan(0.8);
    expect(search.width / table.width).toBeLessThan(0.5);
    const navigation = page.getByRole('navigation', { name: '主导航' });
    await expect(
      navigation.getByRole('button', { name: '任务工作台', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: info.outputPath(`single-task-${scheme}-2560.png`) });
    await page.locator('.sidebar').screenshot({ path: info.outputPath(`sidebar-${scheme}.png`) });
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    await expect(page.getByRole('button', { name: '应用设置', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('button', { name: '账号菜单', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`settings-${scheme}-2560.png`) });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const size of [
    { width: 760, height: 560 },
    { width: 1100, height: 730 },
    { width: 1440, height: 900 },
  ]) {
    test(`studio pages ${scheme} ${size.width} keep list-detail navigation and fit long content`, async ({
      page,
    }, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`);
      });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.setViewportSize(size);
      await installBridge(page, true, (snapshot) => {
        snapshot.jobs = [
          previewJob('visual-one', '山间的清晨：一段自然光影记录'),
          previewJob('visual-two', '长中文标题用于检查窄窗口中的任务列表换行与完整显示'.repeat(3)),
        ];
        if (snapshot.settings) {
          snapshot.settings.output_dir = 'C:\\synthetic\\' + '很长的中文素材保存目录\\'.repeat(9);
          snapshot.settings.channels = [
            {
              id: 'UC-test',
              name: '合成影像频道',
              account_id: 'test-account',
              account_label: '创作账号',
            },
          ];
          snapshot.settings.google_accounts = [
            {
              id: 'test-account',
              label: '创作账号',
              channels: snapshot.settings.channels,
              state: 'connected',
              updated_at: 1,
            },
          ];
        }
      });
      await page.goto('/');
      await expect(page.getByRole('region', { name: '任务列表', exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('task-list.png') });
      await page.getByRole('button', { name: /^山间的清晨/ }).click();
      await expect(page.getByRole('region', { name: '任务列表', exact: true })).toHaveCount(0);
      await expect(page.getByRole('region', { name: '当前任务' })).toBeVisible();
      await expectContained(page);
      await page.screenshot({ path: testInfo.outputPath('workspace.png') });
      for (const name of ['发布频道', '服务连接', '应用设置', '账号与授权']) {
        await page.getByRole('button', { name, exact: true }).click();
        await expect(
          page.getByRole('heading', {
            name,
            exact: true,
          }),
        ).toBeVisible();
        await expectContained(page);
        await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
      }
      expect(errors).toEqual([]);
    });
  }
  test(`account entry ${scheme} supports keyboard and scaled text without configuration`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await installBridge(page, false);
    await page.goto('/');
    await page.setViewportSize({ width: 600, height: 540 });
    await expect(page.getByRole('heading', { name: '登录 VideoHub' })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('login.png') });
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page.locator('#auth-email-error')).toBeVisible();
    await expect(page.locator('#auth-password-error')).toBeVisible();
    const action = page.getByRole('button', { name: '登录', exact: true });
    await action.focus();
    await expect(action).toBeInViewport();
    expect(
      await action.evaluate((node) => {
        const r = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('login-validation.png') });
    await expect(page.getByLabel('平台基础地址')).toHaveCount(0);
    await page.getByRole('button', { name: '创建账号', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: '创建账号', exact: true })).toBeFocused();
    await page.setViewportSize({ width: 600, height: 660 });
    const register = page.getByRole('button', { name: '注册账号', exact: true });
    await register.focus();
    await expect(register).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: testInfo.outputPath('register-expanded.png') });
    await page.setViewportSize({ width: 480, height: 520 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await expectContained(page);
    await page.getByRole('button', { name: '注册账号', exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: '注册账号', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('login-scaled.png') });
  });
}
