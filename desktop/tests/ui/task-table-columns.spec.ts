import { expect, test } from '@playwright/test';
import type { JobView } from '../../contracts/publisher';
import { chooseOption } from '../controls';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

test.use({ timezoneId: 'Asia/Shanghai', viewport: { width: 1280, height: 900 } });

const seconds = (value: string) => Date.parse(value) / 1000;
const source = {
  id: 'ABCDEFGHIJK',
  url: 'https://www.youtube.com/watch?v=ABCDEFGHIJK',
  title: '合成频道片源',
  description: '',
  thumbnail: '',
  published_at: '2026-12-12T00:00:00Z',
  fetched_at: '2026-12-13T00:00:00Z',
};

test('目录时长、发布配置与真实时间支持稳定的最近活跃排序', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-12-13T19:00:00+08:00'));
  const finishedAt = seconds('2026-12-13T13:26:49+08:00');
  const legacyCreated = seconds('2026-12-13T09:10:55+08:00');
  const batchCreated = seconds('2026-12-12T14:12:02+08:00');
  const jobs: JobView[] = [
    {
      ...previewJob('5'.repeat(32), '未知日期影片'),
      created: 0,
      duration: null,
      resolution: '1280 × 720',
    },
    {
      ...previewJob('1'.repeat(32), '旧本地草稿'),
      theater: 'zh',
      created: legacyCreated,
      duration: null,
      resolution: '',
      history: [{ at: legacyCreated + 30, state: 'draft', stage: '', message: '写入草稿' }],
    },
    {
      ...previewJob('2'.repeat(32), '未下载手动资源'),
      resource: { ...source, theater: 'en' },
      video_path: '',
      video_available: false,
      created: seconds('2026-12-13T15:22:00+08:00'),
      duration: 3751,
      resolution: '',
      visibility: 'public',
    },
    {
      ...previewJob('3'.repeat(32), '未下载批次资源'),
      resource: source,
      duration: 4102,
      video_path: '',
      video_available: false,
      batch_owned: true,
      state: 'error',
      stage: 'download',
      created: batchCreated,
      visibility: 'private',
      actual_visibility: 'unlisted',
      history: [{ at: finishedAt, state: 'error', stage: 'download', message: '等待重试' }],
    },
    {
      ...previewJob('4'.repeat(32), '去年的发布任务'),
      source_url: source.url,
      state: 'done',
      stage: 'complete',
      created: seconds('2025-12-12T09:05:03+08:00'),
      actual_visibility: 'public',
      history: [{ at: finishedAt, state: 'done', stage: 'complete', message: '发布设置已确认' }],
    },
    {
      ...previewJob('0'.repeat(32), '同秒发布任务'),
      source_url: source.url,
      state: 'done',
      stage: 'complete',
      created: seconds('2025-12-12T09:05:03+08:00'),
      process: {
        steps: [
          {
            stage: 'complete',
            state: 'complete',
            started_at: finishedAt - 5,
            ended_at: finishedAt,
            message: '',
            transfer: null,
          },
        ],
        transfer: null,
        cleanup: null,
      },
    },
  ];
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = jobs;
  });
  await page.goto('/');
  const task = (title: string) => page.getByRole('row').filter({ hasText: title });
  const config = (title: string) => task(title).locator('.task-config-column');
  const when = (title: string) => task(title).locator('.task-time-column');
  await expect(config('旧本地草稿')).toHaveText('私享本地视频');
  await expect(task('旧本地草稿').locator('.task-thumb-duration')).toHaveCount(0);
  await expect(task('未知日期影片').locator('.task-thumb-duration')).toHaveText('1280 × 720');
  await expect(when('未知日期影片')).toHaveText('—');
  await expect(config('未下载手动资源')).toHaveText('英文公开手动');
  await expect(task('未下载手动资源').locator('.task-thumb-duration')).toHaveText('1:02:31');
  await expect(config('未下载批次资源')).toHaveText('中文不公开自动批次');
  await expect(task('未下载批次资源').locator('.task-thumb-duration')).toHaveText('1:08:22');
  await expect(task('未下载批次资源').locator('.video-column')).not.toContainText('自动批次');
  await expect(task('未下载批次资源').getByRole('button', { name: '查看原批次' })).toBeVisible();
  await expect(config('去年的发布任务')).toHaveText('公开视频链接');
  await expect(when('旧本地草稿').locator('time')).toHaveText('2026-12-13 09:10');
  await expect(when('旧本地草稿').locator('time')).toHaveAttribute('title', '2026-12-13 09:10:55');
  await expect(when('旧本地草稿')).not.toContainText('更新');
  await expect(when('未下载批次资源')).toContainText('更新 2026-12-13 13:26');
  await expect(when('去年的发布任务').locator('time').first()).toHaveText('2025-12-12 09:05');
  await expect(when('去年的发布任务')).toContainText('发布 2026-12-13 13:26');
  await expect(when('去年的发布任务').locator('time').last()).toHaveAttribute(
    'datetime',
    new Date(finishedAt * 1000).toISOString(),
  );
  await expect(when('同秒发布任务')).toContainText('发布 2026-12-13 13:26');
  await chooseOption(page.getByLabel('任务排序'), 'active');
  await expect(page.getByRole('button', { name: '重置', exact: true })).toHaveCSS(
    'white-space',
    'nowrap',
  );
  await expect(page.locator('.task-video-label strong')).toHaveText([
    '未下载手动资源',
    '未下载批次资源',
    '同秒发布任务',
    '去年的发布任务',
    '旧本地草稿',
    '未知日期影片',
  ]);
  await page.screenshot({ path: info.outputPath('task-columns-example-1280.png') });
});

