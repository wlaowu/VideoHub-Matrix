// Intercept gallery assets locally. Only the development workstation uses loopback.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { accessibilityChecks } from './accessibility.mjs';
import { verifyWorkstation } from './workstation.mjs';
import { rasterFlags } from './review-browser.mjs';

const requireServer = createRequire(new URL('../../server/package.json', import.meta.url));
const { chromium } = requireServer('playwright');
const { expect } = requireServer('playwright/test');
const { values } = parseArgs({
  options: { baseline: { type: 'string' }, output: { type: 'string' } },
});
const artifacts = fileURLToPath(new URL('../../artifacts/', import.meta.url));
const gallery = join(artifacts, 'ui-gallery');
for (const file of ['index.html', 'web.html'])
  assert.ok(existsSync(join(gallery, file)), '请先构建组件展示中心 artifacts/ui-gallery/' + file);
const output = resolve(values.output ?? join(artifacts, 'ui-visual'));
const baseline = values.baseline && realpathSync(values.baseline);
assert.ok(output.startsWith(artifacts), '截图目录必须放在仓根 artifacts/ 内');
mkdirSync(output, { recursive: true });
assert.notEqual(realpathSync(output), baseline, '截图输出目录不能覆盖基准目录');
const audit = accessibilityChecks(output);

const origin = 'https://gallery.invalid';
const executablePath =
  process.env.CHROMIUM_PATH ||
  process.env.CHROME_PATH ||
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  ['/usr/bin/chromium', '/usr/bin/google-chrome', chromium.executablePath()].find(existsSync);
assert.ok(executablePath, '请用 CHROMIUM_PATH 指定本机 Chromium 或 Chrome 可执行文件');

const examples = ['standard', 'comparison', 'compact', 'cursor', 'empty', 'busy'];
const pager = (page, name) => page.locator(`[data-example="${name}"]`).getByRole('navigation');
const previous = (nav) => nav.getByRole('button', { name: /上一页/ });
const next = (nav) => nav.getByRole('button', { name: /下一页/ });
const current = (nav, number) =>
  expect(nav.locator('[aria-current="page"]')).toHaveText(new RegExp('^\\D*' + number + '\\b'));

async function checkGeometry(page, target) {
  const issues = await page.evaluate((desktop) => {
    const root = document.documentElement;
    const errors = [];
    if (root.scrollWidth > root.clientWidth) errors.push('页面横向溢出');
    for (const sample of document.querySelectorAll('[data-example]')) {
      const box = sample.getBoundingClientRect();
      if (sample.dataset.example === 'form' && root.clientWidth >= 760) {
        const input = sample.querySelector('input[name="sampleName"]').getBoundingClientRect();
        const submit = sample.querySelector('[type="submit"]').getBoundingClientRect();
        if (Math.abs(input.bottom - submit.bottom) > 3) errors.push('表单主操作与输入框没有对齐');
      }
      if (sample.scrollWidth > sample.clientWidth + 1)
        errors.push(sample.dataset.example + ' 溢出');
      for (const el of sample.querySelectorAll('button, input, select, .task-status, progress')) {
        const rect = el.getBoundingClientRect();
        if (!el.getClientRects().length) continue; // Collapsed page numbers on narrow layouts.
        if (el.matches('select[aria-hidden="true"]')) continue; // Radix form proxy.
        const label =
          sample.dataset.example + ' ' + (el.getAttribute('aria-label') || el.innerText);
        if (rect.left < box.left - 1 || rect.right > box.right + 1) errors.push(label + ' 越界');
        if (el.matches('button, input, select')) {
          const minWidth = desktop ? (el.querySelector('svg') ? 30 : 24) : 32;
          if (rect.width < minWidth || rect.height < (desktop ? 30 : 32))
            errors.push(label + ' 控件过小');
        }
        if (el.matches('.task-status') && rect.height < 24) errors.push(label + ' 状态高度不足');
        if (el.matches('progress') && (!rect.width || !rect.height))
          errors.push(label + ' 进度不可见');
      }
    }
    return errors;
  }, target === 'desktop');
  assert.deepEqual(issues, []);
}

