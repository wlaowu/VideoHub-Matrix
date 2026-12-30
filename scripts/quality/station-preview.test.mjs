// One isolated lab for both development frontends. No user workspace or real suppliers.
import assert from 'node:assert/strict';
import { runLab } from './recovery-dev.mjs';

const path = '/__recovery/state?station=WS-01';
await runLab(
  5496,
  async (lab, station) => {
    assert.equal(station, 'http://127.0.0.1:5497');
    const request = async (origin, route, init) => fetch(origin + '/__recovery/' + route, init);
    for (const base of [lab, station]) {
      const r = await fetch(base + path);
      assert.equal(r.status, 200);
      assert.equal((await r.json()).lab, 'matrix-recovery-v1');
      assert.equal(
        (await fetch(base + path, { headers: { Origin: 'https://example.invalid' } })).status,
        403,
      );
      assert.equal(
        (await request(base, 'settings', { method: 'POST', headers: { Origin: base } })).status,
        403,
      );
    }
    const write = (origin) =>
      request(station, 'settings?station=WS-01', {
        method: 'POST',
        headers: { Origin: origin, 'x-matrix-lab': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ autoCollect: true }),
      });
    assert.equal((await write(lab)).status, 403);
    assert.equal((await write(station)).status, 200);
    assert.equal((await (await fetch(lab + path)).json()).settings.autoCollect, true);
    assert.equal(
      (await (await fetch(station + '/__recovery/state?station=WS-02')).json()).settings
        .autoCollect,
      false,
    );
    console.log('PASS isolated workbench, shared lab and per-origin write checks');
  },
  undefined,
  5497,
);
