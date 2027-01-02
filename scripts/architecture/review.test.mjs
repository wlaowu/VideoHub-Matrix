// The batch is public documentation. Treat the snapshot as inert data during validation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('../../server/node_modules/playwright');
const docs = new URL('../../docs/', import.meta.url);
const center = new URL('00-项目管理中心/index.html', docs);
const board = new URL('07-开发任务/index.html', docs);
const read = (u) => readFileSync(u, 'utf8');
const summary = JSON.parse(
  read(new URL('共用/overview.js', center)).match(/^globalThis\.VHIndex = (\{[\s\S]+\});\s*$/)[1],
);
const batch = summary.batches.at(-1);
const pageURL = new URL(batch.href, docs);
const report = JSON.parse(
  read(new URL('记录.js', pageURL)).match(/^globalThis\.VHAudit = (\{[\s\S]+\});\s*$/)[1],
);
const snapshot = (url) =>
  JSON.parse(
    read(url).match(/<script id="snapshot" type="application\/json">([\s\S]+?)<\/script>/)[1],
  );

test('同一批次的原始口径、检索映射及待确认顺序可交叉追溯', () => {
  assert.equal(report.meta.id, batch.id);
  const data = snapshot(board);
  assert.equal(
    summary.progress.marked,
    data.lists.flatMap((t) => t.steps).filter(([done]) => done).length,
  );
  assert.equal(summary.progress.pending, data.cases.filter((c) => c.status === '待执行').length);
  assert.equal(summary.progress.total, data.lists.flatMap((t) => t.steps).length);
  assert.equal(batch.modules, report.modules.length);
  assert.equal(batch.tests, report.tests.length);
  for (const [dest, source] of [
    ['issues', 'issues'],
    ['decisions', 'decisions'],
    ['roles', 'modules'],
    ['diagrams', 'diagrams'],
    ['trials', 'tests'],
  ]) {
    const rows = summary[dest].filter((r) => r.batch === batch.id);
    assert.equal(report[source].length, rows.length);
    for (const [i, row] of rows.entries()) {
      for (const [key, value] of Object.entries(row))
        if (key !== 'batch') assert.deepEqual(value, report[source][i][key], row.id + ' ' + key);
    }
  }
  const ordered = report.roadmap.flatMap((row) => row[1].split(/\s+/));
  assert.deepEqual(ordered.toSorted(), report.decisions.map((r) => r.id).toSorted());
  for (const d of report.decisions) {
    for (const id of d.needs)
      assert.ok(ordered.indexOf(id) < ordered.indexOf(d.id), d.id + ' 依赖 ' + id);
    if (d.status === '提议中') assert.equal(d.confirmed, null);
  }
  for (const item of report.issues) {
    if (item.evidenceKind === '运行复现') assert.ok(item.checks.length);
    if (item.priority === 'P0') {
      assert.ok(item.checks.length >= 2, item.id);
      assert.ok(item.cross?.why && item.cross?.limit, item.id);
    }
  }
  for (const m of report.modules)
    for (const field of [
      'value',
      'boundary',
      'io',
      'owner',
      'rule',
      'design',
      'actual',
      'evidence',
      'tests',
      'testRefs',
      'cases',
      'accept',
      'advice',
    ])
      assert.ok(m[field]?.length, m.id + ' 缺少 ' + field);
});

test('屏幕模板与图册、演示和组件索引产物一致，保留图纸与记录', () => {
  for (const [template, file, slot, expected] of [
    ['atlas', '05-技术架构/index.html', '<!--diagrams-->', 38],
    ['presentation', '03-架构演示/index.html', '<!--diagrams-->', 20],
    ['inventory', '05-技术架构/依赖索引.html', '__ARCHITECTURE_ROWS__', null],
  ]) {
    const html = read(new URL(file, docs));
    const source = read(new URL(template + '.html', import.meta.url));
    const pieces = source.split(
      /<!--(?:license|diagrams|chapters|topicnames)-->|__ARCHITECTURE_ROWS__/g,
    );
    assert.ok(source.includes(slot));
    assert.ok(html.startsWith(pieces[0]) && html.endsWith(pieces.at(-1)), template);
    let offset = 0;
    for (const piece of pieces) {
      const at = html.indexOf(piece, offset);
      assert.ok(at >= 0, template + ' 产物未跟随模板更新');
      offset = at + piece.length;
    }
    if (expected) {
      const json = html.match(/<script [^>]*id="chapters"[^>]*>([\s\S]*?)<\/script>/)[1];
      assert.equal(JSON.parse(json).length, expected);
    } else {
      const rows = JSON.parse(html.match(/const rows = (\[.*\]);/)[1]);
      assert.ok(rows.length > 0 && rows.every((r) => r.length === 5));
    }
  }
});

