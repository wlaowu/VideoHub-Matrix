import { publicationProfile } from '../apps/web/src/domain/channel-binding.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  countPublicationHashtags,
  withChannelVariables,
} from '../apps/web/src/domain/publication-copy.ts';

test('template loading adds missing channel variables without changing body lines', () => {
  const body = '自己的介绍\n\n保持换行';
  assert.equal(withChannelVariables(body), `{频道名称}\n\n${body}\n\n{频道链接}`);
  assert.equal(withChannelVariables(withChannelVariables(body)), withChannelVariables(body));
  assert.equal(withChannelVariables('欢迎{频道名称}'), '欢迎{频道名称}\n\n{频道链接}');
  assert.equal(withChannelVariables('主页{频道链接}'), '{频道名称}\n\n主页{频道链接}');
});
import {
  publicationProfileSchema,
  publicationInputSchema,
  publicationContentSchema,
  publicationSettingsSchema,
  publicationCommandSchema,
  cleanupReportSchema,
} from '../contracts/publication-copy.ts';
import { sourceMetadataSchema, sourceModeSchema } from '../contracts/source-metadata.ts';

test('source mode contracts preserve optional legacy shape and reject unknown fields', () => {
  assert.equal(sourceModeSchema.safeParse('source_original').success, true);
  assert.equal(sourceModeSchema.safeParse('silent_auto').success, false);
  const metadata = {
    source_id: 'ABCDEFGHIJK',
    title: '原题',
    description: '',
    thumbnail: null,
    tags: ['two words'],
    channel: null,
    channel_url: null,
    fetched_at: 1000,
  };
  assert.equal(sourceMetadataSchema.parse(metadata).description, '');
  assert.equal(sourceMetadataSchema.parse({ ...metadata, description: null }).description, null);
  assert.equal(
    sourceMetadataSchema.safeParse({ ...metadata, api_key: 'forbidden' }).success,
    false,
  );
  assert.equal(sourceMetadataSchema.safeParse({ ...metadata, tags: [1] }).success, false);
});

test('publication v1 shared fixture and strict typed commands', () => {
  const fixture = JSON.parse(
    fs.readFileSync(
      new URL('../contracts/fixtures/publication-copy-v1.json', import.meta.url),
      'utf8',
    ),
  );
  assert.ok(publicationProfileSchema.safeParse(fixture.profile).success);
  assert.ok(publicationInputSchema.safeParse(fixture.input).success);
  assert.ok(publicationContentSchema.safeParse(fixture.content).success);
  assert.ok(
    publicationCommandSchema.safeParse({
      kind: 'preview',
      profile: fixture.profile,
      input: fixture.input,
    }).success,
  );
  assert.equal(
    publicationProfileSchema.safeParse({ ...fixture.profile, tag_target: 61 }).success,
    false,
  );
  assert.equal(
    publicationProfileSchema.safeParse({ ...fixture.profile, api_key: 'forbidden' }).success,
    false,
  );
  assert.equal(
    publicationCommandSchema.safeParse({
      kind: 'apply',
      job: 'job',
      regenerate: true,
      url: 'https://other.test',
    }).success,
    false,
  );
  assert.equal(publicationSettingsSchema.safeParse({ version: 3, profiles: [] }).success, true);
  assert.equal(publicationSettingsSchema.safeParse({ version: 4, profiles: [] }).success, true);
  assert.equal(publicationSettingsSchema.safeParse({ version: 5, profiles: [] }).success, false);
  for (const prefix of ['🔥【已完結】', '🎬'.repeat(40)])
    assert.equal(
      publicationProfileSchema.safeParse({ ...fixture.profile, title_prefix: prefix }).success,
      true,
    );
  for (const prefix of ['', ' ', '#标签', '{变量}', '换\n行', '🎬'.repeat(41)])
    assert.equal(
      publicationProfileSchema.safeParse({ ...fixture.profile, title_prefix: prefix }).success,
      false,
    );
});

