// Exercise file:// rather than a web server. UNC folders and offline copies use the same pages.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const { chromium } = createRequire(import.meta.url)('../../server/node_modules/playwright');
const docs = new URL('../../docs/', import.meta.url);
const center = new URL('00-项目管理中心/index.html', docs);
const board = new URL('07-开发任务/index.html', docs);
const snapshot = (url) =>
  JSON.parse(
    readFileSync(url, 'utf8').match(
      /<script id="snapshot" type="application\/json">([\s\S]+?)<\/script>/,
    )[1],
  );
const index = snapshot(center);
const progress = snapshot(board);

test('第一阶段原项双向可查，业务、联调和正式验收分别统计', () => {
  const rows = progress.lists.filter((l) => l.id.startsWith('01-'));
  const old = rows.flatMap((l) => l.original);
  // Only the historical snapshot is fixed. Today's scope and status may change.
  assert.equal(old.length, 52);
  assert.equal(old.filter((o) => o.checked).length, 21);
  const stage = progress.phases.find((p) => p.id === '01');
  assert.deepEqual(
    index.phases.find((p) => p.id === '01'),
    stage,
  );
  const forward = [],
    back = [];
  for (const row of rows) {
    const compact = index.lists.find((l) => l.id === row.id);
    assert.equal(row.track, row.id === '01-05' ? '联调' : '业务');
    assert.equal(compact.track, row.track);
    assert.deepEqual(compact.counts, row.counts);
    assert.equal(compact.total, row.entries.length);
    assert.equal(compact.checked, row.counts['已完成']);
    for (const item of row.entries) {
      assert.ok(
        item.refs.length && item.refs.every((r) => existsSync(new URL(r.url, board))),
        item.id,
      );
      for (const n of item.legacy) back.push([n.includes('/') ? n : row.id + '/' + n, item.id]);
    }
    for (const o of row.original)
      for (const id of o.targets) forward.push([row.id + '/' + o.id, id]);
  }
  assert.deepEqual(back.sort(), forward.sort());
  for (const [track, label] of [
    ['business', '业务'],
    ['joint', '联调'],
  ]) {
    const entries = rows.filter((l) => l.track === label).flatMap((l) => l.entries);
    assert.deepEqual(
      stage[track],
      Object.fromEntries(
        ['已完成', '部分完成', '待验证', '未开发'].map((s) => [
          s,
          entries.filter((e) => e.state === s).length,
        ]),
      ),
    );
  }
  const cases = progress.cases.filter((c) => c.stages.includes('01'));
  assert.deepEqual(stage.acceptance, {
    owned: cases.filter((c) => c.list.startsWith('01-')).length,
    related: cases.length,
    passed: cases.filter((c) => ['已通过', '通过'].includes(c.status)).length,
  });
});

test('管理中心与 07 使用相同的清单、勾选、验收、决策和交付记录', () => {
  for (const kind of ['phases', 'lists', 'work', 'modules', 'cases', 'tasks', 'decisions']) {
    assert.deepEqual(
      index[kind].map((row) => row.id),
      progress[kind].map((row) => row.id),
      kind,
    );
  }
  for (const list of index.lists) {
    const source = progress.lists.find((row) => row.id === list.id);
    assert.equal(list.total, source.steps.length);
    assert.equal(list.checked, source.steps.filter(([ok]) => ok).length);
  }
  assert.deepEqual(index.cases, progress.cases);
  for (const task of progress.tasks) {
    for (const [, src] of task.sources) {
      const target = new URL(src, board);
      assert.ok(
        ['docs', 'desktop', 'server', 'scripts'].some((dir) =>
          target.href.startsWith(new URL('../' + dir + '/', docs).href),
        ) && existsSync(target),
        task.id + ' ' + target.href,
      );
    }
  }
  for (const d of index.decisions) {
    const entry = progress.decisions.find((x) => x.id === d.id);
    for (const key in entry) assert.deepEqual(d[key], entry[key]);
    for (const url of [d.url, ...d.sources.map(([, src]) => src)]) {
      const target = new URL(url, center);
      assert.equal(target.protocol, 'file:');
      assert.ok(existsSync(target), target.href);
    }
  }
  for (const link of index.library) {
    const target = new URL(link.url, center);
    assert.ok(target.href.startsWith(docs.href) && existsSync(target), target.href);
  }
});