async function offline(t) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext({
    offline: true,
    viewport: { width: 1366, height: 768 },
    reducedMotion: 'reduce',
  });
  ctx.setDefaultTimeout(5000);
  const errors = [];
  ctx.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  ctx.on('requestfailed', (r) => errors.push(r.failure()?.errorText + ' ' + r.url()));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  t.after(() => assert.deepEqual(errors, []));
  return p;
}

test('离线审计逐页核对视图、原件、全部详情、图集和本地资源', async (t) => {
  const p = await offline(t);
  await p.goto(pageURL.href);
  const tabs = await p
    .locator('[data-tab]')
    .evaluateAll((nodes) => nodes.map((n) => n.dataset.tab));
  const routes = [...tabs];
  for (const [view, collection] of Object.entries({
    issues: 'issues',
    tests: 'tests',
    requirements: 'stages',
    modules: 'modules',
    decisions: 'decisions',
    maps: 'diagrams',
  })) {
    for (const row of report[collection]) routes.push(view + '/' + row.id);
  }
  const result = await p.evaluate(async (routes) => {
    const failures = [],
      links = new Set();
    const step = async (id) => {
      history.replaceState(null, '', '#' + id);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      const box = document.querySelector('#part');
      if (
        !box.querySelector('h1') ||
        /undefined|\[object Object\]|未找到该编号/.test(box.innerText)
      )
        failures.push([id, '正文']);
      if (document.documentElement.scrollWidth > innerWidth) failures.push([id, '宽度']);
      if (id.startsWith('decisions/') && box.querySelectorAll('.option').length !== 2)
        failures.push([id, '方案']);
      for (const img of box.querySelectorAll('img')) {
        img.loading = 'eager';
        await img.decode();
        if (!img.naturalWidth) failures.push([id, '插图']);
      }
      for (const a of document.querySelectorAll('a[href]')) {
        const link = new URL(a.href);
        if (link.protocol === 'file:') links.add(link.href);
      }
    };
    for (const id of routes) await step(id);
    return { failures, links: [...links] };
  }, routes);
  assert.deepEqual(result.failures, []);
  const paths = new Set();
  for (const link of result.links) {
    const url = new URL(link);
    paths.add(fileURLToPath(url));
    if (url.pathname === pageURL.pathname && url.hash) {
      const local = url.hash.slice(1).split('?')[0];
      assert.ok(local === 'part' || routes.includes(local), link);
    }
  }
  assert.deepEqual(
    [...paths].filter((p) => !existsSync(p)),
    [],
  );
  if (report.meta.id === 'PM-20261228-006') {
    for (const path of [
      'server/apps/frontend/src/components/matrix/recovery/Finance.tsx',
      'server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx',
      'server/scripts/recovery-console/app/api/workstation/route.ts',
    ]) {
      const archive = '04-归档说明/' + report.meta.id + '/' + report.meta.commit + '/';
      assert.ok(paths.has(fileURLToPath(new URL(archive + path.split('/').at(-1) + '.txt', docs))));
      assert.ok(!paths.has(fileURLToPath(new URL('../' + path, docs))), path);
    }
  }
  t.diagnostic(routes.length + ' 个审计页面及详情，' + paths.size + ' 个本地跳转目标');
  await p.goto(pageURL.href + '#maps/01');
  const zoom = p.locator('.js-zoom');
  await zoom.click();
  assert.equal(await zoom.getAttribute('aria-pressed'), 'true');
});

