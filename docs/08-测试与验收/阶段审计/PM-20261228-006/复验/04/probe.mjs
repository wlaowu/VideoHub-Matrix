// 仅在一次性副本的仓根运行。仓内 Docker 夹具使用随机空库、tmpfs 和回环端口。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';
assert.equal(process.argv[2],'--isolated');
assert(!process.env.DATABASE_URL && !process.env.REDIS_URL);
const {database,prisma,schema,wire,domain,api}=await import(resolve('server/scripts/matrix-collection.fixture.mjs'));
const require=createRequire(resolve('server/package.json'));
const out=(scenario,result)=>console.log(JSON.stringify({scenario,...result}));
const sorted=r=>[...r].sort((a,b)=>a-b);
const pct=(a,p)=>+sorted(a)[Math.ceil(a.length*p)-1].toFixed(2);
const sample=r=>({n:r.length,p50:pct(r,.5),p95:pct(r,.95),max:pct(r,1)});
const clock=async fn=>{const start=performance.now();await fn();return performance.now()-start};
await database();
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
assert.equal(new URL(process.env.DATABASE_URL).pathname,'/collection');
prisma('db','push','--skip-generate','--schema',schema);
const {Test}=require('@nestjs/testing');
const dist='./apps/backend/dist/';
const {AppModule}=require(dist+'apps/backend/src/app.module.js');
const {configureApi}=require(dist+'apps/backend/src/matrix/http.js');
const {PrismaService,PrismaRepository}=require(dist+'libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
const {PostsReadRepository}=require(dist+'libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository.js');
const temporal=Reflect.getMetadata('imports',AppModule).find(m=>m.module?.name==='TemporalModule');
assert(temporal);
let actor;
// Only serial loopback requests use this trusted synthetic principal. No identity from headers.
const mod=await Test.createTestingModule({imports:[AppModule]}).overrideModule(temporal)
 .useModule(class OfflineTemporal{}).overrideProvider('MATRIX_WORKSTATION_IDENTITY')
 .useValue({resolve:()=>actor}).compile();
const app=mod.createNestApplication();
configureApi(app);
await app.listen(0,'127.0.0.1');
const db=app.get(PrismaService);
const devices=app.get(domain('devices').MatrixDevices);
const orders=app.get(domain('collection').MatrixOrders);
const syncURL=(await app.getUrl())+wire.basePath+wire.workstation.sync.path;
const fixture=await api();
try{
 const orgs=[],stations=[],assignments=[];
 for(let idx=0;idx<8;idx++){
   const {id}=await db.organization.create({data:{name:'QA '+idx}});
   orgs.push(id);
   await db.matrixSourceAccount.create({data:{id,keyVersion:'v1',upper:2000n,price:1800n,
     balance:900000000n,daily:900000000n,monthly:900000000n,accountRate:12,endpointRate:7,
     policies:{create:{organizationId:id,version:'p1',batchId:'batch-1'}}}});
 }
 for(let i=0;i<15;i++){
   const id=orgs[i<8?0:i-7],identityRef='QA-ref-'+i;
   const a={identityRef,...await devices.register(id,identityRef)};
   stations.push(a);
   assignments.push(await devices.assign(id,{platform:'douyin',creatorUid:String(1000+i)},a.workstationId));
 }
 const a=stations[0],id=orgs[0];
 const body=(i,n)=>n%2?{version:1,recovery:true}:{version:1,assignmentId:assignments[i].assignmentId};
 const series=[];
 let head429;
 for(let i=0;i<96;i++){
   const j=Math.floor(i/2)%3;
   actor=stations[j];
   const t=performance.now();
   const req=await fetch(syncURL,{method:'POST',body:JSON.stringify(body(j,i)),headers:{'content-type':'application/json'}});
   const payload=await req.json();
   if(req.status===200)assert.equal(payload.workstationId,actor.workstationId);
   else if(!head429)head429={fields:Object.keys(payload),retry:req.headers.get('retry-after')};
   series.push({number:i+1,status:req.status,ms:performance.now()-t,station:j});
 }
 out('P01-guard',{status:Object.fromEntries([200,429].map(s=>[s,series.filter(r=>r.status===s).length])),
   firstRejected:series.find(r=>r.status!==200)?.number,accepted:sample(series.filter(r=>r.status===200).map(r=>r.ms)),
   rejectedByStation:[0,1,2].map(i=>series.filter(r=>r.status!==200&&r.station===i).length),head429});
 const transport=[];
 for(let i=0;i<96;i++){
   const j=Math.floor(i/2)%3;
   transport.push(await clock(()=>fixture.call(stations[j],wire.workstation.sync.path,body(j,i))));
 }
 out('P01-standalone',{...sample(transport),accepted:transport.length});
 // Only hold one test organization. Observe PostgreSQL's actual lock waits before release.
 let ready,done;
 const entered=new Promise(r=>ready=r),gate=new Promise(r=>done=r);
 const blocker=db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${id} FOR UPDATE`;
    ready();await gate;
 });
 await entered;
 const same=clock(()=>devices.sync(stations[1])),other=clock(()=>devices.sync(stations[8]));
 await delay(130);
 const waits=await db.$queryRaw`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%Organization%'`;
 await delay(150);done();await blocker;
 out('P02-wait',{sameMs:+(await same).toFixed(1),otherMs:+(await other).toFixed(1),blocked:waits[0].n});
 const seriesDb=async (label,actors,service=actor=>devices.sync(actor),rounds=15)=>{
  const times=[];
  for(const actor of actors)await service(actor);
  const start=performance.now();
  for(let i=0;i<rounds;i++)times.push(...await Promise.all(actors.map(actor=>clock(()=>service(actor)))));
  out(label,{parallel:actors.length,...sample(times),rps:+(times.length*1000/(performance.now()-start)).toFixed(1)});
 };
 await seriesDb('P02-oneOrg',stations.slice(0,8));
 await seriesDb('P02-differentOrgs',[stations[0],...stations.slice(8)]);
 // Calendar list. Read each page via the actual Matrix/Postiz projection.
 const channel=await db.integration.create({data:{organizationId:id,internalId:'qa',name:'qa',providerIdentifier:'youtube',type:'social',token:''}});
 const repo=new PostsReadRepository(new PrismaRepository(db));
 const publishDate=new Date(Date.now()+5*86400000);
 for(const size of [201,503,2003]){
   const length=await db.post.count();
   await db.post.createMany({data:Array.from({length:size-length},(_,i)=>({integrationId:channel.id,organizationId:id,publishDate,content:'qa',group:'g'+(length+i)}))});
   const results=[];
   for(let page=0;page*100<size;page++){
     const {total,posts}=await repo.getPostsList(id,{page,limit:100},{providerIdentifier:'youtube'});
     assert.equal(total,size);results.push(...posts.map(p=>p.id));
   }
   out('P03-calendar',{size,rows:results.length,unique:new Set(results).size});
 }
 // Increasing populations of synthetic attempts, all in the current budget windows.
 const day=domain('recovery').recoveryDay(new Date());
 for(const total of [0,1000,10000,50000]){
   const accountId=id,organizationId=id,workstationId=a.workstationId;
   for(let offset=await db.matrixSourceAttempt.count();offset<total;offset+=500){
     const keys=Array.from({length:500},(_,i)=>'probe-'+(offset+i));
     await db.matrixSourceOrder.createMany({data:keys.map(k=>({id:k,organizationId,accountId,queryKey:k,batchId:'b',policyVersion:'p1',endpoint:'mock.discovery.page',params:{},position:{}}))});
     await db.matrixSourceRequest.createMany({data:keys.map(k=>({organizationId,workstationId,requestId:k,orderId:k,inputHash:k,decision:'GRANTED'}))});
     await db.matrixSourceAttempt.createMany({data:keys.map(k=>({organizationId,accountId,workstationId,requestId:k,orderId:k,generation:k,number:1,keyVersion:'v1',budgetDate:day,budgetMonth:day.slice(0,7),upper:2000n,price:1800n,reserved:0n,occupied:1800n,state:'PAGE'}))});
   }
   assert.equal(await db.matrixSourceAttempt.count(),total);
   await db.$executeRaw`ANALYZE "MatrixSourceAttempt"`;
   await seriesDb('P04-heartbeat-'+total,[a],x=>orders.heartbeat(x),50);
   await seriesDb('P04-basic-'+total,[a],x=>devices.sync(x),50);
   if(total>=10000){
     await seriesDb('P04-concurrent-'+total,stations.slice(0,8),x=>orders.heartbeat(x),10);
     const plan=await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT SUM(occupied) FROM "MatrixSourceAttempt" WHERE "accountId"=${id} AND "budgetMonth"=${day.slice(0,7)}`;
     const leaf=plan[0]['QUERY PLAN'][0].Plan.Plans[0];
     out('P04-plan',{total,type:leaf['Node Type'],actual:leaf['Actual Rows'],hits:leaf['Shared Hit Blocks']});
   }
 }
} finally { await fixture.app.close(); await app.close() }