async function checkInitialState(page, target) {
  const labels = new Set();
  for (const name of examples) {
    const nav = pager(page, name);
    await expect(nav).toBeVisible();
    await expect(nav).toHaveAccessibleName(/.+/);
    labels.add(await nav.getAttribute('aria-label'));
    await expect(previous(nav)).toBeVisible();
    await expect(previous(nav)).toBeDisabled();
    await expect(next(nav)).toBeVisible();
    if (name === 'empty' || name === 'busy') {
      await expect(nav.locator('button:enabled')).toHaveCount(0);
      if (name === 'empty') await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
    } else {
      await current(nav, 1);
      await expect(next(nav)).toBeEnabled();
    }
  }
  assert.equal(labels.size, examples.length, '同页多个分页导航需要独立的可访问名称');
  const status = page.locator('[data-example="status"]');
  if (target === 'desktop') {
    await expect(status.getByRole('progressbar')).toHaveCount(4);
    await expect(page.locator('#skin')).toHaveCount(0);
  } else {
    await expect(status.getByRole('table', { name: '运营任务' })).toBeVisible();
    await expect(status.getByRole('columnheader')).toHaveCount(4);
  }
  const icons = new Set();
  for (const [state, text] of Object.entries({
    running: '执行中',
    paused: '已暂停',
    completed: '已完成',
    queued: '排队中',
  })) {
    const badge = status.locator(`[data-state="${state}"]`).filter({ has: page.locator('svg') });
    await expect(badge).toHaveText(text);
    const icon = badge.locator('svg[aria-hidden="true"]');
    await expect(icon).toBeVisible();
    icons.add(await icon.innerHTML());
  }
  assert.equal(icons.size, 4, '四种任务状态应有不同轮廓');
  await checkGeometry(page, target);
}

