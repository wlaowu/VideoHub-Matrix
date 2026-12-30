import fs from 'node:fs';
import path from 'node:path';

async function buildGuide() {
  const { marked } = await import('../../server/node_modules/marked/lib/marked.esm.js');
  const { libraryFields, headingKey } = await import('./library.mjs');
  const guide = path.resolve(import.meta.dirname, '../../docs/05-技术架构');
  const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
  const chapters = [
    ['overview', '技术全景', 'README'],
    ['catalog', '组件与版本清单', '01-总体架构/组件与版本清单'],
    ['deploy', '部署拓扑与网络', '06-部署与运维/部署拓扑与网络'],
    ['modules', '项目目录与模块边界', '01-总体架构/项目目录与模块边界'],
    ['desktop', 'Desktop 工作站', '02-桌面端架构/Desktop'],
    ['server', '服务端与 Web 管理台', '03-服务端架构/postiz'],
    ['data', '数据模型与跨端协议', '04-数据与通信/数据模型与跨端协议'],
    ['media', '媒体生产与智能体', '05-媒体与智能体/媒体生产与智能体'],
    ['delivery', '入库排期与发布恢复', '05-媒体与智能体/入库排期与发布恢复'],
    ['ops', '运维监控与灾难恢复', '06-部署与运维/运维监控与灾难恢复'],
    ['risks', '验证路径与风险', '01-总体架构/验证路径与风险'],
  ].map(([id, label, file]) => ({ id, label, file: file + '.md' }));
  const num = (n) => String(n).padStart(2, '0');
  // Resolve links after assigning section IDs, including links to later chapters.
  const targets = new Map();
  for (const chapter of chapters) {
    const { id, file } = chapter;
    targets.set(file, id);
    const count = { h2: 0, h3: 0 };
    chapter.html = marked
      .parse(read(guide, file))
      .replace(/<(h[23])>(.*?)<\/\1>/g, (_, tag, heading) => {
        const anchor = id + (tag === 'h2' ? '-' : '-sub-') + ++count[tag];
        const slug = heading
          .replace(/<[^>]*>/g, '')
          .trim()
          .toLowerCase()
          .replace(/[（）()]/g, '')
          .replace(/\s+/g, '-');
        targets.set(file + '#' + slug, anchor);
        targets.set(file + '#' + headingKey(heading), anchor);
        return '<' + tag + ' id="' + anchor + '">' + heading + '</' + tag + '>';
      });
  }
  const groups = { 0: '架构与选型', 3: '应用与模块', 6: '数据与执行', 9: '运维与验收' };
  const nav = chapters
    .map(
      ({ id, label }, i) =>
        (groups[i] ? '<small>' + groups[i] + '</small>' : '') +
        '<a href="#' +
        id +
        '"><b>' +
        num(i + 1) +
        '</b>' +
        label +
        '</a>',
    )
    .join('');
  const { fields: fieldsForLibrary, targets: books } = await libraryFields(
    path.dirname(guide),
    targets,
  );
  const body = chapters
    .map(({ id, file, label, html: content }, i) => {
      const html = content
        .replaceAll(/\b(href|src)="([^"]+)"/g, (match, attr, url) => {
          if (/^[a-z][\w+.-]*:|^\//i.test(url)) return match;
          // Chapters live in topic folders, the standalone reader stays at its original URL.
          const href = url.startsWith('#')
            ? file + url
            : path.posix.join(path.posix.dirname(file), url);
          const key = decodeURI(href);
          if (attr === 'href' && key.startsWith('../') && books.has(key.slice(3)))
            return 'href="../00-项目管理中心/阅读.html#' + books.get(key.slice(3)) + '"';
          const target = targets.get(key);
          if (!target && targets.has(key.split('#')[0])) throw Error('手册章节不存在 ' + key);
          return attr + '="' + (target ? '#' + target : href) + '"';
        })
        .replaceAll('<table>', '<div class="wide" tabindex="0"><table>')
        .replaceAll('</table>', '</table></div>');
      return (
        '<article id="' +
        id +
        '" data-label="' +
        label +
        '"><div class="meta">技术手册　/　' +
        num(i + 1) +
        '　·　' +
        label +
        '<a href="' +
        file +
        '">原稿 MD ↗</a></div>' +
        html +
        '</article>'
      );
    })
    .join('\n');
  const fields = { title: '技术手册', nav, body };
  const result = read(import.meta.dirname, 'reader.html').replace(
    /<!--(\w+)-->/g,
    (_, key) => fields[key] ?? '',
  );
  if (process.argv.includes('--check-guide')) {
    if (read(guide, '技术手册.html').replaceAll('\r\n', '\n') !== result.replaceAll('\r\n', '\n'))
      throw Error('技术手册已过期，请运行 npm run docs:build');
  } else fs.writeFileSync(path.join(guide, '技术手册.html'), result);

  const html = read(import.meta.dirname, 'reader.html').replace(
    /<!--(\w+)-->/g,
    (_, key) => fieldsForLibrary[key] ?? '',
  );
  const dest = path.resolve(guide, '../00-项目管理中心/阅读.html');
  if (process.argv.includes('--check-guide')) {
    if (read(dest).replaceAll('\r\n', '\n') !== html.replaceAll('\r\n', '\n'))
      throw Error('知识库阅读页已过期，请运行 npm run docs:build');
  } else fs.writeFileSync(dest, html);
}

const args = process.argv.slice(2);
if (
  args.length > 1 ||
  (args.length && !['--deck-only', '--guide-only', '--check-guide'].includes(args[0]))
) {
  throw Error(
    '用法  node scripts/architecture/build.mjs [--deck-only | --guide-only | --check-guide]',
  );
}
if (args[0] !== '--deck-only') await buildGuide();
if (!args.length || args[0] === '--deck-only') {
  const { exportDeck } = await import('./atlas.mjs');
  await exportDeck({ brief: true });
}
