import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeWorks, sampleIds, textId } from './identifiers.mjs';

test('T04 archived App and Web samples carry 40 rows and 26 distinct decimal strings', () => {
  const ids = sampleIds();
  assert.equal(ids.length, 40);
  const distinct = [...new Set(ids)];
  assert.equal(distinct.length, 26);
  for (const id of distinct) {
    assert.match(id, /^[0-9]{19}$/);
    assert.notEqual(String(Number(id)), id, 'lossy control must change every sample');
  }
});

test('T04 adjacent integers must survive the original JSON token and keep leading zeroes', () => {
  const raw = '{"rows":[{"id":9007199254740992},{"id":9007199254740993},{"id":"00123"}]}';
  const lossy = JSON.parse(raw).rows;
  assert.equal(lossy[0].id, lossy[1].id);
  assert.deepEqual(decodeWorks(raw), ['9007199254740992', '9007199254740993', '00123']);
  assert.throws(() => textId(lossy[1].id), /Invalid work ID/);
});

test('T04 malformed, coerced and scientific IDs fail without reflecting the input', () => {
  for (const value of ['1e20', '"1.23E+20"', '1.0', '-1', '" 12"', 'null', 'true', '{}', '""']) {
    assert.throws(() => decodeWorks('{"rows":[{"id":' + value + '}]}'), /^Error: Invalid work ID$/);
  }
  assert.throws(() => decodeWorks('{"rows":[{}]}'), /Invalid work ID/);
  assert.throws(() => decodeWorks('{"private":"FAKE_SECRET",}'), /^Error: Invalid work sample$/);
});
