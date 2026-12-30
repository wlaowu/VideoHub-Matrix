import assert from 'node:assert/strict';
import test from 'node:test';
import { checkBriefs, sessionTitles } from './session-titles.mjs';

const rows = `<!-- sessions:start -->
- PM-20261226-023 · Server 采集原单
- PM-20261226-024 · Desktop 采集恢复
<!-- sessions:end -->`;

test('all roles share the counter, preview is repeatable and never reserves a number', () => {
  const records = sessionTitles(rows, ['研发总控', '专项研究 续传', '独立审计 归属']);
  assert.deepEqual(
    records.map((r) => r.name.split(' 会话-')[1]),
    ['4', '5', '6', '7', '8'],
  );
  assert.deepEqual(sessionTitles(rows.replaceAll('\n', '\r\n')), records.slice(0, 2));
  const appended = rows.replace(
    '<!-- sessions:end -->',
    '- 总控 · 研发总控\n<!-- sessions:end -->',
  );
  assert.equal(sessionTitles(appended).at(-1).name, records[2].name);
  assert.throws(() => sessionTitles(rows + rows));
  assert.throws(() => sessionTitles(rows.replace('sessions:start', 'sessions:end')));
  assert.throws(() => sessionTitles(rows.replace('Server', '会话-2 Server')));
  assert.throws(() => sessionTitles(rows, ['Server 会话-2']));
});

test('a stale, missing or unregistered task title blocks the document check', () => {
  const records = sessionTitles(rows);
  const briefs = records.map(({ key, name }) => [
    key,
    `| 会话标题与责任人 | ${name.replace('|', '&#124;')} · 开发 |`,
  ]);
  checkBriefs(records, briefs);
  assert.throws(() => checkBriefs(records, [...briefs, ['PM-20261226-099', '']]));
  assert.throws(() =>
    checkBriefs(records, [[briefs[0][0], briefs[0][1].replace('会话-4', '会话-2')], briefs[1]]),
  );
  assert.throws(() => checkBriefs(records, briefs.slice(0, 1)));
  assert.throws(() => checkBriefs(records, [briefs[0], [briefs[1][0], briefs[0][1]]]));
  assert.throws(() => checkBriefs(records, [...briefs, ['PM-20261226-099', briefs[0][1]]]));
});

test('专职测试接续已有讨论会话，未建会话的任务草案不占号', () => {
  const actual = rows.replace(
    '<!-- sessions:end -->',
    [
      '- 研究 · Postiz 底座功能讨论',
      '- 测试 · Server 集成与回归测试',
      '- 测试 · Desktop 集成与回归测试',
      '<!-- sessions:end -->',
    ].join('\n'),
  );
  const records = sessionTitles(actual, ['下一会话']);
  assert.deepEqual(
    records.slice(2).map((r) => r.name),
    [
      'VideoHub Matrix 3.0 | Postiz 底座功能讨论 会话-6',
      'VideoHub Matrix 3.0 | Server 集成与回归测试 会话-7',
      'VideoHub Matrix 3.0 | Desktop 集成与回归测试 会话-8',
      'VideoHub Matrix 3.0 | 下一会话 会话-9',
    ],
  );
});

test('待编号仅适用于明确未派工、未建工作树的讨论稿', () => {
  const pm = 'PM-20261227-001';
  const draft = [
    '**讨论稿 v0.1 · 未派工。**',
    '| 批次、PM、任务书版本、状态 | B · ' + pm + ' · v0.1 · 待讨论 |',
    '| 会话标题与责任人 | 待派工时分配 |',
    '| 分支与独立工作目录 | 均未创建。无派工基线。 |',
  ].join('\n');
  checkBriefs([], [[pm, draft]]);
  for (const invalid of [
    draft.replace('未派工', '已派工'),
    draft.replace('待讨论', '开发中'),
    draft.replace('均未创建', '已创建'),
    draft.replace('待派工时分配', 'Desktop 会话-7'),
    draft.replace(pm, 'PM-20261227-002'),
  ])
    assert.throws(() => checkBriefs([], [[pm, invalid]]));
  assert.throws(() => checkBriefs([{ key: pm, name: '已登记' }], [[pm, draft]]));
});
