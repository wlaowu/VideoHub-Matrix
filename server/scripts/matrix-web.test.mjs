import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
globalThis.AsyncLocalStorage = AsyncLocalStorage;
// The component suite checks CSS separately. Node only needs the DOM behavior here.
require.extensions['.css'] = () => {};
const { NextRequest } = require('next/server');
const { unstable_doesMiddlewareMatch } = require('next/experimental/testing/server');
const root = fileURLToPath(new URL('../', import.meta.url));
require('ts-node').register({
  project: root + 'apps/frontend/tsconfig.json',
  transpileOnly: true,
  moduleTypes: { '**': 'cjs' },
  compilerOptions: { module: 'CommonJS', jsx: 'react-jsx' },
});
require('tsconfig-paths').register({
  baseUrl: root,
  paths: require('../tsconfig.base.json').compilerOptions.paths,
});

const { proxy, config } = require('@gitroom/frontend/proxy');
const origin = 'https://matrix.example.test';
function request(path, signedIn = false) {
  const url = new URL(path, origin).href;
  assert.ok(unstable_doesMiddlewareMatch({ config, url }), path);
  return proxy(new NextRequest(url, { headers: signedIn ? { cookie: 'auth=fixture' } : {} }));
}

test('未登录仍转 /auth，两个登录地址可达。先核对角色再进入总览或日历', async (t) => {
  t.mock.property(process, 'env', { FRONTEND_URL: origin, IS_GENERAL: '' });
  for (const path of ['/', '/launches?display=list']) {
    assert.equal((await request(path)).headers.get('location'), origin + '/auth');
  }
  for (const signedIn of [false, true]) {
    const redirect = await request('/auth/register?provider=GOOGLE', signedIn);
    assert.equal(redirect.status, 307);
    assert.equal(redirect.headers.get('location'), origin + '/auth/login');
  }
  for (const path of ['/auth', '/auth/login']) {
    assert.equal((await request(path)).headers.get('x-middleware-next'), '1');
    assert.equal((await request(path, true)).headers.get('location'), origin + '/');
  }
  assert.equal((await request('/', true)).headers.get('x-middleware-next'), '1');
  const { landingPage } = require('@gitroom/frontend/matrix/web');
  assert.equal(landingPage({ role: 'ADMIN', orgId: 'a' }), '/overview');
  assert.equal(landingPage({ role: 'SUPERADMIN', orgId: 'a' }), '/overview');
  assert.equal(landingPage({ role: 'USER', orgId: 'a' }), '/launches');
  const calendar = await request('/launches?display=list&org=x&added=twitter', true);
  assert.equal(calendar.headers.get('x-middleware-next'), '1');
  assert.equal(calendar.headers.get('set-cookie'), null);
  const logout = await request('/auth/logout', true);
  assert.equal(logout.headers.get('location'), origin + '/auth/login');
  assert.match(logout.headers.get('set-cookie'), /auth=;/);
  for (const flag of ['true', 'false']) {
    process.env.NOT_SECURED = flag;
    const cleared = (await request('/auth/logout', true)).cookies.get('auth');
    assert.equal(cleared.httpOnly, true);
    assert.equal(cleared.secure, flag !== 'true');
    assert.equal(cleared.maxAge, 0);
  }
});

test('上游入口对匿名和已登录访问均关闭', async () => {
  for (const path of [
    '/agents',
    '/agents/123',
    '/analytics',
    '/billing',
    '/billing/lifetime',
    '/plugs',
    '/automations',
    '/media',
    '/third-party',
    '/settings',
    '/admin/stats',
    '/oauth/authorize',
    '/integrations/social/youtube',
    '/integrations/social/x',
    '/integrations/connect/token',
    '/provider/add',
    '/modal/default/all',
    '/review-ask/yes',
    '/p/post',
    '/delete-account/confirm',
    '/api/uploads/sample.mp4',
    '/uploads/sample.mp4',
    '/g.js',
    '/f.js',
    '/x.js',
    '/l.js',
    '/auth/forgot',
    '/auth/activate/code',
    '/launches/other',
    '/new-upstream-page',
  ]) {
    for (const signedIn of [false, true]) {
      assert.equal((await request(path, signedIn)).status, 404, path);
    }
  }
});

