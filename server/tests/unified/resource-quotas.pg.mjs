import assert from 'node:assert/strict';
import test from 'node:test';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { testDatabase } from './database.mjs';
import { sealKey } from '../../src/infra/crypto.ts';
import { quotaDay, reserve } from '../../src/modules/resources/policy.ts';
import { claimJob } from '../../src/modules/resources/jobs.ts';
import { dailyBudget } from '../../src/modules/resources/quota.ts';
import { runResourceJob, startCollector } from '../../src/modules/resources/collector.ts';
import { enqueueDueScans } from '../../src/modules/resources/channel-scans.ts';
import { settingsFor, lockConnection } from '../../src/modules/resources/theaters.ts';

const vault = Buffer.alloc(32, 7);
const id = 'RK000000009';
async function setup(t) {
  const { db, pool } = await testDatabase(t);
  await migrate(db, { migrationsFolder: 'src/db/migrations' });
  const credential = sealKey(
    vault,
    'resource-library:youtube',
    'fixture-local-01234567890123456789',
  );
  await pool.query('update resource_library_connection set encrypted_credential=$1', [credential]);
  await pool.query(`update resource_library_settings set config=config||'{"enabled":true}'`);
  const enqueue = async (theater, kind, params) => {
    await pool.query('insert into resource_library_jobs(theater,kind,params) values ($1,$2,$3)', [
      theater,
      kind,
      params,
    ]);
    return claimJob(db, kind);
  };
  const charge = (job, method = 'videos') => reserve(db, job, credential, vault, method, { id });
  const budget = () => db.transaction((tx) => dailyBudget(tx, quotaDay()));
  return { db, pool, enqueue, charge, budget };
}

test('atomic cross-theater rescan and statistics ceilings charge one ticket even under contention', async (t) => {
  const { pool, enqueue, charge, budget } = await setup(t);
  const day = quotaDay();
  for (const [theater, rescan, statistics] of [
    ['zh', 40, 90],
    ['en', 59, 29],
  ])
    await pool.query(
      `update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{requestBudget}',$1) where theater=$2`,
      [{ day, rescan, statistics }, theater],
    );
  for (const [kind, params, code] of [
    ['sync', { ruleRescan: true }, 'RESOURCE_RESCAN_DAILY_LIMIT'],
    [
      'refresh',
      { purpose: 'statistics-refresh', quotaDate: day },
      'RESOURCE_STATISTICS_DAILY_LIMIT',
    ],
  ]) {
    const jobs = [await enqueue('zh', kind, params), await enqueue('en', kind, params)];
    const attempts = await Promise.allSettled(jobs.map((j) => charge(j)));
    assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
    const failure = attempts.find((r) => r.status === 'rejected').reason;
    assert.equal(failure.message, code);
    assert.notEqual(quotaDay(failure.nextAt), day);
    const tickets = await pool.query(
      `select id from resource_library_jobs where kind=$1 and cursor ? 'requestTicket'`,
      [kind],
    );
    assert.equal(tickets.rowCount, 1);
    assert.equal(tickets.rows[0].id, jobs[attempts.findIndex((r) => r.status === 'fulfilled')].id);
  }
  const { usage, ledger } = await budget();
  assert.equal(usage.en.rescan + usage.zh.rescan, 100);
  assert.equal(usage.en.statistics + usage.zh.statistics, 120);
  assert.equal(
    ledger.reduce((n, row) => n + row.used, 0),
    2,
  );
  await charge(await enqueue('zh', 'sync', {}));
  await pool.query(
    `update resource_library_settings set discovery_state=jsonb_set(discovery_state,'{requestBudget,day}','"2020-01-01"')`,
  );
  await charge(await enqueue('en', 'sync', { ruleRescan: true }));
  assert.equal((await budget()).usage.en.rescan, 1);
});

test('small project cap blocks network before dispatch and does not affect the other ledger', async (t) => {
  const { pool, charge, enqueue, budget } = await setup(t);
  await pool.query('update resource_library_connection set project_search_limit=1');
  await charge(await enqueue('zh', 'search', {}), 'search');
  await assert.rejects(
    charge(await enqueue('en', 'search', {}), 'search'),
    /RESOURCE_MODULE_BUDGET/,
  );
  await charge(await enqueue('en', 'import', {}));
  const { ledger } = await budget();
  assert.deepEqual(ledger.map((x) => x.bucket).sort(), ['data', 'search']);
  assert.equal(
    ledger.every((x) => x.used === 1),
    true,
  );
});

