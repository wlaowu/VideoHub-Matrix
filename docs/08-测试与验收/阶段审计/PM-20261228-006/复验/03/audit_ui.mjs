// 基线上只读演示，Vite 仅服务隔离副本。Playwright 拦截所有业务请求，不连接现有工作站。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdirSync, openSync, closeSync } from 'node:fs';

const here = fileURLToPath(new URL('.', import.meta.url));
const desktop = resolve(here,'sandbox/desktop');
const repo = resolve(process.argv[2] || resolve(here,'../../..'));
const fromRepo = createRequire(resolve(repo,'server/package.json'));
const local = createRequire(resolve(desktop,'package.json'));
process.chdir(desktop);
const tmp = resolve(here,'tmp');
mkdirSync(tmp,{recursive:true});
for (const name of ['TMPDIR','HOME','XDG_CONFIG_HOME','XDG_CACHE_HOME']) process.env[name] = tmp;
const { chromium } = fromRepo('playwright');
const { createServer: viteServer } = await import(pathToFileURL(local.resolve('vite')).href);
const free = createServer().listen(0,'127.0.0.1');
await once(free,'listening');
const {port} = free.address();
free.close();
await once(free,'close');
const vite = await viteServer({
  configFile: resolve(desktop,'apps/web/vite.config.ts'), logLevel:'error',
  cacheDir:resolve(tmp,'qa-cache'),
  server:{host:'127.0.0.1',port,strictPort:true,watch:null,hmr:false},
});
await vite.listen();
const origin = 'http://127.0.0.1:'+port;
const uid='000123456789012345678';
const owner='WS-01';
const job = {id:'SAMPLE',done:0,fault:null,reported:0,sent:1,station:owner,endpoint:'mock.creator.page',uid,cursor:'0'};
function state() {
  return {
    lab:'matrix-recovery-v1', station:owner, active:false, offline:false, beat:Date.now(), packets:1,
    stations:[{name:owner,disabled:false,offline:false,beat:Date.now(),creators:1}],
    holds:[], events:[], jobs:[{...job}],
    creators:[{uid,owner,assignmentId:'as-01',sources:['IMPORT'],lastSeen:10,completed:0}],
    preview:null,settings:{autoCollect:false},
  };
}
// Chromium 在临时目录中绑定 Unix socket。长路径时通过本进程已打开的同一临时目录缩短路径。
const tmpHandle = openSync(tmp,'r');
const browserTmp = Buffer.byteLength(tmp) > 61 ? '/proc/'+process.pid+'/fd/'+tmpHandle : tmp;
let browser;
try {
  browser=await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:['--disable-background-networking','--disable-component-update','--disable-sync'],
    env:{HOME:tmp,TMPDIR:browserTmp,XDG_CACHE_HOME:tmp,XDG_CONFIG_HOME:tmp,PATH:process.env.PATH},
  });
  for(const variant of ['valid','wrong_station','done_as_text','null_hold','new_hold','old_evidence']) {
    const page = await browser.newPage();
    let calls=0, posts=0;
    await page.route('**/*', async route=>{
      const url = new URL(route.request().url());
      if(url.origin !== origin) return route.abort();
      if(!url.pathname.startsWith('/__recovery/')) return route.continue();
      if(route.request().method() !== 'GET') { posts++; return route.abort(); }
      calls++;
      const snapshot = state();
      if(variant==='wrong_station') snapshot.station='WS-02';
      if(variant==='done_as_text') snapshot.jobs[0].done='0';
      if(variant==='null_hold') snapshot.holds=[null];
      if(variant==='new_hold') snapshot.holds=[{scope:'mock.catalog.page',reason:'403',until:null}];
      if(variant==='old_evidence') snapshot.jobs[0].fault='402';
      await route.fulfill({status:200,json:snapshot});
    });
    await page.goto(origin+'/#recovery/tasks');
    await page.waitForFunction(()=>/页面暂时无法显示|不匹配的站点|心跳正常/.test(document.body.innerText),null,{timeout:20000});
    const text=await page.locator('body').innerText();
    const result={variant, fatal:text.includes('页面暂时无法显示'), stale:text.includes('不匹配的站点'), confirmed:text.includes('回执确认'), checking:text.includes('核验中')};
    if (!result.fatal && !result.stale) {
      result.newAllowed=await page.getByRole('button',{name:'新建采集'}).isEnabled();
      await page.evaluate(()=>{location.hash='recovery/mine'});
      const collect=page.getByRole('button',{name:'立即采集 '+uid});
      await collect.waitFor({state:'visible',timeout:5000});
      result.uidAllowed=await collect.isEnabled();
    }
    if(variant==='null_hold') assert.equal(result.fatal,true);
    else if(variant==='wrong_station') assert.equal(result.stale,true);
    else {
      assert.equal(result.fatal,false);
      assert.equal(result.stale,false);
      assert.equal(result.confirmed,variant==='done_as_text');
      assert.equal(result.uidAllowed,variant==='done_as_text');
      assert.equal(result.checking,variant!=='done_as_text');
      assert.equal(result.newAllowed,true);
    }
    assert.equal(posts,0);
    assert(calls>0);
    console.log(JSON.stringify({...result,posts}));
    await page.close();
  }
} finally {
  if(browser) await browser.close();
  await vite.close();
  closeSync(tmpHandle);
}

