import assert from 'node:assert/strict';
import test from 'node:test';
import { audit, createInspector, catalogIssues } from '../../scripts/ui/check.mjs';

const check = createInspector('desktop');
const page = 'features/records/List.tsx';
const problems = (source) => check.source(page, source).map(({ code }) => code);

test('桌面页面、公共入口和基础控件都不能引用管理台实现', () => {
  for (const [file, source] of [
    [page, "import { Pagination } from '@gitroom/frontend/components/matrix/ui'"],
    [
      page,
      'const load = () => import(`../../../../../../server/apps/frontend/src/app/global.scss?inline`)',
    ],
    ['components/ui/index.ts', "export { Button } from 'apps/frontend/src/components/matrix/ui'"],
    ['components/ui/Button.tsx', "const form = require('@gitroom/react/form/button')"],
    [
      'components/PageHeader.tsx',
      "export * from '../../../../../SERVER/apps/frontend/src/components/matrix/ui'",
    ],
    [
      'components/ui/primitives/table.tsx',
      "import lib = require('postiz-frontend/src/components/matrix/ui')",
    ],
    [
      'components/ui/fields.ts',
      "type Config = import('@gitroom/frontend/components/matrix/ui').PaginationProps",
    ],
  ]) {
    const issues = check.source(file, '\n' + source);
    assert.deepEqual(
      issues.map(({ code, line }) => [code, line]),
      [['cross-ui', 2]],
      source,
    );
  }
  assert.deepEqual(
    check.source(
      'components/ui/Button.tsx',
      "import './button.css'; export const Button=()=> <button/>",
    ),
    [],
  );
  assert.deepEqual(
    problems(
      "import type {Task} from '../../../../../contracts/workstation'; const example = '@gitroom/frontend/components/matrix/ui'",
    ),
    [],
  );
});

test('桌面全局样式与控件主题均不能载入管理台样式', () => {
  for (const [file, style] of [
    ['styles.css', "@import '../../../../server/apps/frontend/src/app/global.scss' layer(app);"],
    [
      'styles/controls.css',
      '@import url(../../../../../server/apps/frontend/src/app/colors.scss);',
    ],
    ['components/ui/task-status.css', "@reference '@gitroom/frontend/app/global.scss';"],
    ['features/test.css', "@import url('server/apps/frontend/src/app/global.scss');"],
  ])
    assert.deepEqual(
      check.css(file, style).map(({ code }) => code),
      ['cross-ui'],
      style,
    );
  assert.deepEqual(
    check.css(
      'styles.css',
      "/* @import 'server/apps/frontend/src/app/global.scss'; */ @import '../../shared/font-kit/styles/fonts.css'; .ui-button {color:blue}",
    ),
    [],
  );
});

test('业务页面只引用公共入口，入口自身可以逐项导出底层控件', () => {
  assert.deepEqual(
    problems(`import { Button } from '../../components/ui';
      export { Input } from '../../components/ui/index';
      export { Table } from '../../components/ui/index.ts';
      export { Field } from '@/features/../components/ui';
      import { select } from './select';`),
    [],
  );
  for (const source of [
    "import { Button as Raw } from '../../components/ui/primitives/button'",
    "export { IconButton } from '../../components/ui/Button'",
    "const dialog = import('../../components/ConfirmationDialog')",
    "const panel = require('../../components/PageHeader')",
    "export * from '../../components/ui/../ui/primitives/button'",
    "import { Button } from '../../components/UI/button'",
    "import { Button } from '../../Components/ui/Button'",
    "import { Button } from '@/features/../components/ui/Button'",
    "import { Button } from '~/components/ui/primitives/button'",
  ]) {
    assert.deepEqual(problems(source), ['import'], source);
  }
  assert.deepEqual(check.publicNames("export { Button } from './primitives/button'"), ['Button']);
});

test('页面允许组合公共组件，拒绝深层导入、第三方控件和原生替代品', () => {
  assert.deepEqual(
    problems(`import { Button as Action, Pagination } from '../../components/ui';
    export const List = () => <div><Action>更多</Action><Pagination {...options} /></div>;`),
    [],
  );
  for (const source of [
    "export { Button } from '../../components/ui/Button'",
    "import('../../components/ui/primitives/button')",
    "const modal = require('@radix-ui/react-dialog')",
    "import { Select } from 'antd'",
    "import { Button } from '@/components/ui/Button'",
  ])
    assert.ok(problems(source).includes('import'), source);
  for (const name of ['button', 'select', 'input', 'textarea', 'dialog', 'progress', 'table']) {
    assert.ok(problems('const el = <' + name + ' />').includes('native'), name);
  }
  assert.deepEqual(problems("const example = '<button />'; // import('antd')"), []);
  assert.deepEqual(problems('const el=<Card title/>'), []);
  assert.deepEqual(problems("const el=React.createElement('span', {role:'button'})"), ['native']);
});

test('静态 ARIA 角色和直接创建元素也不能替代公共控件', () => {
  for (const source of [
    'const el=<div role="button" onClick={submit}>提交</div>',
    "const el=<span role={'progressbar'} aria-valuenow={30}/>",
    "const el=React.createElement('button', {}, '提交')",
    "import {createElement as h} from 'react'; const el=h('input')",
  ])
    assert.ok(problems(source).includes('native'), source);
  assert.deepEqual(
    problems('const el=<section role="status"><div onClick={openRow}/></section>'),
    [],
  );
});

