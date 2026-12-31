import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { commandSchema, snapshotSchema } from '../contracts/workstation.ts';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import { QueryClient } from '@tanstack/react-query';
import { readTasks, changeTask, snapshotKey } from '../apps/web/src/api/workstation.ts';

async function components(t, configFile = false, define = {}) {
  const vite = await createServer({
    configFile,
    define,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  return vite;
}

test('下拉触发器保留 Radix 的组合框语义', async (t) => {
  const vite = await components(t);
  const { Select, SelectTrigger } = await vite.ssrLoadModule(
    '/apps/web/src/components/ui/primitives/select.tsx',
  );
  const html = renderToStaticMarkup(
    createElement(Select, null, createElement(SelectTrigger, { 'aria-label': '模拟集数' })),
  );
  assert.match(html, /role="combobox"/);
});

test('直接使用表单组件时，全局样式也提供密码显隐按钮布局', async (t) => {
  const vite = await components(t);
  const css = await vite.transformRequest('/apps/web/src/styles.css?direct');
  assert.ok(css.code.includes('.ui-input-action'));
});

const started = { type: 'start', id: 'run_1', total: 60 };
const task = { id: 'run_1', total: 60, completed: 7, revision: 1, status: 'running' };
const active = { version: 1, tasks: [task] };
const instanceId = '623acbb1-2fa3-43d3-9305-ff56f588d1a6';
const workspaceId = 'a8cab3cf-e737-4cd1-928e-a5c383a0cc08';
const connected = { ...active, instanceId, workspaceId };
const replacement = { ...connected, instanceId: 'a380d8dd-de41-47a4-9431-c1408a45a876' };

test('命令严格限定任务编号、集数和暂停时使用的版本', () => {
  assert.deepEqual(commandSchema.safeParse(started).data, started);
  for (const update of [
    { id: '../file' },
    { id: 'job\n' },
    { secret: 'extra' },
    { total: 601 },
    { total: 0.5 },
  ]) {
    assert.equal(commandSchema.safeParse({ ...started, ...update }).success, false);
  }
  const pause = { type: 'pause', id: task.id, revision: task.revision };
  assert.deepEqual(commandSchema.safeParse(pause).data, pause);
  assert.equal(commandSchema.safeParse({ ...pause, revision: 0 }).success, false);
  assert.equal(commandSchema.safeParse({ type: 'shutdown' }).success, true);
});

test('拒绝跨版本、重复任务、超量或完成标记与实际进度不一致的快照', () => {
  assert.deepEqual(snapshotSchema.safeParse(active).data, active);
  assert.equal(snapshotSchema.safeParse({ ...active, version: 2 }).success, false);
  assert.equal(snapshotSchema.safeParse({ ...active, tasks: [task, task] }).success, false);
  const tasks = Array.from({ length: 101 }, (_, i) => ({ ...task, id: 'j' + i }));
  assert.equal(snapshotSchema.safeParse({ ...active, tasks }).success, false);
  for (const update of [
    { completed: 60 },
    { completed: 61 },
    { completed: -1 },
    { status: 'completed' },
  ]) {
    assert.equal(
      snapshotSchema.safeParse({ ...active, tasks: [{ ...task, ...update }] }).success,
      false,
    );
  }
});

test('与 Rust 共用命令和快照样例', () => {
  const cases = JSON.parse(
    readFileSync(new URL('./fixtures/workstation.json', import.meta.url), 'utf8'),
  );
  for (const { valid, value } of cases.commands)
    assert.equal(commandSchema.safeParse(value).success, valid);
  for (const { valid, value } of cases.snapshots)
    assert.equal(snapshotSchema.safeParse(value).success, valid);
});

function bridge(t, callback) {
  globalThis.window = {};
  mockIPC(callback);
  t.after(() => {
    clearMocks();
    delete globalThis.window;
  });
}

test('浏览器未接入桌面后台时报告不可用', async () => {
  await assert.rejects(readTasks(true), { code: 'unavailable' });
});

test('只发送有效命令，未知响应和异常不暴露原文', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(snapshotKey, connected);
  const calls = [];
  bridge(t, async (name, args) => {
    calls.push([name, args]);
    if (calls.length === 1) return { ...connected, tasks: [{ ...task, completed: 301 }] };
    throw new Error('sensitive');
  });
  await assert.rejects(changeTask(client, { ...started, total: 0 }, instanceId), {
    code: 'invalid',
  });
  assert.equal(calls.length, 0);
  await assert.rejects(readTasks(instanceId), { code: 'protocol' });
  await assert.rejects(
    readTasks(instanceId),
    (error) => error.code === 'unavailable' && !error.message.includes('sensitive'),
  );
  assert.deepEqual(calls[0], ['workstation', { command: { type: 'snapshot' }, instanceId }]);
});

test('暂停成功后迟到的进度响应不能覆盖已确认的暂停状态', async (t) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  const slow = Promise.withResolvers();
  const paused = { ...connected, tasks: [{ ...task, status: 'paused', revision: 2 }] };
  bridge(t, (_name, { command }) => (command.type === 'snapshot' ? slow.promise : paused));
  client.setQueryData(snapshotKey, connected);
  const read = client.fetchQuery({ queryKey: snapshotKey, queryFn: () => readTasks(instanceId) });
  await changeTask(client, { type: 'pause', id: task.id, revision: 1 }, instanceId);
  slow.resolve(connected);
  await read;
  assert.deepEqual(client.getQueryData(snapshotKey), paused);
});

