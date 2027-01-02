// Run after the two full UI reviews, Windows captures and the offline reader build.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const packages = createRequire(new URL('../../server/package.json', import.meta.url));
const { chromium, expect } = packages('playwright/test');
const run = process.argv[2] ?? '';
assert.match(run, /^(?:[a-z0-9-]+)?$/);
const output = resolve('artifacts/ui-review', run, 'comparison');
mkdirSync(output, { recursive: true });
const board = pathToFileURL(resolve('docs/ui-optimization/界面验收对照.html')).href;
const reader = pathToFileURL(resolve('docs/00-项目管理中心/阅读.html')).href;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
});
const report = { scenes: 0, images: 0, links: [], issues: [], scans: [] };
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  p.on('requestfailed', (r) => {
    if (r.failure()?.errorText !== 'net::ERR_ABORTED')
      report.issues.push(new URL(r.url()).pathname.split('/').at(-1));
  });
  p.on('pageerror', (e) => report.issues.push(e.name));
  await p.route(/^https?:/, (route) => {
    report.issues.push('external request');
    return route.abort();
  });
  await p.goto(board);
  const choices = (id) => p.locator('#' + id + ' button');
  async function inspect() {
    await expect(p.locator('#compare .fail')).toHaveCount(0);
    const seen = await p.locator('#compare img').evaluateAll(async (images) => {
      await Promise.all(images.map((img) => img.decode()));
      return images.filter((img) => img.naturalWidth > 0).length;
    });
    assert.ok(seen);
    report.scenes++;
    report.images += seen;
  }
  for (const group of await choices('platform').all()) {
    await group.evaluate((button) => button.click());
    for (const entry of await choices('pages').all()) {
      await entry.evaluate((button) => button.click());
      const sizes = await choices('sizes').all();
      for (const size of sizes.length ? sizes : [null]) {
        await size?.evaluate((button) => button.click());
        const modes = await choices('views').all();
        for (const mode of modes.length ? modes : [null]) {
          await mode?.evaluate((button) => button.click());
          await inspect();
        }
      }
    }
  }
  await p.goto(board + '#web/overview/light/during');
  await p.reload();
  await p.addScriptTag({ path: packages.resolve('axe-core/axe.min.js') });
  for (const width of [1440, 1280, 760, 390, 320]) {
    await p.setViewportSize({ width, height: width > 960 ? 900 : 740 });
    await p.evaluate(async () => Promise.all([...document.images].map((i) => i.decode())));
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if ([1440, 390].includes(width)) {
      await p.screenshot({ path: resolve(output, 'board-' + width + '.png') });
      const scan = await p.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'],
          },
        });
        return {
          width: innerWidth,
          violations: result.violations.map((i) => i.id),
          manual: result.incomplete.map((i) => i.id),
        };
      });
      report.scans.push(scan);
      assert.deepEqual(scan.violations, []);
    }
  }
  report.links = await p
    .locator('a[href*="阅读.html#ui-"]')
    .evaluateAll((items) => items.map((a) => a.hash));
  assert.equal(report.links.length, 6);
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(reader + '#ui-compare');
  const frame = p.frameLocator('#ui-compare iframe');
  await expect(frame.locator('#compare img')).toHaveCount(0);
  await frame.getByRole('button', { name: '载入本机截图' }).press('Enter');
  await expect(frame.locator('#compare img')).toHaveCount(2);
  await frame.getByRole('button', { name: '下拉与反馈' }).press('Enter');
  await frame.getByRole('button', { name: '工作站选择', exact: true }).press('Enter');
  await expect(frame.locator('#compare img')).toHaveCount(1);
  await frame.locator('header a').click();
  await expect(p.locator('#ui-report')).toBeVisible();
  for (const hash of report.links) {
    await p.goto(reader + hash);
    await expect(p.locator(hash)).toBeVisible();
  }
  assert.deepEqual(report.issues, []);
  console.log('board', report.scenes, report.images, report.links.length, report.scans);
} finally {
  writeFileSync(resolve(output, 'board-test.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
