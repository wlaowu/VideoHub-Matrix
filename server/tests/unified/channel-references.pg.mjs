import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { openAccountHttp } from './account-support.mjs';

const path = '/channel-references';
const id = (key) => 'UC' + key.repeat(22);
const source = id('A');

async function json(response, status = 200) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

async function channel(
  pool,
  {
    channelId = source,
    theater = 'zh',
    title = '星河剧场',
    description = '频道原始介绍。',
    subscribers = '100',
    state = 'active',
    votes = [],
  } = {},
) {
  const url = 'https://www.youtube.com/channel/' + channelId;
  await pool.query(
    'insert into resource_library_channels(theater,id,metadata,state) values($1,$2,$3,$4)',
    [theater, channelId, { title, description, subscriberCount: subscribers, url }, state],
  );
  for (const [genre, videoState, count = 1, available = true] of votes)
    await pool.query(
      `insert into resource_library_videos(theater,channel_id,genre,state,available,id,source,published_at,duration_seconds,metadata)
       select $1,$2,$3,$4,$5,$6 || i,'import',now(),3600,'{"durationSeconds":3600}'::jsonb from generate_series(1,$7) i`,
      [theater, channelId, genre, videoState, available, randomUUID(), count],
    );
  return url;
}

test('channel references admin endpoint requires a session and exposes only a strict read method', async (t) => {
  const { request, asAdmin } = await openAccountHttp(t);
  const list = '/admin-api' + path;
  assert.equal((await request(list + '?theater=zh')).status, 401);
  assert.equal((await request(list, { action: 'create' })).status, 405);
  assert.equal((await request(list + '/candidates?theater=zh')).status, 404);
  const admin = await asAdmin();
  assert.equal((await admin(path, { action: 'extract_from_channels' })).status, 405);
  assert.deepEqual(await json(await admin(path + '?theater=zh')), {
    items: [],
    total: 0,
    page: 1,
    page_size: 12,
  });
  for (const query of [
    '',
    '?theater=pl',
    '?theater=zh&theater=en',
    '?theater=zh&genre=novel',
    '?theater=zh&page=0',
    '?theater=zh&page=9999999',
    '?theater=zh&view=catalog',
  ])
    assert.equal((await admin(path + query)).status, 400, query);
});

test('original channel list ranks available published evidence first, scopes theaters and excludes rejected-only channels', async (t) => {
  const { pool, asAdmin } = await openAccountHttp(t);
  const admin = await asAdmin();
  const description = '欢迎来到星河剧场。\n完整的原始简介 https://example.test/';
  const url = await channel(pool, {
    description,
    subscribers: '99',
    votes: [
      ['live_action', 'published', 1],
      ['animation', 'candidate', 12],
      ['ai_animation', 'published', 2, false],
    ],
  });
  await channel(pool, {
    theater: 'en',
    title: 'English Channel',
    votes: [['animation', 'published', 3]],
  });
  await channel(pool, {
    channelId: id('B'),
    title: '候选频道',
    subscribers: '100',
    votes: [
      ['ai_animation', 'candidate', 4],
      ['live_action', 'candidate', 2],
      ['live_action', 'published', 1, false],
    ],
  });
  await channel(pool, {
    channelId: id('C'),
    title: '未分赛道',
    subscribers: '90071992547409931234',
  });
  await channel(pool, {
    channelId: id('D'),
    title: '并列频道',
    subscribers: 'invalid',
    votes: [
      ['live_action', 'published'],
      ['animation', 'published'],
      ['animation', 'candidate', 6],
    ],
  });
  await channel(pool, {
    channelId: id('E'),
    title: '仅已拒绝',
    votes: [
      ['animation', 'rejected'],
      ['live_action', 'candidate', 2, false],
    ],
  });
  await channel(pool, { channelId: id('F'), title: '隐藏频道', state: 'hidden' });
  await channel(pool, { channelId: id('G'), title: '暂停频道', state: 'paused' });
  await channel(pool, { channelId: id('H'), description: ' \t\n' });
  await channel(pool, { channelId: id('I'), title: '\n\t\u00a0\u3000' });

  const list = (query) => admin(path + '?' + query).then((res) => json(res));
  const zh = await list('theater=zh');
  assert.deepEqual(
    zh.items.map(({ channel_id, genre, subscriber_count }) => [
      channel_id,
      genre,
      subscriber_count,
    ]),
    [
      [id('C'), null, '90071992547409931234'],
      [id('B'), 'ai_animation', '100'],
      [source, 'live_action', '99'],
      [id('D'), null, null],
    ],
  );
  assert.deepEqual(zh.items[2], {
    channel_id: source,
    title: '星河剧场',
    description,
    genre: 'live_action',
    subscriber_count: '99',
    url,
  });
  assert.equal((await list('theater=zh&genre=ai_animation')).items[0].channel_id, id('B'));
  assert.equal((await list('theater=zh&genre=animation')).total, 0);
  assert.equal((await list('theater=en&genre=animation')).items[0].channel_id, source);
  assert.equal((await list('theater=en&genre=live_action')).total, 0);
});