test('安装、构建和运行不抓取营销脚本，静态资源可达且没有上传路径转发', async () => {
  const { scripts } = require('../apps/frontend/package.json');
  for (const script of ['fetch-gtm', 'fetch-pixels']) {
    assert.equal(scripts[script], 'node scripts/' + script + '.mjs');
  }
  for (const [name, command] of Object.entries(scripts)) {
    if (!name.startsWith('fetch-')) assert.doesNotMatch(command, /fetch-(gtm|pixels)/);
  }
  for (const path of ['/_next/static/chunk.js', '/icons/platforms/youtube.svg', '/favicon.ico']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url: origin + path }), false);
  }
  const { default: next } = await import('../apps/frontend/next.config.js');
  assert.equal(next.redirects, undefined);
  assert.equal(next.rewrites, undefined);
  const [headers] = await next.headers();
  assert.equal(headers.source, '/:path*');
  assert.equal(
    headers.headers.find((item) => item.key === 'Content-Security-Policy').value,
    "frame-ancestors 'self'",
  );
});

const { matrixRequest, isMatrixAdmin } = require('@gitroom/frontend/matrix/web');

test('仅已有管理成员能继续加载工作区，登录和退出都携带 CSRF 头', async (t) => {
  for (const role of ['ADMIN', 'SUPERADMIN']) {
    assert.equal(isMatrixAdmin({ orgId: 'team', role }), true);
  }
  for (const user of [null, {}, { role: 'ADMIN' }, { orgId: 'team', role: 'USER' }]) {
    assert.equal(isMatrixAdmin(user), false);
  }
  const { customFetch } = require('@gitroom/helpers/utils/custom.fetch.func');
  const fetchMatrix = customFetch(
    { baseUrl: origin, beforeRequest: matrixRequest },
    undefined,
    undefined,
    false,
  );
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return Response.json({});
  });
  for (const path of ['/auth/login', '/user/logout']) {
    await fetchMatrix(path, { method: 'POST', body: '{}' });
    const { url, options } = calls.at(-1);
    assert.equal(url, origin + path);
    assert.equal(options.headers['X-Matrix-CSRF'], '1');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.credentials, 'include');
  }
  await fetchMatrix('/posts/list?page=1');
  assert.equal(calls.at(-1).options.credentials, 'include');
  for (const path of ['/billing', '/copilot/chat', '/integrations/social/youtube', '/sets']) {
    await assert.rejects(fetchMatrix(path), /Unavailable Matrix/);
  }
  await assert.rejects(fetchMatrix('/posts', { method: 'POST' }), /Unavailable Matrix/);
  await assert.rejects(fetchMatrix('/posts/123/date', { method: 'PUT' }), /Unavailable Matrix/);
  assert.equal(calls.length, 3);
});

