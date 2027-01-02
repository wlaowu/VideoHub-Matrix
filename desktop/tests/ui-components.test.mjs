import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let vite;
let ui;
before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  ui = await vite.ssrLoadModule('/apps/web/src/components/ui/index.ts');
});
after(() => vite?.close());

const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const pagination = (options) =>
  render(ui.Pagination, { label: '记录', pageSize: 10, page: 1, onChange: () => {}, ...options });

function control(html, label) {
  const button = html
    .match(/<button\b[^>]*>/g)
    ?.find((s) => s.includes('aria-label="' + label + '"'));
  assert.ok(button, label);
  return button;
}

test('同一个分页按条数提供页码、首尾边界和可访问名称', () => {
  const first = pagination({ total: 23 });
  assert.match(first, /<nav[^>]+aria-label="记录分页"/);
  assert.match(first, /第 1–10 项，共 23 项/);
  assert.match(control(first, '上一页记录'), /disabled=""/);
  assert.doesNotMatch(control(first, '下一页记录'), /disabled=""/);
  assert.match(control(first, '第 1 页记录'), /aria-current="page"/);
  assert.equal(first.match(/aria-current="page"/g).length, 1);
  const last = pagination({ page: 4, total: 23 });
  assert.match(last, /第 21–23 项，共 23 项/);
  assert.match(control(last, '第 3 页记录'), /aria-current="page"/);
  assert.match(control(last, '下一页记录'), /disabled=""/);
  assert.doesNotMatch(control(last, '上一页记录'), /disabled=""/);
});

test('长列表压缩中间页码，空列表和忙碌状态禁止翻页', () => {
  const middle = pagination({ page: 9, total: 245 });
  assert.deepEqual(
    Array.from(middle.matchAll(/aria-label="第 (\d+) 页记录"/g), (match) => Number(match[1])),
    [1, 8, 9, 10, 25],
  );
  assert.equal(middle.match(/…/g).length, 2);
  const empty = pagination({ total: 0 });
  assert.match(empty, /暂无记录/);
  assert.doesNotMatch(empty, /aria-current="page"|第 1 页记录/);
  for (const html of [empty, pagination({ total: 245, page: 2, disabled: true })]) {
    assert.ok(html.match(/<button\b[^>]*>/g).every((tag) => tag.includes('disabled=""')));
  }
});

test('游标分页按实际偏移和返回数量显示，未知总数不虚构末页', () => {
  const cursor = { page: 3, itemOffset: 16, itemCount: 4, hasNextPage: true };
  const page = pagination(cursor);
  assert.match(page, /第 17–20 项/);
  assert.doesNotMatch(page, /共 \d+ 项|第 4 页记录/);
  assert.match(control(page, '第 3 页记录'), /aria-current="page"/);
  assert.doesNotMatch(control(page, '下一页记录'), /disabled=""/);
  assert.match(control(pagination({ ...cursor, hasNextPage: false }), '下一页记录'), /disabled=""/);
  assert.throws(() => pagination({ page: 2 }), RangeError);
  assert.throws(() => pagination({ itemCount: 11 }), RangeError);
  assert.throws(() => pagination({ itemCount: 1, itemOffset: -1 }), RangeError);
});

test('任务状态和进度可独立使用，保留数值、文字、图形和过期提示', () => {
  for (const [state, icon, label] of [
    ['running', 'audio-lines', '执行中'],
    ['queued', 'hourglass', '排队中'],
    ['paused', 'circle-pause', '已暂停'],
    ['completed', 'circle-check', '已完成'],
  ]) {
    const status = render(ui.TaskStatus, { state });
    assert.equal(ui.taskStateLabels[state], label);
    assert.ok(status.includes(label) && status.includes('lucide-' + icon));
    assert.match(status, /<svg[^>]+aria-hidden="true"/);
    const completed = state === 'completed' ? 60 : 0;
    const progress = render(ui.TaskProgress, { state, completed, total: 60, label: '下载分集' });
    assert.ok(progress.includes('data-state="' + state + '"'));
    assert.match(progress, /<progress[^>]+aria-label="下载分集"/);
    assert.ok(progress.includes('value="' + completed + '"') && progress.includes('max="60"'));
    assert.ok(progress.includes(completed + ' / 60'));
    for (const component of [ui.TaskStatus, ui.TaskProgress]) {
      const stale = render(component, {
        state,
        stale: true,
        completed,
        total: 60,
        label: '下载分集',
      });
      assert.match(stale, /data-stale="true"/);
      assert.ok(stale.includes('上次记录'));
      if (component === ui.TaskProgress) assert.match(stale, /aria-label="上次记录，下载分集"/);
    }
  }
});

test('切换状态、搜索或清除筛选返回首项，同条件刷新和显式选择保留定位', async () => {
  const { updateTaskView } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/taskView.ts',
  );
  const restored = { search: '', filter: 'all', selectedId: 'task_91' };
  const searched = updateTaskView(restored, { search: 'TASK' });
  assert.equal(searched.selectedId, undefined);
  const selected = updateTaskView(searched, { selectedId: 'task_92' });
  assert.equal(updateTaskView(selected, { search: ' task ' }).selectedId, 'task_92');
  const filtered = updateTaskView(selected, { filter: 'completed' });
  assert.equal(filtered.selectedId, undefined);
  const changedPage = updateTaskView(filtered, { selectedId: 'task_96' });
  assert.equal(updateTaskView(changedPage, { filter: 'completed' }).selectedId, 'task_96');
  assert.equal(updateTaskView(changedPage, { search: '', filter: 'all' }).selectedId, undefined);
});