test('文档首页、看板、议题、归档、阅读器和依赖索引可在 file 协议下互查', async (t) => {
  const p = await offline(t);
  const issue = report.issues.find((i) => i.priority === 'P0'),
    decision = issue.proposals[0];
  await p.goto(new URL('index.html', docs).href);
  await p.locator('#q').fill(issue.id);
  await p.locator('#hits a.match').first().click();
  await p.locator('.long').waitFor();
  assert.equal(await p.locator('h1').textContent(), issue.title);
  await p
    .locator('#part a[href="#decisions/' + decision + '"]')
    .first()
    .click();
  await p.locator('.option.proposed').waitFor();
  assert.match(await p.locator('#part').innerText(), /提议中/);
  await p.locator('#q').fill('E16');
  await p.locator('#q').press('Enter');
  await p.waitForURL(/#tests\/E16$/);
  await p.goto(pageURL.href + '#issues');
  await p.locator('[data-filter="case"]').selectOption('none');
  await p.waitForURL(/#issues\?case=none$/);
  assert.equal(
    await p.locator('.issue').count(),
    report.issues.filter((i) => !i.cases.length).length,
  );
  await p.goto(board.href + '#queue');
  await p.locator('[data-pick="stage"]').selectOption('01');
  await p.waitForURL(/stage=01/);
  await p.locator('[data-pick="priority"]').selectOption('P0');
  await p.waitForURL(/priority=P0/);
  const card = p.locator('.lane-item').first();
  await card.locator('summary').click();
  assert.ok(await card.locator('details[open]').count());
  const key = await card.locator('code').innerText();
  await card.locator('a[data-level="P0"]').click();
  await p.locator('.issue').first().waitFor();
  assert.deepEqual(
    await p.locator('.issue').evaluateAll((nodes) => nodes.map((n) => n.dataset.id)),
    report.issues.filter((i) => i.lists.includes(key) && i.priority === 'P0').map((r) => r.id),
  );
  await p.goto(center.href + '#archive');
  await p.locator('[data-rec="0"]').selectOption('问题');
  await p.locator('[data-rec="2"]').selectOption(issue.modules[0]);
  await p.locator('#rec-q').fill(issue.id);
  const row = p.locator('.rec[data-key="' + issue.id + '"]');
  await row.locator('summary').click();
  await row.locator('.rec-links a').first().click();
  await p.locator('.long').waitFor();
  assert.equal(await p.locator('h1').innerText(), issue.title);
  await p.goto(new URL('阅读.html#phase1', center).href);
  await p.getByRole('button', { name: '阅读设置' }).click();
  await p.locator('[data-control="size"][data-value="l"]').click();
  assert.equal(
    await p.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--size').trim(),
    ),
    '20px',
  );
  await p.locator('[data-control="tone"][data-value="evening"]').click();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('html').getAttribute('data-tone'), 'evening');
  await p.locator('#focus').click();
  assert.equal(await p.locator('#focus').getAttribute('aria-pressed'), 'true');
  await p.locator('#q').fill('TikHub');
  await p.locator('.hit').first().click();
  await p.locator('article:visible').first().waitFor();
  await p.goto(new URL('05-技术架构/依赖索引.html', docs).href);
  const first = await p.locator('tr').nth(1).innerText();
  await p.locator('#next').click();
  assert.notEqual(await p.locator('tr').nth(1).innerText(), first);
  await p.getByLabel('查找组件').fill('redis');
  assert.ok(await p.locator('tbody tr').count());
  assert.ok((await p.locator('tbody tr').allInnerTexts()).every((row) => /redis/i.test(row)));
  await p.getByRole('button', { name: '重置' }).click();
  await p.waitForFunction(() => document.querySelectorAll('tbody tr').length === 50);
  assert.equal(await p.locator('tr').nth(1).innerText(), first);
});

test('窄屏切换目录、返回正文与未知编号恢复', async (t) => {
  const p = await offline(t);
  await p.setViewportSize({ width: 390, height: 844 });
  for (const [page, button] of [
    [board, '#menu'],
    [pageURL, '#navButton'],
    [new URL('阅读.html', center), '#navButton'],
  ]) {
    await p.goto(page.href);
    assert.equal(await p.locator(button).getAttribute('aria-expanded'), 'false');
    await p.locator(button).click();
    assert.equal(await p.locator('#rail').isVisible(), true);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator(button).getAttribute('aria-expanded'), 'false');
    assert.equal(await p.locator('#rail').isVisible(), false);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await p.goto(pageURL.href + '#issues/UNKNOWN-999');
  await p.locator('.no-data').waitFor();
  await p.locator('.no-data a').click();
  await p.locator('.registry .issue').first().waitFor();
  assert.equal(await p.locator('[data-id]').count(), report.issues.length);
});