test('任务列表依照后台快照展示操作，断开时禁用操作，完成后不允许重做', async (t) => {
  const vite = await components(t);
  const { TaskTable } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskTable.tsx',
  );
  const tasks = [
    task,
    { ...task, id: 'paused', status: 'paused', revision: 2 },
    { ...task, id: 'done', status: 'completed', revision: 2, completed: 60 },
  ];
  const render = (disabled) =>
    renderToStaticMarkup(createElement(TaskTable, { tasks, disabled, toggle: () => {} }));
  const html = render(false);
  assert.match(html, /暂停/);
  assert.match(html, /继续/);
  assert.match(html, /<progress[^>]*value="7"/);
  const offline = render(true);
  const controls = offline.match(/<button\b[^>]*aria-label="(?:暂停|继续)任务 [^"]+"[^>]*>/g);
  assert.equal(controls.length, 2);
  assert.match(controls[0], /暂停任务 run_1/);
  assert.match(controls[1], /继续任务 paused/);
  assert.ok(controls.every((tag) => /disabled/.test(tag)));
  assert.doesNotMatch(offline.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g).at(-1), /暂停|继续|重做/);
  assert.match(offline, /查看任务 03 的详情，编号 done/);
});

test('详情按真实分集计数，最后一集完成前不显示 100%，断开不推测下一集', async (t) => {
  const vite = await components(t);
  const { TaskTable } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskTable.tsx',
  );
  const tasks = [{ ...task, total: 600, completed: 599 }];
  const render = (stale) =>
    renderToStaticMarkup(
      createElement(TaskTable, { tasks, disabled: stale, stale, toggle: () => {} }),
    );
  const html = render(false);
  assert.match(html, />99%</);
  assert.match(html, /剩余 1 集/);
  assert.match(html, /第 600 集/);
  assert.doesNotMatch(render(true), /第 600 集/);
});

test('后台尚未返回快照时不显示虚构任务，也不允许创建任务', async (t) => {
  const vite = await components(t);
  const { default: Workstation } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/Workstation.tsx',
  );
  const html = renderToStaticMarkup(createElement(Workstation));
  assert.match(html, /连接中|正在连接/);
  assert.doesNotMatch(html, /<table|<progress/);
  assert.match(html, /<button[^>]*type="submit"[^>]*disabled/);
});

test('普通开发入口不再提供旧工作站或独立采集路由，原生窗口仍优先进入登记页', async (t) => {
  const config = fileURLToPath(new URL('../apps/web/vite.config.ts', import.meta.url));
  const vite = await components(t, config);
  const { App } = await vite.ssrLoadModule('/src/App.tsx');
  const oldWindow = globalThis.window;
  globalThis.window = { location: { hash: '' } };
  t.after(() => {
    if (oldWindow) globalThis.window = oldWindow;
    else delete globalThis.window;
  });
  for (const hash of [
    '',
    '#workstation',
    '#workstation-other',
    '#recovery',
    '#recovery/discover',
  ]) {
    window.location.hash = hash;
    const fallback = renderToStaticMarkup(createElement(App));
    assert.match(fallback, /桌面端已启动/);
    assert.doesNotMatch(fallback, /正在打开工作站|演练|模拟任务/);
    window.__MATRIX_STATION__ = true;
    assert.match(renderToStaticMarkup(createElement(App)), /正在打开工作站/);
    delete window.__MATRIX_STATION__;
  }
  const fixture = await components(t, config, { __WORKSTATION_DEV_SERVER__: true });
  const { App: TestApp } = await fixture.ssrLoadModule('/src/App.tsx');
  window.location.hash = '#workstation-other';
  assert.match(renderToStaticMarkup(createElement(TestApp)), /桌面端已启动/);
  window.location.hash = '#workstation';
  assert.match(renderToStaticMarkup(createElement(TestApp)), /正在打开工作站/);
  window.location.hash = '#recovery';
  assert.match(renderToStaticMarkup(createElement(TestApp)), /桌面端已启动/);
});

