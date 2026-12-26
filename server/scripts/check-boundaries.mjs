import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matrixBoundaryIssues } from './matrix-boundaries.mjs';

const server = fileURLToPath(new URL('..', import.meta.url));
const desktop = path.resolve(server, '../desktop');
const generated = new Set([
  'node_modules',
  'target',
  'dist',
  '.next',
  'coverage',
  'artifacts',
  'gen',
  'cache',
  'tmp',
  '.data',
  'test-results',
  '.git',
]);
const issues = [];
const retiredRoute =
  /(?:^|["'`=\s]|https?:\/\/[^\s/]+)\/youtube(?:\/(?:admin|api|register)\b|\/?["'`\s])/m;
async function visit(dir, isServer) {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    if (/^\.env(?:\.|$)/.test(file.name)) continue;
    const full = path.join(dir, file.name);
    if (file.isDirectory()) {
      if (!generated.has(file.name)) await visit(full, isServer);
      continue;
    }
    if (isServer && /\.go$|^go\.(?:mod|sum)$|\.sqlite\d*(?:-(?:wal|shm))?$/.test(file.name))
      issues.push(full);
    const code = /\.[cm]?[jt]sx?$/.test(file.name);
    if (!code && !/\.(?:rs|conf|ya?ml)$/.test(file.name)) continue;
    const source = await readFile(full, 'utf8');
    if (isServer && code) issues.push(...matrixBoundaryIssues(path.relative(server, full), source));
    // Regression tests intentionally send requests to removed URLs and assert 404.
    const tests = isServer && path.relative(server, full).split(path.sep)[0] === 'tests';
    if (!tests && retiredRoute.test(source)) issues.push(full);
    if (isServer && /from ['"]node:sqlite['"]|require\(['"]node:sqlite['"]\)/.test(source))
      issues.push(full);
    if (!isServer && /(?:from\s*|import\()['"]@videobuddy\/platform-ui(?:\/|['"])/.test(source))
      issues.push(full);
  }
}
await visit(server, true);
// Server-only archives are self-contained. In the monorepo, verify both ends.
if ((await readdir(path.dirname(server))).includes('desktop')) await visit(desktop, false);
if (issues.length)
  throw new Error('Repository boundary violations: ' + [...new Set(issues)].join(', '));
