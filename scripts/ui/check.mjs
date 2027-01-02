import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url)));
const targets = {
  desktop: { dir: 'desktop/apps/web/src/', entry: 'components/ui', project: 'desktop' },
  web: { dir: 'server/apps/frontend/src/', entry: 'components/matrix/ui', project: 'server' },
};

export function catalogIssues(groups, exports) {
  const seen = new Set();
  const issues = [];
  for (const { names } of groups) {
    for (const name of names) {
      if (seen.has(name)) issues.push('重复登记 ' + name);
      if (pager.test(name) && name !== 'Pagination')
        issues.push(name + ' 请改为公共 Pagination 的变体');
      if (!exports.includes(name)) issues.push('未导出 ' + name);
      seen.add(name);
    }
  }
  for (const name of exports) if (!seen.has(name)) issues.push('未登记 ' + name);
  return issues;
}

const vendor =
  /^(?:@radix-ui\/react-|@mui\/|@headlessui\/|@mantine\/(?!hooks$)|@chakra-ui\/|antd(?:\/|$)|react-paginate(?:\/|$)|@gitroom\/react\/form(?:\/|$))/;
const native = new Set(['button', 'input', 'select', 'textarea', 'dialog', 'table', 'progress']);
const controlRoles = new Set([
  'button',
  'progressbar',
  'checkbox',
  'radio',
  'switch',
  'textbox',
  'searchbox',
  'spinbutton',
  'combobox',
  'dialog',
  'alertdialog',
  'table',
]);
const paint =
  /^(?:background|color|fill|stroke|border|outline|font|boxShadow|box-shadow|text-shadow|textShadow|appearance|--(?:accent|primary|brand|control|radius|surface|border|text|muted))/;
