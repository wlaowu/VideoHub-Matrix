import assert from 'node:assert/strict';
import test from 'node:test';
import { englishAdmission, reviewVideo } from '../../src/modules/resources/classification.ts';

const rules = [
  {
    id: 'drama',
    name: 'Drama',
    genre: 'live_action',
    enabled: true,
    field: 'title_description',
    include: [['short drama']],
    exclude: [],
    minDuration: null,
    maxDuration: null,
    minViews: null,
  },
];
function review(changes = {}, verified = false, country = 'US') {
  const video = {
    title: 'She Married Her Enemy',
    description: 'A short drama about betrayal.',
    channelTitle: 'Two Rivers',
    audioLanguage: 'en-GB',
    textLanguage: null,
    durationSeconds: 3600,
    thumbnail: 'image',
    eligibility: { public: true, live: false, shorts: false },
    ...changes,
  };
  return reviewVideo(video, rules, 'discovery', englishAdmission(video, country, verified));
}

test('English evidence distinguishes dubbed films, closed captions and subtitle-only foreign originals', () => {
  const mixed = {
    title: 'She Married Her Enemy 《错嫁》',
    channelTitle: 'Two Rivers 双河',
    textLanguage: 'zh',
    description: 'Short drama #cdrama #CC English Subtitles © 版权所有',
  };
  assert.equal(review(mixed).state, 'published');
  assert.equal(
    review({
      audioLanguage: null,
      title: '[English Dub] She Married Her Enemy',
      description: 'K-drama | short drama',
    }).state,
    'published',
  );
  assert.equal(review({ audioLanguage: null }, true).state, 'published');
  for (const changes of [
    { audioLanguage: null },
    { audioLanguage: null, textLanguage: 'en' },
    { audioLanguage: null, title: 'La vida de una mujer | Short Drama Full Movie' },
    { audioLanguage: 'ko', title: '[English Dub] She Married Her Enemy' },
    { audioLanguage: null, title: 'She Married Her Enemy [English Subtitles]' },
    { audioLanguage: null, description: 'Short drama #cdrama' },
    { audioLanguage: null, title: 'She Married Her Enemy [Not English Dubbed]' },
    { audioLanguage: null, textLanguage: 'fr', title: 'She Married Her Enemy [English Dub]' },
  ])
    assert.ok(
      review(changes, Boolean(changes.title || changes.description)).reasons.includes(
        'language_mismatch',
      ),
      JSON.stringify(changes),
    );
});

test('channel trust never waives format, public source, genre, or negative title checks', () => {
  for (const label of [
    'Movie Explained',
    'Movie Recap',
    'Episode Breakdown',
    'Reaction',
    'Podcast',
    'Interview',
    'Gameplay',
    'Behind the Scenes',
    'Trailer',
    'Teaser',
    'Vlog',
    'News',
  ]) {
    assert.equal(review({ title: 'Short Drama | ' + label }, true).state, 'rejected', label);
  }
  for (const changes of [
    { description: 'A story of two friends' },
    { thumbnail: null },
    { eligibility: { public: false } },
    { eligibility: { public: true, shorts: true } },
    { eligibility: { public: true, live: true } },
    { durationSeconds: 2400 },
    { durationSeconds: null },
  ])
    assert.equal(review(changes, true).state, 'rejected', JSON.stringify(changes));
  assert.equal(review({}, true, 'IN').state, 'rejected');
  assert.equal(
    review({ durationSeconds: 2401, description: 'A short drama. Watch the trailer too!' }).state,
    'published',
  );
});

test('explicit multilingual Reviews & Explain dramas retain the complete source and genre checks', () => {
  const story = {
    title: 'She Married Her Enemy | Short Drama Reviews & Explain',
    audioLanguage: 'es',
    textLanguage: 'en',
  };
  assert.equal(review(story).state, 'published');
  assert.equal(review(story, false, 'IN').state, 'rejected');
  assert.equal(review({ ...story, durationSeconds: 2400 }).state, 'rejected');
  assert.equal(review({ ...story, title: 'News Reviews & Explain' }).state, 'rejected');
  assert.equal(review({ ...story, eligibility: { public: false } }).state, 'rejected');
});

test('explicit English subtitles with English title metadata keep multilingual dramas without inventing an English audio track', () => {
  const sub = {
    title: '[ENG SUB] She Married Her Enemy',
    audioLanguage: 'ko',
    textLanguage: 'en-US',
  };
  assert.equal(review(sub).state, 'published');
  for (const change of [
    { textLanguage: null },
    { title: '[No English subtitles] She Married Her Enemy' },
    { title: '[CC] She Married Her Enemy' },
    { title: '[ENG SUB] News and interviews with his bride' },
    { description: 'no genre', title: '[ENG SUB] She Married Her Enemy' },
  ])
    assert.equal(review({ ...sub, ...change }).state, 'rejected', JSON.stringify(change));
  for (const country of ['IN', 'PK', 'BD', 'NG', 'GH'])
    assert.equal(review(sub, false, country).state, 'rejected');
});
