import fs from 'node:fs';
import path from 'node:path';

async function buildGuide() {
  const { marked } = await import('../../server/node_modules/marked/lib/marked.esm.js');
  const guide = path.resolve(import.meta.dirname, '../../docs/05-技术架构');
  const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
  const chapters = [
    ['overview', '技术全景', 'README'],
    ['catalog', '组件与版本清单'],
    ['deploy', '部署拓扑与网络'],
    ['modules', '项目目录与模块边界'],
    ['desktop', 'Desktop 工作站', 'Desktop'],
    ['server', '服务端与 Web 管理台', 'postiz'],
    ['data', '数据模型与跨端协议'],
    ['media', '媒体生产与智能体'],
    ['delivery', '入库排期与发布恢复'],
    ['ops', '运维监控与灾难恢复'],
    ['risks', '验证路径与风险'],
  ].map(([id, label, file = label]) => ({ id, label, file: file + '.md' }));
  const num = (n) => String(n).padStart(2, '0');
  const destination = (href) => chapters.find((c) => c.file === decodeURI(href))?.id;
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
  const body = chapters
    .map(({ id, file, label }, i) => {
      let n = 0;
      const html = marked
        .parse(read(guide, file))
        .replaceAll(/href="([^"]+)"/g, (match, url) =>
          destination(url) ? 'href="#' + destination(url) + '"' : match,
        )
        .replaceAll('<table>', '<div class="wide" tabindex="0"><table>')
        .replaceAll('</table>', '</table></div>')
        .replaceAll('<h2>', () => '<h2 id="' + id + '-' + ++n + '">');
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
  const fields = { nav, body };
  const result = read(import.meta.dirname, 'reader.html').replace(
    /<!--(\w+)-->/g,
    (_, key) => fields[key] ?? '',
  );
  fs.writeFileSync(path.join(guide, '技术手册.html'), result);
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !['--deck-only', '--guide-only'].includes(args[0]))) {
  throw Error('用法  node scripts/architecture/build.mjs [--deck-only | --guide-only]');
}
if (args[0] !== '--deck-only') await buildGuide();
if (args[0] !== '--guide-only') {
  const { exportDeck } = await import('./atlas.mjs');
  await exportDeck({ brief: true });
}