test('长文目录逐篇直达，原件只在查看时加载，当前页和全册打印范围分离', async (t) => {
  const p = await offline(t);
  for (const url of [new URL('阅读.html', center), new URL('05-技术架构/技术手册.html', docs)]) {
    await p.goto(url.href);
    const entries = await p.locator('#chapters-body article').evaluateAll((nodes) =>
      nodes.map((n) => ({
        id: n.id,
        preview: n.querySelector('[data-preview]')?.dataset.preview,
      })),
    );
    const nav = await p
      .locator('#chapters a')
      .evaluateAll((links) => links.map((a) => a.hash.slice(1)));
    assert.deepEqual(
      nav,
      entries.map((r) => r.id),
    );
    assert.equal(new Set(nav).size, nav.length);
    for (const { id, preview } of entries) {
      await p.locator('#chapters a[href="#' + id + '"]').click();
      await p.locator('#' + id + '.active').waitFor();
      assert.equal(await p.locator('article:visible').count(), 1, id);
      assert.equal(await p.locator('iframe').count(), preview ? 1 : 0, id);
      if (preview) {
        const frame = p.frameLocator('iframe');
        await frame.locator('body').waitFor();
        assert.equal(await p.locator('iframe').getAttribute('src'), preview);
        assert.ok(await frame.locator('body').evaluate((el) => el.innerText.trim().length > 0), id);
      }
      await p.evaluate(() => document.fonts.ready);
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
        id,
      );
    }
    const last = entries.filter((r) => !r.preview).at(-1);
    await p.locator('#chapters a[href="#' + last.id + '"]').click();
    await p.locator('#' + last.id + '.active').waitFor();
    await p.evaluate(() => {
      window.print = () => {
        document.body.dataset.printTest = 'ok';
      };
    });
    await p.emulateMedia({ media: 'print' });
    assert.equal(await p.locator('article:visible').count(), 1);
    await p.emulateMedia({ media: 'screen' });
    await p.getByRole('button', { name: '阅读设置' }).click();
    await p.getByRole('button', { name: '全册正文' }).click();
    assert.equal(await p.locator('body').getAttribute('data-print-test'), 'ok');
    await p.emulateMedia({ media: 'print' });
    assert.equal(
      await p.locator('article:visible').count(),
      entries.filter((r) => !r.preview).length,
    );
    await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await p.locator('article:visible').count(), 1);
    await p.emulateMedia({ media: 'screen' });
    t.diagnostic(entries.length + ' 篇，含 ' + entries.filter((r) => r.preview).length + ' 份原版');
  }
});

test('交接和复验在阅读器内互通，专注搜索、章节导航和字号调整可复用', async (t) => {
  const p = await offline(t);
  await p.addInitScript(() => {
    try {
      localStorage.setItem('matrix.documentation.reader.v1', JSON.stringify('旧版本设置'));
    } catch {}
  });
  await p.goto(pageURL.href + '#archive');
  await p.getByRole('link', { name: '阶段性交接记录', exact: true }).click();
  await p.waitForURL(/#handover$/);
  assert.equal(await p.locator('#handover h2').count(), 12);
  await p.locator('#handover a[href="#validation"]').first().click();
  await p.locator('#validation.active').waitFor();
  await p.locator('#toc a').last().click();
  await p.waitForFunction(
    () => document.querySelector('#toc a[aria-current]')?.hash === location.hash,
  );
  await p.locator('#focus').click();
  await p.keyboard.press('/');
  assert.ok(await p.evaluate(() => document.activeElement === document.getElementById('q')));
  await p.locator('#q').fill('复验指引');
  await p.locator('.hit').first().waitFor();
  assert.equal(await p.locator('article:visible').count(), 0);
  await p.keyboard.press('Escape');
  await p.locator('#validation.active').waitFor();
  await p.getByRole('button', { name: '阅读设置' }).click();
  await p.locator('[data-control="font"][data-value="sans"]').click();
  await p.locator('[data-control="size"][data-value="s"]').click();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('html').getAttribute('data-font'), 'sans');
  assert.equal(
    await p
      .locator('#validation p')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    '17px',
  );
  await p.locator('#validation a[href="#replay"]').first().click();
  await p.locator('#replay.active').waitFor();
});

