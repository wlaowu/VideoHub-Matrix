// Local render sample, not field INP. No real device calls or networking.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stationSnapshot } from './desktop-snapshot.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const { chromium, expect } = createRequire(new URL('../../server/package.json', import.meta.url))(
  'playwright/test',
);
const dist = resolve(root, 'desktop/dist');
const out = resolve(root, 'artifacts/ui-review/performance');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
});
const issues = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
  });
  page.on('pageerror', (e) => issues.push(e.name));
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    const file = resolve(dist, u.pathname.slice(1) || 'index.html');
    if (
      u.origin !== 'https://station.invalid' ||
      !file.startsWith(dist + sep) ||
      !existsSync(file)
    ) {
      issues.push('unavailable resource');
      return route.abort();
    }
    return route.fulfill({ path: file });
  });
  await page.addInitScript(stationSnapshot, {
    phase: 'CONNECTED',
    count: 100,
    theme: 'light',
    provider: 'mock',
  });
  await page.goto('https://station.invalid/#station/history');
  await expect(page.locator('.collection-job')).toHaveCount(10);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'achromatopsia' });
  await page.screenshot({ path: resolve(out, 'history-grayscale.png') });
  await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' });
  const result = await page.evaluate(async () => {
    const painted = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const longTasks = [];
    const observer = new PerformanceObserver((records) =>
      longTasks.push(...records.getEntries().map((x) => x.duration)),
    );
    observer.observe({ type: 'longtask' });
    const samples = [];
    const input = document.querySelector('input[type=search]');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const count = () => document.querySelectorAll('.collection-job').length;
    const initialNodes = document.getElementsByTagName('*').length;
    for (let step = 0; step < 50; step++) {
      const before = performance.now();
      setValue.call(input, step % 2 === 0 ? 'ui-request-0001' : '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await painted();
      samples.push({
        elapsed: performance.now() - before,
        actual: count(),
        expected: step % 2 === 0 ? 1 : 10,
      });
    }
    await painted();
    observer.disconnect();
    const elapsed = samples.map((s) => s.elapsed).sort((a, b) => a - b);
    return {
      samples,
      initialNodes,
      finalNodes: document.getElementsByTagName('*').length,
      writes: window.writes,
      longTasks,
      p50: elapsed[Math.ceil(0.5 * elapsed.length) - 1],
      p95: elapsed[Math.ceil(0.95 * elapsed.length) - 1],
      max: elapsed.at(-1),
    };
  });
  writeFileSync(
    resolve(out, 'desktop.json'),
    JSON.stringify({ browser: browser.version(), issues, ...result }, null, 2) + '\n',
  );
  assert.deepEqual(issues, []);
  assert.equal(result.writes, 0);
  assert.deepEqual(
    result.samples.filter((s) => s.expected !== s.actual),
    [],
  );
  console.log({
    p50: result.p50,
    p95: result.p95,
    max: result.max,
    longTasks: result.longTasks.length,
    dom: [result.initialNodes, result.finalNodes],
  });
} finally {
  await browser.close();
}
