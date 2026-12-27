// Only exercise the same isolated hosts and fake provider as the recovery console.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lab, respond } from './collection-lab.mjs';
import { workspace } from './recovery-workspace.mjs';
import { wire } from '../../server/scripts/matrix-collection.fixture.mjs';
import { setCatalogPolicy } from '../../server/scripts/matrix-collection.catalog-fixture.mjs';

const { profile, first, last, view, checks } = wire.catalog;
const { creatorUid: uid, secUserId } = first.intent.params;
const a = 'WS-01',
  b = 'WS-02';
const { scenario, close } = await lab();
const rejected = (op, status = 409) => assert.rejects(op, { status });
after(close);
function check(name, verify) {
  test(name, () =>
    scenario(name, async (ctx) => {
      const stations = {};
      const { act, snapshot } = await workspace({
        ...ctx,
        station: async (name) => (stations[name] = await ctx.station(name)),
      });
      const run = async (who, action, body, admin = false) => {
        await act(who, action, body, admin);
        return snapshot(who, admin);
      };
      const preview = (who = a, sec = secUserId) => run(who, 'previewCreator', { secUserId: sec });
      const add = async (who, uid) => {
        const state = await run(who, 'claim', { uid });
        return { uid, assignmentId: state.creators.find((c) => c.uid === uid).assignmentId };
      };
      const collect = (who, key) => run(who, 'collectCreator', key);
      const transfer = async (key, station) => {
        await run(a, 'transfer', { ...key, station }, true);
        const s = await snapshot(station);
        return {
          uid: key.uid,
          assignmentId: s.creators.find((c) => c.uid === key.uid).assignmentId,
        };
      };
      await verify({ ...ctx, stations, act, snapshot, run, preview, add, collect, transfer });
    }),
  );
}
check(
  'catalog-home-transfer',
  async ({
    act,
    preview,
    snapshot,
    run,
    add,
    collect,
    transfer,
    packets,
    db,
    id,
    stations,
    call,
  }) => {
    const one = await preview();
    assert.deepEqual(one.preview, {
      uid,
      secUserId,
      displayName: view.displayName,
      blocked: false,
    });
    assert.equal(one.creators[0].owner, null);
    assert.equal(one.creators[0].catalog.status, 'UNREAD');
    assert.equal(one.packets, 1);
    assert.equal((await preview(b)).packets, 0);
    assert.equal((await snapshot(a, true)).preview, undefined);
    for (const body of [
      { secUserId: 'bad/url' },
      { secUserId: 'x'.repeat(257) },
      { secUserId, screening: 'PASSED' },
      { secUserId, url: 'https://invalid.invalid' },
    ])
      await rejected(act(a, 'previewCreator', body), 400);
    const mine = await add(a, uid);
    assert(mine.assignmentId);
    assert.equal((await preview(b)).creators[0].owner, a);
    assert.equal((await add(b, uid)).assignmentId, null);
    await rejected(collect(b, mine));
    await rejected(collect(a, { ...mine, position: { cursor: '0' } }), 400);
    const state = await collect(a, mine);
    assert.equal(state.creators[0].catalog.status, 'INCOMPLETE');
    assert.equal(state.creators[0].catalog.screening, 'PASSED');
    assert.equal(state.jobs[0].endpoint, first.intent.endpoint);
    assert.equal(state.creators[0].nextPosition, undefined);
    assert(!JSON.stringify(state).includes('"00020"'));
    await run(a, 'disconnect', {});
    await rejected(collect(a, mine));
    const moved = await transfer(mine, b);
    await run(a, 'connect', {});
    await run(a, 'restart', {});
    await rejected(collect(a, mine));
    await run(b, 'restart', {});
    const end = await collect(b, moved);
    assert.deepEqual(end.creators[0].catalog, view);
    assert.equal(end.packets, 1);
    assert.equal(stations[b].read('SELECT COUNT(*) n FROM catalog_works')[0].n, 3);
    assert.equal((await collect(b, moved)).packets, 1);
    assert.equal((await snapshot(a)).creators[0].assignmentId, null);
    const admin = await snapshot(a, true);
    assert.deepEqual(admin.creators[0].catalog, view);
    assert.deepEqual(
      admin.orders.map((o) => o.endpoint).sort(),
      [profile.intent.endpoint, first.intent.endpoint, last.intent.endpoint].sort(),
    );
    assert(admin.orders.every((o) => o.estimate === '1800' && o.actual === null));
    await db.matrixSourcePolicy.update({
      where: { organizationId: id },
      data: { batchId: checks.newBatch.batchId },
    });
    assert.equal((await preview(a)).preview.uid, uid);
    assert.equal(packets.length, 3);
    const response = await call(stations[a].actor, 'collection/authorize', checks.newBatch, 0);
    assert.equal(response.status, 200);
    assert.equal(response.value.decision, 'REUSE');
    assert.deepEqual(response.value.items, profile.page.items);
    assert.equal((await add(b, uid)).assignmentId, moved.assignmentId);
    assert.equal((await snapshot(a, true)).orders.length, 3);
  },
);
check(
  'catalog-archive-and-holds',
  async ({ act, preview, run, add, collect, snapshot, db, id, packets }) => {
    const { app } = JSON.parse(
      readFileSync(
        new URL(
          '../../docs/01-六阶段方案/依据/VideoHub-TikHub-App-Web-94871878180-20261224.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const entry = (await preview(a, 'MatrixArchive20')).preview;
    const owner = await add(a, entry.uid);
    const policy = { daily: '0', monthly: null, paused: false, accountRate: 50, endpointRate: 50 };
    await act(a, 'policy', policy, true);
    await rejected(collect(a, owner));
    assert.equal(packets.length, 1);
    await act(a, 'policy', { ...policy, daily: null }, true);
    const { creators } = await collect(a, owner);
    const catalog = creators[0].catalog;
    assert.deepEqual(
      catalog.items.map((i) => [i.workId, i.title, i.episode]),
      app.rows.map((i) => [i.id, i.title, i.episode]),
    );
    assert.equal(catalog.items.filter((i) => i.episode === null).length, 2);
    assert.equal(catalog.status, 'INCOMPLETE');
    await setCatalogPolicy(db, id, entry.uid, { screening: 'PENDING' });
    await rejected(collect(a, owner));
    await run(a, 'restart', {});
    assert.deepEqual((await snapshot(a)).creators[0].catalog.items, catalog.items);
    await setCatalogPolicy(db, id, entry.uid, { blocked: true });
    await rejected(collect(a, owner));
    assert((await preview(b, 'MatrixArchive20')).preview.blocked);
    await rejected(add(b, entry.uid), 403);
    assert.equal(packets.length, 2);
  },
);

function provider(station, page) {
  station.serve = (packet, res) =>
    respond(res, 200, { providerRequestId: 'test-' + packet.executionId, ...page });
}
check('catalog-same-name-distinct-identities', async ({ preview, stations, packets }) => {
  const original = (await preview()).preview;
  const second = { ...profile.page.items[0], creatorUid: '000002', secUserId: 'Namesake' };
  provider(stations[a], { ...profile.page, items: [second] });
  const result = await preview(a, second.secUserId);
  assert.equal(result.preview.displayName, original.displayName);
  assert.equal(result.preview.uid, second.creatorUid);
  assert.deepEqual(result.creators.map((c) => c.uid).sort(), [uid, second.creatorUid].sort());
  assert(result.creators.every((c) => !c.owner && c.catalog.status === 'UNREAD'));
  assert.equal(packets.length, 2);
});
check(
  'catalog-replay-multiple-confirmed-pages',
  async ({ preview, add, collect, transfer, stations, packets }) => {
    await preview();
    const mine = await add(a, uid);
    await collect(a, mine);
    provider(stations[a], {
      ...last.page,
      items: [checks.changed, last.page.items[1]],
      hasMore: true,
      nextPosition: { cursor: '0040' },
    });
    const second = await collect(a, mine);
    assert.equal(second.creators[0].catalog.pages, 2);
    const moved = await transfer(mine, b);
    const third = { ...first.page.items[0], workId: '00000991' };
    provider(stations[b], { ...last.page, items: [third] });
    const state = await collect(b, moved);
    assert.equal(state.packets, 1);
    assert.equal(packets.length, 4);
    assert.deepEqual(packets.at(-1).position, { cursor: '0040' });
    const { catalog } = state.creators[0];
    assert.equal(catalog.status, 'COMPLETE');
    assert.deepEqual(catalog.items, [...view.items, third]);
    for (const name of [a, b]) {
      const stored = stations[name].read(
        'SELECT item FROM catalog_works WHERE work_id=?',
        checks.changed.workId,
      )[0];
      assert.deepEqual(JSON.parse(stored.item), first.page.items[1]);
    }
  },
);
check(
  'catalog-identity-rejection-is-local',
  async ({ preview, add, collect, run, stations, attempts, history, packets }) => {
    const s = stations[a];
    const original = s.serve;
    await preview();
    const alias = 'MatrixAlias';
    provider(s, { ...profile.page, items: [{ ...profile.page.items[0], secUserId: alias }] });
    const conflict = await preview(a, alias);
    assert.equal(conflict.preview, null);
    assert.equal(conflict.creators[0].catalog.blocked, true);
    assert.equal((await attempts()).at(-1).state, 'REVIEW');
    s.serve = original;
    await run(a, 'restart', {});
    const next = (await preview(a, 'OtherAuthor')).preview;
    assert(next && next.uid !== uid);
    const owner = await add(a, next.uid);
    const result = await collect(a, owner);
    assert.equal(result.creators.find((c) => c.uid === next.uid).catalog.status, 'INCOMPLETE');
    assert.equal(packets.length, 4);
    assert.equal(
      history.filter(
        (h) => h.route === 'collection/receipts' && h.value?.code === 'IDENTITY_CONFLICT',
      ).length,
      1,
    );
  },
);
check(
  'catalog-repeated-page-changing-cursor',
  async ({ preview, add, collect, stations, run, history, attempts, packets }) => {
    await preview();
    const mine = await add(a, uid);
    await collect(a, mine);
    provider(stations[a], checks.stalled);
    await collect(a, mine);
    await run(a, 'restart', {});
    const state = await collect(a, mine);
    assert.equal(state.creators[0].catalog.status, 'INCOMPLETE');
    assert.equal(state.creators[0].catalog.pages, 1);
    assert.equal((await attempts()).at(-1).state, 'REVIEW');
    assert.equal(
      history.filter(
        (h) => h.route === 'collection/receipts' && h.value?.code === 'CATALOG_NO_PROGRESS',
      ).length,
      1,
    );
    assert.equal(packets.length, 3);
  },
);
check(
  'catalog-invalid-provider-fields',
  async ({ preview, add, collect, run, stations, attempts, packets, history }) => {
    const s = stations[a];
    const original = s.serve;
    for (const [index, change] of checks.invalid.entries()) {
      s.serve = original;
      const row = (await preview(a, 'invalid-' + index)).preview;
      const mine = await add(a, row.uid);
      provider(s, { ...first.page, items: [{ ...first.page.items[0], ...change }] });
      const state = await collect(a, mine);
      assert.equal(state.creators.find((c) => c.uid === row.uid).catalog.pages, 0);
      assert.equal((await attempts()).at(-1).state, 'REVIEW');
      assert.equal(state.jobs[0].fault, 'INVALID_PAGE');
      await run(a, 'restart', {});
      await collect(a, mine);
    }
    assert.equal(packets.length, checks.invalid.length * 2);
    assert.equal(
      history.filter((h) => h.route === 'collection/receipts' && h.status >= 400).length,
      0,
    );
  },
);

check(
  'catalog-stale-preview-and-restart',
  async ({ act, preview, run, snapshot, add, packets }) => {
    await preview();
    await act(a, 'disable', { station: a }, true);
    assert.equal((await snapshot(a)).preview, null);
    await act(a, 'enable', { station: a }, true);
    assert.equal((await snapshot(a)).preview, null);
    await run(a, 'settings', { autoCollect: true });
    await preview();
    await add(a, uid);
    const stored = (await snapshot(a)).creators[0];
    assert.equal(stored.catalog.pages, 1);
    await add(a, uid);
    await run(a, 'restart', {});
    assert.deepEqual((await snapshot(a)).creators[0].catalog, stored.catalog);
    assert.equal(packets.length, 2);
  },
);