async function checkInteraction(page, target, skin) {
  const main = pager(page, 'standard');
  const compact = pager(page, 'compact');
  const cursor = pager(page, 'cursor');
  await next(main).press('Enter');
  await current(main, 2);
  await expect(next(main)).toBeFocused();
  await expect(next(main)).toHaveCSS('outline-style', 'solid');
  await current(pager(page, 'comparison'), 1);
  await previous(main).press('Space');
  await current(main, 1);
  await expect(main.locator(':focus')).toHaveCount(1);
  if (page.viewportSize().width === 1280) {
    await main.getByText('12', { exact: true }).click();
    await current(main, 12);
    await expect(next(main)).toBeDisabled();
    await page.mouse.move(0, 0);
  }
  await next(compact).press('Enter');
  await current(compact, 2);
  await next(cursor).press('Enter');
  await current(cursor, 2);
  await next(cursor).press('Enter');
  await current(cursor, 3);
  await expect(next(cursor)).toBeDisabled();
  if (target === 'desktop') await expect(cursor.locator('[aria-current="page"]')).toBeFocused();
  else await expect(previous(cursor)).toBeFocused();
  const status = page.locator('[data-example="status"]');
  const pause = page.getByRole('button', { name: '模拟断连' });
  await pause.press('Enter');
  await expect(
    status.locator('[data-stale="true"]').filter({ has: page.locator('svg') }),
  ).toHaveCount(4);
  if (target === 'desktop') {
    const file = page.getByLabel('本地文件预览');
    await file.setInputFiles({
      name: '录入示例.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('sample'),
    });
    await expect(page.locator('.ui-file-name')).toHaveText('录入示例.txt');
    await file.setInputFiles([]);
    await expect(page.locator('.ui-file-name')).toContainText('未选择文件');
    await expect(page.locator('.task-progress[data-stale="true"]')).toHaveCount(4);
    await expect(page.getByRole('progressbar', { name: /上次记录/ })).toHaveCount(4);
  } else {
    await expect(status.getByText(/上次记录/)).toHaveCount(4);
    if (page.viewportSize().width <= 390) {
      const region = status.getByRole('region', { name: '运营任务' });
      await page.keyboard.press('Tab');
      await expect(region).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await region.evaluate((el) => el.scrollTo({ left: 0, behavior: 'instant' }));
      assert.equal(await page.evaluate(() => window.scrollX), 0);
    }
  }
  await expect(page.getByText('以下为上次连接的记录。')).toBeVisible();
  await page.getByRole('button', { name: '恢复连接' }).press('Enter');
  await expect(status.locator('[data-stale="true"]')).toHaveCount(0);
  await checkGeometry(page, target);

  const form = page.locator('[data-example="form"]');
  const input = form.getByRole('textbox', { name: '名称' });
  const group = form.getByRole('combobox', { name: '所属列表' });
  const apply = form.getByRole('button', { name: '应用示例' });
  const feedback = form.getByRole('status');
  await expect(input).toHaveValue('');
  await expect(apply).toBeVisible();
  await expect(apply).toBeDisabled();
  await input.fill('夏日片段');
  await expect(group).toBeVisible();
  if (target === 'desktop') {
    await group.click();
    await page.getByRole('option', { name: '发布记录' }).click();
  } else {
    const original = await group.inputValue();
    await group.click();
    await expect.poll(() => group.evaluate((el) => el.matches(':open'))).toBe(true);
    await expect(group.locator('option:checked')).toBeVisible();
    await expect(group).toHaveCSS('appearance', 'base-select');
    await page.keyboard.press('End');
    await page.keyboard.press('Escape');
    await expect(group).toHaveValue(original);
    await expect(group).toBeFocused();
    await group.press('Space');
    await expect(group.locator('option:checked')).toBeVisible();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(group).toHaveValue('发布记录');
  }
  await expect(apply).toBeEnabled();
  if (target === 'web' && page.viewportSize().width === 1280) {
    // The exact same controls must keep their state when a scope changes palette.
    const look = page.getByRole('combobox', { name: '管理台外观' });
    const primaryColor = () => apply.evaluate((el) => getComputedStyle(el).backgroundColor);
    const initial = await primaryColor();
    const currentPage = main.locator('[aria-current="page"]');
    await expect(currentPage).toHaveCSS('background-color', initial);
    await look.selectOption(skin === 'emerald' ? 'postiz' : 'emerald');
    await expect.poll(primaryColor).not.toBe(initial);
    await expect(input).toHaveValue('夏日片段');
    await current(main, 12);
    await look.selectOption(skin);
    await expect(apply).toHaveCSS('background-color', initial);
    await expect(currentPage).toHaveCSS('background-color', initial);
  }
  await apply.click();
  await expect(feedback).toHaveText('发布记录 · 夏日片段');
  await page.locator('[data-reset]').press('Enter');
  for (const nav of [main, compact, cursor]) await current(nav, 1);
  await expect(input).toHaveValue('');
  if (target === 'desktop') await expect(group).toHaveText('素材库');
  else await expect(group).toHaveValue('素材库');
  await expect(apply).toBeDisabled();
  await expect(feedback).toHaveText('仅在当前预览中生效。');
  if (target === 'web') {
    const example = page.locator('[data-example=review]');
    const password = example.locator('input[name="previewPassword"]');
    const reveal = example.getByRole('button', { name: '显示示例密码' });
    await password.fill('preview');
    await reveal.press('Space');
    await expect(password).toHaveAttribute('type', 'text');
    await expect(reveal).toHaveAttribute('aria-pressed', 'true');
    await reveal.press('Escape');
    await expect(password).toHaveAttribute('type', 'password');
    await expect(password).toHaveValue('preview');
    await password.clear();
    const owner = example.getByRole('combobox', { name: '长列表预览' });
    await expect(owner).toHaveValue('all');
    await owner.press('Space');
    await expect(owner.locator('option:checked')).toBeVisible();
    await page.keyboard.press('End');
    const last = owner.locator('option[value="39"]');
    await expect(last).toBeInViewport();
    assert.ok(await last.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(owner).toHaveValue('37');
    await owner.press('Space');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(owner).toHaveValue('39');
    assert.ok(await owner.evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
    await owner.press('Space');
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(owner).toHaveValue('all');
    await example.getByRole('button', { name: '预览读取失败' }).press('Enter');
    await expect(example.getByRole('alert')).toHaveText('无法读取复核记录。');
    await example.getByRole('button', { name: '重新加载' }).press('Enter');
    await expect(example.getByRole('alert')).toHaveCount(0);
  }
  await page.mouse.move(0, 0);
}

async function checkCatalog(page) {
  const registry = page.locator('#registry');
  const search = registry.getByRole('searchbox', { name: '搜索组件' });
  const pagination = registry.getByText('Pagination', { exact: true });
  await search.fill('pagination');
  await expect(pagination).toBeVisible();
  await expect(registry.getByText('Button', { exact: true })).toHaveCount(0);
  await search.fill('missing-component');
  await expect(pagination).toHaveCount(0);
  await expect(registry.getByRole('status')).toContainText('没有匹配');
  await search.clear();
  await expect(registry.getByText('Button', { exact: true })).toBeVisible();
}

const mismatches = [];
const shot = { animations: 'disabled', caret: 'hide' };
async function capturePager(page, example) {
  // Apply the same layout and viewport offset before each rasterization. Changing
  // order only during the second screenshot can round a curve differently at 1x.
  const style = await page.addStyleTag({
    content: `article:has([data-example="${example}"]) { order: -1 }`,
  });
  try {
    const nav = pager(page, example);
    await nav.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    return await nav.screenshot(shot);
  } finally {
    await style.evaluate((el) => el.remove());
  }
}

async function capture(page, name) {
  // Let a just-switched theme, scrolled select and local fonts finish painting.
  // Keep exact screenshot equality and ignore no changed pixels.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (item) =>
            item.playState === 'running' &&
            Number.isFinite(item.effect?.getComputedTiming().endTime),
        )
        .map((item) => item.finished),
    );
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const image = await page.screenshot({ ...shot, fullPage: true, path: join(output, name) });
  // Capture both examples at the same grid position to avoid tile-edge antialiasing
  // differences. The original layout is covered by the full-page shot and checkGeometry.
  const standard = await capturePager(page, 'standard');
  const comparison = await capturePager(page, 'comparison');
  if (!standard.equals(comparison)) {
    writeFileSync(join(output, 'standard-' + name), standard);
    writeFileSync(join(output, 'comparison-' + name), comparison);
    mismatches.push(name + ' 两个等宽标准分页的实际外观不一致');
  }
  if (baseline) {
    if (!image.equals(readFileSync(join(baseline, name))))
      mismatches.push(name + ' 与指定基准截图不同');
  }
  return standard;
}

