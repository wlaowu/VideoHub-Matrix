// Run from the repository root. Only parse the source tree, never load the editor.
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const file = 'docs/08-测试与验收/阶段审计/PM-20261228-006/复验/04/metrics.mjs';
const base = 'server/apps/frontend/src/components/';
const source = base + 'launches/calendar.tsx',
  target = base + 'new-launch/add.edit.modal.tsx';
for (const mode of ['source', 'strip-types']) {
  const output = execFileSync(
    process.execPath,
    [file, ...(mode === 'source' ? [] : ['--strip-types'])],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  const graph = JSON.parse(output);
  const entry = graph.roots.find((r) => r.root.endsWith('/launches/page.tsx'));
  assert.ok(entry);
  assert.ok(graph.nodes[source].edges.includes(target));
  function walk(drop) {
    const seen = new Set([entry.root]);
    for (const path of seen) {
      for (const next of graph.nodes[path].edges) {
        if (drop && path === source && next === target) continue;
        seen.add(next);
      }
    }
    return {
      files: seen.size,
      editor: seen.has(target),
      originalGroupsFullyReachable: entry.cycles.filter((g) => g.every((v) => seen.has(v))).length,
    };
  }
  const original = walk(false),
    withoutEditorEdge = walk(true);
  assert.equal(original.files, entry.files);
  assert.equal(original.editor, true);
  const text = readFileSync(source, 'utf8');
  console.log(
    JSON.stringify({
      mode,
      entry: entry.root,
      source,
      target,
      original,
      withoutEditorEdge,
      hasDynamicImport: text.includes(
        "import('@gitroom/frontend/components/new-launch/add.edit.modal')",
      ),
      scope: 'Counterfactual local import reachability only. No inference about runtime chunks.',
    }),
  );
}
