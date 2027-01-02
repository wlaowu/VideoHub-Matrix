import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createElement, createRef } from 'react';
import { createServer } from 'vite';

test('Web 公共组件和列表交互', async (t) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  t.after(() => {
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.HTMLElement;
  });
  const { render, cleanup, fireEvent, waitFor, act } = await import('@testing-library/react');
  const loadedSelectors = [];
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false,
    ssr: { noExternal: ['next'] },
    envDir: false,
    plugins: [
      {
        name: 'stars-table-fixture',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            (importer?.endsWith('/analytics/stars.table.component.tsx') ||
              (id === 'next/link' && importer?.includes('/components/matrix/ui/'))) &&
            [
              'next/navigation',
              'next/link',
              '@gitroom/helpers/utils/custom.fetch',
              '@gitroom/react/helpers/utc.date.render',
              '@gitroom/frontend/components/layout/set.timezone',
              '@gitroom/frontend/components/layout/loading',
            ].includes(id)
          )
            return 'virtual:stars-fixture';
        },
        load(id) {
          if (id.endsWith('/post-url-selector/post.url.selector.tsx')) loadedSelectors.push(id);
          if (id === 'virtual:stars-fixture')
            return `
          import { createElement } from 'react';
          export const useRouter = () => window.stars.router;
          export const useSearchParams = () => window.stars.params;
          export const useFetch = () => window.stars.fetch;
          export const fromUtc = () => ({ isoWeek: () => 1, year: () => 2026 });
          export const UtcToLocalDateRender = ({ date }) => date;
          export default ({ href, children, ...props }) => createElement('a', { href, ...props }, children);
        `;
        },
      },
    ],
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    oxc: { jsx: { runtime: 'automatic' } },
    resolve: { tsconfigPaths: true },
  });
  t.after(() => vite.close());
  const {
    Pagination,
    paginationLabels,
    Button,
    Input,
    Select,
    Textarea,
    Checkbox,
    Slider,
    StatusBadge,
    ReadFailure,
    MatrixLoadingState,
    Table,
    MultiSelect,
  } = await vite.ssrLoadModule('/apps/frontend/src/components/matrix/ui/index.ts');
  assert.ok(Pagination && Button && Input && Select && Textarea && Checkbox && Slider);
  await t.test('登录和基础控件加载时不导入帖子选择器', () => {
    assert.deepEqual(loadedSelectors, []);
  });
  await t.test('整页读取有页面名，加载不展示虚构数据，失败仅允许显式重试且忙时防重入', (t) => {
    t.after(cleanup);
    const heading = '工作站管理';
    const view = render(createElement(MatrixLoadingState, { heading, label: '读取中' }));
    assert.ok(view.getByRole('heading', { name: heading, level: 1 }));
    assert.equal(view.getByRole('status').getAttribute('aria-busy'), 'true');
    assert.equal(view.queryAllByRole('button').length, 0);
    let requests = 0;
    const failure = (busy) =>
      createElement(ReadFailure, {
        heading,
        description: '读取失败',
        busy,
        onRetry: () => requests++,
      });
    view.rerender(failure(false));
    assert.equal(view.getByRole('alert').textContent, '读取失败');
    assert.equal(requests, 0);
    view.getByRole('button', { name: '重新加载' }).click();
    view.rerender(failure(true));
    const retry = view.getByRole('button', { name: '重新加载' });
    assert.equal(retry.disabled, true);
    retry.click();
    assert.equal(requests, 1);
  });
  await t.test('回执状态同时显示文案和四种不同的图形轮廓', (t) => {
    t.after(cleanup);
    assert.ok(StatusBadge, '公共入口应提供回执状态标记');
    const shapes = new Set();
    for (const [state, label] of [
      ['CONFIRMED', '已确认'],
      ['PENDING', '处理中'],
      ['REVIEW', '待核实'],
      ['FAILED', '失败'],
    ]) {
      const view = render(createElement(StatusBadge, { state }, label));
      assert.equal(view.container.textContent, label);
      const icons = view.container.querySelectorAll('svg[aria-hidden="true"]');
      assert.equal(icons.length, 1);
      shapes.add(icons[0].innerHTML);
      view.unmount();
    }
    assert.equal(shapes.size, 4, '状态不能只靠颜色区分');
  });
  await t.test('日历的只读标识和频道加载失败提示随语言切换', async (t) => {
    const { default: i18n } = await vite.ssrLoadModule(
      '/libraries/react-shared-libraries/src/translation/i18next.ts',
    );
    const previous = i18n.language || 'en';
    t.after(() => i18n.changeLanguage(previous));
    await i18n.changeLanguage('zh');
    assert.equal(i18n.t('read_only'), '只读');
    assert.equal(i18n.t('channel_load_error'), '无法加载频道。');
    await i18n.changeLanguage('en');
    assert.equal(i18n.t('read_only'), 'Read only');
    assert.equal(i18n.t('channel_load_error'), 'Unable to load channels.');
  });

  await t.test('任务的四种状态可按图形和译名区分，历史快照不冒充实时数据', async (t) => {
    t.after(cleanup);
    const { TaskStatus } = await vite.ssrLoadModule(
      '/apps/frontend/src/components/matrix/ui/index.ts',
    );
    assert.ok(TaskStatus, '管理台入口应提供任务状态');
    const { default: i18n } = await vite.ssrLoadModule(
      '/libraries/react-shared-libraries/src/translation/i18next.ts',
    );
    const previous = i18n.language || 'en';
    t.after(() => i18n.changeLanguage(previous));
    await i18n.changeLanguage('zh');
    const shapes = new Set();
    for (const [state, label] of [
      ['running', '执行中'],
      ['queued', '排队中'],
      ['paused', '已暂停'],
      ['completed', '已完成'],
    ]) {
      const view = render(createElement(TaskStatus, { state }));
      const badge = view.getByText(label);
      const icon = badge.querySelector('svg[aria-hidden="true"]');
      assert.ok(icon, label + '应带有装饰性图标');
      shapes.add(icon.innerHTML);
      view.rerender(createElement(TaskStatus, { state, stale: true }));
      assert.match(view.container.textContent, /上次记录/);
      assert.ok(view.container.textContent.includes(label));
      view.rerender(createElement(TaskStatus, { state, stale: false }));
      assert.equal(view.container.textContent, label);
      view.unmount();
    }
    assert.equal(shapes.size, 4, '四种状态需要不同的轮廓');
    await i18n.changeLanguage('en');
    const view = render(createElement(TaskStatus, { state: 'running', stale: true }));
    assert.match(view.container.textContent, /Last recorded.*Running/);
  });

  await t.test('表格的具名横向滚动区可聚焦，保留列标题和单元格操作', (t) => {
    t.after(cleanup);
    assert.ok(Table, '管理台公共入口需要导出 Table');
    let opened = 0;
    const renderTable = (label) =>
      createElement(
        Table,
        { label, minWidth: 980 },
        createElement(
          'thead',
          null,
          createElement('tr', null, createElement('th', { scope: 'col' }, '操作')),
        ),
        createElement(
          'tbody',
          null,
          createElement(
            'tr',
            null,
            createElement('td', null, createElement(Button, { onClick: () => opened++ }, '查看')),
          ),
        ),
      );
    const view = render(renderTable('发布记录'));
    const region = view.getByRole('region', { name: '发布记录' });
    const table = view.getByRole('table', { name: '发布记录' });
    assert.equal(region.tabIndex, 0);
    region.focus();
    assert.equal(document.activeElement, region);
    assert.ok(region.contains(table));
    assert.ok(table.contains(view.getByRole('columnheader', { name: '操作' })));
    const button = view.getByRole('button', { name: '查看' });
    assert.ok(view.getByRole('cell').contains(button));
    button.click();
    assert.equal(opened, 1);
    view.rerender(renderTable('错误记录'));
    assert.equal(view.getByRole('region', { name: '错误记录' }), region);
    assert.equal(view.getByRole('table', { name: '错误记录' }), table);
  });
  await t.test('文本域和受控复选框保留名称、焦点和原生变更事件', (t) => {
    t.after(cleanup);
    let checked = false;
    const view = render(
      createElement(
        'div',
        null,
        createElement(Textarea, {
          label: '描述',
          name: 'description',
          disableForm: true,
          value: '内容',
          onChange: () => {},
        }),
        createElement(Checkbox, {
          label: '启用',
          checked: false,
          disableForm: true,
          onChange: (event) => {
            checked = event.target.checked;
          },
        }),
      ),
    );
    const textarea = view.getByRole('textbox', { name: '描述' });
    assert.equal(textarea.value, '内容');
    const checkbox = view.getByRole('checkbox', { name: '启用' });
    checkbox.focus();
    assert.ok(document.activeElement === checkbox);
    checkbox.click();
    assert.equal(checked, true);
    view.rerender(
      createElement(Checkbox, { label: '启用', checked: true, disableForm: true, readOnly: true }),
    );
    assert.ok(view.container.querySelector('.matrix-checkbox svg'));
  });
  await t.test('表单注册的复选框单次勾选只触发一次变更，重置后恢复布尔值', async (t) => {
    t.after(cleanup);
    const { FormProvider, useForm } = await import('react-hook-form');
    let form;
    let calls = 0;
    function Form() {
      form = useForm({ defaultValues: { options: { notify: true, review: false } } });
      return createElement(
        FormProvider,
        form,
        createElement(Checkbox, {
          label: '接收通知',
          ...form.register('options.notify', { onChange: () => calls++ }),
        }),
        createElement(Checkbox, { name: 'options.review', 'aria-label': '待复核' }),
      );
    }
    const view = render(createElement(Form));
    const notify = view.getByRole('checkbox', { name: '接收通知' });
    assert.equal(notify.checked, true);
    fireEvent.click(view.getByText('接收通知'));
    assert.equal(calls, 1);
    const review = view.getByRole('checkbox', { name: '待复核' });
    fireEvent.click(review);
    assert.deepEqual(form.getValues(), { options: { notify: false, review: true } });
    act(() => form.reset());
    assert.equal(notify.checked, true);
    assert.equal(review.checked, false);
    act(() => form.setFocus('options.notify'));
    await waitFor(() => assert.ok(document.activeElement === notify));
  });
  await t.test('文本域的校验结果只显示一份，用户可按标签聚焦', async (t) => {
    t.after(cleanup);
    const { FormProvider, useForm } = await import('react-hook-form');
    let form;
    function Form() {
      form = useForm({ defaultValues: { note: '现有备注' } });
      return createElement(
        FormProvider,
        form,
        createElement(Textarea, { ...form.register('note'), label: '备注' }),
      );
    }
    const view = render(createElement(Form));
    const area = view.getByRole('textbox', { name: '备注' });
    assert.equal(area.value, '现有备注');
    act(() => form.setError('note', { message: '请补全备注' }, { shouldFocus: true }));
    assert.ok(document.activeElement === area);
    const error = view.getByText('请补全备注');
    assert.equal(area.getAttribute('aria-describedby'), error.id);
    assert.equal(area.getAttribute('aria-invalid'), 'true');
    fireEvent.change(area, { target: { value: '行一\nLine 2' } });
    assert.equal(form.getValues('note'), '行一\nLine 2');
    act(() => form.clearErrors('note'));
    assert.equal(area.hasAttribute('aria-invalid'), false);
    assert.equal(view.queryByText('请补全备注'), null);
  });
  await t.test('多选项按已有值匹配并原样返回选项类型，选项组有可访问名称', (t) => {
    t.after(cleanup);
    const changes = [];
    const view = render(
      createElement(MultiSelect, {
        label: '选择频道',
        name: 'channels',
        options: [
          { value: 1, label: '运营 A' },
          { value: 2, label: '运营 B' },
        ],
        value: ['1'],
        onChange: (value) => changes.push(value),
      }),
    );
    const group = view.getByRole('group', { name: '选择频道' });
    const first = view.getByRole('checkbox', { name: '运营 A' });
    assert.ok(group.contains(first));
    assert.equal(first.checked, true);
    fireEvent.click(first);
    fireEvent.click(view.getByRole('checkbox', { name: '运营 B' }));
    assert.deepEqual(changes, [[], ['1', 2]]);
  });
  await t.test('开关可用键盘操作，保留 on/off 值和受控语义', (t) => {
    t.after(cleanup);
    const values = [];
    const view = render(
      createElement(Slider, {
        value: 'off',
        fill: true,
        label: '自动发布',
        onChange: (value) => values.push(value),
      }),
    );
    const control = view.getByRole('switch', { name: '自动发布' });
    assert.equal(control.getAttribute('aria-checked'), 'false');
    control.click();
    assert.deepEqual(values, ['on']);
    view.rerender(
      createElement(Slider, {
        value: 'on',
        fill: true,
        label: '自动发布',
        onChange: (value) => values.push(value),
      }),
    );
    assert.equal(control.getAttribute('aria-checked'), 'true');
    fireEvent.keyDown(control, { key: ' ' });
    assert.deepEqual(values, ['on', 'off']);
    fireEvent.keyDown(control, { key: 'Enter', repeat: true });
    assert.deepEqual(values, ['on', 'off']);
    fireEvent.keyDown(control, { key: 'Enter' });
    assert.deepEqual(values, ['on', 'off', 'off']);
  });
  await t.test('确认弹窗的关闭、Esc、取消和确认只返回一次，焦点回到原控件', async (t) => {
    const { MantineWrapper } = await vite.ssrLoadModule(
      '/libraries/react-shared-libraries/src/helpers/mantine.wrapper.tsx',
    );
    const { areYouSure, decisionModalEmitter } = await vite.ssrLoadModule(
      '/apps/frontend/src/components/layout/new-modal.tsx',
    );
    document.body.classList.add('vh-surface');
    t.after(() => {
      cleanup();
      document.body.classList.remove('vh-surface');
    });
    const view = render(createElement(MantineWrapper, {}, createElement(Button, {}, '打开')));
    const opener = view.getByRole('button', { name: '打开' });
    const labels = { title: '核对操作', approveLabel: '确认', cancelLabel: '取消' };
    const escape = () =>
      fireEvent.keyDown(document.activeElement, { key: 'Escape', code: 'Escape' });
    const results = [];
    for (const method of ['Close', 'Escape', '取消', '确认']) {
      opener.focus();
      act(() => {
        void areYouSure(labels).then((answer) => results.push(answer));
      });
      assert.equal(view.getAllByRole('dialog').length, 1);
      assert.ok(document.activeElement === view.getByRole('button', { name: '取消' }));
      const before = results.length;
      if (method === 'Escape') escape();
      else fireEvent.click(view.getByRole('button', { name: method }));
      await act(async () => {});
      assert.ok(!view.queryByRole('dialog'));
      assert.ok(document.activeElement === opener);
      assert.deepEqual(results.slice(before), [method === '确认'], method);
    }
    // Two synchronous activations can arrive before React unmounts the panel.
    const callbacks = [];
    act(() => {
      decisionModalEmitter.emit('open', { ...labels, newRes: (value) => callbacks.push(value) });
    });
    const confirm = view.getByRole('button', { name: '确认' });
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    assert.deepEqual(callbacks, [true]);
    assert.ok(!view.queryByRole('dialog'));
    view.unmount();
    assert.equal(decisionModalEmitter.listenerCount('open'), 0);
  });

  await t.test('弹窗首尾循环，嵌套 Esc 仅收起顶层并恢复内外两级焦点', async (t) => {
    const { MantineWrapper } = await vite.ssrLoadModule(
      '/libraries/react-shared-libraries/src/helpers/mantine.wrapper.tsx',
    );
    const { useModals, areYouSure } = await vite.ssrLoadModule(
      '/apps/frontend/src/components/layout/new-modal.tsx',
    );
    document.body.classList.add('vh-surface');
    t.after(() => {
      cleanup();
      document.body.classList.remove('vh-surface');
    });
    const answers = [];
    function Launcher() {
      const modals = useModals();
      const open = () =>
        modals.openModal({
          title: '外层',
          withCloseButton: false,
          children: createElement(
            'div',
            {},
            createElement(Button, { disabled: true }, '不可选'),
            createElement(
              Button,
              { onClick: () => void areYouSure({ title: '内层' }).then((v) => answers.push(v)) },
              '核对',
            ),
            createElement(Button, {}, '末项'),
            createElement(Button, { tabIndex: -1 }, '跳过'),
          ),
        });
      return createElement(Button, { onClick: open }, '打开');
    }
    const view = render(createElement(MantineWrapper, {}, createElement(Launcher)));
    const opener = view.getByRole('button', { name: '打开' });
    opener.focus();
    fireEvent.click(opener);
    const panel = view.getByRole('dialog', { name: '外层' });
    // JSDOM has no geometry. Give the panel's buttons a visible layout box.
    for (const button of panel.querySelectorAll('button')) {
      t.mock.method(button, 'getClientRects', () => [new window.DOMRect()]);
    }
    const first = view.getByRole('button', { name: '核对' });
    const last = view.getByRole('button', { name: '末项' });
    const tab = (shiftKey) => fireEvent.keyDown(document.activeElement, { key: 'Tab', shiftKey });
    const escape = () =>
      fireEvent.keyDown(document.activeElement, { key: 'Escape', code: 'Escape' });
    assert.ok(document.activeElement === panel);
    tab(true);
    assert.ok(document.activeElement === last);
    tab(false);
    assert.ok(document.activeElement === first);
    tab(true);
    assert.ok(document.activeElement === last);
    first.focus();
    fireEvent.click(first);
    assert.ok(panel.hasAttribute('inert'));
    assert.ok(view.getByRole('dialog', { name: '内层' }).contains(document.activeElement));
    escape();
    await act(async () => {});
    assert.deepEqual(answers, [false]);
    assert.equal(view.getAllByRole('dialog').length, 1);
    assert.equal(panel.hasAttribute('inert'), false);
    assert.ok(document.activeElement === first);
    escape();
    assert.ok(!view.queryByRole('dialog'));
    assert.ok(document.activeElement === opener);
  });

  await t.test('忙碌按钮阻止键盘或程序重复提交', (t) => {
    t.after(cleanup);
    let count = 0;
    const view = render(createElement(Button, { loading: true, onClick: () => count++ }, '提交中'));
    const button = view.getByRole('button', { name: '提交中' });
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute('aria-busy'), 'true');
    button.click();
    assert.equal(count, 0);
    view.rerender(createElement(Button, { loading: false, onClick: () => count++ }, '提交'));
    assert.equal(button.disabled, false);
    assert.notEqual(button.getAttribute('aria-busy'), 'true');
    button.click();
    assert.equal(count, 1);
  });
  await t.test('提交按钮保留对象和回调 ref，禁用后不触发提交，卸载后释放', (t) => {
    t.after(cleanup);
    const objectRef = createRef();
    const callbackValues = [];
    const callbackRef = (node) => {
      callbackValues.push(node);
    };
    let submissions = 0;
    const form = (ref, disabled) =>
      createElement(
        'form',
        {
          onSubmit: (event) => {
            event.preventDefault();
            submissions++;
          },
        },
        createElement(Button, { type: 'submit', ref, disabled }, '保存设置'),
      );
    const view = render(form(objectRef, false));
    const button = view.getByRole('button', { name: '保存设置' });
    assert.ok(button instanceof window.HTMLButtonElement);
    assert.ok(objectRef.current === button);
    assert.equal(button.type, 'submit');
    objectRef.current.click();
    assert.equal(submissions, 1);
    view.rerender(form(callbackRef, true));
    assert.ok(objectRef.current === null);
    assert.ok(callbackValues.at(-1) === button);
    assert.equal(button.disabled, true);
    callbackValues.at(-1).click();
    assert.equal(submissions, 1);
    view.rerender(form(callbackRef, false));
    assert.equal(button.disabled, false);
    callbackValues.at(-1).click();
    assert.equal(submissions, 2);
    view.unmount();
    assert.ok(callbackValues.at(-1) === null);
  });
  await t.test('编辑器变体保留页面布局和点击事件，其他按钮沿用 Postiz 外观', (t) => {
    t.after(cleanup);
    let opened = 0;
    const view = render(
      createElement(
        'div',
        null,
        createElement(Button, null, '选择'),
        createElement(
          Button,
          { variant: 'editor', className: 'mobile:hidden', onClick: () => opened++ },
          '编辑器',
        ),
        createElement(Button, { secondary: true }, '清除'),
      ),
    );
    const editor = view.getByRole('button', { name: '编辑器' });
    assert.equal(editor.hasAttribute('variant'), false);
    assert.equal(editor.type, 'button');
    assert.ok(editor.classList.contains('!bg-customColor45'));
    assert.ok(editor.classList.contains('mobile:hidden'));
    editor.click();
    assert.equal(opened, 1);
    for (const [name, background] of [
      ['选择', 'bg-forth'],
      ['清除', 'bg-third'],
    ]) {
      const button = view.getByRole('button', { name });
      assert.ok(button.classList.contains(background));
      assert.equal(button.classList.contains('!bg-customColor45'), false);
    }
  });

  for (const [Control, role] of [
    [Input, 'textbox'],
    [Select, 'combobox'],
    [Textarea, 'textbox'],
  ]) {
    await t.test(role + ' 默认使用标签名称，保留显式命名、引用和变更事件', async (t) => {
      t.after(cleanup);
      const ref = createRef();
      const changes = [];
      function field(props) {
        return createElement(
          'div',
          null,
          createElement('span', { id: 'source' }, '素材来源'),
          createElement(
            Control,
            {
              label: '分类',
              name: 'category',
              disableForm: true,
              ref,
              onChange: (event) => changes.push(event.target.value),
              ...props,
            },
            Control === Select
              ? [
                  createElement('option', { key: 'all', value: 'all' }, '全部'),
                  createElement('option', { key: 'video', value: 'video' }, '视频'),
                ]
              : undefined,
          ),
        );
      }
      const view = render(field());
      const control = await view.findByRole(role, { name: '分类' });
      assert.equal(ref.current, control);
      fireEvent.change(control, { target: { value: 'video' } });
      assert.deepEqual(changes, ['video']);
      view.rerender(field({ 'aria-label': '限定分类' }));
      assert.equal(view.getByRole(role, { name: '限定分类' }), control);
      view.rerender(field({ 'aria-label': '   ' }));
      assert.equal(view.getByRole(role, { name: '分类' }), control);
      view.rerender(field({ 'aria-labelledby': 'source' }));
      assert.equal(view.getByRole(role, { name: '素材来源' }), control);
      assert.equal(control.hasAttribute('aria-label'), false);
      view.rerender(field({ error: '请选择分类', 'aria-describedby': 'source' }));
      assert.ok(control.labels.length === 1);
      assert.equal(control.labels[0].textContent, '分类');
      assert.equal(control.getAttribute('aria-invalid'), 'true');
      const describedBy = control.getAttribute('aria-describedby').split(' ');
      assert.ok(describedBy.includes('source'));
      assert.equal(document.getElementById(describedBy[1]).textContent, '请选择分类');
      view.rerender(field());
      assert.equal(control.hasAttribute('aria-invalid'), false);
      assert.equal(control.hasAttribute('aria-describedby'), false);
    });
  }

  await t.test('表单注册保留嵌套字段值，错误说明随校验结果更新', async (t) => {
    t.after(cleanup);
    const { FormProvider, useForm } = await import('react-hook-form');
    let form;
    function Form() {
      form = useForm();
      return createElement(
        FormProvider,
        form,
        createElement(Input, { id: 'profile-title', name: 'profile.title', label: '片名' }),
        createElement(
          Select,
          { name: 'profile.scope', label: '范围', hideErrors: true },
          createElement('option', { value: 'all' }, '全部'),
          createElement('option', { value: 'private' }, '私有'),
        ),
      );
    }
    const view = render(createElement(Form));
    const title = view.getByLabelText('片名');
    const scope = view.getByLabelText('范围');
    assert.equal(title.id, 'profile-title');
    fireEvent.change(title, { target: { value: '测试影片' } });
    fireEvent.change(scope, { target: { value: 'private' } });
    assert.deepEqual(form.getValues(), { profile: { title: '测试影片', scope: 'private' } });
    act(() => {
      form.setError('profile.title', { message: '片名已存在' });
      form.setError('profile.scope', { message: '无权限' });
    });
    for (const [control, message] of [
      [title, '片名已存在'],
      [scope, '无权限'],
    ]) {
      assert.equal(control.getAttribute('aria-invalid'), 'true');
      assert.equal(
        document.getElementById(control.getAttribute('aria-describedby')).textContent,
        message,
      );
    }
    act(() => form.clearErrors());
    for (const control of [title, scope]) {
      assert.equal(control.hasAttribute('aria-invalid'), false);
      assert.equal(control.hasAttribute('aria-describedby'), false);
    }
  });

  const labels = { pagination: '素材分页', page: '页码', previous: '上一页', next: '下一页' };

  await t.test('中文分页和表单的读屏名称与实际文字一致', async (t) => {
    t.after(cleanup);
    const { default: i18n } = await vite.ssrLoadModule(
      '/libraries/react-shared-libraries/src/translation/i18next.ts',
    );
    const previous = i18n.language || 'en';
    t.after(() => i18n.changeLanguage(previous));
    await i18n.changeLanguage('zh');
    const view = render(
      createElement(
        'div',
        null,
        createElement(Input, { disableForm: true, name: 'title', label: 'Title' }),
        createElement(Select, { disableForm: true, name: 'name', label: 'Name' }),
        createElement(Pagination, {
          page: 2,
          totalPages: 8,
          variant: 'compact',
          onChange: () => {},
          labels: paginationLabels(i18n.t.bind(i18n)),
        }),
      ),
    );
    assert.ok(view.getByRole('textbox', { name: '标题' }));
    assert.equal(view.getByLabelText('标题'), view.getByRole('textbox'));
    assert.ok(view.getByRole('combobox', { name: '姓名' }));
    assert.equal(view.getByLabelText('姓名'), view.getByRole('combobox'));
    assert.ok(view.getByRole('button', { name: '下一页' }));
    assert.match(view.getByRole('navigation', { name: '分页' }).textContent, /2\s*\/\s*8/);
  });

  await t.test('素材库只把有效响应当作记录，读取失败与空库分开', async () => {
    const { readMediaPage } = await vite.ssrLoadModule(
      '/apps/frontend/src/components/media/media-load-error.tsx',
    );
    const empty = { results: [], pages: 0 };
    const loaded = { results: [{ id: 'video-01' }], pages: 4 };
    for (const page of [empty, loaded]) {
      assert.deepEqual(await readMediaPage(Response.json(page)), page);
    }
    for (const invalid of [
      Response.json(empty, { status: 503 }),
      new Response('invalid json'),
      Response.json(null),
      Response.json({ results: null, pages: 1 }),
      Response.json({ results: [], pages: -1 }),
      Response.json({ results: [], pages: 1.5 }),
    ]) {
      await assert.rejects(() => readMediaPage(invalid));
    }
  });

  await t.test('媒体库加载失败可原地重试，重试中不会重复提交', async (t) => {
    t.after(cleanup);
    const { default: i18n } = await vite.ssrLoadModule(
      '/libraries/react-shared-libraries/src/translation/i18next.ts',
    );
    const previous = i18n.language || 'en';
    t.after(() => i18n.changeLanguage(previous));
    await i18n.changeLanguage('zh');
    const { MediaLoadError } = await vite.ssrLoadModule(
      '/apps/frontend/src/components/media/media-load-error.tsx',
    );
    let calls = 0;
    const error = (retrying) => createElement(MediaLoadError, { retrying, onRetry: () => calls++ });
    const view = render(error(false));
    assert.match(view.getByRole('alert').textContent, /无法加载媒体库/);
    const retry = view.getByRole('button', { name: '重试' });
    retry.click();
    assert.equal(calls, 1);
    view.rerender(error(true));
    assert.equal(retry.getAttribute('aria-busy'), 'true');
    assert.ok(retry.disabled);
    retry.click();
    assert.equal(calls, 1);
  });

  await t.test('异步翻页完成后恢复键盘焦点，操作离开分页后不夺回焦点', (t) => {
    t.after(cleanup);
    const page = (n, disabled = false) =>
      createElement(
        'div',
        null,
        createElement(Pagination, { labels, page: n, totalPages: 5, disabled, onChange: () => {} }),
        createElement('input', { type: 'search' }),
      );
    const view = render(page(1));
    const next = view.getByRole('button', { name: '下一页' });
    next.focus();
    next.click();
    view.rerender(page(2, true));
    assert.ok(document.activeElement === view.getByRole('navigation'));
    view.rerender(page(2));
    assert.ok(document.activeElement === next);
    next.click();
    view.rerender(page(3, true));
    const search = view.getByRole('searchbox');
    search.focus();
    view.rerender(page(3));
    assert.ok(document.activeElement === search);
    next.focus();
    next.click();
    view.rerender(page(5));
    assert.ok(document.activeElement === view.getByRole('button', { name: '页码 5' }));
    view.rerender(page(5, true));
    assert.ok(document.activeElement === view.getByRole('navigation'));
    view.rerender(page(5));
    assert.ok(document.activeElement === view.getByRole('button', { name: '页码 5' }));
  });

  await t.test('未知总数的分页抵达边界后保留可用的返回操作', (t) => {
    t.after(cleanup);
    const page = (n, hasNextPage) =>
      createElement(Pagination, { labels, page: n, hasNextPage, onChange: () => {} });
    const view = render(page(1, true));
    const next = view.getByRole('button', { name: '下一页' });
    const previous = view.getByRole('button', { name: '上一页' });
    next.focus();
    view.rerender(page(2, false));
    assert.ok(document.activeElement === previous);
    view.rerender(page(1, true));
    assert.ok(document.activeElement === next);
    view.rerender(page(1, false));
    assert.ok(document.activeElement === view.getByRole('navigation'));
  });

  await t.test('旧星标表保持一基页码与排序，请求期间禁用，末页只可返回', async (t) => {
    t.after(cleanup);
    const requests = [];
    const routes = [];
    let resolveRows;
    t.after(() => {
      delete window.stars;
    });
    window.stars = {
      params: new URLSearchParams('page=0&key=date&state=desc'),
      router: { replace: (path) => routes.push(path) },
      fetch: (url, options) => {
        requests.push([url, JSON.parse(options.body)]);
        return new Promise((resolve) => {
          resolveRows = (n) =>
            resolve({
              ok: true,
              json: async () => ({
                stars: Array.from({ length: n }, (_, i) => ({
                  date: '2026-01-' + (i + 1),
                  login: 'repo',
                })),
              }),
            });
        });
      },
    };
    const { StarsTableComponent } = await vite.ssrLoadModule(
      '/apps/frontend/src/components/analytics/stars.table.component.tsx',
    );
    const view = render(createElement(StarsTableComponent));
    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0], ['/analytics/stars', { page: 1, key: 'date', state: 'desc' }]);
    const prev = view.getByRole('button', { name: 'Previous' });
    const next = view.getByRole('button', { name: 'Next' });
    assert.ok(prev.disabled && next.disabled);
    resolveRows(10);
    await waitFor(() => assert.equal(next.disabled, false));
    assert.ok(prev.disabled);
    next.click();
    assert.equal(routes[0], '/analytics?page=2&key=date&state=desc');
    window.stars.params = new URL(routes[0], window.location.href).searchParams;
    view.rerender(createElement(StarsTableComponent));
    await waitFor(() => assert.equal(requests.length, 2));
    assert.deepEqual(requests[1], ['/analytics/stars', { page: 2, key: 'date', state: 'desc' }]);
    assert.ok(prev.disabled && next.disabled);
    resolveRows(4);
    await waitFor(() => assert.equal(prev.disabled, false));
    assert.ok(next.disabled);
    assert.equal(view.getByRole('navigation').textContent.trim(), 'Page 2');
    prev.click();
    assert.equal(routes[1], '/analytics?page=1&key=date&state=desc');
    const region = view.getByRole('region', { name: 'Stars per day' });
    assert.equal(region.tabIndex, 0);
    assert.ok(region.contains(view.getByRole('table', { name: 'Stars per day' })));
    const date = view.getByRole('button', { name: 'Date' });
    assert.equal(date.closest('th').getAttribute('aria-sort'), 'descending');
    assert.equal(region.querySelectorAll('th[aria-sort]').length, 1);
    assert.equal(region.querySelectorAll('th[scope="col"]').length, 7);
    assert.equal(region.querySelectorAll('th button[type="button"]').length, 6);
    fireEvent.click(date);
    fireEvent.click(view.getByRole('button', { name: 'Repository' }));
    assert.deepEqual(routes.slice(2), [
      '/analytics?key=date&state=asc',
      '/analytics?key=login&state=desc',
    ]);
  });

  function mount(props) {
    const changes = [];
    const view = render(
      createElement(Pagination, { labels, onChange: (page) => changes.push(page), ...props }),
    );
    const nav = view.getByRole('navigation', { name: labels.pagination });
    const button = (name) => view.getByRole('button', { name });
    const previous = button(labels.previous);
    const next = button(labels.next);
    for (const control of view.getAllByRole('button')) {
      assert.equal(control.type, 'button');
      if (!control.disabled) assert.equal(control.tabIndex, 0);
    }
    const current = nav.querySelectorAll('[aria-current="page"]');
    assert.equal(current.length, props.totalPages === 0 ? 0 : 1);
    return { nav, button, previous, next, changes, current: current[0] };
  }

  await t.test('标准模式页码从 1 开始，边界与当前页不触发请求', (t) => {
    t.after(cleanup);
    const { previous, next, current, changes, button } = mount({ page: 1, totalPages: 5 });
    assert.equal(previous.disabled, true);
    assert.equal(current, button('页码 1'));
    previous.click();
    current.click();
    next.click();
    button('页码 5').click();
    assert.deepEqual(changes, [2, 5]);
  });

  await t.test('总页数很大时保留首尾和当前页的邻页', (t) => {
    t.after(cleanup);
    const { nav, button, changes } = mount({ page: 501, totalPages: 100000 });
    assert.ok(nav.querySelectorAll('button').length <= 12);
    for (const page of [1, 500, 502, 100000]) button('页码 ' + page).click();
    assert.deepEqual(changes, [1, 500, 502, 100000]);
  });

  await t.test('紧凑模式只显示前后按钮，末页不越界', (t) => {
    t.after(cleanup);
    const { nav, previous, next, changes, current } = mount({
      page: 3,
      totalPages: 3,
      variant: 'compact',
    });
    assert.equal(nav.querySelectorAll('button').length, 2);
    assert.equal(next.disabled, true);
    assert.match(current.textContent, /3/);
    next.click();
    previous.click();
    assert.deepEqual(changes, [2]);
  });

  await t.test('未知总数依据后续记录信号翻页，不显示虚构总数', (t) => {
    t.after(cleanup);
    const { nav, next, previous, current, changes } = mount({ page: 3, hasNextPage: true });
    assert.equal(nav.querySelectorAll('button').length, 2);
    assert.equal(current.textContent.trim(), '页码 3');
    next.click();
    previous.click();
    assert.deepEqual(changes, [4, 2]);
    cleanup();
    assert.equal(mount({ page: 4, hasNextPage: false }).next.disabled, true);
    cleanup();
    assert.equal(
      mount({ page: 3, totalPages: 5, hasNextPage: false, variant: 'compact' }).next.disabled,
      true,
    );
  });

  await t.test('空列表和忙碌时不能触发跳页', (t) => {
    t.after(cleanup);
    for (const props of [
      { page: 1, totalPages: 0 },
      { page: 3, totalPages: 5, disabled: true },
    ]) {
      const { nav, changes } = mount(props);
      for (const button of nav.querySelectorAll('button')) {
        assert.equal(button.disabled, true);
        button.click();
      }
      assert.deepEqual(changes, []);
      cleanup();
    }
  });
});
