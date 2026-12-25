import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { resourceSchemas } from '../../packages/business-contracts/src/resource-library-v1.ts';
import { openFrontend, login } from './web-support.mjs';

test('ranking scope and YouTube time filter independently without changing the client overview', async (t) => {
  const { page, pool, origin } = await openFrontend(t);
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(origin + '/')
      ? route.continue()
      : route.abort(),
  );
  const item = JSON.parse(
    await readFile('contracts/fixtures/resource-library-cache-v1.json', 'utf8'),
  ).page.data.items[0];
  const video = resourceSchemas.Video.strip().parse({
    ...item,
    durationSeconds: 3600,
    thumbnail: null,
  });
  await pool.query(
    `update resource_library_settings set config=jsonb_set(config,'{enabled}','true') where theater='zh'`,
  );
  await pool.query(
    "insert into resource_library_channels(theater,id,metadata) values('zh',$1,$2)",
    [
      video.channelId,
      {
        id: video.channelId,
        title: video.channelTitle,
        description: '',
        thumbnail: null,
        url: 'https://www.youtube.com/channel/' + video.channelId,
        subscriberCount: null,
        videoCount: null,
        fetchedAt: video.fetchedAt,
      },
    ],
  );
  for (const [id, title, age] of [
    ['recent00001', '有效资源', 1],
    ['expired0001', '历史资源', 8],
  ]) {
    const publishedAt = new Date(Date.now() - 10 * 86400000).toISOString();
    await pool.query(
      `insert into resource_library_videos(theater,id,channel_id,genre,source,published_at,metadata,
        created_at,state,duration_seconds)
        values('zh',$1,$2,'live_action','import',$3,$4,now()-$5*interval '1 day','published',3600)`,
      [id, video.channelId, publishedAt, { ...video, id, title, publishedAt }, age],
    );
  }
  await login(page, '/admin/resource-library/rankings');
  const scope = page.getByRole('combobox', { name: '资源范围' });
  const period = page.getByRole('combobox', { name: '发布时间范围' });
  const stock = page
    .getByRole('region', { name: '今日采集统计' })
    .locator('.story-bento-value')
    .last();
  await page.getByText('当前范围暂无资源').waitFor();
  assert.match(await scope.innerText(), /客户端可见/);
  assert.match(await stock.innerText(), /2/);
  await period.click();
  await page.getByRole('option', { name: '原片发布近 30 天' }).click();
  const list = page.getByRole('list', { name: '视频资源' });
  await list.getByText('有效资源', { exact: true }).waitFor();
  assert.equal(await list.getByRole('listitem').count(), 2);
  await scope.press('Enter');
  await page.getByRole('option', { name: '全库历史' }).click();
  await list.getByText('历史资源', { exact: true }).waitFor();
  assert.equal(await list.getByRole('listitem').count(), 2);
  assert.match(await period.innerText(), /原片发布近 30 天/);
  assert.match(await stock.innerText(), /2/);
  assert.match(await page.locator('.resource-ranking-pill-bar').innerText(), /双剧场\s*0\s*\/120/);
  await page.getByRole('button', { name: '核对说明' }).click();
  const quota = page.getByRole('dialog', { name: '播放量核对与子额度说明' });
  await quota.waitFor();
  assert.match(await quota.innerText(), /中文剧场分配 90 次，英文剧场分配 15 次，另有 15 次共享/);
  await page.keyboard.press('Escape');
  await quota.waitFor({ state: 'hidden' });
  await list.getByRole('button', { name: '历史资源', exact: true }).click();
  const details = page.getByRole('dialog', { name: '资源详情' });
  await details.getByText('客户端可见', { exact: true }).first().waitFor();
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    // The sidebar animates its grid tracks across breakpoints. Measure the final viewport.
    await page.locator('.admin-shell').evaluate(async (shell) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await Promise.all(
        shell
          .getAnimations()
          .filter((animation) => animation.transitionProperty === 'grid-template-columns')
          .map((animation) => animation.finished),
      );
    });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(async (value) => {
        document.documentElement.dataset.theme = value;
        await document.fonts.ready;
      }, theme);
      assert.ok(
        await page
          .locator('.resource-ranking-panel')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        `ranking overflow at ${width}/${theme}`,
      );
      assert.ok(await scope.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (process.env.YOUTUBE_RANKING_SCREENSHOTS)
        await page.screenshot({
          path:
            process.env.YOUTUBE_RANKING_SCREENSHOTS +
            '/ranking-history-' +
            width +
            '-' +
            theme +
            '.png',
          animations: 'disabled',
        });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await scope.click();
  await page.getByRole('option', { name: '客户端可见' }).click();
  await list.getByText('有效资源', { exact: true }).waitFor();
  assert.equal(await list.getByRole('listitem').count(), 2);
  await page.goto('/admin/resource-library/channels?theater=zh');
  const tile = page.locator('.resource-channel-stat-grid');
  await tile.waitFor();
  assert.match(await tile.innerText(), /已收录\s*2\s*客户端可见\s*2/);
  assert.equal(
    (await pool.query('select count(*)::int n from resource_library_jobs')).rows[0].n,
    0,
  );
});
