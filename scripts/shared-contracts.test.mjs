import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

// Keep the inventory independent of the implementation. Never mutate the real fixtures.
const names = [
  'ai-text-formats-v1',
  'material-modes-v1',
  'material-topic-budget-v1',
  'resource-library-cache-v1',
  'source-cleanup-projection-v1',
  'source-cleanup-v2',
  'source-cleanup-v3',
  'workstation-v1',
  'powertokens-v1',
  'collection-v1',
];

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'matrix-contracts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, 'scripts', 'check-shared-contracts.mjs');
  mkdirSync(dirname(script));
  copyFileSync(new URL('./check-shared-contracts.mjs', import.meta.url), script);
  const pairs = names.map((name) => {
    const file = name + '.json';
    const paths = [
      join(root, 'desktop/contracts', name.startsWith('material-') ? '' : 'fixtures', file),
      join(root, 'server/contracts/fixtures', file),
    ];
    for (const target of paths) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify({ name, title: '样例' }));
    }
    return paths;
  });
  function run() {
    const child = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
    if (child.error) throw child.error;
    return child;
  }
  return { run, pairs, root };
}

test('each registered pair rejects byte drift even for equivalent JSON', (t) => {
  const { run, pairs } = sandbox(t);
  assert.equal(run().status, 0);
  for (const [i, [, file]] of pairs.entries()) {
    const value = JSON.stringify({ name: names[i], title: '样例' });
    writeFileSync(file, value + '\n');
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /fixture drift/);
    assert.ok(result.stderr.includes(names[i]));
    writeFileSync(file, value);
  }
  assert.equal(run().status, 0);
});

for (const [reason, content] of [
  ['JSON', '{"example":"SENSITIVE_SENTINEL",}'],
  ['UTF-8', Buffer.from([0x22, 0xff, 0x22])],
]) {
  test('rejects matching invalid ' + reason + ' without printing the input', (t) => {
    const { run, pairs } = sandbox(t);
    for (const file of pairs[0]) writeFileSync(file, content);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid UTF-8 JSON/);
    assert.doesNotMatch(result.stderr, /SENSITIVE_SENTINEL/);
  });
}

test('a linked parent cannot substitute a fixture tree', (t) => {
  const { run, pairs, root } = sandbox(t);
  const parent = dirname(pairs[0][1]);
  const moved = join(root, 'alternative');
  renameSync(parent, moved);
  symlinkSync(moved, parent, 'junction');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Symlink forbidden/);
});

test('a directory cannot replace a regular contract file', (t) => {
  const { run, pairs } = sandbox(t);
  const file = pairs[1][0];
  rmSync(file);
  mkdirSync(file);
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Expected regular file/);
});

test('A4 · shared station, assignment, discovery and recovery examples form consistent traces', () => {
  const load = (name) =>
    JSON.parse(
      readFileSync(
        new URL('../desktop/contracts/fixtures/' + name + '-v1.json', import.meta.url),
        'utf8',
      ),
    );
  const station = load('workstation');
  const { workstation, creators, assigned, discovery, noGrant, recovery } = load('collection');
  assert.deepEqual(workstation.register.request, { version: 1 });
  assert.deepEqual(workstation.sync.response.assignment, station.assignment);
  assert.deepEqual(creators.claim.response.assignment, station.assignment);
  assert.equal(workstation.heartbeat.response.sessionId, station.station.sessionId);
  const { authorize, receipt, receiptLookup, pageSha256 } = assigned;
  assert.equal(authorize.request.assignmentId, station.assignment.assignmentId);
  assert.equal(authorize.request.params.creatorUid, station.assignment.creatorUid);
  assert.equal(authorize.request.requestId, authorize.response.requestId);
  for (const key of ['orderId', 'executionId']) {
    assert.equal(authorize.response[key], receipt.request[key]);
    assert.equal(receipt.request[key], receipt.response[key]);
  }
  assert.equal(recovery.request.previousExecutionId, authorize.response.executionId);
  assert.equal(recovery.grant.orderId, authorize.response.orderId);
  assert.equal(receiptLookup.response.pageSha256, pageSha256);
  const { hasMore, items, nextPosition } = receipt.request;
  const json = JSON.stringify({ hasMore, items, nextPosition });
  assert.equal(createHash('sha256').update(json).digest('hex'), pageSha256);
  assert.deepEqual(receipt.response.nextPosition, nextPosition);
  const { concurrent } = discovery;
  assert.equal(concurrent.response.orderId, discovery.authorize.response.orderId);
  assert.equal(concurrent.response.decision, 'WAIT');
  assert.equal('executionId' in concurrent.response, false);
  assert.equal('assignmentId' in discovery.authorize.request, false);
  assert.notEqual(concurrent.request.requestId, discovery.authorize.request.requestId);
  for (const { status, response } of noGrant) {
    assert.ok(
      status !== 201 ||
        response.version !== 1 ||
        response.decision !== 'GRANTED' ||
        !response.executionId,
    );
  }
});