async function verify(browser, target, widths, themes, skin) {
  const page = await browser.newPage({
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(5000);
  const issues = [];
  page.on('pageerror', (error) => issues.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = resolve(gallery, '.' + decodeURIComponent(url.pathname));
    if (
      url.origin !== origin ||
      !existsSync(file) ||
      !realpathSync(file).startsWith(gallery + sep)
    ) {
      issues.push('预览资源缺失或非本地资源 ' + url.pathname);
      return route.abort();
    }
    return route.fulfill({ path: file });
  });
  await page.goto(origin + (target === 'desktop' ? '/index.html' : '/web.html'));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  if (skin) {
    const look = page.getByRole('combobox', { name: '管理台外观' });
    await expect(look).toHaveValue('emerald');
    await look.selectOption(skin);
    if (skin === 'emerald') {
      await expect(page.locator('.gallery-frame')).toHaveAttribute('data-matrix-theme', 'emerald');
    } else {
      await expect(page.locator('.gallery-frame')).not.toHaveAttribute('data-matrix-theme');
    }
  }
  await checkCatalog(page);
  for (const width of widths) {
    await page.setViewportSize({
      width,
      height: width === 2560 ? 1392 : width === 760 ? 560 : 900,
    });
    const appearances = [];
    for (const theme of width === 390 ? [...themes, 'forced'] : themes) {
      const name =
        (skin === 'emerald' ? 'web-emerald' : target) + '-' + width + '-' + theme + '.png';
      console.log(name);
      await page.emulateMedia({ forcedColors: theme === 'forced' ? 'active' : 'none' });
      await page.selectOption('#theme', theme === 'forced' ? 'light' : theme);
      if (skin === 'emerald') {
        const expectedText = theme === 'dark' ? '#edfbf5' : '#132b23';
        await expect
          .poll(() =>
            page
              .locator('.gallery-frame')
              .evaluate((element) =>
                getComputedStyle(element).getPropertyValue('--matrix-text').trim(),
              ),
          )
          .toBe(expectedText);
        if (theme === 'forced') {
          await expect
            .poll(() =>
              page
                .locator('select[name="sampleGroup"]')
                .evaluate((element) => getComputedStyle(element).color),
            )
            .toMatch(/^rgb\((0|255), (0|255), (0|255)\)$/);
        } else {
          const expectedControlText = theme === 'dark' ? 'rgb(237, 251, 245)' : 'rgb(19, 43, 35)';
          await expect
            .poll(() =>
              page
                .locator('select[name="sampleGroup"]')
                .evaluate((element) => getComputedStyle(element).color),
            )
            .toBe(expectedControlText);
        }
      }
      await page.evaluate(async () => {
        document.activeElement.blur();
        window.scrollTo(0, 0);
        await document.fonts.ready;
      });
      await checkInitialState(page, target);
      assert.equal(
        await page.evaluate(() => matchMedia('(forced-colors: active)').matches),
        theme === 'forced',
        name + ' 浏览器强制配色状态不符',
      );
      if (theme === 'forced') {
        const current = pager(page, 'standard').locator('[aria-current="page"]');
        await expect(current).toHaveCSS('text-decoration-line', 'underline');
        if (target === 'web') {
          await expect(current).toHaveCSS('outline-style', 'solid');
          await expect(current).toHaveCSS('outline-width', '2px');
          await expect(current).toHaveCSS('outline-offset', '-4px');
        }
      }
      if (theme !== 'forced') await audit(page, name);
      const appearance = await capture(page, name);
      assert.ok(
        !appearances.some((image) => image.equals(appearance)),
        name + ' 分页主题切换未生效',
      );
      appearances.push(appearance);
      await checkInteraction(page, target, skin);
      assert.deepEqual(issues, []);
    }
  }
  await page.close();
}

const browser = await chromium.launch({ executablePath, headless: true, args: rasterFlags });
try {
  const environment = {
    platform: process.platform,
    arch: process.arch,
    browser: browser.version(),
    playwright: requireServer('playwright/package.json').version,
    rasterFlags,
  };
  if (baseline)
    assert.deepEqual(
      environment,
      JSON.parse(readFileSync(join(baseline, 'environment.json'), 'utf8')),
      '基准与本机渲染环境版本不同，请在同一环境中对照',
    );
  writeFileSync(join(output, 'environment.json'), JSON.stringify(environment, null, 2) + '\n');
  await verify(browser, 'desktop', [1280, 2560, 760, 480, 390, 320], ['light', 'dark', 'contrast']);
  for (const skin of ['emerald', 'postiz'])
    await verify(browser, 'web', [1280, 2560, 760, 390, 320], ['light', 'dark'], skin);
  await verifyWorkstation(browser, output, audit);
  assert.deepEqual(mismatches, []);
  console.log('组件交互与视觉检查通过，截图已写入 ' + output);
} finally {
  await browser.close();
}
