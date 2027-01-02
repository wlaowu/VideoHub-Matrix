import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

// Explicit public material only. Keep legacy exhibits byte-for-byte at their old paths.
const design = '01-六阶段方案';
const source = design + '/依据';
const research = '02-专题研究';
const examples = '06-开发规范/UI设计规范';
const batch = '08-测试与验收/阶段审计/PM-20261228-006';
const archive = [
  ['交接与复核', 'handover', '阶段性交接', batch + '/项目阶段性交接记录.md'],
  ['', 'batch', '审计批次说明', batch + '/README.md'],
  ['', 'validation', '交付验收记录', batch + '/验收记录.md'],
  ['', 'replay', '复验指引', batch + '/复验/说明.md'],
  ['', 'changes', '本次变更清单', batch + '/变更清单.md'],
];
const plan = [
  ['统一方案', 'overview', '六阶段统一方案', design + '/VideoHub-六阶段统一方案.md'],
  ...['发现与采集', '分剧与合成质检', '智能创作', '云端入库', '频道矩阵', '发布与恢复'].map(
    (label, i) => ['', 'phase' + (i + 1), label, source + '/VideoHub-Phase' + (i + 1) + '.md'],
  ),
  ['规范与知识', 'workflow', '开发与交付', '06-开发规范/workflow.md'],
  ['', 'review', '需求复核与变更', '06-开发规范/需求复核与变更规范.md'],
  ['', 'design', '产品设计总纲', examples + '/产品设计总纲.md'],
  ['', 'accept', '界面质量验收', examples + '/UI质量验收规范.md'],
  ['', 'desktop', '桌面验证', '06-开发规范/桌面端/verification.md'],
  ['', 'server', '服务端验证', '06-开发规范/服务端/verification.md'],
  ['双端界面验收', 'ui-compare', '实拍对照', 'ui-optimization/界面验收对照.html'],
  ['', 'ui-report', '验收范围与进度', 'ui-optimization/00-任务总览与进度记录.md'],
  ['', 'ui-audit', '双端全景审计', 'ui-optimization/01-现有UI全景审计报告.md'],
  ['', 'ui-inventory', '页面与组件清单', 'ui-optimization/02-页面与组件资产清单.md'],
  ['', 'ui-fixes', '问题与优先级', 'ui-optimization/03-问题清单与优先级.md'],
  ['', 'ui-decisions', '设计决策', 'ui-optimization/04-设计方案与设计决策.md'],
  ['', 'ui-system', '主题与控件', 'ui-optimization/05-Design-System设计规范.md'],
  ['', 'ui-desktop', '工作站优化', 'ui-optimization/06-客户端优化记录.md'],
  ['', 'ui-web', '管理台优化', 'ui-optimization/07-服务端优化记录.md'],
  ['', 'ui-tests', '自动化验证', 'ui-optimization/08-自动化测试报告.md'],
  ['', 'ui-runs', '多轮迭代', 'ui-optimization/09-多轮验收与迭代记录.md'],
  ['', 'ui-pixels', '视觉回归', 'ui-optimization/10-视觉回归测试报告.md'],
  ['', 'ui-score', '质量评估', 'ui-optimization/11-最终质量评估报告.md'],
  ['', 'ui-remaining', '待验与限制', 'ui-optimization/12-遗留问题与后续建议.md'],
  ['研究原稿', 'postiz', 'Postiz', source + '/Postiz-Architecture.md'],
  ['', 'spacedrive', 'Spacedrive', source + '/Spacedrive-Architecture.md'],
  ['', 'cap', 'Cap', source + '/VideoHub-Cap-20261225.md'],
  ['', 'trigger', 'Trigger.dev', source + '/VideoHub-Trigger-20261225.md'],
  ['', 'media', '合成技术选型', source + '/VideoHub-第二阶段开源选型与实测-20261225.md'],
  ['', 'timing', '合成耗时对照', source + '/VideoHub-短剧合成耗时对照-20261225.md'],
  ['计划与联调', 'plan', '总体开发计划', '07-开发任务/00-总体开发计划.md'],
  ['', 'progress', '模块与开发进度', '07-开发任务/02-混合架构与进度总览.md'],
  ['', 'parallel', '任务状态与依赖', '07-开发任务/01-并行任务状态与依赖清单.md'],
  [
    '',
    'catalog-work',
    '主页与目录清单',
    '07-开发任务/01-片源发现与采集/03-博主发现与目录增量清单.md',
  ],
  ['', 'a4-work', '联调与验收清单', '07-开发任务/01-片源发现与采集/05-A批次联调与验收清单.md'],
  [
    '',
    'upload-work',
    '上传授权与原单恢复',
    '07-开发任务/06-自动发布与异常恢复/01-分段上传与原单恢复清单.md',
  ],
  ['', 'local', '本地联调', '09-部署与运维/本地联调.md'],
  ['', 'git', 'Git 协作', '06-开发规范/Git协作规范.md'],
  ['', 'quality', '自动检查', '06-开发规范/通用开发规范/自动检查规范.md'],
  ['验证原件', 'a4', 'A4 隔离验收', '08-测试与验收/VER-20261226-collection-a4.md'],
  ['', 'catalog-test', '主页与目录复验', '08-测试与验收/VER-20261227-creator-catalog.md'],
  ['', 'docs-test', '文档入口复验', '08-测试与验收/VER-20261228-documentation.md'],
  ['', 'q09', 'Q09 事务与锁恢复', '08-测试与验收/VER-20261229-q09.md'],
  ['', 'q10', 'Q10 发布日历与记录', '08-测试与验收/VER-20261229-q10.md'],
  ['', 'q12', 'Q12 平台定时与撤销', '08-测试与验收/VER-20261229-q12.md'],
  ['', 'q14', 'Q14 补集后旧文件清理', '08-测试与验收/VER-20261229-q14.md'],
  ['', 'web-coverage', 'Web 页面与功能核对', '08-测试与验收/VER-20261230-web-coverage.md'],
  ['', 'phase1-check', '第一阶段清单校准', '08-测试与验收/VER-20261230-phase1-calibration.md'],
  ['', 'maintain', '文档维护', '00-项目管理中心/README.md'],
  ['', 'directions', '文档总索引', 'README.md'],
  ['', 'brief-notes', '演示维护', '03-架构演示/README.md'],
  ['前批复核', 'readiness', '开发准备复验', '08-测试与验收/VER-20261226-readiness.md'],
  ['', 'reliability', '可靠性复验', '08-测试与验收/VER-20261226-reliability.md'],
  [
    '工作站接入',
    'station-access',
    '01-01 双端协议',
    '05-技术架构/04-数据与通信/工作站配对与同步接口.md',
  ],
  ['', 'pm023', '会话 4 服务端任务书', '07-开发任务/并行任务/PM-20261226-023-任务书.md'],
  ['', 'pm024', '会话 5 桌面端任务书', '07-开发任务/并行任务/PM-20261226-024-任务书.md'],
  ...archive,
  ['', 'project', '项目交接原稿', '项目交接.md'],
  ['原版演示与样例', 'interactive', '六阶段交互版', design + '/VideoHub-六阶段统一方案.html'],
  ['', 'workers', 'Workers 试验', source + '/VideoHub-R2-Workers-可行性复核-20261225.html'],
  ['', 'early', '原开发方案', source + '/VideoHub-矩阵开发方案-20261225.html'],
  ['', 'postiz-original', 'Postiz 原版', research + '/Postiz-Architecture.html'],
  [
    '',
    'spacedrive-original',
    'Spacedrive 原版',
    research + '/VideoHub-Spacedrive-Windows-20261225.html',
  ],
  ['', 'trigger-original', 'Trigger.dev 原版', research + '/VideoHub-Trigger-20261225.html'],
  ['', 'cap-original', 'Cap 原版', research + '/VideoHub-Cap-20261225.html'],
  ['', 'story', '剧情取材对照', research + '/VideoHub-第三阶段剧情取材对照-20261225.html'],
  ['', 'old23', '23 页初稿', '03-架构演示/23页初稿/VideoHub-Live.html'],
  ['', 'old26', '26 页详版', '03-架构演示/26页详版/VideoHub-Live.html'],
  ['', 'ui', '双端设计样例', examples + '/Plan-B-双端样例.html'],
  ['', 'states', '六阶段交互状态', examples + '/Plan-B-状态与场景.html'],
];
const esc = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const audit = '../' + batch + '/index.html';

