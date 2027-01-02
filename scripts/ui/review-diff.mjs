// Compare the two complete sets of unmodified browser PNGs. Real clocks are reported
// separately; their pixels remain in the raw count and in the original files.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
const sharp = createRequire(new URL('../../server/package.json', import.meta.url))('sharp');
const [desktop, web, run = ''] = process.argv.slice(2);
assert.match(run, /^(?:[a-z0-9-]+)?$/);
const root = resolve('artifacts/ui-review', run);
for (const name of [desktop, web]) assert.match(name, /^iteration-\d+$/);
const images = (dir, prefix) =>
  readdirSync(join(root, dir))
    .filter(
      (name) =>
        name.startsWith(prefix + '-') &&
        !name.startsWith('desktop-debug-') &&
        name.endsWith('.png'),
    )
    .sort();
const read = (dir, file) => JSON.parse(readFileSync(join(root, dir, file), 'utf8'));
const clocks = new Map();
for (const dir of ['after', web]) {
  const result = read(dir, 'web-results.json');
  assert.ok(result.complete && result.full && !result.errors.length && !result.violations.length);
  clocks.set(
    dir,
    new Map(
      result.screens.filter((s) => s.screenshot).map((s) => ['web-' + s.label + '.png', s.clock]),
    ),
  );
}
assert.equal(read('after', 'web-results.json').engine, read(web, 'web-results.json').engine);
assert.deepEqual(
  read('after', 'web-results.json').rasterFlags,
  read(web, 'web-results.json').rasterFlags,
);
assert.equal(
  read('after', 'desktop-report.json').browser,
  read(desktop, 'desktop-report.json').browser,
);
async function compare(a, b, file) {
  const first = readFileSync(join(root, a, file)),
    second = readFileSync(join(root, b, file));
  if (first.equals(second)) return { file, identical: true, changed: 0, outsideClock: 0 };
  const [x, y] = await Promise.all(
    [first, second].map((image) =>
      sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    ),
  );
  const { width, height } = x.info;
  if (width !== y.info.width || height !== y.info.height) return { file, sizeChanged: true };
  const clock = clocks.get(a)?.get(file);
  const otherClock = clocks.get(b)?.get(file);
  const stable = clock && otherClock && clock.every((value, index) => value === otherClock[index]);
  let left = width,
    top = height,
    right = 0,
    bottom = 0,
    changed = 0,
    outsideClock = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    if (x.data.readUInt32LE(i) === y.data.readUInt32LE(i)) continue;
    changed++;
    const col = (i / 4) % width,
      row = Math.floor(i / 4 / width);
    if (!stable || col < clock[0] || row < clock[1] || col > clock[2] || row > clock[3])
      outsideClock++;
    left = Math.min(left, col);
    top = Math.min(top, row);
    right = Math.max(right, col);
    bottom = Math.max(bottom, row);
  }
  return {
    file,
    identical: changed === 0,
    changed,
    outsideClock,
    bounds: changed ? [left, top, right, bottom] : null,
  };
}
const report = {};
for (const [platform, repeat] of [
  ['desktop', desktop],
  ['web', web],
]) {
  const files = images('after', platform);
  assert.ok(files.length > 0);
  assert.deepEqual(files, images(repeat, platform), 'missing or unexpected screenshot');
  const before = [],
    verification = [];
  for (const file of files) {
    if (existsSync(join(root, 'before', file))) before.push(await compare('before', 'after', file));
    verification.push(await compare('after', repeat, file));
  }
  const totals = {
    screens: files.length,
    paired: before.length,
    changed: before.filter((d) => d.changed || d.sizeChanged).length,
    exact: verification.filter((r) => r.identical).length,
    clockOnly: verification.filter((r) => r.changed && r.outsideClock === 0).length,
    other: verification.filter((r) => r.outsideClock || r.sizeChanged).length,
  };
  report[platform] = { repeat, totals, before, verification };
  console.log(platform, totals);
}
mkdirSync(join(root, 'comparison'), { recursive: true });
writeFileSync(join(root, 'comparison', 'pixels.json'), JSON.stringify(report, null, 2) + '\n');
for (const { totals } of Object.values(report))
  assert.equal(totals.other, 0, 'inspect non-clock differences in comparison/pixels.json');
