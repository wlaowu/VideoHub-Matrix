// Reuse the actual ListView grouping callback only. No HTTP operations or disk writes.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { runInNewContext } = require('node:vm');
const req = createRequire(resolve('server/package.json'));
const ts = req('typescript');
const dayjs = req('dayjs');
dayjs.extend(req('dayjs/plugin/utc'));
const path = 'server/apps/frontend/src/components/launches/calendar.tsx';
const file = ts.createSourceFile(
  path,
  readFileSync(path, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const callbacks = [];
function visit(n) {
  if (
    ts.isVariableDeclaration(n) &&
    n.name.getText(file) === 'groupedPosts' &&
    n.initializer?.expression?.getText(file) === 'useMemo'
  )
    callbacks.push(n.initializer.arguments[0].getText(file));
  ts.forEachChild(n, visit);
}
visit(file);
assert.equal(callbacks.length, 1);
const compiled = ts.transpileModule('(' + callbacks[0] + ')()', {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const group = (listPosts) =>
  runInNewContext(compiled, { listPosts, fromUtc: (s) => dayjs.utc(s) }, { timeout: 2000 });
const rows = Array.from({ length: 201 }, (_, i) => ({
  id: i + 1,
  publishDate: new Date(Date.UTC(2026, 10, 6) - i * 86400000).toISOString(),
  state: 'PUBLISHED',
}));
const presented = [];
for (let i = 0; i < rows.length; i += 100) {
  const slice = rows.slice(i, i + 100);
  const keys = group(slice).flatMap(([, posts]) => posts.map((item) => item.id));
  assert.equal(keys.length, slice.length);
  presented.push(...keys);
}
assert.equal(new Set(presented).size, 201);
const original = rows.map((row) => row.id);
const expected = JSON.stringify(original);
const seam = (values) => [values[0], values[99], values[100], values[199], values[200]];
console.log(
  JSON.stringify({
    case: 'published_order',
    input: '201 distinct UTC days, descending time, page size 100',
    inputRanks: seam(original),
    presentedRanks: seam(presented),
    sameOrder: JSON.stringify(presented) === expected,
    uniqueIds: new Set(presented).size,
    scope: 'ListView grouping callback; not an end-to-end browser result',
  }),
);
// Compare continuation rules in a deterministic synthetic descending-time list.
const head = original.slice(0, 100);
for (const [change, live] of [
  ['unchanged', original],
  ['insert_at_top', [0, ...original]],
  ['remove_first', original.slice(1)],
  ['move_last_to_top', [201, ...original.slice(0, -1)]],
]) {
  const offset = [...head, ...live.slice(100)];
  const after = live.indexOf(head.at(-1));
  const continuation = [...head, ...live.slice(after + 1)];
  const counts = (sequence) => ({
    missing: original.filter((id) => !sequence.includes(id)).length,
    duplicates: sequence.length - new Set(sequence).size,
  });
  console.log(
    JSON.stringify({
      case: 'simulation_only',
      change,
      relativeTo: 'first-page membership',
      offset: counts(offset),
      afterLastSeen: counts(continuation),
    }),
  );
}