test('频道、日历和列表仅展示 YouTube，首屏与翻页不请求未开放功能', async (t) => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: origin + '/launches' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = window.localStorage;
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.Node = window.Node;
  window.matchMedia = () => ({ matches: false });
  t.after(() => {
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.localStorage;
    delete globalThis.HTMLElement;
    delete globalThis.Node;
  });
  const { render, cleanup, waitFor, fireEvent, within } = require('@testing-library/react');
  const { createElement: h } = require('react');
  const {
    SearchParamsContext,
  } = require('next/dist/shared/lib/hooks-client-context.shared-runtime');
  const { FetchWrapperComponent } = require('@gitroom/helpers/utils/custom.fetch');
  const { AppRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime');
  const { minifyPosts, minifyPostsList } = require('@gitroom/helpers/utils/posts.list.minify');
  const channels = ['youtube', 'x', 'tiktok', 'youtube'].map((identifier, i) => ({
    id: String(i),
    identifier,
    name: 'Channel ' + i,
    time: [],
  }));
  const posts = channels.map(({ id, identifier }) => ({
    id,
    integration: { id, providerIdentifier: identifier },
    publishDate: new Date(2026, 11, 25, 12).toISOString(),
    content: 'Schedule ' + id,
    state: 'DRAFT',
    tags: [],
  }));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const target = new URL(url);
    requests.push(target);
    if (target.pathname === '/integrations/list') return Response.json({ integrations: channels });
    if (target.pathname === '/posts') return Response.json(minifyPosts({ posts }));
    if (target.pathname === '/posts/list') {
      return Response.json(
        minifyPostsList({ posts, total: 101, limit: 100, page: 0, hasMore: true }),
      );
    }
    throw new Error('Unexpected endpoint ' + url);
  });
  const { default: Launches } = require('@gitroom/frontend/app/(app)/(site)/launches/page');
  const params = new URLSearchParams('display=day&startDate=2026-12-25&endDate=2026-12-25');
  // Observe the page without the request guard, so a hidden component trying
  // to fetch a disabled endpoint is visible in the request list.
  const view = render(
    h(
      FetchWrapperComponent,
      { baseUrl: origin },
      h(
        AppRouterContext.Provider,
        { value: {} },
        h(SearchParamsContext.Provider, { value: params }, await Launches()),
      ),
    ),
  );
  try {
    const item = await view.findByText('Schedule 0');
    assert.ok(view.getByText('Schedule 3'));
    assert.equal(view.queryByText(/^Schedule [12]$/), null);
    assert.equal(view.container.querySelector('[draggable="true"]'), null);
    assert.equal(view.container.querySelector('[data-tooltip-content="Search posts"]'), null);
    assert.match(view.container.textContent, /Read only/);
    assert.equal(view.getByRole('button', { name: 'Day' }).getAttribute('aria-pressed'), 'true');
    assert.equal(view.getByRole('button', { name: 'Week' }).getAttribute('aria-pressed'), 'false');
    assert.equal(view.getByRole('button', { name: 'Month' }).getAttribute('aria-pressed'), 'false');
    assert.ok(view.getByRole('button', { name: 'Previous period' }));
    assert.ok(view.getByRole('button', { name: 'Next period' }));
    assert.ok(view.getByRole('button', { name: 'Today' }));
    fireEvent.click(item);
    fireEvent.click(view.getByText('List'));
    await view.findByText('Schedule 0');
    assert.equal(view.getByRole('button', { name: 'List' }).getAttribute('aria-pressed'), 'true');
    assert.equal(view.getByRole('button', { name: 'All' }).getAttribute('aria-pressed'), 'true');
    assert.ok(view.getByText('Schedule 3'));
    assert.equal(view.queryByText(/^Schedule [12]$/), null);
    assert.match(view.getByRole('navigation').textContent, /1 of 2/);
    fireEvent.click(view.getByRole('button', { name: 'Next' }));
    await waitFor(() => assert.match(view.getByRole('navigation').textContent, /2 of 2/));
    assert.equal(requests.at(-1).searchParams.get('page'), '1');
    const filter = view.container.querySelector('[data-tooltip-content="Select Channels"]');
    assert.equal(filter.tagName, 'BUTTON');
    assert.equal(filter.getAttribute('aria-expanded'), 'false');
    fireEvent.click(filter);
    assert.equal(filter.getAttribute('aria-expanded'), 'true');
    const menu = within(document.getElementById(filter.getAttribute('aria-controls')));
    assert.equal(document.activeElement, menu.getByRole('checkbox', { name: 'Select all' }));
    assert.ok(menu.getByText('Channel 3'));
    assert.equal(view.queryByText(/^Channel [12]$/), null);
    const channel = menu.getByRole('checkbox', { name: 'Channel 0' });
    assert.ok(channel.checked);
    fireEvent.click(channel);
    assert.equal(channel.checked, false);
    assert.ok(menu.getByRole('checkbox', { name: 'Channel 3' }).checked);
    fireEvent.keyDown(channel, { key: 'Escape' });
    assert.equal(filter.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, filter);
    await view.findByText('Schedule 3');
    assert.equal(view.queryByText('Schedule 0'), null);
    assert.equal(requests.at(-1).searchParams.get('page'), '0');
    assert.equal(requests.at(-1).searchParams.get('integrations'), '3');
    assert.deepEqual(
      requests.map((item) => item.pathname),
      ['/integrations/list', '/posts', '/posts/list', '/posts/list', '/posts/list'],
    );

    // On phones the same selected ids appear in a named sheet. Opening and
    // dismissing it must never change the filters or cause a network read.
    const sheetTrigger = view
      .getAllByRole('button', { name: 'Select Channels' })
      .find((button) => button !== filter);
    sheetTrigger.focus();
    fireEvent.click(sheetTrigger);
    const sheet = within(document.getElementById(sheetTrigger.getAttribute('aria-controls')));
    const close = sheet.getByRole('button', { name: 'Close' });
    const done = sheet.getByRole('button', { name: 'Done' });
    assert.equal(document.activeElement, close);
    assert.equal(sheet.getByRole('checkbox', { name: 'Channel 0' }).checked, false);
    assert.equal(sheet.getByRole('checkbox', { name: 'Channel 3' }).checked, true);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, done);
    fireEvent.keyDown(done, { key: 'Tab' });
    assert.equal(document.activeElement, close);
    fireEvent.keyDown(close, { key: 'Escape' });
    assert.equal(document.activeElement, sheetTrigger);
    assert.equal(sheetTrigger.getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.classList.contains('bottomSheetOpen'), false);
    assert.equal(requests.length, 5);

    // A breakpoint can hide the active trigger without firing a focus event.
    // JSDOM has no CSS layout, so supply the toolbar's two visibility states.
    const desktopAnchor = filter.parentElement;
    const desktopRect = t.mock.method(desktopAnchor, 'getBoundingClientRect', () => ({ width: 0 }));
    fireEvent.click(filter);
    fireEvent(window, new window.Event('resize'));
    assert.equal(filter.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, sheetTrigger);
    desktopRect.mock.restore();
    fireEvent.click(sheetTrigger);
    const visible = t.mock.method(filter, 'getClientRects', () => [new window.DOMRect()]);
    fireEvent(window, new window.Event('resize'));
    assert.equal(sheetTrigger.getAttribute('aria-expanded'), 'false');
    assert.equal(document.body.classList.contains('bottomSheetOpen'), false);
    assert.equal(document.activeElement, filter);
    visible.mock.restore();
    assert.equal(requests.length, 5);

    // Date navigation is distinct from list pagination. Keep the query and view names in sync.
    for (const name of ['Week', 'Month', 'Day']) {
      const control = view.getByRole('button', { name });
      fireEvent.click(control);
      assert.equal(control.getAttribute('aria-pressed'), 'true');
      assert.equal(new URL(window.location.href).searchParams.get('display'), name.toLowerCase());
      await waitFor(() =>
        assert.equal(requests.at(-1).searchParams.get('display'), name.toLowerCase()),
      );
      assert.equal(requests.at(-1).pathname, '/posts');
      assert.equal(view.container.querySelector('[draggable="true"]'), null);
    }
    const before = new URL(window.location.href).searchParams.get('startDate');
    fireEvent.click(view.getByRole('button', { name: 'Previous period' }));
    assert.notEqual(new URL(window.location.href).searchParams.get('startDate'), before);
    fireEvent.click(view.getByRole('button', { name: 'Next period' }));
    assert.equal(new URL(window.location.href).searchParams.get('startDate'), before);
    assert.ok(requests.slice(5).every((r) => r.pathname === '/posts'));

    await t.test('只读日历区分加载、失败、空结果和同一时段的四种发布状态', async () => {
      const { Calendar } = require('@gitroom/frontend/components/launches/calendar');
      const { CalendarContext } = require('@gitroom/frontend/components/launches/calendar.context');
      const { DNDProvider } = require('@gitroom/frontend/components/launches/helpers/dnd.provider');
      const { fromUtc } = require('@gitroom/frontend/components/layout/set.timezone');
      const states = ['QUEUE', 'DRAFT', 'PUBLISHED', 'ERROR'];
      const entries = states.map((state, index) => ({
        ...posts[0],
        id: 'readonly-' + index,
        content: 'Work ' + index,
        state,
        // An old error on a successful row must not be presented as a current failure.
        error: state === 'ERROR' ? 'Channel unavailable' : 'Previous error',
        note: state === 'PUBLISHED' ? 'Published note' : null,
      }));
      const dates = new Map(entries.map((entry) => [entry, fromUtc(entry.publishDate)]));
      let retries = 0;
      const calendar = (changes) =>
        h(
          DNDProvider,
          null,
          h(
            CalendarContext.Provider,
            {
              value: {
                readOnly: true,
                display: 'day',
                startDate: '2026-12-25',
                integrations: [channels[0]],
                posts: [],
                postDates: dates,
                currentHour: dates.get(entries[0]),
                reloadCalendarView: () => retries++,
                ...changes,
              },
            },
            h(Calendar),
          ),
        );
      view.rerender(calendar({ loading: true }));
      assert.equal(view.getByRole('status').getAttribute('aria-busy'), 'true');
      view.rerender(calendar({ loadFailed: true }));
      assert.match(view.getByRole('alert').textContent, /Unable to load posts/);
      fireEvent.click(view.getByRole('button', { name: 'Try again' }));
      assert.equal(retries, 1);
      view.rerender(calendar({}));
      assert.ok(view.getByText('No posts found'));
      view.rerender(calendar({ posts: entries }));
      assert.equal(view.getAllByRole('article').length, 3);
      const disclosure = view.getByRole('button', { expanded: false });
      fireEvent.click(disclosure);
      assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
      const rows = view.getAllByRole('article');
      assert.deepEqual(
        rows.map((row) => row.dataset.state),
        states,
      );
      assert.equal(
        new Set(rows.map((row) => row.querySelector('.vh-date-state svg').innerHTML)).size,
        4,
      );
      for (const [index, label] of ['Scheduled', 'Draft', 'Published', 'Failed'].entries()) {
        assert.ok(within(rows[index]).getByText(label));
        assert.equal(within(rows[index]).queryByRole('button'), null);
      }
      assert.equal(view.queryByText('Previous error'), null);
      assert.ok(view.getByText('Channel unavailable'));
      assert.ok(view.getByText('Published note'));
      fireEvent.click(disclosure);
      assert.equal(view.getAllByRole('article').length, 3);
    });
  } finally {
    cleanup();
    await new Promise((resolve) => setImmediate(resolve));
  }
});

