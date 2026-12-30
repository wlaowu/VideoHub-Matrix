// These assertions pin current defects for regression comparison, not the target behavior.
// Browser extension of PM-20261228-006/复验/01/calendar-audit.mjs, synthetic calendar reads only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const repo = fileURLToPath(new URL('../../../', import.meta.url));
assert.equal(process.env.HOME, process.cwd());
assert.equal(process.env.TMPDIR, process.cwd());
assert.ok(process.cwd().startsWith(join(repo, 'artifacts/')));
assert.ok(process.cwd().startsWith(fileURLToPath(new URL('lab.', import.meta.url))));
const root = join(repo, 'server/');
const req = createRequire(join(root, 'package.json'));
const { chromium } = req('playwright');
const { minifyPosts } = req('./apps/backend/dist/libraries/helpers/src/utils/posts.list.minify.js');
const { nextPreview } = await import(
  join(repo, 'docs/08-测试与验收/阶段审计/PM-20261228-006/复验/02/ui.mjs')
);
const log = (detail) => console.log(JSON.stringify(detail));
let escapes = 0;
const sink = createServer((_, res) => {
  escapes++;
  res.writeHead(500);
  res.end();
}).listen(0, '127.0.0.1');
await once(sink, 'listening');
const base = 'http://127.0.0.1:' + sink.address().port;
const preview = await nextPreview(root, req);
const { origin } = preview;
let browser;
const channel = { id: 'channel', identifier: 'youtube', name: 'Channel', time: [] };
const post = (id, t) => ({
  id,
  content: 'UTC-' + id,
  integration: { id: 'channel', providerIdentifier: 'youtube' },
  publishDate: new Date(t).toISOString(),
  state: 'QUEUE',
  tags: [],
  intervalInDays: null,
});
const int = (t) => Date.parse(t);
const dayOffset = (d, n) => new Date(int(d) + 86400000 * n).toISOString().slice(0, 10);
const samples = [
  ['Asia/Shanghai', '2026-03-08', '06:30', '07:30', '16:00', 0],
  ['Asia/Shanghai', '2026-11-01', '05:30', '06:30', '16:00', 0],
  ['America/New_York', '2026-03-08', '06:30', '07:30', '04:00', 1],
  ['America/New_York', '2026-11-01', '05:30', '06:30', '05:00', 1],
  ['Europe/Berlin', '2026-03-29', '00:30', '01:30', '22:00', 0],
  ['Europe/Berlin', '2026-10-25', '00:30', '01:30', '23:00', 0],
];
let writes = 0,
  foreign = 0,
  issues = 0;