test('分页只能来自组件入口，不能用两个公共按钮或本地组件重写', () => {
  for (const source of [
    'const view = <nav aria-label="任务分页"><Button>上一页</Button><Button>下一页</Button></nav>',
    'const view = <div><Button onClick={previousPage} /><Button onClick={nextPage} /></div>',
    'const view = <><Button onClick={() => setPage(page - 1)} /><Button onClick={() => setPage(page + 1)} /></>',
    'const bar = <div><Button aria-label="Previous page"/><Button aria-label="Next page"/></div>',
    'function TaskPagination() { return <div />; }',
    "import { Pagination as List } from './pager';",
  ])
    assert.ok(problems(source).includes('pager'), source);
  assert.deepEqual(
    problems(
      'const view = <><Button onClick={previousMonth}>上月</Button><Button onClick={nextMonth}>下月</Button></>',
    ),
    [],
  );
  assert.deepEqual(problems("const copy='上一页 下一页'; // nextPage previousPage"), []);
});

test('同组翻页支持中文表达式、嵌套文案和常用回调，排除说明与分散的 JSX', () => {
  for (const content of [
    "<Action>{'上一页'}</Action><Action>{'下一页'}</Action>",
    '<Button><span>前一页</span></Button><Button><span>后一页</span></Button>',
    '<Button onClick={goToPreviousPage}/><Button onClick={goToNextPage}/>',
    '<Action onClick={()=>setPage(currentPage-1)}/><Action onClick={()=>setPage(currentPage+1)}/>',
    '<Action onClick={()=>setPage(p=>p-1)}/><Action onClick={()=>setPage((p)=>p+1)}/>',
    '<nav aria-label="任务分页">{pages.map(i=><Button onClick={()=>setPage(i)}>{i}</Button>)}</nav>',
  ])
    assert.ok(problems('const view=<>' + content + '</>').includes('pager'), content);
  assert.deepEqual(problems('const el=<><h2>上一页</h2><p>下一页会显示结果。</p></>'), []);
  assert.deepEqual(problems('const a=<Action>上一页</Action>;const b=<Action>下一页</Action>'), []);
  assert.deepEqual(
    problems(
      'const steps=<><Action onClick={previousStep}>Previous</Action><Action onClick={nextStep}>Next</Action></>',
    ),
    [],
  );
});

test('具名导出及类型别名保持合法，禁止转出另一套分页或手写同名实现', () => {
  assert.deepEqual(
    problems(`import type { Pagination } from './types';
    import { type TaskPager, usePagination } from './hooks';
    export { type PaginationProps, Pagination as Nav } from '../../components/ui';
    function usePager() { return null }`),
    [],
  );
  for (const source of [
    "export {default as Pagination} from './widget'",
    'export { Local as TaskPager }',
    "import { TaskPager as Widget } from './widget'",
    'function PaginationBar(){return <div/>}',
  ])
    assert.ok(problems(source).includes('pager'), source);
});

test('页面可做布局，不得重画公共控件或通过内联属性改写外观', () => {
  assert.deepEqual(
    check.css('features/a.css', '.list .ui-pagination {margin: 0; width: 100%}'),
    [],
  );
  for (const css of [
    '.page .ui-button{border-radius:1px}',
    '@media(max-width:600px){.p button{background:red}}',
    '.x [data-slot="input"]{color: blue}',
    '.ui-pagination button{font-size:18px}',
  ]) {
    assert.ok(
      check.css('features/a.css', css).some(({ code }) => code === 'style'),
      css,
    );
  }
  assert.ok(
    problems(
      "import {Button as B} from '../../components/ui'; const view=<B style={{color:'red'}} />",
    ).includes('style'),
  );
  assert.ok(
    problems(
      "import {Button} from '../../components/ui'; const view=<Button className='p-2 bg-red-600'/>",
    ).includes('style'),
  );
});

test('公共出口和目录双向一致，组件只能登记一次', () => {
  const groups = [{ names: ['Button', 'Button', 'Old'] }];
  const issues = catalogIssues(groups, ['Button', 'Pagination']).join(' ');
  for (const name of ['Button', 'Pagination', 'Old']) assert.ok(issues.includes(name));
  const names = ['Pagination', 'MediaPager'];
  assert.match(catalogIssues([{ names }], names).join(' '), /MediaPager/);
});

test('页面自定义类也只能布局公共控件，不能换一个类名重新上色', () => {
  const inspector = createInspector('desktop');
  const code = `import { Button as Save } from '../../components/ui';
  const el = <Save className="save-action" />`;
  assert.deepEqual(inspector.source(page, code), []);
  assert.deepEqual(
    inspector.css('list.css', '.save-action {margin-left: auto} .other {color: gray}'),
    [],
  );
  assert.equal(inspector.css('list.css', '.page .save-action:hover {color:red}')[0]?.code, 'style');
  for (const className of ['text-purple-600', 'hover:!text-primary', 'font-bold', 'outline-none']) {
    assert.ok(problems(code.replace('save-action', className)).includes('style'), className);
  }
});

test('现有桌面源码和组件清单通过统一扫描', () => {
  assert.deepEqual(audit('desktop').issues, []);
});