test('三项费用议题对照表与多站统计均来自隔离实测记录', async (t) => {
  const url = new URL('08-测试与验收/阶段审计/PM-20261228-006/index.html', docs);
  const samples = JSON.parse(
    read(new URL('记录.js', url)).match(/^globalThis\.VHAudit = (\{[\s\S]+\});\s*$/)[1],
  ).stats.samples;
  const records = (path) =>
    read(new URL('复验/' + path, url))
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
  assert.deepEqual(
    samples.cross,
    records('04/cross.txt').filter((r) => /^C0[12]-/.test(r.scenario)),
  );
  assert.deepEqual(
    samples.review,
    records('07/run-2.jsonl.txt').filter((r) => r.review.startsWith('R14-')),
  );
  assert.deepEqual(
    samples.realtime,
    records('04/realtime.txt').filter((r) => r.elapsed),
  );
  assert.deepEqual(samples.holds, records('04/holds.txt'));
  assert.deepEqual(samples.stability, records('04/stability.txt'));
  for (const row of samples.stability) {
    assert.equal(
      row.requests,
      row.byMinute.flat().reduce((a, b) => a + b, 0),
    );
    assert.equal(
      row.ok,
      row.byMinute.reduce((n, pair) => n + pair[0], 0),
    );
    assert.equal(row.externalCalls, 0);
    assert.equal(row.alive, row.n);
  }
  const p = await offline(t);
  const contents = () =>
    p
      .locator('.qa-sample table')
      .evaluateAll((tables) =>
        tables.map((table) =>
          Array.from(table.tBodies[0].rows, (r) =>
            Array.from(r.cells, (c) => c.innerText.trim().replaceAll(',', '')),
          ),
        ),
      );
  await p.goto(url.href + '#decisions/Q01');
  const [balances] = await contents();
  assert.deepEqual(
    balances.map((row) => row.slice(2)),
    samples.cross
      .filter((r) => r.scenario.startsWith('C01-'))
      .map((r) => [r.first.GRANTED, r.second.GRANTED || 0, r._sum.reserved].map(String)),
  );
  await p.goto(url.href + '#decisions/Q02');
  await p.waitForFunction(() => document.querySelector('h1').textContent.includes('五分钟'));
  const [clocks] = await contents();
  assert.deepEqual(
    clocks,
    samples.review.map((r) =>
      [r.evidenceStarted, r.marked, r.lookup, r.grants, r.packets].map(String),
    ),
  );
  await p.goto(url.href + '#decisions/Q03');
  await p.locator('.qa-sample').nth(1).waitFor();
  const [pages, holds] = await contents();
  assert.deepEqual(
    pages.map((row) => row.slice(1, 3)),
    ['receipt-before-grant', 'receipt-before-final-sync', 'receipt-still-missing'].map((name) => {
      const row = samples.realtime.find((r) => r.test === name);
      return [row.packets, row.estimateMicros].map(String);
    }),
  );
  assert.deepEqual(
    holds.map((row) => row.slice(1)),
    samples.holds.map((r) => [
      r.grant ? '有' : '无',
      r.probe.next.join('、') || '无',
      String(r.packets),
    ]),
  );
});

