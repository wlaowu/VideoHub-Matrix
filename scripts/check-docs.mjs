import fs from 'node:fs';
import path from 'node:path';
import { assertDirectPathWithinBoundary, checkDocumentLink } from './document-evidence.mjs';

const root = fs.realpathSync(path.join(import.meta.dirname, '..'));
const catalogPath = path.join(root, 'docs/08-测试与验收/evidence/catalog.json');
assertDirectPathWithinBoundary(root, catalogPath);
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
if (
  catalog.schemaVersion !== 1 ||
  !catalog.entries ||
  typeof catalog.entries !== 'object' ||
  Array.isArray(catalog.entries)
)
  throw new Error('文档证据索引格式无效。');

const pendingCustodian = catalog.pendingCustodian ?? [];
if (!Array.isArray(pendingCustodian)) {
  throw new Error('历史待补证据清单格式无效。');
}

let checked = 0;
let verified = 0;
let unavailable = 0;
const failures = [];
const navigation = new Map();

// Some offline pages route by record id instead of an element id. Validate the
// actual snapshot, so a syntactically valid but absent DEC or T still fails.
function pageAnchors(file) {
  if (navigation.has(file)) return navigation.get(file);
  const html = fs.readFileSync(file, 'utf8');
  const ids = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]));
  const route = path.relative(root, file).split(path.sep).join('/');
  if (['docs/00-项目管理中心/index.html', 'docs/07-开发任务/index.html'].includes(route)) {
    const snapshot = JSON.parse(
      html.match(/<script id="snapshot" type="application\/json">([\s\S]+?)<\/script>/)[1],
    );
    if (route.startsWith('docs/00-')) {
      for (const id of [
        'home',
        'decisions',
        'archive',
        'journal',
        'diagrams',
        'acceptance',
        'library',
        'library/evidence',
      ])
        ids.add(id);
      for (const topic of snapshot.decisions) {
        ids.add('decision/' + topic.id);
        for (const event of topic.events) ids.add('journal/' + event.day);
      }
    } else {
      for (const id of ['home', 'queue', 'map', 'lists/checked', 'lists/open', 'work/goals'])
        ids.add(id);
      for (const key of ['lists', 'modules', 'work', 'cases', 'tasks']) {
        ids.add(key);
        for (const row of snapshot[key]) ids.add(key + '/' + row.id);
      }
      for (const phase of snapshot.phases)
        for (const key of ['lists', 'modules', 'cases']) ids.add(key + '/' + phase.id);
      for (const list of snapshot.lists)
        for (const item of list.entries ?? []) ids.add('lists/' + item.id);
      ids.add('lists/01?legacy=1');
      for (const scope of ['primary', 'linked']) ids.add('cases/01?scope=' + scope);
      for (const track of ['business', 'joint']) {
        const url = 'lists/01?track=' + track;
        ids.add(url);
        for (const state of ['done', 'partial', 'verify', 'todo']) ids.add(url + '&state=' + state);
      }
      for (const batch of snapshot.batches) ids.add('work/' + batch.id);
    }
  }
  if (/^docs\/08-测试与验收\/阶段审计\/PM-\d{8}-\d{3}\/index\.html$/.test(route)) {
    const source = path.join(path.dirname(file), '记录.js');
    assertDirectPathWithinBoundary(root, source);
    const match = fs
      .readFileSync(source, 'utf8')
      .match(/^globalThis\.VHAudit = (\{[\s\S]*\});\s*$/);
    if (!match) throw new Error('无效的审计快照 ' + route);
    const data = JSON.parse(match[1]);
    if (data.meta.id !== path.basename(path.dirname(file)))
      throw new Error('审计编号错误 ' + route);
    for (const id of [
      'home',
      'overview',
      'architecture',
      'code',
      'flows',
      'performance',
      'debt',
      'roadmap',
      'archive',
      'gallery',
    ])
      ids.add(id);
    for (const [key, rows] of Object.entries({
      issues: data.issues,
      decisions: data.decisions,
      modules: data.modules,
      tests: data.tests,
      requirements: data.stages,
      maps: data.diagrams,
    })) {
      ids.add(key);
      for (const row of rows) ids.add(key + '/' + row.id);
    }
  }
  if (['docs/03-架构演示/index.html', 'docs/05-技术架构/index.html'].includes(route)) {
    const brief = route.startsWith('docs/03-');
    const source = path.join(path.dirname(file), brief ? '源图' : '07-架构图', '讲解.json');
    assertDirectPathWithinBoundary(root, source);
    JSON.parse(fs.readFileSync(source, 'utf8')).forEach(({ id }, i) =>
      ids.add(brief ? 'p' + String(i + 1).padStart(2, '0') : 'map-' + id),
    );
  }
  navigation.set(file, ids);
  return ids;
}

