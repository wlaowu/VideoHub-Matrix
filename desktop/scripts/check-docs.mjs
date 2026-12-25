import fs from 'node:fs';
import path from 'node:path';
import { root } from './environment.mjs';
import { checkDocumentLink, relativeSegments } from './document-evidence.mjs';

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'docs/evidence/catalog.json'), 'utf8'));
if (catalog.schemaVersion !== 1 || !catalog.entries || Array.isArray(catalog.entries))
  throw new Error('文档证据索引格式无效。');

const pendingCustodian = catalog.pendingCustodian ?? [];
if (!Array.isArray(pendingCustodian)) {
  throw new Error('历史待补证据清单格式无效。');
}

let checked = 0;
let reverseChecked = 0;
let unavailable = 0;
const failures = [];

for (const item of pendingCustodian) {
  if (
    !item ||
    !['desktop', 'server'].includes(item.domain) ||
    typeof item.path !== 'string' ||
    (item.domain === 'desktop' && !item.path.startsWith('artifacts/')) ||
    (item.domain === 'server' && !item.path.startsWith('server/artifacts/')) ||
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
  'dist-local-ai',
  'artifacts',
  '.git',
  'gen',
  'test-results',
  'playwright-report',
]);

function walkDesktop(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (ignoredNames.has(entry.name)) continue;
    const file = path.join(directory, entry.name);
    // User-supplied handoff originals are verified as an archive, not maintained project docs.
    if (path.relative(root, file) === 'tmp') continue;
    if (path.relative(root, file).replaceAll('\\', '/') === 'tools/cache') continue;
    if (entry.isDirectory()) walkDesktop(file);
    else if (entry.name.endsWith('.md')) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\?{3,}|\uFFFD/.test(content))
        failures.push(`${path.relative(root, file)}: possible encoding damage`);
      for (const match of content.matchAll(/\]\(([^)]+)\)/g)) {
        const link = match[1].replace(/^<|>$/g, '').split('#')[0];
        if (!link || /^[a-z]+:/i.test(link)) continue;
        checked++;
        try {
          if (checkDocumentLink(root, file, link, catalog) === 'external-unavailable')
            unavailable++;
        } catch (error) {
          failures.push(`${path.relative(root, file)} -> ${link} (${error.message})`);
        }
      }
    }
  }
}

function checkServerReverseLinks(monorepoRoot) {
  const desktopReal = fs.realpathSync(root);
  const serverDocsDir = path.join(monorepoRoot, 'server/docs');
  if (!fs.existsSync(serverDocsDir)) return;

  function walkServerDocs(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (ignoredNames.has(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walkServerDocs(file);
      else if (entry.name.endsWith('.md')) {
        const content = fs.readFileSync(file, 'utf8');
        for (const match of content.matchAll(/\]\(([^)]+)\)/g)) {
          const link = match[1].replace(/^<|>$/g, '').split('#')[0];
          if (!link || /^[a-z]+:/i.test(link)) continue;
          const resolved = path.resolve(path.dirname(file), decodeURIComponent(link));
          const touchesDesktop =
            relativeSegments(desktopReal, resolved) !== null ||
            /(?:^|\/)(?:desktop|VideoBuddy-YouTube)\//u.test(link);
          if (!touchesDesktop) continue;
          checked++;
          reverseChecked++;
          try {
            if (
              checkDocumentLink(root, file, link, catalog, { monorepoRoot }) ===
              'external-unavailable'
            ) {
              unavailable++;
            }
          } catch (error) {
            failures.push(`${path.relative(monorepoRoot, file)} -> ${link} (${error.message})`);
          }
        }
      }
    }
  }
  walkServerDocs(serverDocsDir);
}

walkDesktop(root);
const parentRoot = path.resolve(root, '..');
if (
  path.basename(fs.realpathSync(root)) === 'desktop' &&
  fs.existsSync(path.join(parentRoot, 'server/package.json'))
) {
  checkServerReverseLinks(parentRoot);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `当前维护链接检查通过：${checked} 项（含跨端反向链接 ${reverseChecked} 项），当前维护链接错误：0 项。`,
  );
  console.log(`已登记但本机不可用的外部历史证据：${unavailable} 处引用，未计为本轮证据验证。`);
  console.log(`历史原件待补登记（未计入已验证）：${pendingCustodian.length} 项。`);
}