test('从首页和管理中心带入同一关键词检索正文、手册和审计，保留返回路径', async (t) => {
  const p = await offline(t);
  const word = '工作站';
  for (const [url, field] of [
    [new URL('index.html', docs), '#q'],
    [center, '#query'],
  ]) {
    await p.goto(url.href);
    await p.locator(field).fill(word);
    for (const [label, kind] of [
      ['项目知识库', '.hit'],
      ['技术手册', '.hit'],
      ['本批审计', '.found'],
    ]) {
      const a = p.locator('.vh-book-links a').filter({ hasText: label });
      await a.click();
      await p.locator(kind).first().waitFor();
      assert.equal(await p.locator('#q').inputValue(), word);
      await p.locator('#q').press('Escape');
      await p.locator('main h1:visible').first().waitFor();
      assert.equal(await p.locator(kind + ':visible').count(), 0);
      await p.goBack();
      // A local file opened by direct navigation may be reloaded without form state.
      await p.locator(field).fill(word);
    }
  }
});

test('归档可按标签、桌面版本和跨日复验日期查找，任务日期保持原值', async (t) => {
  const p = await offline(t);
  await p.goto(center.href + '#archive');
  const releases = new Map();
  for (const b of summary.batches) for (const r of b.releases) releases.set(r.label, r);
  for (const r of releases.values()) {
    await p.getByLabel('归档版本').selectOption(r.label);
    const row = p.locator('.rec[data-key="' + r.label + '"]');
    await row.locator('summary').click();
    assert.equal(await row.locator('.rec-versions code').first().getAttribute('title'), r.sha);
    assert.equal(await row.locator('.rec-date').innerText(), r.tagged.slice(0, 10));
  }
  await p.getByLabel('归档版本').selectOption(batch.client);
  await p.getByLabel('归档类型').selectOption('隔离测试');
  const multiday = report.tests.find((item) => item.days.length > 1);
  assert.ok(multiday);
  for (const day of multiday.days) {
    await p.getByLabel('归档日期').selectOption(day);
    await p.waitForURL((u) => u.hash.includes(day));
    const ids = await p
      .locator('.rec')
      .evaluateAll((rows) => rows.map((r) => r.dataset.key).sort());
    assert.deepEqual(
      ids,
      report.tests
        .filter((r) => r.records.some((row) => [row.start, row.end].some((s) => s.startsWith(day))))
        .map((r) => r.id)
        .sort(),
    );
  }
  await p.getByRole('link', { name: '清空筛选' }).click();
  await p.locator('[data-rec="0"]').selectOption('开发任务');
  await p.locator('[data-key="' + batch.id + '"]').waitFor();
  assert.equal(
    await p.locator('[data-key="' + batch.id + '"] .rec-date').innerText(),
    batch.start.slice(0, 10),
  );
});

test('清除组合筛选后立即选择新值，保留焦点和浏览器返回记录', async (t) => {
  const p = await offline(t);
  const rows = snapshot(board).lists;
  for (const route of [
    {
      url: board.href + '#queue',
      slot: 'data-pick',
      field: 'stage',
      initial: '01',
      next: '02',
      button: '清空筛选',
      result: '.lane-item',
      expected: rows.filter((r) => r.id.startsWith('02-')).length,
    },
    {
      url: pageURL.href + '#issues',
      slot: 'data-filter',
      field: 'priority',
      initial: 'P0',
      next: 'P1',
      button: '重置',
      result: '.issue',
      expected: report.issues.filter((i) => i.priority === 'P1').length,
    },
    {
      url: center.href + '#archive',
      slot: 'data-rec',
      field: '0',
      initial: '问题',
      next: '开发任务',
      button: '清空筛选',
      result: '.rec',
      expected: snapshot(center).tasks.length,
    },
  ]) {
    await p.goto(route.url);
    const selector = (name) => '[' + route.slot + '="' + name + '"]';
    const first = p.locator(selector(route.field));
    const active = () => p.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    const originalLabel = await first.getAttribute('aria-label');
    await first.selectOption(route.initial);
    await p.locator(selector(route.slot === 'data-rec' ? '2' : 'module')).selectOption('M04');
    assert.equal(
      await active(),
      await p
        .locator(selector(route.slot === 'data-rec' ? '2' : 'module'))
        .getAttribute('aria-label'),
    );
    await p.getByRole('link', { name: route.button, exact: true }).first().click();
    assert.equal(await active(), originalLabel);
    await first.selectOption(route.next);
    assert.equal(await p.locator(route.result).count(), route.expected);
    assert.equal(await active(), originalLabel);
    await p.goBack();
    await p.waitForFunction(
      (sel) => document.querySelector(sel)?.value === '',
      selector(route.field),
    );
    await p.goBack();
    await p.waitForFunction(
      (sel) => document.querySelector(sel)?.value === 'M04',
      selector(route.slot === 'data-rec' ? '2' : 'module'),
    );
    assert.equal(await first.inputValue(), route.initial);
  }
});

