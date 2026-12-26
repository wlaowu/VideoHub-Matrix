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
  const links = html ? /\bhref\s*=\s*["']([^"']+)["']/gi : /\]\(([^)\n]+)\)/g;
  for (const match of content.matchAll(links)) {
    const href = match[1].replace(/^<|>$/g, '');
    if (/^[a-z][a-z\d+.-]*:/i.test(href)) continue;
    const [url, anchor] = href.split('#');
    const link = url.split('?')[0];
    if (!link && !html) continue;
    checked++;
    try {
      const result = checkDocumentLink(root, file, link || path.basename(file), catalog);
      if (result === 'external-unavailable') unavailable++;
      if (result === 'external-verified') verified++;
      if (html && anchor && (!link || link.endsWith('.html'))) {
        const page = link
          ? fs.readFileSync(path.resolve(path.dirname(file), decodeURIComponent(link)), 'utf8')
          : content;
        const ids = page.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi);
        if (![...ids].some((id) => id[1] === decodeURIComponent(anchor)))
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
    else if (entry.name.endsWith('.md')) checkSource(file);
  }
}

// Matrix owns the server collaboration guide. Leave the Postiz snapshot untouched.
for (const file of ['AGENTS.md', 'README.md', 'server/AGENTS.md', 'docs/index.html']) {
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