test('保留本地登录表单和日历菜单，忽略支付和 OAuth 等环境配置', async (t) => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: origin + '/auth?provider=GOOGLE&code=sample',
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  t.after(() => {
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
  });
  const { createElement: h } = require('react');
  const { render, waitFor, renderHook, fireEvent, cleanup } = require('@testing-library/react');
  const { useMenuItem } = require('@gitroom/frontend/components/layout/top.menu');
  const { VariableContextComponent } = require('@gitroom/react/helpers/variable.context');
  const { default: LayoutContext } = require('@gitroom/frontend/components/layout/layout.context');
  const { default: Login } = require('@gitroom/frontend/app/(app)/auth/page');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return new Response('Invalid login', { status: 400 });
  });
  const wrapper = ({ children }) =>
    h(
      VariableContextComponent,
      {
        backendUrl: origin,
        isGeneral: true,
        genericOauth: true,
        billingEnabled: true,
        automations: true,
      },
      h(LayoutContext, null, children),
    );
  try {
    const menu = renderHook(() => useMenuItem(), { wrapper });
    await waitFor(() =>
      assert.deepEqual(
        menu.result.current.all.map(({ path }) => path),
        ['/launches'],
      ),
    );
    const view = render(await Login(), { wrapper });
    const email = await view.findByRole('textbox');
    const password = view.container.querySelector('input[type=password]');
    assert.ok(password);
    const buttons = view.getAllByRole('button');
    const submit = buttons.filter((button) => button.type === 'submit');
    assert.equal(submit.length, 1);
    assert.equal(buttons.length, 2);
    const reveal = view.getByRole('button', { name: '显示密码' });
    assert.equal(reveal.type, 'button');
    assert.equal(reveal.getAttribute('aria-controls'), password.id);
    fireEvent.click(reveal);
    assert.equal(password.type, 'text');
    assert.equal(reveal.getAttribute('aria-pressed'), 'true');
    fireEvent.click(reveal);
    assert.equal(password.type, 'password');
    assert.equal(view.queryByRole('link'), null);
    assert.equal(calls.length, 0);
    fireEvent.change(email, { target: { value: 'admin@example.test' } });
    fireEvent.change(password, { target: { value: 'fixture' } });
    fireEvent.click(submit[0]);
    await waitFor(() => assert.equal(calls.length, 1));
    assert.equal(calls[0].url, origin + '/auth/login');
    assert.equal(calls[0].options.headers['X-Matrix-CSRF'], '1');
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      email: 'admin@example.test',
      password: 'fixture',
      provider: 'LOCAL',
    });
    await waitFor(() => assert.equal(email.getAttribute('aria-invalid'), 'true'));
  } finally {
    cleanup();
  }
});

