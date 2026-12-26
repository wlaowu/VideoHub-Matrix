import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { posix as path } from 'node:path';
import ts from 'typescript';

const policy = 'libraries/helpers/src/matrix/';
const nest = 'libraries/nestjs-libraries/src/';
const domains = nest + 'matrix/';
const persistence = [nest + 'database/prisma', domains + 'storage'];
const react = 'libraries/react-shared-libraries/src/';
const web = 'apps/frontend/src/';
const adapter = /^apps\/(backend|orchestrator)\/src\//;
const nodeGlobals = new Set(['process', 'Buffer', '__dirname', '__filename', 'global', 'NodeJS']);
const nestPackages = /^(?:nestjs-|(?:@nestjs|@nest-lab|@sentry\/nestjs)(?:\/|$))/;
const ormPackages = /^(@prisma|prisma|typeorm|drizzle-orm|@mikro-orm|sequelize)(\/|$)/;
const config = JSON.parse(readFileSync(new URL('../tsconfig.base.json', import.meta.url), 'utf8'));
const aliases = Object.entries(config.compilerOptions.paths);

// Classify direct edges without opening the target, even before a new file exists.
function resolveImport(file, specifier) {
  const name = specifier.replaceAll('\\', '/').replace(/[?#].*$/, '');
  if (name.startsWith('.')) return path.join(path.dirname(file), name);
  for (const [pattern, [target]] of aliases) {
    if (name === pattern) return path.normalize(target);
    if (pattern.endsWith('*') && name.startsWith(pattern.slice(0, -1))) {
      return path.normalize(target.replace('*', name.slice(pattern.length - 1)));
    }
  }
  return path.normalize(name);
}

function moduleSpecifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node)) return node.argument.literal;
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const requireResolve =
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'require' &&
      callee.name.text === 'resolve';
    if (
      callee.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(callee) && callee.text === 'require') ||
      requireResolve
    ) {
      return node.arguments[0];
    }
  }
}

function usesNodeGlobal(node) {
  if (!nodeGlobals.has(node.text)) return false;
  const parent = node.parent;
  if (ts.isStringLiteralLike(node)) {
    return ts.isElementAccessExpression(parent) && parent.expression.text === 'globalThis';
  }
  if (!ts.isIdentifier(node)) return false;
  // Object keys and ordinary members like task.process() do not refer to Node.
  return (
    parent.name !== node ||
    ts.isShorthandPropertyAssignment(parent) ||
    (ts.isPropertyAccessExpression(parent) && parent.expression.text === 'globalThis')
  );
}

// Activity types describe the proxy. Loading the implementation into a replaying
// workflow would also load its runtime dependencies.
function workflowImport(node, target) {
  if (ts.isImportTypeNode(node) || node.importClause?.isTypeOnly || node.isTypeOnly) return;
  if (
    isBuiltin(target) ||
    target.startsWith('node:') ||
    target.startsWith(nest) ||
    target.endsWith('.activity') ||
    /^(axios|undici|node-fetch|ioredis|@aws-sdk)(\/|$)/.test(target)
  ) {
    return 'Matrix workflows must delegate I/O to an Activity';
  }
}

function directFetch(node) {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text === 'fetch';
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
  const owner = callee.expression;
  if (!ts.isIdentifier(owner) || owner.text !== 'globalThis') return false;
  return ts.isPropertyAccessExpression(callee)
    ? callee.name.text === 'fetch'
    : ts.isStringLiteralLike(callee.argumentExpression) &&
        callee.argumentExpression.text === 'fetch';
}

function violation(file, target) {
  const app = target.startsWith('apps/');
  const ui = target.startsWith(react) || /^(react|react-dom|next)(\/|$)/.test(target);
  if (file.startsWith(policy)) {
    if (
      app ||
      ui ||
      target.startsWith(nest) ||
      isBuiltin(target) ||
      target.startsWith('node:') ||
      nestPackages.test(target) ||
      ormPackages.test(target)
    ) {
      return 'Matrix runtime policy must be portable';
    }
  }
  if (file.startsWith(domains)) {
    if (app || ui) return 'Matrix domains cannot depend on applications or UI';
    if (target === nest + 'database/prisma/database.module') {
      return 'Matrix domains cannot import the global Postiz DatabaseModule';
    }
  }
  if (file.startsWith(web) || file.startsWith(react)) {
    if (
      target === domains.slice(0, -1) ||
      target.startsWith(domains) ||
      /^apps\/(backend|orchestrator)\/src\/matrix(\/|$)/.test(target)
    ) {
      return 'Web cannot import Matrix server code';
    }
  }
  const from = file.match(adapter)?.[1];
  if (from && app && !target.startsWith(`apps/${from}/`)) {
    return 'Matrix adapters cannot import another application';
  }
  if (
    from &&
    file.startsWith(`apps/${from}/src/matrix/`) &&
    (ormPackages.test(target) ||
      persistence.some((root) => target === root || target.startsWith(root + '/')))
  ) {
    return 'Matrix adapters must access storage through a domain service';
  }
  if (target.startsWith(domains)) {
    const [domain, ...rest] = target.slice(domains.length).split('/');
    if (rest.length && rest.join('/') !== 'index' && !file.startsWith(domains + domain + '/')) {
      return `Import Matrix domain ${domain} through its index`;
    }
  }
}

export function matrixBoundaryIssues(file, source) {
  file = file.replaceAll('\\', '/');
  if (!adapter.test(file) && ![policy, domains, web, react].some((root) => file.startsWith(root))) {
    return [];
  }
  const workflow = /^apps\/orchestrator\/src\/matrix\/.+\.workflow\.[cm]?[jt]sx?$/.test(file);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const issues = [];
  function report(node, message, label = node.text) {
    const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
    issues.push(`${file}:${line + 1} ${message} (${label})`);
  }
  function visit(node) {
    const specifier = moduleSpecifier(node);
    if (specifier && ts.isStringLiteralLike(specifier)) {
      const target = resolveImport(file, specifier.text).replace(/\.[cm]?[jt]sx?$|\/$/, '');
      const message = violation(file, target) || (workflow && workflowImport(node, target));
      if (message) report(specifier, message);
    }
    if (workflow && directFetch(node))
      report(node, 'Matrix workflows cannot call fetch directly', 'fetch');
    if (workflow && usesNodeGlobal(node)) report(node, 'Matrix workflows cannot use Node globals');
    if (file.startsWith(policy) && usesNodeGlobal(node)) {
      report(node, 'Matrix runtime policy cannot access Node globals');
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return issues;
}