async function makePage(zone, width = 1440, machine = 'UTC') {
  const context = await browser.newContext({
    locale: 'en-US',
    timezoneId: machine,
    viewport: { width, height: 920 },
    serviceWorkers: 'block',
  });
  await context.addCookies([{ name: 'auth', value: 'fixture-only', url: origin }]);
  const page = await context.newPage();

  page.setDefaultTimeout(5500);
  const state = { rows: [], queries: [], slots: [] };
  page.on('pageerror', (e) => {
    issues++;
    console.error('pageerror', e.name);
  });
  await page.route('**/*', (r) => {
    const request = r.request(),
      u = new URL(request.url());
    if (![base, origin].includes(u.origin)) {
      foreign++;
      return r.abort();
    }
    if (!['GET', 'HEAD'].includes(request.method())) {
      writes++;
      return r.abort();
    }
    if (u.origin === origin) return r.continue();
    const send = (json) =>
      r.fulfill({
        json,
        headers: {
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
        },
      });

    switch (u.pathname) {
      case '/user/self':
        return send({
          id: 'fixture',
          orgId: 'matrix',
          orgName: 'Demo',
          matrixOperator: true,
          role: 'USER',
          timezoneName: zone,
          email: 'demo@example.test',
          accessRevision: 1,
        });
      case '/integrations/list':
        return send({ integrations: [{ ...channel, time: state.slots }] });
      case '/posts': {
        const display = u.searchParams.get('display'),
          start = u.searchParams.get('startDate'),
          end = u.searchParams.get('endDate');
        const posts = state.rows.filter(
          (x) => int(x.publishDate) >= int(start) && int(x.publishDate) <= int(end),
        );
        state.queries.push({ display, start, end, selected: posts.map((p) => p.id) });
        return send(minifyPosts({ posts }));
      }
      case '/posts/tags':
        return send({ tags: [] });
      case '/notifications':
        return send({ total: 0 });
      default:
        issues++;
        console.error('unexpected fixture route', u.pathname);
        return r.abort();
    }
  });
  const load = async (params = {}) => {
    state.queries.length = 0;
    await page.goto(origin + '/launches?' + new URLSearchParams(params), {
      waitUntil: 'networkidle',
    });
    assert.ok(state.queries.length, 'missing /posts');
    return state.queries.at(-1);
  };
  return { context, page, state, load };
}
async function presets([zone, date], mode = 'slot-only', machine = 'UTC') {
  const { page, context, state, load } = await makePage(zone, 1440, machine);
  try {
    const time = zone === 'America/New_York' ? (date.includes('-03-') ? 315 : 255) : 15;
    state.slots = mode === 'post-only' ? [] : [{ time }];
    if (mode !== 'slot-only') state.rows = [post('gap', int(date + 'T01:15Z'))];
    const q = await load({ display: 'day', startDate: date, endDate: date });
    const expected = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(int(date) + time * 60000));
    const labels = (await page.locator('div.text-center.shrink-0').allTextContents()).filter((x) =>
      /^\d+:\d+/.test(x),
    );
    const gap = await page.getByText('UTC-gap', { exact: true }).count();
    const actual = labels.map((x) => {
      const [hm, suffix] = x.split(' '),
        [hh, mm] = hm.split(':');
      return (
        String(suffix ? (Number(hh) % 12) + (suffix === 'PM' ? 12 : 0) : hh).padStart(2, '0') +
        ':' +
        mm
      );
    });
    log({
      case: 'preset',
      zone,
      date,
      machine,
      mode,
      utcMinute: state.slots.length ? time : null,
      expectedSlot: state.slots.length ? expected : null,
      labels: actual,
      returned: q.selected.length,
      cardCount: gap,
    });
    const slot =
      zone === 'Asia/Shanghai'
        ? '08:15'
        : zone === 'America/New_York'
        ? date.includes('-03-')
          ? '01:15'
          : '23:15'
        : date.includes('-03-')
        ? '03:15'
        : '01:15';
    assert.deepEqual(actual, mode === 'both' ? [slot, slot] : [slot]);
    assert.equal(q.selected.length, mode === 'slot-only' ? 0 : 1);
    assert.equal(gap, mode === 'slot-only' ? 0 : mode === 'both' ? 2 : 1);
  } finally {
    await context.close();
  }
}
async function monthEdges() {
  const { page, context, state, load } = await makePage('Asia/Shanghai');
  try {
    // A fixed month that starts Tuesday. Do not reuse this clock for preference persistence.
    await page.clock.setFixedTime(new Date('2031-04-09T08:00:00Z'));
    state.rows = [
      post('prior', int('2031-03-31T04:00Z')),
      post('inside', int('2031-04-15T04:00Z')),
      post('later', int('2031-05-01T04:00Z')),
    ];
    const first = await load();
    assert.equal(first.display, 'week');
    await page.getByText('Month', { exact: true }).first().click();
    await page.waitForURL(/display=month/);
    await page.getByText('UTC-inside', { exact: true }).first().waitFor({ state: 'attached' });
    const q = state.queries.at(-1);
    const cells = page.locator(
      'div.grid.grid-cols-7 > div.text-center.items-center.justify-center',
    );
    const nums = await cells.evaluateAll((nodes) =>
      nodes.map((el) => Number(el.firstElementChild.firstElementChild.textContent.trim())),
    );
    const counts = Object.fromEntries(
      await Promise.all(
        state.rows.map(async (x) => [
          x.id,
          await page.getByText(x.content, { exact: true }).count(),
        ]),
      ),
    );
    log({ case: 'month-grid', zone: 'Asia/Shanghai', nums, q, counts });
    assert.equal(nums.length, 42);
    assert.equal(nums[0], 31);
    assert.equal(nums[31], 1);
    assert.equal(nums[41], 11);
    assert.equal(q.display, 'month');
    assert.deepEqual(q.selected, ['inside']);
    assert.deepEqual(counts, { prior: 0, inside: 1, later: 0 });
    for (const [startDate, endDate, id] of [
      ['2031-03-01', '2031-03-31', 'prior'],
      ['2031-05-01', '2031-05-31', 'later'],
    ]) {
      const own = await load({ display: 'month', startDate, endDate });
      const count = await page.getByText('UTC-' + id, { exact: true }).count();
      log({ case: 'month-adjacent', id, own, count });
      assert.equal(count, 1);
    }
  } finally {
    await context.close();
  }
}
async function preferences(width) {
  const { page, context, state, load } = await makePage('Asia/Shanghai', width);
  try {
    const first = await load();
    log({ case: 'first', width, first });
    assert.equal(first.display, width <= 1025 ? 'day' : 'week');
    assert.equal(state.queries[0].display, first.display);
    if (width === 1440) {
      await page.getByText('Month', { exact: true }).first().click();
      await page.waitForURL(/display=month/);
      await page.waitForLoadState('networkidle');
      const saved = (await context.cookies(origin)).find(
        (x) => x.name === 'calendar-display',
      )?.value;
      const restored = await load();
      const explicit = await load({
        display: 'week',
        startDate: '2026-03-02',
        endDate: '2026-03-08',
      });
      const back = await load();
      log({ case: 'preference', width, saved, restored, explicit, back });
      assert.equal(saved, 'month');
      assert.equal(restored.display, 'month');
      assert.equal(explicit.display, 'week');
      assert.equal(int(explicit.start), int('2026-03-01T16:00:00Z'));
      assert.equal(int(explicit.end), int('2026-03-08T15:59:59Z'));
      assert.equal(back.display, 'month');
    }
  } finally {
    await context.close();
  }
}
async function probe([zone, date, before, after, stop, n], machine = 'UTC') {
  const { page, context, state, load } = await makePage(zone, 1440, machine);
  try {
    const midnight = int(dayOffset(date, n) + 'T' + stop + 'Z');
    const at = (t) => int(date + 'T' + t + 'Z');
    const hour = at('10:00');
    state.rows = [
      post('control', at(before)),
      post('probe', at(after)),
      post('penultimate', hour - 2),
      post('lastms', hour - 1),
      post('onthehour', hour),
      post('endsec', midnight - 1000),
      post('half', midnight - 500),
      post('endms', midnight - 1),
      post('nextday', midnight),
    ];
    for (const display of ['week', 'day']) {
      const q = await load({
        display,
        startDate: display === 'week' ? dayOffset(date, -6) : date,
        endDate: date,
      });
      await page.getByText('UTC-control', { exact: true }).first().waitFor({ state: 'attached' });
      const counts = Object.fromEntries(
        await Promise.all(
          state.rows.map(async (x) => [
            x.id,
            await page.getByText(x.content, { exact: true }).count(),
          ]),
        ),
      );
      log({ case: 'boundary', zone, date, machine, q, counts });
      assert.equal(q.display, display);
      assert.equal(int(q.end), midnight - 1000);
      assert.deepEqual(q.selected, [
        'control',
        'probe',
        'penultimate',
        'lastms',
        'onthehour',
        'endsec',
      ]);
      const weekly = display === 'week';
      assert.deepEqual(counts, {
        control: 1,
        probe: weekly && zone !== 'Asia/Shanghai' ? (date.includes('-03-') ? 2 : 0) : 1,
        penultimate: 1,
        lastms: weekly ? 0 : 1,
        onthehour: 1,
        endsec: 1,
        half: 0,
        endms: 0,
        nextday: 0,
      });
    }
    if (machine === 'UTC') {
      const tomorrow = dayOffset(date, 1);
      const q = await load({ display: 'day', startDate: tomorrow, endDate: tomorrow });
      assert.equal(int(q.start), midnight);
      assert.deepEqual(q.selected, ['nextday']);
      assert.equal(await page.getByText('UTC-nextday', { exact: true }).count(), 1);
      log({ case: 'adjacent', zone, date, machine, start: q.start, selected: q.selected });
    }
  } finally {
    await context.close();
  }
}
try {
  await preview.start(base);
  browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
    headless: true,
    env: { ...process.env, TMPDIR: '/proc/' + process.pid + '/cwd' },
    args: ['--disable-background-networking', '--disable-sync'],
  });
  log({
    case: 'base',
    node: process.version,
    next: req('next/package.json').version,
    chromium: browser.version(),
    build: readFileSync(join(root, 'apps/frontend/.next/BUILD_ID'), 'utf8').trim(),
  });
  await monthEdges();
  for (const width of [1440, 1026, 1025, 390]) await preferences(width);
  for (const x of samples) await presets(x);
  for (const machine of ['UTC', 'Europe/Berlin']) {
    await presets(samples[4], 'post-only', machine);
    await presets(samples[4], 'both', machine);
  }
  for (const x of samples) {
    await probe(x);
    await probe(x, x[0]);
  }
  assert.deepEqual(
    { writes, foreign, issues, escapes },
    { writes: 0, foreign: 0, issues: 0, escapes: 0 },
  );
  log({ case: 'finish', writes, foreign, issues, escapes });
} finally {
  await browser?.close();
  await preview.stop();
  sink.close();
}
