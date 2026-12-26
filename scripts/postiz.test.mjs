import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  expandPosts,
  expandPostsList,
  minifyPosts,
  minifyPostsList,
} from '../server/apps/backend/dist/libraries/helpers/src/utils/posts.list.minify.js';
import {
  hasMoreArrayItemsThan,
  MAX_REQUEST_ARRAY_ITEMS,
} from '../server/apps/backend/dist/libraries/helpers/src/utils/array.items.limit.js';

const server = new URL('../server/', import.meta.url);
const requireServer = createRequire(new URL('package.json', server));

test('Postiz 三个应用已生成入口文件，数据库客户端和原生依赖可离线加载', () => {
  const manifest = requireServer('./package.json');
  assert.equal(process.versions.node, manifest.engines.node);
  for (const entry of [
    'apps/frontend/.next/BUILD_ID',
    'apps/backend/dist/apps/backend/src/main.js',
    'apps/orchestrator/dist/apps/orchestrator/src/main.js',
  ]) {
    assert.ok(statSync(new URL(entry, server)).size > 0, entry);
  }
  assert.equal(typeof requireServer('@prisma/client').PrismaClient, 'function');
  assert.equal(typeof requireServer('@temporalio/worker').Runtime.install, 'function');
  const bcrypt = requireServer('bcrypt');
  assert.ok(bcrypt.compareSync('sample', bcrypt.hashSync('sample', 4)));
});

const posts = [
  {
    id: 'post-1',
    integration: { id: 'channel-a', providerIdentifier: 'youtube', name: '悬疑剧场' },
    publishDate: '2026-12-25T12:00:00.000Z',
    releaseId: '00123456789',
    state: 'PUBLISHED',
    group: 'group-a',
    tags: [{ tag: { id: 'tag-1', name: '悬疑', color: '#2563eb', orgId: 'matrix-a' } }],
  },
  {
    id: 'post-2',
    integration: { id: 'channel-b', providerIdentifier: 'youtube', name: '甜宠剧场' },
    publishDate: '2026-12-26T01:00:00.000Z',
    releaseId: null,
    state: 'QUEUE',
    group: 'group-b',
    tags: [],
  },
];

test('日历压缩后经 JSON 往返，频道、发布时间、平台 ID、分组和标签保持对应', () => {
  const wire = JSON.parse(JSON.stringify(minifyPosts({ posts: structuredClone(posts) })));
  assert.equal(wire.p[0].n.i, 'channel-a');
  assert.equal(wire.p[0].tg[0].t.n, '悬疑');
  assert.deepEqual(expandPosts(wire), { posts });
});

test('列表与日历还原相同的帖子，末页保留分页信息', () => {
  const page = { posts, total: 4, page: 2, limit: 2, hasMore: false };
  const wire = JSON.parse(JSON.stringify(minifyPostsList(structuredClone(page))));
  assert.deepEqual(expandPostsList(wire), page);
});

test('请求数组跨层累计，恰好达到默认上限时放行，多一项时拦截', () => {
  assert.equal(MAX_REQUEST_ARRAY_ITEMS, 10_000);
  const tags = Array(9_997).fill('悬疑');
  const body = { posts: [{ tags }, { tags: ['甜宠'] }] };
  assert.equal(hasMoreArrayItemsThan(body), false);
  tags.push('古装');
  assert.equal(hasMoreArrayItemsThan(body), true);
});
