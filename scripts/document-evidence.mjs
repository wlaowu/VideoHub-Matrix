import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Historical artifacts are kept outside Git. Their registered identities distinguish
// unavailable historical evidence from broken links in maintained source documents.
export function evidenceIdentity(file) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink()) throw new Error('Evidence must have a direct owned path');
  if (stat.isFile()) {
    return {
      kind: 'file',
      bytes: stat.size,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    };
  }
  if (!stat.isDirectory()) throw new Error('Evidence object must be a file or directory');
  const entries = fs.readdirSync(file, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    kind: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other',
  }));
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return {
    kind: 'directory-listing',
    sha256: crypto.createHash('sha256').update(JSON.stringify(entries)).digest('hex'),
  };
}

export function relativeSegments(baseDir, candidatePath) {
  const rel = path.relative(baseDir, candidatePath);
  if (rel === '') return [];
  if (path.isAbsolute(rel)) return null;
  const parts = rel.split(path.sep);
  if (parts[0] === '..' || parts.includes('..')) return null;
  return parts;
}

export function assertDirectPathWithinBoundary(boundaryReal, targetPath) {
  const lexParts = relativeSegments(boundaryReal, targetPath);
  if (lexParts === null) {
    throw new Error('link target escapes repository boundary');
  }

  let cursor = boundaryReal;
  for (const part of lexParts) {
    cursor = path.join(cursor, part);
    let stat;
    try {
      stat = fs.lstatSync(cursor);
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error('Evidence or maintained document must have a direct non-symlink path');
    }
  }

  let existingAncestor = targetPath;
  while (!fs.existsSync(existingAncestor)) {
    const parent = path.dirname(existingAncestor);
    if (parent === existingAncestor) break;
    existingAncestor = parent;
  }
  if (fs.existsSync(existingAncestor)) {
    const ancestorReal = fs.realpathSync(existingAncestor);
    if (relativeSegments(boundaryReal, ancestorReal) === null) {
      throw new Error('link realpath escapes repository boundary');
    }
  }
}

function verifyRegisteredArtifact(catalog, catalogKey, target) {
  const expected = catalog.entries?.[catalogKey];
  if (
    !expected ||
    !['file', 'directory-listing'].includes(expected.kind) ||
    !/^[a-f0-9]{64}$/u.test(expected.sha256) ||
    (expected.kind === 'file' && (!Number.isSafeInteger(expected.bytes) || expected.bytes < 0))
  )
    throw new Error('external evidence requires a valid registered identity');
  if (!fs.existsSync(target)) return 'external-unavailable';
  const actual = evidenceIdentity(target);
  if (
    actual.kind !== expected.kind ||
    actual.sha256 !== expected.sha256 ||
    actual.bytes !== expected.bytes
  )
    throw new Error('registered historical evidence changed');
  return 'external-verified';
}

export function checkDocumentLink(root, document, link, catalog) {
  const boundary = fs.realpathSync(root);
  const source = relativeSegments(boundary, document);
  if (!source) throw new Error('document escapes repository boundary');
  const target = path.resolve(path.dirname(document), decodeURIComponent(link));
  assertDirectPathWithinBoundary(boundary, target);

  const segments = relativeSegments(boundary, target);
  const key = segments.join('/');
  const [area, folder] = segments;
  if (
    area === 'artifacts' ||
    (['desktop', 'server'].includes(area) && folder === 'artifacts') ||
    (key.startsWith('docs/08-测试与验收/') && Object.hasOwn(catalog.entries, key))
  ) {
    return verifyRegisteredArtifact(catalog, key, target);
  }

  // Shared project docs can cite either source tree. Desktop-local notes stay scoped.
  if (source[0] === 'desktop' && !['desktop', 'docs'].includes(area) && key !== 'server/README.md')
    throw new Error('desktop links must target local files, shared docs or the server README');
  if (!fs.existsSync(target)) throw new Error('missing maintained document target');
  return source[0] === area ? 'local' : 'cross-domain-local';
}