test('search quota failure leaves data scans enabled in both theaters and persists its own ticket cost', async (t) => {
  const { db, pool, budget, enqueue, charge } = await setup(t);
  await pool.query(
    `insert into resource_library_jobs(theater,kind,params) values ('en','search','{"query":"drama"}')`,
  );
  let calls = 0;
  await runResourceJob(db, vault, async () => {
    calls++;
    return Response.json(
      {
        error: {
          errors: [{ reason: 'quotaExceeded' }],
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              metadata: {
                service: 'youtube.googleapis.com',
                quota_metric: 'youtube.googleapis.com/search_list_requests',
              },
            },
          ],
        },
      },
      { status: 403 },
    );
  });
  assert.equal(calls, 1);
  assert.equal((await budget()).ledger[0].used, 1);
  assert.equal(
    (await pool.query(`select state from resource_library_jobs where kind='search'`)).rows[0].state,
    'waiting_quota',
  );
  await assert.rejects(
    charge(await enqueue('zh', 'search', {}), 'search'),
    /RESOURCE_CIRCUIT_OPEN/,
  );
  for (const theater of ['zh', 'en']) {
    await pool.query(
      'insert into resource_library_channels(theater,id,next_scan_at) values ($1,$2,now())',
      [theater, 'UC' + 'x'.repeat(22)],
    );
    const rows = await db.transaction(async (tx) => {
      await lockConnection(tx);
      return enqueueDueScans(tx, await settingsFor(tx, theater));
    });
    assert.equal(rows.length, 1);
    await charge(await claimJob(db, 'sync'));
  }
});

test(
  'schedule and first review failures do not starve work or the second review',
  { timeout: 10000 },
  async (t) => {
    const { db, pool } = await setup(t);
    const logs = [];
    t.mock.method(console, 'error', (line) => logs.push(JSON.parse(line).event));
    t.mock.method(db, 'execute', async () => {
      throw Error('schedule failure');
    });
    await pool.query(
      `insert into resource_library_jobs(theater,kind,params) values ('en','search','{"query":"drama"}')`,
    );
    const reviewed = Promise.withResolvers();
    const transaction = db.transaction.bind(db);
    let requests = 0,
      reviews = 0;
    const stop = startCollector(
      db,
      vault,
      async () => {
        requests++;
        return Response.json({ items: [] });
      },
      () => {
        t.mock.method(db, 'transaction', async (...args) => {
          if (++reviews === 1) throw Error('first review failure');
          const result = await transaction(...args);
          reviewed.resolve();
          return result;
        });
      },
    );
    try {
      await reviewed.promise;
    } finally {
      await stop();
    }
    assert.equal(requests, 1);
    const indexed = await pool.query(
      'select theater from resource_library_cache_state where review_cursor is not null',
    );
    assert.deepEqual(indexed.rows, [{ theater: 'en' }]);
    assert.deepEqual(logs, ['RESOURCE_SCHEDULE_FAILED', 'RESOURCE_REVIEW_ZH_FAILED']);
  },
);

test('first reservation after an upgrade inherits same-day statistics charges across theaters', async (t) => {
  const { pool, enqueue, charge, budget } = await setup(t);
  const params = { purpose: 'statistics-refresh', quotaDate: quotaDay() };
  await pool.query(
    `insert into resource_library_jobs(theater,kind,params,cursor,state)
    values ('zh','refresh',$1,'{"statisticsRequests":90}','succeeded'),
           ('en','refresh',$1,'{"statisticsRequests":29}','succeeded')`,
    [params],
  );
  await charge(await enqueue('en', 'refresh', params));
  assert.equal((await budget()).usage.en.statistics, 30);
  await assert.rejects(
    charge(await enqueue('zh', 'refresh', params)),
    /RESOURCE_STATISTICS_DAILY_LIMIT/,
  );
  assert.equal((await budget()).ledger[0].used, 1);
});