test('channel reference searches and genre filter precede stable numeric paging', async (t) => {
  const { pool, asAdmin } = await openAccountHttp(t);
  const admin = await asAdmin();
  const list = (query) => admin(path + '?theater=en&' + query).then((res) => json(res));
  const sampleIds = [];
  for (let n = 1; n <= 13; n++) {
    const channelId = 'UC' + String(n).padStart(22, '0');
    sampleIds.push(channelId);
    await channel(pool, {
      channelId,
      theater: 'en',
      title: 'Ordinary Channel ' + n,
      description: 'Original 100% description',
      subscribers: '90',
      votes: [['animation', 'published']],
    });
  }
  await channel(pool, {
    channelId: id('Z'),
    theater: 'en',
    title: 'One extra animation',
    description: 'Another introduction',
    subscribers: '91',
    votes: [['animation', 'published']],
  });
  await channel(pool, {
    channelId: id('Y'),
    theater: 'en',
    title: 'Competing short drama',
    description: 'Original 100% description',
    subscribers: '5000',
    votes: [['live_action', 'published']],
  });
  const query = 'genre=animation&q=oRiGiNaL+100%25';
  const first = await list(query);
  const second = await list(query + '&page=2');
  assert.equal(first.total, 13);
  assert.deepEqual(
    first.items.map((row) => row.channel_id),
    sampleIds.slice(0, 12),
  );
  assert.deepEqual(
    second.items.map((row) => row.channel_id),
    sampleIds.slice(12),
  );
  assert.deepEqual(await list(query + '&page=3'), { total: 13, items: [], page: 3, page_size: 12 });
  assert.equal((await list('genre=animation&q=EXTRA+ANIMATION')).total, 1);
  assert.equal((await list('genre=live_action&q=100%25')).total, 1);
});

test('active bound device reads only the paginated member projection without Google or PowerTokens', async (t) => {
  let powerCalls = 0;
  const power = new Proxy(
    {},
    {
      get() {
        powerCalls++;
        throw new Error('unexpected upstream');
      },
    },
  );
  const { pool, account, request } = await openAccountHttp(t, { power });
  await channel(pool, { votes: [['live_action', 'published']] });
  await channel(pool, {
    channelId: id('B'),
    title: 'Comic stories',
    theater: 'en',
    votes: [['animation', 'candidate']],
  });
  const token = randomBytes(32).toString('base64url');
  const device = 'ab'.repeat(32);
  const {
    rows: [member],
  } = await pool.query(
    "insert into members(email,review_state) values('reference@example.test','pending') returning id",
  );
  await pool.query(
    "insert into account_sessions(digest,member_id,device_public_key,expires) values($1,$2,$3,now()+interval '1 hour')",
    [createHash('sha256').update(token).digest('hex'), member.id, device],
  );
  const read = (input = { theater: 'zh' }) => account('channel-references', input, token);
  assert.equal((await account('channel-references', { theater: 'zh' })).status, 401);
  assert.equal((await read()).status, 403);
  await pool.query("update members set review_state='approved' where id=$1", [member.id]);
  assert.equal((await read()).status, 403);
  const {
    rows: [card],
  } = await pool.query(
    "insert into cards(digest,days,device,activated) values('ref-fixture',30,$1,now()) returning id",
    ['cd'.repeat(32)],
  );
  await pool.query('update members set card_id=$1 where id=$2', [card.id, member.id]);
  assert.equal((await read()).status, 403);
  await pool.query('update cards set device=$1 where id=$2', [device, card.id]);
  const data = await json(await read());
  assert.deepEqual(data, {
    items: [
      {
        channel_id: source,
        title: '星河剧场',
        description: '频道原始介绍。',
        genre: 'live_action',
        subscriber_count: '100',
      },
    ],
    total: 1,
    page: 1,
    page_size: 12,
  });
  assert.equal(
    (await json(await read({ theater: 'en', genre: 'animation' }))).items[0].channel_id,
    id('B'),
  );
  assert.deepEqual(await json(await read({ theater: 'zh', genre: 'live_action', page: 2 })), {
    items: [],
    total: 1,
    page: 2,
    page_size: 12,
  });
  for (const input of [
    { theater: 'de' },
    { theater: 'zh', page: '1' },
    { theater: 'zh', q: 'search' },
    {},
  ])
    assert.equal((await read(input)).status, 400);
  assert.equal(
    (await request('/api/account/v1/channel-references?theater=zh', { theater: 'zh' })).status,
    400,
  );
  assert.equal((await request('/api/account/v1/channel-references')).status, 405);
  await pool.query('update cards set enabled=false where id=$1', [card.id]);
  assert.equal((await read()).status, 403);
  assert.equal(powerCalls, 0);
});