test('首次改密路由只给已登录用户，成员管理写入带 CSRF 且不能打开旧业务', async (t) => {
  t.mock.property(process, 'env', { FRONTEND_URL: origin });
  assert.equal((await request('/auth/change-password')).headers.get('location'), origin + '/auth');
  assert.equal(
    (await request('/auth/change-password', true)).headers.get('x-middleware-next'),
    '1',
  );
  for (const path of [
    '/user/change-password',
    '/matrix/members',
    '/matrix/channels/transfer',
    '/matrix/members/disable',
  ]) {
    const req = await matrixRequest(path, { method: 'POST' });
    assert.equal(req.headers['X-Matrix-CSRF'], '1');
    assert.equal(req.credentials, 'include');
  }
  await assert.rejects(matrixRequest('/posts', { method: 'POST' }));
});

test('运营资格与管理员资格分开，改密前无权进入业务页面', async () => {
  await assert.rejects(
    matrixRequest('/matrix/channels/grant', { method: 'POST' }),
    /Unavailable Matrix/,
  );
  const { isMatrixMember } = require('@gitroom/frontend/matrix/web');
  assert.equal(isMatrixMember({ orgId: 'a', role: 'ADMIN' }), true);
  assert.equal(isMatrixMember({ orgId: 'a', role: 'USER', matrixOperator: true }), true);
  assert.equal(
    isMatrixMember({ orgId: 'a', role: 'USER', matrixOperator: true, mustChangePassword: true }),
    false,
  );
  assert.equal(isMatrixMember({ orgId: 'a', role: 'USER' }), false);
});

