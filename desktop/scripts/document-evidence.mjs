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

function assertDirectPathWithinBoundary(boundaryReal, targetPath) {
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

export function checkDocumentLink(root, document, link, catalog, options = {}) {
  const desktopReal = fs.realpathSync(root);
  const parentDir = path.resolve(desktopReal, '..');
  const autoMonorepo =
    !options.monorepoRoot &&
    path.basename(desktopReal) === 'desktop' &&
    fs.existsSync(path.join(parentDir, 'server/package.json'));
  const boundaryReal = options.monorepoRoot
    ? fs.realpathSync(options.monorepoRoot)
    : autoMonorepo
      ? fs.realpathSync(parentDir)
      : desktopReal;
  const serverReal = boundaryReal !== desktopReal ? path.join(boundaryReal, 'server') : null;

  const docDir = path.dirname(path.resolve(document));
  const docDirReal = fs.existsSync(docDir) ? fs.realpathSync(docDir) : docDir;
  const target = path.resolve(docDirReal, decodeURIComponent(link));

  assertDirectPathWithinBoundary(boundaryReal, target);

  const desktopSegs = relativeSegments(desktopReal, target);
  if (desktopSegs !== null && desktopSegs.length > 0) {
    if (desktopSegs[0] === 'artifacts') {
      return verifyRegisteredArtifact(catalog, desktopSegs.join('/'), target);
    }
    if (!fs.existsSync(target)) throw new Error('missing maintained document target');
    return 'local';
  }

  if (serverReal && fs.existsSync(serverReal)) {
    const serverSegs = relativeSegments(fs.realpathSync(serverReal), target);
    if (serverSegs !== null && serverSegs.length > 0) {
      if (serverSegs[0] === 'artifacts') {
        return verifyRegisteredArtifact(catalog, 'server/' + serverSegs.join('/'), target);
      }
      const catalogKey = 'server/' + serverSegs.join('/');
      if (
        serverSegs[0] === 'docs' &&
        serverSegs[1] === 'verification' &&
        catalog.entries?.[catalogKey]
      )
        return verifyRegisteredArtifact(catalog, catalogKey, target);
      if (serverSegs[0] === 'docs' || (serverSegs.length === 1 && serverSegs[0] === 'README.md')) {
        if (!fs.existsSync(target)) throw new Error('missing maintained document target');
        return 'cross-domain-local';
      }
      throw new Error('cross-domain link must target server docs or registered server artifacts');
    }
  }

  throw new Error('missing maintained document target');
}