test('离线访问、交叉查阅、按天筛选与编号检索', async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ offline: true, viewport: { width: 1440, height: 880 } });
  ctx.setDefaultTimeout(4500);
  const errors = [];
  ctx.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push(r.url());
  });
  ctx.on('requestfailed', (r) => errors.push(r.url() + ' ' + r.failure()?.errorText));
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  const p = await ctx.newPage();
  await p.goto(new URL('index.html', docs).href);
  await p.getByRole('link', { name: '项目管理中心', exact: true }).click();
  await p.locator('.feature').waitFor();
  assert.equal(await p.locator('.stage').count(), index.phases.length - 1);
  assert.equal(await p.locator('.segments a').count(), index.work.length);
  await p.getByRole('link', { name: /决策中心/ }).click();
  const states = p.getByLabel('状态', { exact: true });
  await states.selectOption('pending');
  assert.equal(
    await p.locator('.decision-row').count(),
    index.decisions.filter((d) => d.status === '待确认').length,
  );
  await p.getByLabel('阶段', { exact: true }).selectOption('01');
  await p.goBack();
  assert.equal(await p.getByLabel('阶段', { exact: true }).inputValue(), '');
  await p.goto(board.href + '#lists/01');
  for (const row of ['business', 'joint']) {
    const status = p.locator('[data-track="' + row + '"] [data-state="partial"]');
    const count = progress.phases.find((s) => s.id === '01')[row]['部分完成'];
    assert.equal(await status.locator('strong').innerText(), String(count));
    await status.click();
    await p.locator('[data-track="' + row + '"] [data-state="partial"][aria-current]').waitFor();
    assert.equal(await p.locator('[data-entry]').count(), count);
  }
  await p.locator('.calibration a[href="#lists/01?legacy=1"]').click();
  const lookup = p.getByLabel('查找对照');
  await lookup.fill('01-05#11');
  await p.locator('[data-original="01-05#11"] a.pill').first().click();
  await p.locator('[data-entry]').first().waitFor();
  assert.equal(await p.locator('[data-entry]').count(), 1);
  await p.goBack();
  assert.equal(await lookup.inputValue(), '01-05#11');
  const related = ['lists', 'modules', 'work', 'cases', 'tasks'];
  for (const d of index.decisions) {
    await p.goto(center.href + '#decision/' + d.id);
    await p.waitForFunction(
      (name) => document.querySelector('.reading h2')?.textContent === name,
      d.name,
    );
    const targets = await p.locator('.trace-link').evaluateAll((links) => links.map((a) => a.href));
    const expected = related.flatMap((group) =>
      d[group].map((id) => board.href + '#' + group + '/' + id),
    );
    assert.deepEqual(targets.sort(), expected.sort(), d.id);
  }
  for (const group of related) {
    await p.goto(board.href + '#' + group);
    await p.locator('details[data-id="' + index[group][0].id + '"]').waitFor();
    const links = await p
      .locator('details[data-id] a[href*="#decision/"]')
      .evaluateAll((nodes) =>
        nodes.map((a) => a.closest('details').dataset.id + '/' + a.hash.split('/')[1]),
      );
    const expected = index.decisions.flatMap((d) => d[group].map((id) => id + '/' + d.id));
    // A work item can also cite its original discussion as evidence.
    assert.deepEqual([...new Set(links)].sort(), expected.sort(), group);
  }
  await p.goto(center.href + '#library');
  await p.getByLabel('目录', { exact: true }).selectOption('02-专题研究');
  await p.getByRole('link', { name: '原件恢复说明' }).waitFor();
  await p.goto(center.href + '#library/evidence');
  await p.getByRole('heading', { name: '工程验证记录', exact: true }).waitFor();
  await p.locator('a.result').first().waitFor();
  assert.equal(
    await p.locator('a.result').count(),
    index.library.filter((x) => x.topic === '工程验证').length,
  );
  await p.goto(center.href + '#decision/DEC-006');
  await p.locator('.reading').waitFor();
  assert.match(await p.innerText('.reading h2'), /工作站首次配对/);
  await p.locator('a[href$="#work/1.03"]').click();
  await p.locator('details[data-id="1.03"][open]').waitFor();
  const [project] = await Promise.all([
    p.waitForEvent('popup'),
    p.getByRole('link', { name: /DEC-006/ }).click(),
  ]);
  await project.locator('.reading').waitFor();
  assert.equal(new URL(project.url()).hash, '#decision/DEC-006');
  await project.locator('a[href$="#lists/01-01"]').click();
  await project.locator('details[data-id="01-01"][open]').waitFor();
  await project.close();
  await p.goto(board.href + '#tasks/PM-20261228-005');
  const entry = p.locator('details[data-id="PM-20261228-005"][open]');
  assert.equal(await entry.locator('a[href$="VER-20261228-documentation.md"]').count(), 1);
  await p.goto(board.href + '#tasks/PM-20270101-01-03.19');
  const subtask = p.locator('details[data-id="PM-20270101-01-03.19"][open]');
  await subtask.waitFor();
  assert.match(await subtask.innerText(), /跟踪与目录增量/);
  await p.goto(center.href + '#journal');
  await p.locator('.event').first().waitFor();
  const entries = index.decisions.flatMap((x) => x.events);
  assert.equal(await p.locator('.event').count(), entries.length);
  const date = entries[0].day;
  await p.locator('.dates a[href="#journal/' + date + '"]').click();
  await p.waitForFunction(() => document.querySelectorAll('.timeline section').length === 1);
  assert.equal(await p.locator('.event').count(), entries.filter((e) => e.day === date).length);
  await p.goto(center.href + '#acceptance');
  await p.getByLabel('阶段', { exact: true }).selectOption('01');
  await p.getByLabel('优先级', { exact: true }).selectOption('高');
  const high = index.cases.filter((c) => c.stages.includes('01') && c.priority === '高');
  assert.equal(await p.locator('.test').count(), high.length);
  await p.locator('.test summary').first().click();
  assert.ok((await p.locator('.test[open]').innerText()).includes(high[0].expected));
  await p.goto(center.href + '#acceptance');
  await p.getByText('T31', { exact: true }).click();
  await p.getByRole('link', { name: /DEC-005/ }).click();
  await p.locator('.diagram img').waitFor();
  await p.waitForFunction(() => document.querySelector('.diagram img').naturalWidth > 0);
  assert.match(await p.innerText('.reading'), /24 小时/);
  await p.goto(center.href + '#decision/DEC-017');
  await p.locator('.notice a').click();
  await p.waitForURL(center.href + '#decision/DEC-005');
  await p.keyboard.press('/');
  const input = p.getByRole('searchbox');
  assert.equal(await input.evaluate((el) => el === document.activeElement), true);
  for (const term of ['DEC-006', '1.03', 'M01', 'T31', '01-01', 'PM-20261228-004']) {
    await input.fill(term);
    assert.equal(await p.locator('.result .code').first().textContent(), term);
  }
  await input.fill('<img src=x onerror=alert(1)>');
  assert.equal(await p.locator('#page img').count(), 0);
  assert.equal(await p.locator('.empty').count(), 1);
  await input.press('Escape');
  assert.equal(new URL(p.url()).hash, '#decision/DEC-005');
  // Start a search in the same tick as navigation, before the hashchange handler renders.
  await p.evaluate(() => {
    location.hash = '#decision/DEC-006';
    const input = document.querySelector('#query');
    input.value = 'T31';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await p.locator('.result .code').first().waitFor();
  await input.press('Escape');
  assert.equal(new URL(p.url()).hash, '#decision/DEC-006');
  assert.match(await p.innerText('.reading h2'), /工作站首次配对/);
  await p.goto(center.href + '#diagrams');
  await p.locator('.drawing img').first().waitFor();
  assert.equal(
    await p.locator('.drawing').count(),
    index.library.filter((r) => r.topic === 'SVG' && r.url.includes('/已确认方案/')).length,
  );
  await p.waitForFunction(() =>
    [...document.images].every((img) => img.complete && img.naturalWidth > 0),
  );
  assert.equal(
    await p
      .locator('.drawing')
      .evaluateAll((rows) =>
        rows.every((row) => row.querySelector('.tag') && row.querySelector('a[href$=".drawio"]')),
      ),
    true,
  );
  for (const width of [1440, 1024, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 800 });
    for (const hash of [
      'home',
      'decisions',
      'journal',
      'diagrams',
      'decision/DEC-006',
      'acceptance',
      'library',
    ]) {
      await p.goto(center.href + '#' + hash);
      await p.waitForFunction(
        (hash) =>
          document.title.startsWith(
            hash.startsWith('decision/')
              ? decisions.find((d) => d.id === hash.split('/')[1]).name
              : titles[hash],
          ),
        hash,
      );
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
        hash + ' @ ' + width,
      );
    }
  }
  await p.locator('#menu').click();
  assert.equal(await p.locator('#menu').getAttribute('aria-expanded'), 'true');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#menu').getAttribute('aria-expanded'), 'false');
  await p.locator('#menu').click();
  await p.locator('#dismiss').click();
  assert.equal(await p.locator('#rail').isVisible(), false);
  await p.locator('#menu').click();
  await p.getByRole('link', { name: '技术手册', exact: true }).click();
  await p.locator('article.active').waitFor();
  await p.waitForFunction(() =>
    [...document.images].every((img) => img.complete && img.naturalWidth > 0),
  );
  assert.equal(await p.locator('article').count(), 11);
  assert.deepEqual(errors, []);
});