test('A4 · both adapters share failure receipts, terminal pages, charged ACKs and V5 positions', () => {
  const { assigned, edge, recovery } = JSON.parse(
    readFileSync(
      new URL('../desktop/contracts/fixtures/collection-v1.json', import.meta.url),
      'utf8',
    ),
  );
  assert.ok(edge, 'A4 boundary samples required');
  const { timeout, terminal, v5, charged, rateLimited, missing, invalid } = edge;
  assert.equal(timeout.request.error, 'READ_TIMEOUT');
  assert.equal(timeout.request.executionId, recovery.request.previousExecutionId);
  assert.equal(timeout.response.billing, 'REVIEW');
  assert.equal(timeout.response.result, 'ACK');
  assert.equal(rateLimited.request.error, '429');
  assert.ok(Number.isFinite(Date.parse(rateLimited.request.retryAt)));
  for (const entry of [timeout, rateLimited, terminal]) {
    assert.equal(entry.status, 200);
    for (const k of ['receiptId', 'orderId', 'executionId'])
      assert.equal(entry.request[k], entry.response[k]);
    assert.equal('errorCode' in entry.request, false);
  }
  assert.equal(terminal.request.hasMore, false);
  assert.equal(terminal.request.nextPosition, null);
  assert.equal(terminal.response.nextPosition, null);
  assert.equal(charged.billing, 'CHARGED');
  assert.equal(charged.receiptId, assigned.receipt.request.receiptId);
  assert.equal(missing.status, 404);
  assert.equal(missing.response.code, 'NOT_FOUND');
  const before = v5.request.position,
    after = v5.page.nextPosition;
  assert.equal(before.page, '1');
  assert.equal(after.page, '2');
  for (const k of ['offset', 'search_id', 'backtrace']) assert.equal(typeof before[k], 'string');
  assert.equal(typeof invalid.numericPosition.page, 'number');
  assert.equal(invalid.legacyTimeout.errorCode, 'READ_TIMEOUT');
  assert.notEqual(invalid.terminalPosition.nextPosition, null);
  assert.equal(invalid.terminalPosition.hasMore, false);
});

test('PM-20261227-008 · discovery, assigned pages, resume and the shared directory agree', () => {
  const { catalog, assigned, creators } = JSON.parse(
    readFileSync(
      new URL('../desktop/contracts/fixtures/collection-v1.json', import.meta.url),
      'utf8',
    ),
  );
  assert.ok(catalog, 'catalog samples required');
  const { profile, first, last, view } = catalog;
  const identity = profile.page.items[0];
  const key = first.intent.params;
  assert.equal(new URL(catalog.homepage).pathname, '/user/' + key.secUserId);
  assert.equal(profile.intent.scope, 'discovery');
  assert.equal(profile.intent.endpoint, 'mock.creator.profile');
  assert.deepEqual(profile.intent.params, { platform: 'douyin', secUserId: key.secUserId });
  assert.equal('assignmentId' in profile.intent, false);
  assert.equal(profile.page.hasMore, false);
  assert.equal(profile.page.nextPosition, null);
  assert.equal(identity.creatorUid, creators.claim.request.creatorUid);
  assert.equal(identity.secUserId, key.secUserId);
  assert.notEqual(identity.creatorUid, key.secUserId);
  assert.equal(key.creatorUid, identity.creatorUid);
  assert.equal(first.intent.position.cursor, '0');
  assert.equal(first.page.hasMore, true);
  assert.match(first.page.nextPosition.cursor, /^0\d+$/);
  assert.deepEqual(last.intent.position, first.page.nextPosition);
  assert.notEqual(first.intent.requestId, last.intent.requestId);
  assert.equal(last.page.hasMore, false);
  assert.equal(last.page.nextPosition, null);
  const byId = new Map();
  for (const { intent, page } of [first, last]) {
    assert.deepEqual(intent.params, key);
    assert.equal(intent.scope, 'assigned');
    assert.equal(intent.assignmentId, assigned.authorize.request.assignmentId);
    assert.equal(intent.endpoint, 'mock.catalog.page');
    assert.ok(page.items.length > 0 && page.items.length <= 20);
    for (const item of page.items) {
      assert.equal(typeof item.workId, 'string');
      assert.match(item.workId, /^\d+$/);
      assert.ok(item.episode === null || Number.isSafeInteger(item.episode));
      assert.ok(item.mixId === null || typeof item.mixId === 'string');
      assert.ok(Number.isSafeInteger(item.durationMs) && item.durationMs > 0);
      assert.equal(new Date(item.publishedAt).toISOString(), item.publishedAt);
      byId.set(item.workId, item);
    }
  }
  assert.equal(first.page.items.at(-1).episode, null);
  assert.deepEqual(first.page.items.at(-1), last.page.items[0]);
  assert.equal(view.status, 'COMPLETE');
  assert.equal(view.pages, 2);
  assert.deepEqual(view.items, [...byId.values()]);
  assert.equal(view.items[0].workId, assigned.receipt.request.items[0].workId);
  assert.equal(view.secUserId, key.secUserId);
});

