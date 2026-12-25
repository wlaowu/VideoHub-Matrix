import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(
  fs.readFileSync(path.join(root, 'docs/migration/origin-baseline.json'), 'utf8'),
);
const sourceRoot = path.resolve(
  process.env.VIDEOBUDDY_ORIGIN_ARCHIVE_DIR ||
    path.join(root, '../../video-publisher-desktop-origin'),
);
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const source = baseline.source_snapshot.files.map((file) => {
  const sha256 = hash(fs.readFileSync(path.join(sourceRoot, file.path)));
  return { path: file.path, sha256, matches: sha256 === file.sha256 };
});
if (source.some((file) => !file.matches))
  throw new Error('Origin snapshot changed; investigate before accepting evidence.');
const excluded = new Set([
  '.git',
  'node_modules',
  'target',
  'dist',
  'dist-local-ai',
  'artifacts',
  'test-results',
  'playwright-report',
  'gen',
]);
const files = [];
function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = path.relative(root, path.join(directory, entry.name)).replaceAll('\\', '/');
    if (
      excluded.has(entry.name) ||
      relative === 'tools/cache' ||
      relative === 'publisher-config.json' ||
      relative === 'local-ai-settings.json' ||
      (directory === root && /^\.env(?:\.|$)/u.test(entry.name) && entry.name !== '.env.example')
    )
      continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Unexpected link in maintained source tree.');
    if (entry.isDirectory()) visit(absolute);
    else if (entry.isFile()) {
      const bytes = fs.readFileSync(absolute);
      files.push({
        path: path.relative(root, absolute).replaceAll('\\', '/'),
        bytes: bytes.length,
        sha256: hash(bytes),
      });
    }
  }
}
visit(root);
const createdAt = new Date().toISOString();
const directory = path.join(root, 'artifacts/migration');
fs.mkdirSync(directory, { recursive: true });
const output = path.join(directory, `bytes-${createdAt.replaceAll(':', '-')}.json`);
fs.writeFileSync(
  output,
  JSON.stringify({ createdAt, task: 'PM-20261030-001', source, files }, null, 2) + '\n',
);
console.log(
  `${source.length}/${source.length} origin hashes match; ${files.length} target files: ${path.relative(root, output)}`,
);
