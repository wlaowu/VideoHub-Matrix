import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

const stage = process.env.UI_FONT_STAGE ?? 'after';
const evidence = path.resolve('artifacts/ui-fonts-20261102', stage);
fs.mkdirSync(evidence, { recursive: true });

async function setup(page: Page) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.legacy_available = false;
    snapshot.account.account = { id: 'synthetic-owner', email: 'publisher-design@example.test' };
    if (snapshot.account.access) snapshot.account.access.expiresAt = '2099-01-02T12:34:56Z';
    snapshot.jobs = Array.from({ length: 12 }, (_, index) => ({
      ...previewJob(
        String(index + 1).padStart(32, '0'),
        [
          '山野影像 Mountain Studio：穿越山川与城市的十二段旅行故事',
          '摄影日记 Episode 02 · 从清晨到日落',
          '海边的家：等待处理与重试',
        ][index % 3],
      ),
      state: index === 2 ? 'error' : index === 3 ? 'paused' : 'ready',
      message: index === 2 ? '连接暂时失败，请检查服务后重试。' : '内容已准备，等待人工检查。',
      created: 1793600000 + index,
      duration: 1234 + index,
    }));
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.task-table')).toBeVisible();
}

async function record(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const metadata = await page.evaluate(() => ({
    time: new Date().toISOString(),
    userAgent: navigator.userAgent,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    theme: document.documentElement.dataset.theme,
    zoom: getComputedStyle(document.documentElement).zoom,
    elements: [
      ...document.querySelectorAll('h1,h2,label,input,select,button,th,td,.hint,.account-facts dd'),
    ]
      .filter((node) => node.getBoundingClientRect().width && node.getBoundingClientRect().height)
      .map((node) => {
        const style = getComputedStyle(node);
        return {
          tag: node.tagName,
          text: node.textContent?.trim().slice(0, 100),
          font: style.fontFamily,
          size: style.fontSize,
          lineHeight: style.lineHeight,
          weight: style.fontWeight,
          numeric: style.fontVariantNumeric,
          rect: node.getBoundingClientRect().toJSON(),
        };
      }),
    fonts: performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.includes('.woff2'))
      .map((entry) => entry.toJSON()),
  }));
  fs.writeFileSync(path.join(evidence, `${name}.json`), JSON.stringify(metadata, null, 2));
  await page.screenshot({ path: path.join(evidence, `${name}.png`) });
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
    true,
  );
}

