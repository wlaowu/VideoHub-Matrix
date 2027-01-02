import { backfillProfiles } from './matrix-profile.backfill.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { lab } from './matrix-station-profile.cases.mjs';
const name = '旧库同名';
export function legacyInput(organizationId, publicKeys) {
  const disabledAt = new Date('2028-01-01T00:00:00Z');
  const createdAt = new Date('2027-12-01T00:00:00Z');
  const lastSeenAt = new Date('2027-12-31T23:59:59Z');
  return publicKeys.map((publicKey, i) => {
    const id = 'legacy-' + (i + 1);
    const requestId = 'legacy-request-' + (i + 1);
    return {
      pairing: {
        organizationId,
        requestId,
        publicKey,
        deviceName: name,
        createdAt,
        state: 'BOUND',
        reviewCode: null,
        expiresAt: null,
      },
      workstation: {
        id,
        organizationId,
        identityRef: 'ed25519:' + publicKey,
        bindingId: requestId,
        lastSeenAt,
        disabledAt: i === 1 ? disabledAt : null,
        revokedAt: null,
        epoch: 5,
        revision: 8n,
      },
      audit: {
        id: 'event-' + i,
        organizationId,
        action: 'logout',
        workstationId: id,
        actorId: id,
        createdAt: lastSeenAt,
      },
    };
  });
}
export function checkUpgraded(records, overview) {
  const ids = ['legacy-1', 'legacy-2'];
  const actual = ids.map((id) => records.find((w) => w.id === id));
  const projected = ids.map((id) => overview.stations.find((w) => w.workstationId === id));
  assert.deepEqual(
    projected.map((w) => w.state),
    ['BOUND', 'DISABLED'],
  );
  assert.equal(
    new Set(projected.map((w) => w.displayName ?? w.deviceName)).size,
    2,
    'legacy labels still collide',
  );
  assert.equal(
    new Set(actual.map((w) => w.displayNameKey)).size,
    2,
    'old canonical keys must not collide',
  );
  for (const [i, r] of actual.entries()) {
    assert.ok(r.displayNameKey && r.displayName && Array.from(r.displayName).length <= 80);
    assert.equal(r.displayNameSource, 'AUTO');
    assert.equal(projected[i].displayName, r.displayName);
    assert.equal(r.firstBoundAt, null);
    assert.equal(projected[i].firstBoundAt, null);
    assert.equal(r.epoch, 5);
    assert.equal(r.revision, 8n);
  }
  assert.ok(overview.history.every((e) => e.displayNameSnapshot == null));
}
function prior(L) {
  const devices = [L.machine('重装新名'), L.machine('禁用机新名')];
  const input = legacyInput(
    L.orgs[0],
    devices.map((d) => d.identity.publicKey),
  );
  for (const item of input) {
    L.store.seed('matrixPairing', item.pairing);
    L.store.seed('matrixWorkstation', item.workstation);
    L.store.seed('matrixStationAudit', item.audit);
  }
  return devices;
}
export function upgradeSuite(domain) {
  test('C6 | actual old columns: same deviceName, separate keys; disabled identity cannot reapply', async (t) => {
    const L = lab(t, domain),
      [, denied] = prior(L);
    await assert.rejects(denied.apply(), { status: 403 });
    assert.equal(L.store.rows('matrixPairing').length, 2);
    assert.equal(L.store.rows('matrixStationAudit').length, 2);
    assert.deepEqual(
      (await L.overview()).stations.map((w) => w.state),
      ['BOUND', 'DISABLED'],
    );
  });
  test('M1 | migration acceptance on two legacy rows: deterministic unique aliases, no invented join time or old snapshot', async (t) => {
    const L = lab(t, domain);
    prior(L);
    assert.equal(await L.store.db.$transaction(backfillProfiles), 2);
    assert.equal(await L.store.db.$transaction(backfillProfiles), 0);
    const before = await L.overview();
    L.advance();
    const after = await L.overview();
    assert.deepEqual(before.stations, after.stations);
    checkUpgraded(L.store.rows('matrixWorkstation'), after);
  });
  test('M2 | unknown old join time survives a real same-key unbind/reapproval; disabled namesake stays untouched', async (t) => {
    const L = lab(t, domain);
    const [d] = prior(L);
    await L.store.db.$transaction(backfillProfiles);
    const id = 'legacy-1';
    const other = L.row('legacy-2');
    // Nullable extension columns, no manufactured first binding timestamp, no login evidence.
    L.store.set('matrixWorkstation', { id }, { firstBoundAt: null, lastBoundAt: null });
    await L.revoke(id);
    L.advance();
    const p = await d.apply();
    L.advance();
    const { workstationId } = await d.approve(p);
    assert.equal(workstationId, id);
    L.advance();
    const time = Date.now();
    const current = await d.login();
    assert.equal(current.workstationId, id);
    const profile = await L.devices.profile(await L.bearer(current), { version: 1 });
    assert.equal(profile.firstBoundAtUnknown, true);
    assert.equal(profile.firstBoundAt, null);
    assert.equal(L.row(id).firstBoundAt, null);
    assert.deepEqual(L.row('legacy-2'), other);
    assert.equal(L.row(id).lastBoundAt?.getTime(), time);
  });
}
