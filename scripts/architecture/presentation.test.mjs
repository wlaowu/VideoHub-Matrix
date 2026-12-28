// Verify the exported local files, including the links into the technical atlas.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const { chromium } = createRequire(import.meta.url)('../../server/node_modules/playwright');
const docs = new URL('../../docs/', import.meta.url);
const deck = new URL('03-架构演示/index.html', docs);
const notes = JSON.parse(readFileSync(new URL('源图/讲解.json', deck), 'utf8'));
const maps = JSON.parse(readFileSync(new URL('05-技术架构/07-架构图/讲解.json', docs), 'utf8'));

test('03 断网放映、讲解、缩放与 05 跨文档链接', async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, reducedMotion: 'reduce' });
  const unexpected = [];
  context.on('request', (r) => {
    if (/^https?:/.test(r.url())) unexpected.push(r.url());
  });
  context.on('page', (p) => p.on('pageerror', (e) => unexpected.push(e.message)));
  const p = await context.newPage();
  p.setDefaultTimeout(4000);
  const key = (k) => p.keyboard.press(k);
  const pageNumber = async (n) =>
    p.waitForFunction(
      (n) =>
        document.querySelector('#count').textContent.startsWith(String(n).padStart(2, '0') + ' '),
      n,
    );
  await p.goto(deck.href);
  await pageNumber(1);
  assert.deepEqual(
    await p.evaluate(() => JSON.parse(document.querySelector('#chapters').textContent)),
    notes,
  );
  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
    [1280, 720],
    [1024, 768],
    [820, 820],
    [760, 560],
    [390, 844],
    [320, 700],
    [800, 390],
  ]) {
    await p.setViewportSize({ width, height });
    const issues = await p.evaluate(() => {
      const issues = [];
      for (const el of document.querySelectorAll('#progress a')) {
        history.replaceState(null, '', el.hash);
        paint();
        const title = el.title;
        for (const index of [-1, 0, 1, 2, 3]) {
          guide(index);
          const svg = document.querySelector('#paper > svg.active');
          const r = svg.getBoundingClientRect(),
            v = stage.getBoundingClientRect();
          if (
            r.left < v.left - 1 ||
            r.top < v.top - 1 ||
            r.right > v.right + 1 ||
            r.bottom > v.bottom + 1 ||
            r.width < 120 ||
            document.body.scrollWidth > innerWidth + 1 ||
            document.body.scrollHeight > innerHeight + 1
          )
            issues.push([title, index, '页面越界']);
          if (index >= 0) {
            if (
              aside.scrollWidth > aside.clientWidth + 1 ||
              !svg.querySelector('[data-meta-title]:not(.dim)') ||
              document.querySelector('#steps p:not([hidden])').textContent !==
                chapters[current].notes[index][1]
            )
              issues.push([title, index, '讲解不匹配']);
          } else {
            for (const node of svg.querySelectorAll('[data-meta-title]')) {
              const b = node.getBoundingClientRect();
              if (
                !node.contains(
                  document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2),
                )
              )
                issues.push([title, node.dataset.metaTitle, '点击穿透']);
            }
          }
        }
      }
      guide(-1);
      return issues;
    });
    assert.deepEqual(issues, [], width + '×' + height + ' ' + JSON.stringify(issues.slice(0, 3)));
  }
  await p.setViewportSize({ width: 1366, height: 768 });
  await key('Home');
  await pageNumber(1);
  assert.equal(await p.isDisabled('#prev'), true);
  await key('ArrowRight');
  await pageNumber(2);
  await key('Control+k');
  await p.fill('#filter', '__no_match__');
  assert.equal(await p.locator('#results button').count(), 0);
  await p.fill('#filter', 'Nginx');
  await key('Enter');
  await pageNumber(3);
  await p.locator('#paper svg.active [data-meta-title="Nginx"]').click();
  assert.equal(await p.isVisible('aside'), true);
  await key('4');
  assert.equal(await p.innerText('#steps p:visible'), notes[2].notes[3][1]);
  await key('Escape');
  await key('Escape');
  assert.equal(await p.isVisible('aside'), false);
  await p.click('#plus');
  assert.equal(await p.innerText('#fit'), '150%');
  await p.mouse.move(650, 400);
  await p.mouse.down();
  await p.mouse.move(740, 420, { steps: 4 });
  await p.mouse.up();
  assert.ok(await p.evaluate(() => dx > 0));
  await p.evaluate(() => zoom(4));
  await p.mouse.move(290, 200);
  await p.mouse.down();
  await p.mouse.move(290, 30);
  await p.mouse.up();
  await p.mouse.move(550, 210);
  assert.equal(await p.evaluate(() => drag), null);
  await key('Tab');
  const missing = await p.evaluate(() => {
    const result = [];
    const view = stage.getBoundingClientRect();
    for (const node of document.querySelectorAll('svg.active [data-meta-title]')) {
      node.focus();
      const r = node.getBoundingClientRect();
      if (r.right < view.left || r.left > view.right || r.bottom < view.top || r.top > view.bottom)
        result.push(node.dataset.metaTitle);
    }
    return result;
  });
  assert.deepEqual(missing, []);
  await key('0');
  await key('f');
  await p.waitForFunction(() => document.fullscreenElement);
  await key('f');
  await p.waitForFunction(() => !document.fullscreenElement);
  await key('End');
  await pageNumber(20);
  assert.equal(await p.isDisabled('#next'), true);
  await p.goBack();
  await pageNumber(3);
  const target = await context.newPage();
  const seen = new Set(),
    read = new Set();
  for (const [i, note] of notes.entries()) {
    await p.goto(deck.href + '#p' + String(i + 1).padStart(2, '0'));
    await pageNumber(i + 1);
    const links = await p.locator('#topics a').evaluateAll((els) => els.map((el) => el.href));
    assert.equal(links.length, note.topics.length + 1);
    for (const [j, id] of note.topics.entries()) {
      const url = new URL(links[j]);
      assert.equal(url.hash, '#map-' + id);
      if (seen.has(id)) continue;
      await target.goto(url.href);
      await target.waitForFunction(
        (title) =>
          document.querySelector('#paper > svg.active')?.getAttribute('aria-label') === title,
        maps.find((ch) => ch.id === id).title,
      );
      seen.add(id);
    }
    const manual = links.at(-1);
    assert.equal(new URL(manual).hash, '#' + note.guide);
    read.add(manual);
  }
  assert.deepEqual(seen, new Set(maps.map((ch) => ch.id)));
  for (const url of read) {
    await target.goto(url);
    await target.waitForSelector(new URL(url).hash + '.active');
  }
  for (const url of await p.locator('a[href]').evaluateAll((els) => els.map((a) => a.href)))
    assert.ok(existsSync(fileURLToPath(url)), url);
  assert.deepEqual(unexpected, []);
  t.diagnostic(
    notes.length + ' 页，' + seen.size + ' 张技术图，' + read.size + ' 个关联手册章节，无外部请求',
  );
});