test('正式工作站页登录保护并放行管理读写，禁止未声明操作', async () => {
  const { matrixRequest } = require('@gitroom/frontend/matrix/web');
  assert.equal((await request('/workstations')).headers.get('location'), origin + '/auth');
  assert.equal((await request('/workstations', true)).headers.get('x-middleware-next'), '1');
  assert.equal((await matrixRequest('/matrix/workstations', {})).credentials, 'include');
  for (const operation of ['approve', 'reject', 'disable', 'enable', 'unbind', 'transfer']) {
    const opts = await matrixRequest('/matrix/workstations/' + operation, { method: 'POST' });
    assert.equal(opts.headers['X-Matrix-CSRF'], '1');
  }
  await assert.rejects(matrixRequest('/matrix/workstations/override', { method: 'POST' }));
});

test('工作区业务路由沿用登录边界，仅精确匹配已开放页面', async () => {
  for (const path of [
    '/overview',
    '/collection',
    '/collection/issues',
    '/collection/usage',
    '/collection/settings',
    '/workstations',
    '/creators',
    '/resources',
    '/members',
    '/events',
    '/launches',
  ]) {
    assert.equal((await request(path)).headers.get('location'), origin + '/auth', path);
    assert.equal((await request(path, true)).headers.get('x-middleware-next'), '1', path);
    assert.equal((await request(path + '/other', true)).status, 404);
  }
});
test('统一采集管理台仅允许查询与修改采集策略，不开放调试、代发或人工调账入口', async () => {
  const { matrixRequest } = require('@gitroom/frontend/matrix/web');
  assert.equal(
    (await matrixRequest('/matrix/collection', { method: 'GET' })).credentials,
    'include',
  );
  for (const path of [
    '/api/workstation',
    '/recovery',
    '/collection/dispatch',
    '/api/account/v1/collection/dispatch',
    '/matrix/collection/recharge',
    'http://127.0.0.1:5397',
    'https://outside.example.test/',
  ]) {
    await assert.rejects(matrixRequest(path, { method: 'GET' }));
    await assert.rejects(matrixRequest(path, { method: 'POST' }));
  }
  await assert.rejects(matrixRequest('/matrix/collection', { method: 'POST' }));
  for (const area of ['history', 'creators', 'works', 'resources', 'resource-events']) {
    const path = '/matrix/collection/' + area;
    assert.equal((await matrixRequest(path + '?page=1', {})).credentials, 'include');
    await assert.rejects(matrixRequest(path, { method: 'POST' }));
  }
  const policy = '/matrix/collection/settings';
  const change = await matrixRequest(policy, { method: 'POST' });
  assert.equal(change.credentials, 'include');
  assert.equal(change.headers['X-Matrix-CSRF'], '1');
  for (const method of ['GET', 'DELETE', 'PUT', 'PATCH'])
    await assert.rejects(matrixRequest(policy, { method }));
  await assert.rejects(matrixRequest(policy + '?orgId=foreign', { method: 'POST' }));
  await assert.rejects(matrixRequest('/matrix/collection/admin', { method: 'GET' }));
  for (const path of ['/api/workstation', '/recovery', '/collection/dispatch'])
    assert.equal((await request(path, true)).status, 404);
});
