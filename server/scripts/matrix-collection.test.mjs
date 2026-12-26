import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { api, station, wire } from './matrix-collection.fixture.mjs';

Object.assign(process.env, {
  DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
  REDIS_URL: 'redis://127.0.0.1:1',
  FRONTEND_URL: 'http://127.0.0.1:4200',
  JWT_SECRET: randomBytes(32).toString('hex'),
  NOT_SECURED: 'true',
  TEMPORAL_ADDRESS: '127.0.0.1:1',
  TEMPORAL_NAMESPACE: 'matrix-offline',
});
const unavailable = {
  $transaction: async () => {
    throw new Error('simulated private DB diagnostics');
  },
};
const actor = {
  organizationId: station.organizationId,
  identityRef: station.identityRef,
  ...station.station,
};
const { workstation, assigned, discovery, creators } = wire;
const operations = [
  workstation.register,
  workstation.sync,
  workstation.logout,
  creators.lookup,
  creators.claim,
  assigned.authorize,
  discovery.authorize,
  assigned.lookup,
  assigned.receipt,
  assigned.receiptLookup,
];

test('默认装配不信任请求头、Cookie、请求体中的工作站上下文', async (t) => {
  const { app, call } = await api(false, unavailable);
  t.after(() => app.close());
  for (const action of operations) {
    const result = await call(
      actor,
      action.path,
      action.request ? { ...action.request, ...actor } : undefined,
      403,
      { cookie: 'auth=local-test', 'X-Test-Device': station.identityRef },
    );
    assert.deepEqual(result, { version: 1, code: 'STATION_DENIED' });
  }
});
test('采集和工作站存储不可用时无许可，不泄漏内部异常', async (t) => {
  const { app, call } = await api(true, unavailable);
  t.after(() => app.close());
  for (const action of operations) {
    assert.deepEqual(await call(actor, action.path, action.request, 503), {
      version: 1,
      code: 'AUTH_UNAVAILABLE',
    });
  }
  for (const extra of [
    { version: 2 },
    { workstationId: actor.workstationId },
    { reservedUsdMicros: '1' },
    { decision: 'GRANTED' },
  ]) {
    assert.deepEqual(
      await call(actor, assigned.authorize.path, { ...assigned.authorize.request, ...extra }, 400),
      { version: 1, code: 'INVALID_INPUT' },
    );
  }
});
