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