// Resolve section links between the two generated books. Each chapter retains an
// explicit link to the original Markdown, even when the browser cannot open MD anchors.
export function headingKey(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

export async function libraryFields(docs, guideTargets) {
  const { Marked } = await import('../../server/node_modules/marked/lib/marked.esm.js');
  const files = execFileSync('git', ['ls-files', '-z', '--', '.'], { cwd: docs, encoding: 'utf8' });
  const known = new Set(files.split('\0'));
  // The current audit is reviewed before committing. Only these named files may
  // contribute content. Explicit evidence links below never load the attachment.
  for (const [, , , file] of archive) known.add(file);
  known.add(batch + '/index.html');
  const keys = new Map(plan.map(([, id, , f]) => [f, id]));
  const targets = new Map(keys);
  const nav = [],
    body = [];
  for (const [section, id, label, file] of plan) {
    const absolute = path.join(docs, file);
    if (!known.has(file) || realpathSync(absolute) !== absolute)
      throw Error('未登记的阅读原稿 ' + file);
    const sourceLink = '../' + file;
    const original = file.endsWith('.html');
    if (section) nav.push('<small>' + section + '</small>');
    const number = String(body.length + 1).padStart(2, '0');
    nav.push(`<a href="#${id}"><b>${number}</b>${label}</a>`);
    const meta = `<div class="meta">知识库　/　${number}　·　${label}<a href="${sourceLink}">${original ? '单独打开原版' : '查看原稿 MD'} ↗</a></div>`;
    let content;
    if (original) {
      const counterpart =
        keys.has(file) && id.endsWith('-original')
          ? id.split('-')[0]
          : id === 'interactive'
            ? 'overview'
            : '';
      const counterpartLink = counterpart ? `<a href="#${counterpart}">查阅配套原稿</a>` : '';
      content = `<h1>${label}</h1><p class="context-note">保留导出时的内容与交互。请以当前原稿、决策和验收清单为准。阅读设置只调整外层说明。</p>
        <div class="intro-links">${counterpartLink}<a href="${audit}#requirements">查看需求审计</a><a href="../00-项目管理中心/index.html#archive">核对历史</a></div>
        <div data-preview="${sourceLink}"></div>`;
    } else {
      const links = (raw, text, image = false) => {
        const href = raw.trim();
        if (/^https?:\/\//i.test(href) && !image)
          return `<a href="${esc(href)}" target="_blank" rel="noreferrer">${text} ↗</a>`;
        if (/^[a-z][\w+.-]*:|^[\\/]/i.test(href)) return text;
        const [local, hash] = href.split('#');
        const dest = local ? path.posix.join(path.posix.dirname(file), decodeURI(local)) : file;
        // The generated reader may not itself be tracked. Link only to its registered chapters.
        if (!image && dest === '00-项目管理中心/阅读.html' && plan.some(([, key]) => key === hash))
          return `<a href="#${esc(hash)}">${text}</a>`;
        const localRecord = !image && dest.startsWith(batch + '/') && file.startsWith(batch + '/');
        if (dest.startsWith('../') || dest.includes('\\') || (!known.has(dest) && !localRecord))
          return text + '<small>（另见原稿引用的本机或源码材料）</small>';
        const ref = dest + (hash ? '#' + decodeURI(hash) : '');
        const manual =
          ref.startsWith('05-技术架构/') && guideTargets.get(ref.slice('05-技术架构/'.length));
        const resolved = manual
          ? '../05-技术架构/技术手册.html#' + manual
          : keys.has(dest) && !hash
            ? '#' + keys.get(dest)
            : '../' + ref;
        if (image) return `<img alt="${esc(text)}" src="${esc(resolved)}">`;
        return `<a href="${esc(resolved)}">${text}</a>`;
      };
      const md = new Marked({
        renderer: {
          html: ({ text }) => esc(text),
          link(tok) {
            return links(tok.href, this.parser.parseInline(tok.tokens));
          },
          image: ({ text, href }) => links(href, text, true),
        },
      });
      let n = 0;
      content = md
        .parse(readFileSync(absolute, 'utf8').replaceAll('\r\n', '\n'))
        .replace(/<h([23])>(.*?)<\/h\1>/g, (_, level, heading) => {
          const anchor = id + '-' + ++n;
          const key = file + '#' + headingKey(heading);
          if (!targets.has(key)) targets.set(key, anchor);
          return `<h${level} id="${anchor}">${heading}</h${level}>`;
        });
      if (!content.includes('<h1>')) content = '<h1>' + label + '</h1>' + content;
      let notice = '';
      if (file.startsWith(design)) {
        const phase = id.match(/^phase(\d)$/)?.[1];
        notice =
          phase || id === 'overview'
            ? `<b>验收依据</b>　原文中的早期表仅供回顾。使用<a href="../01-六阶段方案/VideoHub-阶段与源码验收对照.xlsx">正式对照表</a>，另查<a href="${audit}#requirements${phase ? '/0' + phase : ''}">实现与缺口</a>和<a href="${audit}#issues/DOC-001">口径差异</a>。`
            : `本页为项目研究记录。当前采用范围请查<a href="${audit}#architecture">底座复核</a>。`;
      }
      if (file.startsWith('08-测试与验收/VER-'))
        notice =
          '这是原验证时点的记录。<a href="' +
          audit +
          '#tests">对照 PM-20261228-006 阶段审计测试</a>。';
      if (file.startsWith('07-开发任务/并行任务/'))
        notice =
          '<a href="#parallel">按当前分工核对任务版本和工作树</a>。本页保留历次任务书，只有最新派工明确指定的范围有效。';
      if (notice)
        content = content.replace('</h1>', '</h1><div class="context-note">' + notice + '</div>');
    }
    body.push(`<article id="${id}" data-label="${label}">${meta}${content}</article>`);
  }
  const html = body
    .join('\n')
    .replace(/href="\.\.\/([^"]+\.md)#([^"]+)"/g, (url, file, fragment) => {
      // Apply the same punctuation rules to incoming links as to headings.
      const target = targets.get(file + '#' + fragment) ?? targets.get(file + '#' + headingKey(fragment));
      return target ? 'href="#' + target + '"' : url;
    });
  return { targets, fields: { title: '项目知识库', nav: nav.join(''), body: html } };
}
