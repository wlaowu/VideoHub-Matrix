import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('matrix-access.postgres.mjs', import.meta.url));
const container = 'a'.repeat(64);

// Run the documented entry point with no access to a real Docker executable.
function exercise(t, interrupt) {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-docker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh
[ -d "$DOCKER_CONFIG" ] || exit 3
printf '%s|%s|%s|%s|%s|%s\\n' "$*" "$DOCKER_HOST" "$DOCKER_CONTEXT" "$DOCKER_TLS_VERIFY" "$DOCKER_CONFIG" "$DATABASE_URL" >> calls
case " $* " in
  *' run '*) echo ${container} ;;
  *' port '*) echo '${interrupt ? '127.0.0.1:54321' : 'unexpected-address'}' ;;
  *' exec '*) kill -TERM "$PPID"; exit 1 ;;
  *' stop '*) exit 0 ;;
  *) exit 2 ;;
esac
`,
    { mode: 0o700 },
  );
  const result = spawnSync(process.execPath, [entry, '--browser'], {
    cwd: dir,
    env: {
      PATH: dir,
      TMPDIR: dir,
      DOCKER_HOST: 'tcp://example.invalid:2376',
      DOCKER_CONTEXT: 'nonlocal',
      DOCKER_TLS_VERIFY: '1',
      DOCKER_CONFIG: '/unrelated/docker',
      DATABASE_URL: 'unrelated-db',
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, interrupt ? 143 : 1);
  const calls = readFileSync(join(dir, 'calls'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split('|'));
  const config = calls[0][4];
  assert.ok(config.startsWith(join(dir, 'matrix-docker-config-')));
  assert.ok(calls.every((call) => call[4] === config));
  assert.equal(existsSync(config), false);
  return calls;
}

test('direct database verification ignores external Docker settings and cleans up on port failure', (t) => {
  const calls = exercise(t, false);
  assert.equal(calls.length, 3);
  for (const [args, host, context, tls, config, db] of calls) {
    assert.match(args, /^--host unix:\/\/\/var\/run\/docker\.sock /);
    assert.deepEqual([host, context, tls, db], ['', '', '', '']);
    assert.notEqual(config, '/unrelated/docker');
  }
  assert.match(calls[0][0], / run .*--pull=never .*127\.0\.0\.1::5432 /);
  assert.ok(calls[1][0].includes(' port ' + container + ' '));
  assert.ok(calls[2][0].endsWith(' stop -t 1 ' + container));
});

test('interrupted readiness check stops only the container just created', (t) => {
  const calls = exercise(t, true);
  assert.equal(calls.filter(([args]) => /\bexec\b/.test(args)).length, 1);
  const stopped = calls.filter(([args]) => /\bstop\b/.test(args));
  assert.equal(stopped.length, 1);
  assert.ok(stopped[0][0].endsWith('stop -t 1 ' + container));
});
