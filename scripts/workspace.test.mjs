import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const privateRoots = ['.agents', '.aws', '.codex'];
const localPaths = [
  ...privateRoots.map((dir) => dir + '/local/sample'),
  'node_modules/.cache/prettier',
  '.data/workstation.db',
  'tmp/preview.mp4',
  'coverage/index.html',
  'test-results/video/trace.zip',
  'playwright-report/index.html',
  'scripts/postiz-tools/node_modules/pnpm',
  'scripts/architecture/__pycache__/slides.cpython-311.pyc',
  'scripts/architecture/slides.pyc',
  'desktop/apps/web/tsconfig.tsbuildinfo',
  'desktop/target/debug',
  'desktop/dist/assets',
  'desktop/tools/cache/download',
  'desktop/tmp/sample',
  'desktop/artifacts/run/test',
  'desktop/test-results/video/trace.zip',
  'desktop/playwright-report/index.html',
  'desktop/crates/desktop-shell/gen/schemas',
  'server/.data/postgres',
  'server/docker-data/redis',
  'server/uploads/video.mp4',
  'server/tmp/test',
  'server/.nx/cache/task',
  'server/.nx/workspace-data/index',
  'server/artifacts/output',
  'server/playwright-report/index.html',
  'server/test-results/video/trace.zip',
  'server/apps/frontend/.next/cache',
  'server/apps/frontend/next-env.d.ts',
  'server/apps/frontend/out/index.html',
  'server/apps/frontend/build/index.html',
  'server/apps/backend/dist/apps',
  'artifacts/PM-example/log',
  'workers/.wrangler/state',
];
const maintained = [
  'AGENTS.md',
  'docs/examples/.agents/skills/example/SKILL.md',
  '.github/workflows/desktop-qa.yml',
  '.vscode/settings.json',
  '.env.example',
  'agent/src/index.ts',
  'workers/src/index.ts',
  'workers/.dev.vars.example',
  'server/.env.example',
  'server/matrix.env.example',
  'docs/examples/matrix.env',
  'desktop/Cargo.lock',
  'desktop/package-lock.json',
  'desktop/apps/web/src/target/index.ts',
  'desktop/apps/web/src/artifacts/index.ts',
  'desktop/apps/web/src/test-results/index.ts',
  'desktop/apps/web/src/playwright-report/index.ts',
  'server/pnpm-lock.yaml',
  'scripts/postiz-tools/package-lock.json',
  'scripts/architecture/slides.py',
  'docs/03-架构演示/源图/VideoHub-Matrix-3.0.drawio',
  'server/apps/frontend/src/app/(app)/api/uploads/[[...path]]/route.ts',
  'server/apps/frontend/src/target/page.ts',
  'server/apps/backend/src/artifacts/index.ts',
  'server/apps/backend/src/test-results/index.ts',
  'server/var/docker/nginx.conf',
  'server/reports/junit.xml',
  'server/src/db/migrations/history.sql',
  'docs/项目交接.md',
];

test('private workspace directories contain no Git index entries', () => {
  // Ignore rules alone cannot protect a file that was already added.
  const entries = execFileSync('git', ['ls-files', '--cached', '-z', '--', ...privateRoots], {
    cwd: root,
  });
  assert.equal(entries.length, 0, 'Git 索引包含仓根的本机工具或凭据文件');
});

test('Git index excludes local environment files and signing keys even after a forced add', () => {
  // Ask Git for paths only. Never open a credential or print its contents.
  const protectedPaths = [
    ':(glob,icase)**/.env',
    ':(glob,icase)**/.env.*',
    ':(glob,icase)**/.dev.vars',
    ':(glob,icase)**/.dev.vars.*',
    ':(glob,icase)server/matrix.env',
    ':(glob,icase)server/matrix.env.*',
    ':(icase)desktop/publisher-config.json',
    ':(icase)desktop/local-ai-settings.json',
    ':(glob,icase)**/*.pem',
    ':(glob,icase)**/*.key',
    ':(glob,icase)**/*.p12',
    ':(glob,icase)**/*.pfx',
    ':(exclude,glob)**/.env.example',
    ':(exclude,glob)**/.dev.vars.example',
    ':(exclude)server/matrix.env.example',
  ];
  const entries = execFileSync('git', ['ls-files', '--cached', '-z', '--', ...protectedPaths], {
    cwd: root,
  });
  assert.equal(entries.length, 0, 'Git 索引包含本机环境配置或签名凭据');
});

