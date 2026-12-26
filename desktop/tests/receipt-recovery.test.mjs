import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import { commandSchema, snapshotSchema } from '../contracts/workstation.ts';
import { readPendingStart, updatePendingStart } from '../apps/web/src/api/pendingStart.ts';
import { snapshotKey } from '../apps/web/src/api/workstation.ts';
import { useWorkstation } from '../apps/web/src/hooks/useWorkstation.ts';

// Discard React state and Query cache on every mount. Only the desktop's storage
// and the worker's last committed tasks survive a reload.
function lab(t) {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  globalThis.window = { localStorage: storage };
  const workspaceId = crypto.randomUUID();
  const tasks = [];
  const commands = [];
  let result = 'lost';
  let snapshot;
  mockIPC((_name, { command }) => {
    commands.push(command);
    if (result === 'notReceived') throw 'unavailable';
    if (result === 'capacity' || result === 'conflict') throw result;
    if (command.type === 'start') {
      const { id, total } = command;
      if (!tasks.some((task) => task.id === id)) {
        tasks.push({ id, total, status: 'running', revision: 1, completed: 0 });
      }
    }
    if (result === 'lost') throw 'unavailable';
    const receipt = { ...snapshot, tasks: [...tasks] };
    return typeof result === 'function' ? result(receipt) : receipt;
  });
  t.after(() => {
    clearMocks();
    delete globalThis.window;
  });
  function mount(workspace = workspaceId) {
    const client = new QueryClient();
    t.after(() => client.clear());
    snapshot = {
      version: 1,
      workspaceId: workspace,
      instanceId: crypto.randomUUID(),
      tasks: workspace === workspaceId ? [...tasks] : [],
    };
    client.setQueryData(snapshotKey, snapshot);
    let controller;
    function Probe() {
      controller = useWorkstation();
      return null;
    }
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)));
    async function settled() {
      if (client.isMutating() === 0) return;
      await new Promise((resolve) => {
        const unsubscribe = client.getMutationCache().subscribe(() => {
          if (client.isMutating() !== 0) return;
          unsubscribe();
          resolve();
        });
      });
    }
    return {
      ...controller,
      start(total) {
        controller.start(total);
        return settled();
      },
      toggle(task) {
        controller.toggle(task);
        return settled();
      },
    };
  }
  return {
    mount,
    values,
    storage,
    tasks,
    commands,
    respond: (next) => (result = next),
  };
}

test('模拟集数在命令、快照、提交和恢复中均只接受 1 至 600 的整数', async (t) => {
  const { mount, commands, values, respond } = lab(t);
  respond('notReceived');
  for (const total of [0, 601, 1.5, '60', null, true, NaN, Infinity, 1, 600]) {
    const valid = total === 1 || total === 600;
    const workspaceId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const task = { id, total, revision: 1, status: 'running', completed: 0 };
    assert.equal(commandSchema.safeParse({ type: 'start', id, total }).success, valid);
    assert.equal(snapshotSchema.safeParse({ version: 1, tasks: [task] }).success, valid);
    const sent = commands.length;
    const stored = values.size;
    await mount(workspaceId).start(total);
    assert.equal(commands.length, sent + Number(valid));
    assert.equal(mount(workspaceId).retryTotal, valid ? total : undefined);
    assert.equal(values.size, stored + Number(valid));
  }
});

test('待确认请求保存前校验集数和 UUID，拒绝写入无法恢复的记录', (t) => {
  const { values } = lab(t);
  const workspaceId = crypto.randomUUID();
  const id = crypto.randomUUID();
  for (const request of [
    { id: 'demo-1', total: 1 },
    { id, total: 0 },
    { id, total: 601 },
    { id, total: '60' },
  ]) {
    assert.match(updatePendingStart(workspaceId, request, 'save'), /未发送/);
    assert.equal(values.size, 0);
  }
  assert.equal(updatePendingStart(workspaceId, { id, total: 600 }, 'save'), undefined);
  assert.deepEqual(readPendingStart(workspaceId).request, { id, total: 600 });
  const [key] = values.keys();
  for (const total of [0, 601, '60', 1.5]) {
    const original = JSON.stringify({ id, total });
    values.set(key, original);
    assert.match(readPendingStart(workspaceId).error, /格式异常/);
    assert.equal(values.get(key), original);
  }
});

test('第 11 条已落库但回复丢失，重载窗口后定位原任务，确认前不允许再提交', async (t) => {
  const { mount, commands, tasks, values } = lab(t);
  for (let i = 0; i < 10; i++) {
    tasks.push({ id: 'old_' + i, total: 1, completed: 1, revision: 2, status: 'completed' });
  }
  await mount().start(47);
  const reopened = mount();
  assert.equal(tasks.length, 11);
  assert.equal(reopened.recovered?.id, tasks[10].id);
  assert.equal(reopened.receipt?.id, tasks[10].id);
  assert.equal(reopened.startBlocked, true);
  await reopened.start(47);
  await reopened.start(60);
  assert.equal(commands.length, 1);
  reopened.acknowledge();
  assert.equal(values.size, 0);
  await mount().start(47);
  assert.equal(commands.length, 2);
  assert.notEqual(commands[1].id, commands[0].id);
});

