/**
 * Q09 / MOD-002 isolated channel ownership probe. Run from repository root.
 * Disposable local Docker PostgreSQL only. No existing DB or API credentials.
 * Reads source with ts-node; no changes to applications, tracked files or dist.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

// Copy this directory to artifacts/<new-run>/channels and start from the repository root.
// Both source runs produced the same output, archived once in run.log.txt.
const probeDir = dirname(fileURLToPath(import.meta.url));
assert.ok(
  dirname(dirname(probeDir)) === resolve('artifacts'),
  'Copy to artifacts/<new-run>/channels first. Run the copy from the repository root.',
);
process.umask(0o077);
const server = resolve('server');
const req = createRequire(join(server, 'package.json'));
const work = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.isolation-'));
const { PATH } = process.env;
for (const k of Object.keys(process.env)) delete process.env[k];
Object.assign(process.env, { PATH, HOME: work, TMPDIR: work, TZ: 'UTC', CHECKPOINT_DISABLE: '1' });
const secret = () => randomBytes(24).toString('hex');
const pass = secret();
const endpoint = '127.0.0.1:56917';
const image = 'postgres:16-alpine';
const dbName = 'q09_channel';
let container;
let app;
let stage = 'docker';
function docker(...args) {
  return execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: 30000,
    env: { PATH, DOCKER_CONFIG: work, ...(args[0] === 'run' ? { POSTGRES_PASSWORD: pass } : {}) },
  }).trim();
}
function cleanup() {
  if (container) {
    const id = container;
    docker('stop', '-t', '1', id);
    container = undefined;
    console.log('CLEANUP disposable PostgreSQL stopped (--rm, tmpfs)');
  }
  rmSync(work, { recursive: true, force: true });
}
process.once('SIGINT', () => process.exit(130));
process.once('SIGTERM', () => process.exit(143));
process.once('exit', cleanup);
const src = join(server, 'libraries/nestjs-libraries/src');
const schema = join(src, 'database/prisma/schema.prisma');
async function setup() {
  const id = docker(
    'run',
    '--pull=never',
    '--rm',
    '-d',
    '--tmpfs',
    '/var/lib/postgresql/data',
    '-p',
    endpoint + ':5432',
    '-e',
    'POSTGRES_PASSWORD',
    '-e',
    'POSTGRES_DB=' + dbName,
    image,
  );
  assert.match(id, /^[a-f0-9]{64}$/);
  container = id;
  assert.equal(docker('port', container, '5432/tcp'), endpoint);
  for (let i = 0; ; i++) {
    try {
      docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', dbName);
      break;
    } catch (err) {
      if (i >= 80) throw err;
      await wait(200);
    }
  }
  stage = 'schema';
  Object.assign(process.env, {
    DATABASE_URL: 'postgresql://postgres:' + pass + '@' + endpoint + '/' + dbName,
    JWT_SECRET: secret(),
  });
  const isolated = join(work, 'schema.prisma');
  copyFileSync(schema, isolated);
  execFileSync(
    process.execPath,
    [
      join(server, 'node_modules/prisma/build/index.js'),
      'db',
      'push',
      '--skip-generate',
      '--schema',
      isolated,
    ],
    {
      cwd: work,
      timeout: 60000,
      stdio: 'pipe',
      env: {
        PATH,
        HOME: work,
        TMPDIR: work,
        DATABASE_URL: process.env.DATABASE_URL,
        CHECKPOINT_DISABLE: '1',
      },
    },
  );
  stage = 'load-current-source';
  req('reflect-metadata');
  const conf = req('./tsconfig.base.json').compilerOptions;
  req('ts-node').register({
    project: join(server, 'tsconfig.json'),
    transpileOnly: true,
    compilerOptions: { module: 'commonjs', incremental: false, sourceMap: false },
  });
  req('tsconfig-paths').register({ baseUrl: server, paths: conf.paths });
  const { Test } = req('@nestjs/testing');
  const { MatrixSessionModule, MatrixSessions, hashNewPassword } = req(
    join(src, 'matrix/session/index.ts'),
  );
  const { MatrixChannelsModule, MatrixChannels } = req(join(src, 'matrix/channels/index.ts'));
  const { PrismaService } = req(join(src, 'database/prisma/prisma.service.ts'));
  app = await Test.createTestingModule({
    imports: [MatrixChannelsModule, MatrixSessionModule],
  }).compile();
  await app.init();
  const db = app.get(PrismaService);
  const [{ name, version }] =
    await db.$queryRaw`SELECT current_database() AS name, current_setting('server_version') AS version`;
  assert.equal(name, dbName);
  console.log(
    'Node',
    process.version,
    'PostgreSQL',
    version,
    'Prisma',
    req('@prisma/client').Prisma.prismaVersion.client,
    endpoint,
  );
  for (const path of [
    'matrix/channels/index.ts',
    'matrix/session/index.ts',
    'database/prisma/schema.prisma',
  ]) {
    console.log(
      path,
      'SHA256',
      createHash('sha256')
        .update(readFileSync(join(src, path)))
        .digest('hex'),
    );
  }
  return {
    db,
    channels: app.get(MatrixChannels),
    sessions: app.get(MatrixSessions),
    hashNewPassword,
  };
}
async function audit({ db, channels, sessions, hashNewPassword }) {
  stage = 'seed';
  const org = await db.organization.create({ data: { name: 'A' } });
  const outside = await db.organization.create({ data: { name: 'B' } });
  const password = secret();
  const hash = await hashNewPassword(password);
  // All contacts, tokens and channel identity are synthetic, only in this database.
  const labels = [
    'admin',
    'admin2',
    'super',
    'former',
    'next',
    'unrelated',
    'remoteAdmin',
    'remoteUser',
  ];
  const actors = {};
  const names = {};
  for (const label of labels) {
    const role = label === 'super' ? 'SUPERADMIN' : /admin/i.test(label) ? 'ADMIN' : 'USER';
    const organizationId = label.startsWith('remote') ? outside.id : org.id;
    const email = label.toLowerCase() + '@example.test';
    await db.user.create({
      data: {
        email,
        password: hash,
        activated: true,
        providerName: 'LOCAL',
        timezone: 0,
        organizations: { create: { role, organizationId, matrixOperator: role === 'USER' } },
      },
    });
    const login = await sessions.login(email, password);
    assert.ok(login);
    const actor = await sessions.resolve(login.token);
    assert.ok(actor);
    assert.equal(actor.orgId, organizationId);
    names[actor.memberId] = label;
    actors[label] = actor;
  }
  const member = (who) => actors[who].memberId;
  const internalId = 'q09-mock';
  const binding = (suffix) => ({
    internalId,
    name: 'Synthetic',
    scopesVerified: true,
    encryptedToken: 'mock-token-' + suffix,
    encryptedRefreshToken: 'mock-refresh-' + suffix,
    expiresAt: new Date(Date.now() + 3600000),
  });
  const admin = actors.admin;
  const previous = actors.former;
  const next = actors.next;
  const first = await channels.beginGrant(previous);
  const current = await channels.confirmGrant(previous, first.id, internalId, binding('first'));
  const channelId = current.id;
  const staff = ['admin', 'admin2', 'super'];
  async function snapshot() {
    const channel = await db.integration.findUniqueOrThrow({
      where: { id: channelId },
      select: {
        matrixRevision: true,
        matrixOwnerId: true,
        matrixGrant: true,
        token: true,
        refreshToken: true,
        tokenExpiration: true,
      },
    });
    const events = await db.matrixChannelTransfer.findMany({ orderBy: { revision: 'asc' } });
    const users = await db.userOrganization.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, accessRevision: true },
    });
    const grants = await db.matrixGrantRequest.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, confirmedId: true },
    });
    assert.equal(users.length, labels.length);
    return {
      channel,
      events,
      grants,
      versions: Object.fromEntries(users.map((u) => [names[u.id], u.accessRevision])),
    };
  }
  const checkDelta = (before, after, changed) => {
    const delta = Object.fromEntries(
      labels.map((k) => [k, after.versions[k] - before.versions[k]]),
    );
    assert.deepEqual(
      delta,
      Object.fromEntries(labels.map((k) => [k, changed.includes(k) ? 1 : 0])),
    );
    return labels.map((k) => delta[k]).join(',');
  };
  console.log('VERSION ORDER', labels.join(','));
  const starting = await snapshot();
  assert.equal(starting.channel.matrixGrant, 'VERIFIED');
  assert.equal(starting.channel.matrixOwnerId, previous.memberId);
  console.log(
    'PASS initial confirmGrant',
    checkDelta({ versions: Object.fromEntries(labels.map((k) => [k, 0])) }, starting, [
      ...staff,
      'former',
    ]),
  );

  // At COMMIT, PostgreSQL checks every version and channel flag in the transaction.
  // A sequence records execution of the intended branch even after rollback.
  stage = 'deferred-trigger';
  await db.$executeRaw`CREATE SEQUENCE q09_witness`;
  await db.$executeRaw`CREATE TABLE q09_expected (payload jsonb NOT NULL)`;
  await db.$executeRaw`
    CREATE FUNCTION q09_after_invalidate() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE spec jsonb;
    BEGIN
      SELECT payload INTO STRICT spec FROM q09_expected;
      IF NOT EXISTS (
        SELECT 1 FROM "Integration" i WHERE i.id=spec->>'channelId'
          AND i."matrixOwnerId"=spec->>'owner' AND i."matrixGrant"::text=spec->>'grant'
          AND i."matrixRevision"=(spec->>'revision')::int
      ) OR (SELECT jsonb_object_agg(u.id,u."accessRevision") FROM "UserOrganization" u)
             IS DISTINCT FROM spec->'versions'
        OR (SELECT count(*) FROM "MatrixChannelTransfer") <> (spec->>'events')::int THEN
        RAISE EXCEPTION 'Q09_WRONG_TARGET';
      END IF;
      IF spec->>'kind'='transfer' AND NOT EXISTS (
        SELECT 1 FROM "MatrixChannelTransfer" t WHERE t."channelId"=spec->>'channelId'
          AND t."actorId"=spec->>'actor' AND t."nextId"=spec->>'owner'
          AND t."previousId"=spec->>'former' AND t.revision=(spec->>'revision')::int
      ) THEN RAISE EXCEPTION 'Q09_WRONG_EVENT'; END IF;
      IF spec->>'kind'='confirmGrant' AND NOT EXISTS (
        SELECT 1 FROM "MatrixGrantRequest" g WHERE g.id=spec->>'grantId' AND g."confirmedId"=spec->>'internalId'
      ) THEN RAISE EXCEPTION 'Q09_GRANT_NOT_CONFIRMED'; END IF;
      PERFORM nextval('q09_witness');
      RAISE EXCEPTION 'Q09_AFTER_INVALIDATE';
    END $$`;
  let witnessed = 0;
  async function failAtCommit(kind, run, changed, owner, grant, grantId = null) {
    stage = kind + '-inject';
    const before = await snapshot();
    const spec = {
      channelId,
      kind,
      grantId,
      internalId,
      owner: member(owner),
      actor: admin.memberId,
      former: before.channel.matrixOwnerId,
      grant,
      revision: before.channel.matrixRevision + 1,
      events: before.events.length + (kind === 'transfer' ? 1 : 0),
      versions: Object.fromEntries(
        labels.map((k) => [member(k), before.versions[k] + (changed.includes(k) ? 1 : 0)]),
      ),
    };
    await db.$executeRaw`DELETE FROM q09_expected`;
    await db.$executeRaw`INSERT INTO q09_expected(payload) VALUES (${JSON.stringify(spec)}::jsonb)`;
    await db.$executeRaw`
      CREATE CONSTRAINT TRIGGER q09_fault AFTER UPDATE ON "UserOrganization"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
      WHEN (OLD."accessRevision" IS DISTINCT FROM NEW."accessRevision")
      EXECUTE FUNCTION q09_after_invalidate()`;
    try {
      await assert.rejects(run());
      const [w] = await db.$queryRaw`SELECT is_called, last_value FROM q09_witness`;
      assert.equal(w.is_called, true);
      assert.equal(w.last_value, BigInt(++witnessed));
      assert.deepEqual(await snapshot(), before);
      console.log(
        'PASS deferred failure',
        kind,
        'witness',
        witnessed,
        'rollback channel, transfers, grant confirmations and 8 revisions',
      );
    } finally {
      await db.$executeRaw`DROP TRIGGER q09_fault ON "UserOrganization"`;
    }
  }
  const oldGrant = await channels.beginGrant(previous, channelId);
  const input = { channelId, memberId: next.memberId, revision: current.matrixRevision };
  const transfer = () => channels.transfer(admin, input);
  const affected = [...staff, 'former', 'next'];
  await failAtCommit('transfer', transfer, affected, 'next', 'UNKNOWN');
  stage = 'transfer-normal';
  const before = await snapshot();
  const transferred = await transfer();
  const after = await snapshot();
  assert.equal(after.events.length, 1);
  const ev = after.events[0];
  assert.equal(ev.actorId, admin.memberId);
  assert.equal(ev.previousId, previous.memberId);
  assert.equal(ev.nextId, next.memberId);
  assert.equal(ev.organizationId, org.id);
  assert.equal(ev.channelId, channelId);
  assert.equal(ev.revision, before.channel.matrixRevision + 1);
  assert.deepEqual(after.channel, {
    ...before.channel,
    matrixOwnerId: next.memberId,
    matrixRevision: ev.revision,
    matrixGrant: 'UNKNOWN',
  });
  assert.deepEqual(after.grants, before.grants);
  console.log(
    'PASS transfer old -> new, actor recorded, versions',
    checkDelta(before, after, affected),
  );
  stage = 'stale-and-cross-org';
  await assert.rejects(transfer(), { status: 409 });
  await assert.rejects(channels.confirmGrant(previous, oldGrant.id, internalId, binding('old')), {
    status: 409,
  });
  await assert.rejects(
    channels.transfer(admin, {
      ...input,
      revision: transferred.matrixRevision,
      memberId: member('remoteUser'),
    }),
    { status: 403 },
  );
  assert.deepEqual(await snapshot(), after);
  console.log(
    'PASS stale transfer 409, stale former grant callback 409, cross-org target 403, no mutation',
  );
  const fresh = await channels.beginGrant(next, channelId);
  const renewed = binding('renewed');
  const reauth = () => channels.confirmGrant(next, fresh.id, internalId, renewed);
  const ownerAndStaff = [...staff, 'next'];
  await failAtCommit('confirmGrant', reauth, ownerAndStaff, 'next', 'VERIFIED', fresh.id);
  stage = 'reauth-normal';
  const b1 = await snapshot();
  const ok = await reauth();
  const a1 = await snapshot();
  assert.equal(ok.matrixRevision, transferred.matrixRevision + 1);
  assert.equal(a1.channel.matrixGrant, 'VERIFIED');
  assert.equal(a1.channel.token, renewed.encryptedToken);
  assert.equal(a1.channel.refreshToken, renewed.encryptedRefreshToken);
  assert.equal(a1.grants.find((g) => g.id === fresh.id).confirmedId, internalId);
  await reauth();
  assert.deepEqual(await snapshot(), a1);
  console.log('PASS reauthorize and repeat, versions', checkDelta(b1, a1, ownerAndStaff));
  const recheck = () =>
    channels.recheck(next, channelId, ok.matrixRevision, { internalId, status: 'INVALID' });
  await failAtCommit('recheck', recheck, ownerAndStaff, 'next', 'INVALID');
  stage = 'recheck-normal';
  assert.equal(await recheck(), false);
  const a2 = await snapshot();
  assert.equal(a2.channel.matrixGrant, 'INVALID');
  assert.equal(a2.channel.matrixRevision, ok.matrixRevision + 1);
  assert.equal(
    await channels.recheck(next, channelId, a2.channel.matrixRevision, {
      internalId,
      status: 'INVALID',
    }),
    false,
  );
  assert.deepEqual(await snapshot(), a2);
  console.log(
    'PASS recheck status change and unchanged, versions',
    checkDelta(a1, a2, ownerAndStaff),
  );
  stage = 'race';
  const race = await Promise.allSettled(
    [admin, actors.admin2].map((actor) =>
      channels.transfer(actor, {
        channelId,
        memberId: previous.memberId,
        revision: a2.channel.matrixRevision,
      }),
    ),
  );
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(race.find((x) => x.status === 'rejected').reason.status, 409);
  const last = await snapshot();
  assert.equal(last.events.length, a2.events.length + 1);
  assert.equal(
    last.events.at(-1).actorId,
    [admin, actors.admin2][race.findIndex((r) => r.status === 'fulfilled')].memberId,
  );
  assert.equal(last.channel.matrixOwnerId, previous.memberId);
  assert.equal(last.channel.matrixRevision, a2.channel.matrixRevision + 1);
  assert.equal(last.channel.matrixGrant, 'INVALID');
  console.log(
    'PASS concurrent transfer 1 commit 1 conflict 409, versions',
    checkDelta(a2, last, affected),
  );
}
try {
  await audit(await setup());
  console.log('PASS Q09 MOD-002 channel side, no real supplier, no persistent database');
} catch (e) {
  const position = String(e.stack || '')
    .split('\n')
    .find((line) => line.includes('channels.mjs:'))
    ?.match(/channels\.mjs:\d+:\d+/)?.[0];
  console.error('FAIL', stage, e.name, e.code || '', e.status || '', position || '');
  process.exitCode = 1;
} finally {
  if (app) await app.close();
}