test('PM-008 · catalog recovery fixtures distinguish stalled pages, overlap, invalid fields and transfer', () => {
  const { catalog } = JSON.parse(
    readFileSync(
      new URL('../desktop/contracts/fixtures/collection-v1.json', import.meta.url),
      'utf8',
    ),
  );
  const { first, last, checks } = catalog;
  assert.ok(checks, 'receipt and transfer regressions required');
  assert.equal(checks.moved.position.cursor, first.page.nextPosition.cursor);
  assert.notEqual(checks.moved.assignmentId, first.intent.assignmentId);
  assert.deepEqual(checks.moved.params, first.intent.params);
  assert.equal(checks.changed.workId, first.page.items[1].workId);
  assert.equal(checks.changed.episode, 12);
  assert.equal(first.page.items[1].episode, null);
  assert.notEqual(checks.changed.title, first.page.items[1].title);
  assert.equal(checks.stalled.hasMore, true);
  assert.notDeepEqual(checks.stalled.nextPosition, first.page.nextPosition);
  const ids = (page) => new Set(page.items.map((i) => i.workId));
  assert.deepEqual(ids(checks.stalled), ids(first.page));
  assert.notDeepEqual(ids(last.page), ids(first.page));
  assert.equal(checks.newBatch.params.secUserId, catalog.profile.intent.params.secUserId);
  assert.notEqual(checks.newBatch.batchId, catalog.profile.intent.batchId);
  assert.deepEqual(checks.invalid, [
    { durationMs: 2147483648 },
    { episode: 2147483648 },
    { title: '题目\u0000尾部' },
    { title: '   ' },
    { title: '\u0085' },
    { title: '\ufeff' },
    { title: '\u0085\ufeff' },
  ]);
});

