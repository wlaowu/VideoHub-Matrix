/** Exercise real date helpers at every UTC minute, independently of React and HTTP. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const path = fileURLToPath(new URL('../../../server/', import.meta.url));
const require = createRequire(path + 'package.json');
require('ts-node').register({
  project: path + 'apps/frontend/tsconfig.json',
  transpileOnly: true,
  moduleTypes: { '**': 'cjs' },
  compilerOptions: { module: 'CommonJS', jsx: 'react-jsx' },
});
const {
  newDayjs,
  setUserTimezone,
  fromUtc,
} = require('./apps/frontend/src/components/layout/set.timezone.tsx');
for (const [zone, day, next, min, missing, repeated] of [
  ['America/New_York', '2026-03-08', '2026-03-09', 1380, 0, 60],
  ['America/New_York', '2026-11-01', '2026-11-02', 1500, 60, 0],
  ['Europe/Berlin', '2026-03-29', '2026-03-30', 1380, 0, 60],
  ['Europe/Berlin', '2026-10-25', '2026-10-26', 1500, 60, 0],
  ['Asia/Shanghai', '2026-03-08', '2026-03-09', 1440, 0, 0],
]) {
  setUserTimezone(zone);
  const at = newDayjs(day),
    to = newDayjs(next);
  const dayMs = to.valueOf() - at.valueOf();
  assert.equal(dayMs, min * 60000);
  // calendar.tsx:590-604 and 822-829
  const cells = Array.from({ length: 24 }, (_, hour) => {
    const date = at.hour(hour).startOf('hour');
    return [date.startOf('hour').valueOf(), date.endOf('hour').valueOf()];
  });
  const matches = (t) => cells.filter(([start, end]) => t >= start && t < end).length;
  const hits = [0, 0, 0];
  let missingEndMs = 0;
  for (let pos = at.valueOf(); pos < to.valueOf(); pos += 60000) {
    assert.equal(fromUtc(new Date(pos)).format('YYYY-MM-DD'), day);
    hits[matches(pos)]++;
    if (fromUtc(new Date(pos)).minute() === 59 && matches(pos + 59999) === 0) missingEndMs++;
  }
  const end = at.endOf('day').utc().format();
  const lost = to.valueOf() - 1 - Date.parse(end);
  console.log(
    JSON.stringify({
      zone,
      day,
      minutes: min,
      miss: hits[0],
      once: hits[1],
      twice: hits[2],
      excludedHourEndInstants: missingEndMs,
      omittedTailMs: lost,
    }),
  );
  assert.equal(hits[0], missing);
  assert.equal(hits[2], repeated);
  assert.equal(lost, 999);
}
