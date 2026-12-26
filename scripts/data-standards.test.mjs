import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const { getApiConfig, getMatrixConfig } = createRequire(import.meta.url)(
  '../server/libraries/nestjs-libraries/src/matrix/config.ts',
);
const root = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const json = (name) => JSON.parse(read(name));

test('Postiz tool versions match the workspace, lockfile and installed tools', () => {
  const server = json('server/package.json');
  const tools = json('scripts/postiz-tools/package.json');
  const lock = json('scripts/postiz-tools/package-lock.json').packages;
  const pnpm = tools.dependencies.pnpm;
  const node = tools.optionalDependencies['node-linux-x64'];
  assert.equal(server.packageManager, 'pnpm@' + pnpm);
  assert.equal(server.engines.node, node);
  assert.equal(lock[''].dependencies.pnpm, pnpm);
  assert.equal(lock[''].optionalDependencies['node-linux-x64'], node);
  assert.equal(lock['node_modules/pnpm'].version, pnpm);
  assert.equal(lock['node_modules/node-linux-x64'].version, node);
  assert.equal(json('scripts/postiz-tools/node_modules/pnpm/package.json').version, pnpm);
  assert.equal(process.versions.node, node);
});

test('Matrix development template starts incomplete and accepts isolated overrides', () => {
  const template = parseEnv(read('server/matrix.env.example'));
  for (const key of ['DATABASE_URL', 'JWT_SECRET']) {
    assert.ok(template[key] === '', key + ' must be blank in the template');
  }
  assert.ok(!template.TEMPORAL_API_KEY, 'Do not include a Temporal key in the template');
  assert.throws(() => getApiConfig(template), /DATABASE_URL/);
  const db = { ...template, DATABASE_URL: 'postgresql://127.0.0.1:1/matrix_check' };
  assert.throws(() => getApiConfig(db), /JWT_SECRET/);
  const api = getApiConfig({ ...db, JWT_SECRET: 'test-only' });
  assert.equal(api.origin, template.FRONTEND_URL);
  assert.equal(api.port, Number(template.PORT));
  assert.equal(getMatrixConfig(template).orchestratorPort, Number(template.ORCHESTRATOR_PORT));
});

// The CLI discovers .env relative to the workspace and schema. Isolate both and
// pass only a dummy URL. Never run migrations, generation or a package download.
function validate(t, schema) {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-prisma-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'package.json'), '{}');
  writeFileSync(join(cwd, 'schema.prisma'), schema);
  const prisma = 'server/node_modules/prisma/';
  const cli = new URL(prisma + json(prisma + 'package.json').bin.prisma, root);
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(cli), 'validate', '--schema', 'schema.prisma'],
    {
      cwd,
      env: {
        DATABASE_URL: 'postgresql://127.0.0.1:1/matrix_check',
        CHECKPOINT_DISABLE: '1',
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
      },
      encoding: 'utf8',
      timeout: 30000,
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    // Prisma diagnostics can echo URL literals and adjacent schema lines.
    const code = result.stderr.match(/\bP\d{4}\b/)?.[0] ?? 'CLI failure';
    const line = result.stderr.match(/schema\.prisma:(\d+)/)?.[1];
    throw new Error(`Prisma validate: ${code} at schema.prisma${line ? ':' + line : ''}`);
  }
}

test('validate the actual Prisma schema without a live database', (t) => {
  const schema = read('server/libraries/nestjs-libraries/src/database/prisma/schema.prisma');
  validate(t, schema);
});

test('an unresolved field type fails Prisma validation without echoing schema contents', (t) => {
  const invalid = 'model Example {\n  id Int @id\n  value MissingType\n}\n';
  assert.throws(
    () => validate(t, invalid),
    /^Error: Prisma validate: P1012 at schema\.prisma(:\d+)?$/,
  );
});
