// Run using 64-bit Windows Node in the repository. No admin rights or OS DPI changes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stationSnapshot } from '../desktop-snapshot.mjs';

assert.equal(process.platform, 'win32');
assert.equal(process.arch, 'x64');
const src = fileURLToPath(new URL('./', import.meta.url));
const root = resolve(src, '../../..');
const out = join(root, 'artifacts', 'ui-review', 'windows-webview');
const scratch = mkdtempSync(join(tmpdir(), 'matrix-ui-review-'));
const run = (exe, args, ms = 30000) =>
  execFileSync(exe, args, { cwd: scratch, timeout: ms, encoding: 'utf8', windowsHide: true });
function uiReport(page, width, height, scale) {
  const main = document.querySelector('main h1');
  const themes = new URLSearchParams(location.search).get('theme');
  if (
    !main ||
    !document.querySelector('.station-frame') ||
    !document.fonts ||
    document.fonts.status !== 'loaded' ||
    Math.abs(innerWidth * devicePixelRatio - width) > 3 ||
    Math.abs(innerHeight * devicePixelRatio - height) > 3
  )
    return null;
  const overflow = Array.from(
    document.querySelectorAll(
      'html,body,main,.station-frame,.station-content,.station-summary,.collection-head,.collection-job,.station-list,.station-nav,button',
    ),
  )
    .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
    .map((el) => el.className || el.tagName);
  const nav = document.querySelector('.station-links');
  if (
    nav?.clientHeight &&
    innerWidth >= 701 &&
    innerHeight >= 450 &&
    matchMedia('(pointer: fine)').matches &&
    nav.scrollHeight > nav.clientHeight + 1
  )
    overflow.push('navigation height');
  return {
    page,
    theme: themes,
    scale,
    width,
    height,
    cssWidth: innerWidth,
    cssHeight: innerHeight,
    dpr: devicePixelRatio,
    summaryHeight: document.querySelector('.station-summary')?.clientHeight,
    visibleRows: [...document.querySelectorAll('.station-table tbody tr')].filter(
      (row) => row.getBoundingClientRect().bottom <= innerHeight,
    ).length,
    overflow,
    errors: window.uiErrors,
    writes: window.writes,
    heading: main.textContent,
    dark: document.documentElement.dataset.theme === 'dark',
    contrast: document.documentElement.dataset.contrast === 'high',
  };
}
const headings = {
  home: '总工作台',
  discover: '发现博主',
  mine: '我的博主',
  creators: '全部博主',
  tasks: '采集任务',
  issues: '异常任务',
  history: '采集记录',
  settings: '采集设置',
  info: '工作站信息',
};
try {
  for (const file of ['WebView2Loader.dll', 'Microsoft.Web.WebView2.Core.dll']) {
    cpSync(join(out, 'sdk', file), join(scratch, file));
    run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$s=Get-AuthenticodeSignature './${file}'; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notlike 'CN=Microsoft Corporation,*') {exit 1}`,
    ]);
  }
  cpSync(join(root, 'desktop/dist'), join(scratch, 'dist'), { recursive: true });
  cpSync(join(src, 'WebViewReview.cs'), join(scratch, 'WebViewReview.cs'));
  mkdirSync(join(scratch, 'evidence'));
  writeFileSync(
    join(scratch, 'snapshot.js'),
    `if(location.origin==='https://station.invalid'){
   window.uiErrors=[];window.addEventListener('error',e=>window.uiErrors.push('error'));
   window.addEventListener('unhandledrejection',()=>window.uiErrors.push('unhandledrejection'));
   (${stationSnapshot.toString()})({phase:'CONNECTED',provider:'mock',theme:new URLSearchParams(location.search).get('theme'),count:13});
   window.uiReport=${uiReport.toString()};
 }`,
  );
  run(join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
    '/nologo',
    '/target:exe',
    '/platform:x64',
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
    '/r:Microsoft.Web.WebView2.Core.dll',
    'WebViewReview.cs',
  ]);
  const raw = run(join(scratch, 'WebViewReview.exe'), [], 180000);
  const [runtime, ...rows] = raw.trim().split(/\r?\n/);
  const samples = rows.map((row) => JSON.parse(row));
  const errors = samples.filter(
    (s) =>
      s.overflow.length ||
      s.errors.length ||
      s.writes !== 0 ||
      (s.page === 'home' && s.visibleRows < 1) ||
      s.heading !== headings[s.page] ||
      s.dark !== (s.theme !== 'light') ||
      s.contrast !== (s.theme === 'contrast') ||
      Math.round(s.dpr * 100) !== s.scale,
  );
  writeFileSync(
    join(out, 'results.json'),
    JSON.stringify({ runtime, samples, errors }, null, 2) + '\n',
  );
  cpSync(join(scratch, 'evidence'), join(out, 'evidence'), { recursive: true });
  console.log(runtime, samples.length, 'views,', errors.length, 'issues');
  assert.equal(samples.length, 129);
  assert.deepEqual(errors.slice(0, 2), []);
} catch (error) {
  if (error.stdout) console.log(error.stdout.slice(-640));
  throw error;
} finally {
  // WebView2 closes the controller before its last profile handles disappear.
  // Only the mkdtemp directory owned by this run may be retried.
  await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
}