for (const theme of ['light', 'dark'] as const) {
  test(`font representative comparison ${theme}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await setup(page);
    for (const size of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
      { width: 608, height: 448 },
    ]) {
      await page.setViewportSize(size);
      for (const [name, navigation] of [
        ['tasks', '任务工作台'],
        ['account', '账号与授权'],
        ['settings', '应用设置'],
      ]) {
        await page.getByRole('button', { name: navigation, exact: true }).click();
        await page.locator('main').evaluate((el) => {
          el.scrollTop = 0;
        });
        await record(page, `${name}-${theme}-${size.width}x${size.height}`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel('服务代理', { exact: true }).fill('http://127.0.0.1:7890');
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await record(page, `dialog-${theme}`);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
    expect(errors).toEqual([]);
  });
}

test('actual glyphs numeric widths and font exceptions', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const cjkCandidates = ['HarmonyOS', 'MiSans', 'PingFang', 'Microsoft YaHei', 'Noto Sans SC'];
  const glyphs: Record<string, unknown> = {};
  async function fonts(selector: string, expected: string | string[]) {
    const candidates = Array.isArray(expected) ? expected : [expected];
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    expect(nodeId).toBeGreaterThan(0);
    const result = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    glyphs[selector] = result.fonts;
    if (expected === 'Fira Code') {
      expect(result.fonts).toContainEqual(
        expect.objectContaining({ postScriptName: 'FiraCode-SemiBold', isCustomFont: true }),
      );
    }
    expect(
      result.fonts.some(
        (font) => candidates.some((name) => font.familyName.includes(name)) && font.glyphCount > 0,
      ),
      `${selector} paints with ${result.fonts.map((font) => font.familyName).join(', ')}`,
    ).toBe(true);
  }
  const families = (style: string) =>
    style.split(',').map((entry) => entry.trim().replaceAll(/['"]/g, ''));
  const expectedCjk = ['Noto Sans SC', 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei'];
  const label = page.locator('.task-range-label').first();
  const count = page.locator('.task-range-count').first();
  expect(
    families(await label.evaluate((node) => getComputedStyle(node).fontFamily)).slice(0, 8),
  ).toEqual(['Fira Code', 'InterVariable', ...expectedCjk, 'Segoe UI Variable', 'Segoe UI']);
  await expect(count).toHaveCSS('font-variant-numeric', 'tabular-nums');
  const code = page.locator('.task-job-code').first();
  expect(
    families(await code.evaluate((node) => getComputedStyle(node).fontFamily)).slice(0, 3),
  ).toEqual(['Fira Code', 'JetBrains Mono', 'Cascadia Code']);
  await fonts('.task-range-label', cjkCandidates);
  await fonts('.task-job-code', 'Fira Code');
  await fonts('.task-time-entry time', 'Fira Code');
  await fonts('.task-check-index', 'Fira Code');
  await fonts('.task-range-count', 'Fira Code');
  await fonts('.brand-label strong', 'Fira Code');
  const widths = await page
    .locator('.task-range-count')
    .first()
    .evaluate((element) => {
      const probe = document.createElement('span');
      const style = getComputedStyle(element);
      probe.style.fontFamily = style.fontFamily;
      probe.style.fontSize = style.fontSize;
      probe.style.fontWeight = style.fontWeight;
      probe.style.fontStyle = style.fontStyle;
      probe.style.letterSpacing = style.letterSpacing;
      probe.style.fontVariantNumeric = style.fontVariantNumeric;
      probe.style.position = 'fixed';
      probe.style.visibility = 'hidden';
      document.body.append(probe);
      const values = [
        ...Array.from({ length: 10 }, (_, i) => String(i).repeat(6)),
        '123456',
        '908172',
      ];
      const result = values.map((text) => {
        probe.textContent = text;
        const range = document.createRange();
        range.selectNodeContents(probe);
        return { text, width: range.getBoundingClientRect().width };
      });
      probe.remove();
      return result;
    });
  fs.writeFileSync(path.join(evidence, 'numeric-widths.json'), JSON.stringify(widths, null, 2));
  expect(
    Math.max(...widths.map((item) => item.width)) - Math.min(...widths.map((item) => item.width)),
  ).toBeLessThanOrEqual(0.25);
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
  await fonts('.account-access', cjkCandidates);
  await fonts('.account-identity h2', 'Fira Code');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  const proxy = 'http://代理.test:7890';
  await page.getByLabel('服务代理', { exact: true }).fill(proxy);
  await page.evaluate(() => document.fonts.ready);
  await fonts('label[for="service-proxy"]', cjkCandidates);
  // A native input paints its value in the browser's user-agent shadow tree.
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '#service-proxy',
  });
  const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: -1, pierce: true });
  const editor = node.shadowRoots
    ?.flatMap((shadow) => shadow.children ?? [])
    .find((child) => child.children?.some((text) => text.nodeValue === proxy));
  if (!editor) throw new Error('Input editor must expose real text rendering');
  const { nodeId: editorId } = await cdp
    .send('DOM.pushNodesByBackendIdsToFrontend', { backendNodeIds: [editor.backendNodeId] })
    .then((result) => ({ nodeId: result.nodeIds[0] }));
  const inputFonts = await cdp.send('CSS.getPlatformFontsForNode', { nodeId: editorId });
  glyphs['input-value'] = inputFonts.fonts;
  expect(
    inputFonts.fonts.some(
      (font) => cjkCandidates.some((name) => font.familyName.includes(name)) && font.glyphCount > 0,
    ),
  ).toBe(true);
  expect(
    inputFonts.fonts.some((font) => font.familyName.includes('Fira Code') && font.glyphCount > 0),
  ).toBe(true);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await fonts('dialog h2', cjkCandidates);
  await fonts('dialog .primary', cjkCandidates);
  fs.writeFileSync(path.join(evidence, 'rendered-fonts.json'), JSON.stringify(glyphs, null, 2));
  await cdp.detach();
});

test('slow fonts leave real controls usable and recover without losing a draft', async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested: string[] = [];
  await page.route('**/*.woff2', async (route) => {
    requested.push(route.request().url());
    await held;
    await route.continue();
  });
  try {
    await setup(page);
    await expect.poll(() => requested.length).toBeGreaterThan(0);
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    const input = page.getByLabel('服务代理', { exact: true });
    await input.fill('http://127.0.0.1:7890');
    await expect(input).toHaveValue('http://127.0.0.1:7890');
    await expect(page.getByRole('button', { name: '保存网络设置', exact: true })).toBeEnabled();
    // Playwright screenshots wait for fonts by default; capture the pending-font frame itself.
    const capture = await page.context().newCDPSession(page);
    const frame = await capture.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(
      path.join(evidence, 'slow-font-fallback.png'),
      Buffer.from(frame.data, 'base64'),
    );
    await capture.detach();
    release();
    await page.evaluate(() => document.fonts.ready);
    await expect(input).toHaveValue('http://127.0.0.1:7890');
    await page.getByRole('button', { name: '保存网络设置', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '网络设置已保存' })).toBeVisible();
    await page.screenshot({ path: path.join(evidence, 'slow-font-recovered.png') });
    expect(requested.every((url) => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
  } finally {
    release();
  }
});

test('font failures preserve readable navigation forms and dialog keyboard behavior', async ({
  page,
}) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*.woff2', (route) => {
    requests.push(route.request().url());
    return route.abort('failed');
  });
  await setup(page);
  await page.evaluate(() => document.fonts.ready);
  expect(requests.length).toBeGreaterThan(0);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.task-range-label',
  });
  const fallback = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  expect(fallback.fonts.some((font) => !font.isCustomFont && font.glyphCount > 0)).toBe(true);
  fs.writeFileSync(
    path.join(evidence, 'failed-fonts-fallback.json'),
    JSON.stringify(fallback, null, 2),
  );
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.getByLabel('服务代理', { exact: true }).fill('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '保存并继续', exact: true })).toBeFocused();
  await page.screenshot({ path: path.join(evidence, 'failed-font-dialog.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
  expect(errors).toEqual([]);
  await cdp.detach();
});
