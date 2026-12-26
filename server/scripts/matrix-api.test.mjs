import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const origin = 'http://127.0.0.1:4200';
Object.assign(process.env, {
  FRONTEND_URL: origin,
  NOT_SECURED: 'true',
  JWT_SECRET: randomBytes(32).toString('hex'),
  DATABASE_URL: 'postgresql://localhost/matrix_test',
  REDIS_URL: 'redis://127.0.0.1:6379',
  TEMPORAL_ADDRESS: '127.0.0.1:7233',
  TEMPORAL_NAMESPACE: 'matrix-test',
  MCP_ONLY: 'true',
  RUN_CRON: 'true',
});
const dist = '../apps/backend/dist/';
const api = dist + 'apps/backend/src/matrix/';
const { Test } = require('@nestjs/testing');
const { PrismaService } = require(dist +
  'libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
const { AuthService } = require(dist + 'libraries/helpers/src/auth/auth.service.js');
const { expandPosts, expandPostsList } = require(dist +
  'libraries/helpers/src/utils/posts.list.minify.js');
const user = {
  id: 'u1',
  email: 'admin@example.test',
  providerName: 'LOCAL',
  activated: true,
  password: AuthService.hashPassword('test-password'),
  lastReadNotifications: new Date(0),
};
const member = {
  id: 'admin',
  matrixOperator: false,
  mustChangePassword: false,
  matrixSessionId: null,
  accessRevision: 0,
  role: 'ADMIN',
  organization: { id: 'matrix-a', name: 'Matrix A' },
};
const channel = {
  id: 'a',
  name: 'A',
  providerIdentifier: 'youtube',
  postingTimes: '[{"time":120}]',
  internalId: 'channel-id',
};
const queries = [];
const prisma = {
  user: { findMany: async () => [user], findFirst: async () => user },
  $transaction: async (fn) => fn(prisma),
  $queryRaw: async () => [{ id: 'matrix-a' }],
  userOrganization: {
    updateMany: async ({ where, data }) => {
      if (
        where.id !== member.id ||
        (where.matrixSessionId !== undefined && where.matrixSessionId !== member.matrixSessionId)
      )
        return { count: 0 };
      Object.assign(member, data);
      return { count: 1 };
    },
    findFirst: async ({ where }) =>
      where.userId === 'u1' &&
      where.disabled === false &&
      (!where.organizationId || where.organizationId === 'matrix-a')
        ? member
        : null,
  },
  integration: {
    findMany: async (query) => {
      queries.push(query);
      return [channel];
    },
  },
  post: {
    findMany: async (query) => {
      queries.push(query);
      return [];
    },
    count: async (query) => {
      queries.push(query);
      return 0;
    },
  },
  notifications: {
    findMany: async (q) => {
      queries.push(q);
      return [];
    },
    count: async (q) => {
      queries.push(q);
      return 0;
    },
  },
};
let app, base;
const headers = { 'Content-Type': 'application/json', Origin: origin, 'X-Matrix-CSRF': '1' };
const body = JSON.stringify({ email: user.email, password: 'test-password', provider: 'LOCAL' });
const request = (url, options = {}) => fetch(base + url, options);
async function login() {
  const res = await request('/auth/login', { method: 'POST', headers, body });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { login: true });
  assert.ok(!res.headers.has('auth'), '会话不可通过 JS 响应头读取');
  const auth = res.headers.getSetCookie().find((v) => v.startsWith('auth='));
  assert.match(auth, /HttpOnly/i);
  return auth.split(';')[0];
}

before(async () => {
  const { MatrixApiModule } = require(api + 'api.module.js');
  const { configureApi } = require(api + 'http.js');
  const module = await Test.createTestingModule({ imports: [MatrixApiModule] })
    .overrideProvider(PrismaService)
    .useValue(prisma)
    .compile();
  app = module.createNestApplication();
  configureApi(app);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});
after(async () => {
  await app?.close();
});

