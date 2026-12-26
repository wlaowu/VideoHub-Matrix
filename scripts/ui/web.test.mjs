import assert from 'node:assert/strict';
import test from 'node:test';
import { audit, createInspector, reconcile, inventoryGrowth } from './check.mjs';

const inspector = createInspector('web');
const page = 'components/matrix/library/list.tsx';
const inspect = (text) => inspector.source(page, text);
const errors = (text) => inspect(text).map(({ code }) => code);

test('管理台业务、上游页面和公共组件不能引用桌面实现或主题', () => {
  for (const [file, source] of [
    [page, "import * as UI from '../../../../../../../desktop/apps/web/src/components/ui'"],
    [
      'components/media/media.component.tsx',
      "const item = require('desktop/apps/web/src/components/ui/Button')",
    ],
    [
      'components/matrix/ui/index.ts',
      "export { Pagination } from 'videohub-matrix/apps/web/src/components/ui'",
    ],
    [
      'components/matrix/ui/button.tsx',
      "const load = () => import('/opt/VideoHub-Matrix/desktop/apps/web/src/styles.css?inline')",
    ],
    [
      'components/matrix/ui/types.ts',
      "import type { TaskState } from 'apps/web/src/components/ui'",
    ],
  ]) {
    const issues = inspector.source(file, source);
    assert.deepEqual(
      issues.map(({ code }) => code),
      ['cross-ui'],
      source,
    );
    assert.equal(issues[0].legacyKey, undefined);
  }
  assert.deepEqual(
    inspector.source(
      'components/matrix/ui/button.tsx',
      "import { Button } from '@gitroom/react/form/button'; export { Button }",
    ),
    [],
  );
  assert.deepEqual(
    errors(
      "import { Pagination } from '@gitroom/frontend/components/matrix/ui'; import { Settings } from './desktop/settings'",
    ),
    [],
  );
});

test('管理台主题入口检查 SCSS 依赖，但不把 Sass 指令、注释与本端主题误判为跨端引用', () => {
  const input = `// @use 'desktop/apps/web/src/styles/tokens.css';
@use './colors.scss';
@use '../../../../../desktop/apps/web/src/styles/tokens.css' as tokens;
.main { @apply bg-primary #{!important}; }`;
  assert.deepEqual(
    inspector.css('app/global.scss', input).map(({ code, line }) => [code, line]),
    [['cross-ui', 3]],
  );
  assert.deepEqual(
    inspector
      .css('app/colors.scss', "@forward 'desktop/apps/web/src/styles/controls.css';")
      .map(({ code }) => code),
    ['cross-ui'],
  );
});

test('页面可以启用管理台主题和布局表格，不能重绘控件或改主题变量', () => {
  const file = 'components/matrix/library/layout.css';
  for (const selector of [
    '.matrix-task-status svg',
    '.matrix-table th',
    '.matrix-button',
    "[data-matrix-action='secondary']:hover",
    '.matrix-field',
    '.matrix-pagination',
    '.results table',
    '.results td',
  ]) {
    const css = selector + ' { color: purple }';
    assert.deepEqual(
      inspector.css(file, css).map(({ code }) => code),
      ['style'],
      selector,
    );
  }
  const tokens = "[data-matrix-theme='emerald'] { --matrix-surface: pink }";
  assert.deepEqual(
    inspector.css(file, tokens).map(({ code }) => code),
    ['style'],
  );
  assert.deepEqual(inspector.css('components/matrix/ui/theme.css', tokens), []);
  assert.deepEqual(
    inspector.css(
      file,
      '.matrix-table td { width: 12rem } .matrix-task-status { margin: 0 } .grid { color: var(--matrix-muted) }',
    ),
    [],
  );
  for (const source of [
    "const el=<section style={{'--matrix-line':'pink'}}/>",
    "const el=<section className='[--matrix-line:red]'/>",
  ])
    assert.deepEqual(errors(source), ['style'], source);
  assert.deepEqual(
    errors(
      "import {Table} from '../ui'; const view=<section data-matrix-theme='emerald'><Table minWidth={720}><col style={{width:140}}/></Table></section>",
    ),
    [],
  );
});

