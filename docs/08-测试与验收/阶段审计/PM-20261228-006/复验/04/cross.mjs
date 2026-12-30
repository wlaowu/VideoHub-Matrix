// 对照实验。只在一次性副本执行，数据库与 Redis 由仓内隔离夹具提供。
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
assert.equal(process.argv[2],'--isolated');
assert(!process.env.DATABASE_URL && !process.env.REDIS_URL);
const {database,prisma,schema,wire,domain,api}=await import(resolve('server/scripts/matrix-collection.fixture.mjs'));
const require=createRequire(resolve('server/package.json'));
const out=(scenario,result)=>console.log(JSON.stringify({scenario,...result},(_,v)=>typeof v==='bigint'?String(v):v));
await database();
assert.equal(new URL(process.env.DATABASE_URL).hostname,'127.0.0.1');
assert.equal(new URL(process.env.DATABASE_URL).pathname,'/collection');
prisma('db','push','--skip-generate','--schema',schema);
const {app,db,call,devices}=await api();
const billing=app.get(domain('collection').SourceBilling);
const auth=(actor,body)=>call(actor,'collection/authorize',body,0).then(r=>r.value);
const discover=n=>({...wire.discovery.authorize.request,requestId:'intent-'+n,params:{platform:'douyin',query:'unique-'+n}});
const setup=async (id,cap)=>{
 const orgA=id+'-A',orgB=id+'-B';
 await db.organization.createMany({data:[orgA,orgB].map(id=>({id,name:id}))});
 await db.matrixSourceAccount.create({data:{id,keyVersion:'v1',upper:2000n,price:1800n,balance:8000n,accountRate:50,endpointRate:30,daily:cap,
 policies:{create:[orgA,orgB].map(organizationId=>({organizationId,version:'p1',batchId:'batch-1'}))}}});
 const actors=[];
 for(let i=0;i<8;i++){
   const identityRef='audit-'+i;
   actors.push({identityRef,...await devices.register(i%2?orgA:orgB,identityRef)});
 }
 return actors;
};
try{
 for(const mode of ['no-refresh','refresh','refresh-cap']){
   const cap=mode==='refresh-cap'?8000n:null;
   const actors=await setup(mode,cap);
   const submit=async n=>Promise.all(actors.map((a,i)=>auth(a,discover(n*10+i))));
   const first=await submit(1);
   assert.equal(first.filter(x=>x.decision==='GRANTED').length,4);
   await delay(30);
   if(mode!=='no-refresh')await billing.balance(mode,8000n);
   const second=await submit(2);
   const aggregate=await db.matrixSourceAttempt.aggregate({where:{accountId:mode},_sum:{reserved:true},_count:true});
   const count=ar=>ar.reduce((m,o)=>{let k=o.reason||o.decision;m[k]=(m[k]??0)+1;return m},{});
   out('C01-'+mode,{stations:8,orgs:2,balance:8000,cap,first:count(first),second:count(second),...aggregate});
 }
 // Artificial time of the test attempt is stored in isolated data. The runtime clock is untouched.
 for(const mode of ['same-time','cross-time']){
   const [actor]=await setup(mode,null);
   const grant=await auth(actor,discover('old'));
   assert.equal(grant.decision,'GRANTED');
   const {requestId,orderId,executionId}=grant;
   const saved=await call(actor,'collection/receipts',{version:1,requestId,orderId,executionId,receiptId:'fault',outcome:'UNKNOWN',error:'READ_TIMEOUT'});
   assert.equal(saved.result,'ACK');
   const retry={version:1,orderId,requestId:'replacement',previousExecutionId:executionId,reason:'READ_TIMEOUT'};
   const timedOutAt=new Date(Date.now()-(mode==='same-time'?302000:299600));
   await db.matrixSourceAttempt.update({where:{executionId},data:{timedOutAt,checkedAt:new Date(+timedOutAt+2)}});
   let signal;
   const acquired=new Promise(r=>signal=r);
   const delayRead=mode==='cross-time'?db.$transaction(async tx=>{
      await tx.$executeRaw`LOCK TABLE "MatrixTikHubRecovery" IN ACCESS EXCLUSIVE MODE`;
      signal();await delay(650);
   }):Promise.resolve();
   if(mode==='cross-time')await acquired;
   const start=Date.now()-timedOutAt;
   const result=await auth(actor,retry);
   const end=Date.now()-timedOutAt;
   await delayRead;
   const attempts=await db.matrixSourceAttempt.count({where:{orderId}});
   out('C02-'+mode,{start,end,checkedMs:2,result:result.decision,attempts});
 }
 // Only change a non-sort field between pages.
 const {id}=await db.organization.create({data:{name:'QA calendar'}});
 const channel=await db.integration.create({data:{organizationId:id,internalId:'qa',name:'qa',providerIdentifier:'youtube',type:'social',token:''}});
 const dist='./apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/';
 const {PrismaRepository}=require(dist+'prisma.service.js');
 const {PostsReadRepository}=require(dist+'posts/posts.read.repository.js');
 const repo=new PostsReadRepository(new PrismaRepository(db));
 await db.post.createMany({data:Array.from({length:201},(_,i)=>({integrationId:channel.id,organizationId:id,publishDate:new Date('2037-01-01T12:00:00Z'),content:'qa',group:'g'+i}))});
 const page=async n=>(await repo.getPostsList(id,{page:n,limit:100},{providerIdentifier:'youtube'})).posts.map(p=>p.id);
 for(const edit of [false,true]){
   const one=await page(0);
   if(edit)await db.post.update({where:{id:one[1]},data:{content:'qa revised'}});
   const seen=[...one,...await page(1),...await page(2)];
   out('C03-same-slot',{edit,returned:seen.length,distinct:new Set(seen).size,repeated:seen.length-new Set(seen).size});
 }
}finally{await app.close()}