test('上游变量不能恢复注册、公共发布、支付、AI、自动化或邮件入口', async () => {
  assert.equal((await request('/')).status, 200);
  assert.deepEqual(await (await request('/auth/can-register')).json(), { register: false });
  const cookie = await login();
  for (const [method, path] of [
    ['POST', '/auth/register'],
    ['POST', '/auth/forgot'],
    ['POST', '/public/v1/posts'],
    ['POST', '/posts'],
    ['PUT', '/posts/p1/date'],
    ['POST', '/copilot/chat'],
    ['GET', '/mcp'],
    ['POST', '/stripe/webhook'],
    ['GET', '/billing'],
    ['GET', '/autopost'],
    ['GET', '/automations'],
    ['GET', '/clipping'],
    ['POST', '/user/t'],
    ['GET', '/integrations/social/tiktok'],
    ['POST', '/integrations/provider/youtube/connect'],
  ]) {
    const response = await request(path, { method, headers: { ...headers, cookie } });
    assert.equal(response.status, 404, method + ' ' + path);
  }
});

test('登录只接受本地账号与受信任的 JSON 写请求，退出时清除会话', async () => {
  for (const extra of [
    { Origin: 'https://invalid.test' },
    { 'X-Matrix-CSRF': '' },
    { 'Content-Type': 'text/plain' },
  ]) {
    assert.equal(
      (await request('/auth/login', { method: 'POST', headers: { ...headers, ...extra }, body }))
        .status,
      403,
    );
  }
  for (const patch of [
    { provider: 'GOOGLE' },
    { password: 'mismatch' },
    { providerToken: 'x', password: null },
  ]) {
    assert.equal(
      (
        await request('/auth/login', {
          method: 'POST',
          headers,
          body: JSON.stringify({ ...JSON.parse(body), ...patch }),
        })
      ).status,
      400,
    );
  }
  const oversized = JSON.stringify({ ...JSON.parse(body), padding: [Array(9999).fill(1), [1]] });
  assert.equal(
    (await request('/auth/login', { method: 'POST', headers, body: oversized })).status,
    413,
  );
  const cookie = await login();
  const res = await request('/user/logout', { method: 'POST', headers: { ...headers, cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /auth=;/);
});

test('组织与成员资格每次重查，停用、成员降权、旧会话和伪造的组织选择不得读日历', async () => {
  const cookie = await login();
  const read = (h = {}) => request('/user/self', { headers: { cookie, ...h } });
  const self = await (await read()).json();
  assert.equal(self.orgId, 'matrix-a');
  assert.equal(self.role, 'ADMIN');
  assert.ok(!('password' in self || 'apiKey' in self));
  assert.equal((await request('/posts/list')).status, 403);
  assert.equal((await read({ showorg: 'matrix-b' })).status, 403);
  try {
    member.role = 'USER';
    assert.equal((await request('/posts/list', { headers: { cookie } })).status, 403);
    member.role = 'ADMIN';
    user.activated = false;
    assert.equal((await read()).status, 403);
    user.activated = true;
    user.sessionsValidAfter = new Date(Date.now() + 5000);
    assert.equal((await read()).status, 403);
  } finally {
    member.role = 'ADMIN';
    user.activated = true;
    user.sessionsValidAfter = null;
  }
});

test('频道、日历、列表和计数先按组织和平台过滤，查询不请求频道凭据', async () => {
  const cookie = await login();
  const get = async (url) => {
    const res = await request(url, { headers: { cookie } });
    assert.equal(res.status, 200);
    return res.json();
  };
  queries.length = 0;
  const { integrations } = await get('/integrations/list');
  assert.equal(integrations[0].identifier, 'youtube');
  assert.deepEqual(integrations[0].time, [{ time: 120 }]);
  const [channels] = queries.splice(0);
  assert.equal(channels.where.organizationId, 'matrix-a');
  assert.deepEqual(channels.where.providerIdentifier.in, ['youtube']);
  assert.ok(channels.select && !channels.select.token && !channels.select.refreshToken);
  const calendar = expandPosts(await get('/posts?startDate=2026-12-01&endDate=2026-12-31'));
  assert.deepEqual(calendar.posts, []);
  assert.equal(expandPostsList(await get('/posts/list?integrations=a,b')).total, 0);
  assert.equal(queries.length, 4);
  for (const { where } of queries) {
    assert.equal(where.integration.organizationId, 'matrix-a');
    assert.deepEqual(where.integration.providerIdentifier.in, ['youtube']);
  }
  assert.equal((await get('/notifications')).total, 0);
  assert.deepEqual((await get('/notifications/list')).notifications, []);
});

test('无效的频道排期值不导致整个只读日历不可用', async () => {
  const cookie = await login();
  try {
    for (const times of ['not-json', '{}', 'null']) {
      channel.postingTimes = times;
      const response = await request('/integrations/list', { headers: { cookie } });
      assert.equal(response.status, 200);
      const { integrations } = await response.json();
      assert.deepEqual(integrations[0].time, []);
    }
  } finally {
    channel.postingTimes = '[{"time":120}]';
  }
});

test('频道筛选同时支持逗号列表和重复查询键，查询与总数范围相同', async () => {
  const cookie = await login();
  for (const filters of ['integrations=a,b', 'integrations=a&integrations=b']) {
    queries.length = 0;
    const response = await request('/posts/list?' + filters, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.equal(queries.length, 2);
    for (const { where } of queries) assert.deepEqual(where.integration.id.in, ['a', 'b']);
  }
});

test('退出撤销服务端会话且旧 Cookie 不可重用', async () => {
  const cookie = await login();
  const response = await request('/user/logout', {
    method: 'POST',
    headers: { ...headers, cookie },
    body: '{}',
  });
  assert.equal(response.status, 200);
  assert.equal((await request('/user/self', { headers: { cookie } })).status, 403);
});

test('仅新建的运营成员可使用首次改密会话，改密前拒绝业务请求', async () => {
  const previous = { ...member };
  try {
    Object.assign(member, { role: 'USER', matrixOperator: true, mustChangePassword: true });
    const result = await request('/auth/login', { method: 'POST', headers, body });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('x-matrix-password-required'), '1');
    const cookie = result.headers
      .getSetCookie()
      .find((v) => v.startsWith('auth='))
      .split(';')[0];
    for (const path of [
      '/user/self',
      '/posts/list',
      '/integrations/list',
      '/notifications',
      '/posts/tags',
    ]) {
      const response = await request(path, { headers: { cookie } });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('x-matrix-password-required'), '1');
    }
    assert.equal(
      (
        await request('/user/change-password', {
          method: 'POST',
          headers: { ...headers, cookie },
          body: JSON.stringify({ currentPassword: 'test-password', newPassword: 'test-password' }),
        })
      ).status,
      400,
    );
  } finally {
    Object.assign(member, previous);
  }
});

test('运营账号仅在本人获分配的频道范围内读取列表、计数和通知', async () => {
  const previous = { ...member };
  try {
    Object.assign(member, {
      id: 'operator',
      role: 'USER',
      matrixOperator: true,
      mustChangePassword: false,
    });
    const cookie = await login();
    const get = async (url) => {
      const res = await request(url, { headers: { cookie } });
      assert.equal(res.status, 200);
      return res.json();
    };
    queries.length = 0;
    await get('/integrations/list');
    await get('/posts?startDate=2026-12-01&endDate=2026-12-31');
    await get('/posts/list?integrations=other');
    await get('/notifications');
    await get('/notifications/list');
    assert.equal(queries.length, 7);
    for (const { where } of queries) {
      const channel = where.integration || where.matrixChannel || where;
      assert.equal(channel.matrixOwnerId, 'operator');
      assert.equal(channel.organizationId, 'matrix-a');
    }
    assert.equal((await request('/matrix/members', { headers: { cookie } })).status, 403);
    assert.equal(
      (
        await request('/matrix/members', {
          method: 'POST',
          headers: { ...headers, cookie },
          body: '{}',
        })
      ).status,
      403,
    );
  } finally {
    Object.assign(member, previous);
  }
});