test('只有显式连接可拉起后台，普通读取与控制命令不传 connect', async (t) => {
  const calls = [];
  bridge(t, (_name, args) => {
    calls.push(args);
    return connected;
  });
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(snapshotKey, await readTasks(true));
  await readTasks(instanceId);
  await changeTask(client, started, instanceId);
  assert.deepEqual(calls, [
    { command: { type: 'snapshot' }, connect: true },
    { command: { type: 'snapshot' }, instanceId },
    { command: started, instanceId },
  ]);
});

test('后台实例需要有效编号，旧确认、迟到回执与换代响应不能控制新后台', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const calls = [];
  const shutdown = { type: 'shutdown' };
  const delayed = Promise.withResolvers();
  const sent = Promise.withResolvers();
  let response = active;
  bridge(t, (_, args) => {
    calls.push(args);
    if (args.command.type === 'shutdown' && response === replacement) {
      sent.resolve();
      return delayed.promise;
    }
    return response;
  });
  await assert.rejects(changeTask(client, shutdown, instanceId), { code: 'sessionChanged' });
  await assert.rejects(readTasks(undefined), { code: 'sessionChanged' });
  assert.equal(calls.length, 0);
  for (response of [active, { ...active, instanceId: 'demo' }, { ...connected, token: 'secret' }]) {
    await assert.rejects(readTasks(true), { code: 'protocol' });
  }
  client.setQueryData(snapshotKey, connected);
  response = replacement;
  await assert.rejects(readTasks(instanceId), { code: 'sessionChanged' });
  await assert.rejects(changeTask(client, started, instanceId), { code: 'sessionChanged' });
  assert.deepEqual(client.getQueryData(snapshotKey), connected);
  const late = changeTask(client, shutdown, instanceId);
  await sent.promise;
  assert.deepEqual(calls.at(-1), { command: shutdown, instanceId });
  client.setQueryData(snapshotKey, replacement);
  delayed.resolve(connected);
  await assert.rejects(late, { code: 'sessionChanged' });
  const count = calls.length;
  await assert.rejects(changeTask(client, shutdown, instanceId), { code: 'sessionChanged' });
  assert.equal(calls.length, count);
  assert.deepEqual(client.getQueryData(snapshotKey), replacement);
});

test('区分启动故障、未确认退出及后台更换，禁止把内部描述带到页面', async (t) => {
  let failure;
  bridge(t, () => {
    throw failure;
  });
  for (failure of [
    'sessionChanged',
    'storage',
    'storageBusy',
    'storageMissing',
    'startupFailed',
    'workerMissing',
    'shutdownPending',
  ]) {
    await assert.rejects(readTasks(true), { code: failure });
  }
  failure = 'storage: /sensitive/file';
  await assert.rejects(
    readTasks(true),
    (error) => error.code === 'unavailable' && !error.message.includes('sensitive'),
  );
});

test('新建任务回执必须与原编号和输入一致', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(snapshotKey, { ...connected, tasks: [] });
  let tasks;
  bridge(t, () => ({ ...connected, tasks }));
  for (tasks of [[], [{ ...task, id: 'other' }], [{ ...task, total: 80 }]]) {
    await assert.rejects(changeTask(client, started, instanceId), { code: 'protocol' });
  }
  assert.deepEqual(client.getQueryData(snapshotKey).tasks, []);
});

test('重连定位第 11 条任务，前一页仍旧排在它之前', async (t) => {
  const vite = await components(t);
  const { TaskTable } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskTable.tsx',
  );
  const tasks = Array.from({ length: 11 }, (_, i) => ({
    ...task,
    id: 'job_' + (i + 1),
    ...(i ? { status: 'queued', ahead: i } : {}),
  }));
  const html = renderToStaticMarkup(
    createElement(TaskTable, { tasks, disabled: false, toggle: () => {}, initialTaskId: 'job_11' }),
  );
  assert.match(html, />job_11</);
  assert.doesNotMatch(html, />job_1</);
  assert.match(html, /排队中/);
  assert.match(html, /前方有 10 个任务/);
  assert.equal((html.match(/<progress/g) || []).length, 1);
});