test('本地存储不可用时仍可阅读、调字、复制原文和返回顶部', async (t) => {
  const p = await offline(t);
  await p.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('test', 'SecurityError');
      },
    });
    // 仅收集此次测试的文本。禁止读写操作系统剪贴板。
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (s) => {
          window.copied = s;
        },
      },
    });
  });
  await p.goto(pageURL.href + '#tests/E15');
  const command = p.locator('main pre').first();
  await command.waitFor();
  assert.equal(await p.locator('html').getAttribute('data-size'), 'm');
  await p.getByRole('button', { name: '阅读设置' }).click();
  await p.getByRole('button', { name: '20', exact: true }).click();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('html').getAttribute('data-size'), 'l');
  const before = await command.textContent();
  assert.ok(before.includes('pulses.mjs'));
  await p.locator('main .vh-copy').first().click();
  assert.equal(await p.evaluate(() => window.copied), before);
  assert.equal(await p.locator('main .vh-copy').first().textContent(), '已复制');
  await p.goto(new URL('阅读.html#phase1', center).href);
  await p.locator('#phase1.active').waitFor();
  assert.equal(await p.locator('html').getAttribute('data-size'), 'm');
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await p.waitForFunction(
    () =>
      Number(document.querySelector('.vh-line').style.transform.match(/scaleX\(([\d.]+)/)?.[1]) >
      0.98,
  );
  await p.getByRole('button', { name: '返回顶部' }).click();
  await p.waitForFunction(() => scrollY === 0);
  assert.equal(await p.evaluate(() => document.activeElement.matches('main, [data-start]')), true);
});

test('退役源码只解析对应批次的原件，拒绝改写、缺失、越界和错误路径', () => {
  execFileSync(
    'python3',
    [
      '-B',
      '-c',
      `
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
from review import check_evidence
import sys

batch = "PM-20261228-006"
commit = "635acacc77db3822f7b441eb33b15a326b452837"
source = "server/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx"
with TemporaryDirectory() as tmp:
    docs = Path(tmp).resolve() / "docs"
    archive = Path("04-归档说明") / batch / commit
    folder = copytree(Path(sys.argv[1]) / archive, docs / archive)
    record = docs / "08-测试与验收" / "阶段审计" / batch / "记录.js"
    def verify(ref=source + ":285-529", sha=commit, path=record):
        tables = {name: {} for name in ("modules", "stages", "diagrams", "tests")}
        tables["issues"] = {"CODE-001": {"id": "CODE-001", "refs": [ref]}}
        check_evidence(path, tables, sha)
    def reject(*args, **kwargs):
        try:
            verify(*args, **kwargs)
        except ValueError:
            return
        raise AssertionError((args, kwargs))
    verify()
    reject(source + ":529-530")
    reject("server/other/RecoveryConsole.tsx:1")
    reject(sha="0" * 40)
    reject(path=record.parents[1] / "another-batch" / "记录.js")
    original = folder / "RecoveryConsole.tsx.txt"
    original.write_bytes(original.read_bytes() + b" ")
    reject()
    original.unlink()
    reject()
`,
      fileURLToPath(docs),
    ],
    { cwd: import.meta.dirname },
  );
});

test('拒绝重复执行、倒序时段、错日归档与误报通过，检查时不写入原件', () => {
  execFileSync(
    'python3',
    [
      '-B',
      '-c',
      `
from copy import deepcopy
from pathlib import Path
from review import check_runs, read_batch

import sys
base = read_batch(Path(sys.argv[1]))
check_runs(base)
for mutation in ("repeat", "wrong_day", "wrong_code", "early_end"):
    data = deepcopy(base)
    trial = next(x for x in data["tests"] if x["kind"] == "通过")
    row = trial["records"][0]
    if mutation == "repeat":
        trial["records"].append(dict(row))
    elif mutation == "wrong_day":
        trial["days"] = []
    elif mutation == "wrong_code":
        row["code"] = 1
    else:
        row["end"] = "2000-01-01T00:00:00+08:00"
    try:
        check_runs(data)
    except ValueError:
        continue
    raise AssertionError(mutation)
`,
      fileURLToPath(new URL('记录.js', pageURL)),
    ],
    { cwd: import.meta.dirname },
  );
});