test('创建、更新与发布总是显示完整日期，两行数字对齐且时间列不溢出', async ({ page }) => {
  const created = seconds('2026-12-15T08:01:12+08:00');
  await page.clock.setFixedTime(new Date('2026-12-15T22:00:00+08:00'));
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = (['done', 'error'] as const).map((state, index) => ({
      ...previewJob('time-' + index, index ? '同日更新' : '同日发布'),
      created,
      state,
      history: [
        {
          at: created + 540,
          state,
          stage: state === 'done' ? 'complete' : 'download',
          message: '',
        },
      ],
    }));
  });
  await page.goto('/');
  for (const label of ['发布', '更新']) {
    const cell = page
      .getByRole('row')
      .filter({ hasText: '同日' + label })
      .locator('.task-time-column');
    await expect(cell).toContainText('创建 2026-12-15 08:01');
    await expect(cell).toContainText(label + ' 2026-12-15 08:10');
    await expect(cell.locator('time').last()).toHaveAttribute('title', '2026-12-15 08:10:12');
  }
  for (const width of [760, 1100, 1280, 1440, 1660, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    const fits = await page.locator('td.task-time-column').evaluateAll((cells) =>
      cells.every((cell) => {
        const [first, last] = Array.from(cell.querySelectorAll('time'), (t) =>
          t.getBoundingClientRect(),
        );
        return (
          Math.abs(first.left - last.left) < 1 &&
          first.bottom <= last.top &&
          Math.max(first.right, last.right) <= cell.getBoundingClientRect().right - 3
        );
      }),
    );
    expect(fits, String(width)).toBe(true);
  }
});

test('勾选热区覆盖表头和任务行，键盘切换部分选择和全选', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [previewJob('check-a', '微光'), previewJob('check-b', '秋日')];
  });
  await page.goto('/');
  const all = page.getByRole('checkbox', { name: '选择当前页任务' });
  const rows = page.locator('.task-table tbody').getByRole('checkbox');
  await expect(rows).toHaveCount(2);
  await expect(all).toHaveCSS('background-image', /linear-gradient/);
  await expect(all).toHaveCSS('box-shadow', /inset/);
  const restingFace = await all.evaluate((input) => getComputedStyle(input).backgroundImage);
  for (const width of [1280, 1660]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await page.locator('.task-table input[type=checkbox]').evaluateAll((inputs) =>
      inputs.map((input) => {
        const box = input.getBoundingClientRect();
        const target = (input.closest('label') ?? input).getBoundingClientRect();
        const cell = input.closest('th,td')!.getBoundingClientRect();
        return {
          face: [box.width, box.height],
          center: box.left + box.width / 2,
          delta: Math.abs(box.top + box.height / 2 - cell.top - cell.height / 2),
          hit: Math.min(target.width, target.height),
        };
      }),
    );
    for (const box of bounds) {
      expect(box.face).toEqual([12, 12]);
      expect(box.hit).toBeGreaterThanOrEqual(30);
      expect(box.delta).toBeLessThan(1);
      expect(box.center).toBeCloseTo(bounds[0].center, 0);
    }
  }
  const indices = page.locator('.task-check-index');
  await page.mouse.move(0, 0);
  await expect(indices).toHaveText(['01', '02']);
  await expect(indices.first()).toHaveCSS('opacity', '1');
  await expect(rows.first()).toHaveCSS('opacity', '0');
  await rows.first().focus();
  await expect(rows.first()).toHaveCSS('opacity', '1');
  await page.keyboard.press('Tab');
  await rows.first().locator('xpath=ancestor::tr').hover();
  await expect(indices.first()).toHaveCSS('opacity', '0');
  await expect(rows.first()).toHaveCSS('opacity', '1');
  const row = rows.first();
  const box = (await row.boundingBox())!;
  await page.mouse.click(box.x - 3, box.y + box.height / 2);
  await expect(row).toBeChecked();
  await expect(all).toBeChecked({ indeterminate: true });
  await expect(all).not.toHaveCSS('background-image', restingFace);
  await expect(row).toHaveCSS('box-shadow', /inset/);
  await page.mouse.move(0, 0);
  await expect(rows.last()).toHaveCSS('opacity', '1');
  await expect(indices.last()).toHaveCSS('opacity', '0');
  await all.focus();
  await page.keyboard.press('Space');
  await expect(all).toBeChecked();
  await expect(rows.last()).toBeChecked();
  await page.keyboard.press('Space');
  await expect(all).not.toBeChecked();
  await expect(rows.first()).not.toBeChecked();
  await expect(rows.last()).not.toBeChecked();
  await expect(indices.last()).toHaveCSS('opacity', '1');

  await page.emulateMedia({ forcedColors: 'active' });
  await expect(rows.first()).toHaveCSS('opacity', '1');
  await expect(indices.first()).toHaveCSS('opacity', '0');
  await rows.last().focus();
  await page.keyboard.press('Space');
  await expect(all).toBeChecked({ indeterminate: true });
  await expect(all).toHaveCSS('appearance', 'auto');
});