test('管理台只靠公共入口，禁止内部模块、重复实现和在页面装配分页', () => {
  assert.deepEqual(
    errors(
      "import {Pagination as Nav} from '@gitroom/frontend/components/matrix/ui'; const el=<Nav {...props}/>",
    ),
    [],
  );
  for (const source of [
    "import {Pagination} from '@gitroom/frontend/components/matrix/ui/pagination'",
    "export {Button} from '@gitroom/react/form/button'",
    "const ui=import('../ui/button')",
    'function Button() {return <span/>}',
    'const LocalPager=()=>null',
    'const el=<><Action onClick={previousPage}/><Action onClick={nextPage}/></>',
    "const el=<><Action>{t('previous','Previous')}</Action><Action>{t('next','Next')}</Action></>",
    "import * as UI from '../ui'; const el=<UI.Button className='bg-purple-500'/>",
    'const el=<button/>',
  ])
    assert.ok(errors(source).length > 0, source);
});

test('按计费周期导航不属于分页', () => {
  assert.deepEqual(
    errors(
      `const bar=<><Button onClick={()=>setPage(page+1)}>{t('previous_period','Previous period')}</Button><Button onClick={()=>setPage(page-1)}>{t('next_period','Next period')}</Button></>`,
    ),
    [],
  );
});

test('翻页动作识别翻译回退和统计列表，保留轮播、日期和步骤导航', () => {
  for (const pair of [
    "<Action>{t('pager.prev','上一页')}</Action><Action>{t('pager.next','下一页')}</Action>",
    "<div onClick={changePage('decrease')}/><div onClick={changePage('increase')}/>",
    '<Action aria-label="上页"/><Action aria-label="下页"/>',
    '<nav aria-label="Pagination"><a href="?page=1">1</a><a href="?page=2">2</a></nav>',
  ])
    assert.ok(errors('const x=<>' + pair + '</>').includes('pager'), pair);
  for (const pair of [
    '<Action aria-label="Previous slide" onClick={goToPrevious}/><Action aria-label="Next slide" onClick={goToNext}/>',
    '<Action onClick={()=>setPage(page-1)}>上个月</Action><Action onClick={()=>setPage(page+1)}>下个月</Action>',
    '<Action onClick={prevStep}>上一步</Action><Action onClick={nextStep}>下一步</Action>',
    '<p>点击上一页</p><p>点击下一页</p>',
  ])
    assert.deepEqual(errors('const x=<>' + pair + '</>'), [], pair);
});

test('转发别名及工作区实际路径和直接导入遵守相同约束', () => {
  for (const source of [
    "export {Button as Save} from 'libraries/react-shared-libraries/src/form/button'",
    "import {Button} from 'apps/frontend/src/components/matrix/ui/button'",
    "import {Input as Field} from './other'",
    "import {Button} from '../ui'; const Save=Button; const el=<Save style={{color:'red'}}/>",
    "import * as UI from '../ui'; const Save=UI.Button; const el=<Save className='bg-red-500'/>",
    "import * as UI from '../ui'; const {Button:Save}=UI; const el=<Save className='bg-red-500'/>",
  ])
    assert.ok(errors(source).length > 0, source);
  assert.deepEqual(
    errors("import {Button as Save} from '../ui'; const el=<Save className='ml-auto'/>"),
    [],
  );
});

test('只抵扣同一文件内的存量标签或库，不能转作其他控件或遮掩手写分页', () => {
  const button = inspect('const el=<button/>');
  const key = button[0].legacyKey;
  assert.deepEqual(reconcile(button, [key]), []);
  assert.equal(reconcile([...button, ...button], [key]).length, 1);
  assert.equal(reconcile(inspect('const el=<input/>'), [key]).length, 2);
  assert.equal(reconcile([], [key]).length, 1);
  assert.ok(
    reconcile(inspect('const Pager=()=>null'), [key]).some((item) => item.code === 'pager'),
  );
});
test('实际 Web 业务源码和上游存量一致', () => assert.deepEqual(audit('web').issues, []));

test('不能通过增加登记或跨文件转移登记来放行新实现', () => {
  const before = { 'a.tsx': ['<input>', '<button>', '<button>'] };
  assert.deepEqual(inventoryGrowth(before, { 'a.tsx': ['<button>'] }), []);
  assert.equal(
    inventoryGrowth(before, { 'a.tsx': ['<input>', '<input>'], 'b.tsx': ['<button>'] }).length,
    2,
  );
});