test('工作站只通告选中任务的状态变化，断开后操作禁用且不误报实时进度', async () => {
  const { TaskTable } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskTable.tsx',
  );
  const table = (completed, stale = false) =>
    render(TaskTable, {
      tasks: [
        {
          id: 'task_1',
          revision: 1,
          total: 60,
          completed,
          status: completed === 60 ? 'completed' : 'running',
        },
      ],
      stale,
      disabled: false,
      toggle() {},
    });
  const announcement = (html) => html.match(/<span[^>]*role="status"[^>]*>([^<]+)<\/span>/)?.[1];
  assert.match(announcement(table(1)), /任务 01 执行中/);
  assert.equal(announcement(table(1)), announcement(table(59)));
  assert.match(announcement(table(60)), /任务 01 已完成/);
  assert.match(table(60), /<span class="sr-only">无可用操作<\/span>/);
  assert.doesNotMatch(announcement(table(59, true)), /执行中/);
  assert.match(control(table(59, true), '暂停任务 task_1'), /disabled=""/);
});

test('确认弹窗的内部布局不额外创建页面地标', async () => {
  const { DialogHeader, DialogFooter } = await vite.ssrLoadModule(
    '/apps/web/src/components/ui/primitives/dialog.tsx',
  );
  for (const c of [DialogHeader, DialogFooter]) {
    const html = render(c, { children: '确认操作' });
    assert.match(html, /确认操作/);
    assert.doesNotMatch(html, /<header|<footer|role="(?:banner|contentinfo)"/);
  }
});

test('公共列表工具的筛选、搜索和行操作沿用同一语义', () => {
  const search = render(ui.SearchInput, { 'aria-label': '查找剧目', name: 'drama' });
  assert.match(search, /<input[^>]+type="search"/);
  assert.match(search, /aria-label="查找剧目"/);
  const filter = render(ui.FilterButton, { 'aria-pressed': true, count: 0, children: '全部' });
  assert.match(filter, /aria-pressed="true"/);
  assert.match(filter, />全部<span>0<\/span>/);
  const row = render(ui.Button, { variant: 'row', busy: true, children: '继续' });
  assert.match(row, /aria-busy="true"/);
  assert.match(row, /disabled=""/);
  assert.match(row, /正在处理/);
});

test('采集快照区分处理、确认、失败和待核对，静态等待不误报正在发请求', () => {
  const icons = new Set();
  for (const [label, tone, waiting] of [
    ['处理中', 'neutral', true],
    ['已确认', 'success', false],
    ['失败', 'error', false],
    ['待核对', 'warning', false],
  ]) {
    const html = render(ui.StatusLabel, { tone, waiting, children: label });
    assert.ok(html.includes(label));
    assert.match(html, /<svg[^>]+aria-hidden="true"/);
    assert.doesNotMatch(html, /aria-busy="true"|ui-spin/);
    icons.add(html.match(/<svg.*?<\/svg>/)?.[0]);
  }
  assert.equal(icons.size, 4);
});

test('密集任务详情保持一集一格，断连时不再显示执行中', async () => {
  const { TaskDetails } = await vite.ssrLoadModule(
    '/apps/web/src/features/workstation/TaskDetails.tsx',
  );
  const task = { id: 'task_1', total: 600, completed: 599, status: 'running', revision: 4 };
  const live = render(TaskDetails, { task, number: '01', ahead: 0, stale: false, back() {} });
  assert.match(live, /data-dense="true"/);
  assert.equal(live.match(/data-done="true"/g).length, 599);
  assert.equal(live.match(/data-done="false"/g).length, 1);
  assert.match(live, /执行中/);
  const stale = render(TaskDetails, { task, number: '01', ahead: 0, stale: true, back() {} });
  assert.match(stale, /上次记录，等待重连/);
  assert.doesNotMatch(stale, /执行中|正在模拟/);
});

test('总工作台快捷入口只统计同一工作站已读取的快照，缺失不当零，部分结果有范围说明', async () => {
  const { Summary } = await vite.ssrLoadModule('/apps/web/src/features/device/Assignments.tsx');
  const snapshot = { phase: 'CONNECTED', workstationId: 'here', assignments: [{}] };
  const collection = {
    workstationId: 'here',
    jobs: ['PENDING', 'CONFIRMED', 'REVIEW', 'FAILED'].map((state) => ({ state })),
  };
  const html = render(Summary, { snapshot, collection });
  assert.match(html, /href="#station\/tasks"[^>]*>.*?<strong[^>]*>1<\/strong>/);
  assert.match(html, /href="#station\/issues"[^>]*>.*?<strong[^>]*>2<\/strong>/);
  assert.equal(
    (
      render(Summary, { snapshot, collection: { ...collection, jobs: [] } }).match(
        />0<\/strong>/g,
      ) || []
    ).length,
    2,
  );
  for (const props of [
    { snapshot },
    { snapshot, collection: { ...collection, workstationId: 'other' } },
    { snapshot: { ...snapshot, phase: 'OFFLINE' }, collection },
  ]) {
    assert.equal((render(Summary, props).match(/>—<\/strong>/g) || []).length, 2);
  }
  assert.match(
    render(Summary, { snapshot, collection: { ...collection, truncated: true } }),
    /当前快照/,
  );
});
