import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { memory } from './matrix-station-memory.mjs';

export function lab(t, { MatrixDevices, MatrixPairingService }) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2031-01-05T12:00:00.000Z') });
  const advance = (ms = 2000) => t.mock.timers.tick(ms);
  const orgs = ['test-org-A', 'test-org-B'];
  const store = memory(orgs);
  const devices = new MatrixDevices(store.db),
    pair = new MatrixPairingService(store.db);
  const admin = (orgId) => ({
    orgId,
    id: 'admin-' + orgId,
    memberId: 'member-' + orgId,
    sessionId: 'web-' + orgId,
    role: 'ADMIN',
    exp: Date.now() / 1000 + 86400,
  });
  for (const org of orgs) {
    const a = admin(org);
    store.seed('userOrganization', {
      id: a.memberId,
      userId: a.id,
      organizationId: org,
      role: 'ADMIN',
      matrixSessionId: a.sessionId,
      mustChangePassword: false,
      disabled: false,
      user: { activated: true, deletedAt: null, providerName: 'LOCAL', sessionsValidAfter: null },
    });
  }
  function machine(deviceName = '剪辑站', organizationId = orgs[0]) {
    const keys = generateKeyPairSync('ed25519');
    const publicKey = keys.publicKey.export({ format: 'jwk' }).x;
    function application() {
      const identity = { version: 1, organizationId, publicKey, requestId: randomUUID() };
      const requestId = identity.requestId;
      const apply = () => pair.handle('apply', { ...identity, deviceName });
      const approve = (p) =>
        devices.manage(admin(organizationId), 'approve', { requestId, code: p.code });
      const challenge = (loginId = randomUUID()) =>
        pair.handle('challenge', { ...identity, loginId });
      const complete = ({ loginId, nonce }) => {
        const payload = [
          'VideoHub-Matrix/workstation/v1',
          organizationId,
          requestId,
          publicKey,
          loginId,
          nonce,
        ].join('\n');
        const signature = sign(null, Buffer.from(payload), keys.privateKey).toString('base64url');
        return pair.handle('complete', { ...identity, loginId, nonce, signature });
      };
      const login = async () => complete(await challenge());
      const enroll = async () => {
        await approve(await apply());
        return login();
      };
      return {
        identity,
        apply,
        approve,
        challenge,
        complete,
        login,
        enroll,
        requestId,
        next: application,
      };
    }
    return application();
  }
  const row = (id) => store.one('matrixWorkstation', { id });
  const record = (d) => store.one('matrixPairing', { requestId: d.requestId });
  const action = (name, body, org = orgs[0]) => devices.manage(admin(org), name, body);
  const overview = (org = orgs[0]) => devices.overview(admin(org));
  const bearer = async (login) => ({
    ...(await pair.authenticate('Bearer ' + login.accessToken)),
    provider: 'mock',
  });
  const revoke = async (id) =>
    action('unbind', { workstationId: id, revision: String(row(id).revision) });
  return {
    store,
    advance,
    orgs,
    admin,
    devices,
    pair,
    machine,
    row,
    record,
    action,
    overview,
    bearer,
    revoke,
  };
}
const versionError = (status) => (e) => e?.status === status;
export function profileSuite(domain) {
  test('发现原单补发：工作站别名不能作为博主参数传入回调', async (t) => {
    const L = lab(t, domain);
    const station = L.machine('发现工作站');
    await station.approve(await station.apply());
    const actor = await L.bearer(await station.login());
    const label = await L.devices.withDevice(actor, async (_, name) => name);
    assert.equal(label, '发现工作站');
    await L.devices.withStation(actor, async (tx, ...extra) => {
      assert.ok(tx.matrixWorkstation);
      assert.deepEqual(extra, []);
    });
  });

  test('C1 | duplicate apply/approve, consumed proof and same-login recovery retain identity and fence tokens', async (t) => {
    const L = lab(t, domain),
      d = L.machine();
    const [a, b] = await Promise.all([d.apply(), d.apply()]);
    assert.ok(a.code === b.code && a.expiresAt.getTime() === b.expiresAt.getTime());
    const [first, replay] = await Promise.all([d.approve(a), d.approve(a)]);
    assert.equal(first.workstationId, replay.workstationId);
    const ch = await d.challenge();
    const x = await d.complete(ch);
    L.advance();
    await assert.rejects(d.complete(ch), versionError(409));
    const y = await d.complete(await d.challenge(ch.loginId));
    assert.equal(x.sessionId, y.sessionId);
    assert.equal(x.workstationId, y.workstationId);
    assert.equal(y.expiresAt.getTime(), x.expiresAt.getTime());
    await assert.rejects(L.bearer(x), versionError(401));
    await L.bearer(y);
    assert.equal((await d.approve(a)).workstationId, y.workstationId);
    assert.deepEqual(
      L.store.rows('matrixStationAudit').map((x) => x.action),
      ['approve', 'login', 'recover'],
    );
    assert.equal(L.store.rows('matrixWorkstation').length, 1);
  });
  test('L1 | only approval and first successful proof set application and station times; replay is stable', async (t) => {
    const L = lab(t, domain),
      d = L.machine();
    const createdAt = Date.now();
    const p = await d.apply();
    L.advance();
    const approvedAt = Date.now();
    const { workstationId: id } = await d.approve(p);
    const pre = L.row(id),
      request = L.record(d);
    L.advance();
    await d.approve(p);
    const old = await d.challenge();
    const ch = await d.challenge(old.loginId);
    await assert.rejects(d.complete(old), versionError(409));
    const beforeProof = L.row(id);
    L.advance();
    const boundAt = Date.now();
    const login = await d.complete(ch);
    L.advance();
    await assert.rejects(d.complete(ch), versionError(409));
    const recovered = await d.complete(await d.challenge(ch.loginId));
    assert.equal(login.sessionId, recovered.sessionId);
    L.advance();
    await d.login();
    await d.approve(p);
    const after = L.row(id),
      r = L.record(d);
    assert.deepEqual(
      {
        created: request.createdAt.getTime(),
        approved: request.approvedAt?.getTime(),
        before: pre.firstBoundAt,
        pending: request.boundAt,
        failed: beforeProof.firstBoundAt,
        approvedAgain: r.approvedAt?.getTime(),
        bound: r.boundAt?.getTime(),
        first: after.firstBoundAt?.getTime(),
        last: after.lastBoundAt?.getTime(),
      },
      {
        created: createdAt,
        approved: approvedAt,
        before: null,
        pending: null,
        failed: null,
        approvedAgain: approvedAt,
        bound: boundAt,
        first: boundAt,
        last: boundAt,
      },
    );
  });
  test('C2 | legacy same names never merge identities, grants or organizations', async (t) => {
    const L = lab(t, domain);
    const a = await L.machine().enroll();
    await L.devices.assign(L.orgs[0], { platform: 'douyin', creatorUid: '0001' }, a.workstationId);
    const b = await L.machine().enroll();
    const foreign = await L.machine('剪辑站', L.orgs[1]).enroll();
    assert.equal(new Set([a, b, foreign].map((x) => x.workstationId)).size, 3);
    const list = await L.overview();
    assert.equal(list.stations.length, 2);
    assert.equal(
      list.stations.find((x) => x.workstationId === b.workstationId).assignments.length,
      0,
    );
    assert.equal((await L.overview(L.orgs[1])).stations.length, 1);
    await assert.rejects(
      L.action('disable', { workstationId: foreign.workstationId, revision: '0' }),
      versionError(403),
    );
  });
  test('N1 | identical USER candidates in pending records must be rechecked at approval commit', async (t) => {
    const L = lab(t, domain);
    const a = L.machine('剪辑甲'),
      b = L.machine('剪辑甲');
    const queue = (d) =>
      L.pair.handle('apply', {
        ...d.identity,
        deviceName: '剪辑甲',
        profile: {
          displayName: '剪辑甲',
          displayNameSource: 'USER',
          machineName: null,
          platform: 'windows',
          architecture: 'arm64',
          environment: 'staging',
          clientVersion: '3.0.0',
        },
      });
    const pa = await queue(a),
      pb = await queue(b);
    const answers = await Promise.allSettled([a.approve(pa), b.approve(pb)]);
    const errors = answers.filter((x) => x.status === 'rejected').map((x) => x.reason?.status);
    assert.deepEqual(
      {
        errors,
        stations: L.store.rows('matrixWorkstation').length,
        approvals: L.store.rows('matrixStationAudit').filter((x) => x.action === 'approve').length,
        pending: L.store.rows('matrixPairing').filter((x) => x.state === 'PENDING').length,
      },
      { errors: [409], stations: 1, approvals: 1, pending: 1 },
    );
  });
  test('N2 | legacy deviceName collisions need stable, distinct AUTO labels within the organization', async (t) => {
    const L = lab(t, domain);
    const a = L.machine(),
      b = L.machine();
    const first = await a.enroll();
    await b.enroll();
    const labels = async () =>
      new Map(
        (await L.overview()).stations.map((w) => [w.workstationId, w.displayName ?? w.deviceName]),
      );
    const before = await labels();
    await a.login();
    assert.deepEqual(await labels(), before);
    assert.equal(before.size, 2);
    assert.equal(new Set(before.values()).size, 2, 'both devices still display a single name');
    assert.equal(L.row(first.workstationId).displayNameSource, 'AUTO');
  });
  test('L2 | old bound station of unknown age: rebind updates last, never guesses first from approval/heartbeat', async (t) => {
    const L = lab(t, domain);
    const d = L.machine('历史原机');
    const x = await d.enroll();
    const id = x.workstationId;
    const prevSeen = new Date(Date.now() - 80000);
    L.store.set(
      'matrixWorkstation',
      { id },
      {
        firstBoundAt: null,
        lastBoundAt: null,
        lastSeenAt: prevSeen,
        displayName: '人工旧名',
        displayNameKey: '人工旧名',
        displayNameSource: 'ADMIN',
        profileRevision: 9007199254740993n,
      },
    );
    L.store.set('matrixPairing', { requestId: d.requestId }, { approvedAt: null, boundAt: null });
    await L.revoke(id);
    L.advance();
    const next = d.next();
    const p = await next.apply();
    L.advance();
    const approved = await next.approve(p);
    assert.equal(approved.workstationId, id);
    L.advance();
    const instant = Date.now();
    const rebound = await next.login();
    L.advance();
    await next.login();
    const old = L.record(d),
      row = L.row(id),
      app = L.record(next);
    assert.equal(rebound.workstationId, id);
    assert.equal(old.state, 'UNBOUND');
    assert.equal(old.boundAt, null);
    assert.equal(row.firstBoundAt, null);
    assert.equal(row.displayName, '人工旧名');
    assert.equal(row.profileRevision, 9007199254740993n);
    const view = (await L.overview()).stations[0];
    assert.deepEqual(
      [row.lastBoundAt?.getTime(), app.boundAt?.getTime(), view.firstBoundAt, view.profileRevision],
      [instant, instant, null, '9007199254740993'],
    );
  });
  test('L3 | rebind preserves known first timestamp and replaces last exactly once', async (t) => {
    const L = lab(t, domain);
    const d = L.machine();
    const a = await d.enroll();
    const id = a.workstationId;
    const first = new Date(Date.now() - 50000);
    L.store.set('matrixWorkstation', { id }, { firstBoundAt: first, lastBoundAt: first });
    await L.revoke(id);
    L.advance();
    const replacement = d.next();
    const at = Date.now();
    await replacement.enroll();
    L.advance();
    await replacement.login();
    assert.deepEqual(
      [L.row(id).firstBoundAt?.getTime(), L.row(id).lastBoundAt?.getTime()],
      [first.getTime(), at],
    );
  });
}
