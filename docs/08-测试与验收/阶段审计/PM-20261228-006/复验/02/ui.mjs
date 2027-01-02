import {createServer} from 'node:net';
import {once} from 'node:events';
import {cpSync, mkdirSync,symlinkSync} from 'node:fs';
import {join,basename} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
export async function nextPreview(root,require){
 const listener=createServer().listen(0,'127.0.0.1');
 await once(listener,'listening');
 const origin='http://127.0.0.1:'+listener.address().port;
 const web=join(process.cwd(),'apps','frontend');
 const code=join(root,'apps','frontend');
 let proc;
 const stop=async()=>{
    if(proc&&proc.exitCode===null && proc.signalCode===null){proc.kill();await Promise.race([once(proc,'exit'),delay(2000)]);}
    if(listener.listening) await new Promise(resolve=>listener.close(resolve));
 };
 process.once('exit',()=>{if(proc&&proc.exitCode===null&&proc.signalCode===null)proc.kill();});
 async function start(backend){
   mkdirSync(web,{recursive:true});
   symlinkSync(join(root,'node_modules'),join(process.cwd(),'node_modules'),'dir');
   for(const f of ['.next','package.json','public','next.config.js']){
    cpSync(join(code,f),join(web,f),{recursive:true,verbatimSymlinks:true,filter:src=>!['cache','trace','trace-build'].includes(basename(src))});
   }
   await new Promise(resolve=>listener.close(resolve));
   proc=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',new URL(origin).port],{
    cwd:web,stdio:'ignore',env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',NOT_SECURED:'true',FRONTEND_URL:origin,NEXT_PUBLIC_BACKEND_URL:backend,BACKEND_INTERNAL_URL:backend}
   });
   for(let i=0;i<50;i++){
     if(proc.exitCode!==null)throw Error('preview ended early');
     try{if((await fetch(origin+'/auth/login')).ok)return;}catch{}
     await delay(200);
   }
   throw Error('preview startup timed out');
 }
 return {origin,start,stop};
}

export async function runWeb({log,preview,require,apiBase,email,password}){
 const {chromium}=require('playwright');
 await preview.start(apiBase);
 const browser=await chromium.launch({executablePath:process.env.CHROME_EXE,headless:true,args:['--disable-background-networking','--disable-sync']});
 try{
   const pg=await browser.newPage({locale:'en-US',timezoneId:'UTC',viewport:{width:1366,height:920}});
   pg.setDefaultTimeout(8500);
   let failNotices=false;
   let outside=0,apiErrors=0;
   const views=[];
   await pg.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(![preview.origin,apiBase].includes(u.origin)){outside++;return route.abort();}
      if(u.pathname==='/posts')views.push({view:u.searchParams.get('display'),end:u.searchParams.get('endDate')});
      if(failNotices&&u.pathname==='/notifications/list'&&route.request().method()==='GET'){
        apiErrors++;
        return route.fulfill({status:503,contentType:'application/json',body:'{"statusCode":503}',headers:{'access-control-allow-origin':preview.origin,'access-control-allow-credentials':'true'}});
      }
      return route.continue();
   });
   await pg.goto(preview.origin+'/auth/login',{waitUntil:'networkidle'});
   await pg.locator('input[type=email]').fill(email);
   await pg.locator('input[type=password]').fill(password);
   await pg.locator('button[type=submit]').click();
   await pg.waitForURL('**/launches');
   await pg.locator('[data-matrix-theme="emerald"]').first().waitFor();
   await pg.waitForLoadState('networkidle');
   const bell=pg.locator('div.cursor-pointer.select-none').filter({has:pg.locator('svg circle[cx="17.0625"]')}).first();
   await bell.waitFor();
   const keyboard=await bell.evaluate(el=>({index:el.tabIndex,role:el.getAttribute('role'),label:el.getAttribute('aria-label')}));
   await bell.click();
   const panel=pg.locator('#notification-popup');
   await panel.getByText(/SampleNotice-/).first().waitFor();
   const notices=await panel.getByText(/SampleNotice-/).count();
   log('S16-notifications',{initial:views[0]?.view,notices,keyboard,badge10:/\b10\b/.test(await panel.innerText()),outside});
   await pg.goto(preview.origin+'/launches?display=day&startDate=2029-07-16&endDate=2029-07-16',{waitUntil:'networkidle'});
   await pg.getByText('sixteen-normal',{exact:true}).first().waitFor();
   const day={view:views.at(-1),ordinary:await pg.getByText('sixteen-normal',{exact:true}).count(),lastHourMillis:await pg.getByText('sixteen-ms',{exact:true}).count(),lastDayMillis:await pg.getByText('sixteen-late',{exact:true}).count()};
   await pg.goto(preview.origin+'/launches?display=week&startDate=2029-07-16&endDate=2029-07-22',{waitUntil:'networkidle'});
   await pg.getByText('sixteen-normal',{exact:true}).first().waitFor();
   const week={view:views.at(-1),ordinary:await pg.getByText('sixteen-normal',{exact:true}).count(),lastHourMillis:await pg.getByText('sixteen-ms',{exact:true}).count(),lastDayMillis:await pg.getByText('sixteen-late',{exact:true}).count()};
   log('S16-calendar',{day,week});
   failNotices=true;
   await bell.click();
   await panel.getByText(/No notifications/i).first().waitFor();
   log('S16-notice-failure',{apiErrors,fallback:await panel.innerText(),notices:await panel.getByText(/SampleNotice-/).count(),errors:await panel.getByRole('alert').count(),outside});
   assert.equal(day.lastDayMillis,0);assert.equal(week.lastHourMillis,0);assert.ok(apiErrors>=1);
 }finally{await browser.close();await preview.stop();}
}

