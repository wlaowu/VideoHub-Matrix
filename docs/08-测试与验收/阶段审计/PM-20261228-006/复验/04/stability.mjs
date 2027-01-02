// 仅在一次性副本的仓根运行。仓内 Docker 夹具使用随机空库、tmpfs 和回环端口。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
assert.equal(process.argv[2],'--isolated');
assert(!process.env.DATABASE_URL && !process.env.REDIS_URL);
const {database,prisma,schema,wire}=await import(resolve('server/scripts/matrix-collection.fixture.mjs'));
const require=createRequire(resolve('server/package.json'));
const out=(scenario,result)=>console.log(JSON.stringify({scenario,...result}));
await database();
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
assert.equal(new URL(process.env.DATABASE_URL).pathname,'/collection');
prisma('db','push','--skip-generate','--schema',schema);
const {Test}=require('@nestjs/testing');
const dist='./apps/backend/dist/';
const {AppModule}=require(dist+'apps/backend/src/app.module.js');
const {configureApi}=require(dist+'apps/backend/src/matrix/http.js');
const {PrismaService}=require(dist+'libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
const temporal=Reflect.getMetadata('imports',AppModule).find(m=>m.module?.name==='TemporalModule');
assert(temporal);
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer,request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
const n=Number(process.argv[3]);
assert([1,2].includes(n));
const variant=process.argv[4];
assert(['steady','break'].includes(variant));
assert(n===2||variant==='steady');
const actors=new Map(), listeners=[], stations=[], history=[], children=[];
const mod=await Test.createTestingModule({imports:[AppModule]}).overrideModule(temporal)
 .useModule(class OfflineTemporal{}).overrideProvider('MATRIX_WORKSTATION_IDENTITY')
 .useValue({resolve:req=>actors.get(req.socket.remotePort)}).compile();
const app=mod.createNestApplication();
configureApi(app);
await app.listen(0,'127.0.0.1');
const db=app.get(PrismaService), base=await app.getUrl();
const root=mkdtempSync('/tmp/vh-pulse-');
const mockKey=randomUUID();
const start=performance.now();
let bad=0;
const exe=resolve('desktop/target/debug/videohub-matrix-daemon');
process.once('exit',()=>{for(const p of children) if(p.exitCode===null && p.signalCode===null)p.kill()});
try{
 const {id}=await db.organization.create({data:{name:'temporary'}});
 await db.matrixSourceAccount.create({data:{id,keyVersion:'k1',upper:2000n,price:1800n,
    balance:20000000n,accountRate:80,endpointRate:60,
    policies:{create:{organizationId:id,version:'p1',batchId:'batch-1'}}}});
 for(let i=1;i<=n;i++){
  const proof={identityRef:'ws-'+i,organizationId:id};
  let station;
  const listener=createServer(async(req,res)=>{
   if (!['workstations/register','workstations/sync','workstations/logout'].map(x=>wire.basePath+x).includes(req.url)) {
    bad++;res.writeHead(404);res.end();return;
   }
   let data='';for await (const part of req) data+=part;
   const register=req.url.endsWith('/register');
   const who=register ? proof : {...station,sessionId:req.headers['x-lab-session']};
   const forward=request(base+req.url,{agent:false,method:'POST',headers:{'content-type':'application/json'}},response=>{
    let raw='';response.on('data',s=>raw+=s).on('end',()=>{
     const status=response.statusCode;
     const elapsed=+(performance.now()-start).toFixed(0);
     if(register && status===200)station={...proof,...JSON.parse(raw)};
     if(req.url.endsWith('/sync'))history.push({i,status,elapsed,retry:response.headers['retry-after']});
     res.writeHead(status,{'content-type':'application/json',connection:'close',...(response.headers['retry-after']?{'retry-after':response.headers['retry-after']}:{})});res.end(raw);
    });
   });
   forward.once('socket',s=>s.once('connect',()=>{
    const port=s.localPort;
    actors.set(port,who);
    forward.once('close',()=>actors.delete(port));
    forward.end(data);
   }));
  });
  listener.listen(0,'127.0.0.1');await once(listener,'listening');
  listeners.push(listener);
  const matrix='127.0.0.1:'+listener.address().port;
  stations.push({ ...proof,matrix,provider:matrix,mockKey,keyVersion:'k1',recoverySync:true,requests:[]});
 }
 for(const s of stations){
  const p=spawn(exe,['--lab',resolve(root,s.identityRef)],{stdio:'ignore',env:{PATH:process.env.PATH,HOME:root,VIDEOHUB_COLLECTION_LAB:JSON.stringify(s)}});
  children.push(p);
 }
 await delay(4700);
 assert(children.every(p=>p.exitCode===null));
 assert(history.some(h=>h.status===200),JSON.stringify(history.slice(0,3)));
 // Record full windows, including requests that happen before a 429 expires.
 const span=n===1?250:variant==='steady'?620:275;
 const until=async seconds=>delay(Math.max(0,seconds*1000-(performance.now()-start)));
 const marks=[];
 if(variant==='break'){
   await until(65);
   const second=children[1];
   assert.equal(second.exitCode,null);
   marks.push(['stop2',Math.round(performance.now()-start)]);
   assert(second.kill('SIGSTOP'));
   try{await until(155)}finally{assert(second.kill('SIGCONT'))}
   marks.push(['resume2',Math.round(performance.now()-start)]);
 }
 await until(span);
 const transitions=[];
 const byMinute=Array.from({length:Math.ceil(span/60)},()=>[0,0]);
 let previous;
 for(const row of history){
   assert([200,429].includes(row.status));
   if (row.status!==previous)transitions.push([row.elapsed,row.status,row.i]);
   previous=row.status;
   byMinute[Math.min(Math.floor(row.elapsed/60000),byMinute.length-1)][row.status===200?0:1]++;
 }
 const first=history.findIndex(x=>x.status===429);
 const result={n,span,variant,marks,requests:history.length,ok:history.filter(h=>h.status===200).length,
   transitions,byMinute,
   denied:stations.map((s,i)=>history.filter(x=>x.i===i+1&&x.status===429).length),
   nextAcceptedAt:first<0?null:history.slice(first+1).find(h=>h.status===200)?.elapsed??null,
   alive:children.filter(p=>p.exitCode===null).length,externalCalls:bad};
 out('P06-stability',result);
 assert.equal(result.alive,n);
 assert.equal(bad,0);
 assert.equal(first,n===1?-1:90);
}finally{
 for (const p of children) if(p.exitCode===null&&p.signalCode===null){p.kill();await once(p,'exit')}
 for (const l of listeners){l.closeAllConnections();l.close()}
 await app.close();
 rmSync(root,{recursive:true,force:true});
}
