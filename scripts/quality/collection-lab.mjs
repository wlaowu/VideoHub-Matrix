// Linux integration only. Each listener represents one trusted test connection.
// No client-controlled identity is accepted by the production application.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  api,
  database,
  domain,
  prisma,
  schema,
  wire,
} from '../../server/scripts/matrix-collection.fixture.mjs';

const exe = fileURLToPath(
  new URL('../../desktop/target/debug/videohub-matrix-daemon', import.meta.url),
);
const base = wire.basePath;
export const assigned = wire.assigned.authorize.request;
export const discover = wire.discovery.authorize.request;
export const creator = wire.creators.lookup.request.creators[0];
export const claim = wire.creators.claim.request;
export const sample = { ...creator, source: 'SEARCH' };
const key = randomUUID();
// SIGINT/SIGTERM also run the fixture's isolated container cleanup.
const workers = new Set();
process.once('exit', () => {
  for (const child of workers) child.kill('SIGKILL');
});
export const respond = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
  res.end(JSON.stringify(body));
};

export async function lab(profile) {
  assert.equal(process.platform, 'linux');
  assert(existsSync(exe), 'Build the debug daemon before starting A4');
  const data = await database(profile);
  prisma('db', 'push', '--skip-generate', '--schema', schema);
  const { app, db, call, devices } = await api();
  const billing = app.get(domain('collection').SourceBilling);
  async function scenario(name, run) {
    const root = profile ?? mkdtempSync(join(tmpdir(), 'vh4-'));
    const previous = profile && (await db.organization.findFirst({ where: { name } }));
    const org = previous || (await db.organization.create({ data: { name } }));
    const id = org.id;
    const account = await db.matrixSourceAccount.upsert({
      where: { id },
      update: {},
      create: {
        id,
        keyVersion: 'k1',
        upper: 2000n,
        price: 1800n,
        balance: 20000000n,
        accountRate: 1000,
        endpointRate: 500,
        policies: { create: { organizationId: id, version: 'p1', batchId: 'batch-1' } },
      },
    });
    const stations = [],
      listeners = [],
      packets = [],
      history = [],
      errors = [];
    const attempts = () =>
      db.matrixSourceAttempt.findMany({ where: { accountId: id }, orderBy: { number: 'asc' } });
    const policy = (data) => db.matrixSourceAccount.update({ where: { id }, data });
    async function until(predicate, label) {
      const deadline = performance.now() + 12000;
      do {
        if (errors.length) throw errors[0];
        const result = await predicate();
        if (result) return result;
        await sleep(25);
      } while (performance.now() < deadline);
      throw Error(
        name +
          ' timeout: ' +
          label +
          ' ' +
          JSON.stringify(
            history
              .slice(-6)
              .map((h) => [
                h.route,
                h.status,
                h.value?.code ?? h.value?.decision ?? h.value?.result,
              ]),
          ),
      );
    }
    async function listen(handler) {
      const server = createServer(async (req, res) => {
        if (req.headers.origin || req.headers['sec-fetch-site']) return respond(res, 403, {});
        try {
          assert.equal(req.socket.remoteAddress, '127.0.0.1');
          let input = '';
          for await (const chunk of req) input += chunk;
          await handler(req, res, input ? JSON.parse(input) : undefined);
        } catch (e) {
          errors.push(e);
          res.destroy();
        }
      });
      listeners.push(server);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return '127.0.0.1:' + server.address().port;
    }
    async function station(identityRef, organizationId = id) {
      const proof = { organizationId, identityRef };
      const dir = join(root, identityRef);
      let worker;
      const s = { proof, dir, trace: [], packets: [], overrides: {}, actor: { ...proof } };
      stations.push(s);
      s.matrix = await listen(async (req, res, body) => {
        assert(req.url.startsWith(base));
        const route = req.url.slice(base.length);
        const register = route === 'workstations/register';
        const actor = register ? proof : { ...s.actor, sessionId: req.headers['x-lab-session'] };
        assert.equal(req.method, body ? 'POST' : 'GET');
        const record = { route, body, identityRef };
        history.push(record);
        s.trace.push(record);
        if (await s.before?.(record, res)) return;
        const reply = await call(actor, route, body, 0);
        Object.assign(record, reply);
        if (register && reply.status === 200) s.actor = { ...proof, ...reply.value };
        if (await s.after?.(record, res)) return;
        respond(res, reply.status, reply.value);
      });
      s.provider = await listen(async (req, res, body) => {
        assert.equal(req.url, '/mock/page');
        assert.equal(req.method, 'POST');
        if (req.headers.authorization !== 'Bearer ' + key)
          throw Error('invalid local provider key');
        assert(body.executionId);
        assert(!packets.some((p) => p.executionId === body.executionId), 'duplicate paid dispatch');
        packets.push(body);
        s.packets.push(body);
        assert(s.serve, 'unexpected provider call');
        await s.serve(body, res);
      });
      s.read = (sql, ...args) => {
        const file = join(dir, 'collection.sqlite3');
        if (!existsSync(file)) return [];
        const cx = new DatabaseSync(file, { readOnly: true, timeout: 1200 });
        try {
          return cx.prepare(sql).all(...args);
        } finally {
          cx.close();
        }
      };
      s.job = (requestId) => s.read('SELECT * FROM jobs WHERE id=?', requestId)[0];
      s.stop = async () => {
        if (!worker) return;
        if (worker.exitCode === null && worker.signalCode === null) {
          const done = once(worker, 'exit');
          worker.kill('SIGKILL');
          await done;
        }
        worker = null;
      };
      s.start = async (config = {}) => {
        assert(!worker);
        const configEnv = {
          ...proof,
          matrix: s.matrix,
          provider: s.provider,
          mockKey: key,
          keyVersion: 'k1',
          ...s.overrides,
          ...config,
        };
        const from = s.trace.length;
        worker = spawn(exe, ['--lab', dir], {
          stdio: 'ignore',
          env: {
            PATH: process.env.PATH,
            HOME: root,
            VIDEOHUB_COLLECTION_LAB: JSON.stringify(configEnv),
          },
        });
        const child = worker;
        workers.add(child);
        child.once('exit', () => workers.delete(child));
        worker.on('error', (e) => errors.push(e));
        await until(() => {
          if (worker.exitCode !== null) throw Error(name + ' daemon exited ' + worker.exitCode);
          return s.trace.slice(from).some((h) => h.route === 'workstations/register' && h.status);
        }, 'register ' + identityRef);
      };
      s.register = async () => {
        s.actor = { ...proof, ...(await call(proof, 'workstations/register', { version: 1 })) };
        return s.actor;
      };
      s.own = async (key = creator) => {
        if (!s.actor.workstationId) await s.register();
        const { assignment } = await call(s.actor, 'creators/claim', { ...claim, ...key });
        assert(assignment?.assignmentId);
        return assignment;
      };
      return s;
    }
    try {
      await run({
        app,
        db,
        call,
        devices,
        billing,
        data,
        id,
        account,
        station,
        attempts,
        policy,
        until,
        packets,
        history,
      });
      if (profile) return;
      for (const s of stations) await s.stop();
      if (errors.length) throw errors[0];
      const rows = await attempts();
      for (const packet of packets)
        assert(rows.some((row) => row.executionId === packet.executionId));
      // Only synthetic order/execution identifiers and amounts, no session headers or media.
      console.log(
        JSON.stringify(
          {
            name,
            packets: packets.length,
            attempts: rows.map((r) => [
              r.requestId,
              r.orderId,
              r.executionId,
              r.reserved,
              r.estimate,
              r.actual,
              r.occupied,
              r.state,
            ]),
            local: stations.map((s) => [
              s.proof.identityRef,
              s.read(
                'SELECT id,position,evidence,page IS NOT NULL AS confirmed FROM jobs ORDER BY rowid',
              ),
            ]),
            pass: true,
          },
          (_, v) => (typeof v === 'bigint' ? String(v) : v),
        ),
      );
    } finally {
      for (const s of stations) await s.stop();
      for (const server of listeners) {
        server.closeAllConnections();
        server.close();
      }
      if (!profile) rmSync(root, { recursive: true, force: true });
    }
  }
  return { scenario, close: () => app.close() };
}
