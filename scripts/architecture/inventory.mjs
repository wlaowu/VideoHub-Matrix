// Read declarations and lock files only. No running services or local .env files.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const yaml = createRequire(import.meta.url)('../../server/node_modules/yaml');
const root = resolve(import.meta.dirname, '../..');
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const parse = (file) => JSON.parse(read(file));
const toml = (file) =>
  JSON.parse(
    execFileSync(
      'python3',
      ['-c', 'import sys, tomllib, json; print(json.dumps(tomllib.load(sys.stdin.buffer)))'],
      { input: read(file), encoding: 'utf8' },
    ),
  );
const rows = [];
const locked = new Map();
const names = {
  dependencies: '直接',
  devDependencies: '开发',
  optionalDependencies: '可选',
  'dev-dependencies': '开发',
  'build-dependencies': '构建',
};
function add(scope, kind, name, version, source) {
  if (!name || !version) throw Error('Missing dependency: ' + name);
  rows.push([scope, kind, name, version, source]);
}
function record(scope, name, version, source, kind) {
  const key = JSON.stringify([scope, name, version]);
  if (kind) add(scope, kind, name, version, source);
  if (kind || !locked.has(key))
    locked.set(key, kind ? null : [scope, '间接', name, version, source]);
}
const register = read('docs/05-技术架构/01-总体架构/组件与版本清单.md')
  .split('## 按状态检索架构组件')[1]
  .split('## ')[0];
for (const line of register
  .split('\n')
  .filter((line) => line.startsWith('|'))
  .slice(2)) {
  const fields = line
    .split('|')
    .slice(1, -1)
    .map((s) => s.trim());
  if (fields.length !== 4) throw Error('Check architecture registry columns');
  add('架构', ...fields);
}
for (const file of ['server/docker-compose.dev.yaml', 'server/docker-compose.yaml']) {
  for (const [name, s] of Object.entries(yaml.parse(read(file)).services)) {
    add(
      '容器',
      file.includes('.dev.') ? '上游开发' : '上游整套',
      name,
      s.image,
      [file, ...(s.ports || [])].join(' · '),
    );
  }
}
for (const dir of ['desktop', 'scripts/postiz-tools']) {
  const scope = dir === 'desktop' ? '桌面 npm' : '工具 npm';
  const file = dir + '/package-lock.json';
  const { packages } = parse(file);
  for (const [path, entry] of Object.entries(packages)) {
    if (!path) continue;
    record(scope, path.split('node_modules/').pop(), entry.version, file);
  }
  for (const [kind, label] of Object.entries(names)) {
    for (const name of Object.keys(packages[''][kind] || {})) {
      record(scope, name, packages['node_modules/' + name].version, file, label);
    }
  }
}
const cargo = toml('desktop/Cargo.lock').package;
for (const pkg of cargo) record('桌面 Rust', pkg.name, pkg.version, 'desktop/Cargo.lock');
for (const dir of toml('desktop/Cargo.toml').workspace.members) {
  const file = 'desktop/' + dir + '/Cargo.toml';
  const manifest = toml(file);
  const pkg = cargo.find((x) => x.name === manifest.package.name);
  record('桌面 Rust', pkg.name, pkg.version, file, '工作区');
  for (const [target, table] of [['', manifest], ...Object.entries(manifest.target || {})]) {
    for (const [kind, label] of Object.entries(names)) {
      for (const [name, spec] of Object.entries(table[kind] || {})) {
        const reference = pkg.dependencies.find((ref) => ref.split(' ')[0] === name);
        const candidates = cargo.filter(
          (x) => x.name === reference || x.name + ' ' + x.version === reference,
        );
        if (candidates.length !== 1) throw Error('Check Rust resolution ' + name);
        record(
          '桌面 Rust',
          name,
          candidates[0].version,
          file + (target ? ' · ' + target : ''),
          spec.optional ? '可选' : label,
        );
      }
    }
  }
}
const pnpmFile = 'server/pnpm-lock.yaml';
const pnpm = yaml.parse(read(pnpmFile));
for (const spec of Object.keys(pnpm.packages)) {
  const split = spec.lastIndexOf('@');
  record('服务端 pnpm', spec.slice(0, split), spec.slice(split + 1), pnpmFile);
}
for (const [dir, entry] of Object.entries(pnpm.importers)) {
  for (const [kind, label] of Object.entries(names)) {
    for (const [name, spec] of Object.entries(entry[kind] || {})) {
      record(
        '服务端 pnpm',
        name,
        spec.version.split('(')[0],
        dir === '.' ? pnpmFile : 'server/' + dir + '/package.json',
        label,
      );
    }
  }
}
const schema = 'server/libraries/nestjs-libraries/src/database/prisma/schema.prisma';
for (const [, model, body] of read(schema).matchAll(/^model (\w+)\s*\{([\s\S]*?)^\}/gm)) {
  add('Prisma', '模型', model, 'PostgreSQL', schema);
  for (const row of body.split('\n')) {
    const s = row.trim();
    if (s.startsWith('//')) continue;
    if (/@@?(?:index|id|unique)\b/.test(s)) add('Prisma', '索引或约束', model, s, schema);
  }
}
for (const [, name, body] of read(schema).matchAll(/^enum (\w+)\s*\{([\s\S]*?)^\}/gm))
  add('Prisma', '枚举', name, body.trim().replace(/\s+/g, ' · '), schema);
for (const [, key] of read('server/.env.example').matchAll(/^([A-Z][A-Z0-9_]+)=/gm))
  add('配置', '上游示例', key, '仅变量名', 'server/.env.example');
for (const row of locked.values()) if (row) rows.push(row);
const html = read('scripts/architecture/inventory.html').replace('__ARCHITECTURE_ROWS__', () =>
  JSON.stringify(rows).replaceAll('<', '\\u003c'),
);
writeFileSync(resolve(root, 'docs/05-技术架构/依赖索引.html'), html);
console.log(
  rows.length,
  rows.reduce((count, [scope, kind]) => {
    const key = scope + ' / ' + kind;
    count[key] = (count[key] || 0) + 1;
    return count;
  }, {}),
);
