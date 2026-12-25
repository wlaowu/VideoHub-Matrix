import { mergePublicationWords } from '../../apps/web/src/domain/publication-copy';
import { richChannelTemplates } from '../../apps/web/src/components/richChannelTemplates';
import { test, expect, type Page } from '@playwright/test';
import { publicationCopyLibrary } from '../../apps/web/src/components/publicationCopyLibraryData';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function openTask(page: Page, locked = false) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('publication_copy_v1', 'source_metadata_v1');
    snapshot.jobs = [
      {
        ...previewJob('e'.repeat(32), '合成原视频任务'),
        source_mode: 'source_original',
        upload_locked: locked,
        hashtags: ['原话题'],
        source_tags: ['原关键词'],
        resource: {
          id: 'AAAAAAAAAAA',
          url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
          title: '合成原视频任务',
          description: '合成资料',
          thumbnail: 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg',
          published_at: '2026-11-06T00:00:00Z',
          fetched_at: '2026-11-06T00:00:00Z',
        },
      },
    ];
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (Reflect.get(window, '__copyFailure')) throw Error('synthetic clipboard unavailable');
          Reflect.set(window, '__copiedPublicationText', text);
        },
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await expect(page.getByRole('region', { name: /文案素材$/ })).toHaveCount(0);
}

test('24 subjects provide 96 distinct ready-to-use texts within publishing field limits', () => {
  expect(publicationCopyLibrary).toHaveLength(24);
  for (const kind of ['template', 'tags', 'keywords', 'title'] as const)
    expect(new Set(publicationCopyLibrary.map((entry) => entry[kind])).size).toBe(24);
  for (const entry of publicationCopyLibrary) {
    expect(entry.template.length).toBeGreaterThan(60);
    expect(entry.template.length).toBeLessThanOrEqual(2000);
    expect(Array.from(entry.title).length).toBeLessThanOrEqual(100);
    const tags = entry.tags.split(/\s+/u);
    expect(tags.length).toBeGreaterThanOrEqual(6);
    expect(tags.length).toBeLessThanOrEqual(15);
    expect(tags.every((tag) => /^#[\p{L}\p{N}]+$/u.test(tag))).toBe(true);
    expect(entry.keywords.length).toBeLessThanOrEqual(500);
    expect(entry.keywords).not.toContain('#');
    expect(entry.template).not.toMatch(/\{.*\}|正版|独家授权|每天更新|lorem ipsum/i);
  }
});

test('merge uses stable order and ignores case, fullwidth markers and repeated whitespace', () => {
  expect(mergePublicationWords('tags', '#剧情 #ShortDrama', '＃剧情 #shortdrama #成长')).toBe(
    '#剧情 #ShortDrama #成长',
  );
  expect(
    mergePublicationWords(
      'keywords',
      '人物故事, Chinese  drama',
      '人物故事，chinese drama\n成长,ＣＨＩＮＥＳＥ drama',
    ),
  ).toBe('人物故事, Chinese  drama, 成长');
});

test('24 extended channel templates have rich original paragraphs and emoji', () => {
  expect(richChannelTemplates).toHaveLength(24);
  expect(new Set(richChannelTemplates.map((entry) => entry.value)).size).toBe(24);
  for (const entry of richChannelTemplates) {
    expect(Array.from(entry.value).length).toBeGreaterThanOrEqual(180);
    expect(entry.value.length).toBeLessThanOrEqual(1500);
    expect(entry.value.split('\n\n').length).toBeGreaterThanOrEqual(4);
    expect(entry.value).toMatch(/\p{Extended_Pictographic}/u);
    expect(entry.value).not.toMatch(/独家|正版|每天更新|YOUKU|MangoTV|iQIYI|https?:/i);
  }
});

test('upload-bound tasks retain their editing lock', async ({ page }) => {
  await openTask(page, true);
  await expect(page.getByLabel('发布标题')).toBeDisabled();
  await expect(page.getByLabel('发布话题标签')).toBeDisabled();
  await expect(page.getByRole('button', { name: '浏览 24 组' })).toHaveCount(0);
});