test('01-01 v5 · 设备证明和分配快照共用同一条可复验轨迹', () => {
  const station = JSON.parse(
    readFileSync(
      new URL('../server/contracts/fixtures/workstation-v1.json', import.meta.url),
      'utf8',
    ),
  );
  const p = station.pairing;
  assert.ok(p, 'missing pairing fixture');
  const { apply, challenge, complete, assignments, heartbeat, change } = p;
  for (const step of [apply, challenge, complete, heartbeat, assignments]) {
    assert.equal(step.request.version, 1);
    assert.equal(step.response.version, 1);
  }
  assert.equal(apply.response.state, 'PENDING');
  assert.match(apply.response.code, /^\d{6}$/);
  assert.deepEqual(Object.keys(apply.response).sort(), [
    'code',
    'expiresAt',
    'requestId',
    'state',
    'version',
  ]);
  assert.equal(apply.response.requestId, apply.request.requestId);
  assert.equal(challenge.response.requestId, apply.request.requestId);
  assert.equal(challenge.response.loginId, challenge.request.loginId);
  const { organizationId, requestId, publicKey, loginId, nonce, signature } = complete.request;
  assert.deepEqual(challenge.request, {
    version: 1,
    organizationId,
    requestId,
    publicKey,
    loginId,
  });
  assert.equal(organizationId, station.organizationId);
  assert.equal(apply.request.publicKey, publicKey);
  assert.equal(nonce, challenge.response.nonce);
  const input = Buffer.from(
    ['VideoHub-Matrix/workstation/v1', organizationId, requestId, publicKey, loginId, nonce].join(
      '\n',
    ),
  );
  assert.equal(input.toString('base64url'), p.payloadBase64url);
  assert.equal(Buffer.from(publicKey, 'base64url').length, 32);
  assert.equal(Buffer.from(nonce, 'base64url').length, 32);
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: publicKey } });
  const bytes = Buffer.from(signature, 'base64url');
  assert.equal(bytes.length, 64);
  assert.ok(verify(null, input, key, bytes));
  assert.equal(verify(null, Buffer.concat([input, Buffer.from('\n')]), key, bytes), false);
  for (const step of [complete, heartbeat, assignments]) {
    assert.equal(step.response.workstationId, station.station.workstationId);
    assert.equal(step.response.sessionId, station.station.sessionId);
  }
  assert.deepEqual(assignments.response.assignments, [station.assignment]);
  assert.equal(heartbeat.response.revision, assignments.response.revision);
  assert.equal(change.scope, 'assignments');
  assert.ok(BigInt(change.revision) > BigInt(assignments.response.revision));
  assert.equal(p.afterTransfer.revision, change.revision);
  assert.deepEqual(p.afterTransfer.assignments, []);
});

test('01-03 · 发现、导入、缺口查单、隔离与接手样例可交叉核验', () => {
  const { scope18: s } = JSON.parse(
    readFileSync(
      new URL('../desktop/contracts/fixtures/collection-v1.json', import.meta.url),
      'utf8',
    ),
  );
  assert.ok(s, 'missing first 18 discovery contract');
  assert.equal(s.batch.path, 'creators/imports');
  assert.equal(s.batch.request.format, 'ROWS');
  assert.equal(s.batch.request.mode, 'DISCOVER');
  assert.deepEqual(
    s.batch.request.rows.map((r) => r.line),
    s.batch.response.rows.map((r) => r.line),
  );
  const [row, duplicate, ambiguous] = s.batch.response.rows;
  assert.equal(duplicate.duplicateOf, row.line);
  assert.equal(ambiguous.state, 'CHOOSE');
  assert.equal(s.confirm.request.creatorUid, row.candidates[0].creatorUid);
  assert.equal(s.confirm.request.batchId, s.batch.request.batchId);
  assert.notEqual(s.claim.request.batchId, s.confirm.request.batchId);
  assert.equal(s.claim.request.creatorUid, s.confirm.request.creatorUid);
  assert.equal(s.priority.request.workId, s.hits[0].workId);
  assert.ok(s.hits.every((h) => h.creatorUid === s.claim.request.creatorUid));
  assert.equal(new Set(s.hits.map((h) => h.workId)).size, 2);
  const canonical = (v) =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, canonical(v[key])]),
        )
      : v;
  const hash = (v) =>
    createHash('sha256')
      .update(JSON.stringify(canonical(v)))
      .digest('hex');
  assert.equal(s.gap.lookup.pageSha256, hash(s.gap.page));
  assert.deepEqual(s.gap.lookup.nextPosition, s.gap.page.nextPosition);
  assert.equal(s.mixed.items.length, 20);
  assert.deepEqual(
    s.mixed.ack.isolated.map((x) => x.itemIndex),
    [7],
  );
  const kept = s.mixed.items.filter((x, i) => !s.mixed.ack.isolated.some((r) => r.itemIndex === i));
  assert.equal(kept.length, s.mixed.ack.accepted);
  assert.equal(
    s.mixed.ack.pageSha256,
    hash({ items: kept, hasMore: true, nextPosition: s.mixed.ack.nextPosition }),
  );
  assert.deepEqual(
    s.release.request.assignments.map((r) => r.assignmentId),
    s.release.response.results.map((r) => r.assignmentId),
  );
  assert.ok(
    !s.release.response.results.some((r) => r.state === 'RELEASED' && r.assignmentId === 'held-2'),
  );
  assert.equal(s.queue.request.kind, 'CREATOR');
  assert.equal(s.review.request.outcome, 'FILTERED');
  assert.equal(s.review.request.blocked, undefined);
});