test('知识库与手册能互相定位到小节，原件链接仍指向 Markdown', async (t) => {
  const p = await offline(t);
  for (const [path, book, label] of [
    [new URL('阅读.html#phase1', center), '技术手册.html', '双端联调'],
    [new URL('05-技术架构/技术手册.html#overview', docs), '阅读.html', '刷新与检查'],
    [new URL('阅读.html#parallel', center), '阅读.html', '总体开发计划'],
  ]) {
    await p.goto(path.href);
    const a = p.locator('article.active').getByRole('link', { name: label, exact: true }).first();
    const href = new URL(await a.getAttribute('href'), path);
    assert.equal(decodeURI(href.pathname).split('/').at(-1), book);
    await a.click();
    await p.waitForURL(href.href);
    const current = p.locator('article.active');
    await current.locator(href.hash).waitFor();
    assert.match(await current.locator('.meta a').first().getAttribute('href'), /\.md$/);
    assert.ok(await current.locator(href.hash).evaluate((el) => /^H[23]$/.test(el.tagName)));
    await p.waitForFunction(
      () => document.querySelector('#toc a[aria-current="location"]')?.hash === location.hash,
    );
    assert.equal(await p.locator('article a[href*=".md#"]:not([href^=http])').count(), 0);
  }
});

test('已裁决的普通采集议题退出当前待确认列表，历史记录和问题不被关闭', async (t) => {
  const p = await offline(t);
  const key = 'PM-20261228-006/Q01';
  assert.equal(summary.resolutions?.[key], 'DEC-009');
  const pending = report.decisions.filter((d) => !summary.resolutions[batch.id + '/' + d.id]);
  const old = report.decisions.find((d) => d.id === 'Q01');
  assert.equal(old.status, '提议中');
  assert.notEqual(report.issues.find((i) => i.id === 'DATA-001').status, '已关闭');
  for (const entry of [new URL('index.html', docs), board, center]) {
    await p.goto(entry.href);
    const section = p.locator('.vh-report, .vh-audit-bar').first();
    const button = section.locator('a.vh-action').first();
    if (pending.length) {
      assert.ok((await button.getAttribute('href')).endsWith('#decisions/' + pending[0].id));
    } else {
      assert.ok((await button.getAttribute('href')).endsWith('#decisions'));
      assert.equal((await button.innerText()).trim(), '查看决策');
    }
    assert.equal(await section.getByText(pending.length + ' 项待确认', { exact: true }).count(), 1);
    await p.setViewportSize({ width: 390, height: 844 });
    assert.ok(await button.isVisible(), '窄屏保留下一项入口 ' + entry.pathname);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await p.setViewportSize({ width: 1366, height: 768 });
  }
  await p
    .locator('.vh-audit-bar')
    .getByText(pending.length + ' 项待确认', { exact: true })
    .click();
  await p.waitForURL(/#archive\//);
  const list = p.locator('#rec-results .rec');
  assert.equal(await p.locator('[data-rec="3"]').inputValue(), '提议中');
  if (pending.length === 0) {
    assert.match(await p.locator('#rec-results').innerText(), /该批次的议题均已裁决/);
  }
  assert.deepEqual(
    (await list.evaluateAll((els) => els.map((el) => el.dataset.key))).sort(),
    pending.map((d) => d.id).sort(),
  );
  await p.locator('[data-rec="3"]').selectOption('已裁决');
  const row = p.locator('#rec-results .rec[data-key="Q01"]').first();
  await row.locator('summary').click();
  await row.locator('.rec-links a').first().click();
  assert.equal(new URL(p.url()).hash, '#decision/DEC-009');
  await p
    .getByText(/日月消费硬上限/)
    .first()
    .waitFor();
  assert.match(await p.locator('body').innerText(), /日月消费硬上限/);
});
