import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { expect } from '@playwright/test';
import { login, openFrontend } from './web-support.mjs';

const route = '/admin/resource-library/channel-references';
const chineseDescription = '都市与温情短剧。\n原始简介第二行。';
const englishDescription =
  'English short drama about reunions.\nFull bio https://example.test/channel';

test('channel reference console filters original channels and copies both fields as plain text', async (t) => {
  const { page, pool } = await openFrontend(t);
  const seed = [
    ['zh', 'A', '星河剧场', chineseDescription, 'live_action', 'published', 'active'],
    ['zh', 'B', '动漫档案', '完整动漫频道说明。', 'animation', 'candidate', 'active'],
    ['zh', 'C', '新闻台', '这条只存在被拒绝的视频。', 'live_action', 'rejected', 'active'],
    ['en', 'A', 'Lantern Reel', englishDescription, 'live_action', 'candidate', 'active'],
    ['en', 'D', 'Hidden Channel', 'This is a hidden channel.', 'animation', 'published', 'hidden'],
    ['en', 'E', 'Archive Channel', 'A collection of cinematic stories.', null, null, 'active'],
  ];
  for (const [theater, suffix, title, description, genre, state, channelState] of seed) {
    const id = 'UC' + suffix.repeat(22);
    await pool.query(
      'insert into resource_library_channels(theater,id,metadata,state) values($1,$2,$3,$4)',
      [theater, id, { title, description, subscriberCount: '100000' }, channelState],
    );
    if (genre)
      await pool.query(
        `insert into resource_library_videos(theater,id,channel_id,state,available,genre,source,published_at,duration_seconds,metadata)
         values($1,$2,$2,$3,true,$4,'import',now(),3600,'{"durationSeconds":3600}')`,
        [theater, id, state, genre],
      );
  }
  for (let number = 1; number <= 12; number++) {
    await pool.query(
      "insert into resource_library_channels(theater,id,metadata) values('en',$1,$2)",
      [
        'UC' + String(number).padStart(22, '0'),
        {
          title: `Extra channel ${number}`,
          description: 'Complete channel introduction.\n'.repeat(24),
          subscriberCount: '50',
        },
      ],
    );
  }

  await login(page, '/admin/members');
  await page.keyboard.press('Control+k');
  await page
    .getByRole('dialog', { name: '搜索管理页面' })
    .getByRole('button', { name: /频道参考库/ })
    .click();
  await page.waitForURL('**' + route);
  await expect(page.getByRole('heading', { name: '频道参考库' })).toBeVisible();
  const list = page.getByRole('list', { name: '频道参考列表' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('heading', { name: '新闻台' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /提取|新增|删除|启用|停用|编辑/ })).toHaveCount(0);

  await page.getByRole('combobox', { name: '赛道' }).click();
  await page.getByRole('option', { name: '动漫' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('heading', { name: '动漫档案' })).toBeVisible();
  await page.getByRole('button', { name: '英文剧场' }).click();
  await expect(page.getByText('暂无符合条件的频道。')).toBeVisible();
  await page.getByRole('combobox', { name: '赛道' }).click();
  await page.getByRole('option', { name: '全部赛道' }).click();
  const topPager = page.getByRole('navigation', { name: '频道列表顶部分页' });
  const bottomPager = page.getByRole('navigation', { name: '频道列表底部分页' });
  await expect(topPager).toContainText('共 14 个频道');
  await expect(list.getByRole('listitem')).toHaveCount(12);
  await expect(topPager.getByRole('button', { name: '第 2 页频道列表顶部' })).toBeInViewport();
  await topPager.getByRole('button', { name: '下一页频道列表顶部' }).click();
  await expect(topPager.getByRole('button', { name: '第 2 页频道列表顶部' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(topPager.getByRole('button', { name: '下一页频道列表顶部' })).toBeDisabled();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('heading', { name: 'Extra channel 12' })).toBeVisible();
  await bottomPager.getByRole('button', { name: '上一页频道列表底部' }).click();
  await expect(topPager.getByRole('button', { name: '第 1 页频道列表顶部' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(topPager.getByRole('button', { name: '第 2 页频道列表顶部' })).toBeInViewport();
  await topPager.getByRole('button', { name: '第 2 页频道列表顶部' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('textbox', { name: '搜索' }).fill('reunions');
  await page.getByRole('button', { name: '查询' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  const match = list.getByRole('listitem').filter({ hasText: 'Lantern Reel' });
  const description = match.locator('p');
  await expect(description).toBeVisible();
  assert.equal(await description.textContent(), englishDescription);
  await expect(match.getByText('100,000 粉丝')).toBeVisible();
  await expect(description.locator('a')).toHaveCount(0);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await match.getByRole('button', { name: '复制名称' }).click();
  await expect(match.getByRole('status')).toHaveText('频道名称已复制');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Lantern Reel');
  await match.getByRole('button', { name: '复制简介' }).click();
  await expect(match.getByRole('status')).toHaveText('频道简介已复制');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), englishDescription);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const context = await page
    .context()
    .browser()
    .newContext({
      storageState: await page.context().storageState(),
      deviceScaleFactor: 2,
      reducedMotion: 'reduce',
    });
  t.after(() => context.close());
  const visual = await context.newPage();
  for (const width of [1440, 760]) {
    await visual.setViewportSize({ width, height: 900 });
    await visual.goto(new URL(route, page.url()).href);
    await expect(visual.getByRole('heading', { name: '星河剧场' })).toBeVisible();
    await visual.getByRole('button', { name: '英文剧场' }).click();
    await expect(visual.getByRole('navigation', { name: '频道列表顶部分页' })).toBeInViewport();
    const root = visual.locator('html');
    const toggleTheme = visual.getByRole('button', { name: '切换主题' });
    if ((await root.getAttribute('data-theme')) === 'dark') await toggleTheme.click();
    for (const mode of ['light', 'dark']) {
      if (mode === 'dark') await toggleTheme.click();
      await expect(root).toHaveAttribute('data-theme', mode);
      const metrics = await visual.locator('.channel-reference-page').evaluate((surface) => ({
        dpr: devicePixelRatio,
        width: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
        tray: getComputedStyle(surface.querySelector('.vb-tray')).borderTopWidth,
        numeric: getComputedStyle(surface.querySelector('.reference-count')).fontVariantNumeric,
      }));
      assert.equal(metrics.dpr, 2);
      assert.ok(metrics.width <= metrics.client);
      assert.equal(metrics.tray, '1px');
      assert.equal(metrics.numeric, 'tabular-nums');
      if (process.env.YOUTUBE_REFERENCE_SCREENSHOTS)
        await visual.screenshot({
          path: join(process.env.YOUTUBE_REFERENCE_SCREENSHOTS, mode + '-' + width + '.png'),
          animations: 'disabled',
        });
    }
  }
  await context.close();
});