test('Git separates local state and credentials from source files and templates', () => {
  const local = [
    ...localPaths,
    '.env',
    '.env.local',
    'agent/.env.production',
    '.dev.vars',
    'workers/.dev.vars.test',
    '.wrangler/state/data',
    'server/.env',
    'server/matrix.env',
    'server/matrix.env.local',
    'desktop/publisher-config.json',
    'desktop/local-ai-settings.json',
    'private.key',
    'private.pem',
    'signing.p12',
    'signing.pfx',
  ];
  const output = execFileSync('git', ['check-ignore', '--no-index', '--stdin', '-z'], {
    cwd: root,
    input: [...local, ...maintained, ''].join('\0'),
    encoding: 'utf8',
  });
  assert.deepEqual(new Set(output.split('\0').filter(Boolean)), new Set(local));
});

test('workspace filters exclude generated trees and preserve project paths', () => {
  const settings = JSON.parse(readFileSync(new URL('.vscode/settings.json', root), 'utf8'));
  for (const section of ['files.exclude', 'search.exclude', 'files.watcherExclude']) {
    // VS Code search inherits Explorer exclusions. Match each directory on the path.
    const rules =
      section === 'search.exclude'
        ? { ...settings['files.exclude'], ...settings[section] }
        : settings[section];
    const patterns = Object.keys(rules).filter((glob) => rules[glob] === true);
    function excluded(file) {
      // Watcher patterns must match changes below the directory as well.
      if (section === 'files.watcherExclude') {
        return patterns.some((glob) => posix.matchesGlob(file, glob));
      }
      for (let name = file; name !== '.'; name = posix.dirname(name)) {
        if (patterns.some((glob) => posix.matchesGlob(name, glob))) return true;
      }
      return false;
    }
    for (const name of localPaths) assert.ok(excluded(name), `${section} missed ${name}`);
    for (const name of maintained) assert.ok(!excluded(name), `${section} hid ${name}`);
  }
});

test('root text uses LF without normalizing desktop, historical or contract bytes', () => {
  const lf = [
    '.gitattributes',
    '.gitignore',
    '.prettierrc.json',
    'AGENTS.md',
    'README.md',
    'package.json',
    '.vscode/settings.json',
    '.github/workflows/desktop-qa.yml',
    'scripts/delegate.mjs',
    'scripts/architecture/slides.py',
    'scripts/architecture/reader.html',
    'scripts/ui/catalog.json',
    'scripts/ui/gallery/Shared.jsx',
    'scripts/ui/gallery/gallery.css',
    'docs/05-技术架构/07-架构图/讲解.json',
  ];
  const frozen = [
    'desktop/AGENTS.md',
    'desktop/contracts/fixtures/test.json',
    'server/src/db/migrations/history.sql',
    'server/contracts/fixtures/test.json',
    'server/apps/frontend/public/magic.svg',
    'docs/03-架构演示/源图/讲解.json',
  ];
  const result = execFileSync('git', ['check-attr', '-z', '--stdin', 'text', 'eol'], {
    cwd: root,
    input: [...lf, ...frozen, ''].join('\0'),
    encoding: 'utf8',
  }).split('\0');
  const attrs = new Map();
  for (let i = 0; i < result.length - 1; i += 3) {
    attrs.set(result[i] + ':' + result[i + 1], result[i + 2]);
  }
  for (const file of lf) {
    assert.equal(attrs.get(file + ':text'), 'set', file);
    assert.equal(attrs.get(file + ':eol'), 'lf', file);
  }
  for (const file of frozen) assert.equal(attrs.get(file + ':text'), 'unset', file);
});

test('the other platform cannot report a successful native check', () => {
  const win = process.platform === 'win32';
  const task = win ? 'check:linux' : 'check:windows';
  assert.throws(
    () =>
      execFileSync(process.execPath, ['scripts/delegate.mjs', task], {
        cwd: root,
        encoding: 'utf8',
        stdio: 'pipe',
        // If the guard regresses, never let check:linux recurse into this test via npm.
        env: { PATH: '' },
      }),
    (error) => {
      assert.equal(error.status, 1);
      assert.match(error.stderr, win ? /Linux x64/ : /Windows 原生/);
      assert.equal(error.stdout, '');
      return true;
    },
  );
});
