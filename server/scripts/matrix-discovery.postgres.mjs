// Only used by the disposable root-app runner (--discovery).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { wire, station } from './matrix-collection.fixture.mjs';
import { device } from './matrix-workstation.cases.mjs';
const org = station.organizationId;
const root = '/api/account/v1/';
const admin = '/matrix/collection/';
const v = { version: 1 };
const uid = '0009000789012345678912',
  platform = 'douyin';
const handle = '000123';
const key = { platform, creatorUid: uid };
const secUserId = 'Case_user_1';
const workId = '000995541234567890912';
const raw = 'https://www.douyin.com/video/' + workId;
const actor = (s) => ({ authorization: 'Bearer ' + s.accessToken });
export async function discovery(lab) {
  const { db, operator, accountId, enroll, expect, request } = lab;
  const a = await enroll(device('发现甲')),
    b = await enroll(device('发现乙'));
  await db.matrixSourceAccount.update({
    where: { id: accountId },
    data: { accountRate: 300, endpointRate: 200, price: null },
  });
  const web = (path, body, status = 200, h = operator) => expect(admin + path, body, h, status);
  const call = (path, body, status = 200, s = a) => expect(root + path, body, actor(s), status);
  const grant = (q, status = 201, s = a) => call('collection/authorize', q, status, s);
  const send = (g, status = 200, s = a) =>
    call(
      'collection/dispatch',
      {
        ...v,
        requestId: g.requestId,
        orderId: g.orderId,
        executionId: g.executionId,
        keyVersion: g.keyVersion,
        provider: 'mock',
      },
      status,
      s,
    );
  const issue = async (q, s = a) => {
    const g = await grant(q, 201, s);
    await send(g, 200, s);
    return g;
  };
  const body = (g, items, next = null) => ({
    ...v,
    orderId: g.orderId,
    executionId: g.executionId,
    requestId: g.requestId,
    receiptId: randomUUID(),
    outcome: 'PAGE',
    items,
    hasMore: next !== null,
    nextPosition: next,
  });
  const save = (r, status = 200, s = a) => call('collection/receipts', r, status, s);
  const search = (query) => ({
    ...wire.discovery.authorize.request,
    requestId: randomUUID(),
    params: { platform, query },
  });
  const profile = async (id, sec, name, user) => {
    const g = await issue({
      ...wire.catalog.profile.intent,
      requestId: randomUUID(),
      params: { platform, secUserId: sec },
    });
    const item = {
      platform,
      creatorUid: id,
      secUserId: sec,
      displayName: name,
      source: 'IMPORT',
      handle: user,
    };
    await save(body(g, [item]));
  };
  const statuses = [];
  for (const [url, data, auth] of [
    [admin + 'discovery', undefined, operator],
    [root + 'creators/policy', undefined, actor(a)],
    [
      root + 'creators/imports',
      { ...v, format: 'TXT', content: handle, batchId: 'first' },
      actor(a),
    ],
    [admin + 'moderation', {}, operator],
    [admin + 'strategy', {}, operator],
  ])
    statuses.push((await request(url, data, auth)).status);
  console.log('discovery policy import moderation strategy', statuses);
  assert.deepEqual(statuses, [200, 200, 200, 400, 400]);
  const ctx = { ...lab, a, b, web, call, grant, send, issue, body, save, search, profile };
  if (process.argv.includes('--profile-discovery')) {
    const { profileDiscovery } = await import('./matrix-profile.discovery.mjs');
    return profileDiscovery(ctx);
  }
  if (process.argv.includes('--tracking')) {
    const { verifyTracking } = await import('./matrix-discovery.tracking.mjs');
    return verifyTracking(ctx);
  }
  if (process.argv.includes('--scope18')) {
    await verifyShared(ctx);
    const { verifyCatalogSafety, verifyFileParts } = await import('./matrix-discovery.safety.mjs');
    await verifyFileParts(ctx);
    return verifyCatalogSafety(ctx);
  }
  await sources(ctx);
  await catalog(ctx);
  await imports(ctx);
  await remoteCandidates(ctx);
  await governance(ctx);
}
async function sources({ web, call, issue, body, save, search, claim, a, b, profile, db }) {
  const q = search('家庭'),
    g = await issue(q);
  const r = body(g, [{ ...key, source: 'SEARCH', workId }]);
  await save(r);
  await save(r);
  await call(
    'creators/claim',
    { ...wire.creators.claim.request, creatorUid: uid, source: 'HOT' },
    403,
  );
  const job = await call(
    'creators/claim',
    { ...wire.creators.claim.request, creatorUid: uid, source: 'SEARCH' },
    200,
    b,
  );
  assert.equal(job.result, 'OWNED_HERE');
  for (const [query, source] of [
    ['SIMILAR:00012', 'SIMILAR'],
    ['HOT:002', 'HOT'],
  ]) {
    const grant = await issue(search(query), b);
    await save(body(grant, [{ ...key, source, workId }]), 200, b);
  }
  await profile(uid, secUserId, '同名博主', handle);
  await profile('009903', 'Case_user_2', '同名博主', '000124');
  const row = await db.matrixSourceCreator.findFirstOrThrow({ where: key });
  assert.equal(row.firstStationId, a.workstationId);
  assert.equal(row.firstSource, 'SEARCH');
  const hits = await db.matrixCreatorSource.findMany({
    where: key,
  });
  assert.equal(hits.filter((h) => h.evidence).length, 4);
  assert.equal(hits.find((h) => h.source === 'SEARCH').evidence.keyword, '家庭');
  assert.equal(hits.find((h) => h.source === 'HOT').evidence.boardId, '002');
  assert.equal(hits.find((h) => h.source === 'SIMILAR').evidence.seedUid, '00012');
  assert.equal(hits.find((h) => h.source === 'IMPORT').evidence.secUserId, secUserId);
  const result = await web('discovery');
  const searchStats = result.stats.all.find((s) => s.source === 'SEARCH');
  assert.equal(searchStats.discovered, 1);
  assert.equal(searchStats.actualUsdMicros, null);
  const confirmPrice = async (data) =>
    db.matrixSourceAttempt.update({ where: { executionId: g.executionId }, data });
  await confirmPrice({ actual: 3000n });
  assert.equal(
    (await web('discovery')).stats.all.find((r) => r.source === 'SEARCH').actualUsdMicros,
    null,
  );
  await confirmPrice({ chargeEvidence: 'isolated-source', chargedAt: new Date() });
  assert.equal(
    (await web('discovery')).stats.all.find((r) => r.source === 'SEARCH').actualUsdMicros,
    '3000',
  );
  assert.equal(result.stats.all.find((s) => s.source === 'HOT').laterHits, 1);
  console.log('PASS .08/.21 核实四来源、首个贡献者、跨站认领不增加贡献、重复回执只计一次');
}
async function catalog({
  web,
  call,
  db,
  claim,
  b,
  body,
  save,
  grant,
  send,
  issue,
  base,
  restart,
  profile,
}) {
  const current = await claim(b, uid);
  const intent = (position) => ({
    ...wire.catalog.first.intent,
    assignmentId: current.assignmentId,
    params: { ...key, secUserId },
    requestId: randomUUID(),
    position: { cursor: position },
  });
  const q = intent('0'),
    g = await issue(q, b);
  const items = Array.from({ length: 20 }, (_, i) => ({ workId: '0090' + i }));
  items[0] = {
    workId,
    title: '原始标题 第3集',
    episode: 3,
    topics: ['短剧'],
    suggestWords: ['故事'],
    pinned: true,
    workType: 'VIDEO',
    homePosition: 27,
    mixId: '0001',
    mixName: '合集',
    mixPosition: 5,
  };
  const sourceDigest = 'sha256:' + 'a'.repeat(64);
  items[7] = { title: '缺少唯一标识', sourceDigest };
  const mixed = body(g, items, { cursor: '009' });
  // Fail the final receipt insert after the mixed projection was written.
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" ADD CONSTRAINT lab_fault CHECK ("receiptId" <> 'rollback-test')`;
  await save({ ...mixed, receiptId: 'rollback-test' }, 503, b);
  assert.equal(await db.matrixCatalogIssue.count(), 0);
  assert.equal(await db.matrixCatalogWork.count(), 0);
  assert.equal((await db.matrixCatalogProfile.findFirstOrThrow({ where: key })).catalogCursor, '0');
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" DROP CONSTRAINT lab_fault`;
  const ack = await save(mixed, 200, b);
  assert.equal(ack.quarantined, 1);
  assert.deepEqual(await save(mixed, 200, b), ack);
  assert.equal(await db.matrixCatalogWork.count(), 19);
  await restart();
  const rows = await web('works?uid=' + uid);
  assert.equal(rows.total, 19);
  assert.equal(rows.items[0].episode, 3);
  assert.equal(rows.items[0].mixPosition, 5);
  assert.equal(rows.items[0].homePosition, 27);
  assert.equal(rows.items[1].publishedAt, null);
  assert.equal(rows.items[1].title, null);
  const problems = await web('issues?uid=' + uid);
  assert.equal(problems.items.length, 1);
  assert.equal(problems.items[0].itemIndex, 7);
  await grant(intent('009'), 409, b);
  const pass = await web('moderation', { ...v, uid, revision: 0, action: 'PASS' });
  assert.equal(pass.screening, 'PASSED');
  const sameTitle = await issue(intent('009'), b);
  await save(
    body(sameTitle, [{ title: '缺少唯一标识', workId: '000075' }], { cursor: '010' }),
    200,
    b,
  );
  assert.equal(await db.matrixCatalogIssue.count({ where: { repairedAt: null } }), 1);
  const repair = await issue(intent('010'), b);
  const evidence = body(repair, [{ title: '缺少唯一标识', workId: '000076', sourceDigest }], {
    cursor: '011',
  });
  await save(evidence, 200, b);
  await save(evidence, 200, b);
  assert.equal(
    await db.matrixCatalogIssue.count({ where: { repairedAt: { not: null }, workId: '000076' } }),
    1,
  );
  assert.equal(await db.matrixCatalogWork.count({ where: { workId: '000076' } }), 1);
  const page2 = await issue(intent('011'), b);
  const allBad = body(page2, [{ workId: '009921' }]);
  const response = await fetch(base + root + 'collection/receipts', {
    method: 'POST',
    headers: { ...actor(b), 'content-type': 'application/json' },
    body: JSON.stringify(allBad).replace(
      '"workId":"009921"',
      '"workId":"009921","work\\u0049d":"009922"',
    ),
  });
  assert.equal(response.status, 200);
  const review = await response.json();
  assert.equal(review.billing, 'REVIEW');
  assert.equal(review.quarantined, 1);
  assert.equal(
    (await db.matrixCatalogProfile.findFirstOrThrow({ where: key })).catalogCursor,
    '011',
  );
  assert.equal((await web('issues?uid=' + uid)).items.length, 2);
  assert.equal(
    (await call('collection/requests/' + page2.requestId, undefined, 200, b)).decision,
    'REVIEW',
  );
  const user2 = '009903';
  const j = await claim(b, user2);
  const first = {
    ...intent('0'),
    assignmentId: j.assignmentId,
    params: { platform, creatorUid: user2, secUserId: 'Case_user_2' },
  };
  const initial = await issue(first, b);
  const receipt = await save(body(initial, []), 200, b);
  assert.equal(receipt.result, 'ACK');
  const p = await db.matrixCatalogProfile.findFirstOrThrow({ where: { creatorUid: user2 } });
  assert.equal(p.completion, 'NO_VISIBLE');
  assert.ok(p.lastCheckedAt);
  await db.matrixSourcePolicy.update({
    where: { organizationId: org },
    data: { batchId: 'batch-2' },
  });
  const reopened = { ...first, batchId: 'batch-2', requestId: randomUUID() };
  const inc = await issue(reopened, b);
  await save(body(inc, [{ workId }, { workId: '0099501' }]), 200, b);
  assert.equal(await db.matrixCatalogWork.count({ where: { creatorUid: user2 } }), 1);
  assert.equal(
    (
      await db.matrixCatalogProfile.findFirstOrThrow({ where: { creatorUid: user2 } })
    ).lastCheckedAt.getTime(),
    p.lastCheckedAt.getTime(),
  );
  assert.equal(
    (await db.matrixCatalogWork.findFirstOrThrow({ where: { workId } })).creatorUid,
    uid,
  );
  await db.matrixSourcePolicy.update({
    where: { organizationId: org },
    data: { batchId: 'batch-1' },
  });
  console.log('PASS .11–13 20 条中隔离 1 条、重复键全坏不翻页、重启、空末页和跨轮增量保留历史');
}
async function imports({ call, web, b, db, admin: login }) {
  const preview = (data) => call('creators/imports', data);
  const batch = {
    ...v,
    batchId: 'txt-1',
    format: 'TXT',
    content: [
      handle,
      '@同名博主',
      raw,
      'https://www.douyin.com/user/' + secUserId,
      handle,
      '1.23456789E+20',
      'https://invalid.test/user/not-valid',
    ].join('\r\n'),
  };
  const list = await preview(batch);
  assert.deepEqual(
    list.rows.map((r) => r.state),
    ['READY', 'CHOOSE', 'READY', 'READY', 'DUPLICATE', 'INVALID', 'INVALID'],
  );
  assert.equal(list.rows[0].candidates[0].creatorUid, uid);
  assert.equal(list.rows[1].candidates.length, 2);
  assert.equal(list.rows[2].value, workId);
  assert.deepEqual(await preview(batch), list);
  await call('creators/imports', { ...batch, content: 'other' }, 409);
  const confirm = { ...v, batchId: batch.batchId, line: 1, creatorUid: uid };
  await call('creators/confirm', confirm, 404, b);
  await call('creators/confirm', { ...confirm, line: 2, creatorUid: '001' }, 409);
  const ok = await call('creators/confirm', confirm);
  assert.equal(ok.state, 'EXISTS');
  assert.deepEqual(await call('creators/confirm', confirm), ok);
  await call('creators/confirm', { ...confirm, line: 5 });
  assert.equal((await preview(batch)).rows[4].raw, handle);
  const pack = zipSync({
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet><sheetData><row r="3"><c r="A3" t="s"><v>0</v></c></row><row r="4"><c r="A4"><v>1234567890123456789</v></c></row><row r="6"><c t="inlineStr" r="A6"><is><t>@同名博主</t></is></c></row></sheetData></worksheet>',
    ),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>000123</t></si></sst>'),
  });
  const excel = await preview({
    ...v,
    batchId: 'sheet-1',
    format: 'XLSX',
    content: Buffer.from(pack).toString('base64'),
  });
  assert.deepEqual(
    excel.rows.map((r) => [r.line, r.state]),
    [
      [3, 'READY'],
      [4, 'INVALID'],
      [6, 'CHOOSE'],
    ],
  );
  await call('creators/imports', { ...v, batchId: 'broken', format: 'XLSX', content: 'bad' }, 400);
  assert.equal(
    (await db.matrixAssignment.findFirstOrThrow({ where: key })).workstationId,
    b.workstationId,
  );
  console.log('PASS .03/.04 抖音号文本、同名候选、视频反查、原行、Excel 与 TXT、重放、异站拒绝');
}
async function governance({
  web,
  call,
  db,
  admin: login,
  operator,
  a,
  b,
  grant,
  send,
  issue,
  body,
  save,
  search,
}) {
  const policy = await call('creators/policy');
  assert.equal(policy.days, 60);
  const strategy = {
    ...policy,
    keywords: ['家庭', '古装'],
    similar: false,
    prompt: '只按授权样本核验',
  };
  await web('strategy', strategy, 403, { ...operator, 'x-matrix-csrf': '0' });
  const changed = await web('strategy', strategy);
  assert.equal(changed.revision, 1);
  await web('strategy', strategy, 409);
  assert.deepEqual(await call('creators/policy'), changed);
  await grant(search('SIMILAR:991'), 403);
  const restricted = await login('limited');
  await db.userOrganization.updateMany({
    where: { user: { email: 'limited@example.test' } },
    data: { role: 'USER', matrixOperator: true },
  });
  await web('discovery', undefined, 403, restricted);
  await web('moderation', { ...v, uid, revision: 1, action: 'BLOCK' }, 403, restricted);
  const other = await db.organization.create({ data: { name: '其他矩阵' } });
  const foreign = await login('independent', other.id);
  await web('issues?uid=' + uid, undefined, 403, foreign);
  const ban = await web('moderation', { ...v, uid, revision: 1, action: 'BLOCK' });
  assert.equal(ban.blocked, true);
  for (const source of ['IMPORT', 'SEARCH', 'HOT', 'SIMILAR'])
    await call('creators/claim', { ...wire.creators.claim.request, creatorUid: uid, source }, 403);
  const found = await issue(search('新发现'));
  await save(
    body(found, [
      { ...key, source: 'SEARCH' },
      { platform, creatorUid: '000789', source: 'SEARCH' },
    ]),
  );
  assert.deepEqual(
    (await call('collection/requests/' + found.requestId)).items.map((x) => x.creatorUid),
    ['000789'],
  );
  await web('moderation', { ...v, uid, revision: 2, action: 'REVIEW' });
  await call('creators/claim', { ...wire.creators.claim.request, creatorUid: uid }, 403);
  await web('moderation', { ...v, uid, revision: 3, action: 'RESTORE' });
  assert.equal((await db.matrixSourceCreator.findFirstOrThrow({ where: key })).screening, 'PASSED');
  await db.matrixSourceCreator.updateMany({
    where: key,
    data: { firstVerifiedAt: new Date(Date.now() - 86400000) },
  });
  const stats = await web('discovery');
  const today = stats.stats.today.find((r) => r.source === 'SEARCH');
  assert.equal(today.passedEvents, 1);
  assert.equal(today.cohortPassed, 0);
  assert.equal(stats.stats.week.find((r) => r.source === 'SEARCH').cohortPassed, 1);
  console.log('PASS .15/.21/.22 黑名单、待审、恢复、隔离、首过分期、策略同步与版本冲突');
}