export async function runDebug({log,require,root}){
 const {JSDOM}=require('jsdom');
 const dom=new JSDOM('<!doctype html><body></body>',{url:'http://127.0.0.1/#overview'});
 const origFetch=globalThis.fetch;
 let vite,clean;

 try{
  globalThis.window=dom.window;globalThis.document=dom.window.document;
  const {render,cleanup,screen,fireEvent}=require('@testing-library/react');
  clean=cleanup;

  const {createElement}=require('react');
  const {createServer}=await import(require.resolve('vite'));
  vite=await createServer({root,cacheDir:join(process.cwd(),'vite'),configFile:false,envDir:false,server:{middlewareMode:true,watch:null,hmr:false,ws:false},ssr:{noExternal:['next']},optimizeDeps:{noDiscovery:true},oxc:{jsx:{runtime:'automatic'}},resolve:{tsconfigPaths:true}});
  const {default:Console}=await vite.ssrLoadModule('/apps/frontend/src/components/matrix/recovery/RecoveryConsole.tsx');
  const holds=[{scope:'mock.catalog.page',reason:'403',until:null},{scope:'mock.creator.profile',reason:'403',until:null}];
  const data={jobs:[],events:[],holds,packets:0,beat:Date.now(),offline:false,active:false};
  const outgoing=[];
  globalThis.fetch=async(url,init)=>{
    assert.ok(url.startsWith('/api/workstation'));
    if(init.method==='POST')outgoing.push({url,body:init.body||null});
    return {ok:true,status:200,json:async()=>data};
  };
  render(createElement(Console));
  const restore=await screen.findByRole('button',{name:'恢复接口权限'});
  const text=screen.getByRole('complementary').textContent;
  fireEvent.click(restore);
  await delay(5);
  log('S17-debug-ui',{actual:holds.map(h=>h.scope),catalogVisible:text.includes('mock.catalog.page'),discoveryProblem:text.includes('发现接口权限受限'),buttons:screen.queryAllByRole('button',{name:'恢复接口权限'}).length,outgoing});
  assert.equal(text.includes('mock.catalog.page'),false);
  assert.equal(text.includes('发现接口权限受限'),true);
 }finally{
   clean?.();

   globalThis.fetch=origFetch;
   if(vite)await vite.close();
   await delay(50);
   dom.window.close();
 }
}
