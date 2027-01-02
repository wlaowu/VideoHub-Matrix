// Export the editable multi-page document through draw.io Desktop, then typeset it locally.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)('../../server/node_modules/playwright');
const docs = path.resolve(import.meta.dirname, '../../docs');
const atlas = path.join(docs, '05-技术架构');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const inlineJSON = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

function readNotes(folder) {
  const notes = JSON.parse(read(folder, '讲解.json'));
  if (!notes.length || new Set(notes.map(({ id }) => id)).size !== notes.length)
    throw Error('讲稿为空或图页编号重复');
  return notes;
}

function topicNames(notes) {
  const topics = readNotes(path.join(atlas, '07-架构图'));
  const names = new Map(topics.map(({ id, title }) => [id, title]));
  for (const { id, topics } of notes) {
    if (!Array.isArray(topics) || !topics.length) throw Error('缺少关联技术图 ' + id);
    for (const topic of topics)
      if (!names.get(topic)) throw Error('关联技术图不存在 ' + id + ' / ' + topic);
  }
  return Object.fromEntries(names);
}

export async function exportDeck({ brief = false } = {}) {
  const dir = brief ? path.join(docs, '03-架构演示') : atlas;
  const folder = path.join(dir, brief ? '源图' : '07-架构图');
  const source = path.join(folder, 'VideoHub-Matrix-3.0.drawio');
  const notes = readNotes(folder);
  if (brief && notes.length !== 20) throw Error('架构演示需要 20 页');
  const names = brief ? topicNames(notes) : {};
  const template = brief ? 'presentation.html' : 'atlas.html';
  const pdf = brief ? 'VideoHub-Matrix-3.0.pdf' : 'VideoHub-Matrix-技术架构.pdf';
  const canvas = brief ? [1921, 1081] : [1801, 861];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-atlas-'));
  const exported = path.join(temp, 'all.svg');
  const html = path.join(temp, path.basename(dir), 'index.html');
  let browser;
  try {
    // Render in the same directory layout as the offline document center.
    const shared = path.join('00-项目管理中心', '共用');
    fs.mkdirSync(path.dirname(html));
    fs.mkdirSync(path.join(temp, shared), { recursive: true });
    for (const file of ['exhibits.css', 'wenkai.css'])
      fs.copyFileSync(path.join(docs, shared, file), path.join(temp, shared, file));
    execFileSync(
      process.env.DRAWIO_BIN || 'drawio',
      [
        '-x',
        '-f',
        'svg',
        '--theme',
        'light',
        '--embed-svg-fonts',
        'false',
        '--embed-svg-metadata',
        '--all-pages',
        '-o',
        exported,
        source,
      ],
      { timeout: 90000 },
    );
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, offline: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const diagrams = await page.evaluate(
      ({ raw, source, notes, canvas }) => {
        const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
        const tabs = [...xml(source).querySelectorAll('mxfile > diagram')];
        const doc = xml(raw);
        const drawings = [...doc.querySelectorAll('svg > svg')];
        if (tabs.length !== notes.length || drawings.length !== notes.length)
          throw Error('图页数与讲稿不匹配');
        return drawings.map((svg, i) => {
          const note = notes[i];
          if (
            note.id !== tabs[i].id ||
            !tabs[i].getAttribute('name').endsWith(note.title) ||
            note.notes.length !== 4
          )
            throw Error('讲稿顺序或标题与源图不一致 ' + note.id);
          const ids = [...tabs[i].querySelectorAll('root > [id]')].map((el) => el.id);
          if (new Set(ids).size !== ids.length) throw Error('同页对象编号冲突 ' + note.id);
          for (const step of [1, 2, 3, 4]) {
            if (!svg.querySelector('[data-meta-phase*="' + step + '"]'))
              throw Error('缺少讲解步骤 ' + note.id + ' / ' + step);
          }
          if (!svg.querySelector('[data-meta-title]') || !svg.querySelector('image'))
            throw Error('请使用带 SVG 元数据的 draw.io 版本导出 ' + note.id);
          if (
            svg.querySelector('script,foreignObject') ||
            [...svg.querySelectorAll('image')].some(
              (n) => !n.href.baseVal.startsWith('data:image/'),
            )
          )
            throw Error('图中存在外部资源或非矢量文本 ' + note.id);
          if (svg.viewBox.baseVal.width !== canvas[0] || svg.viewBox.baseVal.height !== canvas[1])
            throw Error('图形越过画布 ' + note.id);
          for (const k of ['width', 'height', 'x', 'y', 'style', 'class']) svg.removeAttribute(k);
          svg.setAttribute('aria-label', note.title);
          svg.setAttribute('role', 'group');
          // draw.io gives reused symbols a different nonce per export.
          return new XMLSerializer()
            .serializeToString(svg)
            .replaceAll(doc.documentElement.id, 'atlas');
        });
      },
      { raw: read(exported), source: read(source), notes, canvas },
    );
    const fields = {
      diagrams: diagrams.join('\n'),
      chapters: inlineJSON(notes),
      topicnames: inlineJSON(names),
      license: '<!--' + read(folder, '图标许可.txt') + '-->',
    };
    fs.writeFileSync(
      html,
      read(import.meta.dirname, template).replace(/<!--(\w+)-->/g, (_, key) => fields[key]),
    );
    await page.goto(pathToFileURL(html).href);
    await page.waitForSelector('#paper > svg.active');
    const stats = await page.evaluate(async () => {
      await document.fonts.ready;
      const all = (s) => [...document.querySelectorAll(s)];
      for (const use of all('#paper use'))
        if (!document.getElementById(use.getAttribute('href').slice(1)))
          throw Error('图标引用失效');
      return [
        all('#paper > svg').length,
        all('[data-meta-title]').length,
        all('#paper text').length,
      ];
    });
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(() => window.printLayout());
    await page.pdf({
      path: path.join(temp, pdf),
      printBackground: true,
      preferCSSPageSize: true,
      tagged: true,
      outline: true,
    });
    if (errors.length) throw Error(errors.join('\n'));
    fs.copyFileSync(html, path.join(dir, 'index.html'));
    fs.copyFileSync(
      path.join(temp, pdf),
      path.join(brief ? dir : path.join(dir, '08-技术演示'), pdf),
    );
    console.log('已导出 HTML 和 PDF，共 %d 页、%d 个可查看节点、%d 处图中文字。', ...stats);
  } finally {
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await exportDeck();
