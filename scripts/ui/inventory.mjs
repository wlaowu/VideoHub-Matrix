// Build the audit register from source and the latest isolated run. A file on disk
// is not evidence of a reachable route or a passing business flow.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const ts = createRequire(new URL('../../server/package.json', import.meta.url))('typescript');
const read = (file) => readFileSync(join(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const dir = join(root, 'docs/ui-optimization');
const app = 'server/apps/frontend/src/app';
const catalog = json('scripts/ui/catalog.json');
const legacy = json('scripts/ui/postiz-controls.json');
const run = process.argv[2] ?? '';
assert.match(run, /^(?:[a-z0-9-]+)?$/);
const evidence = posix.join(run, 'after');
const web = json('artifacts/ui-review/' + evidence + '/web-results.json');
const desk = json('artifacts/ui-review/' + evidence + '/desktop-report.json');
assert.ok(web.complete && web.full && web.errors.length === 0 && web.violations.length === 0);
assert.ok(
  desk.errors.length === 0 &&
    desk.violations.length === 0 &&
    desk.pages.every((p) => !p.findings.length),
);
const files = (path) =>
  readdirSync(join(root, path), { recursive: true })
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => /\.(tsx?|jsx?|css|scss)$/.test(p))
    .sort();
const write = (file, source) => writeFileSync(join(dir, file), source.trimEnd() + '\n');
const csv = (file, rows) =>
  write(
    file,
    rows
      .map((row) => row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(','))
      .join('\n'),
  );
const names = [
  'overview',
  'workstations',
  'creators',
  'resources',
  'collection',
  'collection/issues',
  'collection/usage',
  'collection/settings',
  'members',
  'launches',
  'events',
];
const register = [['端', '路径', '装配文件', '状态', '对应证据']];
const paths = files(app).filter((p) => p.endsWith('/page.tsx'));
for (const file of paths) {
  const path = file
    .split('/')
    .slice(0, -1)
    .filter((x) => !x.startsWith('('))
    .join('/');
  const request = path.replace(/\[[^\]]+\]/g, 'sample');
  const blocked = web.closed.find((r) => r.route === request);
  if (blocked) assert.equal(blocked.status, 404);
  const label =
    {
      '': 'overview',
      auth: 'login',
      'auth/login': 'login',
      'auth/change-password': 'first-password',
    }[path] ?? path.replace('/', '-');
  if (!blocked) {
    assert.ok(
      names.includes(path) || ['', 'auth', 'auth/login', 'auth/change-password'].includes(path),
      path,
    );
    assert.ok(
      web.screens.some((s) => s.label === label && s.screenshot),
      path,
    );
  }
  register.push([
    'Web',
    '/' + path,
    app + '/' + file,
    blocked
      ? '代理关闭'
      : !path
      ? '根入口跳转'
      : path === 'auth'
      ? '登录别名'
      : path.startsWith('auth/')
      ? '身份页'
      : '工作区',
    blocked
      ? evidence + '/web-results.json · GET /' + request + ' → 404'
      : evidence + '/web-' + label + '.png',
  ]);
}
const desktop = 'desktop/apps/web/src/';
const routes = read(desktop + 'features/device/routes.ts');
for (const [, id, title] of routes.matchAll(/\{ id: '(\w+)', title: '([^']+)'/g)) {
  const file =
    id === 'home' || id === 'mine'
      ? 'device/Assignments'
      : id === 'info'
      ? 'device/Device'
      : id === 'discover' || id === 'creators'
      ? 'recovery/Creators'
      : 'recovery/Recovery';
  assert.ok(
    desk.pages.some((p) => p.name === id + '-light'),
    id,
  );
  register.push([
    'Desktop',
    id === 'home' ? '#station' : '#station/' + id,
    desktop + 'features/' + file + '.tsx',
    title,
    evidence + '/desktop-' + id + '-light-1366.png',
  ]);
}
assert.equal(register.length - 1, paths.length + 9);
csv('page-audit-missing.csv', register);
const inventory = [
  ['端', '源文件', '类型', '公开声明', '公共组件引用', '浮层与可展开项', '历史例外数'],
];
for (const [platform, path] of [
  ['desktop', desktop],
  ['web', 'server/apps/frontend/src/'],
]) {
  const uiNames = new Set(catalog[platform].flatMap((g) => g.names));
  for (const file of files(path)) {
    if (!/\.[jt]sx$/.test(file)) continue;
    const opened = new Set(),
      controls = new Set(),
      overlays = new Set();
    const source = ts.createSourceFile(
      file,
      read(path + file),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    function walk(node) {
      if (
        (ts.isFunctionDeclaration(node) ||
          ts.isVariableStatement(node) ||
          ts.isClassDeclaration(node)) &&
        node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      ) {
        if (ts.isVariableStatement(node)) {
          for (const item of node.declarationList.declarations)
            if (ts.isIdentifier(item.name)) opened.add(item.name.text);
        } else opened.add(node.name?.text ?? 'default');
      }
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        const tag = node.tagName.getText(source);
        if (uiNames.has(tag)) controls.add(tag);
        if (
          /modal|dialog|popover|tooltip|drawer|menu|sheet|popup|^details$|^select$/i.test(tag) ||
          node.attributes.properties.some(
            (p) => ts.isJsxAttribute(p) && p.name.getText(source) === 'aria-expanded',
          )
        )
          overlays.add(tag);
      }
      if (
        ts.isCallExpression(node) &&
        /(^|\.)(openModal|deleteDialog|areYouSure)$/.test(node.expression.getText(source))
      )
        overlays.add(node.expression.getText(source));
      ts.forEachChild(node, walk);
    }
    walk(source);
    const type =
      file.includes('components/ui/') || file.includes('matrix/ui/')
        ? '公共组件'
        : file.startsWith('app/')
        ? '页面与布局'
        : file.startsWith('features/workstation/')
        ? '调试工作站'
        : '装配与业务界面';
    inventory.push([
      platform,
      path + file,
      type,
      [...opened].join(' / '),
      [...controls].join(' / '),
      [...overlays].join(' / '),
      platform === 'web' ? legacy[file]?.length ?? 0 : 0,
    ]);
  }
}
csv('inventory-components.csv', inventory);
const counts = {
  desktopRoutes: register.filter((r) => r[0] === 'Desktop').length,
  desktopScreens: desk.pages.length,
  appPages: paths.length,
  appLayouts: files(app).filter((p) => p.endsWith('/layout.tsx')).length,
  workspaceRoutes: names.length,
  closedRoutes: web.closed.length,
  desktopComponents: catalog.desktop.flatMap((g) => g.names).length,
  webComponents: catalog.web.flatMap((g) => g.names).length,
  desktopViewFiles: inventory.filter((r) => r[0] === 'desktop').length,
  webViewFiles: inventory.filter((r) => r[0] === 'web').length,
  overlayCandidates: inventory.slice(1).filter((r) => r[5]).length,
  exceptionFiles: Object.keys(legacy).length,
  exceptions: Object.values(legacy).flat().length,
};
write('audit-counts.txt', JSON.stringify(counts, null, 2));
write(
  'legacy-control-inventory.txt',
  [
    '数量\t源文件\t登记项',
    ...Object.entries(legacy).map(([file, items]) =>
      [items.length, posix.join('server/apps/frontend/src', file), items.join(' ')].join('\t'),
    ),
  ].join('\n'),
);
console.log(counts);
