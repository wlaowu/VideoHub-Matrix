import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseSync, Visitor } from 'vite';
import { settingsSchema } from '../contracts/settings.ts';

test('workspace names must survive the Rust UTF-8 boundary', () => {
  // A lone surrogate cannot appear in the fixtures parsed by serde_json.
  const value = { schemaVersion: 1, theme: 'dark', workspaceName: '\ud800' };
  assert.equal(settingsSchema.safeParse(value).success, false);
});

function forbiddenImports(file, source) {
  // Use the same TS/JSX parser as the app build. TypeScript 7 no longer
  // exposes the legacy preProcessFile compiler API.
  const { program, errors } = parseSync(file, source);
  assert.deepEqual(errors, [], file);
  const names = [];
  const record = ({ source }) => {
    if (typeof source?.value === 'string') names.push(source.value);
  };
  new Visitor({
    ImportDeclaration: record,
    ExportNamedDeclaration: record,
    ExportAllDeclaration: record,
    ImportExpression: record,
    CallExpression(node) {
      if (node.callee.name === 'require') record({ source: node.arguments[0] });
    },
  }).visit(program);
  return names.filter(
    (name) => isBuiltin(name) || (name.startsWith('@tauri-apps/') && !file.startsWith('api/')),
  );
}

test('only the API layer imports Tauri, and page code cannot import filesystem or processes', () => {
  const source = `
    import { invoke } from '@tauri-apps/api/core';
    export { readFile } from 'node:fs/promises';
    const task = import('child_process');
    const files = require('fs');
    // import 'node:process'
  `;
  assert.deepEqual(forbiddenImports('features/jobs/List.tsx', source), [
    '@tauri-apps/api/core',
    'node:fs/promises',
    'child_process',
    'fs',
  ]);
  assert.deepEqual(
    forbiddenImports('api/tasks.ts', "import { invoke } from '@tauri-apps/api/core'"),
    [],
  );
  assert.deepEqual(
    forbiddenImports('features/tasks.ts', "import { list } from '../api/tasks'"),
    [],
  );
});

test('the desktop React source respects the IPC boundary', () => {
  const cwd = fileURLToPath(new URL('../apps/web/src/', import.meta.url));
  const files = globSync('**/*.{ts,tsx,js,jsx,mts,mjs,cts,cjs}', { cwd });
  assert.ok(files.includes('App.tsx'));
  for (const file of files) {
    const relative = file.split(sep).join('/');
    const source = readFileSync(join(cwd, file), 'utf8');
    assert.deepEqual(forbiddenImports(relative, source), [], relative);
  }
});

const core = 'videohub-matrix-core';
const daemon = 'videohub-matrix-daemon';
const shell = 'videohub-matrix';

function forbiddenDependencies(name, dependencies) {
  if (name === shell) {
    return dependencies.filter((dep) => ['rusqlite', 'sqlx', 'tauri-plugin-sql'].includes(dep));
  }
  const excluded = new Set([shell, 'tauri']);
  if (name === core) {
    for (const dependency of [daemon, 'reqwest', 'ureq', 'hyper', 'isahc', 'surf']) {
      excluded.add(dependency);
    }
  }
  return dependencies.filter((dep) => excluded.has(dep) || dep.startsWith('tauri-'));
}

test('core and daemon reject window dependencies and core rejects daemon and HTTP clients', () => {
  assert.deepEqual(forbiddenDependencies(core, ['tauri', daemon, 'reqwest', 'serde']), [
    'tauri',
    daemon,
    'reqwest',
  ]);
  assert.deepEqual(forbiddenDependencies(daemon, [core, shell, 'tauri-plugin-shell']), [
    shell,
    'tauri-plugin-shell',
  ]);
});

test('the shell uses the daemon instead of direct SQL drivers for task storage', () => {
  assert.deepEqual(
    forbiddenDependencies(shell, [
      core,
      daemon,
      'tauri',
      'tauri-build',
      'rusqlite',
      'sqlx',
      'tauri-plugin-sql',
    ]),
    ['rusqlite', 'sqlx', 'tauri-plugin-sql'],
  );
  assert.deepEqual(forbiddenDependencies(core, ['rusqlite']), []);
});

test('the locked Rust packages respect the core, daemon and shell boundaries', () => {
  // Cargo.lock records real package names even for renamed and target-specific dependencies.
  const lock = readFileSync(new URL('../Cargo.lock', import.meta.url), 'utf8');
  const packages = lock.replaceAll('\r\n', '\n').split('[[package]]\n');
  for (const name of [core, daemon, shell]) {
    const entry = packages.find((block) => block.startsWith(`name = "${name}"\n`));
    assert.ok(entry, `Missing package ${name} in Cargo.lock`);
    const lines = entry.split('\n');
    const start = lines.indexOf('dependencies = [');
    const end = lines.indexOf(']', start);
    assert.ok(start >= 0 && end > start + 1, `Missing dependencies in ${name}`);
    const dependencies = lines
      .slice(start + 1, end)
      .map((line) => JSON.parse(line.trim().replace(/,$/, '')).split(' ')[0]);
    assert.deepEqual(forbiddenDependencies(name, dependencies), [], name);
  }
});
