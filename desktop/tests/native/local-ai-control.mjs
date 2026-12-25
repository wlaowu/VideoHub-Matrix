import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

const launch = process.env.VIDEO_PUBLISHER_TEST_CONTROL_URL;
if (!launch) throw new Error('Only run from the isolated native HTTP test.');
const browser = await chromium.launch({ channel: 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const failures = [];
  page.on('requestfailed', () => failures.push('network-failure'));
  await page.goto(launch);
  await page.getByRole('button', { name: 'Continue with ChatGPT' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('button.primary')?.disabled);
  // The native HTTP service only serves HTML, CSS, scripts and fonts.
  const logo = page.locator('.local-header .brand-loading-mark img');
  assert.deepEqual(
    await logo.evaluate(async (image) => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }),
    [256, 256],
  );
  await page.evaluate(() => document.fonts.ready);
  // Windows can render the control's Chinese text using a screen font. Exercise the
  // shipped fallback through its declared Unicode ranges even when it isn't selected.
  await page.evaluate(() => document.fonts.load('400 16px "Noto Sans SC"', '本機控制臺'));
  const source = JSON.parse(
    fs.readFileSync('apps/shared/font-kit/assets/fonts/manifest.json', 'utf8'),
  );
  const fontUrls = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.includes('.woff2')),
  );
  assert.ok(fontUrls.length > 1 && fontUrls.length < 102, 'Only needed local Unicode slices load');
  for (const url of fontUrls) {
    assert.equal(new URL(url).origin, new URL(launch).origin);
    const response = await page.request.get(url);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['content-type'], 'font/woff2');
    const hash = crypto
      .createHash('sha256')
      .update(await response.body())
      .digest('hex');
    assert.ok(source.files.some((file) => file.sha256 === hash));
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const glyphs = {};
  for (const [selector, family] of [
    ['h1', /HarmonyOS Sans SC|MiSans|PingFang SC|Microsoft YaHei|Noto Sans SC/i],
    ['button.primary', /Fira Code/i],
  ]) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    assert.ok(nodeId);
    const result = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    glyphs[selector] = result.fonts;
    assert.ok(result.fonts.some((font) => family.test(font.familyName) && font.glyphCount > 0));
  }
  assert.match(
    await page.locator('.local-code').evaluate((node) => getComputedStyle(node).fontFamily),
    /monospace/i,
  );
  fs.mkdirSync('artifacts/ui-fonts-20261102', { recursive: true });
  fs.writeFileSync(
    'artifacts/ui-fonts-20261102/local-ai-native-fonts.json',
    JSON.stringify(
      {
        engine: browser.version(),
        glyphs,
        loadedSlices: fontUrls.length,
        byteHashesVerified: true,
      },
      null,
      2,
    ),
  );
  await cdp.detach();
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(
    await page.getByRole('button', { name: '生成文字', exact: true }).isDisabled(),
    true,
  );
  const state = await page.evaluate(async () => (await fetch('/local/status')).json());
  assert.equal(state.connected, false);
  assert.equal(state.plan_enabled, false);
  const keyBefore = await page.evaluate(
    async (csrf) =>
      (
        await fetch('/local/key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Local-CSRF': csrf },
          body: '{}',
        })
      ).json(),
    state.csrf,
  );
  await page.getByRole('button', { name: '重置本机 Key' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  const keyAfter = await page.evaluate(
    async (csrf) =>
      (
        await fetch('/local/key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Local-CSRF': csrf },
          body: '{}',
        })
      ).json(),
    state.csrf,
  );
  assert.ok(
    typeof keyBefore.key === 'string' &&
      typeof keyAfter.key === 'string' &&
      keyBefore.key !== keyAfter.key,
  );
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('button.primary')?.disabled);
  const locked = await browser.newPage();
  await locked.goto(new URL('/', launch).href);
  await locked.getByRole('status').filter({ hasText: '启动入口' }).waitFor();
  assert.equal(
    await locked.getByRole('button', { name: 'Continue with ChatGPT' }).isDisabled(),
    true,
  );
  await page.screenshot({ path: 'artifacts/local-ai/actual-http-control.png', fullPage: true });
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  console.log(
    'Actual Rust HTTP + production control page: bootstrap, CSRF, rotation, reload, separate-session lock passed.',
  );
} catch (error) {
  // Capture authored UI state only: never print ticket URLs, cookies, Key or request bodies.
  for (const context of browser.contexts())
    for (const page of context.pages()) {
      const notice = await page
        .getByRole('status')
        .textContent()
        .catch(() => 'notice unavailable');
      console.error(`Control notice: ${notice}`);
    }
  throw error;
} finally {
  await browser.close();
}
