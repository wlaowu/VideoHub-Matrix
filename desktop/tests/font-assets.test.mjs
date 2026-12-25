import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

test('offline font kit preserves original bytes licenses and Unicode declaration mapping', () => {
  const kit = fileURLToPath(new URL('../apps/shared/font-kit/', import.meta.url));
  const fonts = path.join(kit, 'assets/fonts');
  const manifest = JSON.parse(fs.readFileSync(path.join(fonts, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.length, 109);
  for (const item of manifest.files) {
    const bytes = fs.readFileSync(path.join(fonts, item.path));
    assert.equal(bytes.length, item.bytes, item.path);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), item.sha256, item.path);
  }
  const css = fs.readFileSync(path.join(kit, 'styles/fonts.css'), 'utf8');
  const declarations = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map((match) => match[1]);
  assert.equal(declarations.length, 105);
  const fira = declarations.filter((rule) => rule.includes('Fira Code'));
  assert.equal(fira.length, 1);
  assert.match(fira[0], /font-weight: 600;/);
  assert.match(fira[0], /FiraCode-SemiBold\.woff2/);
  const referenced = declarations.map((rule) => {
    assert.match(rule, /font-display:\s*swap/);
    assert.match(rule, /font-style:\s*normal/);
    const url = rule.match(/url\(['"]?([^)'"\s]+)['"]?\)/)?.[1];
    assert.ok(url && !url.startsWith('http'));
    return path.relative(fonts, path.resolve(kit, 'styles', url)).replaceAll('\\', '/');
  });
  assert.deepEqual(
    referenced.sort(),
    manifest.files
      .filter((item) => item.path.endsWith('.woff2'))
      .map((item) => item.path)
      .sort(),
  );
  assert.equal(declarations.filter((rule) => /unicode-range:/.test(rule)).length, 102);
});

test('standalone help ships the same Fira Code face and license without the desktop bundle', () => {
  const help = new URL('../apps/web/public/help/', import.meta.url);
  const fonts = new URL('../apps/shared/font-kit/assets/fonts/', import.meta.url);
  const page = fs.readFileSync(new URL('google-oauth.html', help), 'utf8');
  assert.match(page, /url\(['"]\.\/fira-code\/FiraCode-SemiBold\.woff2['"]\)/);
  for (const file of ['fira-code/FiraCode-SemiBold.woff2', 'fira-code/OFL.txt']) {
    assert.deepEqual(fs.readFileSync(new URL(file, help)), fs.readFileSync(new URL(file, fonts)));
  }
});
