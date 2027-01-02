import test from 'node:test';
import assert from 'node:assert/strict';
import { lab } from './matrix-station-profile.cases.mjs';
// Use the actual view, not a reimplementation of its label-resolution logic.
export function viewSuite(domain, render) {
  const uid = '0012345678901234567890123';
  const row = (workstationId, displayName) => ({
    workstationId,
    displayName,
    deviceName: displayName,
  });
  const when = new Date('2030-01-01T00:01:00Z');
  const generic = { id: 'log-1', actorId: 'operator', createdAt: when };
  const transfer = {
    ...generic,
    action: 'transfer',
    workstationId: 'from',
    targetId: 'to',
    assignmentId: 'old',
    replacementId: 'new',
  };
  const stations = [row('from', '甲现名'), row('to', '乙现名'), row(uid, '无关同号站')];
  test('C7 | React EventLog renders the existing transfer and preserves old/new grant identifiers', () => {
    const text = render({ stations, history: [transfer] });
    assert.match(text, /转派/);
    assert.match(text, /原分配 old/);
    assert.match(text, /新分配 new/);
  });
  test('V1 | EventLog presents both transfer snapshots, not later names from the roster', () => {
    const event = {
      ...transfer,
      displayNameSnapshot: '转出时的甲',
      targetDisplayNameSnapshot: '接收时的乙',
    };
    const text = render({ stations, history: [event] });
    assert.match(text, /转出时的甲/);
    assert.match(text, /接收时的乙/);
  });
  test('V2 | legacy transfer without snapshots cannot be attributed to two contemporary names', () => {
    const text = render({ stations, history: [transfer] });
    assert.doesNotMatch(text, /甲现名|乙现名/);
  });
  test('R2 | 退回事件关联博主 UID，不能显示为转派目标站', () => {
    const text = render({
      stations,
      history: [
        {
          ...generic,
          action: 'release',
          targetId: uid,
          workstationId: 'from',
          assignmentId: 'returned',
          displayNameSnapshot: '甲退回时',
        },
      ],
    });
    assert.match(text, /甲退回时/);
    assert.ok(text.includes(uid));
    assert.match(text, /退回分配 returned/);
    assert.doesNotMatch(text, /无关同号站|接收站|甲现名/);
  });
  test('V3 | creatorREVIEW.targetId is a UID, not a destination even if the roster contains the same ID', async (t) => {
    const L = lab(t, domain),
      org = L.orgs[0],
      { store } = L;
    store.seed('matrixWorkstation', {
      id: uid,
      organizationId: org,
      identityRef: 'legacy-synthetic',
      displayName: '无关同号站',
    });
    if (domain.MatrixDiscovery) {
      store.seed('matrixSourceAccount', {
        id: 'sim-account',
        keyVersion: 'v1',
        accountRate: 100,
        endpointRate: 100,
        paused: false,
        balance: null,
      });
      store.seed('matrixSourcePolicy', {
        organizationId: org,
        accountId: 'sim-account',
        version: 'p1',
        batchId: 'batch-1',
      });
      store.seed('matrixSourceCreator', {
        organizationId: org,
        creatorUid: uid,
        platform: 'douyin',
        screening: 'PENDING',
        controlRevision: 0,
        blocked: false,
        identityConflict: false,
        lastSeen: when,
      });
      await new domain.MatrixDiscovery(store.db, L.devices).admin(
        L.admin(org),
        'mock',
        'moderation',
        { version: 1, uid, revision: 0, action: 'REVIEW', reason: '复核' },
      );
    } else {
      // 6c44921 predates 01-03; hand it the data shape actually emitted by b0e594b.
      store.seed('matrixStationAudit', {
        ...generic,
        organizationId: org,
        action: 'creatorREVIEW',
        targetId: uid,
      });
    }
    const { history } = await L.overview();
    assert.equal(history[0].targetId, uid);
    const text = render({ stations, history });
    assert.doesNotMatch(text, /无关同号站|接收站|登记申请/);
    assert.match(text, /复核|审核|博主|REVIEW/);
  });
}
