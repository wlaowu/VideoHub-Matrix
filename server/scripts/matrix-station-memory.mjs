// In-memory Prisma port, scoped to one test. No policy/rename, assignment, session or billing rules.
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
const clone = structuredClone;
const tables = [
  'matrixWorkstation',
  'matrixPairing',
  'matrixDeviceLogin',
  'matrixAssignment',
  'matrixStationAudit',
  'matrixWorkstationNameHistory',
  'matrixSourceCreator',
  'matrixSourcePolicy',
  'matrixSourceAccount',
  'matrixSourceOrder',
  'matrixSourceIntent',
  'matrixSourceRequest',
  'matrixSourceAttempt',
  'matrixSourceReceipt',
  'matrixSourceAlert',
  'matrixSourceWait',
  'matrixCreatorSource',
  'matrixCatalogProfile',
  'matrixDiscoverySettings',
  'matrixTikHubRecovery',
  'matrixSourceConflict',
  'userOrganization',
];
const defaults = {
  matrixWorkstation: () => ({
    id: randomUUID(),
    epoch: 0,
    displayName: null,
    displayNameKey: null,
    firstBoundAt: null,
    lastBoundAt: null,
    firstBoundAtUnknown: false,
    profileRevision: 0n,
    revision: 0n,
    eligibilityRevision: 0n,
    eligibilityHash: null,
    tokenHash: null,
    sessionId: null,
    sessionExpiresAt: null,
    bindingId: null,
    disabledAt: null,
    revokedAt: null,
    lastSeenAt: null,
  }),
  matrixAssignment: () => ({ id: randomUUID(), assignmentId: randomUUID(), releasedAt: null }),
  matrixPairing: () => ({ createdAt: new Date() }),
  matrixDeviceLogin: () => ({ sessionId: null }),
  matrixStationAudit: () => ({ id: randomUUID(), createdAt: new Date() }),
  matrixWorkstationNameHistory: () => ({ id: randomUUID(), createdAt: new Date() }),
  matrixSourceReceipt: () => ({ createdAt: new Date() }),
  matrixSourceOrder: () => ({
    id: randomUUID(),
    createdAt: new Date(),
    page: null,
    pageHash: null,
    acceptedExecution: null,
  }),
  matrixSourceRequest: () => ({ createdAt: new Date() }),
  matrixSourceIntent: () => ({ createdAt: new Date() }),
  matrixSourceAttempt: () => ({
    executionId: randomUUID(),
    createdAt: new Date(),
    actual: null,
    estimate: null,
    chargeEvidence: null,
    chargedAt: null,
    timedOutAt: null,
    checkedAt: null,
    pageHash: null,
    state: 'IN_FLIGHT',
  }),
};
export function memory(orgs) {
  let state = Object.fromEntries(tables.map((k) => [k, []]));
  const lookup = (table, w) => state[table].find((r) => matches(table, r, w)) ?? null;
  function rel(t, r, k) {
    const o = { organizationId: r.organizationId };
    if (k === 'organization') return { deletedAt: null };
    if (k === 'binding') return lookup('matrixPairing', { ...o, requestId: r.bindingId });
    if (k === 'workstation')
      return lookup(
        'matrixWorkstation',
        t === 'matrixPairing' ? { ...o, bindingId: r.requestId } : { ...o, id: r.workstationId },
      );
    if (k === 'assignments')
      return state.matrixAssignment.filter(
        (a) => a.organizationId === r.organizationId && a.workstationId === r.id,
      );
    if (k === 'order') return lookup('matrixSourceOrder', { ...o, id: r.orderId });
    if (k === 'attempt' && t === 'matrixSourceReceipt')
      return lookup('matrixSourceAttempt', { ...o, executionId: r.executionId });
    if (k === 'request' || k === 'attempt')
      return lookup(k === 'request' ? 'matrixSourceRequest' : 'matrixSourceAttempt', {
        ...o,
        requestId: r.requestId,
        workstationId: r.workstationId,
        orderId: r.orderId,
      });
    if (k === 'receipts')
      return state.matrixSourceReceipt.filter(
        (a) => a.organizationId === r.organizationId && a.executionId === r.executionId,
      );
    return r[k];
  }
  function matches(t, r, filter = {}) {
    return Object.entries(filter).every(([k, v]) => {
      if (v === undefined) return true;
      if (k === 'OR') return v.some((part) => matches(t, r, part));
      if (k === 'AND') return [v].flat().every((part) => matches(t, r, part));
      if (k === 'NOT') return !matches(t, r, v);
      if (k.includes('_')) return matches(t, r, v);
      const actual = rel(t, r, k);
      if (v === null || typeof v !== 'object') return actual === v;
      if ('equals' in v)
        return isDeepStrictEqual(
          (v.path ?? []).reduce((o, key) => o?.[key], actual),
          v.equals,
        );
      if ('in' in v) return v.in.includes(actual);
      if ('notIn' in v) return !v.notIn.includes(actual);
      if ('not' in v) return actual !== v.not;
      if ('gt' in v) return actual > v.gt;
      if ('gte' in v) return actual >= v.gte;
      if ('startsWith' in v) return actual?.startsWith(v.startsWith);
      if ('none' in v) return !actual.some((x) => matches(k, x, v.none));
      return actual != null && matches(k, actual, v);
    });
  }
  function shape(t, r, q) {
    if (!r) return null;
    const result = q.select ? {} : { ...r };
    for (const [k, s] of Object.entries(q.select ?? q.include ?? {})) {
      const v = rel(t, r, k);
      result[k] =
        s === true || v == null
          ? v
          : Array.isArray(v)
          ? v.map((x) => shape(k, x, s))
          : shape(k, v, s);
    }
    return clone(result);
  }
  function edit(r, data) {
    for (const [k, v] of Object.entries(data))
      if (v !== undefined)
        r[k] =
          v?.increment !== undefined
            ? typeof r[k] === 'bigint'
              ? r[k] + BigInt(v.increment)
              : r[k] + v.increment
            : clone(v);
  }
  let failCreate;
  const tx = {
    async $queryRaw(parts, id, ...rest) {
      const sql = parts.join('?');
      if (sql.includes('FROM "Organization"') && sql.includes('FOR UPDATE'))
        return orgs.includes(id) ? [{ id }] : [];
      if (sql.includes('FROM "MatrixSourceAccount"') && sql.includes('FOR UPDATE')) return [{ id }];
      // No SQL evaluation: only history IDs/receipts for our single-organization, unfiltered pages.
      if (sql.includes('WITH first_receipt')) {
        const organizationId = [id, ...rest].find((v) => orgs.includes(v));
        assert.ok(organizationId);
        const ids = state.matrixSourceAttempt
          .filter((r) => r.organizationId === organizationId)
          .map((r) => r.executionId);
        return [{ total: ids.length, ids, stations: [] }];
      }
      if (sql.includes('FROM "MatrixSourceReceipt"'))
        return state.matrixSourceReceipt
          .filter((r) => r.organizationId === id)
          .map((r) => ({
            id: r.receiptId,
            executionId: r.executionId,
            at: r.createdAt,
            fault: r.confirmation.code ?? r.evidence.error ?? null,
            result: r.confirmation.result,
            outcome: r.evidence.outcome,
          }));
      if (sql.includes('FROM "MatrixSourceOrder"') && sql.includes('COUNT(*)')) return [];
      throw Error('unhandled SQL in test');
    },
  };
  for (const t of tables) {
    function rows(q) {
      let xs = state[t].filter((r) => matches(t, r, q.where));
      for (const ob of [q.orderBy ?? []].flat().reverse())
        for (const [k, dir] of Object.entries(ob))
          xs.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir === 'asc' ? 1 : -1));
      return q.take ? xs.slice(0, q.take) : xs;
    }
    const find = (q) => shape(t, rows(q)[0], q);
    const must = (q) => {
      const r = rows(q)[0];
      assert.ok(r, t + ' expected an existing row');
      return r;
    };
    const create = (q) => {
      if (failCreate === t) {
        failCreate = null;
        throw Error('fixture: fail ' + t);
      }
      const r = { ...defaults[t]?.(), ...clone(q.data) };
      state[t].push(r);
      return shape(t, r, q);
    };
    const update = (q) => {
      const r = must(q);
      edit(r, q.data);
      return shape(t, r, q);
    };
    tx[t] = {
      findFirst: find,
      findUnique: find,
      findMany: (q) => rows(q).map((r) => shape(t, r, q)),
      findUniqueOrThrow: (q) => shape(t, must(q), q),
      findFirstOrThrow: (q) => shape(t, must(q), q),
      create,
      update,
      count: (q) => rows(q).length,
      updateMany(q) {
        const xs = rows(q);
        xs.forEach((r) => edit(r, q.data));
        return { count: xs.length };
      },
      upsert: (q) =>
        lookup(t, q.where) ? update({ ...q, data: q.update }) : create({ ...q, data: q.create }),
    };
  }
  let tail = Promise.resolve();
  tx.matrixCatalogIssue = { groupBy: async () => [] };
  return {
    failOnce: (t) => {
      failCreate = t;
    },
    db: {
      ...tx,
      $transaction(fn) {
        const run = tail.then(async () => {
          const before = clone(state);
          try {
            return await fn(tx);
          } catch (e) {
            state = before;
            throw e;
          }
        });
        tail = run.catch(() => {});
        return run;
      },
    },
    seed: (t, data) => tx[t].create({ data }),
    rows: (t) => clone(state[t]),
    one: (t, w) => clone(lookup(t, w)),
    set: (t, where, data) => tx[t].update({ where, data }),
  };
}
