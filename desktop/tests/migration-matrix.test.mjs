import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, root), 'utf8');
const matrix = JSON.parse(read('docs/migration/business-matrix.json'));

test('migration matrix has explicit implementations and acceptance gaps for every source entry', () => {
  assert.equal(matrix.operations.length, 48);
  assert.equal(matrix.source_cases.length, 156);
  assert.equal(matrix.additional_surfaces.length, 9);
  const handler = new Set(
    [...read('crates/desktop-shell/src/main.rs').matchAll(/\w+_commands::(\w+)/g)].map(
      (match) => match[1],
    ),
  );
  const gates = read(matrix.acceptance_gates_document);
  for (const group of [matrix.operations, matrix.source_cases]) {
    assert.equal(new Set(group.map((item) => item.id)).size, group.length);
    for (const item of group) {
      assert(item.source && item.target.length && item.verification.length, item.id);
      for (const file of [...item.target, ...item.verification]) assert(read(file).length, file);
    }
  }
  for (const operation of matrix.operations) {
    if (operation.operation === 'platform_configure') {
      // The user's UI correction explicitly confines this source operation to Rust.
      assert.equal(operation.exposure, 'backend-only');
      assert.equal(operation.ipc_command, null);
      assert.equal(operation.ui, null);
      assert.equal(handler.has(operation.operation), false);
      assert(read(operation.change_requirement).includes('平台连接封装底层'));
    } else {
      assert(handler.has(operation.ipc_command), operation.id);
      assert(read(operation.ui).length, operation.ui);
    }
    assert(operation.acceptance_note, operation.id);
    assert.equal(operation.status === 'verified', operation.remaining_gates.length === 0);
  }
  for (const item of [...matrix.operations, ...matrix.additional_surfaces]) {
    assert.equal(item.implementation_status, 'implemented');
    for (const gate of item.remaining_gates) assert(gates.includes(`| ${gate} |`), gate);
  }
  for (const sourceCase of matrix.source_cases) {
    const source = sourceCase.target.map(read).join('\n');
    assert(sourceCase.test_names?.length, sourceCase.id);
    for (const name of sourceCase.test_names) {
      assert(source.includes(name), `${sourceCase.id}: missing mapped test ${name}`);
    }
  }
});
