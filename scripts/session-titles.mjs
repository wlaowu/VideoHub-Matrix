import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tasks = join(import.meta.dirname, '../docs/07-开发任务');
const baseline = 3; // 用户确认旧编号 1–3 已占用。旧任务书保留当时的分方向标题。
function title(topic, number) {
  if (!topic.trim() || /[\r\n|]|会话-| · |&#124;/.test(topic)) throw Error('仅提供角色与主题');
  return `VideoHub Matrix 3.0 | ${topic.trim()} 会话-${number}`;
}

export function sessionTitles(markdown, previews = []) {
  const markers = markdown.match(/<!-- sessions:(?:start|end) -->/g);
  const section = markdown.match(/<!-- sessions:start -->([\s\S]*?)<!-- sessions:end -->/);
  if (markers?.length !== 2 || !section?.[1].trim()) throw Error('会话登记区缺失或重复');
  const records = section[1]
    .trim()
    .split(/\r?\n/)
    .map((line, i) => {
      const match = /^- (PM-\d{8}-\d{3}|总控|研究|审计|测试) · (.+)$/.exec(line);
      if (!match) throw Error(`会话登记行无效 ${line}`);
      return { key: match[1], name: title(match[2], baseline + i + 1) };
    });
  return records.concat(
    previews.map((topic, i) => {
      return { key: '预览', name: title(topic.trim(), baseline + records.length + i + 1) };
    }),
  );
}

export function checkBriefs(records, briefs) {
  const assigned = new Map(
    records.filter(({ key }) => key.startsWith('PM-')).map(({ key, name }) => [key, name]),
  );
  for (const [pm, text] of briefs) {
    const row = text.split(/\r?\n/).find((line) => /^\|\s*会话标题与责任人\s*\|/.test(line));
    if (!row && !assigned.has(pm) && ['PM-20261226-016', 'PM-20261226-017'].includes(pm)) continue; // 旧版任务书没有此表格行
    const actual = row?.split('|')[2]?.trim().split(' · ')[0].replace('&#124;', '|');
    // A discussion draft can exist before a thread, branch or worktree does.
    if (
      !assigned.has(pm) &&
      row?.split('|')[2]?.trim() === '待派工时分配' &&
      /^\*\*讨论稿 v0\.1 · 未派工。\*\*/m.test(text) &&
      text.split(/\r?\n/).some(
        (line) =>
          line.startsWith('| 批次、PM、任务书版本、状态') &&
          line
            .split('|')[2]
            ?.trim()
            .endsWith(' · ' + pm + ' · v0.1 · 待讨论'),
      ) &&
      /^\|\s*分支与独立工作目录\s*\|\s*均未创建。/m.test(text)
    )
      continue;
    if (!assigned.has(pm) || assigned.get(pm) !== actual)
      throw Error(`${pm} 应使用 ${assigned.get(pm) ?? '已登记的会话标题'}`);
    assigned.delete(pm);
  }
  if (assigned.size) throw Error(`缺少任务书 ${[...assigned.keys()].join('、')}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2);
  const check = args[0] === '--check';
  const records = sessionTitles(
    readFileSync(join(tasks, '01-并行任务状态与依赖清单.md'), 'utf8'),
    check ? [] : args,
  );
  if (check) {
    const dir = join(tasks, '并行任务');
    const files = readdirSync(dir).filter((name) => /^PM-\d{8}-\d{3}-任务书\.md$/.test(name));
    checkBriefs(
      records,
      files.map((name) => [name.split('-任务书')[0], readFileSync(join(dir, name), 'utf8')]),
    );
  }
  for (const { key, name } of records) console.log(key, name);
}