const pager = /^(?:[A-Z]\w*)?(?:Pagination|Paginator|Pager)(?:Bar|Buttons?|Controls?|Navigation)?$/;
const cssControl =
  /\.ui-|\.task-(?:status|progress)\b|\.matrix-(?:pagination|button|field|input)|\[data-slot\b|(?:^|[\s>+~,(])(?:button|input|select|textarea|progress|dialog)(?=$|[^\w-])/;
const webControl =
  /\.matrix-(?:task-status|table|select)\b|\[data-matrix-action\b|(?:^|[\s>+~,(])(?:table|thead|tbody|tr|th|td)(?=$|[^\w-])/;
const before =
  /[上前]一?页|prev(?:ious)?[\s_.-]*page\b|^prev(?:ious)?$|page(?:Index|Number)?\s*-\s*1\b/i;
const after = /[下后]一?页|next[\s_.-]*page\b|^next$|page(?:Index|Number)?\s*\+\s*1\b/i;
const otherNavigation =
  /(?:prev(?:ious)?|next)[\s_.-]*(?:period|day|week|month|year|step|slide)\b|[上下前后]一?个?[年月日周天步张]/i;

function literal(node) {
  if (node?.type === 'JSXExpressionContainer') return literal(node.expression);
  if (node?.type === 'TemplateLiteral' && !node.expressions.length)
    return node.quasis[0].value.cooked;
  return typeof node?.value === 'string' ? node.value.trim() : undefined;
}

// Limit text matching to the contents of a control. Include translation keys and fallbacks.
function labels(node) {
  if (!node) return [];
  if (node.type === 'JSXElement' || node.type === 'JSXFragment')
    return node.children.flatMap(labels);
  const value = node.expression ?? node;
  if (value.type === 'CallExpression' && (value.callee.name ?? value.callee.property?.name) === 't')
    return value.arguments.map(literal).filter(Boolean);
  return literal(value) ?? [];
}

function pageDirection(words, action) {
  const tokens = [...words, action];
  if (tokens.some((token) => otherNavigation.test(token))) return;
  if (tokens.some((token) => before.test(token))) return 'previous';
  if (tokens.some((token) => after.test(token))) return 'next';
  const update = action.match(
    /(?:setPage|changePage|onPageChange)\s*\(\s*\(?(\w+)\)?\s*=>\s*\1\s*([+-])\s*1\b/i,
  );
  if (update) return update[2] === '-' ? 'previous' : 'next';
  const change = action.match(/changePage\s*\(\s*['"](decrease|increase)['"]/);
  if (change) return change[1] === 'decrease' ? 'previous' : 'next';
}

// Resolve parser and CSS dependencies from the selected workspace only.
export function createInspector(target) {
  const { project, entry, dir } = targets[target];
  const controls = new Set(catalog[target].flatMap((group) => group.names));
  const controlClasses = new Set();
  const require = createRequire(new URL(project + '/package.json', root));
  const { parseSync, Visitor } = require('vite');
  const postcss = require('postcss');
  const tokenize = require('postcss/lib/tokenize');
  // Control implementations own their markup and styles, but cannot depend on the other app.
  function isFoundation(file) {
    if (file.startsWith(entry + '/') || /\.d\.ts$/.test(file)) return true;
    return target === 'desktop'
      ? /^(?:styles\/(?:choice-controls|controls|rank-badge|shell|tokens|tooltip)\.css|styles\.css|components\/(?:ConfirmationDialog|PageHeader|ErrorBoundary)\.tsx)$/.test(
          file,
        )
      : /^app\/(?:colors\.scss|global\.scss|polonto\.css)$/.test(file);
  }
  function foreignUI(file, specifier) {
    const name = specifier
      .replaceAll('\\', '/')
      .replace(/[?#].*$/, '')
      .replace(/^~(?=@)/, '');
    const path = name.startsWith('.')
      ? posix.join(dir, posix.dirname(file), name)
      : posix.normalize(name);
    if (target === 'desktop')
      return (
        /^(?:@gitroom\/(?:frontend|react)|postiz-frontend)(?:\/|$)/i.test(name) ||
        /^(?:(?:.*\/)?server\/)?(?:apps\/frontend|libraries\/react-shared-libraries)(?:\/|$)/i.test(
          path,
        )
      );
    return (
      /^videohub-matrix(?:\/|$)/i.test(name) ||
      /^(?:(?:.*\/)?desktop\/)?apps\/(?:web|shared)(?:\/|$)/i.test(path)
    );
  }
  const boundaryMessage = (name) => '请使用本端 ' + entry + ' 与主题，不能跨端引用 ' + name;
  function parse(file, text) {
    const { program, errors } = parseSync(file, text);
    if (errors.length) throw new Error(file + ': ' + errors[0].message);
    return program;
  }
  function publicNames(text) {
    const names = [];
    for (const node of parse('index.ts', text).body) {
      if (node.type === 'ExportAllDeclaration' || node.type === 'ExportDefaultDeclaration')
        throw new Error('组件入口需要逐项具名导出');
      if (node.type !== 'ExportNamedDeclaration' || node.exportKind === 'type') continue;
      if (node.declaration && !node.declaration.type.startsWith('TS'))
        throw new Error('组件实现应在独立文件，入口只做具名转出');
      for (const spec of node.specifiers) {
        if (spec.exportKind !== 'type' && /^[A-Z]/.test(spec.exported.name))
          names.push(spec.exported.name);
      }
    }
    return names;
  }
  function source(file, text) {
    const issues = [];
    const foundation = isFoundation(file);
    const shared = new Set();
    const factories = new Set(['createElement']);
    const report = (code, node, message, legacyKey) =>
      issues.push({ code, line: text.slice(0, node.start).split('\n').length, message, legacyKey });
    function inspectImport(node) {
      const name = literal(node.source);
      if (name && foreignUI(file, name)) {
        report('cross-ui', node, boundaryMessage(name));
        return;
      }
      if (
        foundation ||
        node.type === 'TSImportType' ||
        node.importKind === 'type' ||
        node.exportKind === 'type'
      )
        return;
      const specs =
        node.specifiers?.filter(
          (spec) => spec.importKind !== 'type' && spec.exportKind !== 'type',
        ) ?? [];
      if (node.specifiers?.length && !specs.length) return;
      if (!name) {
        for (const spec of specs) {
          if (pager.test(spec.exported?.name) && !shared.has(spec.local.name))
            report('pager', spec, '分页只能从 ' + entry + ' 导出');
        }
        return;
      }
      const importedPath = (
        name.startsWith('.')
          ? posix.join(posix.dirname(file), name)
          : name.replace(/^(?:@gitroom\/frontend|apps\/frontend\/src|@|~|src)\//, '')
      )
        .replace(/\.[cm]?[jt]sx?$/, '')
        .replace(/\/index$/, '');
      // Resolve aliases like relative imports, including Windows case folding.
      const resolved =
        target === 'desktop'
          ? posix.normalize(importedPath).toLowerCase()
          : posix.normalize(importedPath);
      const isPublic = resolved === entry;
      const blocked =
        vendor.test(name) ||
        /^(?:\.\.\/)*libraries\/react-shared-libraries\/src\/form(?:\/|$)/.test(resolved) ||
        resolved.startsWith(entry + '/') ||
        (target === 'desktop' &&
          resolved.startsWith('components/') &&
          !isPublic &&
          file.startsWith('features/'));
      if (blocked) {
        report(
          'import',
          node,
          '通过 ' + entry + ' 引用控件，禁止直接引入 ' + name,
          vendor.test(name) ? name : undefined,
        );
      }
      for (const spec of specs) {
        const imported = spec.imported?.name ?? spec.local?.name;
        if (name === 'react' && imported === 'createElement') factories.add(spec.local.name);
        if (isPublic && node.type === 'ImportDeclaration') shared.add(spec.local.name);
        if (isPublic || blocked) continue;
        if (pager.test(imported) || pager.test(spec.exported?.name))
          report('pager', spec, '分页只能从 ' + entry + ' 导入');
        else if (
          (target === 'desktop' || file.startsWith('components/matrix/')) &&
          (controls.has(imported) || controls.has(spec.exported?.name))
        )
          report('import', spec, '请从 ' + entry + ' 直接引用公共控件');
      }
    }
    function declaration(node) {
      const name = node.id?.name;
      const original =
        node.init?.type === 'MemberExpression' ? node.init.object.name : node.init?.name;
      if (node.id?.type === 'ObjectPattern' && shared.has(original)) {
        for (const prop of node.id.properties) {
          if (prop.value?.name) shared.add(prop.value.name);
        }
        return;
      }
      if (name && shared.has(original)) {
        shared.add(name);
        return;
      }
      if (pager.test(name)) report('pager', node, '分页变体请扩展公共 Pagination');
      else if (controls.has(name)) report('duplicate', node, '请复用公共 ' + name, 'local:' + name);
    }
    // A pair must belong to one rendered JSX tree. Separate exports or text elsewhere
    // in the same file are not a previous/next control group.
    const tree = [];
    function enter(node) {
      const scope = {};
      tree.push(scope);
      const opening = node.openingElement;
      if (!opening) return;
      const tag = opening.name.property?.name ?? opening.name.name;
      const attrs = new Map(opening.attributes.map((attr) => [attr.name?.name, attr.value]));
      const role = literal(attrs.get('role'));
      if (/^[a-z]/.test(tag) && !native.has(tag) && controlRoles.has(role))
        report('native', opening, '请通过 ' + entry + ' 复用控件，禁止手拼 role=' + role);
      const names = ['aria-label', 'title', 'label'].flatMap((key) =>
        attrs.has(key) ? labels(attrs.get(key)) : [],
      );
      if (tag === 'nav' || role === 'navigation') {
        scope.pagination = names.some((name) => /分页|翻页|\bpagination\b/i.test(name));
        return;
      }
      const click = attrs.get('onClick');
      if (
        !click &&
        tag !== 'a' &&
        !/(?:Action|Button|Btn|Link|button)$/.test(tag) &&
        !shared.has(tag) &&
        role !== 'button'
      )
        return;
      const action = click ? text.slice(click.start, click.end) : '';
      const direction = pageDirection([...names, ...labels(node)], action);
      if (direction) tree[0][direction] ??= opening;
      if (
        tree.some((item) => item.pagination) &&
        (/(?:setPage|changePage|goToPage|onPageChange)\b/i.test(action) ||
          /[?&]page=/.test(literal(attrs.get('href'))))
      )
        tree[0].numbered = opening;
    }
    function leave() {
      const { previous, next, numbered } = tree.pop();
      if (numbered || (previous && next))
        report('pager', numbered ?? previous, '检测到手拼翻页控件，请使用 Pagination');
    }
    const dependencies = {
      ImportDeclaration: inspectImport,
      ExportNamedDeclaration: inspectImport,
      ExportAllDeclaration: inspectImport,
      ImportExpression: inspectImport,
      TSImportType: inspectImport,
      TSExternalModuleReference(node) {
        inspectImport({ ...node, source: node.expression });
      },
      CallExpression(node) {
        if (node.callee.name === 'require') inspectImport({ ...node, source: node.arguments[0] });
        if (foundation) return;
        if (!factories.has(node.callee.name) && node.callee.property?.name !== 'createElement')
          return;
        const tag = literal(node.arguments[0]);
        if (native.has(tag)) {
          report('native', node, '请通过 ' + entry + ' 复用控件 <' + tag + '>');
        } else if (tag) {
          const prop = node.arguments[1]?.properties?.find(
            (p) => (p.key?.name ?? p.key?.value) === 'role',
          );
          const role = literal(prop?.value);
          if (controlRoles.has(role))
            report('native', node, '请通过 ' + entry + ' 复用控件，禁止手拼 role=' + role);
        }
      },
    };
    const pageRules = {
      FunctionDeclaration: declaration,
      ClassDeclaration: declaration,
      VariableDeclarator: declaration,
      JSXElement: enter,
      JSXFragment: enter,
      'JSXElement:exit': leave,
      'JSXFragment:exit': leave,
      JSXOpeningElement(node) {
        const tag = node.name.object?.name ?? node.name.name;
        if (native.has(tag))
          report('native', node, '请通过 ' + entry + ' 复用控件 <' + tag + '>', '<' + tag + '>');
        for (const attr of node.attributes) {
          const key = attr.name?.name;
          const value = attr.value;
          if (!value) continue;
          const token = value.value ?? text.slice(value.start, value.end);
          if (
            target === 'web' &&
            ((key === 'style' &&
              value.expression?.properties?.some((p) => /^--matrix-/.test(p.key?.value))) ||
              (key === 'className' && /\[--matrix-[\w-]+:/.test(token)))
          ) {
            report('style', attr, '页面可选择管理台主题，不能改写 --matrix-* 变量');
          }
          if (!shared.has(tag)) continue;
          if (key === 'className' && typeof value.value === 'string') {
            for (const name of value.value.split(/\s+/)) controlClasses.add(name);
          }
          if (
            key === 'style' &&
            value.expression?.properties?.some((p) => paint.test(p.key?.name ?? p.key?.value))
          ) {
            report('style', attr, '请把控件外观放到公共组件的变体中');
          }
          if (
            key === 'className' &&
            /(?:^|[\s:'"`])!?(?:bg-|rounded\b|border\b|shadow\b|font-|outline\b|ring\b|text-(?!(?:left|right|center|start|end|justify|wrap|nowrap|ellipsis|balance|pretty)\b))/.test(
              token,
            )
          ) {
            report('style', attr, '公共控件不接受页面覆盖颜色、字号、边框或圆角');
          }
        }
      },
    };
    new Visitor(foundation ? dependencies : { ...dependencies, ...pageRules }).visit(
      parse(file, text),
    );
    return issues;
  }
  function css(file, text) {
    const issues = [];
    // Tokenize instead of parsing Sass as CSS (global.scss uses interpolation).
    const input = new postcss.Input(
      file.endsWith('.scss') ? text.replace(/(^|\s)\/\/[^\n]*/g, '$1') : text,
    );
    const tokens = tokenize(input);
    let importing = false;
    while (!tokens.endOfFile()) {
      const [kind, value, offset] = tokens.nextToken();
      if (kind === 'at-word') importing = /^@(import|use|forward|reference|source)$/i.test(value);
      if (kind === ';' || kind === '{' || kind === '}') importing = false;
      if (!importing || (kind !== 'string' && kind !== 'brackets')) continue;
      const name = value.slice(1, -1).trim();
      if (foreignUI(file, name))
        issues.push({
          code: 'cross-ui',
          line: input.fromOffset(offset).line,
          message: boundaryMessage(name),
        });
    }
    if (isFoundation(file)) return issues;
    postcss.parse(text, { from: file }).walkRules((rule) => {
      const appliesToControl = rule.selectors.some((selector) => {
        const subject = selector.split(/[\s>+~]+/).at(-1);
        return [...subject.matchAll(/\.([\w-]+)/g)].some(([, name]) => controlClasses.has(name));
      });
      const control =
        appliesToControl ||
        cssControl.test(rule.selector) ||
        (target === 'web' && webControl.test(rule.selector));
      rule.walkDecls((decl) => {
        if (
          (control && paint.test(decl.prop)) ||
          (target === 'web' && decl.prop.startsWith('--matrix-'))
        )
          issues.push({
            code: 'style',
            line: decl.source.start.line,
            message: '页面只能布局，控件外观请交给组件 ' + rule.selector + ' / ' + decl.prop,
          });
      });
    });
    return issues;
  }
  return { source, css, publicNames };
}

// Existing Postiz controls are counted per path and kind. Never exempt a whole file.
export function reconcile(results, inventory) {
  const remaining = [...inventory];
  const issues = results.filter(({ legacyKey }) => {
    if (!legacyKey) return true;
    const i = remaining.indexOf(legacyKey);
    if (i === -1) return true;
    remaining.splice(i, 1);
    return false;
  });
  for (const key of remaining)
    issues.push({
      line: 1,
      code: 'legacy',
      message: '请从 postiz-controls.json 移除已迁移的 ' + key,
    });
  return issues;
}

export function inventoryGrowth(base, current) {
  const issues = [];
  for (const [file, keys] of Object.entries(current)) {
    const available = [...(base[file] ?? [])];
    for (const key of keys) {
      const i = available.indexOf(key);
      if (i < 0) issues.push(file + ' 不得增加上游例外 ' + key);
      else available.splice(i, 1);
    }
  }
  return issues;
}

function compareBase(sha, legacy) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('UI_BASE_SHA 必须是完整提交号');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const path = 'scripts/ui/postiz-controls.json';
  // The initial rollout has no inventory in the target branch yet.
  if (!git('ls-tree', '--name-only', sha, '--', path).trim()) return [];
  return inventoryGrowth(JSON.parse(git('show', sha + ':' + path)), legacy);
}

export function audit(target) {
  const { dir, entry } = targets[target];
  const src = new URL(dir, root);
  const inspector = createInspector(target);
  const read = (file) => readFileSync(join(fileURLToPath(src), file), 'utf8');
  const legacy =
    target === 'web'
      ? JSON.parse(readFileSync(new URL('./postiz-controls.json', import.meta.url)))
      : {};
  const issues = catalogIssues(catalog[target], inspector.publicNames(read(entry + '/index.ts')));
  if (target === 'web' && process.env.UI_BASE_SHA)
    issues.push(...compareBase(process.env.UI_BASE_SHA, legacy));
  const files = readdirSync(src, { recursive: true })
    .map((path) => path.replaceAll('\\', '/'))
    // Collect static class names on JSX controls before reading stylesheets.
    .sort((a, b) => Number(a.endsWith('css')) - Number(b.endsWith('css')) || a.localeCompare(b));
  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?|s?css)$/.test(file)) continue;
    const results = file.endsWith('css')
      ? inspector.css(file, read(file))
      : inspector.source(file, read(file));
    const inventory = legacy[file] ?? [];
    if (!file.startsWith('components/matrix/') && inventory.length) delete legacy[file];
    for (const { line, code, message } of reconcile(results, inventory))
      issues.push(dir + file + ':' + line + ' [' + code + '] ' + message);
  }
  for (const path of Object.keys(legacy)) issues.push('无效的上游存量路径 ' + path);
  return { issues };
}

// Products build separately. Guard the independent distributions, including OFL notices.
function checkFontAssets() {
  const source = new URL('desktop/apps/shared/font-kit/', root);
  const copy = new URL('server/apps/frontend/src/fonts/matrix/font-kit/', root);
  for (const file of readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    const relative = path.slice(fileURLToPath(source).length);
    if (!readFileSync(path).equals(readFileSync(join(fileURLToPath(copy), relative)))) {
      throw Error('管理台与客户端离线字体不一致 ' + relative);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length === 2) checkFontAssets();
  for (const target of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(targets)) {
    const { issues } = audit(target);
    if (issues.length) {
      console.error(issues.join('\n'));
      process.exitCode = 1;
    } else console.log(target + ' 组件入口、清单、分页和控件样式检查通过');
  }
}