test('publication topic count includes manual title and body and normalized appended tags', () => {
  assert.equal(
    countPublicationHashtags('剧情 #手工', '正文＃繁體\n#other', ['剧情', '#剧情', 'OTHER']),
    5,
  );
  assert.equal(countPublicationHashtags('标题', '说明', ['#同一', '＃同一', '']), 1);
  assert.equal(countPublicationHashtags('𠮷 #剧情', 'ordinary text', ['story']), 2);
  assert.equal(countPublicationHashtags('', '#手工 '.repeat(61)), 61);
});

test('unified cleanup settings and review commands preserve strict versioned boundaries', () => {
  assert.equal(publicationSettingsSchema.safeParse({ version: 2, profiles: [] }).success, true);
  const profile = {
    text_policy: 'ai_source_cleanup_v1',
    append_template: false,
    template: '',
    fixed_tags: [],
    tag_target: 15,
    ai_title: false,
    ai_intro: false,
    ai_tags: false,
  };
  assert.equal(publicationProfileSchema.safeParse(profile).success, true);
  assert.equal(
    publicationProfileSchema.safeParse({ ...profile, text_policy: 'future_v2' }).success,
    false,
  );
  assert.equal(
    publicationCommandSchema.safeParse({
      kind: 'review_cleanup',
      job: 'job',
      draft: 'draft',
      revision: 1,
      fingerprint: 'hash',
    }).success,
    true,
  );
  assert.equal(
    publicationCommandSchema.safeParse({
      kind: 'review_cleanup',
      job: 'job',
      draft: 'draft',
      revision: 1,
    }).success,
    false,
  );
  assert.equal(
    publicationCommandSchema.safeParse({
      kind: 'publish_cleaned',
      job: 'job',
      fingerprint: 'hash',
      visibility: 'public',
      audience: 'general',
      rights: true,
    }).success,
    true,
  );
});

test('replacement reports require v3 and exact replacement action shape', () => {
  const report = {
    version: 3,
    needs_review: false,
    findings: [
      {
        field: 'body',
        original: '原频道',
        action: 'replaced',
        replacement: '目标频道',
        reason: '频道宣传',
      },
    ],
  };
  assert.ok(cleanupReportSchema.safeParse(report).success);
  assert.equal(cleanupReportSchema.safeParse({ ...report, version: undefined }).success, false);
  assert.equal(
    cleanupReportSchema.safeParse({
      ...report,
      findings: [{ ...report.findings[0], replacement: undefined }],
    }).success,
    false,
  );
  assert.equal(
    cleanupReportSchema.safeParse({
      ...report,
      findings: [{ ...report.findings[0], action: 'removed' }],
    }).success,
    false,
  );
  assert.equal(cleanupReportSchema.safeParse({ ...report, version: 4 }).success, false);
});

test('English channel defaults and channel overrides never inherit the Chinese common profile', () => {
  const channel = 'UC1234567890123456789012';
  const settings = {
    profiles: [
      { scope: '', profile: { title_prefix: '精彩短劇' } },
      { scope: channel, profile: { fixed_tags: ['短剧'] } },
    ],
  };
  const builtIn = publicationProfile(settings, 'en', channel);
  assert.deepEqual(
    [builtIn.title_prefix, builtIn.template, builtIn.fixed_tags, builtIn.append_template],
    [undefined, '', [], false],
  );
  assert.equal(builtIn.material_mode, 'ai_regenerate');
  settings.profiles.push({ scope: 'theater:en', profile: { title_prefix: 'Drama' } });
  assert.equal(publicationProfile(settings, 'en', channel).title_prefix, 'Drama');
  settings.profiles.push({
    scope: 'theater:en:' + channel,
    profile: { title_prefix: 'Drama Club' },
  });
  assert.equal(publicationProfile(settings, 'en', channel).title_prefix, 'Drama Club');
  assert.equal(publicationProfile(settings, 'zh', channel), settings.profiles[1].profile);
  assert.equal(
    withChannelVariables('{channel_name} and {channel_url}'),
    '{channel_name} and {channel_url}',
  );
});