async function remoteCandidates({ call, db, issue, body, save, grant, web, a, b, change }) {
  const unsigned = {
    ...v,
    batchId: 'pending',
    format: 'ROWS',
    rows: [
      { raw: '@Case009', line: 5, type: 'HANDLE' },
      { raw: 'https://www.douyin.com/video/000719', line: 7 },
      { raw: '@待选', line: 9, type: 'NICKNAME' },
    ],
  };
  const list = await call('creators/imports', unsigned);
  assert.deepEqual(
    list.rows.map((r) => r.state),
    ['UNRESOLVED', 'UNRESOLVED', 'UNRESOLVED'],
  );
  const resolve = async (type, value, candidates) => {
    const g = await issue({
      ...wire.discovery.authorize.request,
      requestId: randomUUID(),
      endpoint: 'mock.creator.resolve',
      params: { platform, type, value },
    });
    await save(
      body(g, [{ ...candidates[0], handle: 'other', workId: '00020', displayName: '其他' }]),
      400,
    );
    await save(body(g, candidates));
  };
  const one = {
    platform,
    creatorUid: '000720',
    secUserId: 'new_1',
    handle: 'Case009',
    displayName: '待选',
    followers: '00110',
  };
  const two = { ...one, creatorUid: '000721', secUserId: 'new_2', handle: 'Another' };
  await resolve('HANDLE', 'Case009', [one]);
  await resolve('VIDEO', '000719', [{ ...one, workId: '000719' }]);
  await resolve('NICKNAME', '待选', [one, two]);
  const loaded = await call('creators/imports', unsigned);
  assert.deepEqual(
    loaded.rows.map((r) => r.state),
    ['READY', 'READY', 'CHOOSE'],
  );
  assert.equal(await db.matrixSourceCreator.count({ where: { creatorUid: one.creatorUid } }), 0);
  const choose = { ...v, batchId: 'pending', line: 9, creatorUid: one.creatorUid };
  const both = await Promise.all([
    call('creators/confirm', choose),
    call('creators/confirm', choose),
  ]);
  assert.equal(both[0].state, 'NEW');
  assert.deepEqual(both[0], both[1]);
  assert.equal(await db.matrixCreatorSource.count({ where: { creatorUid: one.creatorUid } }), 1);
  assert.equal(await db.matrixAssignment.count({ where: { creatorUid: one.creatorUid } }), 0);
  await call('creators/confirm', { ...choose, creatorUid: two.creatorUid }, 409);
  const { assignment } = await call('creators/claim', {
    ...wire.creators.claim.request,
    creatorUid: one.creatorUid,
  });
  const intent = {
    ...wire.catalog.first.intent,
    requestId: 'before-restrict',
    assignmentId: assignment.assignmentId,
    params: { platform, creatorUid: one.creatorUid, secUserId: one.secUserId },
  };
  const permit = await grant(intent);
  await web('moderation', {
    ...v,
    uid: one.creatorUid,
    revision: 0,
    action: 'REVIEW',
    reason: '版权待核',
  });
  const transfer = await db.matrixAssignment.findFirstOrThrow({
    where: { creatorUid: one.creatorUid },
  });
  await change(
    'transfer',
    {
      workstationId: a.workstationId,
      targetWorkstationId: b.workstationId,
      assignmentId: transfer.assignmentId,
    },
    403,
  );
  await call(
    'creators/claim',
    { ...wire.creators.claim.request, creatorUid: one.creatorUid },
    403,
    b,
  );
  const filtered = await call('creators/imports', {
    ...v,
    batchId: 'limited',
    format: 'ROWS',
    rows: [
      { type: 'UID', line: 1, raw: one.creatorUid },
      { type: 'HANDLE', line: 2, raw: handle },
    ],
  });
  assert.equal(filtered.rows[0].state, 'BLOCKED');
  assert.equal(filtered.rows[1].state, 'READY');
  await web('moderation', { ...v, uid: one.creatorUid, revision: 1, action: 'RESTORE' });
  await call(
    'collection/dispatch',
    {
      ...v,
      orderId: permit.orderId,
      executionId: permit.executionId,
      requestId: permit.requestId,
      provider: 'mock',
      keyVersion: permit.keyVersion,
    },
    409,
  );
  console.log(
    'PASS .03/.04/.15 未收录账号、视频、昵称按有效原单匹配，待选无贡献，限制一行不阻断其余，恢复不重放',
  );
}