test('同一轮界面刷新前连续提交两次，只允许第一条请求发出', async (t) => {
  const { MutationObserver } = await import('@tanstack/react-query');
  const { submitControl } = await import('../apps/web/src/api/workstation.ts');
  const client = new QueryClient();
  t.after(() => client.clear());
  const pending = Promise.withResolvers();
  const sent = [];
  const observer = new MutationObserver(client, {
    mutationKey: snapshotKey,
    mutationFn: (action) => {
      sent.push(action);
      return pending.promise;
    },
  });
  let result;
  const submit = (command) =>
    submitControl(client, command, instanceId, (action) => {
      result = observer.mutate(action);
    });
  assert.equal(submit(started), true);
  assert.equal(submit({ ...started, id: 'run_2' }), false);
  pending.resolve();
  await result;
  assert.deepEqual(sent, [{ command: started, instanceId }]);
  assert.equal(submit({ ...started, id: 'run_3' }), true);
  await result;
  assert.equal(sent.length, 2);
});

test('排队、执行、暂停、完成分别呈现图形和文字，保留真实分集进度', async (t) => {
  const vite = await components(t);
  const { TaskTable } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskTable.tsx',
  );
  const tasks = [
    { ...task, id: 'done', status: 'completed', revision: 2, completed: 60 },
    task,
    { ...task, id: 'waiting', completed: 0, status: 'queued', ahead: 1 },
    { ...task, id: 'paused', status: 'paused', revision: 2 },
  ];
  const render = (stale) =>
    renderToStaticMarkup(createElement(TaskTable, { tasks, stale, disabled: stale, toggle() {} }));
  const rows = render(false)
    .split('<tbody')[1]
    .split('</tbody>')[0]
    .match(/<tr\b.*?<\/tr>/gs);
  assert.equal(rows.length, 4);
  for (const [index, state, icon, label] of [
    [0, 'completed', 'circle-check', '已完成'],
    [1, 'running', 'audio-lines', '执行中'],
    [2, 'queued', 'hourglass', '排队中'],
    [3, 'paused', 'circle-pause', '已暂停'],
  ]) {
    const row = rows[index];
    assert.ok(row.includes('data-state="' + state + '"'));
    assert.ok(row.includes('lucide-' + icon));
    assert.ok(row.includes(label));
    assert.match(row, /<svg[^>]+aria-hidden="true"/);
    assert.ok(row.includes('value="' + tasks[index].completed + '"'));
  }
  assert.match(render(true), /data-stale="true"/);
});

test('控制回执必须确认原任务、目标状态和下一修订号，错误响应不能替换快照', async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  let response;
  bridge(t, () => response);
  const paused = { ...task, status: 'paused', revision: 2 };
  for (const [type, before, after] of [
    ['pause', task, paused],
    ['resume', paused, { ...task, revision: 3 }],
  ]) {
    const previous = { ...connected, tasks: [before] };
    const command = { type, id: before.id, revision: before.revision };
    client.setQueryData(snapshotKey, previous);
    for (const wrong of [
      before,
      { ...after, id: 'other' },
      { ...after, status: before.status },
      { ...after, revision: 99 },
      { ...after, completed: 0 },
      { ...after, total: 100 },
    ]) {
      response = { ...connected, tasks: [wrong] };
      await assert.rejects(changeTask(client, command, instanceId), { code: 'protocol' });
      assert.deepEqual(client.getQueryData(snapshotKey), previous);
    }
    response = { ...connected, workspaceId: crypto.randomUUID(), tasks: [after] };
    await assert.rejects(changeTask(client, command, instanceId), { code: 'sessionChanged' });
    assert.deepEqual(client.getQueryData(snapshotKey), previous);
    response = { ...connected, tasks: [after] };
    await changeTask(client, command, instanceId);
    assert.deepEqual(client.getQueryData(snapshotKey), response);
  }
  client.setQueryData(snapshotKey, { ...connected, tasks: [paused] });
  response = {
    ...connected,
    tasks: [
      { ...task, status: 'queued', ahead: 1, revision: 3 },
      { ...task, id: 'other' },
    ],
  };
  await changeTask(client, { type: 'resume', id: task.id, revision: 2 }, instanceId);
  assert.deepEqual(client.getQueryData(snapshotKey), response);
});

test('页面直接使用后台给出的执行位置，恢复的旧任务可以排在当前任务之后', async (t) => {
  const vite = await components(t);
  const { TaskTable } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskTable.tsx',
  );
  const tasks = [{ ...task, id: 'old', status: 'queued', ahead: 1, revision: 3 }, task];
  const html = renderToStaticMarkup(
    createElement(TaskTable, { tasks, initialTaskId: 'old', disabled: false, toggle() {} }),
  );
  assert.match(html, /data-state="queued".*?暂停任务 old.*?data-state="running"/s);
  assert.match(html, /前方有 1 个任务/);
});