test('未登记的请求重开后不自动发出，手动重试沿用原编号和集数，收到匹配回执后清除', async (t) => {
  const { mount, commands, respond, values, tasks } = lab(t);
  respond('notReceived');
  await mount().start(47);
  const reopened = mount();
  assert.equal(commands.length, 1);
  assert.equal(reopened.retryTotal, 47);
  assert.equal(reopened.startBlocked, false);
  await reopened.start(60);
  assert.equal(commands.length, 1);
  respond('success');
  await reopened.start(47);
  assert.deepEqual(commands[1], commands[0]);
  assert.equal(tasks.length, 1);
  assert.equal(values.size, 0);
});

test('先保存编号和集数再发送，连续提交不覆盖原编号，明确拒绝后释放记录', async (t) => {
  const { mount, commands, respond, values } = lab(t);
  const view = mount();
  const sent = view.start(13);
  assert.equal(values.size, 1);
  const [stored] = values.values();
  await Promise.all([sent, view.start(22)]);
  assert.equal(commands.length, 1);
  assert.deepEqual(JSON.parse(stored), { id: commands[0].id, total: 13 });
  assert.deepEqual([...values.values()], [stored]);
  mount().acknowledge();
  for (const failure of ['capacity', 'conflict']) {
    respond(failure);
    await mount().start(29);
    assert.equal(values.size, 0, failure);
  }
  assert.equal(commands.length, 3);
});

test('后台换代后，旧实例的迟到回执不能清除新实例未确认的提交', async (t) => {
  const { mount, values, respond } = lab(t);
  const delivered = Promise.withResolvers();
  const release = Promise.withResolvers();
  respond(async (receipt) => {
    delivered.resolve();
    await release.promise;
    return receipt;
  });
  const inFlight = mount().start(13);
  await delivered.promise;
  const recovered = mount();
  assert.equal(recovered.recovered.total, 13);
  recovered.acknowledge();
  assert.equal(values.size, 0);
  respond('notReceived');
  await mount().start(18);
  const expected = [...values];
  release.resolve();
  await inFlight;
  assert.deepEqual([...values], expected);
  assert.equal(mount().retryTotal, 18);
});

test('排队和执行中的任务可以暂停，继续使用当前修订号，完成后禁止控制', async (t) => {
  const { mount, commands } = lab(t);
  const view = mount();
  const task = { id: 'task', total: 2, completed: 1 };
  await view.toggle({ ...task, status: 'queued', ahead: 1, revision: 1 });
  await view.toggle({ ...task, status: 'paused', revision: 2 });
  await view.toggle({ ...task, status: 'running', revision: 3 });
  await view.toggle({ ...task, status: 'completed', completed: 2, revision: 4 });
  assert.deepEqual(commands, [
    { type: 'pause', id: task.id, revision: 1 },
    { type: 'resume', id: task.id, revision: 2 },
    { type: 'pause', id: task.id, revision: 3 },
  ]);
});

test('工作区之间不共用待确认请求，同编号输入不一致时保留原记录并拒绝提交', async (t) => {
  const { mount, commands, tasks, values, respond } = lab(t);
  await mount().start(47);
  const [original] = values.values();
  const secondId = crypto.randomUUID();
  const other = mount(secondId);
  assert.equal(other.recovered, undefined);
  assert.equal(other.retryTotal, undefined);
  assert.equal(other.startBlocked, false);
  respond('notReceived');
  await other.start(47);
  assert.notEqual(commands[0].id, commands[1].id);
  assert.equal(values.size, 2);
  assert.equal(mount(secondId).retryTotal, 47);
  assert.equal(mount().recovered.id, commands[0].id);
  tasks[0].total = 30;
  const conflict = mount();
  assert.equal(conflict.startBlocked, true);
  assert.match(conflict.error, /不一致/);
  await conflict.start(47);
  assert.equal(commands.length, 2);
  assert.ok([...values.values()].includes(original));
});

test('无法写入、记录损坏或禁止访问本机存储时，不覆盖原件，不发请求', async (t) => {
  const { mount, values, storage, commands } = lab(t);
  const save = storage.setItem;
  storage.setItem = () => {
    throw new Error('quota');
  };
  await mount().start(30);
  assert.equal(commands.length, 0);
  storage.setItem = save;
  await mount().start(30);
  const [key] = values.keys();
  for (const invalid of ['{', '{"total":1,"id":"bad"}', '{"version":99}']) {
    values.set(key, invalid);
    const blocked = mount();
    assert.equal(blocked.startBlocked, true);
    assert.match(blocked.error, /提交记录/);
    await blocked.start(30);
    assert.equal(values.get(key), invalid);
  }
  storage.getItem = () => {
    throw new Error('secret');
  };
  const blocked = mount();
  assert.equal(blocked.startBlocked, true);
  assert.match(blocked.error, /提交记录/);
  assert.doesNotMatch(blocked.error, /secret/);
  await blocked.start(30);
  assert.equal(commands.length, 1);
});