for (const item of pendingCustodian) {
  if (
    !item ||
    !['desktop', 'server', 'project'].includes(item.domain) ||
    typeof item.path !== 'string' ||
    !item.path.startsWith(item.domain === 'project' ? 'artifacts/' : item.domain + '/artifacts/') ||
    typeof item.referencedIn !== 'string' ||
    typeof item.reason !== 'string' ||
    !item.reason.trim() ||
    typeof item.requiredToClose !== 'string' ||
    !item.requiredToClose.trim()
  ) {
    failures.push(`pendingCustodian: invalid record ${JSON.stringify(item)}`);
    continue;
  }
  if (catalog.entries[item.path]) {
    failures.push(`pendingCustodian: ${item.path} already exists in verified catalog.entries`);
  }
  const reportFile = path.join(root, item.referencedIn);
  assertDirectPathWithinBoundary(root, reportFile);
  if (!fs.existsSync(reportFile)) {
    failures.push(`pendingCustodian: missing report ${item.referencedIn}`);
    continue;
  }
  const reportText = fs.readFileSync(reportFile, 'utf8');
  if (!reportText.includes(`\`${item.path}\``)) {
    failures.push(
      `pendingCustodian: ${item.referencedIn} must explicitly cite pending offline path \`${item.path}\``,
    );
  }
}

const ignoredNames = new Set([
  'node_modules',
  'target',
  'dist',
  'artifacts',
  '.git',
  'gen',
  'test-results',
  'playwright-report',
]);

function checkSource(file) {
  assertDirectPathWithinBoundary(root, file);
  const name = path.relative(root, file);
  const content = fs.readFileSync(file, 'utf8');
  if (/\?{3,}|\uFFFD/.test(content)) failures.push(`${name}: possible encoding damage`);
  const html = file.endsWith('.html');
  const links = html
    ? /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi
    : /\]\(([^)\n]+)\)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;
  // Dynamic links in scripts are exercised by the offline browser tests.
  const markup = html ? content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '') : content;
  for (const match of markup.matchAll(links)) {
    const href = (match[1] ?? match[2]).replace(/^<|>$/g, '');
    if (/^[a-z][a-z\d+.-]*:/i.test(href)) continue;
    const [url, anchor] = href.split('#');
    const link = url.split('?')[0];
    if (!link && !html) continue;
    checked++;
    try {
      const result = checkDocumentLink(root, file, link || path.basename(file), catalog);
      if (result === 'external-unavailable') unavailable++;
      if (result === 'external-verified') verified++;
      if (anchor && ((html && !link) || link.endsWith('.html'))) {
        const target = link ? path.resolve(path.dirname(file), decodeURIComponent(link)) : file;
        if (!pageAnchors(target).has(decodeURIComponent(anchor)))
          throw new Error('missing navigation anchor');
      }
    } catch (error) {
      failures.push(`${name} -> ${href} (${error.message})`);
    }
  }
}

function walkMarkdown(directory) {
  assertDirectPathWithinBoundary(root, directory);
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (ignoredNames.has(entry.name)) continue;
    const file = path.join(directory, entry.name);
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (relative === 'desktop/tmp' || relative === 'desktop/tools/cache') continue;
    if (entry.isDirectory()) walkMarkdown(file);
    else if (
      entry.name.endsWith('.md') ||
      relative === 'docs/00-项目管理中心/阅读.html' ||
      /^docs\/08-测试与验收\/阶段审计\/PM-\d{8}-\d{3}\/index\.html$/.test(relative)
    )
      checkSource(file);
  }
}

// Matrix owns the server collaboration guide. Leave the Postiz snapshot untouched.
for (const file of [
  'AGENTS.md',
  'README.md',
  'server/AGENTS.md',
  'docs/index.html',
  'docs/00-项目管理中心/index.html',
  'docs/03-架构演示/index.html',
  'docs/05-技术架构/index.html',
  'docs/05-技术架构/技术手册.html',
  'docs/05-技术架构/依赖索引.html',
  'docs/07-开发任务/index.html',
]) {
  checkSource(path.join(root, file));
}
walkMarkdown(path.join(root, 'docs'));
walkMarkdown(path.join(root, 'desktop'));

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`本地文档链接检查通过，共 ${checked} 项。历史证据已核验 ${verified} 处引用。`);
  console.log(`已登记但本机不可用的历史证据共 ${unavailable} 处引用，未计入已验证。`);
  console.log(`历史原件待补登记 ${pendingCustodian.length} 项。`);
}
