import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const directory = new URL('../docs/integration/', import.meta.url);
const manifest = JSON.parse(
  fs.readFileSync(new URL('publisher-openapi-snapshots.json', directory), 'utf8'),
);

test('frozen Publisher OpenAPI exports retain their received byte identity', () => {
  for (const snapshot of manifest.snapshots) {
    assert.match(
      snapshot.file,
      /^publisher-billing-v1[-.a-z0-9]*-openapi\.json$|^publisher-billing-v1-openapi\.json$/,
    );
    const bytes = fs.readFileSync(new URL(snapshot.file, directory));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), snapshot.sha256, snapshot.file);
    assert.doesNotThrow(() => JSON.parse(bytes.toString('utf8')), snapshot.file);
  }
});

test('current received Publisher contract declares formats 1 through 5 and both material modes', () => {
  const current = manifest.snapshots.find((snapshot) => snapshot.file === manifest.current);
  assert.ok(current);
  const contract = JSON.parse(fs.readFileSync(new URL(current.file, directory), 'utf8'));
  const formats = contract.paths['/api/v5/products/publisher/billing/formats'].get;
  assert.deepEqual(
    formats.parameters.find((parameter) => parameter.name === 'version').schema.enum,
    ['1', '2', '3', '4', '5'],
  );
  const data = contract.components.schemas.FormatsV5.properties.data;
  assert.equal(data.properties.version.const, 5);
  assert.equal(data.properties.materialModesVersion.const, 1);
  assert.equal(data.properties.textReferenceImages.const, true);
  assert.deepEqual(data.properties.textFormats.items.enum, [
    'source_description_v1',
    'source_materials_v1',
  ]);
  for (const action of ['quote', 'execute', 'status']) {
    assert.ok(contract.paths[`/api/v5/products/publisher/billing/ai/${action}`].post);
  }
});