async function verifyShared(ctx) {
  const { call, a, b, issue, search, body, save, db, profile, web } = ctx;
  const s = wire.scope18;
  const first = s.hits[0];
  await call('creators/claim', { ...s.claim.request, manual: true }, 403);
  await profile(first.creatorUid, first.secUserId, '街角茶社', '0007');
  const list = await call(s.batch.path, s.batch.request);
  assert.deepEqual(
    list.rows.map((r) => r.state),
    ['READY', 'DUPLICATE', 'CHOOSE'],
  );
  await call(s.batch.path, { ...s.batch.request, mode: 'DIRECT' }, 409);
  const selected = await call(s.confirm.path, s.confirm.request);
  assert.equal(selected.state, 'EXISTS');
  assert.deepEqual(await call(s.confirm.path, s.confirm.request), selected);
  await call(s.confirm.path, s.confirm.request, 404, b);
  const path = 'creators/directory?page=1&pageSize=20&filter=AVAILABLE';
  const d = await call(path);
  assert.equal(d.total, 1);
  assert.equal((await call(path + '&source=IMPORT')).total, 1);
  assert.equal((await call(path + '&source=HOT')).total, 0);
  await call(path + '&source=BAD', undefined, 400);
  assert.equal(d.items[0].uid, first.creatorUid);
  const assigned = await call(s.claim.path, { ...s.claim.request, manual: true });
  const id = assigned.assignment.assignmentId;
  assert.equal((await call(path)).total, 0);
  assert.equal((await call('creators/directory?filter=OTHER', undefined, 200, b)).total, 1);
  const hit = await issue(search('茶社'), b);
  await save(body(hit, s.hits), 200, b);
  assert.equal((await call(s.priority.path, s.priority.request, 200, b)).state, 'RECORDED');
  assert.equal((await call(s.priority.path, s.priority.request, 200, b)).state, 'EXISTS');
  await call(s.priority.path, { ...s.priority.request, workId: '0000' }, 409, b);
  const detail = () => call('creators/detail?creatorUid=' + first.creatorUid);
  assert.deepEqual((await detail()).focus, [first.workId]);
  assert.equal(
    await db.matrixCreatorSource.count({
      where: { organizationId: org, creatorUid: first.creatorUid, source: 'SEARCH' },
    }),
    1,
  );
  const release = {
    ...v,
    assignments: [
      { creatorUid: first.creatorUid, assignmentId: id },
      s.release.request.assignments[1],
    ],
  };
  assert.deepEqual(
    (await call('creators/release', release, 200, b)).results.map((r) => r.state),
    ['STALE', 'STALE'],
  );
  assert.deepEqual(
    (await call('creators/release', release)).results.map((r) => r.state),
    ['RELEASED', 'STALE'],
  );
  const claim = await call('creators/next', s.queue.request, 200, b);
  assert.equal(claim.state, 'CLAIMED');
  assert.notEqual(claim.assignment.assignmentId, id);
  assert.deepEqual(await call('creators/next', s.queue.request, 200, b), claim);
  assert.equal((await call('creators/release', release)).results[0].state, 'STALE');
  assert.equal(
    (await call('creators/next', { ...s.queue.request, requestId: 'empty' })).state,
    'EMPTY',
  );
  assert.deepEqual(
    (await call('creators/detail?creatorUid=' + first.creatorUid, undefined, 200, b)).focus,
    [first.workId],
  );
  assert.equal(
    (await web('resources?query=' + first.workId)).items[0].creatorUid,
    first.creatorUid,
  );
  console.log('PASS 双端批次、重点线索、共享查询、分配退回、旧站重复及重新领取');
  await assessAndRecover(ctx, claim.assignment.assignmentId);
  await recommendations(ctx);
}
async function assessAndRecover(ctx, assignmentId) {
  const { call, web, b, issue, save, body, db } = ctx;
  const s = wire.scope18,
    item = s.hits[0];
  const intent = { ...wire.catalog.first.intent, requestId: randomUUID(), assignmentId };
  const job = await issue(intent, b);
  const release = { ...v, assignments: [{ creatorUid: item.creatorUid, assignmentId }] };
  assert.equal((await call('creators/release', release, 200, b)).results[0].state, 'BUSY');
  const submitted = body(
    job,
    [...wire.catalog.first.page.items, { sourceDigest: 'sha256:' + 'a'.repeat(64) }],
    { cursor: '019' },
  );
  const ack = await save(submitted, 200, b);
  assert.deepEqual(ack.isolated, [{ itemIndex: 2, reason: 'INVALID_ID' }]);
  assert.equal(ack.accepted, 2);
  assert.deepEqual(
    await call('collection/receipts/' + submitted.receiptId, undefined, 200, b),
    ack,
  );
  const q = { ...s.review.request, assignmentId, revision: 0 };
  await call(s.review.path, q, 409);
  await call(s.review.path, { ...q, workIds: [q.workIds[0], q.workIds[0]] }, 400, b);
  await call(s.review.path, { ...q, revision: 9 }, 409, b);
  await call(s.review.path, { ...q, workIds: ['000'] }, 409, b);
  await call(s.review.path, { ...q, workIds: [q.workIds[1]] }, 409, b);
  const r = await call(s.review.path, q, 200, b);
  assert.equal(r.outcome, 'FILTERED');
  assert.equal(r.reused, false);
  assert.equal((await call(s.review.path, q, 200, b)).reused, true);
  await call(s.review.path, { ...q, outcome: 'PASSED' }, 409, b);
  const now = await call('creators/detail?creatorUid=' + item.creatorUid, undefined, 200, b);
  assert.equal(now.assessment.quality, 'A');
  assert.equal(now.total, 2);
  assert.deepEqual(now.sampleWorkIds, q.workIds);
  assert.deepEqual((await call('creators/detail?creatorUid=' + item.creatorUid)).sampleWorkIds, []);
  const snapshot = await call('creators/directory?filter=FILTERED');
  assert.equal(snapshot.items[0].eligible, false);
  assert.equal(snapshot.items[0].catalog.items.length, 0);
  await call(
    'collection/authorize',
    { ...intent, requestId: randomUUID(), position: { cursor: '019' } },
    409,
    b,
  );
  // Explicit operator choice permits continuation without forging an AI pass.
  await call(s.claim.path, { ...s.claim.request, manual: true }, 200, b);
  const findCreator = async (actor) =>
    (await call('collection/workspace', undefined, 200, actor)).creators.find(
      (c) => c.uid === item.creatorUid,
    );
  assert.equal((await findCreator(b)).catalog.manualContinue, true);
  assert.equal((await findCreator()).catalog.manualContinue, undefined);
  const later = await issue({ ...intent, requestId: randomUUID(), position: { cursor: '019' } }, b);
  await save(body(later, []), 200, b);
  const creator = await db.matrixSourceCreator.findFirstOrThrow({
    where: { organizationId: org, creatorUid: item.creatorUid },
  });
  assert.equal(creator.passedAt, null);
  assert.equal(creator.blocked, false);
  assert.equal((await web('resources?query=' + encodeURIComponent('街角茶社'))).total, 2);
  const setting = await call('creators/policy');
  assert.match(setting.matrixDay, /^\d{4}-\d{2}-\d{2}$/);
  await web('strategy', { ...setting, keywords: ['田园', '自动'], hot: false });
  const ticket = (id) => ({ version: 1, kind: 'DISCOVERY', requestId: id });
  const [x, y] = await Promise.all([
    call('creators/next', ticket('a1')),
    call('creators/next', ticket('b1'), 200, b),
  ]);
  assert.notEqual(x.plan.key, y.plan.key);
  assert.deepEqual(await call('creators/next', ticket('a1')), x);
  assert.equal((await call('creators/next', ticket('over'))).state, 'EMPTY');
  await call('creators/next', { ...ticket('a1'), kind: 'CREATOR' }, 409);
  console.log(
    'PASS 混合页原位置与摘要、在途拒退、陈旧评分拒绝、复用、人工继续不改 AI、两台站点分领取词',
  );
}
async function recommendations({ call, b, grant, issue, search, body, save, db, web }) {
  const item = wire.scope18.hits[0];
  const settings = await call('creators/policy');
  await web('strategy', { ...settings, keywords: [], hot: true, similar: true });
  await grant(search('RELATED:000000'), 403);
  const related = search('RELATED:' + item.workId);
  const g = await issue(related);
  const seed = { ...item, source: 'SIMILAR' };
  const discovered = { platform, creatorUid: '000719', workId: '000833', source: 'SIMILAR' };
  await save(body(g, [seed, discovered]));
  assert.equal(
    await db.matrixCreatorSource.count({
      where: { organizationId: org, source: 'SIMILAR', creatorUid: item.creatorUid },
    }),
    0,
  );
  const found = await call('creators/detail?creatorUid=' + discovered.creatorUid);
  assert.equal(found.sources[0].seedUid, item.creatorUid);
  assert.equal(found.sources[0].seedWorkId, item.workId);
  const replay = await grant(search(related.params.query), 200, b);
  assert.equal(replay.decision, 'REUSE');
  assert.deepEqual(replay.items, [discovered]);
  const itemEvents = await web('resource-events?workId=' + discovered.workId);
  assert.equal(itemEvents.total, 1);
  assert.equal(itemEvents.items[0].seedWorkId, item.workId);
  assert.equal(itemEvents.items[0].source, 'SIMILAR');
  assert.ok(!('orderId' in itemEvents.items[0]));
  await web('resource-events?workId=missing', undefined, 400);
  assert.equal((await web('resource-events?workId=9999')).total, 0);
  const hot = search('HOT:1002');
  const job = await issue(hot, b);
  await save(body(job, [{ ...item, source: 'HOT' }]), 200, b);
  const records = await web('resource-events?workId=' + item.workId + '&pageSize=1');
  assert.equal(records.total, 2);
  assert.equal(records.items[0].boardId, '1002');
  const previous = await web('resource-events?workId=' + item.workId + '&pageSize=1&page=2');
  assert.equal(previous.items[0].keyword, '茶社');
  assert.equal((await web('resource-events?workId=' + wire.scope18.hits[1].workId)).total, 1);
  assert.equal((await web('resources?query=' + item.workId)).items[0].source, 'SEARCH');
  const last = await call('creators/detail?creatorUid=' + item.creatorUid);
  assert.equal(last.sources.find((x) => x.boardId === '1002').day, settings.matrixDay);
  await db.matrixSourcePolicy.update({
    where: { organizationId: org },
    data: { batchId: 'batch-next' },
  });
  const shared = await grant({ ...search('HOT:1002'), batchId: 'batch-next' }, 200);
  assert.equal(shared.decision, 'REUSE');
  assert.equal(shared.orderId, job.orderId);
  const ticket = () => call('creators/next', { ...v, kind: 'DISCOVERY', requestId: randomUUID() });
  const boards = await Promise.all([ticket(), ticket()]);
  assert.deepEqual(boards.map((x) => x.plan.query).sort(), ['HOT:1003', 'HOT:1004']);
  assert.equal((await ticket()).state, 'EMPTY');
  const old = new Date(Date.now() - 86400000);
  // Passed yesterday, never recursively expand a same-cycle result.
  await db.matrixSourceCreator.updateMany({
    where: { organizationId: org, creatorUid: discovered.creatorUid },
    data: { passedAt: old, firstVerifiedAt: old, screening: 'PASSED' },
  });
  const next = await ticket();
  assert.equal(next.plan.source, 'SIMILAR');
  assert.equal(next.plan.query, 'SIMILAR:' + discovered.creatorUid);
  assert.equal((await ticket()).state, 'EMPTY');
  console.log('PASS 作品推荐排除原博主、种子留证、跨批同日同榜复用、三榜分工、次日一层扩展');
}
